-- The free plan never runs out. Free Bookkeeping subscriptions were given a one-month period and would have lapsed:
-- they now have no end, and any that had lapsed are active again.
UPDATE subscriptions s
   SET current_period_end = NULL,
       status = 'active',
       cancel_at_period_end = false,
       updated_at = now()
  FROM plan_versions pv
  JOIN plans p ON p.id = pv.plan_id
 WHERE pv.id = s.plan_version_id
   AND p.tier = 'free'
   AND s.status <> 'trialing';
