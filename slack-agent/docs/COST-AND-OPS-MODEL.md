# Cost & Operations Model

## Monthly Cost Estimates

### Per-Channel Costs

| Activity | Volume (busy channel) | API Cost | Notes |
|----------|----------------------|----------|-------|
| Message ingestion | 500 msgs/day | $0 | Most short messages skip Claude |
| Classification (Claude) | ~50 high-signal msgs/day | ~$15/mo | Only messages with links/decisions/tasks |
| @mention responses | ~10/day | ~$30/mo | Retrieval + response generation |
| Daily summaries | 30/mo | ~$9/mo | One summary per day |
| Weekly retros | 4/mo | ~$3/mo | Self-improvement analysis |
| Embeddings (OpenAI) | ~200/day | ~$3/mo | text-embedding-3-small |

**Per busy channel: ~$60/month**

### Quiet Channel (5 msgs/day, 1 mention/day)
~$10-15/month

### Infrastructure

| Service | Specs | Monthly Cost |
|---------|-------|--------------|
| VPS (Render/Fly) | 1GB RAM, shared CPU | $7-15 |
| PostgreSQL | 1GB storage, managed | $7-15 (or $0 on Render free tier) |
| Redis | 25MB | $0-5 (free tier available) |

**Infrastructure: $15-35/month**

### Total Monthly Estimate

| Scenario | Channels | Est. Cost |
|----------|----------|-----------|
| Pilot (1 client) | 1 | $70-95 |
| Small agency | 5 | $300-350 |
| Growing agency | 15 | $900-1000 |
| Active agency | 30 | $1800-2000 |

---

## Cost Optimization Levers

### 1. Reduce Claude calls
- Default heuristics catch 80% of low-signal messages for free
- Increase thresholds in `classifyMessage()` to skip more
- Use `QUIET` mode for low-activity channels

### 2. Use cheaper models where possible
- Summaries: Claude Haiku instead of Sonnet (~4x cheaper)
- Classification: Haiku works fine
- @mention responses: Keep Sonnet for quality

### 3. Batch operations
- Daily summaries process all messages at once (1 call)
- Don't classify every single message in real-time

### 4. Prompt caching
- Anthropic prompt caching can reduce repeat system prompt costs by 90%
- Implement `cache_control` on the master system prompt

---

## VPS Recommendations

### Recommended: Render.com
- **Web Service**: $7/month (512MB) or $15/month (1GB)
- **PostgreSQL**: Free tier (256MB) or $7/month (1GB)
- **Redis**: Free tier (25MB)
- **Pros**: Dead-simple deploy, auto-SSL, good free tiers
- **Total**: $7-22/month for infrastructure

### Alternative: Fly.io
- **App**: $5-10/month (256MB-1GB)
- **PostgreSQL**: $7/month (shared)
- **Pros**: Edge deployment, good CLI
- **Total**: $12-17/month

### Alternative: Railway
- **All-in-one**: Usage-based, ~$10-20/month for light usage
- **Pros**: Best DX, instant deploys

### Self-Hosted VPS
- **DigitalOcean/Hetzner**: $4-6/month for 1GB VPS
- Run PostgreSQL + Redis on same box
- **Pros**: Cheapest
- **Cons**: You manage everything

---

## Operational Overhead

### Daily (automated)
- Summaries post automatically
- No human action needed

### Weekly (5 min)
- Review weekly retro in each channel
- Approve/reject prompt changes (if you want oversight)
- Check `/agent status` for any anomalies

### Monthly (30 min)
- Review API costs in Anthropic/OpenAI dashboards
- Archive old memories if storage grows (`/agent memory wipe`)
- Add new clients with `/agent setup`

### As-Needed
- Train new team members (5 min per person)
- Update KPIs/goals when they change
- Sync new Google Drive folders

---

## Scaling Considerations

### Up to 30 channels
- Single VPS handles this easily
- PostgreSQL stays small (<1GB)
- No architecture changes needed

### 30-100 channels
- Upgrade VPS to 2GB RAM
- Consider dedicated PostgreSQL instance
- Add job queue monitoring (BullMQ dashboard)

### 100+ channels
- Horizontal scaling (multiple app instances)
- Dedicated vector database (Pinecone)
- Consider dedicated Redis

---

## Risk Factors

### API Rate Limits
- **Claude**: 50 req/min default → contact Anthropic for higher
- **Slack**: 1 msg/sec per channel, 100+ msgs/min workspace-wide
- **OpenAI**: 3000 req/min for embeddings

### Database Growth
- Messages: ~1KB each → 500 msgs/day = 15MB/month
- Embeddings: 6KB each → 200/day = 36MB/month
- **Per channel**: ~50MB/month
- **30 channels**: ~1.5GB/month → manage with archival

### Failure Modes
| Issue | Detection | Recovery |
|-------|-----------|----------|
| Claude API down | Logs show errors | Automatic retry with backoff |
| DB connection lost | Health check fails | Render auto-restarts |
| Slack rate limit | 429 response logged | Automatic backoff |
| Memory bloat | `/agent memory stats` | Archive old memories |

---

## Monitoring Setup

### Minimum Viable Monitoring
1. **Render/Fly logs** — catch errors
2. **Slack channel** for agent errors (post on exception)
3. **Weekly cost check** in Anthropic dashboard

### Recommended Additions
- Sentry/Axiom for error tracking (~$0-20/mo)
- Grafana Cloud for metrics (free tier)
- PagerDuty for critical alerts (overkill for most)

---

## Bottom Line

| Question | Answer |
|----------|--------|
| Can I run this for < $100/mo? | Yes, easily for 1-3 channels |
| What's the break-even? | If it saves 2+ hours/week per channel, it pays for itself |
| What's the ops burden? | ~30 min/week for small deployment |
| Is it production-grade? | With the fixes applied, yes for light-medium usage |
| When does it need engineering help? | Custom integrations, 50+ channels, or unusual workflows |
