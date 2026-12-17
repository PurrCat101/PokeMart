CREATE TABLE membership_policies(effective_from DATE PRIMARY KEY,levels JSON NOT NULL, published_by VARCHAR(64) NOT NULL);
CREATE TABLE membership_periods(user_id VARCHAR(64),period_start DATE, tier ENUM('BRONZE','SILVER','GOLD') NOT NULL,
 qualifying_spend BIGINT, qualifying_orders INT, qualifying_year_points BIGINT, PRIMARY KEY(user_id,period_start));
CREATE TABLE loyalty_accounts(user_id VARCHAR(64),calendar_year INT, year_net_spend BIGINT UNSIGNED DEFAULT 0,
 points_balance BIGINT AS (year_net_spend DIV 100) STORED, PRIMARY KEY(user_id,calendar_year));
CREATE TABLE membership_qualifications(source_kind VARCHAR(10),source_id CHAR(36),user_id VARCHAR(64) NOT NULL,
 completed_at TIMESTAMP(3) NOT NULL, qualifying_total BIGINT NOT NULL, earned_points INT NOT NULL,
 balance_after BIGINT NOT NULL, PRIMARY KEY(source_kind,source_id), INDEX(user_id,completed_at));
