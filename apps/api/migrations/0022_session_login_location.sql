ALTER TABLE user_sessions ADD COLUMN login_location_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (login_location_status IN ('NOT_REQUIRED', 'PENDING', 'CAPTURED', 'DENIED', 'UNAVAILABLE'));
ALTER TABLE user_sessions ADD COLUMN login_location_place TEXT;
ALTER TABLE user_sessions ADD COLUMN login_location_captured_at TEXT;

ALTER TABLE users ADD COLUMN last_login_location_place TEXT;
ALTER TABLE users ADD COLUMN last_login_location_at TEXT;

CREATE INDEX IF NOT EXISTS ix_sessions_org_created
  ON user_sessions (organization_id, created_at DESC);
