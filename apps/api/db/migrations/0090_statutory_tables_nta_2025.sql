-- Statutory tables can be switched off, say where their figures come from, and carry the Nigeria Tax Act 2025
-- rules (in force from 1 January 2026): no Consolidated Relief Allowance, rent relief instead, a zero band, and
-- no PAYE for anyone on the national minimum wage or less.
ALTER TABLE statutory_tables
  ADD COLUMN IF NOT EXISTS is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS source               TEXT,
  ADD COLUMN IF NOT EXISTS rent_relief_bps      INTEGER NOT NULL DEFAULT 0
    CHECK (rent_relief_bps >= 0 AND rent_relief_bps <= 10000),
  ADD COLUMN IF NOT EXISTS rent_relief_cap_kobo BIGINT  NOT NULL DEFAULT 0 CHECK (rent_relief_cap_kobo >= 0),
  ADD COLUMN IF NOT EXISTS exempt_monthly_kobo  BIGINT  NOT NULL DEFAULT 0 CHECK (exempt_monthly_kobo >= 0);

-- The annual rent an employee has declared to the employer, for the rent relief.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS annual_rent_kobo BIGINT CHECK (annual_rent_kobo IS NULL OR annual_rent_kobo >= 0);

UPDATE statutory_tables
   SET source = 'Personal Income Tax Act (PITA) as amended by the Finance Acts 2019–2023: Sixth Schedule bands, s.33 Consolidated Relief Allowance, s.37 minimum tax. Pension Reform Act 2014 s.4 (8% employee, 10% employer). National Housing Fund Act 1992 (2.5% of basic). Replaced for income from 1 January 2026 by the Nigeria Tax Act 2025.'
 WHERE source IS NULL AND name LIKE 'Nigeria Statutory (PITA%';

INSERT INTO statutory_tables
  (id, tenant_id, name, effective_from, is_verified, paye_bands, cra_fixed_kobo, cra_min_pct_bps,
   cra_gross_pct_bps, min_tax_bps, pension_employee_bps, pension_employer_bps, nhf_employee_bps, nhf_enabled,
   notes, source, rent_relief_bps, rent_relief_cap_kobo, exempt_monthly_kobo)
SELECT gen_random_uuid(), t.tenant_id, 'Nigeria Tax Act 2025 (PAYE from 2026)', DATE '2026-01-01', FALSE,
       '[{"widthAnnualKobo":"80000000","rateBps":0},
         {"widthAnnualKobo":"220000000","rateBps":1500},
         {"widthAnnualKobo":"900000000","rateBps":1800},
         {"widthAnnualKobo":"1300000000","rateBps":2100},
         {"widthAnnualKobo":"2500000000","rateBps":2300},
         {"widthAnnualKobo":null,"rateBps":2500}]'::jsonb,
       0, 0, 0, 0, 800, 1000, 250, TRUE,
       'Default rates under the Nigeria Tax Act 2025 — to be confirmed by your tax adviser before statutory filing.',
       'Nigeria Tax Act 2025, s.58 and Fourth Schedule (bands: first ₦800,000 at 0%, next ₦2.2m at 15%, next ₦9m at 18%, next ₦13m at 21%, next ₦25m at 23%, above ₦50m at 25%); rent relief of 20% of annual rent paid, capped at ₦500,000, in place of the Consolidated Relief Allowance; national minimum wage earners exempt (₦70,000 a month). Pension Reform Act 2014 s.4 and National Housing Fund Act 1992 are unchanged. No minimum tax floor is applied to employees. Signed 26 June 2025, in force 1 January 2026. Check against the Act as published by the Nigeria Revenue Service.',
       2000, 50000000, 7000000
  FROM (SELECT DISTINCT tenant_id FROM statutory_tables) t
 WHERE NOT EXISTS (
   SELECT 1 FROM statutory_tables s WHERE s.tenant_id = t.tenant_id AND s.effective_from >= DATE '2026-01-01'
 );
