ALTER TABLE "loan_rate_crawl_proposals" ADD COLUMN "observed_at" TIMESTAMPTZ(6);
ALTER TABLE "users" ADD COLUMN "copilot_memory_revision" INTEGER NOT NULL DEFAULT 0;
