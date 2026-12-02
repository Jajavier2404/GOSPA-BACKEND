-- Administrator sessions that must survive the isolation between Worker
-- isolates. The signed cookie carries the session id; this table records the
-- sessions that are still valid so a sign-out revokes it everywhere.

CREATE TABLE IF NOT EXISTS admin_sessions (
  session_id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON admin_sessions (expires_at);
