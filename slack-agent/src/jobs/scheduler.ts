import cron from 'node-cron';
import { WebClient } from '@slack/web-api';
import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { config } from '../config.js';
import {
  generateDailySummary,
  generateWeeklyRetro,
  formatDailySummaryForSlack,
  formatWeeklyRetroForSlack,
} from '../memory/summarize.js';
import { checkForProactiveInsight } from '../agent/respond.js';
import {
  getUpcomingEvents,
  matchEventsToChannels,
  formatEventNotification,
  formatDailyCalendarDigest,
  getTodaysEventsForChannel,
} from '../integrations/google-calendar.js';
import { format, isToday, isTomorrow, addHours, isBefore } from 'date-fns';

const log = createChildLogger({ module: 'scheduler' });

let slackClient: WebClient | null = null;

export function initializeScheduler(client: WebClient): void {
  slackClient = client;

  // ============================================
  // DAILY SUMMARY JOB
  // Runs every hour, checks which channels need summaries
  // ============================================
  cron.schedule('0 * * * *', async () => {
    log.info('Running hourly summary check');
    await runDailySummaries();
  });

  // ============================================
  // WEEKLY RETRO JOB
  // Runs every Monday at 9 AM
  // ============================================
  if (config.features.enableWeeklyRetro) {
    cron.schedule('0 9 * * 1', async () => {
      log.info('Running weekly retro job');
      await runWeeklyRetros();
    });
  }

  // ============================================
  // PROACTIVE INSIGHTS JOB
  // Runs every 4 hours for PROACTIVE mode channels
  // ============================================
  if (config.features.enableProactiveMessages) {
    cron.schedule('0 */4 * * *', async () => {
      log.info('Running proactive insights check');
      await runProactiveInsights();
    });
  }

  // ============================================
  // CALENDAR NOTIFICATIONS
  // Morning digest at 8 AM + alerts for meetings starting in 1 hour
  // ============================================
  if (config.features.enableGoogleCalendar && config.features.enableCalendarNotifications) {
    // Morning calendar digest at 8 AM
    cron.schedule('0 8 * * *', async () => {
      log.info('Running morning calendar digest');
      await runMorningCalendarDigest();
    });

    // Check for upcoming meetings every 30 minutes
    cron.schedule('*/30 * * * *', async () => {
      log.info('Checking for upcoming meetings');
      await runUpcomingMeetingAlerts();
    });
  }

  log.info('Scheduler initialized with cron jobs');
}

// ============================================
// DAILY SUMMARIES
// ============================================

async function runDailySummaries(): Promise<void> {
  if (!slackClient) {
    log.warn('Slack client not initialized');
    return;
  }

  const now = new Date();
  const currentHour = now.getHours();
  const currentMinute = now.getMinutes();

  // Get channels that should receive summaries at this hour
  const channels = await prisma.channel.findMany({
    where: {
      mode: { in: ['NORMAL', 'PROACTIVE'] },
    },
  });

  for (const channel of channels) {
    // Parse scheduled time (HH:MM format)
    const [scheduledHour] = channel.dailySummaryTime.split(':').map(Number);

    // Check if it's time for this channel's summary (within the hour)
    if (currentHour === scheduledHour && currentMinute < 5) {
      log.info({ channelId: channel.id, channelName: channel.name }, 'Generating daily summary');

      try {
        const yesterday = new Date(now);
        yesterday.setDate(yesterday.getDate() - 1);

        const summary = await generateDailySummary(channel, yesterday);

        if (summary) {
          const formattedSummary = formatDailySummaryForSlack(
            summary,
            format(yesterday, 'MMMM d, yyyy')
          );

          await slackClient.chat.postMessage({
            channel: channel.slackChannelId,
            text: formattedSummary,
            mrkdwn: true,
          });

          // Mark as posted
          await prisma.summary.updateMany({
            where: {
              channelId: channel.id,
              period: format(yesterday, 'yyyy-MM-dd'),
              type: 'DAILY',
            },
            data: { postedToSlack: true },
          });

          log.info({ channelId: channel.id }, 'Daily summary posted to Slack');
        }
      } catch (error) {
        log.error({ error, channelId: channel.id }, 'Failed to generate/post daily summary');
      }
    }
  }
}

// ============================================
// WEEKLY RETROS
// ============================================

async function runWeeklyRetros(): Promise<void> {
  if (!slackClient) {
    log.warn('Slack client not initialized');
    return;
  }

  const channels = await prisma.channel.findMany({
    where: {
      mode: { in: ['NORMAL', 'PROACTIVE'] },
    },
  });

  for (const channel of channels) {
    log.info({ channelId: channel.id, channelName: channel.name }, 'Generating weekly retro');

    try {
      const retro = await generateWeeklyRetro(channel);

      if (retro) {
        const now = new Date();
        const period = format(now, "'Week of' MMMM d");

        const formattedRetro = formatWeeklyRetroForSlack(retro, period);

        await slackClient.chat.postMessage({
          channel: channel.slackChannelId,
          text: formattedRetro,
          mrkdwn: true,
        });

        log.info({ channelId: channel.id }, 'Weekly retro posted to Slack');
      }
    } catch (error) {
      log.error({ error, channelId: channel.id }, 'Failed to generate/post weekly retro');
    }
  }
}

// ============================================
// PROACTIVE INSIGHTS
// ============================================

async function runProactiveInsights(): Promise<void> {
  if (!slackClient) {
    log.warn('Slack client not initialized');
    return;
  }

  const channels = await prisma.channel.findMany({
    where: {
      mode: 'PROACTIVE',
    },
  });

  for (const channel of channels) {
    try {
      const insight = await checkForProactiveInsight(channel);

      if (insight && insight.shouldPost) {
        await slackClient.chat.postMessage({
          channel: channel.slackChannelId,
          text: `💡 *${insight.title}*\n\n${insight.message}`,
          mrkdwn: true,
        });

        log.info(
          { channelId: channel.id, insightType: insight.insightType },
          'Proactive insight posted'
        );
      }
    } catch (error) {
      log.error({ error, channelId: channel.id }, 'Failed to check/post proactive insight');
    }
  }
}

// ============================================
// MANUAL TRIGGER FUNCTIONS
// ============================================

export async function triggerDailySummary(channelId: string): Promise<void> {
  if (!slackClient) {
    throw new Error('Slack client not initialized');
  }

  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    throw new Error('Channel not found');
  }

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  const summary = await generateDailySummary(channel, yesterday);

  if (summary) {
    const formattedSummary = formatDailySummaryForSlack(
      summary,
      format(yesterday, 'MMMM d, yyyy')
    );

    await slackClient.chat.postMessage({
      channel: channelId,
      text: formattedSummary,
      mrkdwn: true,
    });
  }
}

export async function triggerWeeklyRetro(channelId: string): Promise<void> {
  if (!slackClient) {
    throw new Error('Slack client not initialized');
  }

  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    throw new Error('Channel not found');
  }

  const retro = await generateWeeklyRetro(channel);

  if (retro) {
    const period = format(new Date(), "'Week of' MMMM d");
    const formattedRetro = formatWeeklyRetroForSlack(retro, period);

    await slackClient.chat.postMessage({
      channel: channelId,
      text: formattedRetro,
      mrkdwn: true,
    });
  }
}

// ============================================
// CALENDAR NOTIFICATIONS
// ============================================

async function runMorningCalendarDigest(): Promise<void> {
  if (!slackClient) {
    log.warn('Slack client not initialized');
    return;
  }

  const channels = await prisma.channel.findMany({
    where: {
      clientName: { not: null },
      mode: { in: ['NORMAL', 'PROACTIVE'] },
    },
  });

  for (const channel of channels) {
    try {
      const todaysEvents = await getTodaysEventsForChannel(channel.id);

      if (todaysEvents.length > 0) {
        const digest = formatDailyCalendarDigest(todaysEvents);

        await slackClient.chat.postMessage({
          channel: channel.slackChannelId,
          text: digest,
          mrkdwn: true,
        });

        log.info(
          { channelId: channel.id, eventCount: todaysEvents.length },
          'Posted morning calendar digest'
        );
      }
    } catch (error) {
      log.error({ error, channelId: channel.id }, 'Failed to post calendar digest');
    }
  }
}

// Track which meetings we've already alerted about
const alertedMeetings = new Set<string>();

async function runUpcomingMeetingAlerts(): Promise<void> {
  if (!slackClient) {
    log.warn('Slack client not initialized');
    return;
  }

  try {
    // Get events for the next 2 hours
    const events = await getUpcomingEvents('primary', 1);
    const now = new Date();
    const oneHourFromNow = addHours(now, 1);

    // Match events to channels
    const channelEvents = await matchEventsToChannels(events);

    for (const { channelSlackId, event } of channelEvents) {
      // Only alert for meetings starting in the next hour
      if (isBefore(event.start, oneHourFromNow) && isBefore(now, event.start)) {
        const alertKey = `${channelSlackId}-${event.id}`;

        // Don't alert twice
        if (alertedMeetings.has(alertKey)) {
          continue;
        }

        alertedMeetings.add(alertKey);

        // Clean up old alerts (keep set from growing forever)
        if (alertedMeetings.size > 1000) {
          const iterator = alertedMeetings.values();
          for (let i = 0; i < 500; i++) {
            const val = iterator.next().value;
            if (val) alertedMeetings.delete(val);
          }
        }

        const notification = formatEventNotification(event);

        await slackClient.chat.postMessage({
          channel: channelSlackId,
          text: `:bell: *Meeting starting soon*\n\n${notification}`,
          mrkdwn: true,
        });

        log.info(
          { channelId: channelSlackId, eventId: event.id, summary: event.summary },
          'Posted meeting alert'
        );
      }
    }
  } catch (error) {
    log.error({ error }, 'Failed to run upcoming meeting alerts');
  }
}
