# Setup Checklist

Complete these steps in order. Each takes 2-5 minutes.

---

## Phase 1: Slack App (15 min total)

### Create Slack App
- [ ] Go to [api.slack.com/apps](https://api.slack.com/apps)
- [ ] Click **Create New App** → **From scratch**
- [ ] Name: `Channel Agent` (or your preference)
- [ ] Select your workspace
- [ ] Click **Create App**

### Configure Bot Permissions
- [ ] Go to **OAuth & Permissions** (left sidebar)
- [ ] Scroll to **Scopes** → **Bot Token Scopes**
- [ ] Add these scopes:
  - `chat:write`
  - `channels:history`
  - `channels:read`
  - `commands`
  - `reactions:write`
  - `users:read`

### Enable Socket Mode
- [ ] Go to **Socket Mode** (left sidebar)
- [ ] Toggle **Enable Socket Mode** ON
- [ ] Click **Generate** to create app-level token
- [ ] Name: `socket-token`
- [ ] Add scope: `connections:write`
- [ ] Click **Generate**
- [ ] **SAVE THIS TOKEN** (starts with `xapp-`): `________________`

### Subscribe to Events
- [ ] Go to **Event Subscriptions** (left sidebar)
- [ ] Toggle **Enable Events** ON
- [ ] Expand **Subscribe to bot events**
- [ ] Add these events:
  - `message.channels`
  - `app_mention`
- [ ] Click **Save Changes**

### Create Slash Command
- [ ] Go to **Slash Commands** (left sidebar)
- [ ] Click **Create New Command**
- [ ] Command: `/agent`
- [ ] Description: `Interact with the AI agent`
- [ ] Usage Hint: `[setup|status|mode|memory|help]`
- [ ] Click **Save**

### Install to Workspace
- [ ] Go to **Install App** (left sidebar)
- [ ] Click **Install to Workspace**
- [ ] Click **Allow**
- [ ] **SAVE Bot Token** (starts with `xoxb-`): `________________`

### Get Signing Secret
- [ ] Go to **Basic Information** (left sidebar)
- [ ] Scroll to **App Credentials**
- [ ] **SAVE Signing Secret**: `________________`

---

## Phase 2: Anthropic API (5 min)

- [ ] Go to [console.anthropic.com](https://console.anthropic.com)
- [ ] Sign up or log in
- [ ] Go to **API Keys**
- [ ] Click **Create Key**
- [ ] Name: `slack-agent`
- [ ] **SAVE API Key** (starts with `sk-ant-`): `________________`
- [ ] Add $20 credit (covers ~2 months of light usage)

---

## Phase 3: Deploy to Render (10 min)

### Create Account
- [ ] Go to [render.com](https://render.com)
- [ ] Sign up with GitHub (recommended)

### Deploy via Blueprint
- [ ] Fork/clone the repo to your GitHub
- [ ] In Render dashboard: **New** → **Blueprint**
- [ ] Connect your GitHub repo
- [ ] Select the repo containing `render.yaml`
- [ ] Click **Apply**

### Set Environment Variables
After deploy starts, go to the web service and add secrets:
- [ ] `SLACK_BOT_TOKEN` = your xoxb- token
- [ ] `SLACK_SIGNING_SECRET` = your signing secret
- [ ] `SLACK_APP_TOKEN` = your xapp- token
- [ ] `ANTHROPIC_API_KEY` = your sk-ant- key

### Initialize Database
- [ ] Wait for first deploy to complete (will fail - that's OK)
- [ ] Go to the PostgreSQL service in Render
- [ ] Copy the **Internal Connection String**
- [ ] Go to the web service → **Shell** tab
- [ ] Run: `npx prisma db push`
- [ ] Redeploy the web service

### Verify Deployment
- [ ] Check logs show "Slack Channel Agent is running!"
- [ ] Visit `https://your-app.onrender.com/health` → should show `{"status":"healthy"}`

---

## Phase 4: First Channel (5 min)

### Add Bot to Channel
- [ ] In Slack, go to any channel (or create `#agent-test`)
- [ ] Click channel name → **Integrations** → **Add apps**
- [ ] Find and add your bot

### Configure the Channel
- [ ] Type: `/agent setup client="Test Client" industry="SEO" goal="Test the system"`
- [ ] Should see confirmation message

### Test It
- [ ] Type: `@Channel Agent what is our goal?`
- [ ] Should get a response within 10 seconds
- [ ] Type: `/agent status`
- [ ] Should see channel stats

---

## Phase 5: Go Live

### Add Real Client Channel
- [ ] Create channel `#client-{name}`
- [ ] Add bot to channel
- [ ] Run `/agent setup client="Client Name" industry="Industry" goal="Their goal"`

### Daily Summary
- [ ] Summaries post at 9 AM by default
- [ ] Change with: Update `dailySummaryTime` in database (advanced)

### Monitor
- [ ] Check Render logs for errors
- [ ] Check Anthropic dashboard for API usage
- [ ] After 1 week: Review if summaries are useful

---

## Quick Reference

### Slash Commands
```
/agent setup client="X" industry="Y" goal="Z"  - Configure channel
/agent status                                   - View stats
/agent mode [quiet|normal|proactive]           - Change behavior
/agent memory stats                            - View memory count
/agent memory pin <important info>             - Save SOP
/agent help                                    - Show all commands
```

### Talking to the Agent
```
@agent what decisions have we made?
@agent summarize this week
@agent what are our blockers?
@agent what should we focus on next?
```

### Troubleshooting
| Issue | Fix |
|-------|-----|
| Bot not responding | Check Render logs, verify tokens |
| "I haven't been set up" | Run `/agent setup` in that channel |
| Database errors | Re-run `npx prisma db push` |
| Rate limits | Wait 1 minute, retry |

---

## Your Saved Credentials

Fill these in as you go:

```
SLACK_BOT_TOKEN=xoxb-___________________________
SLACK_SIGNING_SECRET=___________________________
SLACK_APP_TOKEN=xapp-___________________________
ANTHROPIC_API_KEY=sk-ant-_______________________
```

**Keep this secure. Don't commit to git.**
