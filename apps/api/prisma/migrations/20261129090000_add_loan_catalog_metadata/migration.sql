ALTER TABLE "financial_products"
  ADD COLUMN "interest_basis" VARCHAR(20) NOT NULL DEFAULT 'MONTHLY_12',
  ADD COLUMN "upfront_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "insurance_fee_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN "appraisal_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "registration_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "other_upfront_fee_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "rate_valid_until" DATE,
  ADD COLUMN "reference_rate_name" VARCHAR(160),
  ADD COLUMN "reference_rate_pct" DECIMAL(7,4);
