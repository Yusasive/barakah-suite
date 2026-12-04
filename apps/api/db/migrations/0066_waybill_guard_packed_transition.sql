-- Allow packed waybills to transition to dispatched and receive their WB-xxxxx number,
-- while continuing to forbid changing number/invoice/contact after dispatch or cancellation.

CREATE OR REPLACE FUNCTION waybill_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'A dispatched waybill cannot be deleted. Cancel it instead'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'packed' THEN
    IF NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
       OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
       OR (NEW.number IS DISTINCT FROM OLD.number
           AND NOT (NEW.status = 'dispatched' AND OLD.number IS NULL)) THEN
      RAISE EXCEPTION 'A dispatched waybill cannot be changed'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'draft' AND (
    NEW.number IS DISTINCT FROM OLD.number
    OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
  ) THEN
    RAISE EXCEPTION 'A dispatched waybill cannot be changed'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;
