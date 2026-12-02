CREATE TYPE "LoanFormulaVerificationStatus" AS ENUM ('VERIFIED_FROM_BANK_EXAMPLE', 'ASSUMED_STANDARD');
CREATE TYPE "LoanRateProposalStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

ALTER TABLE "financial_products"
  ADD COLUMN "formula_verification_status" "LoanFormulaVerificationStatus" NOT NULL DEFAULT 'ASSUMED_STANDARD',
  ADD COLUMN "early_settlement_fee_tiers" JSONB;

CREATE TABLE "loan_rate_crawl_proposals" (
  "id" UUID NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "institution_code" VARCHAR(24) NOT NULL,
  "status" "LoanRateProposalStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "evidence_quote" TEXT NOT NULL,
  "rate_range" JSONB NOT NULL,
  "rate_unit" VARCHAR(20) NOT NULL,
  "detected_calc_method" VARCHAR(30),
  "detected_interest_basis" VARCHAR(20),
  "fee_mentions_json" JSONB NOT NULL,
  "diff_summary_json" JSONB NOT NULL,
  "anomaly_flags_json" JSONB NOT NULL,
  "source_url" TEXT NOT NULL,
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "loan_rate_crawl_proposals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loan_rate_crawl_proposals_fingerprint_key" ON "loan_rate_crawl_proposals"("fingerprint");
CREATE INDEX "loan_rate_crawl_proposals_status_created_at_idx" ON "loan_rate_crawl_proposals"("status", "created_at");
