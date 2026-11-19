ALTER TABLE tenant_logos DROP CONSTRAINT tenant_logos_content_check;
ALTER TABLE tenant_logos
  ADD CONSTRAINT tenant_logos_content_size_check
  CHECK (octet_length(content) BETWEEN 1 AND 2097152);