-- Allow any member of a tenant to INSERT an in-app notification addressed to a colleague in the same tenant
-- (tenant_isolation still enforces tenant_id = app.tenant_id), while SELECT/UPDATE/DELETE remain restricted to own notifications.

DROP POLICY IF EXISTS own_notifications ON notifications;
CREATE POLICY own_notifications ON notifications AS RESTRICTIVE FOR ALL TO barakah_app
  USING (
    NULLIF(current_setting('app.user_id', true), '') IS NULL
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (true);
