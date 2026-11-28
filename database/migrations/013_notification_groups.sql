SET NAMES utf8mb4;

-- Shipment notifications of one checkout are shown as one inbox entry (specs/13-notifications.md, section 9).
-- group_key is the checkoutId for shipments of a checkout, or the purchaseId for a single purchase. NULL for other events.
ALTER TABLE notifications
  ADD COLUMN group_key CHAR(36) NULL,
  ADD INDEX idx_notifications_group (user_id, type, group_key);
