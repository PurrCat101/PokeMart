ALTER TABLE user_wallet ADD ledger_seq BIGINT UNSIGNED NOT NULL DEFAULT 0;
CREATE TABLE wallet_entries (
 user_id VARCHAR(64) NOT NULL, seq BIGINT UNSIGNED NOT NULL,
 entry_id CHAR(36) NOT NULL UNIQUE, kind ENUM('OPENING','TOP_UP','PURCHASE','CHECKOUT','REFUND') NOT NULL,
 reference_id VARCHAR(64) NOT NULL, delta BIGINT NOT NULL, balance_after BIGINT NOT NULL,
 occurred_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY(user_id,seq), UNIQUE(kind,reference_id), INDEX(user_id,kind,seq),
 FOREIGN KEY(user_id) REFERENCES user_wallet(user_id),
 CHECK(balance_after>=0), CHECK((kind='OPENING' AND seq=1 AND delta=balance_after)
 OR (kind IN ('PURCHASE','CHECKOUT') AND delta<0) OR (kind IN ('TOP_UP','REFUND') AND delta>0))
);
INSERT INTO wallet_entries(user_id,seq,entry_id,kind,reference_id,delta,balance_after)
 SELECT user_id,1,UUID(),'OPENING',user_id,balance,balance FROM user_wallet;
UPDATE user_wallet SET ledger_seq=1;
CREATE TABLE sales (
 source_kind ENUM('PURCHASE','CHECKOUT') NOT NULL,source_id CHAR(36) NOT NULL,
 user_id VARCHAR(64) NOT NULL, subtotal BIGINT NOT NULL, discount_total BIGINT NOT NULL DEFAULT 0,
 net_total BIGINT AS (subtotal-discount_total) STORED, purchased_at TIMESTAMP(3) NOT NULL,
 pricing_version INT NOT NULL DEFAULT 1, PRIMARY KEY(source_kind,source_id),
 FOREIGN KEY(user_id) REFERENCES users(user_id), INDEX(user_id,purchased_at),
 CHECK(discount_total BETWEEN 0 AND subtotal)
);
INSERT INTO sales(source_kind,source_id,user_id,subtotal,purchased_at,pricing_version)
 SELECT IF(checkout_id IS NULL,'PURCHASE','CHECKOUT'),COALESCE(checkout_id,id),user_id,SUM(total_price),MIN(created_at),0
 FROM purchases GROUP BY IF(checkout_id IS NULL,'PURCHASE','CHECKOUT'),COALESCE(checkout_id,id),user_id;
ALTER TABLE purchases ADD discount_amount INT NOT NULL DEFAULT 0,
 ADD net_amount BIGINT AS (total_price-discount_amount) STORED,
 ADD CHECK(discount_amount BETWEEN 0 AND total_price);
