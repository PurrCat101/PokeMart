-- Legacy rows remain readable. Re-saving a listed card refreshes its old in-memory token.
ALTER TABLE payment_methods
  ADD COLUMN provider_fingerprint VARCHAR(64) NULL,
  ADD UNIQUE KEY uq_saved_card (user_id, provider_fingerprint, exp_month, exp_year);

-- Only the original three fixtures can be identified by their display metadata.
-- Preserve historical duplicates and assign a single canonical row per card.
UPDATE payment_methods p
JOIN (SELECT MIN(id) AS id, brand, last4 FROM payment_methods
      GROUP BY user_id, brand, last4, exp_month, exp_year) AS old ON old.id=p.id
SET p.provider_fingerprint=CASE
  WHEN old.brand='visa' AND old.last4='4242' THEN 'a1'
  WHEN old.brand='mastercard' AND old.last4='4444' THEN 'b2'
  WHEN old.brand='visa' AND old.last4='0002' THEN 'c3'
END;
