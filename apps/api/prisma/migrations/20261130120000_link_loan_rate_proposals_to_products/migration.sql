ALTER TABLE "loan_rate_crawl_proposals" ADD COLUMN "target_product_id" UUID;

CREATE INDEX "loan_rate_crawl_proposals_target_product_id_idx" ON "loan_rate_crawl_proposals"("target_product_id");

ALTER TABLE "loan_rate_crawl_proposals" ADD CONSTRAINT "loan_rate_crawl_proposals_target_product_id_fkey"
  FOREIGN KEY ("target_product_id") REFERENCES "financial_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
