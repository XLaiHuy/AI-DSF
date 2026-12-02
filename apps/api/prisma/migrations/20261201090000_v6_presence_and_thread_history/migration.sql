ALTER TABLE "users"
  ADD COLUMN "presence_index" SERIAL NOT NULL,
  ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "users_presence_index_key" ON "users"("presence_index");

ALTER TABLE "copilot_threads" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);
