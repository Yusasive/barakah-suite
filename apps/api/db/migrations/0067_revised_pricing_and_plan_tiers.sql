-- Revised Pricing Catalogue & Free tier support (BILL-001, BILL-003).
-- Widens plans.tier to include 'free' and updates existing plan catalogues with new commercial prices
-- while preserving frozen plan_versions for existing active subscribers.

ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_tier_check;
ALTER TABLE plans ADD CONSTRAINT plans_tier_check
  CHECK (tier IN ('free', 'starter', 'growth', 'enterprise', 'foundation'));

DO $$
DECLARE
  has_plans BOOLEAN;
  v_plan_id UUID;
  v_cur_monthly BIGINT;
  v_cur_yearly BIGINT;
  v_next_ver INTEGER;
  rec RECORD;
BEGIN
  SELECT EXISTS (SELECT 1 FROM plans) INTO has_plans;
  IF NOT has_plans THEN
    -- Fresh database: seedPlans() will populate the full revised catalogue directly.
    RETURN;
  END IF;

  FOR rec IN
    SELECT * FROM (VALUES
      ('free-bookkeeping', 'Free Bookkeeping', 'free', 'Bookkeeping features and limits', 1,
       ARRAY['dashboard','reports','org','billing','accounting'],
       '{"multi_currency":false,"api_access":false,"priority_support":false}'::jsonb,
       0, 0::bigint, 0::bigint),
      ('starter-basic', 'Starter Basic', 'starter', 'Accounting, HR, payroll and inventory', 1,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic'],
       '{"multi_currency":false,"api_access":false}'::jsonb,
       1, 764400::bigint, 8255520::bigint),
      ('starter-standard', 'Starter Standard', 'starter', 'Starter modules plus CRM', 10,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm'],
       '{"multi_currency":false,"api_access":false}'::jsonb,
       2, 1146600::bigint, 12383280::bigint),
      ('starter-premium', 'Starter Premium', 'starter', 'Full Starter suite', NULL::integer,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm'],
       '{"multi_currency":true,"api_access":false}'::jsonb,
       3, 1822800::bigint, 19686240::bigint),
      ('growth-basic', 'Growth Basic', 'growth', 'Starter modules plus assets, projects and documents', 2,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','assets','projects','documents'],
       '{"multi_currency":false,"api_access":false}'::jsonb,
       4, 1411200::bigint, 15240960::bigint),
      ('growth-standard', 'Growth Standard', 'growth', 'All Growth Basic modules', 10,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding'],
       '{"multi_currency":false,"api_access":true}'::jsonb,
       5, 2175600::bigint, 23496480::bigint),
      ('growth-premium', 'Growth Premium', 'growth', 'Full Growth suite with priority support', NULL::integer,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding'],
       '{"multi_currency":true,"api_access":true,"priority_support":true}'::jsonb,
       6, 2646000::bigint, 28576800::bigint),
      ('zakah-waqf-foundation', 'Zakah & Waqf', 'growth', 'Dedicated Zakah & Waqf management interface. Custom organisation pricing available.', 10,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding'],
       '{"multi_currency":false,"api_access":false,"custom_pricing":true}'::jsonb,
       7, 2175600::bigint, 23496480::bigint),
      ('enterprise-basic', 'Enterprise Basic', 'enterprise', 'Growth modules plus QHSE, budgeting, branches and finance', 5,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding','budgeting','qhse'],
       '{"multi_currency":false,"api_access":false}'::jsonb,
       8, 2646000::bigint, 28576800::bigint),
      ('enterprise-standard', 'Enterprise Standard', 'enterprise', 'All Enterprise Basic modules', 10,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding','budgeting','qhse'],
       '{"multi_currency":true,"api_access":true}'::jsonb,
       9, 3234000::bigint, 34927200::bigint),
      ('enterprise-premium', 'Enterprise Premium', 'enterprise', 'Complete platform, multi-currency and priority support', NULL::integer,
       ARRAY['dashboard','reports','org','billing','accounting','hr','payroll','inventory','islamic','crm','assets','projects','documents','funding','budgeting','qhse'],
       '{"multi_currency":true,"api_access":true,"priority_support":true}'::jsonb,
       10, 3998400::bigint, 43182720::bigint)
    ) AS t(key, name, tier, description, user_limit, modules, features, sort_order, monthly_price, yearly_price)
  LOOP
    INSERT INTO plans (id, key, name, tier, description, user_limit, modules, features, sort_order)
    VALUES (gen_random_uuid(), rec.key, rec.name, rec.tier, rec.description, rec.user_limit, rec.modules, rec.features, rec.sort_order)
    ON CONFLICT (key) DO UPDATE SET
      name = EXCLUDED.name,
      tier = EXCLUDED.tier,
      description = EXCLUDED.description,
      user_limit = EXCLUDED.user_limit,
      modules = EXCLUDED.modules,
      features = EXCLUDED.features,
      sort_order = EXCLUDED.sort_order
    RETURNING id INTO v_plan_id;

    SELECT monthly_price, yearly_price
      INTO v_cur_monthly, v_cur_yearly
      FROM plan_versions
     WHERE plan_id = v_plan_id AND is_current = true
     LIMIT 1;

    IF v_cur_monthly IS NULL OR v_cur_monthly <> rec.monthly_price OR v_cur_yearly <> rec.yearly_price THEN
      UPDATE plan_versions SET is_current = false WHERE plan_id = v_plan_id AND is_current = true;
      SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_ver FROM plan_versions WHERE plan_id = v_plan_id;
      INSERT INTO plan_versions (id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price, is_current)
      VALUES (
        gen_random_uuid(),
        v_plan_id,
        v_next_ver,
        rec.monthly_price,
        rec.yearly_price,
        rec.monthly_price / 3,
        rec.yearly_price / 3,
        true
      );
    END IF;
  END LOOP;
END $$;
