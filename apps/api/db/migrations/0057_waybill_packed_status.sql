-- Add 'packed' stage to waybills lifecycle: draft -> packed -> dispatched -> delivered.
-- Also record packed_at / packed_by when the inventory officer packs the goods.

ALTER TABLE waybills
  ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS packed_by UUID REFERENCES users(id);

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'waybills'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE waybills DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE waybills
  ADD CONSTRAINT waybills_status_check
    CHECK (status IN ('draft','packed','dispatched','partially_delivered','delivered','cancelled')),
  ADD CONSTRAINT waybills_number_status_check
    CHECK (((status IN ('draft','packed')) = (number IS NULL)) OR status = 'cancelled');
