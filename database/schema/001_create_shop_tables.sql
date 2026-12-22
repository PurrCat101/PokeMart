-- MySQL 8.4 schema through 024_card_fingerprint. Keep this baseline immutable.

SET NAMES utf8mb4;

CREATE TABLE `admin_audit_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `actor` varchar(64) DEFAULT NULL,
  `action` varchar(100) DEFAULT NULL,
  `entity_id` varchar(64) DEFAULT NULL,
  `details` json DEFAULT NULL,
  `created_at` timestamp(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `checkout_quotes` (
  `id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `fingerprint` char(64) NOT NULL,
  `expires_at` timestamp(3) NOT NULL,
  `used_at` timestamp(3) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `expires_at` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `commerce_actions` (
  `actor` varchar(64) NOT NULL,
  `action_key` char(36) NOT NULL,
  `fingerprint` char(64) NOT NULL,
  `result` json DEFAULT NULL,
  PRIMARY KEY (`actor`,`action_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `coupon_grants` (
  `id` char(36) NOT NULL,
  `promotion_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `code` varchar(40) DEFAULT NULL,
  `period_start` date NOT NULL,
  `tier` varchar(10) NOT NULL,
  `slot` int NOT NULL,
  `used_at` timestamp(3) NULL DEFAULT NULL,
  `expires_at` timestamp(3) NULL DEFAULT NULL,
  `run_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `promotion_id` (`promotion_id`,`user_id`,`period_start`,`slot`),
  UNIQUE KEY `code` (`code`),
  KEY `user_id` (`user_id`,`used_at`),
  KEY `run_id` (`run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `item_reference` (
  `source_id` int NOT NULL,
  `name` varchar(128) NOT NULL,
  `pokeapi_cost` int unsigned NOT NULL DEFAULT '0',
  `category` varchar(128) DEFAULT NULL,
  `sprite_url` varchar(512) DEFAULT NULL,
  PRIMARY KEY (`source_id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `loyalty_accounts` (
  `user_id` varchar(64) NOT NULL,
  `calendar_year` int NOT NULL,
  `year_net_spend` bigint unsigned DEFAULT '0',
  `points_balance` bigint GENERATED ALWAYS AS ((`year_net_spend` DIV 100)) STORED,
  PRIMARY KEY (`user_id`,`calendar_year`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `membership_periods` (
  `user_id` varchar(64) NOT NULL,
  `period_start` date NOT NULL,
  `tier` enum('BRONZE','SILVER','GOLD') NOT NULL,
  `qualifying_spend` bigint DEFAULT NULL,
  `qualifying_orders` int DEFAULT NULL,
  `qualifying_year_points` bigint DEFAULT NULL,
  PRIMARY KEY (`user_id`,`period_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `membership_policies` (
  `effective_from` date NOT NULL,
  `levels` json NOT NULL,
  `published_by` varchar(64) NOT NULL,
  PRIMARY KEY (`effective_from`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `membership_qualifications` (
  `source_kind` varchar(10) NOT NULL,
  `source_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `completed_at` timestamp(3) NOT NULL,
  `qualifying_total` bigint NOT NULL,
  `earned_points` int NOT NULL,
  `balance_after` bigint NOT NULL,
  PRIMARY KEY (`source_kind`,`source_id`),
  KEY `user_id` (`user_id`,`completed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `notification_attempts` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `event_id` char(36) NOT NULL,
  `attempt_no` int NOT NULL,
  `outcome` enum('ACCEPTED','TIMEOUT','REJECTED','RATE_LIMITED','UNAVAILABLE','EXPIRED','COALESCED','POISON') NOT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_attempts_event` (`event_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `notifications` (
  `id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `event_id` char(36) NOT NULL,
  `type` varchar(64) NOT NULL,
  `reference_id` char(36) NOT NULL,
  `title` varchar(120) NOT NULL,
  `body` varchar(255) NOT NULL,
  `read_at` timestamp(3) NULL DEFAULT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `group_key` char(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_notifications_user` (`user_id`,`created_at`),
  KEY `idx_notifications_event` (`event_id`),
  KEY `idx_notifications_group` (`user_id`,`type`,`group_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `outbox_events` (
  `event_id` char(36) NOT NULL,
  `type` varchar(64) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `reference_id` char(36) NOT NULL,
  `payload_json` json NOT NULL,
  `occurred_at` timestamp(3) NOT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `published_at` timestamp(3) NULL DEFAULT NULL,
  PRIMARY KEY (`event_id`),
  KEY `idx_outbox_unpublished` (`published_at`,`created_at`),
  KEY `idx_outbox_reference` (`reference_id`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `pokemon_reference` (
  `source_id` int NOT NULL,
  `name` varchar(64) NOT NULL,
  `base_experience` smallint unsigned NOT NULL,
  `types` json NOT NULL,
  `sprite_url` varchar(512) DEFAULT NULL,
  PRIMARY KEY (`source_id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `listings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `pokemon_source_id` int DEFAULT NULL,
  `item_source_id` int DEFAULT NULL,
  `price` int NOT NULL,
  `stock` int NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `required_kyc_level` tinyint unsigned NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_listings_pokemon` (`pokemon_source_id`),
  UNIQUE KEY `uq_listings_item` (`item_source_id`),
  CONSTRAINT `fk_listings_item` FOREIGN KEY (`item_source_id`) REFERENCES `item_reference` (`source_id`),
  CONSTRAINT `fk_listings_pokemon` FOREIGN KEY (`pokemon_source_id`) REFERENCES `pokemon_reference` (`source_id`),
  CONSTRAINT `chk_listings_kyc` CHECK ((`required_kyc_level` between 0 and 2)),
  CONSTRAINT `chk_listings_one_product` CHECK (((`pokemon_source_id` is null) <> (`item_source_id` is null))),
  CONSTRAINT `chk_listings_price` CHECK ((`price` >= 0)),
  CONSTRAINT `chk_listings_stock` CHECK ((`stock` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `processed_events` (
  `event_id` char(36) NOT NULL,
  `processed_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`event_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `promotion_uses` (
  `promotion_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `source_kind` varchar(10) NOT NULL,
  `source_id` char(36) NOT NULL,
  `snapshot` json NOT NULL,
  PRIMARY KEY (`source_kind`,`source_id`),
  KEY `promotion_id` (`promotion_id`,`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `promotions` (
  `id` char(36) NOT NULL,
  `version` int NOT NULL DEFAULT '1',
  `state` enum('DRAFT','PUBLISHED','PAUSED') DEFAULT 'DRAFT',
  `config` json NOT NULL,
  `code` varchar(40) DEFAULT NULL,
  `created_at` timestamp(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `coupon_runs` (
  `id` char(36) NOT NULL,
  `promotion_id` char(36) NOT NULL,
  `cutoff` datetime(3) NOT NULL,
  `status` enum('PENDING','COMPLETED','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
  `issued` int DEFAULT '0',
  `attempts` int DEFAULT '0',
  `reason` varchar(80) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `promotion_id` (`promotion_id`,`cutoff`),
  CONSTRAINT `coupon_runs_ibfk_1` FOREIGN KEY (`promotion_id`) REFERENCES `promotions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `coupon_recipients` (
  `run_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `tier` varchar(10) NOT NULL,
  `quantity` int NOT NULL,
  PRIMARY KEY (`run_id`,`user_id`),
  CONSTRAINT `coupon_recipients_ibfk_1` FOREIGN KEY (`run_id`) REFERENCES `coupon_runs` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `users` (
  `user_id` varchar(64) NOT NULL,
  `email` varchar(254) NOT NULL,
  `display_name` varchar(100) NOT NULL,
  `password_hash` varchar(255) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `admin_roles` (
  `user_id` varchar(64) NOT NULL,
  `role` enum('MARKETING','ADMIN') NOT NULL,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `admin_roles_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `auth_sessions` (
  `session_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `idle_expires_at` datetime(3) NOT NULL,
  `last_used_at` datetime(3) DEFAULT NULL,
  `revoked_at` datetime(3) DEFAULT NULL,
  `revoke_reason` enum('LOGOUT','ROTATION_REUSE','USER_REVOKED_ALL','ADMIN') DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  KEY `idx_auth_sessions_user` (`user_id`,`revoked_at`),
  CONSTRAINT `fk_auth_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `auth_refresh_tokens` (
  `token_id` char(36) NOT NULL,
  `session_id` char(36) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `issued_at` datetime(3) NOT NULL,
  `used_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`token_id`),
  UNIQUE KEY `token_hash` (`token_hash`),
  KEY `idx_auth_refresh_session` (`session_id`),
  CONSTRAINT `fk_auth_refresh_session` FOREIGN KEY (`session_id`) REFERENCES `auth_sessions` (`session_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `checkouts` (
  `id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `request_hash` char(64) NOT NULL,
  `response_json` json DEFAULT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `fk_checkout_user` (`user_id`),
  CONSTRAINT `fk_checkout_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `payment_methods` (
  `id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `provider_method_id` varchar(64) NOT NULL,
  `brand` varchar(20) NOT NULL,
  `last4` char(4) NOT NULL,
  `exp_month` tinyint unsigned NOT NULL,
  `exp_year` smallint unsigned NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `provider_fingerprint` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `provider_method_id` (`provider_method_id`),
  UNIQUE KEY `uq_saved_card` (`user_id`,`provider_fingerprint`,`exp_month`,`exp_year`),
  KEY `idx_payment_methods_user` (`user_id`,`created_at`),
  CONSTRAINT `fk_payment_methods_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_payment_methods_month` CHECK ((`exp_month` between 1 and 12))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `purchases` (
  `id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `pokemon_source_id` int DEFAULT NULL,
  `item_source_id` int DEFAULT NULL,
  `kind` enum('POKEMON','ITEM') GENERATED ALWAYS AS (if((`pokemon_source_id` is null),_utf8mb4'ITEM',_utf8mb4'POKEMON')) STORED NOT NULL,
  `quantity` int NOT NULL,
  `unit_price` int NOT NULL,
  `total_price` int NOT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `checkout_id` char(36) DEFAULT NULL,
  `discount_amount` int NOT NULL DEFAULT '0',
  `net_amount` bigint GENERATED ALWAYS AS ((`total_price` - `discount_amount`)) STORED,
  PRIMARY KEY (`id`),
  KEY `fk_purchase_pokemon` (`pokemon_source_id`),
  KEY `fk_purchase_item` (`item_source_id`),
  KEY `idx_purchase_user_kind_created` (`user_id`,`kind`,`created_at` DESC,`id` DESC),
  KEY `idx_purchase_user_created` (`user_id`,`created_at` DESC,`id` DESC),
  KEY `idx_purchase_checkout` (`checkout_id`),
  CONSTRAINT `fk_purchase_checkout` FOREIGN KEY (`checkout_id`) REFERENCES `checkouts` (`id`),
  CONSTRAINT `fk_purchase_item` FOREIGN KEY (`item_source_id`) REFERENCES `item_reference` (`source_id`),
  CONSTRAINT `fk_purchase_pokemon` FOREIGN KEY (`pokemon_source_id`) REFERENCES `pokemon_reference` (`source_id`),
  CONSTRAINT `fk_purchase_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_purchase_one_product` CHECK (((`pokemon_source_id` is null) <> (`item_source_id` is null))),
  CONSTRAINT `chk_purchase_quantity` CHECK ((`quantity` between 1 and 99)),
  CONSTRAINT `chk_purchase_total` CHECK ((`total_price` = (`unit_price` * `quantity`))),
  CONSTRAINT `purchases_chk_1` CHECK ((`discount_amount` between 0 and `total_price`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `purchase_receipts` (
  `purchase_id` char(36) NOT NULL,
  `state` enum('LEGACY_CLOSED','AWAITING_CONFIRMATION','UNDER_REVIEW','ACCEPTED','AUTO_ACCEPTED','RESOLVED') NOT NULL,
  `confirm_by` timestamp(3) NULL DEFAULT NULL,
  `resolved_at` timestamp(3) NULL DEFAULT NULL,
  `eligible_amount` bigint DEFAULT NULL,
  `version` int NOT NULL DEFAULT '1',
  PRIMARY KEY (`purchase_id`),
  KEY `state` (`state`,`confirm_by`),
  CONSTRAINT `purchase_receipts_ibfk_1` FOREIGN KEY (`purchase_id`) REFERENCES `purchases` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `claims` (
  `claim_id` char(36) NOT NULL,
  `purchase_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `reason_code` varchar(48) NOT NULL,
  `description` varchar(1000) NOT NULL,
  `requested_qty` int NOT NULL,
  `status` enum('OPEN','IN_REVIEW','NEEDS_INFO','RESOLVED') DEFAULT 'OPEN',
  `reviewer_id` varchar(64) DEFAULT NULL,
  `decision` enum('FULL_REFUND','PARTIAL_REFUND','DENIED') DEFAULT NULL,
  `customer_reason` varchar(1000) DEFAULT NULL,
  `refund_amount` int DEFAULT NULL,
  `returned_qty` int DEFAULT NULL,
  `missing_qty` int DEFAULT NULL,
  `restock_qty` int DEFAULT NULL,
  `return_status` varchar(20) DEFAULT NULL,
  `version` int NOT NULL DEFAULT '1',
  `created_at` timestamp(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  `resolved_at` timestamp(3) NULL DEFAULT NULL,
  PRIMARY KEY (`claim_id`),
  UNIQUE KEY `purchase_id` (`purchase_id`),
  KEY `user_id` (`user_id`,`created_at`),
  KEY `status` (`status`,`created_at`),
  CONSTRAINT `claims_ibfk_1` FOREIGN KEY (`purchase_id`) REFERENCES `purchase_receipts` (`purchase_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `claim_events` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `claim_id` char(36) DEFAULT NULL,
  `actor` varchar(64) DEFAULT NULL,
  `message` varchar(1000) DEFAULT NULL,
  `created_at` timestamp(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `claim_id` (`claim_id`),
  CONSTRAINT `claim_events_ibfk_1` FOREIGN KEY (`claim_id`) REFERENCES `claims` (`claim_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `sales` (
  `source_kind` enum('PURCHASE','CHECKOUT') NOT NULL,
  `source_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `subtotal` bigint NOT NULL,
  `discount_total` bigint NOT NULL DEFAULT '0',
  `net_total` bigint GENERATED ALWAYS AS ((`subtotal` - `discount_total`)) STORED,
  `purchased_at` timestamp(3) NOT NULL,
  `pricing_version` int NOT NULL DEFAULT '1',
  `completed_at` timestamp(3) NULL DEFAULT NULL,
  `refunded_total` bigint NOT NULL DEFAULT '0',
  `qualifying_total` bigint DEFAULT NULL,
  `points_earned` int DEFAULT NULL,
  PRIMARY KEY (`source_kind`,`source_id`),
  KEY `user_id` (`user_id`,`purchased_at`),
  KEY `user_id_2` (`user_id`,`completed_at`),
  CONSTRAINT `sales_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `sales_chk_1` CHECK ((`discount_total` between 0 and `subtotal`)),
  CONSTRAINT `sales_chk_2` CHECK ((`refunded_total` between 0 and `net_total`)),
  CONSTRAINT `sales_chk_3` CHECK ((`qualifying_total` between 0 and (`net_total` - `refunded_total`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `shipments` (
  `purchase_id` char(36) NOT NULL,
  `processing_status` enum('PENDING','PROCESSING','RETRY_WAIT','LABEL_CREATED','FAILED','UNKNOWN') NOT NULL DEFAULT 'PENDING',
  `delivery_status` enum('WAITING_FOR_SHIPMENT','LABEL_CREATED','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED','REFUSED') NOT NULL DEFAULT 'WAITING_FOR_SHIPMENT',
  `provider_shipment_id` varchar(128) DEFAULT NULL,
  `tracking_number` varchar(128) DEFAULT NULL,
  `attempt_count` int unsigned NOT NULL DEFAULT '0',
  `next_attempt_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `claimed_until` timestamp(3) NULL DEFAULT NULL,
  `last_error_code` varchar(64) DEFAULT NULL,
  `last_error_message` varchar(512) DEFAULT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `delivered_at` timestamp(3) NULL DEFAULT NULL,
  PRIMARY KEY (`purchase_id`),
  KEY `idx_shipment_due_work` (`processing_status`,`next_attempt_at`),
  KEY `idx_shipment_lease` (`processing_status`,`claimed_until`),
  CONSTRAINT `fk_shipment_purchase` FOREIGN KEY (`purchase_id`) REFERENCES `purchases` (`id`) ON DELETE CASCADE,
  CONSTRAINT `chk_shipment_attempts` CHECK ((`attempt_count` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `top_ups` (
  `top_up_id` char(36) NOT NULL,
  `user_id` varchar(64) NOT NULL,
  `amount_baht` int unsigned NOT NULL,
  `status` enum('PENDING','COMPLETED','FAILED','UNKNOWN') NOT NULL DEFAULT 'PENDING',
  `provider_payment_id` varchar(128) DEFAULT NULL,
  `last_error_code` varchar(64) DEFAULT NULL,
  `attempt_count` int unsigned NOT NULL DEFAULT '0',
  `next_attempt_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `claimed_until` timestamp(3) NULL DEFAULT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `payment_method_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`top_up_id`),
  KEY `fk_top_up_user` (`user_id`),
  KEY `idx_top_up_due_work` (`status`,`next_attempt_at`),
  KEY `idx_top_up_lease` (`status`,`claimed_until`),
  KEY `idx_top_ups_payment_method` (`payment_method_id`),
  CONSTRAINT `fk_top_up_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_top_up_amount` CHECK ((`amount_baht` between 1 and 10000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `user_inventory` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` varchar(64) NOT NULL,
  `pokemon_source_id` int DEFAULT NULL,
  `item_source_id` int DEFAULT NULL,
  `quantity` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inventory_user_pokemon` (`user_id`,`pokemon_source_id`),
  UNIQUE KEY `uq_inventory_user_item` (`user_id`,`item_source_id`),
  KEY `fk_inventory_pokemon` (`pokemon_source_id`),
  KEY `fk_inventory_item` (`item_source_id`),
  CONSTRAINT `fk_inventory_item` FOREIGN KEY (`item_source_id`) REFERENCES `item_reference` (`source_id`),
  CONSTRAINT `fk_inventory_pokemon` FOREIGN KEY (`pokemon_source_id`) REFERENCES `pokemon_reference` (`source_id`),
  CONSTRAINT `fk_inventory_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_inventory_one_product` CHECK (((`pokemon_source_id` is null) <> (`item_source_id` is null))),
  CONSTRAINT `chk_inventory_quantity` CHECK ((`quantity` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `user_wallet` (
  `user_id` varchar(64) NOT NULL,
  `balance` int NOT NULL,
  `ledger_seq` bigint unsigned NOT NULL DEFAULT '0',
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_wallet_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_wallet_balance` CHECK ((`balance` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `wallet_entries` (
  `user_id` varchar(64) NOT NULL,
  `seq` bigint unsigned NOT NULL,
  `entry_id` char(36) NOT NULL,
  `kind` enum('OPENING','TOP_UP','PURCHASE','CHECKOUT','REFUND') NOT NULL,
  `reference_id` varchar(64) NOT NULL,
  `delta` bigint NOT NULL,
  `balance_after` bigint NOT NULL,
  `occurred_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`user_id`,`seq`),
  UNIQUE KEY `entry_id` (`entry_id`),
  UNIQUE KEY `kind` (`kind`,`reference_id`),
  KEY `user_id` (`user_id`,`kind`,`seq`),
  CONSTRAINT `wallet_entries_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `user_wallet` (`user_id`),
  CONSTRAINT `wallet_entries_chk_1` CHECK ((`balance_after` >= 0)),
  CONSTRAINT `wallet_entries_chk_2` CHECK ((((`kind` = _utf8mb4'OPENING') and (`seq` = 1) and (`delta` = `balance_after`)) or ((`kind` in (_utf8mb4'PURCHASE',_utf8mb4'CHECKOUT')) and (`delta` < 0)) or ((`kind` in (_utf8mb4'TOP_UP',_utf8mb4'REFUND')) and (`delta` > 0))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `wallet_refunds` (
  `refund_id` char(36) NOT NULL,
  `claim_id` char(36) NOT NULL,
  `user_id` varchar(64) DEFAULT NULL,
  `amount` int NOT NULL,
  `wallet_entry_id` char(36) NOT NULL,
  `posted_at` timestamp(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`refund_id`),
  UNIQUE KEY `claim_id` (`claim_id`),
  UNIQUE KEY `wallet_entry_id` (`wallet_entry_id`),
  CONSTRAINT `wallet_refunds_ibfk_1` FOREIGN KEY (`wallet_entry_id`) REFERENCES `wallet_entries` (`entry_id`),
  CONSTRAINT `wallet_refunds_chk_1` CHECK ((`amount` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
