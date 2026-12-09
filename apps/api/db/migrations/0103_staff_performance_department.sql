-- 0103_staff_performance_department.sql
-- platform_users.department is the staff profile's free text (0071). 0096 meant to make it one of seven
-- performance departments, but ADD COLUMN IF NOT EXISTS found the profile column and did nothing, so the two
-- features wrote over each other. Staff performance now has its own column; the profile keeps its text.

ALTER TABLE platform_users
  ADD COLUMN IF NOT EXISTS performance_department TEXT NOT NULL DEFAULT 'operations'
    CHECK (performance_department IN
      ('sales', 'implementation', 'customer_service', 'finance', 'compliance', 'operations', 'executive'));

-- carry over what is there: a value staff performance set, or profile text that names one ("Customer Service")
UPDATE platform_users
   SET performance_department = lower(replace(btrim(department), ' ', '_'))
 WHERE lower(replace(btrim(department), ' ', '_')) IN
       ('sales', 'implementation', 'customer_service', 'finance', 'compliance', 'operations', 'executive');
