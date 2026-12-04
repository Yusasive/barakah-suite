-- Asset labelling: the Asset Tag Code printed on the physical item (e.g. LAP-0042).
-- Stored exactly as written (case, hyphens and leading zeros kept). Optional, so items already in the register can be
-- tagged later. One physical item, one record, one tag: unique within the company across every branch and every status
-- (a disposed asset keeps its tag, so an old label never points at a different item). Uniqueness ignores case so a
-- scanner or a person typing "lap-0042" can never reach a second asset.

ALTER TABLE fixed_assets
  ADD COLUMN tag_code TEXT
  CHECK (tag_code IS NULL OR (char_length(tag_code) BETWEEN 1 AND 60 AND tag_code = btrim(tag_code)));

CREATE UNIQUE INDEX fixed_assets_tag_code_uniq
  ON fixed_assets (tenant_id, lower(tag_code))
  WHERE tag_code IS NOT NULL;
