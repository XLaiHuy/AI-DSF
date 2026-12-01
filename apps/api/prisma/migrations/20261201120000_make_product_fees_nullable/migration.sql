ALTER TABLE "financial_products"
  ALTER COLUMN "upfront_fee_vnd" DROP NOT NULL,
  ALTER COLUMN "insurance_fee_rate" DROP NOT NULL,
  ALTER COLUMN "appraisal_fee_vnd" DROP NOT NULL,
  ALTER COLUMN "registration_fee_vnd" DROP NOT NULL,
  ALTER COLUMN "other_upfront_fee_vnd" DROP NOT NULL;

ALTER TABLE "market_article" ADD COLUMN "image_source_id" UUID;
