# Quick Start MVP — Running This Week

This guide strips the system to essentials: **@mention responses + daily summaries**. No vector search, no self-improvement, no Google Drive. Get it running in under an hour.

---

## What You'll Have

- Bot responds when @mentioned with grounded answers
- Daily summary posts at 9 AM with decisions/actions/blockers
- One channel = one client (isolated)
- Simple Postgres storage (no vectors)

## What's Disabled

- Semantic search (uses keyword fallback)
- Weekly self-improvement
- Google Drive sync
- Proactive insights

---

## Prerequisites

- Node.js 20+
- PostgreSQL (or use Render's free tier)
- Slack workspace admin access
- Anthropic API key ($5 credit is enough to start)

---

## Step 1: Slack App (10 min)

### 1.1 Create the App
1. Go to [api.slack.com/apps](https://api.slack.com/apps)
2. **Create New App** → **From scratch**
3. Name: `Channel Agent` (or whatever)
4. Select your workspace

### 1.2 Add Bot Scopes
**OAuth & Permissions** → **Scopes** → **Bot Token Scopes**:
```
chat:write
channels:history
channels:read
commands
app_mention
```

### 1.3 Enable Socket Mode
**Socket Mode** → Enable → Create App-Level Token:
- Name: `socket`
- Scope: `connections:write`
- **Copy the token** (starts with `xapp-`)

### 1.4 Subscribe to Events
**Event Subscriptions** → Enable → **Subscribe to bot events**:
```
message.channels
app_mention
```

### 1.5 Create Slash Command
**Slash Commands** → **Create New Command**:
```
Command: /agent
Description: Interact with the AI agent
Usage Hint: [setup|status|help]
```

### 1.6 Install to Workspace
**Install App** → **Install to Workspace** → Authorize

**Copy these values:**
- Bot User OAuth Token (`xoxb-...`)
- Signing Secret (from Basic Information)
- App Token (`xapp-...` from Step 1.3)

---

## Step 2: Database (5 min)

### Option A: Render Free Tier (Recommended)
1. Go to [render.com](https://render.com)
2. **New** → **PostgreSQL**
3. Name: `slack-agent-db`
4. Plan: **Free**
5. Copy the **Internal Database URL**

### Option B: Local Docker
```bash
docker run -d --name postgres-agent \
  -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=slack_agent \
  -p 5432:5432 \
  postgres:16
```
URL: `postgresql://postgres:password@localhost:5432/slack_agent`

---

## Step 3: Deploy (15 min)

### 3.1 Clone and Configure
```bash
cd slack-agent
cp .env.example .env
```

Edit `.env`:
```bash
# Required
SLACK_BOT_TOKEN=xoxb-your-token
SLACK_SIGNING_SECRET=your-secret
SLACK_APP_TOKEN=xapp-your-app-token
ANTHROPIC_API_KEY=sk-ant-your-key
DATABASE_URL=postgresql://...

# MVP settings (disable advanced features)
ENABLE_GOOGLE_DRIVE=false
ENABLE_WEEKLY_RETRO=false
ENABLE_PROACTIVE_MESSAGES=false

# Optional: Skip embeddings entirely
# OPENAI_API_KEY=  (leave blank)
```

### 3.2 Initialize Database
```bash
npm install
npm run db:push
```

### 3.3 Run Locally (for testing)
```bash
npm run dev
```

You should see:
```
Slack Channel Agent is running!
Bot is ready. Add it to channels to start tracking.
```

---

## Step 4: Test It (5 min)

### 4.1 Add Bot to a Channel
In Slack:
1. Go to any channel
2. Click channel name → **Integrations** → **Add apps**
3. Add your bot

### 4.2 Set Up the Channel
```
/agent setup client="Test Client" industry="SEO" goal="Test the agent"
```

### 4.3 Test @Mention
```
@agent what is our goal?
```

Expected response: Something like "Based on the setup, your goal is to test the agent..."

### 4.4 Wait for Daily Summary
Summaries post at 9 AM by default. To test immediately, you can trigger manually by calling the function (or wait).

---

## Step 5: Deploy to Render (10 min)

### 5.1 Create Web Service
1. **New** → **Web Service**
2. Connect your GitHub repo (or use "Deploy from Git URL")
3. Settings:
   - **Root Directory**: `slack-agent`
   - **Build Command**: `npm install && npm run db:push && npm run build`
   - **Start Command**: `npm start`
   - **Plan**: Free (or $7/mo for reliability)

### 5.2 Add Environment Variables
Add all your `.env` values in the Render dashboard.

### 5.3 Deploy
Click **Deploy**. Watch logs for "Slack Channel Agent is running!"

---

## Daily Operations

### Adding a New Client
1. Create `#client-name` channel in Slack
2. Add the bot to the channel
3. Run `/agent setup client="Name" industry="Type" goal="Goal"`

### Checking Status
```
/agent status
```

### Viewing What the Bot Knows
```
@agent what decisions have we made?
@agent summarize this week
```

---

## Common Issues

### Bot not responding
1. Check Render logs for errors
2. Verify bot is added to the channel
3. Check `SLACK_BOT_TOKEN` is correct

### "I haven't been set up" message
Run `/agent setup` in that channel first.

### Database connection errors
Verify `DATABASE_URL` includes `?sslmode=require` for Render PostgreSQL.

### Rate limit errors
You're sending too many messages too fast. The bot auto-retries.

---

## Upgrading Later

When ready, you can enable features one by one:

### Enable Weekly Self-Improvement
```bash
ENABLE_WEEKLY_RETRO=true
```

### Enable Semantic Search
Add OpenAI key and restart:
```bash
OPENAI_API_KEY=sk-your-key
```

### Enable Google Drive
See `docs/` for full Google Drive setup instructions.

### Enable Proactive Mode
For specific channels:
```
/agent mode proactive
```

---

## Cost for MVP

| Item | Monthly |
|------|---------|
| Render Web Service | $0-7 |
| Render PostgreSQL | $0 |
| Claude API (1 channel, light usage) | $15-30 |
| **Total** | **$15-37** |

---

## Next Steps

1. Run it for a week with one test channel
2. Watch the daily summaries — are they useful?
3. Try @mentioning with real questions
4. If it works, add a real client channel
5. Gradually enable more features

You can always come back to the full README for advanced setup.
