CREATE INDEX IF NOT EXISTS "forensic_findings_audit_id_idx" ON "forensic_findings" ("audit_id");
CREATE INDEX IF NOT EXISTS "forensic_qr_payloads_audit_id_idx" ON "forensic_qr_payloads" ("audit_id");
CREATE INDEX IF NOT EXISTS "article_source_source_id_normalized_url_idx" ON "article_source" ("source_id", "normalized_source_url");
CREATE INDEX IF NOT EXISTS "article_category_category_code_idx" ON "article_category" ("category_code");
CREATE INDEX IF NOT EXISTS "article_impact_analyses_mode_created_at_idx" ON "article_impact_analyses" ("analysis_mode", "created_at");
