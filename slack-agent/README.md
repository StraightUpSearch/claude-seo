# Slack Channel Agent

An autonomous Claude-powered AI agent that runs per Slack channel, providing persistent memory, daily summaries, proactive insights, and self-improvement capabilities.

## Features

- **Channel-Scoped Memory**: Each channel maintains isolated context (client info, decisions, SOPs, tasks)
- **Message Classification**: Automatically identifies high-signal messages (decisions, tasks, blockers, wins)
- **Semantic Search**: Vector-based retrieval for relevant context when answering questions
- **Daily Summaries**: Automated summaries with action items, decisions, and blockers
- **Weekly Retrospectives**: Self-improvement through prompt versioning and performance analysis
- **Proactive Insights**: Detect stalled projects, opportunities, and risks
- **Google Drive Integration**: Ingest and search documents from shared folders
- **Multi-Client Support**: One channel per client with strict confidentiality

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Slack Workspace                          │
├─────────────────────────────────────────────────────────────────┤
│  #client-acme     #client-beta     #internal-ops                │
│       │                │                │                       │
└───────┼────────────────┼────────────────┼───────────────────────┘
        │                │                │
        ▼                ▼                ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Slack Bolt App (Events API)                  │
│  • Message events    • @mentions    • Slash commands            │
└─────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────┐
│                     Message Processing Pipeline                  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │ Classify     │→ │ Store        │→ │ Create       │          │
│  │ (Claude)     │  │ (Postgres)   │  │ Memory       │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
└─────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────┐
│                        Memory System                             │
│  ┌──────────────────────┐  ┌──────────────────────┐            │
│  │ PostgreSQL           │  │ pgvector             │            │
│  │ • Channels           │  │ • Embeddings         │            │
│  │ • Messages           │  │ • Semantic Search    │            │
│  │ • Tasks              │  │                      │            │
│  └──────────────────────┘  └──────────────────────┘            │
└─────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Agent Response Engine                       │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │ Retrieve     │→ │ Build        │→ │ Generate     │          │
│  │ Context      │  │ Prompt       │  │ Response     │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
└─────────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Scheduled Jobs                              │
│  • Daily summaries (per channel schedule)                       │
│  • Weekly retrospectives (Mondays)                              │
│  • Proactive insights (every 4 hours for PROACTIVE channels)    │
└─────────────────────────────────────────────────────────────────┘
```

## Quick Start

### Prerequisites

- Node.js 20+
- PostgreSQL 15+ with pgvector extension
- Redis (for job queue)
- Slack workspace with admin access
- Anthropic API key
- OpenAI API key (for embeddings)

### 1. Clone and Install

```bash
cd slack-agent
npm install
```

### 2. Set Up PostgreSQL with pgvector

```bash
# Using Docker
docker run -d \
  --name postgres-vector \
  -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=slack_agent \
  -p 5432:5432 \
  pgvector/pgvector:pg16

# Or install pgvector on existing Postgres
# See: https://github.com/pgvector/pgvector
```

### 3. Set Up Redis

```bash
# Using Docker
docker run -d --name redis -p 6379:6379 redis:alpine
```

### 4. Configure Environment

```bash
cp .env.example .env
# Edit .env with your credentials
```

### 5. Run Database Migrations

```bash
npm run db:push
# Or for production:
npm run db:migrate
```

### 6. Start the App

```bash
# Development (with hot reload)
npm run dev

# Production
npm run build
npm start
```

## Slack App Setup

### Step 1: Create Slack App

1. Go to [api.slack.com/apps](https://api.slack.com/apps)
2. Click **Create New App** → **From scratch**
3. Name it (e.g., "Channel Agent") and select your workspace

### Step 2: Configure Bot Token Scopes

Navigate to **OAuth & Permissions** → **Scopes** → **Bot Token Scopes**:

```
channels:history     # Read public channel messages
channels:read        # List channels
chat:write           # Post messages
commands             # Handle slash commands
files:read           # Read shared files
groups:history       # Read private channel messages (optional)
reactions:read       # Track feedback (optional)
users:read           # Get user info
```

### Step 3: Enable Socket Mode (Recommended for Development)

1. Go to **Socket Mode** → Enable
2. Generate an App-Level Token with `connections:write` scope
3. Save the token as `SLACK_APP_TOKEN`

### Step 4: Subscribe to Events

Navigate to **Event Subscriptions** → Enable Events

Subscribe to these bot events:
```
message.channels     # Public channel messages
message.groups       # Private channel messages (if using)
app_mention          # @mentions
file_shared          # File uploads
reaction_added       # Feedback tracking (optional)
```

### Step 5: Create Slash Command

Navigate to **Slash Commands** → **Create New Command**:

```
Command: /agent
Request URL: https://your-domain.com/slack/events (or leave blank for Socket Mode)
Description: Interact with the AI agent
Usage Hint: [setup|mode|memory|status|tasks|help]
```

### Step 6: Install to Workspace

1. Go to **Install App**
2. Click **Install to Workspace**
3. Copy the **Bot User OAuth Token** → `SLACK_BOT_TOKEN`
4. Copy the **Signing Secret** from Basic Information → `SLACK_SIGNING_SECRET`

### Step 7: Add Bot to Channels

In Slack, go to each channel and:
1. Click channel name → **Integrations** → **Add apps**
2. Add your bot

## Usage Guide

### Setting Up a Client Channel

1. Create a channel for the client (e.g., `#client-acme`)
2. Add the bot to the channel
3. Run setup:

```
/agent setup client="Acme Corp" industry="SaaS" goal="Increase organic traffic by 50%"
```

### Interacting with the Agent

**Ask questions** by @mentioning the bot:
```
@agent What decisions have we made about the homepage redesign?
@agent What are our current blockers?
@agent Summarize last week's progress
```

**Change behavior modes**:
```
/agent mode quiet      # Only respond when mentioned
/agent mode normal     # Mentions + daily summaries (default)
/agent mode proactive  # Active opportunity detection
```

**Manage memory**:
```
/agent memory stats    # View memory statistics
/agent memory pin <important info>  # Pin SOP or key info
/agent memory export   # Export as JSON
/agent memory wipe confirm  # Clear all memories
```

**Sync documents**:
```
/agent sync gdrive <folder_id>  # Sync Google Drive folder
/agent sync status              # View synced documents
```

**View status**:
```
/agent status  # Channel configuration and stats
/agent tasks   # Open tasks
/agent prompt  # Current system prompt
```

### What the Agent Does Automatically

| Event | Action |
|-------|--------|
| New message | Classify, store, create memory if high-signal |
| @mention | Retrieve context, generate grounded response |
| Daily (configurable time) | Post summary of yesterday's activity |
| Weekly (Mondays) | Self-review, update prompts, post retro |
| Every 4 hours (PROACTIVE mode) | Check for insights to surface |

### Best Practices

**DO:**
- Be specific when asking questions
- Pin important SOPs and decisions with `/agent memory pin`
- Sync relevant Google Drive folders
- Review weekly retros for prompt improvements
- Use `@agent` for questions that need context

**DON'T:**
- Share sensitive credentials in channels
- Expect real-time responses for large queries
- Mix multiple clients in one channel
- Ignore the agent's questions for clarification

## Deployment

### Render

1. Create a new Web Service
2. Connect your repository
3. Set environment variables
4. Build command: `npm run build && npm run db:migrate`
5. Start command: `npm start`

### Fly.io

```bash
fly launch
fly secrets set SLACK_BOT_TOKEN=xoxb-...
fly secrets set ANTHROPIC_API_KEY=sk-ant-...
# ... set all secrets
fly deploy
```

### Docker

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
RUN npm run build
CMD ["npm", "start"]
```

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `SLACK_BOT_TOKEN` | Yes | Bot OAuth token (xoxb-...) |
| `SLACK_SIGNING_SECRET` | Yes | Request verification |
| `SLACK_APP_TOKEN` | No | For Socket Mode (xapp-...) |
| `ANTHROPIC_API_KEY` | Yes | Claude API key |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `REDIS_URL` | No | Redis connection string |
| `OPENAI_API_KEY` | Yes | For embeddings |
| `GOOGLE_APPLICATION_CREDENTIALS` | No | Google Drive service account |
| `ENABLE_GOOGLE_DRIVE` | No | Enable Drive integration |
| `ENABLE_PROACTIVE_MESSAGES` | No | Enable proactive insights |
| `ENABLE_WEEKLY_RETRO` | No | Enable self-improvement |

## Ops Runbook

### Creating a New Client Channel

1. Create channel `#client-{name}` in Slack
2. Add the bot to the channel
3. Run `/agent setup client="Name" industry="Industry" goal="Goal"`
4. Pin initial SOPs: `/agent memory pin Our standard process is...`
5. Sync relevant docs: `/agent sync gdrive <folder_id>`
6. Set mode: `/agent mode normal` (or `proactive` for active management)

### Monitoring

Check logs for:
- `Agent response generated` - successful responses
- `Daily summary posted` - scheduled summaries working
- `Failed to generate` - errors needing attention

### Troubleshooting

**Bot not responding:**
1. Check if bot is added to channel
2. Verify `SLACK_BOT_TOKEN` is correct
3. Check for rate limiting in logs

**Summaries not posting:**
1. Check channel's `dailySummaryTime` setting
2. Verify timezone configuration
3. Check scheduler logs

**Memory search returning wrong results:**
1. Verify embeddings are being generated (check `OPENAI_API_KEY`)
2. Run `/agent memory stats` to see memory counts
3. Check pgvector index is created

### Rate Limits

- Claude: 50 requests/minute (configurable)
- Slack: 1 message/second to channels
- OpenAI Embeddings: 3000 requests/minute

## Security

- **Channel Isolation**: Memories and context are strictly scoped to channels
- **Signing Verification**: All Slack requests verified
- **PII Redaction**: Configurable regex patterns to redact sensitive data
- **Encryption**: Optional encryption key for sensitive stored data
- **No Cross-Channel Leaks**: Agent cannot access or reference other channels

## API Reference

### Slash Commands

| Command | Description |
|---------|-------------|
| `/agent help` | Show all commands |
| `/agent setup` | Configure channel |
| `/agent mode [quiet\|normal\|proactive]` | Set behavior mode |
| `/agent memory [stats\|export\|pin\|wipe]` | Manage memories |
| `/agent status` | View channel status |
| `/agent tasks` | List open tasks |
| `/agent sync [gdrive\|status]` | Document sync |
| `/agent prompt` | View system prompt |

### Event Handling

| Event | Handler |
|-------|---------|
| `message.channels` | Classify, store, create memory |
| `app_mention` | Generate contextual response |
| `file_shared` | Store file reference |
| `reaction_added` | Track feedback signals |

## Development

```bash
# Install dependencies
npm install

# Generate Prisma client
npm run db:generate

# Run in development mode
npm run dev

# Run tests
npm test

# Type check
npm run typecheck

# Lint
npm run lint
```

## License

MIT

---

Built for SEO agencies who want AI-powered channel operators that learn and improve over time.
