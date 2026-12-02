-- The next migration introduces these columns on databases created from scratch.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'financial_products'
      AND column_name = 'upfront_fee_vnd'
  ) THEN
    ALTER TABLE "financial_products"
      ALTER COLUMN "upfront_fee_vnd" DROP NOT NULL,
      ALTER COLUMN "insurance_fee_rate" DROP NOT NULL,
      ALTER COLUMN "appraisal_fee_vnd" DROP NOT NULL,
      ALTER COLUMN "registration_fee_vnd" DROP NOT NULL,
      ALTER COLUMN "other_upfront_fee_vnd" DROP NOT NULL;
  END IF;
END $$;
