SET NAMES utf8mb4;

-- Saved payment methods (cards). The full card number is never stored: the payment provider keeps it and returns an id.
-- provider_method_id is that id; brand, last4 and expiry are what the UI shows.
CREATE TABLE payment_methods (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  provider_method_id VARCHAR(64) NOT NULL UNIQUE,
  brand VARCHAR(20) NOT NULL,
  last4 CHAR(4) NOT NULL,
  exp_month TINYINT UNSIGNED NOT NULL,
  exp_year SMALLINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_payment_methods_user (user_id, created_at),
  CONSTRAINT fk_payment_methods_user FOREIGN KEY (user_id) REFERENCES users(user_id),
  CONSTRAINT chk_payment_methods_month CHECK (exp_month BETWEEN 1 AND 12)
);

-- Which saved method paid for a top-up. Nullable: top-ups made before this migration have none.
ALTER TABLE top_ups ADD COLUMN payment_method_id CHAR(36) NULL, ADD INDEX idx_top_ups_payment_method (payment_method_id);
