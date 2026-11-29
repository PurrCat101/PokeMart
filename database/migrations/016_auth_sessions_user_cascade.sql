SET NAMES utf8mb4;

-- Deleting a user removes that user's sessions (specs/14-auth-sessions.md, section 3).
-- Separate changeset: 015_auth_sessions.sql has already been applied, and Liquibase rejects edits to applied changesets.

ALTER TABLE auth_sessions DROP FOREIGN KEY fk_auth_sessions_user;
ALTER TABLE auth_sessions ADD CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
