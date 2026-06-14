import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const configSchema = z.object({
  // Slack
  slack: z.object({
    botToken: z.string().startsWith('xoxb-'),
    signingSecret: z.string().min(1),
    appToken: z.string().startsWith('xapp-').optional(),
    appId: z.string().optional(),
  }),

  // Anthropic
  anthropic: z.object({
    apiKey: z.string().startsWith('sk-ant-'),
    model: z.string().default('claude-sonnet-4-20250514'),
    maxTokens: z.number().default(4096),
    requestsPerMinute: z.number().default(50),
  }),

  // Database
  database: z.object({
    url: z.string().url(),
  }),

  // Redis
  redis: z.object({
    url: z.string().url(),
  }),

  // OpenAI (for embeddings)
  openai: z.object({
    apiKey: z.string().optional(),
    embeddingModel: z.string().default('text-embedding-3-small'),
  }),

  // Google Drive
  googleDrive: z.object({
    enabled: z.boolean().default(false),
    credentialsPath: z.string().optional(),
    credentialsBase64: z.string().optional(),
  }),

  // Google Calendar
  googleCalendar: z.object({
    enabled: z.boolean().default(false),
    credentialsPath: z.string().optional(),
    credentialsBase64: z.string().optional(),
    calendarId: z.string().default('primary'),
  }),

  // Application
  app: z.object({
    nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
    logLevel: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
    port: z.number().default(3000),
    timezone: z.string().default('America/New_York'),
  }),

  // Security
  security: z.object({
    encryptionKey: z.string().optional(),
    piiRedactPatterns: z.array(z.string()).default([]),
  }),

  // Features
  features: z.object({
    enableGoogleDrive: z.boolean().default(false),
    enableGoogleCalendar: z.boolean().default(false),
    enableProactiveMessages: z.boolean().default(true),
    enableWeeklyRetro: z.boolean().default(true),
    enableCalendarNotifications: z.boolean().default(true),
  }),
});

export type Config = z.infer<typeof configSchema>;

function loadConfig(): Config {
  const raw = {
    slack: {
      botToken: process.env.SLACK_BOT_TOKEN,
      signingSecret: process.env.SLACK_SIGNING_SECRET,
      appToken: process.env.SLACK_APP_TOKEN,
      appId: process.env.SLACK_APP_ID,
    },
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY,
      model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514',
      maxTokens: parseInt(process.env.CLAUDE_MAX_TOKENS || '4096', 10),
      requestsPerMinute: parseInt(process.env.CLAUDE_REQUESTS_PER_MINUTE || '50', 10),
    },
    database: {
      url: process.env.DATABASE_URL,
    },
    redis: {
      url: process.env.REDIS_URL || 'redis://localhost:6379',
    },
    openai: {
      apiKey: process.env.OPENAI_API_KEY,
      embeddingModel: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
    },
    googleDrive: {
      enabled: process.env.ENABLE_GOOGLE_DRIVE === 'true',
      credentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
      credentialsBase64: process.env.GOOGLE_CREDENTIALS_BASE64,
    },
    googleCalendar: {
      enabled: process.env.ENABLE_GOOGLE_CALENDAR === 'true',
      credentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
      credentialsBase64: process.env.GOOGLE_CREDENTIALS_BASE64,
      calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary',
    },
    app: {
      nodeEnv: process.env.NODE_ENV || 'development',
      logLevel: process.env.LOG_LEVEL || 'info',
      port: parseInt(process.env.PORT || '3000', 10),
      timezone: process.env.TZ || 'America/New_York',
    },
    security: {
      encryptionKey: process.env.ENCRYPTION_KEY,
      piiRedactPatterns: process.env.PII_REDACT_PATTERNS?.split(',') || [],
    },
    features: {
      enableGoogleDrive: process.env.ENABLE_GOOGLE_DRIVE === 'true',
      enableGoogleCalendar: process.env.ENABLE_GOOGLE_CALENDAR === 'true',
      enableProactiveMessages: process.env.ENABLE_PROACTIVE_MESSAGES !== 'false',
      enableWeeklyRetro: process.env.ENABLE_WEEKLY_RETRO !== 'false',
      enableCalendarNotifications: process.env.ENABLE_CALENDAR_NOTIFICATIONS !== 'false',
    },
  };

  return configSchema.parse(raw);
}

export const config = loadConfig();
