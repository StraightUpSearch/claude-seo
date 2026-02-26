import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.app.logLevel,
  transport:
    config.app.nodeEnv === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined,
  base: {
    env: config.app.nodeEnv,
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
});

export function createChildLogger(context: Record<string, unknown>) {
  return logger.child(context);
}

// Request ID middleware for tracing
let requestIdCounter = 0;
export function generateRequestId(): string {
  requestIdCounter = (requestIdCounter + 1) % 1000000;
  return `req_${Date.now()}_${requestIdCounter.toString().padStart(6, '0')}`;
}
