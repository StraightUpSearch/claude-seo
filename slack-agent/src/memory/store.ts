import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { config } from '../config.js';
import { createStructuredMessage } from '../claude/client.js';
import { buildClassificationPrompt } from '../claude/prompts.js';
import { z } from 'zod';
import { MemoryType, SignalType, Message } from '@prisma/client';
import OpenAI from 'openai';

const log = createChildLogger({ module: 'memory-store' });

// OpenAI client for embeddings
const openai = config.openai.apiKey
  ? new OpenAI({ apiKey: config.openai.apiKey })
  : null;

// ============================================
// EMBEDDING GENERATION
// ============================================

export async function generateEmbedding(text: string): Promise<number[] | null> {
  if (!openai) {
    log.warn('OpenAI client not configured, skipping embedding generation');
    return null;
  }

  try {
    const response = await openai.embeddings.create({
      model: config.openai.embeddingModel,
      input: text.slice(0, 8000), // Truncate to max input
    });

    return response.data[0].embedding;
  } catch (error) {
    log.error({ error }, 'Failed to generate embedding');
    return null;
  }
}

// ============================================
// MESSAGE CLASSIFICATION
// ============================================

const classificationSchema = z.object({
  isHighSignal: z.boolean(),
  signalType: z
    .enum([
      'DECISION',
      'TASK',
      'SOP',
      'LINK',
      'FILE',
      'QUESTION',
      'INSIGHT',
      'BLOCKER',
      'WIN',
    ])
    .nullable(),
  shouldCreateMemory: z.boolean(),
  memoryTitle: z.string().nullable(),
  extractedEntities: z.object({
    people: z.array(z.string()),
    dates: z.array(z.string()),
    links: z.array(z.string()),
    metrics: z.array(z.string()),
  }),
  priority: z.number().min(1).max(10),
  reasoning: z.string(),
});

export type MessageClassification = z.infer<typeof classificationSchema>;

export async function classifyMessage(
  text: string,
  channelId: string
): Promise<MessageClassification> {
  // Quick heuristic checks for obvious cases
  if (text.length < 10 || /^(ok|yes|no|thanks|thx|ty|👍|✓|sure)$/i.test(text.trim())) {
    return {
      isHighSignal: false,
      signalType: null,
      shouldCreateMemory: false,
      memoryTitle: null,
      extractedEntities: { people: [], dates: [], links: [], metrics: [] },
      priority: 1,
      reasoning: 'Short acknowledgment message',
    };
  }

  // Check for obvious high-signal patterns
  const hasLink = /https?:\/\/\S+/.test(text);
  const hasDecisionWords = /\b(decided|decision|agreed|approved|confirmed|we('re| are) going)\b/i.test(text);
  const hasTaskWords = /\b(todo|task|action item|need to|should|must|deadline|by (monday|tuesday|wednesday|thursday|friday|tomorrow|eod|eow))\b/i.test(text);
  const hasBlockerWords = /\b(blocked|blocker|stuck|issue|problem|can't|cannot)\b/i.test(text);
  const hasWinWords = /\b(win|won|success|achieved|hit|milestone|shipped|launched)\b/i.test(text);

  // For messages that might be high signal, use Claude for classification
  if (hasLink || hasDecisionWords || hasTaskWords || hasBlockerWords || hasWinWords || text.length > 200) {
    try {
      // Get recent messages for context
      const recentMessages = await prisma.message.findMany({
        where: {
          channel: { slackChannelId: channelId },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { text: true },
      });

      const prompt = buildClassificationPrompt(text, {
        previousMessages: recentMessages.map((m) => m.text),
      });

      return await createStructuredMessage({
        systemPrompt: 'You are a message classifier for a Slack channel. Classify messages accurately.',
        userContent: prompt,
        schema: classificationSchema,
        temperature: 0.1,
      });
    } catch (error) {
      log.error({ error }, 'Failed to classify message with Claude');
    }
  }

  // Default classification for normal messages
  return {
    isHighSignal: false,
    signalType: null,
    shouldCreateMemory: false,
    memoryTitle: null,
    extractedEntities: {
      people: [],
      dates: [],
      links: Array.from(text.matchAll(/https?:\/\/\S+/g)).map((m) => m[0]),
      metrics: [],
    },
    priority: 3,
    reasoning: 'Normal conversation message',
  };
}

// ============================================
// MEMORY CREATION
// ============================================

export async function createMemoryFromMessage(
  channelId: string,
  message: Message,
  classification: MessageClassification
): Promise<void> {
  if (!classification.shouldCreateMemory || !classification.memoryTitle) {
    return;
  }

  const memoryType = signalTypeToMemoryType(classification.signalType);

  // Generate embedding for the memory content
  const embedding = await generateEmbedding(
    `${classification.memoryTitle}\n\n${message.text}`
  );

  // Create memory with raw SQL for vector type
  if (embedding) {
    await prisma.$executeRaw`
      INSERT INTO memories (
        id, channel_id, type, title, content, source_ts,
        importance, tags, embedding, created_at, updated_at
      ) VALUES (
        ${crypto.randomUUID()}, ${channelId}, ${memoryType}::\"MemoryType\",
        ${classification.memoryTitle}, ${message.text}, ${message.slackTs},
        ${classification.priority}, ${classification.extractedEntities.people}::text[],
        ${embedding}::vector, NOW(), NOW()
      )
    `;
  } else {
    await prisma.memory.create({
      data: {
        channelId,
        type: memoryType,
        title: classification.memoryTitle,
        content: message.text,
        sourceTs: message.slackTs,
        importance: classification.priority,
        tags: classification.extractedEntities.people,
      },
    });
  }

  log.info(
    { channelId, memoryType, title: classification.memoryTitle },
    'Memory created from message'
  );
}

function signalTypeToMemoryType(signalType: string | null): MemoryType {
  const mapping: Record<string, MemoryType> = {
    DECISION: 'DECISION',
    TASK: 'INSIGHT', // Tasks go to task table, insights here
    SOP: 'SOP',
    LINK: 'LINK',
    FILE: 'DOCUMENT',
    INSIGHT: 'INSIGHT',
    BLOCKER: 'BLOCKER',
    WIN: 'WIN',
  };
  return mapping[signalType || ''] || 'INSIGHT';
}

// ============================================
// MEMORY RETRIEVAL (SEMANTIC SEARCH)
// ============================================

export interface RetrievedMemory {
  id: string;
  type: MemoryType;
  title: string;
  content: string;
  importance: number;
  createdAt: Date;
  similarity?: number;
}

export async function retrieveRelevantMemories(
  channelId: string,
  query: string,
  limit = 8
): Promise<RetrievedMemory[]> {
  const embedding = await generateEmbedding(query);

  if (!embedding) {
    // Fallback to keyword search
    return await prisma.memory.findMany({
      where: {
        channelId,
        isActive: true,
        OR: [
          { title: { contains: query, mode: 'insensitive' } },
          { content: { contains: query, mode: 'insensitive' } },
        ],
      },
      orderBy: [{ importance: 'desc' }, { createdAt: 'desc' }],
      take: limit,
      select: {
        id: true,
        type: true,
        title: true,
        content: true,
        importance: true,
        createdAt: true,
      },
    });
  }

  // Semantic search using pgvector
  const results = await prisma.$queryRaw<
    Array<{
      id: string;
      type: string;
      title: string;
      content: string;
      importance: number;
      created_at: Date;
      similarity: number;
    }>
  >`
    SELECT
      id, type, title, content, importance, created_at,
      1 - (embedding <=> ${embedding}::vector) as similarity
    FROM memories
    WHERE channel_id = ${channelId}
      AND is_active = true
      AND embedding IS NOT NULL
    ORDER BY embedding <=> ${embedding}::vector
    LIMIT ${limit}
  `;

  return results.map((r) => ({
    id: r.id,
    type: r.type as MemoryType,
    title: r.title,
    content: r.content,
    importance: r.importance,
    createdAt: r.created_at,
    similarity: r.similarity,
  }));
}

// ============================================
// RECENT MESSAGES RETRIEVAL
// ============================================

export async function getRecentMessages(
  channelId: string,
  limit = 30
): Promise<Array<{ user: string; text: string; timestamp: string }>> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) return [];

  const messages = await prisma.message.findMany({
    where: { channelId: channel.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      userName: true,
      userId: true,
      text: true,
      createdAt: true,
    },
  });

  return messages.reverse().map((m) => ({
    user: m.userName || m.userId,
    text: m.text,
    timestamp: m.createdAt.toISOString(),
  }));
}

// ============================================
// CLIENT PROFILE MANAGEMENT
// ============================================

export async function getClientProfile(channelId: string): Promise<string | null> {
  const memory = await prisma.memory.findFirst({
    where: {
      channelId,
      type: 'CLIENT_PROFILE',
      isActive: true,
    },
    orderBy: { updatedAt: 'desc' },
  });

  return memory?.content || null;
}

export async function updateClientProfile(
  channelId: string,
  content: string
): Promise<void> {
  // Deactivate old profile
  await prisma.memory.updateMany({
    where: { channelId, type: 'CLIENT_PROFILE' },
    data: { isActive: false },
  });

  // Create new profile
  const embedding = await generateEmbedding(content);

  if (embedding) {
    await prisma.$executeRaw`
      INSERT INTO memories (
        id, channel_id, type, title, content, importance, embedding, created_at, updated_at
      ) VALUES (
        ${crypto.randomUUID()}, ${channelId}, 'CLIENT_PROFILE'::\"MemoryType\",
        'Client Profile', ${content}, 10,
        ${embedding}::vector, NOW(), NOW()
      )
    `;
  } else {
    await prisma.memory.create({
      data: {
        channelId,
        type: 'CLIENT_PROFILE',
        title: 'Client Profile',
        content,
        importance: 10,
      },
    });
  }
}

// ============================================
// MEMORY COMPRESSION (for daily summaries)
// ============================================

export async function getUnprocessedMessages(
  channelId: string
): Promise<Message[]> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) return [];

  return await prisma.message.findMany({
    where: {
      channelId: channel.id,
      summarized: false,
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function markMessagesSummarized(messageIds: string[]): Promise<void> {
  await prisma.message.updateMany({
    where: { id: { in: messageIds } },
    data: { summarized: true },
  });
}

// ============================================
// ACTIVE TASKS
// ============================================

export async function getActiveTasks(
  channelId: string
): Promise<Array<{ title: string; owner: string | null; status: string }>> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) return [];

  const tasks = await prisma.task.findMany({
    where: {
      channelId: channel.id,
      status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] },
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    take: 10,
  });

  return tasks.map((t) => ({
    title: t.title,
    owner: t.ownerName,
    status: t.status,
  }));
}

// ============================================
// RECENT DECISIONS
// ============================================

export async function getRecentDecisions(channelId: string): Promise<string[]> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) return [];

  const decisions = await prisma.memory.findMany({
    where: {
      channelId: channel.id,
      type: 'DECISION',
      isActive: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { title: true, content: true },
  });

  return decisions.map((d) => `${d.title}: ${d.content.slice(0, 200)}`);
}
