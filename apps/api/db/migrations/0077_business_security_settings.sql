-- Business security settings (FEAT-08): how long members stay signed in, and how they may sign in.

-- how each sign-in began, carried through every renewal of it
ALTER TABLE refresh_tokens
  ADD COLUMN IF NOT EXISTS sign_in_method TEXT CHECK (sign_in_method IN ('password', 'google'));

ALTER TABLE tenant_settings
  -- the app signs a member out after this long without activity (NULL: the app's default)
  ADD COLUMN IF NOT EXISTS session_idle_minutes INT CHECK (session_idle_minutes BETWEEN 5 AND 1440),
  -- a sign-in ends this long after it began, active or not (NULL: no business limit)
  ADD COLUMN IF NOT EXISTS session_max_hours INT CHECK (session_max_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS allowed_sign_in TEXT NOT NULL DEFAULT 'any'
    CHECK (allowed_sign_in IN ('any', 'password', 'google'));
