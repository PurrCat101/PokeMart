-- Back office accounts for the local lab (specs/18-back-office.md). Both use the lab demo password.
-- MARKETING manages promotions and coupon runs; ADMIN also reviews claims. lab-user-001 stays a plain customer.
SET NAMES utf8mb4;

INSERT INTO users (user_id, email, display_name, password_hash, is_active) VALUES ('lab-admin-001', 'lab-admin-001@example.test', 'Lab back office admin', 'scrypt$16384$8$1$B4ogYl9H5OdXpeDMU2nqIw$78Yct8q9I6o2YRWXLjT98fVCqz_sojm0bF-4fXq_sh5_xkXcvQx-7ErS3FFsKgdC7zGF7IuItadWHOM09h1HTA', 1);
INSERT INTO user_wallet (user_id, balance) VALUES ('lab-admin-001', 10000) ON DUPLICATE KEY UPDATE balance = VALUES(balance);
INSERT INTO admin_roles (user_id, role) VALUES ('lab-admin-001', 'ADMIN');

INSERT INTO users (user_id, email, display_name, password_hash, is_active) VALUES ('lab-marketing-001', 'lab-marketing-001@example.test', 'Lab marketing', 'scrypt$16384$8$1$B4ogYl9H5OdXpeDMU2nqIw$78Yct8q9I6o2YRWXLjT98fVCqz_sojm0bF-4fXq_sh5_xkXcvQx-7ErS3FFsKgdC7zGF7IuItadWHOM09h1HTA', 1);
INSERT INTO user_wallet (user_id, balance) VALUES ('lab-marketing-001', 10000) ON DUPLICATE KEY UPDATE balance = VALUES(balance);
INSERT INTO admin_roles (user_id, role) VALUES ('lab-marketing-001', 'MARKETING');
