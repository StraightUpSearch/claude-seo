import { App, GenericMessageEvent } from '@slack/bolt';
import { logger, createChildLogger } from '../utils/logger.js';
import { prisma } from '../utils/db.js';
import { classifyMessage, createMemoryFromMessage } from '../memory/store.js';
import { handleAgentMention } from '../agent/respond.js';

const log = createChildLogger({ module: 'slack-events' });

// Track processed events to prevent duplicates
const processedEvents = new Set<string>();
const MAX_PROCESSED_EVENTS = 10000;

function dedupeEvent(eventId: string): boolean {
  if (processedEvents.has(eventId)) {
    return false;
  }
  processedEvents.add(eventId);

  // Cleanup old events to prevent memory leak
  if (processedEvents.size > MAX_PROCESSED_EVENTS) {
    const iterator = processedEvents.values();
    for (let i = 0; i < 1000; i++) {
      const val = iterator.next().value;
      if (val) processedEvents.delete(val);
    }
  }

  return true;
}

export function registerEventHandlers(app: App): void {
  // ============================================
  // MESSAGE EVENTS
  // ============================================

  app.event('message', async ({ event, client, context }) => {
    const messageEvent = event as GenericMessageEvent;

    // Skip bot messages (including our own)
    if (messageEvent.subtype === 'bot_message' || messageEvent.bot_id) {
      return;
    }

    // Skip message edits and deletions for now
    if (messageEvent.subtype === 'message_changed' || messageEvent.subtype === 'message_deleted') {
      return;
    }

    const eventId = `${messageEvent.channel}-${messageEvent.ts}`;
    if (!dedupeEvent(eventId)) {
      log.debug({ eventId }, 'Duplicate event, skipping');
      return;
    }

    const channelId = messageEvent.channel;
    const messageTs = messageEvent.ts;
    const threadTs = messageEvent.thread_ts;
    const userId = messageEvent.user;
    const text = messageEvent.text || '';

    log.info({ channelId, messageTs, userId }, 'Processing message event');

    try {
      // Get or create channel record
      let channel = await prisma.channel.findUnique({
        where: { slackChannelId: channelId },
      });

      if (!channel) {
        // Fetch channel info from Slack
        const channelInfo = await client.conversations.info({ channel: channelId });
        const channelName = (channelInfo.channel as { name?: string })?.name || channelId;
        const isPrivate = (channelInfo.channel as { is_private?: boolean })?.is_private || false;

        channel = await prisma.channel.create({
          data: {
            slackChannelId: channelId,
            name: channelName,
            isPrivate,
          },
        });
        log.info({ channelId, channelName }, 'Created new channel record');
      }

      // Get user info
      let userName: string | undefined;
      try {
        const userInfo = await client.users.info({ user: userId });
        userName = userInfo.user?.real_name || userInfo.user?.name;
      } catch {
        log.warn({ userId }, 'Could not fetch user info');
      }

      // Classify message for signal detection
      const classification = await classifyMessage(text, channelId);

      // Store the message
      const message = await prisma.message.create({
        data: {
          channelId: channel.id,
          slackTs: messageTs,
          threadTs: threadTs || null,
          userId,
          userName,
          text,
          rawJson: JSON.parse(JSON.stringify(messageEvent)),
          isHighSignal: classification.isHighSignal,
          signalType: classification.signalType,
        },
      });

      log.info(
        { messageId: message.id, isHighSignal: classification.isHighSignal },
        'Message stored'
      );

      // Create memory if high signal
      if (classification.shouldCreateMemory && classification.memoryTitle) {
        await createMemoryFromMessage(channel.id, message, classification);
        log.info({ messageId: message.id }, 'Memory created from message');
      }
    } catch (error) {
      log.error({ error, channelId, messageTs }, 'Error processing message event');
    }
  });

  // ============================================
  // APP MENTION EVENTS
  // ============================================

  app.event('app_mention', async ({ event, client, say }) => {
    const eventId = `mention-${event.channel}-${event.ts}`;
    if (!dedupeEvent(eventId)) {
      return;
    }

    const channelId = event.channel;
    const userId = event.user ?? 'unknown';
    const text = event.text || '';
    // event.ts is always present for app_mention events
    const threadTs = (event.thread_ts ?? event.ts) as string;

    log.info({ channelId, userId }, 'Processing app mention');

    try {
      // Get channel from database
      const channel = await prisma.channel.findUnique({
        where: { slackChannelId: channelId },
      });

      if (!channel) {
        await say({
          text: "I haven't been set up for this channel yet. Use `/agent setup` to configure me.",
          thread_ts: threadTs,
        });
        return;
      }

      // Show typing indicator
      // Note: Slack doesn't have a direct typing indicator API for bots,
      // but we can add a reaction to show we're processing
      try {
        await client.reactions.add({
          channel: channelId,
          timestamp: event.ts,
          name: 'eyes',
        });
      } catch {
        // Ignore reaction errors
      }

      // Generate response using the agent
      const response = await handleAgentMention(channel, text, userId, threadTs);

      // Remove processing indicator
      try {
        await client.reactions.remove({
          channel: channelId,
          timestamp: event.ts,
          name: 'eyes',
        });
      } catch {
        // Ignore reaction errors
      }

      // Send response
      await say({
        text: response,
        thread_ts: threadTs,
        mrkdwn: true,
      });

      log.info({ channelId }, 'Agent response sent');
    } catch (error) {
      log.error({ error, channelId }, 'Error handling app mention');

      await say({
        text: "Sorry, I encountered an error processing your request. Please try again.",
        thread_ts: threadTs,
      });
    }
  });

  // ============================================
  // FILE SHARED EVENTS
  // ============================================

  app.event('file_shared', async ({ event, client }) => {
    const eventId = `file-${event.file_id}`;
    if (!dedupeEvent(eventId)) {
      return;
    }

    const fileId = event.file_id;
    const channelId = event.channel_id;

    log.info({ fileId, channelId }, 'Processing file shared event');

    try {
      // Get file info
      const fileInfo = await client.files.info({ file: fileId });
      const file = fileInfo.file;

      if (!file) {
        log.warn({ fileId }, 'Could not get file info');
        return;
      }

      // Get channel from database
      const channel = await prisma.channel.findUnique({
        where: { slackChannelId: channelId },
      });

      if (!channel) {
        return;
      }

      // Store file reference
      const existingDoc = await prisma.document.findUnique({
        where: {
          channelId_source_externalId: {
            channelId: channel.id,
            source: 'SLACK_FILE',
            externalId: fileId,
          },
        },
      });

      if (existingDoc) {
        log.debug({ fileId }, 'File already stored');
        return;
      }

      await prisma.document.create({
        data: {
          channelId: channel.id,
          source: 'SLACK_FILE',
          externalId: fileId,
          name: file.name || 'Untitled',
          mimeType: file.mimetype || 'application/octet-stream',
          url: file.url_private,
        },
      });

      log.info({ fileId, fileName: file.name }, 'File reference stored');

      // TODO: Queue file for content extraction if it's a supported type
      // (PDF, DOC, TXT, etc.)
    } catch (error) {
      log.error({ error, fileId }, 'Error processing file shared event');
    }
  });

  // ============================================
  // REACTION EVENTS (for feedback signals)
  // ============================================

  app.event('reaction_added', async ({ event }) => {
    // Track positive reactions to agent messages for feedback loop
    // This helps the weekly retro understand what's working

    const { reaction, item, user } = event;

    if (item.type !== 'message') return;

    // Check if this is a reaction to an agent message
    // For now, just log it - full implementation would check bot_id
    log.debug({ reaction, channel: item.channel, ts: item.ts, user }, 'Reaction added');
  });

  log.info('Event handlers registered');
}
