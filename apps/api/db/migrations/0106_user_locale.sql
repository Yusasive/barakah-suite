-- 0106_user_locale.sql
-- The language a person chose for the app (English or Hausa), so the choice follows them to every device.
-- NULL means they have not chosen: the app follows the browser's language. Kept in step with LOCALES in
-- packages/contracts/src/locale.ts.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS locale TEXT CHECK (locale IS NULL OR locale IN ('en', 'ha'));
