ALTER TABLE shipments MODIFY delivery_status ENUM('WAITING_FOR_SHIPMENT','LABEL_CREATED','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED','REFUSED') NOT NULL DEFAULT 'WAITING_FOR_SHIPMENT',
 ADD delivered_at TIMESTAMP(3) NULL;
ALTER TABLE sales ADD completed_at TIMESTAMP(3) NULL, ADD refunded_total BIGINT NOT NULL DEFAULT 0,
 ADD qualifying_total BIGINT NULL, ADD points_earned INT NULL, ADD INDEX(user_id,completed_at),
 ADD CHECK(refunded_total BETWEEN 0 AND net_total), ADD CHECK(qualifying_total BETWEEN 0 AND net_total-refunded_total);
CREATE TABLE admin_roles(user_id VARCHAR(64) PRIMARY KEY, role ENUM('MARKETING','ADMIN') NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(user_id) ON DELETE CASCADE);
CREATE TABLE admin_audit_log(id BIGINT AUTO_INCREMENT PRIMARY KEY,actor VARCHAR(64), action VARCHAR(100),
 entity_id VARCHAR(64), details JSON, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3));
CREATE TABLE commerce_actions(actor VARCHAR(64), action_key CHAR(36), fingerprint CHAR(64) NOT NULL, result JSON,
 PRIMARY KEY(actor,action_key));
CREATE TABLE purchase_receipts(
 purchase_id CHAR(36) PRIMARY KEY, state ENUM('LEGACY_CLOSED','AWAITING_CONFIRMATION','UNDER_REVIEW','ACCEPTED','AUTO_ACCEPTED','RESOLVED') NOT NULL,
 confirm_by TIMESTAMP(3) NULL, resolved_at TIMESTAMP(3) NULL, eligible_amount BIGINT NULL, version INT NOT NULL DEFAULT 1,
 INDEX(state,confirm_by), FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE);
INSERT INTO purchase_receipts(purchase_id,state) SELECT purchase_id,'LEGACY_CLOSED' FROM shipments WHERE delivery_status IN ('DELIVERED','DELIVERY_FAILED');
CREATE TABLE claims(
 claim_id CHAR(36) PRIMARY KEY,purchase_id CHAR(36) NOT NULL UNIQUE, user_id VARCHAR(64) NOT NULL,
 reason_code VARCHAR(48) NOT NULL, description VARCHAR(1000) NOT NULL, requested_qty INT NOT NULL,
 status ENUM('OPEN','IN_REVIEW','NEEDS_INFO','RESOLVED') DEFAULT 'OPEN',
 reviewer_id VARCHAR(64), decision ENUM('FULL_REFUND','PARTIAL_REFUND','DENIED'), customer_reason VARCHAR(1000),
 refund_amount INT, returned_qty INT, missing_qty INT, restock_qty INT, return_status VARCHAR(20),
 version INT NOT NULL DEFAULT 1, created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3), resolved_at TIMESTAMP(3) NULL,
 FOREIGN KEY(purchase_id) REFERENCES purchase_receipts(purchase_id) ON DELETE CASCADE, INDEX(user_id,created_at), INDEX(status,created_at));
CREATE TABLE claim_events(id BIGINT AUTO_INCREMENT PRIMARY KEY,claim_id CHAR(36),actor VARCHAR(64),message VARCHAR(1000),
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),FOREIGN KEY(claim_id) REFERENCES claims(claim_id) ON DELETE CASCADE);
CREATE TABLE wallet_refunds(refund_id CHAR(36) PRIMARY KEY,claim_id CHAR(36) NOT NULL UNIQUE,user_id VARCHAR(64),
 amount INT NOT NULL CHECK(amount>0),wallet_entry_id CHAR(36) NOT NULL UNIQUE, posted_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 FOREIGN KEY(wallet_entry_id) REFERENCES wallet_entries(entry_id));
