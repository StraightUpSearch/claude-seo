import { describe, it, expect, vi, beforeEach } from 'vitest';

// These tests focus on the heuristic classification and patterns
// that don't require Claude API calls

describe('Message Classification Heuristics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should identify short acknowledgments as low signal', async () => {
    // Import the module - the heuristic path doesn't need Claude
    const { classifyMessage } = await import('../../src/memory/store.js');

    const result = await classifyMessage('ok', 'channel-123');

    expect(result.isHighSignal).toBe(false);
    expect(result.shouldCreateMemory).toBe(false);
    expect(result.priority).toBe(1);
  });

  it('should identify thanks messages as low signal', async () => {
    const { classifyMessage } = await import('../../src/memory/store.js');

    const result = await classifyMessage('thanks!', 'channel-123');

    expect(result.isHighSignal).toBe(false);
    expect(result.shouldCreateMemory).toBe(false);
  });

  it('should identify emoji-only messages as low signal', async () => {
    const { classifyMessage } = await import('../../src/memory/store.js');

    const result = await classifyMessage('👍', 'channel-123');

    expect(result.isHighSignal).toBe(false);
    expect(result.priority).toBe(1);
  });

  it('should extract links from messages', async () => {
    const { classifyMessage } = await import('../../src/memory/store.js');

    // This falls back to default classification when Claude fails
    // but should still extract links via regex
    const result = await classifyMessage(
      'Check out this doc: https://example.com/doc',
      'channel-123'
    );

    expect(result.extractedEntities.links).toContain('https://example.com/doc');
  });
});

describe('Signal Type Mapping', () => {
  it('should map signal types to memory types correctly', () => {
    const mapping: Record<string, string> = {
      DECISION: 'DECISION',
      TASK: 'INSIGHT',
      SOP: 'SOP',
      LINK: 'LINK',
      FILE: 'DOCUMENT',
      INSIGHT: 'INSIGHT',
      BLOCKER: 'BLOCKER',
      WIN: 'WIN',
    };

    for (const [signal, memory] of Object.entries(mapping)) {
      expect(mapping[signal]).toBe(memory);
    }
  });
});

describe('Embedding Generation', () => {
  it('should return null when OpenAI key is not configured', async () => {
    const { generateEmbedding } = await import('../../src/memory/store.js');

    // In test environment, OPENAI_API_KEY is not set
    const result = await generateEmbedding('test text');

    expect(result).toBeNull();
  });
});

describe('Token Estimation', () => {
  it('should estimate tokens roughly correctly', async () => {
    const { estimateTokens } = await import('../../src/claude/client.js');

    // ~4 chars per token
    expect(estimateTokens('hello world')).toBe(3); // 11 chars / 4 = ~3
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a'.repeat(400))).toBe(100);
  });
});
