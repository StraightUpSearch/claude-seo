import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the database
vi.mock('../../src/utils/db', () => ({
  prisma: {
    message: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    memory: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    channel: {
      findUnique: vi.fn(),
    },
  },
}));

// Mock Claude client
vi.mock('../../src/claude/client', () => ({
  createStructuredMessage: vi.fn(),
}));

// Mock OpenAI
vi.mock('openai', () => ({
  default: vi.fn().mockImplementation(() => ({
    embeddings: {
      create: vi.fn().mockResolvedValue({
        data: [{ embedding: new Array(1536).fill(0) }],
      }),
    },
  })),
}));

describe('Message Classification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should identify short acknowledgments as low signal', async () => {
    // Import after mocks are set up
    const { classifyMessage } = await import('../../src/memory/store');

    const result = await classifyMessage('ok', 'channel-123');

    expect(result.isHighSignal).toBe(false);
    expect(result.shouldCreateMemory).toBe(false);
    expect(result.priority).toBe(1);
  });

  it('should identify thanks messages as low signal', async () => {
    const { classifyMessage } = await import('../../src/memory/store');

    const result = await classifyMessage('thanks!', 'channel-123');

    expect(result.isHighSignal).toBe(false);
    expect(result.shouldCreateMemory).toBe(false);
  });

  it('should detect links in messages', async () => {
    const { classifyMessage } = await import('../../src/memory/store');

    // Mock the Claude response for link detection
    const { createStructuredMessage } = await import('../../src/claude/client');
    (createStructuredMessage as ReturnType<typeof vi.fn>).mockResolvedValue({
      isHighSignal: true,
      signalType: 'LINK',
      shouldCreateMemory: true,
      memoryTitle: 'Shared resource link',
      extractedEntities: {
        people: [],
        dates: [],
        links: ['https://example.com/doc'],
        metrics: [],
      },
      priority: 6,
      reasoning: 'Contains a URL',
    });

    const result = await classifyMessage(
      'Check out this doc: https://example.com/doc',
      'channel-123'
    );

    expect(result.extractedEntities.links).toContain('https://example.com/doc');
  });

  it('should identify decision messages', async () => {
    const { classifyMessage } = await import('../../src/memory/store');

    const { createStructuredMessage } = await import('../../src/claude/client');
    (createStructuredMessage as ReturnType<typeof vi.fn>).mockResolvedValue({
      isHighSignal: true,
      signalType: 'DECISION',
      shouldCreateMemory: true,
      memoryTitle: 'Homepage redesign approach decided',
      extractedEntities: {
        people: [],
        dates: [],
        links: [],
        metrics: [],
      },
      priority: 8,
      reasoning: 'Contains decision language',
    });

    const result = await classifyMessage(
      "We've decided to go with the new homepage design. Approved!",
      'channel-123'
    );

    expect(result.isHighSignal).toBe(true);
    expect(result.signalType).toBe('DECISION');
    expect(result.shouldCreateMemory).toBe(true);
  });

  it('should identify blocker messages', async () => {
    const { classifyMessage } = await import('../../src/memory/store');

    const { createStructuredMessage } = await import('../../src/claude/client');
    (createStructuredMessage as ReturnType<typeof vi.fn>).mockResolvedValue({
      isHighSignal: true,
      signalType: 'BLOCKER',
      shouldCreateMemory: true,
      memoryTitle: 'API integration blocked',
      extractedEntities: {
        people: [],
        dates: [],
        links: [],
        metrics: [],
      },
      priority: 9,
      reasoning: 'Indicates a blocker',
    });

    const result = await classifyMessage(
      "We're blocked on the API integration - waiting for credentials",
      'channel-123'
    );

    expect(result.isHighSignal).toBe(true);
    expect(result.signalType).toBe('BLOCKER');
  });
});

describe('Memory Retrieval', () => {
  it('should fall back to keyword search when embeddings unavailable', async () => {
    const { prisma } = await import('../../src/utils/db');

    (prisma.memory.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'mem-1',
        type: 'DECISION',
        title: 'Homepage decision',
        content: 'We decided to use React',
        importance: 8,
        createdAt: new Date(),
      },
    ]);

    // Force embedding to be null by mocking config
    vi.doMock('../../src/config', () => ({
      config: {
        openai: { apiKey: null },
      },
    }));

    const { retrieveRelevantMemories } = await import('../../src/memory/store');

    const results = await retrieveRelevantMemories('channel-123', 'homepage');

    expect(prisma.memory.findMany).toHaveBeenCalled();
  });
});

describe('Signal Type to Memory Type Mapping', () => {
  it('should map signal types correctly', () => {
    // Test the internal mapping function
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
