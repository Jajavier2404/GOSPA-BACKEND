-- The sign-in attempts, kept in Postgres so every instance of the API counts
-- the same attempts. A Cloudflare Worker runs many isolated instances that
-- share nothing but the database.

CREATE TABLE IF NOT EXISTS login_attempts (
  client_key text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  first_attempt_at timestamptz NOT NULL DEFAULT now()
);
