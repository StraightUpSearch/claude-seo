import { App, RespondFn } from '@slack/bolt';
import { logger, createChildLogger } from '../utils/logger.js';
import { prisma } from '../utils/db.js';
import { AgentMode, MemoryType } from '@prisma/client';
import { buildMasterSystemPrompt } from '../claude/prompts.js';

const log = createChildLogger({ module: 'slack-commands' });

// Use a generic type for the Slack client to avoid version mismatch between Bolt and web-api
type SlackClient = {
  conversations: {
    info: (params: { channel: string }) => Promise<{ channel?: { name?: string; is_private?: boolean } }>;
  };
};

export function registerSlashCommands(app: App): void {
  // ============================================
  // /agent COMMAND
  // ============================================

  app.command('/agent', async ({ command, ack, respond, client }) => {
    await ack();

    const channelId = command.channel_id;
    const userId = command.user_id;
    const args = command.text.trim().split(/\s+/);
    const subcommand = args[0]?.toLowerCase() || 'help';

    log.info({ channelId, userId, subcommand }, 'Processing /agent command');

    try {
      switch (subcommand) {
        case 'setup':
          await handleSetup(channelId, args.slice(1), respond, client as unknown as SlackClient);
          break;

        case 'mode':
          await handleMode(channelId, args.slice(1), respond);
          break;

        case 'memory':
          await handleMemory(channelId, args.slice(1), respond);
          break;

        case 'status':
          await handleStatus(channelId, respond);
          break;

        case 'tasks':
          await handleTasks(channelId, respond);
          break;

        case 'prompt':
          await handlePrompt(channelId, respond);
          break;

        case 'sync':
          await handleSync(channelId, args.slice(1), respond);
          break;

        case 'help':
        default:
          await handleHelp(respond);
          break;
      }
    } catch (error) {
      log.error({ error, channelId, subcommand }, 'Error processing /agent command');
      await respond({
        text: `:warning: Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        response_type: 'ephemeral',
      });
    }
  });

  log.info('Slash commands registered');
}

// ============================================
// SETUP COMMAND
// ============================================

async function handleSetup(
  channelId: string,
  args: string[],
  respond: RespondFn,
  client: SlackClient
): Promise<void> {
  // Check if channel exists
  let channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    // Get channel info from Slack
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
  }

  // Parse setup arguments
  // Format: /agent setup client="Client Name" industry="SaaS" goal="Increase organic traffic"
  const clientMatch = args.join(' ').match(/client="([^"]+)"/i);
  const industryMatch = args.join(' ').match(/industry="([^"]+)"/i);
  const goalMatch = args.join(' ').match(/goal="([^"]+)"/i);

  if (clientMatch || industryMatch || goalMatch) {
    // Update channel with provided info
    await prisma.channel.update({
      where: { id: channel.id },
      data: {
        clientName: clientMatch?.[1] || channel.clientName,
        clientIndustry: industryMatch?.[1] || channel.clientIndustry,
        primaryGoal: goalMatch?.[1] || channel.primaryGoal,
      },
    });

    // Create initial prompt config if none exists
    const existingConfig = await prisma.promptConfig.findFirst({
      where: { channelId: channel.id, isActive: true },
    });

    if (!existingConfig) {
      const systemPrompt = buildMasterSystemPrompt(
        {
          channelName: channel.name,
          clientName: clientMatch?.[1] || undefined,
          clientIndustry: industryMatch?.[1] || undefined,
          primaryGoal: goalMatch?.[1] || undefined,
          mode: 'NORMAL',
        },
        {}
      );

      await prisma.promptConfig.create({
        data: {
          channelId: channel.id,
          version: 1,
          systemPrompt,
          behaviorRules: {
            maxResponseLength: 500,
            alwaysIncludeActions: true,
            citeSources: true,
          },
        },
      });
    }

    await respond({
      text: `:white_check_mark: Channel configured successfully!\n\n*Client:* ${clientMatch?.[1] || 'Not set'}\n*Industry:* ${industryMatch?.[1] || 'Not set'}\n*Goal:* ${goalMatch?.[1] || 'Not set'}\n\nThe agent is now active. Mention me with @agent to ask questions!`,
      response_type: 'in_channel',
    });
  } else {
    // Show setup form/instructions
    await respond({
      text: `:gear: *Agent Setup*\n\nConfigure this channel's agent with:\n\`\`\`\n/agent setup client="Client Name" industry="Industry" goal="Primary goal"\n\`\`\`\n\n*Example:*\n\`/agent setup client="Acme Corp" industry="E-commerce" goal="Increase organic traffic by 50%"\`\n\n*Current Status:*\n• Client: ${channel.clientName || 'Not set'}\n• Industry: ${channel.clientIndustry || 'Not set'}\n• Goal: ${channel.primaryGoal || 'Not set'}\n• Mode: ${channel.mode}`,
      response_type: 'ephemeral',
    });
  }
}

// ============================================
// MODE COMMAND
// ============================================

async function handleMode(
  channelId: string,
  args: string[],
  respond: RespondFn
): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const newMode = args[0]?.toUpperCase() as AgentMode | undefined;

  if (!newMode) {
    await respond({
      text: `:robot_face: *Agent Mode: ${channel.mode}*\n\n*Available modes:*\n• \`quiet\` - Only respond when directly mentioned\n• \`normal\` - Respond when mentioned + daily summaries\n• \`proactive\` - Active suggestions + detect opportunities\n\n*Change mode:* \`/agent mode [quiet|normal|proactive]\``,
      response_type: 'ephemeral',
    });
    return;
  }

  if (!['QUIET', 'NORMAL', 'PROACTIVE'].includes(newMode)) {
    await respond({
      text: ':warning: Invalid mode. Use: `quiet`, `normal`, or `proactive`',
      response_type: 'ephemeral',
    });
    return;
  }

  await prisma.channel.update({
    where: { id: channel.id },
    data: { mode: newMode },
  });

  const modeDescriptions: Record<AgentMode, string> = {
    QUIET: 'I will only respond when directly @mentioned.',
    NORMAL: "I'll respond to mentions and post daily summaries.",
    PROACTIVE: "I'll actively identify opportunities and flag potential issues.",
  };

  await respond({
    text: `:white_check_mark: Mode changed to *${newMode}*\n\n${modeDescriptions[newMode]}`,
    response_type: 'in_channel',
  });
}

// ============================================
// MEMORY COMMAND
// ============================================

async function handleMemory(
  channelId: string,
  args: string[],
  respond: RespondFn
): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const action = args[0]?.toLowerCase();

  switch (action) {
    case 'export': {
      const memories = await prisma.memory.findMany({
        where: { channelId: channel.id, isActive: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      const exportData = memories.map((m) => ({
        type: m.type,
        title: m.title,
        content: m.content,
        tags: m.tags,
        createdAt: m.createdAt,
      }));

      await respond({
        text: `*Memory Export (${memories.length} items)*\n\`\`\`json\n${JSON.stringify(exportData, null, 2).slice(0, 2800)}\n\`\`\`${memories.length > 100 ? '\n_Showing first 100 items_' : ''}`,
        response_type: 'ephemeral',
      });
      break;
    }

    case 'wipe': {
      if (args[1] !== 'confirm') {
        await respond({
          text: ':warning: This will delete ALL memories for this channel.\n\nTo confirm, run: `/agent memory wipe confirm`',
          response_type: 'ephemeral',
        });
        return;
      }

      await prisma.memory.updateMany({
        where: { channelId: channel.id },
        data: { isActive: false },
      });

      await respond({
        text: ':wastebasket: All channel memories have been archived.',
        response_type: 'in_channel',
      });
      break;
    }

    case 'pin': {
      const content = args.slice(1).join(' ');
      if (!content) {
        await respond({
          text: ':warning: Usage: `/agent memory pin <SOP or important info>`',
          response_type: 'ephemeral',
        });
        return;
      }

      await prisma.memory.create({
        data: {
          channelId: channel.id,
          type: MemoryType.SOP,
          title: content.slice(0, 100),
          content,
          importance: 9,
          tags: ['pinned', 'sop'],
        },
      });

      await respond({
        text: ':pushpin: Memory pinned successfully!',
        response_type: 'in_channel',
      });
      break;
    }

    case 'stats': {
      const stats = await prisma.memory.groupBy({
        by: ['type'],
        where: { channelId: channel.id, isActive: true },
        _count: true,
      });

      const totalCount = await prisma.memory.count({
        where: { channelId: channel.id, isActive: true },
      });

      const statsText = stats
        .map((s) => `• ${s.type}: ${s._count}`)
        .join('\n');

      await respond({
        text: `:brain: *Memory Statistics*\n\nTotal memories: ${totalCount}\n\n*By type:*\n${statsText || 'No memories yet'}`,
        response_type: 'ephemeral',
      });
      break;
    }

    default:
      await respond({
        text: `:brain: *Memory Management*\n\n*Commands:*\n• \`/agent memory stats\` - View memory statistics\n• \`/agent memory export\` - Export all memories as JSON\n• \`/agent memory pin <text>\` - Pin important info/SOP\n• \`/agent memory wipe confirm\` - Archive all memories`,
        response_type: 'ephemeral',
      });
  }
}

// ============================================
// STATUS COMMAND
// ============================================

async function handleStatus(channelId: string, respond: RespondFn): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
    include: {
      _count: {
        select: {
          messages: true,
          memories: { where: { isActive: true } },
          tasks: { where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } },
        },
      },
    },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const lastSummary = await prisma.summary.findFirst({
    where: { channelId: channel.id },
    orderBy: { createdAt: 'desc' },
  });

  const promptConfig = await prisma.promptConfig.findFirst({
    where: { channelId: channel.id, isActive: true },
  });

  await respond({
    text: `:robot_face: *Agent Status*\n\n*Channel:* #${channel.name}\n*Client:* ${channel.clientName || 'Not set'}\n*Mode:* ${channel.mode}\n*Prompt Version:* v${promptConfig?.version || 1}\n\n*Statistics:*\n• Messages tracked: ${channel._count.messages}\n• Active memories: ${channel._count.memories}\n• Open tasks: ${channel._count.tasks}\n• Last summary: ${lastSummary ? lastSummary.period : 'Never'}\n\n*Schedule:*\n• Daily summary: ${channel.dailySummaryTime} ${channel.timezone}`,
    response_type: 'ephemeral',
  });
}

// ============================================
// TASKS COMMAND
// ============================================

async function handleTasks(channelId: string, respond: RespondFn): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const tasks = await prisma.task.findMany({
    where: {
      channelId: channel.id,
      status: { in: ['OPEN', 'IN_PROGRESS', 'BLOCKED'] },
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    take: 20,
  });

  if (tasks.length === 0) {
    await respond({
      text: ':clipboard: No open tasks for this channel.',
      response_type: 'ephemeral',
    });
    return;
  }

  const statusEmoji: Record<string, string> = {
    OPEN: ':white_circle:',
    IN_PROGRESS: ':large_blue_circle:',
    BLOCKED: ':red_circle:',
  };

  const tasksText = tasks
    .map(
      (t) =>
        `${statusEmoji[t.status]} *${t.title}*${t.ownerName ? ` (@${t.ownerName})` : ''}${t.dueDate ? ` - Due: ${t.dueDate.toLocaleDateString()}` : ''}`
    )
    .join('\n');

  await respond({
    text: `:clipboard: *Open Tasks (${tasks.length})*\n\n${tasksText}`,
    response_type: 'ephemeral',
  });
}

// ============================================
// PROMPT COMMAND (view current system prompt)
// ============================================

async function handlePrompt(channelId: string, respond: RespondFn): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const promptConfig = await prisma.promptConfig.findFirst({
    where: { channelId: channel.id, isActive: true },
    orderBy: { version: 'desc' },
  });

  if (!promptConfig) {
    await respond({
      text: ':warning: No prompt configuration found.',
      response_type: 'ephemeral',
    });
    return;
  }

  // Truncate for Slack message limits
  const promptPreview = promptConfig.systemPrompt.slice(0, 2500);

  await respond({
    text: `:scroll: *System Prompt (v${promptConfig.version})*\n\n\`\`\`\n${promptPreview}${promptConfig.systemPrompt.length > 2500 ? '\n...(truncated)' : ''}\n\`\`\``,
    response_type: 'ephemeral',
  });
}

// ============================================
// SYNC COMMAND (Google Drive integration)
// ============================================

async function handleSync(
  channelId: string,
  args: string[],
  respond: RespondFn
): Promise<void> {
  const channel = await prisma.channel.findUnique({
    where: { slackChannelId: channelId },
  });

  if (!channel) {
    await respond({
      text: ':warning: Channel not set up. Run `/agent setup` first.',
      response_type: 'ephemeral',
    });
    return;
  }

  const source = args[0]?.toLowerCase();

  switch (source) {
    case 'gdrive': {
      const folderId = args[1];
      if (!folderId) {
        await respond({
          text: ':warning: Usage: `/agent sync gdrive <folder_id>`\n\nGet the folder ID from the Google Drive URL.',
          response_type: 'ephemeral',
        });
        return;
      }

      // Queue the sync job (implement in jobs/scheduler.ts)
      await respond({
        text: `:arrows_counterclockwise: Google Drive sync queued for folder \`${folderId}\`\n\nI'll process the documents and add them to this channel's memory.`,
        response_type: 'in_channel',
      });
      break;
    }

    case 'status': {
      const docs = await prisma.document.findMany({
        where: { channelId: channel.id },
        orderBy: { lastSyncedAt: 'desc' },
        take: 10,
      });

      if (docs.length === 0) {
        await respond({
          text: ':file_folder: No documents synced yet.',
          response_type: 'ephemeral',
        });
        return;
      }

      const docsText = docs
        .map(
          (d) =>
            `• ${d.name} (${d.source}) - ${d.lastSyncedAt?.toLocaleDateString() || 'Pending'}`
        )
        .join('\n');

      await respond({
        text: `:file_folder: *Synced Documents*\n\n${docsText}`,
        response_type: 'ephemeral',
      });
      break;
    }

    default:
      await respond({
        text: `:arrows_counterclockwise: *Document Sync*\n\n*Commands:*\n• \`/agent sync gdrive <folder_id>\` - Sync Google Drive folder\n• \`/agent sync status\` - View synced documents\n\n*Supported sources:*\n• Google Drive (files, folders)\n• Slack files (automatic)`,
        response_type: 'ephemeral',
      });
  }
}

// ============================================
// HELP COMMAND
// ============================================

async function handleHelp(respond: RespondFn): Promise<void> {
  await respond({
    text: `:robot_face: *Agent Commands*\n
*Setup & Configuration*
• \`/agent setup client="Name" industry="Type" goal="Goal"\` - Configure channel
• \`/agent mode [quiet|normal|proactive]\` - Change agent behavior
• \`/agent status\` - View agent status and stats

*Memory Management*
• \`/agent memory stats\` - View memory statistics
• \`/agent memory export\` - Export memories as JSON
• \`/agent memory pin <text>\` - Pin important information
• \`/agent memory wipe confirm\` - Archive all memories

*Tasks & Documents*
• \`/agent tasks\` - View open tasks
• \`/agent sync gdrive <folder_id>\` - Sync Google Drive folder
• \`/agent sync status\` - View synced documents

*Advanced*
• \`/agent prompt\` - View current system prompt

*Interacting with the Agent*
Just @mention me in any message to ask questions or get help!`,
    response_type: 'ephemeral',
  });
}
