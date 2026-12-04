
DROP POLICY IF EXISTS own_notifications ON notifications;
CREATE POLICY own_notifications ON notifications AS RESTRICTIVE FOR ALL TO barakah_app
  USING (
    NULLIF(current_setting('app.user_id', true), '') IS NULL
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (true);
