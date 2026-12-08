-- 0097_kyc_attachments_platform_read.sql
-- Allow platform KYC reviewers (barakah_platform) to read uploaded KYC document metadata
-- for kyc_verifications rows.

DROP POLICY IF EXISTS platform_read_kyc ON attachments;
CREATE POLICY platform_read_kyc ON attachments FOR SELECT TO barakah_platform
  USING (entity_type = 'kyc');
