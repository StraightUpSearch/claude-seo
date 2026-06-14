import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { z } from 'zod';

// Initialize Anthropic client
const anthropic = new Anthropic({
  apiKey: config.anthropic.apiKey,
});

// Rate limiting
let requestCount = 0;
let lastMinuteReset = Date.now();
const MAX_REQUESTS_PER_MINUTE = config.anthropic.requestsPerMinute;

async function checkRateLimit(): Promise<void> {
  const now = Date.now();
  if (now - lastMinuteReset > 60000) {
    requestCount = 0;
    lastMinuteReset = now;
  }

  if (requestCount >= MAX_REQUESTS_PER_MINUTE) {
    const waitTime = 60000 - (now - lastMinuteReset);
    logger.warn({ waitTime }, 'Rate limit reached, waiting');
    await sleep(waitTime);
    requestCount = 0;
    lastMinuteReset = Date.now();
  }

  requestCount++;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retry with exponential backoff
async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  baseDelay = 1000
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;

      // Check if it's a rate limit error
      const isRateLimit =
        error instanceof Anthropic.RateLimitError ||
        (error instanceof Error && error.message.includes('rate limit'));

      // Check if it's a retryable error
      const isRetryable =
        isRateLimit ||
        error instanceof Anthropic.APIConnectionError ||
        (error instanceof Error && 'status' in error && (error as { status: number }).status >= 500);

      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }

      const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 1000;
      logger.warn(
        { attempt: attempt + 1, maxRetries, delay, error: lastError.message },
        'Retrying Claude API call'
      );
      await sleep(delay);
    }
  }

  throw lastError;
}

// Tool definitions for Claude
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// Message creation with optional tools
export interface CreateMessageOptions {
  systemPrompt: string;
  userContent: string;
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
}

export interface MessageResponse {
  content: string;
  toolCalls?: Array<{
    id: string;
    name: string;
    input: Record<string, unknown>;
  }>;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
  stopReason: string;
}

export async function createMessage(
  options: CreateMessageOptions
): Promise<MessageResponse> {
  await checkRateLimit();

  const { systemPrompt, userContent, tools, maxTokens, temperature } = options;

  return withRetry(async () => {
    const response = await anthropic.messages.create({
      model: config.anthropic.model,
      max_tokens: maxTokens ?? config.anthropic.maxTokens,
      temperature: temperature ?? 0.7,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content: userContent,
        },
      ],
      ...(tools && tools.length > 0 ? { tools } : {}),
    });

    // Extract text content
    let content = '';
    const toolCalls: MessageResponse['toolCalls'] = [];

    for (const block of response.content) {
      if (block.type === 'text') {
        content += block.text;
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          input: block.input as Record<string, unknown>,
        });
      }
    }

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
      stopReason: response.stop_reason ?? 'unknown',
    };
  });
}

// Structured output with JSON parsing
export async function createStructuredMessage<T>(
  options: CreateMessageOptions & { schema: z.ZodSchema<T> }
): Promise<T> {
  const { schema, ...messageOptions } = options;

  // Modify the prompt to request JSON output
  const jsonPrompt = `${messageOptions.systemPrompt}

IMPORTANT: You MUST respond with ONLY valid JSON that matches the expected schema. No markdown, no explanations, just the JSON object.`;

  const response = await createMessage({
    ...messageOptions,
    systemPrompt: jsonPrompt,
  });

  // Parse and validate the JSON response
  try {
    // Handle potential markdown code blocks
    let jsonStr = response.content.trim();
    if (jsonStr.startsWith('```json')) {
      jsonStr = jsonStr.slice(7);
    } else if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.slice(3);
    }
    if (jsonStr.endsWith('```')) {
      jsonStr = jsonStr.slice(0, -3);
    }
    jsonStr = jsonStr.trim();

    const parsed = JSON.parse(jsonStr);
    return schema.parse(parsed);
  } catch (error) {
    logger.error(
      { error, response: response.content },
      'Failed to parse structured response'
    );
    throw new Error(`Failed to parse Claude response as JSON: ${error}`);
  }
}

// Conversation with multiple turns (for complex interactions)
export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function createConversation(
  systemPrompt: string,
  messages: ConversationMessage[],
  tools?: ToolDefinition[]
): Promise<MessageResponse> {
  await checkRateLimit();

  return withRetry(async () => {
    const response = await anthropic.messages.create({
      model: config.anthropic.model,
      max_tokens: config.anthropic.maxTokens,
      system: systemPrompt,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      ...(tools && tools.length > 0 ? { tools } : {}),
    });

    let content = '';
    const toolCalls: MessageResponse['toolCalls'] = [];

    for (const block of response.content) {
      if (block.type === 'text') {
        content += block.text;
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          input: block.input as Record<string, unknown>,
        });
      }
    }

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
      stopReason: response.stop_reason ?? 'unknown',
    };
  });
}

// Estimate tokens (rough approximation)
export function estimateTokens(text: string): number {
  // Rough estimate: ~4 characters per token for English text
  return Math.ceil(text.length / 4);
}

// Log token usage
export function logTokenUsage(
  operation: string,
  usage: { inputTokens: number; outputTokens: number }
): void {
  logger.info(
    {
      operation,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.inputTokens + usage.outputTokens,
    },
    'Claude token usage'
  );
}
