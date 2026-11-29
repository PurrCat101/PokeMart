SET NAMES utf8mb4;

-- Auth sessions and refresh tokens (specs/14-auth-sessions.md, sections 3-4).
-- All timestamps are UTC. The API writes them with the pool timezone 'Z' and compares them with UTC_TIMESTAMP(3).
-- auth_sessions.expires_at is the hard cap from login and is never extended.
-- auth_sessions.idle_expires_at slides forward on every successful refresh.
-- auth_refresh_tokens keeps every rotated token (used_at set) so reuse can be detected. Only token_hash is stored.

CREATE TABLE auth_sessions (
  session_id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  idle_expires_at DATETIME(3) NOT NULL,
  last_used_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  revoke_reason ENUM('LOGOUT', 'ROTATION_REUSE', 'USER_REVOKED_ALL', 'ADMIN') NULL,
  INDEX idx_auth_sessions_user (user_id, revoked_at),
  CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);

CREATE TABLE auth_refresh_tokens (
  token_id CHAR(36) PRIMARY KEY,
  session_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  issued_at DATETIME(3) NOT NULL,
  used_at DATETIME(3) NULL,
  INDEX idx_auth_refresh_session (session_id),
  CONSTRAINT fk_auth_refresh_session FOREIGN KEY (session_id) REFERENCES auth_sessions(session_id) ON DELETE CASCADE
);
