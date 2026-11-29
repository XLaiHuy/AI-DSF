CREATE TYPE "UserMemoryCategory" AS ENUM ('GOAL', 'CONSTRAINT', 'PREFERENCE');

ALTER TABLE "financial_profiles" ADD COLUMN "memory_enabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "copilot_threads" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "guest_session_id" UUID,
  "title" VARCHAR(120) NOT NULL,
  "linked_audit_id" UUID,
  "rolling_summary" TEXT,
  "compacted_count" INTEGER NOT NULL DEFAULT 0,
  "last_message_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "copilot_threads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "copilot_threads_owner_check" CHECK (("user_id" IS NULL) <> ("guest_session_id" IS NULL)),
  CONSTRAINT "copilot_threads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "copilot_threads_linked_audit_id_fkey" FOREIGN KEY ("linked_audit_id") REFERENCES "forensic_audits"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "copilot_messages" (
  "id" UUID NOT NULL,
  "thread_id" UUID NOT NULL,
  "role" VARCHAR(12) NOT NULL,
  "content" TEXT NOT NULL,
  "intent" VARCHAR(40),
  "audit_id" UUID,
  "rich_cards_json" JSONB,
  "tool_trace_json" JSONB,
  "action_card_json" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "copilot_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "copilot_messages_role_check" CHECK ("role" IN ('user', 'assistant')),
  CONSTRAINT "copilot_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "copilot_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "copilot_messages_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "forensic_audits"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "user_memories" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "category" "UserMemoryCategory" NOT NULL,
  "fact_key" VARCHAR(80) NOT NULL,
  "summary_text" TEXT NOT NULL,
  "embedding_json" JSONB,
  "embedding_model" VARCHAR(100),
  "source_thread_id" UUID,
  "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "user_memories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_memories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_memories_source_thread_id_fkey" FOREIGN KEY ("source_thread_id") REFERENCES "copilot_threads"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "copilot_threads_linked_audit_id_key" ON "copilot_threads"("linked_audit_id");
CREATE INDEX "copilot_threads_user_id_last_message_at_idx" ON "copilot_threads"("user_id", "last_message_at");
CREATE INDEX "copilot_threads_guest_session_id_last_message_at_idx" ON "copilot_threads"("guest_session_id", "last_message_at");
CREATE INDEX "copilot_messages_thread_id_created_at_id_idx" ON "copilot_messages"("thread_id", "created_at", "id");
CREATE INDEX "copilot_messages_audit_id_idx" ON "copilot_messages"("audit_id");
CREATE UNIQUE INDEX "user_memories_user_id_fact_key_key" ON "user_memories"("user_id", "fact_key");
CREATE INDEX "user_memories_user_id_last_used_at_idx" ON "user_memories"("user_id", "last_used_at");
CREATE INDEX "user_memories_source_thread_id_idx" ON "user_memories"("source_thread_id");
