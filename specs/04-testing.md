# 04 — Testing

## 8. Automation framework requirements

- Tests express the scenario and expected result clearly.
- Use OOP when it improves encapsulation or reuse; do not make every helper a class.
- Keep important assertions visible in the test body.
- Avoid hidden cross-test dependencies.
- Tests must be independently runnable and safe to repeat. Before a real-system project, setup restores the configured test user's wallet and selected Pokémon listing to the configured baseline, then clears that user's inventory row for that Pokémon. It does not reset purchase history or the database volume.
- Keep URLs and credentials out of test cases.
- Align fixtures, naming, folder structure, and conventions with the team's Playwright project once supplied.

Potential reusable components, subject to team conventions: API clients, Playwright fixtures, payload factories, domain assertions, WireMock helpers, UUID purchase-ID generators, and cleanup utilities. Use Playwright's `APIRequestContext` and fixtures where appropriate. Prefer uniquely identifiable test data and explicit cleanup over shared mutable data.

Coverage categories: happy paths, required-field and type validation, boundaries, pagination, not-found and conflict behavior, purchase-ID retries and duplicate detection, response schema and status, database persistence, transaction atomicity, dependency failures, WireMock request verification, and concurrency.

## 8.1 Functional test strategy: E2E flows and API validation

The switch suite (`tests/testCases/switch/`) is one spec file that runs against both WireMock and the real BFF. All other functional suites run against the real system only. `TEST_ENV` selects the environment configuration (`test` by default, or `sit`) while Playwright projects select which test suite to run.

Test files are organized by purpose:

- `tests/testCases/switch/`: purchase cases `SWITCH-001`–`004`, shared by the `switch-mock` and `switch-real` projects.
- `tests/testCases/pokemon/` and `tests/testCases/purchases/validation.spec.ts`: real BFF API validation.
- `tests/testCases/purchases/retry.spec.ts` and `tests/testCases/e2e/`: real-system purchase and E2E flows.
- `tests/testCases/PokeAPI/<endpoint>/`: internal PokéMart API contract tests, organized by endpoint and run directly against `POKEMART_API_BASE_URL`.

`tests/configs/.env.test` and `.env.sit` hold environment-specific URLs and test data. The fixture supplies target-specific user, Pokémon, page size, purchase ID, and mock scenario headers without sharing test files.

### A. API and business scenarios

The same switch cases must pass on both targets. A pass on the mock shows the test is ready; only a pass on the real system shows the feature works.

Initial flows:

1. Browse the catalog with pagination, select a Pokémon, purchase it, then verify wallet balance, inventory, and purchase history.
2. Attempt a purchase with insufficient funds; verify the expected error and confirm wallet, stock, inventory, and purchase history are unchanged.
3. Attempt to purchase more than available stock; verify the expected error and no partial database changes.
4. Retrieve a purchase by ID after a successful purchase and compare it with the creation response and persisted state.
5. Retry a failed, uncommitted purchase with the same `purchaseId`; verify the retry can succeed. Retry after success and verify `409 PURCHASE_DUPLICATE` with no second state change.
6. Buy a bag of several lines with one `checkoutId`; verify all lines commit together, or that nothing changes when any line fails. Resend the same `checkoutId` and bag and verify the stored `201` is replayed (`Idempotent-Replayed: true`) with no second charge; resend it with a different bag and verify `409 CHECKOUT_ID_CONFLICT`.

Scenario principles:
- Keep target-specific test files in their respective folders.
- Use environment configuration for URLs and test data rather than hard-coding environment-specific values in cases.
- Keep each test independent; real purchase tests clean up records and restore their dedicated baseline data.

### B. API specification and validation tests

Endpoint-level tests validate each contract directly and systematically, derived from `specs/openapi.yaml`.

Coverage includes:
- Required and optional fields, data types, formats, and unknown fields according to the documented policy.
- HTTP method and path behavior, content type, status code, response schema, and error schema.
- Query and path parameter validation, including `limit`/`offset` boundaries and stable pagination.
- Equivalence partitions and boundary values for purchase quantities, IDs, and other constrained fields.
- Not-found and conflict behavior.
- Purchase-ID retry and duplicate behavior (see group C below).
- Side effects where the endpoint changes state; failed operations must not leave unintended changes.
- Switch cases must not send mock-only headers or assert fixed balances. Read the value before the action and compare the change.

Tags distinguish `e2e` and `purchase-flow`; Playwright projects distinguish `switch-mock`, `switch-real`, `api`, `pokeapi`, and `e2e`. Run the direct internal-service suite with `npm run test:pokeapi` or `make test-pokeapi`.
The `e2e` project explicitly excludes `PokeAPI` paths so endpoint-specific internal cases cannot be selected by the broader real-purchase filename patterns.

### D. Internal PokéMart API suite

The `pokeapi` project checks `specs/pokemart-openapi.yaml` directly, without going through the BFF. Endpoint test files live in `tests/testCases/PokeAPI/<endpoint>/`:

- `catalog/list` and `catalog/detail`: internal catalog DTO, pagination, malformed IDs, unknown query parameters, missing identity, and not-found behavior.
- `auth`: valid login/token/profile and rejected credentials/tokens. `wallet/get` and `inventory/get`: authenticated user identity, wallet-not-found, empty inventory, and internal response shapes.
- `purchases/create`, `list`, and `detail`: request validation, content type, business errors, purchase history, tenant-scoped reads, and internal DTOs.
- `purchases/retry` and `purchases/concurrency`: retry after rollback, same-ID concurrent duplicate, and two distinct IDs competing for the last stock unit.
- `health/get` and `ready/get`: process liveness and readiness with initialized MySQL.

State-changing tests use unique purchase UUIDs, snapshot/restore wallet, stock, and inventory, and delete test purchases in cleanup. Only a dedicated test database may be used. Database-failure and unexpected-service-error responses require isolated fault injection and are not claimed as covered.
The shared setup project runs before `api`, `e2e`, and `pokeapi` projects, including when a single real project is selected. It also runs before `switch-real`. It does not run for `switch-mock`. Configure `REAL_WALLET_BALANCE`, `REAL_POKEMON_PRICE`, and `REAL_POKEMON_STOCK` as the desired baseline, and point real tests at an isolated test database and user.

### C. Purchase-ID retry test group

Minimum set for the behavior in `03-api-contract.md` 7.4:

- A failed attempt that created no purchase row, retried with the same ID after correcting the request → succeeds.
- Same committed ID sent again → `409 PURCHASE_DUPLICATE`; wallet, stock, inventory, and purchase history remain unchanged by the duplicate attempt.
- A duplicate ID with a changed request body still returns `409 PURCHASE_DUPLICATE`.
- Missing or malformed `purchaseId` → `400 VALIDATION_ERROR`.
- Concurrent requests with the same ID → at most one committed purchase; a repeated request receives a duplicate error. Verify the database afterwards.
- A timeout or dependency failure where no purchase committed → retry with the same ID may succeed. If the commit outcome is uncertain, look up the purchase ID before retrying.

For `POST /api/checkouts` (`03-api-contract.md` 7.4.1; cases `INT-CHECKOUT-001`–`013`, `BFF-CHECKOUT-001`–`006`, `UI-BAG-001`–`002` and `RACE-006a`–`e` in `08-test-design.md`): same `checkoutId` and bag → replay; same id and different bag → `409 CHECKOUT_ID_CONFLICT`; identical concurrent requests → one commit and one replay; a rejected id stays reusable; a failing line leaves no `checkouts` or `purchases` row; check order is phase by phase over the whole bag.

## 8.2 Test-data strategy and repeatability

Use separate categories of data:

1. **Reference data:** versioned Pokémon data from a pinned `PokeAPI/api-data` snapshot. Read-only during tests.
2. **Baseline business data:** deterministic catalog prices and stock, and a known development user and wallet, inserted by SQL seed scripts. Ordinary tests must not mutate these rows.
3. **Test-owned data:** real-target records use unique purchase UUIDs and are cleaned up. The mock echoes the purchase ID that the test sends.
4. **Performance dataset:** a larger, deliberately prepared dataset created by a separate setup command. Do not use ad hoc data generated during the measured load interval.

Requirements:
- Schema creation and baseline seed are version-controlled and repeatable on a fresh database volume.
- A documented reset or reseed operation exists and clearly warns that local data will be destroyed.
- Functional tests must not depend on run order or on another test having created data.
- Use a separate database or explicitly isolated environment for performance runs where practical. Do not run destructive resets during an active test.
- Record the dataset version, size, and seed procedure for every performance run.

## 9. WireMock strategy

### Write first against the mock, then switch to the real system

1. Agree the API contract (`openapi.yaml`) first.
2. Write mappings in `wiremock/mappings/` that follow the contract.
3. Write one spec file and run it with `npm run test:switch:mock` while the backend is not ready.
4. When the backend is ready, run the same file with `npm run test:switch:real`. Do not edit the test.

What may differ per target lives in the fixtures and the project `baseURL` only: the mock uses a fake token and resets the WireMock scenario state; the real target logs in and resets the database baseline.

| Case | Checks |
|---|---|
| `SWITCH-001` | Catalog detail has the Pokémon, price, and stock |
| `SWITCH-002` | A purchase lowers the wallet by the total price and adds one to the inventory |
| `SWITCH-003` | A committed purchase ID sent again returns `409 PURCHASE_DUPLICATE` and charges nothing |
| `SWITCH-004` | A missing Pokémon returns `404 POKEMON_NOT_FOUND` and charges nothing |

Limits of the mock: it keeps one `purchase` state (before and after the first purchase), so it treats any second purchase as a duplicate and always answers for Pokémon 1 at price 300. Extend the mappings when a new case needs more.

### External dependencies

The initial application must not depend on live PokéAPI calls during each request or test. If a later exercise introduces a remote dependency, use WireMock to simulate its success, error, timeout, and malformed-response behavior. Do not mock the real PokéMart API in the real integration path.

## 8.3 Reporting rule

Mock, public BFF, direct internal PokéMart API, and end-to-end results are reported separately. A passing `switch-mock` run does not prove that the real BFF, internal service, database, or persistence effects behave the same way. A direct internal API pass does not prove the BFF's upstream error mapping.


## 9. Shipping integration and resilience suite

Shipping scenarios run against the real BFF and PokéMart API with the Express Shipping Mock as the external provider. They do not use WireMock. Assert public API behavior, MySQL shipment state, and provider request journal where appropriate. The required cases, including HTTP 500, 429, timeout, ambiguous timeout/idempotency, batch processing, max attempts, automatic recovery of `FAILED` shipments after an outage (single probe while the provider is down, permanent 4xx not revived), fair delivery-status reconciliation, worker restart, lease recovery, owner scoping, simulated delivery-status transitions, and order-history/detail UI status, are listed in [`10-shipping-integration.md`](10-shipping-integration.md) and [`09-frontend.md`](09-frontend.md).

Do not assert that purchase creation fails when Shipping is unavailable: in the asynchronous design, the purchase should commit and shipment work should remain durable. Poll shipment status with a bounded timeout instead of fixed sleeps. Use a dedicated test database and reset mock state between tests.

## 10. Notification lab suite

Scenarios NOI-001 to NOI-012 live in `tests/testCases/notifications/` (`api.spec.ts` for the outbox, broker, inbox and provider; `ui.spec.ts` for the bell on the web app). They run against the real stack: MySQL outbox, RabbitMQ, the notification service and the provider mock. The provider mock is the only source of "how many times was it really sent". A test never counts sends from an API response.

Each scenario must pass in `hardened` and must behave as listed in [`13-notifications.md`](13-notifications.md) section 14 in `naive`. Run them with `make test-notifications` (hardened) and `make test-notifications-naive` (naive, restored to hardened afterwards). Some scenarios stop and start containers through the container engine (`CONTAINER_ENGINE`, default `docker`). Those scenarios never touch containers they do not name.

Shared-state rules for this suite:

- every test resets the provider and waits until the outbox and the earlier events have been handled before it starts counting (`waitUntilQuiet`: outbox empty, then a sentinel event handled end to end);
- the consumer is serial, so a sentinel that has been handled means every earlier message has been handled;
- scenarios that wait for the TTL (10 s in the lab) measure it from the event's `occurredAt`, not from the time the event was queued.

