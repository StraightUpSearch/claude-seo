import { Channel } from '@prisma/client';
import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { createMessage, logTokenUsage } from '../claude/client.js';
import {
  buildMasterSystemPrompt,
  buildResponsePrompt,
  ChannelContext,
  MemoryContext,
} from '../claude/prompts.js';
import {
  retrieveRelevantMemories,
  getRecentMessages,
  getClientProfile,
  getActiveTasks,
  getRecentDecisions,
} from '../memory/store.js';

const log = createChildLogger({ module: 'agent-respond' });

// ============================================
// HANDLE @MENTION
// ============================================

export async function handleAgentMention(
  channel: Channel,
  rawText: string,
  userId: string,
  threadTs: string
): Promise<string> {
  const startTime = Date.now();

  log.info(
    { channelId: channel.id, userId, textLength: rawText.length },
    'Processing agent mention'
  );

  try {
    // Remove the @mention from the text
    const query = rawText.replace(/<@[A-Z0-9]+>/g, '').trim();

    if (!query) {
      return "Hey! I'm here to help. Ask me a question about this project, or check `/agent help` for commands.";
    }

    // Build context for the response
    const [
      relevantMemories,
      recentMessages,
      clientProfile,
      activeTasks,
      recentDecisions,
      promptConfig,
    ] = await Promise.all([
      retrieveRelevantMemories(channel.id, query),
      getRecentMessages(channel.slackChannelId),
      getClientProfile(channel.id),
      getActiveTasks(channel.id),
      getRecentDecisions(channel.id),
      prisma.promptConfig.findFirst({
        where: { channelId: channel.id, isActive: true },
        orderBy: { version: 'desc' },
      }),
    ]);

    const channelContext: ChannelContext = {
      channelName: channel.name,
      clientName: channel.clientName || undefined,
      clientIndustry: channel.clientIndustry || undefined,
      primaryGoal: channel.primaryGoal || undefined,
      kpis: channel.kpis,
      mode: channel.mode,
    };

    const memoryContext: MemoryContext = {
      clientProfile: clientProfile || undefined,
      recentDecisions: recentDecisions.length > 0 ? recentDecisions : undefined,
      activeTasks: activeTasks.map((t) => `[${t.status}] ${t.title}${t.owner ? ` (@${t.owner})` : ''}`),
      relevantMemories: relevantMemories.map((m) => ({
        id: m.id.slice(0, 8),
        type: m.type,
        title: m.title,
        content: m.content.slice(0, 500),
        timestamp: m.createdAt.toISOString(),
      })),
    };

    // Use custom prompt if available, otherwise build default
    const systemPrompt = promptConfig?.systemPrompt || buildMasterSystemPrompt(channelContext, memoryContext);

    // Build the user content with context
    const userContent = buildResponsePrompt(
      channelContext,
      memoryContext,
      recentMessages.slice(-10),
      query
    );

    // Generate response
    const response = await createMessage({
      systemPrompt,
      userContent,
      temperature: 0.7,
      maxTokens: 1500,
    });

    logTokenUsage('agent_mention', response.usage);

    const duration = Date.now() - startTime;
    log.info(
      {
        channelId: channel.id,
        duration,
        memoriesUsed: relevantMemories.length,
        tokensUsed: response.usage.inputTokens + response.usage.outputTokens,
      },
      'Agent response generated'
    );

    // Store the interaction for learning
    await prisma.message.create({
      data: {
        channelId: channel.id,
        slackTs: threadTs,
        userId: 'agent',
        userName: 'Agent',
        text: `Q: ${query}\n\nA: ${response.content.slice(0, 500)}`,
        isHighSignal: false,
      },
    });

    return response.content;
  } catch (error) {
    log.error({ error, channelId: channel.id }, 'Failed to generate agent response');
    throw error;
  }
}

// ============================================
// PROACTIVE INSIGHTS
// ============================================

export interface ProactiveInsight {
  shouldPost: boolean;
  insightType: string;
  title: string;
  message: string;
  priority: number;
}

export async function checkForProactiveInsight(
  channel: Channel
): Promise<ProactiveInsight | null> {
  // Only check for proactive insights if in PROACTIVE mode
  if (channel.mode !== 'PROACTIVE') {
    return null;
  }

  log.info({ channelId: channel.id }, 'Checking for proactive insights');

  try {
    // Get activity data
    const [messageCount, stalledTasks, clientProfile, recentDecisions] = await Promise.all([
      prisma.message.count({
        where: {
          channelId: channel.id,
          createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        },
      }),
      prisma.task.findMany({
        where: {
          channelId: channel.id,
          status: { in: ['OPEN', 'IN_PROGRESS'] },
          updatedAt: { lt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
        },
      }),
      getClientProfile(channel.id),
      getRecentDecisions(channel.id),
    ]);

    // Get last activity timestamp
    const lastMessage = await prisma.message.findFirst({
      where: { channelId: channel.id },
      orderBy: { createdAt: 'desc' },
    });

    const recentActivity = {
      messageCount,
      lastActiveAt: lastMessage?.createdAt.toISOString() || 'Never',
      openTasks: stalledTasks.length,
      stalledProjects: stalledTasks.map((t) => t.title),
    };

    // Use Claude to generate insight
    const { buildProactiveInsightPrompt } = await import('../claude/prompts.js');

    const prompt = buildProactiveInsightPrompt(
      {
        channelName: channel.name,
        clientName: channel.clientName || undefined,
        mode: channel.mode,
      },
      {
        clientProfile: clientProfile || undefined,
        recentDecisions,
        activeTasks: stalledTasks.map((t) => t.title),
      },
      recentActivity
    );

    const { createStructuredMessage } = await import('../claude/client.js');
    const { z } = await import('zod');

    const insightSchema = z.object({
      shouldPost: z.boolean(),
      insightType: z.enum([
        'stalled_project',
        'deadline',
        'pattern',
        'opportunity',
        'risk',
        'suggestion',
      ]),
      title: z.string(),
      message: z.string(),
      priority: z.number().min(1).max(10),
      reasoning: z.string(),
    });

    const result = await createStructuredMessage({
      systemPrompt: 'You are a proactive AI agent. Only suggest truly valuable insights.',
      userContent: prompt,
      schema: insightSchema,
      temperature: 0.5,
    });

    if (result.shouldPost) {
      log.info(
        { channelId: channel.id, insightType: result.insightType, priority: result.priority },
        'Proactive insight generated'
      );
      return result;
    }

    return null;
  } catch (error) {
    log.error({ error, channelId: channel.id }, 'Failed to check for proactive insight');
    return null;
  }
}

// ============================================
// ANSWER CONTEXT QUESTION
// ============================================

export async function answerContextQuestion(
  channel: Channel,
  question: string
): Promise<string> {
  log.info({ channelId: channel.id, question }, 'Answering context question');

  const relevantMemories = await retrieveRelevantMemories(channel.id, question, 10);

  if (relevantMemories.length === 0) {
    return "I don't have enough context stored to answer that question. Try asking something more specific or adding more information to my memory with `/agent memory pin`.";
  }

  const memoryContext = relevantMemories
    .map((m) => `[${m.id.slice(0, 8)}] ${m.type}: ${m.title}\n${m.content}`)
    .join('\n\n');

  const response = await createMessage({
    systemPrompt: `You are answering a question about a client/project. Use ONLY the provided memories. Cite memory IDs.`,
    userContent: `## RELEVANT MEMORIES\n${memoryContext}\n\n## QUESTION\n${question}\n\nAnswer concisely, citing sources.`,
    temperature: 0.3,
    maxTokens: 800,
  });

  return response.content;
}
