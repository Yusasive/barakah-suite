
ALTER TABLE fixed_assets
  ADD COLUMN tag_code TEXT
  CHECK (tag_code IS NULL OR (char_length(tag_code) BETWEEN 1 AND 60 AND tag_code = btrim(tag_code)));

CREATE UNIQUE INDEX fixed_assets_tag_code_uniq
  ON fixed_assets (tenant_id, lower(tag_code))
  WHERE tag_code IS NOT NULL;
