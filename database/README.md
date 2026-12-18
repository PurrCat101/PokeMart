# Database

Liquibase applies the schema and seed data (see [Schema migrations](#schema-migrations-liquibase) below); MySQL itself no longer runs the SQL files. The deterministic baseline contains 1,025 main National Pokédex Pokémon and 2,222 canonical PokeAPI item names. The checked-in SQL seed is the runtime source of truth; normal startup and tests do not require an `api-data` checkout or call PokéAPI. A duplicate Roseli Berry resource in the source is intentionally canonicalized to its lowest source ID.

## Schema and relationships

![PokéMart MySQL entity relationship diagram](schema/erd.svg)

The current schema is the frozen baseline [`schema/001_create_shop_tables.sql`](schema/001_create_shop_tables.sql) plus the Liquibase changesets after it (`migrations/007` and later: shipments, unified orders/inventory/listings, `checkouts`). [`schema/pokemart.dbml`](schema/pokemart.dbml) is the source for the diagram below and always shows the end result; `erd.svg` is exported from it by hand and can lag behind (regenerate it from the DBML in dbdiagram.io after a schema change). `pokemon_reference` is the shared catalog; a listing may be present for each catalog Pokémon, while inventory and purchase rows refer back to that Pokémon. The arrows label cardinality from `pokemon_reference` to the related table.

### Open or edit the ERD in dbdiagram.io

The copyable DBML source is [`schema/pokemart.dbml`](schema/pokemart.dbml). In dbdiagram.io, create a diagram, then copy and paste the complete contents of that file into the editor. The named `Ref` lines match the actual foreign keys from the SQL schema.

### Columns and keys

| Table | Column | MySQL type | Null | Key / rule |
|---|---|---|---|---|
| `pokemon_reference` | `source_id` | `INT` | No | PK |
| | `name` | `VARCHAR(64)` | No | UNIQUE |
| | `base_experience` | `SMALLINT UNSIGNED` | No | |
| | `types` | `JSON` | No | |
| | `sprite_url` | `VARCHAR(512)` | Yes | |
| `users` | `user_id` | `VARCHAR(64)` | No | PK |
| | `email` | `VARCHAR(254)` | No | UNIQUE |
| | `display_name` | `VARCHAR(100)` | No | |
| | `password_hash` | `VARCHAR(255)` | Yes | scrypt hash; NULL until credentials are provisioned |
| | `is_active` | `BOOLEAN` | No | DEFAULT `TRUE` |
| | `created_at` | `TIMESTAMP(3)` | No | DEFAULT `CURRENT_TIMESTAMP(3)` |
| `item_reference` | `source_id` | `INT` | No | PK |
| | `name` | `VARCHAR(128)` | No | UNIQUE |
| | `pokeapi_cost` | `INT UNSIGNED` | No | DEFAULT `0` |
| | `category` | `VARCHAR(128)` | Yes | |
| | `sprite_url` | `VARCHAR(512)` | Yes | |
| `listings` | `id` | `BIGINT UNSIGNED` | No | PK, auto-increment |
| | `pokemon_source_id` / `item_source_id` | `INT` | Yes | FK → `pokemon_reference` / `item_reference`; CHECK exactly one is set; each has its own UNIQUE key, so at most one listing per product |
| | `price`, `stock` | `INT` | No | CHECK `>= 0` |
| | `active` | `BOOLEAN` | No | DEFAULT `TRUE` |
| | `required_kyc_level` | `TINYINT UNSIGNED` | No | CHECK 0–2 |
| `user_wallet` | `user_id` | `VARCHAR(64)` | No | PK, FK → `users.user_id` (one-to-one) |
| | `balance` | `INT` | No | CHECK `balance >= 0` |
| `user_inventory` | `id` | `BIGINT UNSIGNED` | No | PK, auto-increment (a nullable product column cannot be in a primary key) |
| | `user_id` | `VARCHAR(64)` | No | FK → `users.user_id` |
| | `pokemon_source_id` / `item_source_id` | `INT` | Yes | FK → `pokemon_reference` / `item_reference`; CHECK exactly one is set. Unique `(user_id, pokemon_source_id)` and `(user_id, item_source_id)` give one row per user per product |
| | `quantity` | `INT` | No | CHECK `quantity > 0` |
| `purchases` | `id` | `CHAR(36)` | No | PK; client-generated UUID (server-generated for the lines of a checkout) |
| `purchases` | `checkout_id` | `CHAR(36)` | Yes | FK → `checkouts.id`; set for purchases bought through `POST /checkouts`, NULL otherwise |
| `checkouts` | `id` | `CHAR(36)` | No | PK; client-generated checkoutId, the idempotency key and order id of one bag |
| `checkouts` | `user_id` | `VARCHAR(64)` | No | FK → `users.user_id` |
| `checkouts` | `request_hash` | `CHAR(64)` | No | SHA-256 of the normalized bag; the same id with another hash is refused |
| `checkouts` | `response_json` | `JSON` | Yes | The `201` body, replayed for an identical retry |
| | `user_id` | `VARCHAR(64)` | No | FK → `users.user_id`; leads `idx_purchase_user_kind_created` |
| | `pokemon_source_id` / `item_source_id` | `INT` | Yes | FK → `pokemon_reference` / `item_reference`; CHECK exactly one is set |
| | `kind` | `ENUM('POKEMON','ITEM')` | No | STORED generated column, derived from which product column is set |
| | `quantity` | `INT` | No | CHECK 1–99 |
| | `unit_price` | `INT` | No | Price snapshot |
| | `total_price` | `INT` | No | Price snapshot; CHECK `total_price = unit_price * quantity` |
| | `created_at` | `TIMESTAMP(3)` | No | DEFAULT `CURRENT_TIMESTAMP(3)` |

The remaining index columns are `kind, created_at DESC, id DESC` in `idx_purchase_user_kind_created`. Pokémon and item orders, shipments and inventory share one table each (`purchases`, `shipments`, `user_inventory`); see migration 008.

The fresh-volume seed provisions the demo account `lab-user-001@example.test`, its wallet, and KYC `level` 1 (the KYC service seeds it; level 1 can shop). Changeset `002-seed-reference-data` adds 29 `lab-kyc-*` accounts, one per KYC test case, each with its own wallet and the same demo password; their KYC level and status are set by the tests themselves. Sign in with password `PokeMartLab!2026` for local practice only. It also creates `lab-empty-user-001`, a test-only active profile with no wallet or password. Passwords are stored as scrypt hashes, never plaintext. The schema does not include a public registration or password-reset endpoint; legacy profiles have a NULL password hash and cannot sign in until credentials are provisioned.

Authentication uses one-hour HS256 access tokens. The API checks the JWT signature, issuer, audience, expiry, and active user record on protected wallet, inventory, and purchase operations. Catalog reads stay public. Configure `AUTH_JWT_SECRET` with at least 32 random bytes outside the local lab; the default Compose secret and seeded credentials are development-only. Use HTTPS, rate limiting, secret management, and a refresh/revocation strategy before production use. A stateless token cannot be explicitly logged out; the client should discard it.

User IDs are foreign-key constrained: one user has at most one wallet, and may have many Pokémon/item inventory and purchase rows. Purchase prices are snapshots; a purchase does not reference a shop listing. The schema has no `idempotency_keys` table: a committed purchase ID is protected by the relevant purchase table's primary key.

The generated reference seed is pinned at PokeAPI/api-data commit `447bd5c378bf87da964bfe4dd7487a7bf1d97cbd`. Pokémon price derives from base experience, item price derives from the recorded PokeAPI cost, and stock is deterministic. KYC tiers: level 0 buys nothing; every Pokémon and ordinary item listing needs level 1; the Master tier (Master Ball, Full Restore, Max Potion/Revive/Ether/Elixir, Revival Herb, PP Max, Sacred Ash) needs level 2. Changeset `002-seed-reference-data` applies this on top of the catalog seed. All price, stock, activation, and KYC rules are fictional PokéMart-owned data.

PokeAPI data: [PokeAPI REST API](https://pokeapi.co/) and [PokeAPI project](https://github.com/PokeAPI/pokeapi). Review the applicable license and attribution terms before redistributing or publishing the snapshot.

## Schema migrations (Liquibase)

`database/liquibase/db.changelog-master.yaml` is the single list of database changes. A one-shot `liquibase` service in `docker-compose.yml` applies it after MySQL is healthy, and the API, BFF and shipping worker only start once it has finished successfully, so nothing ever runs against an empty database. Liquibase records what it applied in the `DATABASECHANGELOG` table, so running it again does nothing.

| Command | What it does |
|---|---|
| `make up` | Starts everything, including the migration step |
| `make db-migrate` | Applies pending changesets (safe to repeat) |
| `make db-status` | Lists which changesets are applied or pending |
| `make db-adopt` | **One time, for a volume created before Liquibase:** records the baseline as already applied without running it |
| `make db-reset` | **Destructive.** Deletes the volume and re-applies every changeset |

The baseline changesets point at the existing files, so there is nothing to keep in sync: `001-baseline-schema` runs `schema/001_create_shop_tables.sql` (the schema with migrations 001-006 already folded in; it is not updated by later changes) and the `seed` changesets run `seed/*.sql`. Two contexts exist: `schema` and `seed`; set `LIQUIBASE_CONTEXTS=schema` to get an empty schema.

The changelog has seven changesets (`001`-`007`; `007` adds the back office accounts) that group the older history in its original order; the migration files themselves are unchanged. A volume created from the earlier 24-changeset changelog must be recreated once with `make db-reset`. New changes continue as `008-...`, one changeset per migration file.

To change the schema, add a new numbered `changeSet` at the end of the master changelog (a `sqlFile` pointing at a new file in `database/migrations/` works well). Never edit a changeset that has already been applied; Liquibase stores a checksum of each one and will refuse to continue. Do not edit `schema/001_create_shop_tables.sql`: it is the frozen baseline, and changing it would apply a change twice on a new database (once in the baseline, once in the changeset that adds it). Keep `pokemart.dbml` equal to the end result instead.

The numbered files `migrations/001`-`006` are history. They are already part of the baseline, so a volume created with the current flow never needs them. A volume created before the user-identity rename, the `idempotency_keys` removal, user foreign keys, or the item/KYC/payment tables should be recreated with `make db-reset` rather than patched by hand; the notes below describe what each of those files did.

Existing volumes created before the user-identity rename needed `database/migrations/001_rename_player_identity.sql` applied once.

Existing volumes that contain the retired `idempotency_keys` table needed `database/migrations/002_drop_idempotency_keys.sql` once. New volumes do not create that table.

Existing volumes needed `database/migrations/003_add_users_and_foreign_keys.sql` once. It creates user profiles for existing wallet, inventory, and purchase IDs, then adds the user foreign keys. Existing IDs receive placeholder `.invalid` email addresses except for the lab demo user; password hashes remain NULL until credentials are provisioned.

Existing volumes created before item catalog, KYC, or payment support needed `database/migrations/005_add_catalog_items_payment_and_kyc.sql`, and `database/migrations/006_add_item_purchases.sql` for item checkout. The baseline schema already contains all of these tables.

`database/migrations/007_create_item_shipments_table.sql` adds `item_shipments` (item orders are shipped like Pokémon orders) and creates a shipment for every existing item purchase. Unlike 001-006 it is **not** in the baseline file: Liquibase applies it as changeset `003-shipments-listings-checkouts`, so `make db-migrate` brings an existing volume up to date and a fresh volume gets it automatically.

`database/migrations/008_unify_orders_shipments_inventory.sql` (schema audit, Liquibase changeset `003-shipments-listings-checkouts`) folds `item_purchases` into `purchases`, `item_shipments` into `shipments` and `user_item_inventory` into `user_inventory`, then drops the three twin tables (13 tables → 10). Existing rows are copied over. A purchase ID is now unique across both kinds. DDL commits implicitly in MySQL, so the file is not atomic: a failure part-way leaves a half-migrated database. Back up first and restore if it fails:

```
# before: make db-migrate
docker compose exec -T mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' > backup-before-008.sql
# on failure: restore, fix the cause, then run make db-migrate again
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < backup-before-008.sql
```

The migration also stops (and the backup is the way back) if a purchase ID exists in both `purchases` and `item_purchases`, because the merged table's primary key rejects the duplicate. After a successful run, `make up` recreates `pokemart-api`, `shipping-worker` and `bff` so they run code that matches the new schema.

`database/migrations/009_merge_listings.sql` (Liquibase changeset `003-shipments-listings-checkouts`) folds `shop_listing` and `item_listing` into `listings` the same way, then drops them (10 → 9 tables). Column names are unchanged, so queries only change the table name. The checked-in catalog seeds (`012`, `013`) still insert into the old table names on purpose: Liquibase runs them before the merge changesets, and editing an applied changeset would break its checksum. Use the same backup steps as for 008.

`database/migrations/010_purchase_history_index.sql` (Liquibase changeset `003-shipments-listings-checkouts`) adds `idx_purchase_user_created (user_id, created_at DESC, id DESC)` back: purchase history is now one list across Pokémon and items (`GET /purchases`, optional `kind` filter), and the per-kind index from 008 only serves the filtered query.

`make db-reset` deletes the local Compose volume, then re-applies every Liquibase changeset, and is destructive. It must never be used for shared or production data.

`database/migrations/011_create_checkouts.sql` (Liquibase changeset `003-shipments-listings-checkouts`) adds `checkouts` and `purchases.checkout_id` for the atomic bag checkout (`POST /checkouts`). A checkout row is written inside the checkout transaction, so a rejected checkout leaves no row and its id can be used again. Run `make db-migrate` on an existing volume; DDL commits implicitly, so back up first as for migration 008.

`database/migrations/012_create_notifications.sql` (Liquibase changeset `004-notifications-payments-auth`) adds the notification lab tables: `outbox_events` (written in the same transaction as the business change), `processed_events` (consumer dedupe), `notifications` (the in-app inbox) and `notification_attempts` (one row per provider attempt or decision). See [`specs/13-notifications.md`](../specs/13-notifications.md), section 10 and section 16 for the deliberate differences from the proposal. Run `make db-migrate` on an existing volume.

`database/migrations/013_notification_groups.sql` (Liquibase changeset `004-notifications-payments-auth`) adds `notifications.group_key` and an index on `(user_id, type, group_key)`. Shipment events of one checkout share a key, so the inbox shows them as one entry.

`database/migrations/014_payment_methods.sql` (Liquibase changeset `004-notifications-payments-auth`) adds `payment_methods` (saved cards: provider id, brand, last4, expiry; never the full number) and `top_ups.payment_method_id`.
