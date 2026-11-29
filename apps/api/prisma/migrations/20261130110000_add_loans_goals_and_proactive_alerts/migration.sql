-- AlterTable
ALTER TABLE "financial_profiles" ADD COLUMN     "dismissed_alert_keys" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "other_monthly_debt_vnd" DECIMAL(18,2),
ADD COLUMN     "proactive_alerts_enabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "user_loan_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "institution_name" VARCHAR(160),
    "loan_category" VARCHAR(30) NOT NULL,
    "remaining_principal_vnd" DECIMAL(18,2) NOT NULL,
    "remaining_term_months" INTEGER NOT NULL,
    "elapsed_months" INTEGER NOT NULL DEFAULT 0,
    "disbursement_date" DATE,
    "annual_rate_pct" DECIMAL(7,4) NOT NULL,
    "rate_type" VARCHAR(20) NOT NULL,
    "promo_remaining_months" INTEGER,
    "post_promo_annual_rate_pct" DECIMAL(7,4),
    "calc_method" VARCHAR(30) NOT NULL,
    "flat_interest_base_vnd" DECIMAL(18,2),
    "interest_basis" VARCHAR(20) NOT NULL,
    "monthly_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "early_settlement_fee_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "early_settlement_fee_tiers" JSONB,
    "min_prepayment_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "next_payment_day" INTEGER,
    "source_audit_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_loan_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_financial_goals" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "goal_type" VARCHAR(30) NOT NULL,
    "target_amount_vnd" DECIMAL(18,2) NOT NULL,
    "current_saved_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "monthly_contribution_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "target_months" INTEGER NOT NULL,
    "expected_return_pct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "max_loan_share_pct" DECIMAL(7,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_financial_goals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_loan_accounts_user_id_created_at_idx" ON "user_loan_accounts"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "user_loan_accounts_source_audit_id_idx" ON "user_loan_accounts"("source_audit_id");

-- CreateIndex
CREATE INDEX "user_financial_goals_user_id_created_at_idx" ON "user_financial_goals"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "user_loan_accounts" ADD CONSTRAINT "user_loan_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_loan_accounts" ADD CONSTRAINT "user_loan_accounts_source_audit_id_fkey" FOREIGN KEY ("source_audit_id") REFERENCES "forensic_audits"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_financial_goals" ADD CONSTRAINT "user_financial_goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

