ALTER TABLE coupon_grants ADD expires_at TIMESTAMP(3) NULL, ADD run_id CHAR(36) NULL, ADD INDEX(run_id);
CREATE TABLE coupon_runs (
 id CHAR(36) PRIMARY KEY, promotion_id CHAR(36) NOT NULL, cutoff DATETIME(3) NOT NULL,
 status ENUM('PENDING','COMPLETED','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
 issued INT DEFAULT 0, attempts INT DEFAULT 0, reason VARCHAR(80),
 UNIQUE(promotion_id,cutoff), FOREIGN KEY(promotion_id) REFERENCES promotions(id) ON DELETE CASCADE
);
CREATE TABLE coupon_recipients (
 run_id CHAR(36) NOT NULL, user_id VARCHAR(64) NOT NULL, tier VARCHAR(10) NOT NULL, quantity INT NOT NULL,
 PRIMARY KEY(run_id,user_id), FOREIGN KEY(run_id) REFERENCES coupon_runs(id) ON DELETE CASCADE
);
