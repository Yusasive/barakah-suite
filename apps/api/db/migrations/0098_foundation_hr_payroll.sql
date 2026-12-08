-- Include HR and Payroll modules in the Zakah & Waqf foundation plan while preserving any
-- custom modules already enabled via the Admin Console.
UPDATE plans
   SET modules = ARRAY(
         SELECT DISTINCT m
           FROM unnest(COALESCE(modules, ARRAY[]::text[]) || ARRAY['hr', 'payroll']) AS m
       )
 WHERE key = 'zakah-waqf-foundation';
