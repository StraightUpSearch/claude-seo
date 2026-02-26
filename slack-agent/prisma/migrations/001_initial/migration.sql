-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Agent Mode Enum
CREATE TYPE "AgentMode" AS ENUM ('QUIET', 'NORMAL', 'PROACTIVE');

-- Signal Type Enum
CREATE TYPE "SignalType" AS ENUM ('DECISION', 'TASK', 'SOP', 'LINK', 'FILE', 'QUESTION', 'INSIGHT', 'BLOCKER', 'WIN');

-- Memory Type Enum
CREATE TYPE "MemoryType" AS ENUM ('CLIENT_PROFILE', 'DECISION', 'SOP', 'SUMMARY_DAILY', 'SUMMARY_WEEKLY', 'INSIGHT', 'DOCUMENT', 'LINK', 'CONTACT', 'KPI', 'GOAL', 'BLOCKER', 'WIN');

-- Task Status Enum
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED');

-- Doc Source Enum
CREATE TYPE "DocSource" AS ENUM ('GOOGLE_DRIVE', 'SLACK_FILE', 'NOTION', 'URL');

-- Summary Type Enum
CREATE TYPE "SummaryType" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- Channels table
CREATE TABLE "channels" (
    "id" TEXT NOT NULL,
    "slack_channel_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "mode" "AgentMode" NOT NULL DEFAULT 'NORMAL',
    "prompt_version" INTEGER NOT NULL DEFAULT 1,
    "timezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "daily_summary_time" TEXT NOT NULL DEFAULT '09:00',
    "client_name" TEXT,
    "client_industry" TEXT,
    "primary_goal" TEXT,
    "kpis" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "channels_slack_channel_id_key" ON "channels"("slack_channel_id");

-- Messages table
CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "slack_ts" TEXT NOT NULL,
    "thread_ts" TEXT,
    "user_id" TEXT NOT NULL,
    "user_name" TEXT,
    "text" TEXT NOT NULL,
    "raw_json" JSONB,
    "is_high_signal" BOOLEAN NOT NULL DEFAULT false,
    "signal_type" "SignalType",
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "summarized" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "messages_channel_id_slack_ts_key" ON "messages"("channel_id", "slack_ts");
CREATE INDEX "messages_channel_id_created_at_idx" ON "messages"("channel_id", "created_at");
CREATE INDEX "messages_channel_id_is_high_signal_idx" ON "messages"("channel_id", "is_high_signal");

-- Memories table (with vector embedding)
CREATE TABLE "memories" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "type" "MemoryType" NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source_ts" TEXT,
    "source_url" TEXT,
    "embedding" vector(1536),
    "importance" INTEGER NOT NULL DEFAULT 5,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "memories_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "memories_channel_id_type_idx" ON "memories"("channel_id", "type");
CREATE INDEX "memories_channel_id_is_active_idx" ON "memories"("channel_id", "is_active");
CREATE INDEX "memories_embedding_idx" ON "memories" USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Prompt configs table
CREATE TABLE "prompt_configs" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "behavior_rules" JSONB NOT NULL,
    "tone" TEXT NOT NULL DEFAULT 'professional',
    "performance_score" DOUBLE PRECISION,
    "improvement_notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "prompt_configs_channel_id_version_key" ON "prompt_configs"("channel_id", "version");
CREATE INDEX "prompt_configs_channel_id_is_active_idx" ON "prompt_configs"("channel_id", "is_active");

-- Tasks table
CREATE TABLE "tasks" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
    "priority" INTEGER NOT NULL DEFAULT 5,
    "due_date" TIMESTAMP(3),
    "owner_user_id" TEXT,
    "owner_name" TEXT,
    "source_ts" TEXT,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tasks_channel_id_status_idx" ON "tasks"("channel_id", "status");
CREATE INDEX "tasks_channel_id_due_date_idx" ON "tasks"("channel_id", "due_date");

-- Documents table (with vector embedding)
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "source" "DocSource" NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "url" TEXT,
    "extracted_text" TEXT,
    "summary" TEXT,
    "embedding" vector(1536),
    "last_synced_at" TIMESTAMP(3),
    "checksum" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "documents_channel_id_source_external_id_key" ON "documents"("channel_id", "source", "external_id");
CREATE INDEX "documents_channel_id_idx" ON "documents"("channel_id");
CREATE INDEX "documents_embedding_idx" ON "documents" USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Summaries table
CREATE TABLE "summaries" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "type" "SummaryType" NOT NULL,
    "period" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "message_count" INTEGER NOT NULL,
    "decisions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "action_items" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "blockers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "wins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "posted_to_slack" BOOLEAN NOT NULL DEFAULT false,
    "slack_ts" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "summaries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "summaries_channel_id_type_period_key" ON "summaries"("channel_id", "type", "period");
CREATE INDEX "summaries_channel_id_type_idx" ON "summaries"("channel_id", "type");

-- Audit logs table
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_logs_channel_id_created_at_idx" ON "audit_logs"("channel_id", "created_at");

-- Foreign key constraints
ALTER TABLE "messages" ADD CONSTRAINT "messages_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "memories" ADD CONSTRAINT "memories_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prompt_configs" ADD CONSTRAINT "prompt_configs_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "documents" ADD CONSTRAINT "documents_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "summaries" ADD CONSTRAINT "summaries_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
