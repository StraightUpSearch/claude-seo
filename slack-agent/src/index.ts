import { App, LogLevel } from '@slack/bolt';
import { WebClient } from '@slack/web-api';
import { config } from './config.js';
import { logger } from './utils/logger.js';
import { connectDatabase, disconnectDatabase } from './utils/db.js';
import { registerEventHandlers } from './slack/events.js';
import { registerSlashCommands } from './slack/commands.js';
import { initializeScheduler } from './jobs/scheduler.js';
import { initializeGoogleDrive } from './integrations/google-drive.js';

async function main(): Promise<void> {
  logger.info('Starting Slack Channel Agent...');

  // Connect to database
  await connectDatabase();

  // Initialize Slack Bolt app
  const app = new App({
    token: config.slack.botToken,
    signingSecret: config.slack.signingSecret,
    // Use Socket Mode for local development
    ...(config.slack.appToken
      ? {
          socketMode: true,
          appToken: config.slack.appToken,
        }
      : {}),
    logLevel: config.app.nodeEnv === 'development' ? LogLevel.DEBUG : LogLevel.INFO,
  });

  // Register event handlers
  registerEventHandlers(app);

  // Register slash commands
  registerSlashCommands(app);

  // Initialize scheduler with Slack client
  // Create a new WebClient instance to avoid type mismatch with Bolt's internal client
  const webClient = new WebClient(config.slack.botToken);
  initializeScheduler(webClient);

  // Initialize Google Drive if enabled
  if (config.features.enableGoogleDrive) {
    await initializeGoogleDrive();
  }

  // Start the app
  const port = config.app.port;
  await app.start(port);

  logger.info({ port }, 'Slack Channel Agent is running!');
  logger.info('Bot is ready. Add it to channels to start tracking.');

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down...');
    await app.stop();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  logger.error({ error }, 'Fatal error starting application');
  process.exit(1);
});
