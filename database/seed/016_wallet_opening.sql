-- Create opening entries only for seeded customer wallets, before adding staff.
INSERT INTO wallet_entries (user_id, seq, entry_id, kind, reference_id, delta, balance_after)
SELECT user_id, 1, UUID(), 'OPENING', user_id, balance, balance FROM user_wallet WHERE ledger_seq = 0;
UPDATE user_wallet SET ledger_seq = 1 WHERE ledger_seq = 0;
