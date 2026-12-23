# Database

Liquibase applies the schema and seed data (see [Schema migrations](#schema-migrations-liquibase) below); MySQL itself no longer runs the SQL files. The deterministic baseline contains 1,025 main National Pokédex Pokémon and 2,222 canonical PokeAPI item names. The checked-in SQL seed is the runtime source of truth; normal startup and tests do not require an `api-data` checkout or call PokéAPI. A duplicate Roseli Berry resource in the source is intentionally canonicalized to its lowest source ID.

## Schema and relationships

![PokéMart MySQL entity relationship diagram](schema/erd.svg)

The current schema is the frozen baseline [`schema/001_create_shop_tables.sql`](schema/001_create_shop_tables.sql) through migration 024 plus subsequent changesets. [`schema/pokemart.dbml`](schema/pokemart.dbml) describes all 36 application tables and is the source for the diagram below; `erd.svg` is exported from it by hand and can lag behind (regenerate it from the DBML in dbdiagram.io after a schema change). `pokemon_reference` is the shared catalog; a listing may be present for each catalog Pokémon, while inventory and purchase rows refer back to that Pokémon. The arrows label cardinality from `pokemon_reference` to the related table.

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

Authentication uses 15-minute HS256 access tokens with rotating refresh tokens ([specs/14](../specs/14-auth-sessions.md)). The API checks the JWT signature, issuer, audience, expiry, and active user record on protected wallet, inventory, and purchase operations. Catalog reads stay public. Configure `AUTH_JWT_SECRET` with at least 32 random bytes outside the local lab; the default Compose secret and seeded credentials are development-only. Use HTTPS, rate limiting, and secret management before production use. Logout revokes the session, so its access and refresh tokens stop working.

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

### Baseline v2

The schema changeset creates 36 application tables. The seed changeset loads reference data, listings, accounts and opening ledger balances. Use both contexts for the lab or schema alone for an empty database.

- New volumes apply the two baseline changesets.
- Volumes through `008-card-fingerprint` retain their rows and history. Liquibase marks the corresponding baseline changesets as run.
- For older v1 volumes, first run the original changelog through 008. Use Git revision `531b44c` in a separate worktree with the same Compose project and database settings. Verify the target and back it up before running `docker compose run --rm --no-deps liquibase update` there. Then run the same command from this revision.
- Do not use db-adopt to skip outstanding changes. MySQL DDL commits implicitly. Restore the backup on partial failure. db-reset deletes data.

See [the migration template](migrations/README.md) for the one-file-per-changeset rule.
Generate reference data in a separate worktree and submit differences as new seed files.
