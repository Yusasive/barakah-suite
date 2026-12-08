-- Amortization: intangible assets (software, licences, trademarks) are written off straight-line like depreciation,
-- to their own expense and accumulated amortization accounts.
ALTER TABLE asset_categories
  ADD COLUMN IF NOT EXISTS asset_class TEXT NOT NULL DEFAULT 'tangible'
    CHECK (asset_class IN ('tangible', 'intangible'));

INSERT INTO accounts (id, tenant_id, code, name, type, subtype, parent_id, is_system, flags)
SELECT gen_random_uuid(), t.id, v.code, v.name, v.type, v.subtype,
       (SELECT p.id FROM accounts p WHERE p.tenant_id = t.id AND p.code = v.parent), v.system, '{}'::jsonb
  FROM tenants t
 CROSS JOIN (VALUES
   ('1620', 'Intangible assets at cost', 'asset', 'fixed_asset', '1000', false),
   ('1630', 'Accumulated amortization', 'asset', 'fixed_asset', '1000', true),
   ('6510', 'Amortization expense', 'expense', 'depreciation', '6000', true)
 ) AS v(code, name, type, subtype, parent, system)
 WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.tenant_id = t.id AND a.code = '1610')
   AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.tenant_id = t.id AND a.code = v.code);

-- A ready category for companies that already have their asset categories set up.
INSERT INTO asset_categories (id, tenant_id, code, name, depreciation_method, useful_life_months,
                              residual_value_bps, asset_class, asset_account_id, accum_dep_account_id,
                              dep_expense_account_id)
SELECT gen_random_uuid(), t.tenant_id, 'INTANG', 'Intangible assets (software, licences)', 'straight_line', 36, 0,
       'intangible',
       (SELECT a.id FROM accounts a WHERE a.tenant_id = t.tenant_id AND a.code = '1620'),
       (SELECT a.id FROM accounts a WHERE a.tenant_id = t.tenant_id AND a.code = '1630'),
       (SELECT a.id FROM accounts a WHERE a.tenant_id = t.tenant_id AND a.code = '6510')
  FROM (SELECT DISTINCT tenant_id FROM asset_categories) t
 WHERE NOT EXISTS (SELECT 1 FROM asset_categories c WHERE c.tenant_id = t.tenant_id AND c.code = 'INTANG');
