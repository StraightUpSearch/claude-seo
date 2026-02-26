import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { createStructuredMessage } from '../claude/client.js';
import {
  buildDailySummaryPrompt,
  buildWeeklyRetroPrompt,
  ChannelContext,
} from '../claude/prompts.js';
import { getUnprocessedMessages, markMessagesSummarized, generateEmbedding } from './store.js';
import { z } from 'zod';
import { format, subDays, startOfWeek, endOfWeek } from 'date-fns';
import { Channel, SummaryType } from '@prisma/client';

const log = createChildLogger({ module: 'summarize' });

// ============================================
// DAILY SUMMARY SCHEMA
// ============================================

const dailySummarySchema = z.object({
  summary: z.string(),
  keyUpdates: z.array(z.string()),
  decisions: z.array(z.string()),
  actionItems: z.array(
    z.object({
      task: z.string(),
      owner: z.string().nullable(),
      priority: z.enum(['high', 'medium', 'low']),
      dueDate: z.string().nullable(),
    })
  ),
  blockers: z.array(z.string()),
  wins: z.array(z.string()),
  opportunities: z.array(z.string()),
  followUps: z.array(z.string()),
});

export type DailySummary = z.infer<typeof dailySummarySchema>;

// ============================================
// WEEKLY RETRO SCHEMA
// ============================================

const weeklyRetroSchema = z.object({
  weeklyInsights: z.object({
    patterns: z.array(z.string()),
    wins: z.array(z.string()),
    gaps: z.array(z.string()),
  }),
  promptImprovements: z.object({
    roleClarity: z.string().nullable(),
    actionPrecision: z.string().nullable(),
    parameterTightening: z.string().nullable(),
    instructionDepth: z.string().nullable(),
    outputFormatting: z.string().nullable(),
  }),
  newBehaviorRules: z.array(z.string()),
  deprecatedRules: z.array(z.string()),
  performanceScore: z.number().min(1).max(10),
  keyRecommendation: z.string(),
});

export type WeeklyRetro = z.infer<typeof weeklyRetroSchema>;

// ============================================
// GENERATE DAILY SUMMARY
// ============================================

export async function generateDailySummary(
  channel: Channel,
  date: Date = new Date()
): Promise<DailySummary | null> {
  const period = format(date, 'yyyy-MM-dd');

  log.info({ channelId: channel.id, period }, 'Generating daily summary');

  // Check if summary already exists
  const existing = await prisma.summary.findUnique({
    where: {
      channelId_type_period: {
        channelId: channel.id,
        type: SummaryType.DAILY,
        period,
      },
    },
  });

  if (existing) {
    log.info({ channelId: channel.id, period }, 'Summary already exists');
    return existing.content as DailySummary;
  }

  // Get messages from the day
  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);

  const endOfDay = new Date(date);
  endOfDay.setHours(23, 59, 59, 999);

  const messages = await prisma.message.findMany({
    where: {
      channelId: channel.id,
      createdAt: {
        gte: startOfDay,
        lte: endOfDay,
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (messages.length === 0) {
    log.info({ channelId: channel.id, period }, 'No messages to summarize');
    return null;
  }

  const channelContext: ChannelContext = {
    channelName: channel.name,
    clientName: channel.clientName || undefined,
    clientIndustry: channel.clientIndustry || undefined,
    primaryGoal: channel.primaryGoal || undefined,
    mode: channel.mode,
  };

  const prompt = buildDailySummaryPrompt(
    channelContext,
    messages.map((m) => ({
      user: m.userName || m.userId,
      text: m.text,
      timestamp: format(m.createdAt, 'HH:mm'),
    }))
  );

  try {
    const summary = await createStructuredMessage({
      systemPrompt: 'You are a precise summarizer. Extract only facts from conversations.',
      userContent: prompt,
      schema: dailySummarySchema,
      temperature: 0.3,
    });

    // Store the summary
    await prisma.summary.create({
      data: {
        channelId: channel.id,
        type: SummaryType.DAILY,
        period,
        content: summary as unknown as Record<string, unknown>,
        messageCount: messages.length,
        decisions: summary.decisions,
        actionItems: summary.actionItems.map((a) => a.task),
        blockers: summary.blockers,
        wins: summary.wins,
      },
    });

    // Mark messages as summarized
    await markMessagesSummarized(messages.map((m) => m.id));

    // Create tasks from action items
    for (const item of summary.actionItems) {
      await prisma.task.create({
        data: {
          channelId: channel.id,
          title: item.task,
          ownerName: item.owner,
          priority: item.priority === 'high' ? 9 : item.priority === 'medium' ? 5 : 3,
          dueDate: item.dueDate ? new Date(item.dueDate) : null,
        },
      });
    }

    // Create memories for decisions
    for (const decision of summary.decisions) {
      const embedding = await generateEmbedding(decision);

      if (embedding) {
        await prisma.$executeRaw`
          INSERT INTO memories (
            id, channel_id, type, title, content, importance, embedding, created_at, updated_at
          ) VALUES (
            ${crypto.randomUUID()}, ${channel.id}, 'DECISION'::"MemoryType",
            ${decision.slice(0, 100)}, ${decision}, 8,
            ${embedding}::vector, NOW(), NOW()
          )
        `;
      } else {
        await prisma.memory.create({
          data: {
            channelId: channel.id,
            type: 'DECISION',
            title: decision.slice(0, 100),
            content: decision,
            importance: 8,
          },
        });
      }
    }

    log.info(
      {
        channelId: channel.id,
        period,
        messageCount: messages.length,
        decisions: summary.decisions.length,
        tasks: summary.actionItems.length,
      },
      'Daily summary generated'
    );

    return summary;
  } catch (error) {
    log.error({ error, channelId: channel.id }, 'Failed to generate daily summary');
    return null;
  }
}

// ============================================
// GENERATE WEEKLY RETRO
// ============================================

export async function generateWeeklyRetro(
  channel: Channel
): Promise<WeeklyRetro | null> {
  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 }); // Monday
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const period = format(weekStart, "yyyy-'W'ww");

  log.info({ channelId: channel.id, period }, 'Generating weekly retro');

  // Check if retro already exists
  const existing = await prisma.summary.findUnique({
    where: {
      channelId_type_period: {
        channelId: channel.id,
        type: SummaryType.WEEKLY,
        period,
      },
    },
  });

  if (existing) {
    log.info({ channelId: channel.id, period }, 'Weekly retro already exists');
    return null;
  }

  // Get daily summaries for the week
  const dailySummaries = await prisma.summary.findMany({
    where: {
      channelId: channel.id,
      type: SummaryType.DAILY,
      createdAt: {
        gte: weekStart,
        lte: weekEnd,
      },
    },
    orderBy: { period: 'asc' },
  });

  if (dailySummaries.length === 0) {
    log.info({ channelId: channel.id }, 'No daily summaries for weekly retro');
    return null;
  }

  // Get current prompt config
  const currentConfig = await prisma.promptConfig.findFirst({
    where: { channelId: channel.id, isActive: true },
    orderBy: { version: 'desc' },
  });

  if (!currentConfig) {
    log.warn({ channelId: channel.id }, 'No prompt config found');
    return null;
  }

  // Calculate feedback signals (simplified for now)
  const feedbackSignals = {
    responseCount: dailySummaries.reduce((acc, s) => acc + s.messageCount, 0),
    averageReactionScore: 3.5, // Placeholder - implement reaction tracking
    escalationCount: 0, // Placeholder
    unansweredQuestions: 0, // Placeholder
  };

  const channelContext: ChannelContext = {
    channelName: channel.name,
    clientName: channel.clientName || undefined,
    mode: channel.mode,
  };

  const prompt = buildWeeklyRetroPrompt(
    channelContext,
    dailySummaries.map((s) => ({
      date: s.period,
      content: JSON.stringify(s.content),
    })),
    currentConfig.systemPrompt,
    feedbackSignals
  );

  try {
    const retro = await createStructuredMessage({
      systemPrompt: 'You are a self-improvement analyst for AI agents. Be specific and actionable.',
      userContent: prompt,
      schema: weeklyRetroSchema,
      temperature: 0.5,
    });

    // Store weekly summary
    await prisma.summary.create({
      data: {
        channelId: channel.id,
        type: SummaryType.WEEKLY,
        period,
        content: retro as unknown as Record<string, unknown>,
        messageCount: feedbackSignals.responseCount,
      },
    });

    // Update prompt config if improvements suggested
    const hasImprovements = Object.values(retro.promptImprovements).some((v) => v !== null);

    if (hasImprovements || retro.newBehaviorRules.length > 0) {
      // Create new prompt version
      const newVersion = currentConfig.version + 1;

      // Apply improvements to the prompt (simplified - would be more sophisticated in production)
      let updatedPrompt = currentConfig.systemPrompt;

      if (retro.promptImprovements.instructionDepth) {
        updatedPrompt += `\n\n## ADDITIONAL INSTRUCTIONS\n${retro.promptImprovements.instructionDepth}`;
      }

      if (retro.newBehaviorRules.length > 0) {
        updatedPrompt += `\n\n## NEW RULES (v${newVersion})\n${retro.newBehaviorRules.map((r) => `- ${r}`).join('\n')}`;
      }

      // Deactivate old config
      await prisma.promptConfig.updateMany({
        where: { channelId: channel.id },
        data: { isActive: false },
      });

      // Create new config
      await prisma.promptConfig.create({
        data: {
          channelId: channel.id,
          version: newVersion,
          systemPrompt: updatedPrompt,
          behaviorRules: {
            ...(currentConfig.behaviorRules as object),
            weeklyUpdates: retro.newBehaviorRules,
          },
          performanceScore: retro.performanceScore,
          improvementNotes: retro.keyRecommendation,
        },
      });

      // Update channel prompt version
      await prisma.channel.update({
        where: { id: channel.id },
        data: { promptVersion: newVersion },
      });

      log.info(
        { channelId: channel.id, newVersion, performanceScore: retro.performanceScore },
        'Prompt config updated from weekly retro'
      );
    }

    log.info(
      {
        channelId: channel.id,
        period,
        performanceScore: retro.performanceScore,
      },
      'Weekly retro generated'
    );

    return retro;
  } catch (error) {
    log.error({ error, channelId: channel.id }, 'Failed to generate weekly retro');
    return null;
  }
}

// ============================================
// FORMAT SUMMARY FOR SLACK
// ============================================

export function formatDailySummaryForSlack(summary: DailySummary, date: string): string {
  const sections: string[] = [];

  sections.push(`📊 *Daily Summary — ${date}*`);
  sections.push('');
  sections.push(summary.summary);

  if (summary.keyUpdates.length > 0) {
    sections.push('');
    sections.push('*Key Updates:*');
    summary.keyUpdates.forEach((u) => sections.push(`• ${u}`));
  }

  if (summary.decisions.length > 0) {
    sections.push('');
    sections.push('*Decisions Made:*');
    summary.decisions.forEach((d) => sections.push(`✅ ${d}`));
  }

  if (summary.actionItems.length > 0) {
    sections.push('');
    sections.push('*Action Items:*');
    summary.actionItems.forEach((a) => {
      const owner = a.owner ? ` (${a.owner})` : '';
      const due = a.dueDate ? ` — Due: ${a.dueDate}` : '';
      const priority = a.priority === 'high' ? '🔴' : a.priority === 'medium' ? '🟡' : '⚪';
      sections.push(`${priority} ${a.task}${owner}${due}`);
    });
  }

  if (summary.blockers.length > 0) {
    sections.push('');
    sections.push('*Blockers:*');
    summary.blockers.forEach((b) => sections.push(`🚫 ${b}`));
  }

  if (summary.wins.length > 0) {
    sections.push('');
    sections.push('*Wins:*');
    summary.wins.forEach((w) => sections.push(`🎉 ${w}`));
  }

  if (summary.opportunities.length > 0) {
    sections.push('');
    sections.push('*Opportunities:*');
    summary.opportunities.forEach((o) => sections.push(`💡 ${o}`));
  }

  if (summary.followUps.length > 0) {
    sections.push('');
    sections.push('*Needs Follow-up:*');
    summary.followUps.forEach((f) => sections.push(`📌 ${f}`));
  }

  return sections.join('\n');
}

export function formatWeeklyRetroForSlack(retro: WeeklyRetro, period: string): string {
  const sections: string[] = [];

  sections.push(`📈 *Weekly Agent Retro — ${period}*`);
  sections.push('');
  sections.push(`*Performance Score: ${retro.performanceScore}/10*`);

  if (retro.weeklyInsights.wins.length > 0) {
    sections.push('');
    sections.push('*What Worked:*');
    retro.weeklyInsights.wins.forEach((w) => sections.push(`✅ ${w}`));
  }

  if (retro.weeklyInsights.gaps.length > 0) {
    sections.push('');
    sections.push('*Areas for Improvement:*');
    retro.weeklyInsights.gaps.forEach((g) => sections.push(`⚠️ ${g}`));
  }

  if (retro.weeklyInsights.patterns.length > 0) {
    sections.push('');
    sections.push('*Patterns Observed:*');
    retro.weeklyInsights.patterns.forEach((p) => sections.push(`📊 ${p}`));
  }

  sections.push('');
  sections.push(`*Key Recommendation:* ${retro.keyRecommendation}`);

  if (retro.newBehaviorRules.length > 0) {
    sections.push('');
    sections.push('*New Rules Added:*');
    retro.newBehaviorRules.forEach((r) => sections.push(`📝 ${r}`));
  }

  return sections.join('\n');
}
