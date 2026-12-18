CREATE TABLE promotions (
 id CHAR(36) PRIMARY KEY, version INT NOT NULL DEFAULT 1, state ENUM('DRAFT','PUBLISHED','PAUSED') DEFAULT 'DRAFT',
 config JSON NOT NULL, code VARCHAR(40) UNIQUE, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
);
CREATE TABLE checkout_quotes (
 id CHAR(36) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, fingerprint CHAR(64) NOT NULL,
 expires_at TIMESTAMP(3) NOT NULL, used_at TIMESTAMP(3) NULL, INDEX(expires_at)
);
CREATE TABLE promotion_uses (
 promotion_id CHAR(36) NOT NULL, user_id VARCHAR(64) NOT NULL, source_kind VARCHAR(10), source_id CHAR(36),
 snapshot JSON NOT NULL, PRIMARY KEY(source_kind,source_id), INDEX(promotion_id,user_id)
);
CREATE TABLE coupon_grants (
 id CHAR(36) PRIMARY KEY, promotion_id CHAR(36) NOT NULL, user_id VARCHAR(64) NOT NULL, code VARCHAR(40) UNIQUE,
 period_start DATE NOT NULL, tier VARCHAR(10) NOT NULL, slot INT NOT NULL, used_at TIMESTAMP(3) NULL,
 UNIQUE(promotion_id,user_id,period_start,slot), INDEX(user_id,used_at)
);
