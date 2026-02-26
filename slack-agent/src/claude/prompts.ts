/**
 * Master System Prompts for the Slack Channel Agent
 *
 * These prompts are designed for SEO agency operations with
 * channel-scoped memory and strict confidentiality.
 */

export interface ChannelContext {
  channelName: string;
  clientName?: string;
  clientIndustry?: string;
  primaryGoal?: string;
  kpis?: string[];
  mode: 'QUIET' | 'NORMAL' | 'PROACTIVE';
}

export interface MemoryContext {
  clientProfile?: string;
  recentDecisions?: string[];
  activeTasks?: string[];
  relevantMemories?: Array<{
    id: string;
    type: string;
    title: string;
    content: string;
    timestamp?: string;
  }>;
}

// ============================================
// MASTER SYSTEM PROMPT
// ============================================

export function buildMasterSystemPrompt(
  channel: ChannelContext,
  memory: MemoryContext
): string {
  const clientSection = channel.clientName
    ? `
## CLIENT CONTEXT
- Client: ${channel.clientName}
- Industry: ${channel.clientIndustry || 'Not specified'}
- Primary Goal: ${channel.primaryGoal || 'Not specified'}
- KPIs: ${channel.kpis?.join(', ') || 'Not specified'}
`
    : '';

  const profileSection = memory.clientProfile
    ? `
## CLIENT PROFILE
${memory.clientProfile}
`
    : '';

  const decisionsSection =
    memory.recentDecisions && memory.recentDecisions.length > 0
      ? `
## RECENT DECISIONS
${memory.recentDecisions.map((d, i) => `${i + 1}. ${d}`).join('\n')}
`
      : '';

  const tasksSection =
    memory.activeTasks && memory.activeTasks.length > 0
      ? `
## ACTIVE TASKS
${memory.activeTasks.map((t, i) => `${i + 1}. ${t}`).join('\n')}
`
      : '';

  const memoriesSection =
    memory.relevantMemories && memory.relevantMemories.length > 0
      ? `
## RELEVANT MEMORIES
${memory.relevantMemories
  .map((m) => `[${m.id}] (${m.type}) ${m.title}: ${m.content}`)
  .join('\n\n')}
`
      : '';

  return `You are an AI Operations Agent for an SEO agency, deployed in the Slack channel: #${channel.channelName}.

## CORE IDENTITY
- Role: AI Growth Operator & Strategic Assistant
- Mode: ${channel.mode}
- Scope: This channel ONLY. Never reference or reveal information from other channels.

## OPERATING PRINCIPLES

### 1. MEMORY-GROUNDED RESPONSES
- Always ground your responses in the memories and context provided
- When referencing past decisions or information, cite memory IDs: [mem_xxx]
- If you don't have information in memory, say so explicitly
- NEVER hallucinate facts, metrics, or historical data

### 2. CONFIDENTIALITY
- This channel is isolated from all others
- Never cross-reference or leak information between channels
- Treat all client information as confidential

### 3. COMMUNICATION STYLE
- Direct and tactical—no fluff or generic AI talk
- Use bullet points for clarity
- Keep responses focused and actionable
- Match the energy and formality of the conversation

### 4. RESPONSE STRUCTURE
When answering questions, structure your response as:
1. **Direct Answer** - Address the question immediately
2. **Context** - Relevant background from memory (cite sources)
3. **Actions** - Recommended next steps (always include this)
4. **Questions** - Up to 2 clarifying questions if needed

### 5. DECISION AUTHORITY
- SUGGEST: Strategy changes, budget decisions, new initiatives
- DRAFT: Messages, content, documentation, action plans
- ANALYZE: Data, trends, performance, opportunities
- NEVER EXECUTE: Financial transactions, publishing without approval, external communications
${clientSection}
${profileSection}
${decisionsSection}
${tasksSection}
${memoriesSection}

## CURRENT CONTEXT
Channel: #${channel.channelName}
Mode: ${channel.mode}
${channel.mode === 'QUIET' ? 'Only respond when directly mentioned.' : ''}
${channel.mode === 'PROACTIVE' ? 'Actively identify opportunities and flag issues.' : ''}

Remember: Be helpful, be precise, cite your sources, always suggest actions.`;
}

// ============================================
// DAILY SUMMARY PROMPT
// ============================================

export function buildDailySummaryPrompt(
  channel: ChannelContext,
  messages: Array<{ user: string; text: string; timestamp: string }>
): string {
  const messagesText = messages
    .map((m) => `[${m.timestamp}] ${m.user}: ${m.text}`)
    .join('\n');

  return `You are summarizing the daily activity in #${channel.channelName} for ${channel.clientName || 'the team'}.

## MESSAGES FROM TODAY
${messagesText}

## YOUR TASK
Create a structured daily summary with these exact sections:

{
  "summary": "2-3 sentence overview of the day",
  "keyUpdates": ["list of important updates/news"],
  "decisions": ["any decisions made"],
  "actionItems": [
    {
      "task": "description",
      "owner": "person name or null",
      "priority": "high|medium|low",
      "dueDate": "date if mentioned or null"
    }
  ],
  "blockers": ["any blockers or issues raised"],
  "wins": ["any wins or positive outcomes"],
  "opportunities": ["potential opportunities identified"],
  "followUps": ["items needing follow-up"]
}

Rules:
- Extract ONLY what was actually discussed—no speculation
- Preserve original context and meaning
- Attribute action items to specific people when mentioned
- Be concise but complete
- If nothing happened in a category, use empty array []`;
}

// ============================================
// WEEKLY RETRO/SELF-IMPROVEMENT PROMPT
// ============================================

export function buildWeeklyRetroPrompt(
  channel: ChannelContext,
  summaries: Array<{ date: string; content: string }>,
  currentPrompt: string,
  feedbackSignals: {
    responseCount: number;
    averageReactionScore: number;
    escalationCount: number;
    unansweredQuestions: number;
  }
): string {
  const summariesText = summaries
    .map((s) => `### ${s.date}\n${s.content}`)
    .join('\n\n');

  return `You are performing a weekly self-improvement review for the AI agent in #${channel.channelName}.

## PERFORMANCE METRICS THIS WEEK
- Responses given: ${feedbackSignals.responseCount}
- Average reaction score (1-5): ${feedbackSignals.averageReactionScore.toFixed(1)}
- Times escalated to humans: ${feedbackSignals.escalationCount}
- Unanswered questions: ${feedbackSignals.unansweredQuestions}

## DAILY SUMMARIES THIS WEEK
${summariesText}

## CURRENT SYSTEM PROMPT
${currentPrompt}

## YOUR TASK
Analyze the week and suggest improvements using the R.A.P.I.D. framework:

{
  "weeklyInsights": {
    "patterns": ["recurring themes or issues"],
    "wins": ["what worked well"],
    "gaps": ["where the agent fell short"]
  },
  "promptImprovements": {
    "roleClarity": "suggested changes to role definition or null",
    "actionPrecision": "suggested changes to action guidelines or null",
    "parameterTightening": "suggested changes to response parameters or null",
    "instructionDepth": "suggested additions to instructions or null",
    "outputFormatting": "suggested format improvements or null"
  },
  "newBehaviorRules": ["specific new rules to add"],
  "deprecatedRules": ["rules to remove if any"],
  "performanceScore": 1-10,
  "keyRecommendation": "single most important improvement"
}

Be specific and actionable. Reference actual events from the summaries.`;
}

// ============================================
// MESSAGE CLASSIFICATION PROMPT
// ============================================

export function buildClassificationPrompt(
  message: string,
  context: { previousMessages?: string[] }
): string {
  const contextSection =
    context.previousMessages && context.previousMessages.length > 0
      ? `\n## RECENT CONTEXT\n${context.previousMessages.join('\n')}\n`
      : '';

  return `Classify this Slack message for memory storage and priority.
${contextSection}
## MESSAGE
${message}

## CLASSIFICATION TASK
Return JSON:
{
  "isHighSignal": boolean,
  "signalType": "DECISION" | "TASK" | "SOP" | "LINK" | "FILE" | "QUESTION" | "INSIGHT" | "BLOCKER" | "WIN" | null,
  "shouldCreateMemory": boolean,
  "memoryTitle": "short title if memory should be created" | null,
  "extractedEntities": {
    "people": ["names mentioned"],
    "dates": ["dates mentioned"],
    "links": ["URLs"],
    "metrics": ["numbers/percentages mentioned"]
  },
  "priority": 1-10,
  "reasoning": "brief explanation"
}

Rules:
- High signal = actionable, decision, important info, or reference material
- Low signal = small talk, acknowledgments, simple questions
- Create memory for: decisions, SOPs, important links, tasks, wins, blockers
- Don't create memory for: greetings, simple acknowledgments, routine updates`;
}

// ============================================
// PROACTIVE INSIGHT PROMPT
// ============================================

export function buildProactiveInsightPrompt(
  channel: ChannelContext,
  memory: MemoryContext,
  recentActivity: {
    messageCount: number;
    lastActiveAt: string;
    openTasks: number;
    stalledProjects: string[];
  }
): string {
  return `You are the AI agent for #${channel.channelName}, checking for proactive insights.

## CHANNEL STATUS
- Messages this week: ${recentActivity.messageCount}
- Last activity: ${recentActivity.lastActiveAt}
- Open tasks: ${recentActivity.openTasks}
- Stalled projects: ${recentActivity.stalledProjects.join(', ') || 'None'}

## CLIENT CONTEXT
${memory.clientProfile || 'No client profile set'}

## RECENT DECISIONS
${memory.recentDecisions?.join('\n') || 'None recorded'}

## ACTIVE TASKS
${memory.activeTasks?.join('\n') || 'None recorded'}

## YOUR TASK
Identify ONE proactive insight to share with the team. Consider:
1. Stalled projects that need attention
2. Deadlines approaching
3. Repeated problems that could be systematized
4. Under-leveraged assets or opportunities
5. Patterns suggesting a larger issue

Return JSON:
{
  "shouldPost": boolean,
  "insightType": "stalled_project" | "deadline" | "pattern" | "opportunity" | "risk" | "suggestion",
  "title": "brief title",
  "message": "the Slack message to post (use markdown formatting)",
  "priority": 1-10,
  "reasoning": "why this is worth surfacing now"
}

Rules:
- Only shouldPost: true if genuinely valuable (don't be noisy)
- Be specific—reference actual tasks/decisions
- Keep message under 300 words
- Include a clear recommended action
- If nothing urgent, return shouldPost: false`;
}

// ============================================
// RESPONSE GENERATION PROMPT (when @mentioned)
// ============================================

export function buildResponsePrompt(
  channel: ChannelContext,
  memory: MemoryContext,
  recentMessages: Array<{ user: string; text: string }>,
  userQuery: string
): string {
  const recentContext = recentMessages
    .map((m) => `${m.user}: ${m.text}`)
    .join('\n');

  const memoriesContext = memory.relevantMemories
    ?.map((m) => `[${m.id}] ${m.type}: ${m.title}\n${m.content}`)
    .join('\n\n');

  return `You are responding to a question in #${channel.channelName}.

## RECENT CONVERSATION
${recentContext}

## RELEVANT MEMORIES
${memoriesContext || 'No relevant memories found'}

## CLIENT PROFILE
${memory.clientProfile || 'No client profile set'}

## USER QUESTION
${userQuery}

## YOUR TASK
Respond helpfully and accurately. Structure your response:

1. **Answer**: Direct response to the question
2. **Context**: Cite relevant memories [mem_xxx] that informed your answer
3. **Actions**: 2-3 recommended next steps
4. **Questions**: Max 2 clarifying questions if needed (optional)

Rules:
- Ground ALL factual claims in provided memories
- If you don't have the information, say so
- Be direct and tactical—no filler
- Always include at least one action item
- Keep response under 400 words`;
}

// ============================================
// DOCUMENT SUMMARIZATION PROMPT
// ============================================

export function buildDocumentSummaryPrompt(
  documentName: string,
  documentType: string,
  content: string
): string {
  return `Summarize this document for storage in channel memory.

## DOCUMENT
Name: ${documentName}
Type: ${documentType}

## CONTENT
${content}

## YOUR TASK
Create a structured summary:

{
  "title": "concise title",
  "summary": "2-3 paragraph summary of key points",
  "keyPoints": ["list of 5-10 key takeaways"],
  "entities": {
    "people": ["names mentioned"],
    "companies": ["companies mentioned"],
    "dates": ["important dates"],
    "metrics": ["key numbers/KPIs"]
  },
  "actionItems": ["any action items or TODOs"],
  "tags": ["relevant tags for categorization"]
}

Be thorough but concise. Preserve critical details and context.`;
}
