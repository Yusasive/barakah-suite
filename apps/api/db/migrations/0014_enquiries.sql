-- Contact and demo requests from the public site. Not tenant data: the people asking are not customers yet.
-- The API may only add rows; the platform (admin console, later) reads and marks them handled.
CREATE TABLE enquiries (
  id          UUID PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('contact', 'demo')),
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  phone       TEXT,
  business    TEXT,
  message     TEXT,
  ip_hash     TEXT,                                  -- sha256 of the address, so abuse can be spotted without keeping the address
  handled_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX enquiries_created_idx ON enquiries (created_at DESC);
GRANT INSERT ON enquiries TO barakah_app;
GRANT SELECT, UPDATE ON enquiries TO barakah_platform;
