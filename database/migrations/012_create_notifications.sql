SET NAMES utf8mb4;

-- Notification lab (specs/13-notifications.md, section 10).
-- outbox_events: written in the SAME transaction as the business change (checkout, purchase, top-up, shipment update).
--   The relay inside notification-service publishes rows with published_at IS NULL and then sets published_at.
-- processed_events: consumer dedupe. Its primary key makes a second insert fail, so it is the hardened-mode guard.
-- notifications: the in-app inbox. event_id is NOT unique on purpose: the naive consumer must be able to write
--   duplicates so the lab can show them. Hardened mode gives every event one row through a deterministic id.
-- notification_attempts: one row per provider attempt or per decision (EXPIRED, COALESCED, POISON).

CREATE TABLE outbox_events (
  event_id CHAR(36) PRIMARY KEY,
  type VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  reference_id CHAR(36) NOT NULL,
  payload_json JSON NOT NULL,
  occurred_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  published_at TIMESTAMP(3) NULL,
  INDEX idx_outbox_unpublished (published_at, created_at),
  INDEX idx_outbox_reference (reference_id, occurred_at)
);

CREATE TABLE processed_events (
  event_id CHAR(36) PRIMARY KEY,
  processed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE notifications (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  event_id CHAR(36) NOT NULL,
  type VARCHAR(64) NOT NULL,
  reference_id CHAR(36) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(255) NOT NULL,
  read_at TIMESTAMP(3) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_notifications_user (user_id, created_at),
  INDEX idx_notifications_event (event_id)
);

CREATE TABLE notification_attempts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  event_id CHAR(36) NOT NULL,
  attempt_no INT NOT NULL,
  outcome ENUM('ACCEPTED', 'TIMEOUT', 'REJECTED', 'RATE_LIMITED', 'UNAVAILABLE', 'EXPIRED', 'COALESCED', 'POISON') NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_attempts_event (event_id, created_at)
);
