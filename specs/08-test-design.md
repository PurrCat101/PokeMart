# 08 — Public and Internal API Test Design

## 1. Scope and sources

This design covers the public BFF contract in [`openapi.yaml`](./openapi.yaml) and the internal service contract in [`pokemart-openapi.yaml`](./pokemart-openapi.yaml), with business rules from [`03-api-contract.md`](./03-api-contract.md) and service-specific rules from [`03c-pokemart-api.md`](./03c-pokemart-api.md). The `api` project targets the BFF; the `pokeapi` project targets the internal service directly. They are reported separately.

The WireMock project replaces the BFF and checks configured public response fixtures. It does not execute BFF validation, upstream error mapping, or PokéMart API business logic. The `X-WireMock-Scenario` header selects a fixture; it is test control, not a public API input.

Test configuration comes from `TEST_ENV` and `tests/configs/.env.<environment>`. Before any real-system project starts, a shared setup project resets only the configured test user's wallet and selected Pokémon listing (price, stock, active) to configured baseline values and deletes that user's inventory row for that Pokémon. State-mutating cases require an isolated test database and run with one worker. Tests snapshot and restore wallet, stock, and inventory, and delete purchases they create. Purchase history and the Docker volume are not reset.

Case IDs in this document provide stable traceability; existing automation titles keep their current IDs and are linked in the automation-reference column.

## 2. Endpoint inventory

| ID | Method and path | Purpose / inputs | Success response | Documented error responses | State / dependencies |
|---|---|---|---|---|---|
| CAT-01 | `GET /api/pokemon` | List active listings; optional `limit` (1–100, default 20), `offset` (>=0, default 0) | 200 `PokemonPage` (`totalCount`, `page`, `items`) | 400 validation or unknown query; 503 dependency | Catalog read |
| CAT-02 | `GET /api/pokemon/{id}` | Read a listed Pokémon; positive integer path ID | 200 `Pokemon` (`pokemon`, `listing`) | 400 invalid ID; 404 `POKEMON_NOT_FOUND`; 503 dependency | Catalog read |
| AUTH-01 | `POST /api/auth/login` | JSON email/password | 200 access token and user profile | 400 validation; 401 `INVALID_CREDENTIALS` | Password hash verification |
| AUTH-02 | `GET /api/auth/me` | Bearer access token | 200 user profile | 401 `UNAUTHORIZED` | JWT validation and active user check |
| WAL-01 | `GET /api/wallet` | Read authenticated user's wallet | 200 `Wallet` | 401 `UNAUTHORIZED`; 404 `USER_NOT_FOUND`; 503 dependency | Wallet read; JWT identity |
| INV-01 | `GET /api/inventory` | Read authenticated user's Pokémon | 200 `Inventory` (`items`) | 401 `UNAUTHORIZED`; 503 dependency | Inventory read |
| PUR-01 | `GET /api/purchases` | Authenticated purchase history; same paging rules as catalog | 200 `PurchasePage` | 400 validation or unknown query; 401 `UNAUTHORIZED`; 503 dependency | Purchase history read |
| PUR-02 | `POST /api/purchases` | Bearer token and JSON `{ purchaseId, pokemonId, quantity }`; UUID, positive integer, quantity 1–99 | 201 `Purchase`; `Location` identifies created resource | 400 validation/invalid JSON; 401 `UNAUTHORIZED`; 404 `POKEMON_NOT_FOUND`; 409 duplicate/not-for-sale/stock; 415 unsupported media; 422 insufficient funds; 503 dependency | Atomic purchase, wallet, stock, inventory, history |
| PUR-03 | `GET /api/purchases/{id}` | Read purchase by UUID with bearer token | 200 `Purchase` | 400 invalid UUID; 401 `UNAUTHORIZED`; 404 `PURCHASE_NOT_FOUND`; 503 dependency | Purchase history read |
| SYS-01 | `GET /health` | Liveness; no parameters | 200 `{ status: "ok" }` | None documented | No dependency |
| SYS-02 | `GET /ready` | Readiness check | 200 when upstream is ready | 503 when upstream is unavailable | Calls PokéMart API `/ready` |

The public BFF maps internal response DTOs: catalog pages use `totalCount/page/items`, inventory items nest `pokemon`, and purchase responses expose `purchaseId` and grouped `pricing`. Tests assert these public shapes rather than internal DTO names.

## 3. Business E2E flows

| Case ID | Preconditions and ordered API calls | Final assertions / cleanup | Automation reference |
|---|---|---|---|
| E2E-BRW-001 | Read `GET /api/pokemon`, then `GET /api/wallet` as configured user | Catalog is non-empty and paginated; wallet is the configured user; public DTO does not expose internal `results` shape | `tests/testCases/e2e/browse-wallet.spec.ts` |
| E2E-PUR-001 | Snapshot DB; read catalog detail, wallet, inventory; `POST /api/purchases` for quantity 1; read purchase detail, history, wallet, inventory, and catalog again | 201 plus `Location`; exact public purchase DTO; wallet decreases by price, stock decreases by one, inventory increases by one, history/detail agree; restore state and delete purchase | `tests/testCases/purchases/lifecycle.spec.ts` |
| E2E-PUR-002 | Snapshot DB; submit an invalid Pokémon using a fresh `purchaseId`; retry that same ID with a valid Pokémon; submit again after commit; read detail | First attempt does not reserve ID; retry succeeds; committed duplicate returns 409; persisted purchase and one-time side effects verified; restore and delete | `tests/testCases/purchases/retry.spec.ts` |
| E2E-PUR-003 | Snapshot DB; concurrently submit the same valid purchase ID twice | Exactly one 201 and one 409 `PURCHASE_DUPLICATE`; only one purchase and one set of side effects; restore and delete | `tests/testCases/purchases/concurrency.spec.ts` |
| INT-CHECKOUT-001–013 | `POST /pokemart/v1/checkouts` against the real service and MySQL: a two-line bag commits together under one `checkoutId`; stock, funds-against-total and KYC failures roll the whole bag back and leave no `checkouts` row; same `checkoutId` and bag (any line order) replays the stored 201 with `Idempotent-Replayed: true`; same id with another bag is 409 `CHECKOUT_ID_CONFLICT`; invalid bags are 400 with `lines[i]` fields; two bags in opposite order both commit; two identical requests at once commit once and replay; a rejected id is reusable; a KYC failure on line 2 beats a stock failure on line 1 (phase order); a Pokémon plus an item commit together; 21 lines are 400 and exactly 20 lines commit | Nothing is written on any rejection; replays never charge twice; state restored by `checkout_id` | `tests/testCases/PokeAPI/checkouts/create.spec.ts` (needs MySQL and the KYC service) |
| BFF-CHECKOUT-001–006 | `POST /api/checkouts` through the public BFF against the real service and MySQL: a two-line bag returns the public DTO (`checkoutId`, `purchases[]` with `purchaseId`/`pokemon`/`pricing`, no internal field names) and each line reads back with its `checkoutId`; a retry keeps the `Idempotent-Replayed: true` header; same id with another bag is a public 409 `CHECKOUT_ID_CONFLICT` with `retryable: false`; a failing second line rolls the bag back; no or forged token is 401 before the service is called; bad `checkoutId`, empty or 21 lines, unknown field, non-JSON (415) and broken JSON (400 `INVALID_JSON`) are rejected at the BFF | Public error envelope and request id on every rejection; nothing is written on any rejection; state restored by `checkout_id` | `tests/testCases/e2e/checkout.spec.ts` |
| MOCK-END-005 | `POST /api/checkouts` in WireMock: a committed two-line bag (Pokémon and item) returns the exact public body, and scenario `checkout-replayed` adds `Idempotent-Replayed: true`; the dependency-outage sweep (`MOCK-END-004`) includes this route | Exact 201 bodies; replay header present only on the replay scenario; 503 envelope on outage | `tests/testCases/mocked-bff/endpoints.spec.ts`; mappings `wiremock/mappings/checkout-success.json`, `checkout-replayed.json` |
| UI-BAG-001–002 | Real browser, BFF, service and MySQL, nothing stubbed: two Pokémon in the bag are bought together (two receipts under one `checkoutId`, one charge for the bag total, both lines in the orders list); when the second line sells out before the shopper pays, the order is not placed, nothing is charged, the affordable first line is not bought either, the `checkoutId` stays free and both lines stay in the bag | Wallet and stock equal the database truth after each case; state restored by `checkout_id` | `tests/testCases/ui/checkout-bag.spec.ts` |
| RACE-006a–e | Concurrent checkouts as `RACE-001`–`004` are for purchases: level-0 checkouts are all 403 and change nothing; two bags that one balance can cover once give one 201 and one 422 `INSUFFICIENT_FUNDS`; checkouts beyond the stock sell exactly the stock and refuse the rest with 409; the same `checkoutId` sent three times commits once and replays twice; a checkout racing single purchases for one wallet never overdraws it | Wallet, stock and inventory agree with the number of successes | `tests/testCases/kyc/concurrency-safety.spec.ts` |
| SHIP-018–019 | A two-line checkout creates one shipment per line, each `PENDING` then `LABEL_CREATED` with its own tracking number; with the provider down the order still commits, both lines go to `RETRY_WAIT`, and both recover without a new checkout | One shipment row and one provider shipment per purchase line | `tests/testCases/shipping/shipping.spec.ts` (scenarios 18 and 19; stop the `shipping-worker` container while running this project, because it sweeps the same table as the test's own worker) |
| PUR-BIZ-001 | Submit purchase for a nonexistent Pokémon | 404 `POKEMON_NOT_FOUND`; no purchase or unintended mutation | `tests/testCases/purchases/business-errors.spec.ts` |
| PUR-BIZ-002 | Set listing inactive, submit purchase | 409 `POKEMON_NOT_FOR_SALE`; no purchase or wallet/stock/inventory mutation; restore listing and state | Same |
| PUR-BIZ-003 | Set stock to zero, submit purchase | 409 `INSUFFICIENT_STOCK`; no purchase or unintended mutation; restore state | Same |
| PUR-BIZ-004 | Set wallet balance to zero, submit purchase | 422 `INSUFFICIENT_FUNDS`; no purchase or unintended mutation; restore state | Same |

## 4. Validation matrix

| Input / behavior | Partitions and representative cases | Test references |
|---|---|---|
| Pokémon path ID | Existing positive integer; malformed string, zero, negative, decimal; valid but nonexistent ID | `CAT-API-004`, `CAT-VAL-PATH`, `CAT-ERR-404` |
| Purchase path ID | Valid UUID (including supported UUID versions); malformed UUID; valid, nonexistent UUID | `PUR-API-READ-003`, `PUR-API-PATH` |
| Pagination | Omitted defaults; minimum and maximum limit; interior value; below/above range; negative, decimal, alphabetic, empty, whitespace, duplicate; offset zero and beyond available results; unknown parameter | `CAT-API-001`–`003`, `CAT-API-002`, `CAT-VAL-001`–`012`, `PUR-API-READ-003`–`006`, `PUR-VAL-PAGE-001` |
| Request ID | Valid ID echoed; absent or malformed ID replaced with generated valid ID; echoed on success and exact error responses | `SYS-API-001`–`002`, exact error helper used by API tests |
| Authentication | Valid login/token/profile; invalid password; missing, malformed, or invalid token; client `X-User-Id` cannot override token subject | `AUTH-001`–`002`, `SYS-API-003` |
| Purchase body properties | Missing, null, malformed UUID; missing/null/string/non-positive/decimal Pokémon ID; missing/null/string/zero/negative/decimal/too-large quantity; unknown field; non-object JSON | `PUR-VAL-001`–`017` |
| Purchase body syntax/media | Malformed JSON versus syntactically valid non-object JSON; unsupported content type | `PUR-VAL-017`–`019` |
| Resource/state | Pokémon missing, listing inactive, stock insufficient, wallet insufficient, committed duplicate, retry after failed transaction, concurrent duplicate | `PUR-API-PATH`, `PUR-BIZ-001`–`004`, `E2E-PUR-002`–`003` |
| Responses and side effects | Exact error envelope (status, content type, request ID, code, message, details); closed public DTOs; success headers; no state mutation on rejected purchases; subsequent reads reflect committed state | `expectPublicError`, catalog/read/validation suites, `E2E-PUR-001`–`003` |

`X-Request-Id` is a correlation header, not an idempotency key. A purchase retry reuses the body `purchaseId`; no `Idempotency-Key` header is used. Real-system tests log in with the seeded local demo account and attach the resulting bearer token.

## 5. Equivalence partitions and boundaries

| Field | Valid partition / boundaries | Invalid partitions | Evidence |
|---|---|---|---|
| Catalog/history `limit` | Default 20; min 1; max 100; representative interior 2 and 99 | 0, 101, negative, decimal, nonnumeric, empty, whitespace, repeated | Catalog `CAT-API-001`–`002`, `CAT-VAL-001`–`008`; history `PUR-API-READ-003`–`006`, `PUR-VAL-PAGE-001` |
| Catalog/history `offset` | Default 0; min 0; beyond last result returns an empty page | Negative, decimal, empty, repeated | `CAT-API-001`, `CAT-API-003`, `CAT-VAL-009`–`011`; `PUR-API-READ-004`, `PUR-VAL-PAGE-001` |
| `pokemonId` body | Positive integer; known ID is successful control | Missing, null, string, zero, decimal; well-formed nonexistent value | `PUR-VAL-004`–`008`, `PUR-BIZ-001` |
| `quantity` | Integer 1 (successful purchase control) through maximum 99 | Missing, null, string, zero, negative, decimal, 100 | `PUR-VAL-009`–`015`, `PUR-API-001`, `E2E-PUR-001` |
| `purchaseId` body/path | UUID accepted; committed ID is duplicate; failed ID is reusable | Missing, null, malformed UUID; valid but nonexistent path UUID | `PUR-VAL-001`–`003`, `PUR-API-PATH`, `E2E-PUR-002` |
| Pokémon path `id` | Existing positive integer | Alphabetic, zero, negative, decimal; positive nonexistent integer | `CAT-VAL-PATH`, `CAT-ERR-404` |

There is no documented maximum for Pokémon IDs, so no artificial upper-bound test is asserted. A non-existent positive integer tests resource existence separately from format validation.

## 6. Error-code coverage matrix

“Real API” means the test calls the real BFF and PokéMart API. “WireMock fixture” means the configured public response was selected with `X-WireMock-Scenario`; it does not prove that real BFF logic maps that failure correctly.

| Endpoint | Trigger | HTTP / code | Case reference | Status |
|---|---|---|---|---|
| `GET /api/pokemon` | Invalid pagination | 400 `VALIDATION_ERROR` | `CAT-VAL-001`–`011` | Covered — real API |
| `GET /api/pokemon` | Unknown query | 400 `UNKNOWN_QUERY_PARAMETER` | `CAT-VAL-012`, `MOCK-ERR-002` | Covered — real API and fixture |
| `GET /api/pokemon` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |
| `GET /api/pokemon/{id}` | Malformed ID | 400 `VALIDATION_ERROR` | `CAT-VAL-PATH` | Covered — real API |
| `GET /api/pokemon/{id}` | Valid nonexistent ID | 404 `POKEMON_NOT_FOUND` | `CAT-ERR-404`, `MOCK-ERR-006` | Covered — real API and fixture |
| `GET /api/pokemon/{id}` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |
| `GET /api/wallet` | Configured user missing | 404 `USER_NOT_FOUND` | `MOCK-ERR-007` | Fixture only; real missing-user case not run |
| `GET /api/wallet` | Upstream unavailable / unexpected BFF failure | 503 `DEPENDENCY_UNAVAILABLE` / 500 `INTERNAL_ERROR` | `MOCK-END-004`, `MOCK-ERR-015` | Fixtures only; real failure mapping not run |
| `GET /api/inventory` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |
| `GET /api/purchases` | Invalid pagination | 400 `VALIDATION_ERROR` | `PUR-VAL-PAGE-001` | Covered — real API |
| `GET /api/purchases` | Unknown query | 400 `UNKNOWN_QUERY_PARAMETER` | `PUR-API-READ-005`, `MOCK-ERR-002` | Covered — real API and fixture |
| `GET /api/purchases` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |
| `POST /api/purchases` | Invalid properties or non-object JSON | 400 `VALIDATION_ERROR` | `PUR-VAL-001`–`017`, `MOCK-ERR-001`, `MOCK-ERR-005` | Covered — real API and fixture |
| `POST /api/purchases` | Malformed JSON | 400 `INVALID_JSON` | `PUR-VAL-018`, `MOCK-ERR-003` | Covered — real API and fixture |
| `POST /api/purchases` | Pokémon missing | 404 `POKEMON_NOT_FOUND` | `PUR-BIZ-001`, `E2E-PUR-002`, `MOCK-ERR-009` | Covered — real API and fixture |
| `POST /api/purchases` | Already committed purchase ID | 409 `PURCHASE_DUPLICATE` | `E2E-PUR-002`–`003`, `MOCK-ERR-013` | Covered — real API and fixture |
| `POST /api/purchases` | Listing inactive | 409 `POKEMON_NOT_FOR_SALE` | `PUR-BIZ-002`, `MOCK-ERR-010` | Covered — real API and fixture |
| `POST /api/purchases` | Insufficient stock | 409 `INSUFFICIENT_STOCK` | `PUR-BIZ-003`, `PUR-API-001`, `MOCK-ERR-011` | Covered — real API and fixture |
| `POST /api/purchases` | Insufficient funds | 422 `INSUFFICIENT_FUNDS` | `PUR-BIZ-004`, `MOCK-ERR-012` | Covered — real API and fixture |
| `POST /api/purchases` | Unsupported content type | 415 `UNSUPPORTED_MEDIA_TYPE` | `PUR-VAL-019`, `MOCK-ERR-004` | Covered — real API and fixture |
| `POST /api/purchases` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |
| `GET /api/purchases/{id}` | Malformed UUID | 400 `VALIDATION_ERROR` | `PUR-API-PATH` | Covered — real API |
| `GET /api/purchases/{id}` | Valid but nonexistent UUID | 404 `PURCHASE_NOT_FOUND` | `PUR-API-PATH`, `MOCK-ERR-008` | Covered — real API and fixture |
| `GET /api/purchases/{id}` | Upstream unavailable | 503 `DEPENDENCY_UNAVAILABLE` | `MOCK-END-004` | Fixture covered; real failure mapping not run |

Additional BFF-generated codes are `DEPENDENCY_UNAVAILABLE` and `INTERNAL_ERROR`; their fixture responses are checked exactly. The readiness 503 is intentionally a health-check body (`status/checks`), not the public API error envelope.

### WireMock case identifiers

The aggregate tests in `tests/testCases/mocked-bff/contract.spec.ts` map scenario rows to `MOCK-ERR-001`–`015` in the matrix order below: catalog validation, unknown query, malformed JSON, unsupported media, non-object JSON, catalog Pokémon not found, user not found, purchase not found, Pokémon missing during purchase, not for sale, insufficient stock, insufficient funds, committed duplicate, dependency unavailable, internal error. The endpoint fixtures are checked by `tests/testCases/mocked-bff/endpoints.spec.ts`: `MOCK-END-001` success responses, `MOCK-END-002` empty responses, `MOCK-END-003` readiness failure, and `MOCK-END-004` dependency failure on every public business route, `MOCK-END-005` the checkout success and replay responses.

## 7. Detailed case expectations

| Case group | Preconditions / request | Expected response | Side effects / cleanup | Priority |
|---|---|---|---|---|
| Catalog success and pagination | Seed has 151 active Pokémon; request defaults, limits 1/2/99/100, and an offset beyond total | 200; exact public DTO structure; default page 20/0; stable ascending IDs; empty `items` beyond total | Read-only | P1 |
| Catalog invalid input | Vary only one pagination value or path ID per request; send request ID | Exact 400 or 404 envelope including `details` | No state changes; read-only | P1 |
| Purchase body validation | Snapshot wallet, stock, inventory, and chosen purchase ID; submit each single-invalid-field case | Exact 400 envelope and request ID | State snapshot unchanged; close DB connection | P1 |
| Purchase JSON/media validation | Snapshot state; send raw malformed JSON or non-JSON content type; separately send valid JSON primitive `null` | `INVALID_JSON`, `UNSUPPORTED_MEDIA_TYPE`, or `VALIDATION_ERROR` respectively | State snapshot unchanged; close DB connection | P1 |
| Purchase business rejection | Snapshot state and set only the target condition (missing Pokémon, inactive listing, zero stock, zero balance) | Exact status/code/message/details; no purchase committed | Restore state in `finally`; close DB connection | P1 |
| Purchase commit and duplicate | Snapshot initial state; POST valid body; inspect detail/history/wallet/inventory/catalog; POST committed ID again | 201 with `Location`; exact public DTO; one commit; duplicate 409 | Restore state and remove created purchase in `finally` | P1 |
| Concurrent duplicate | Same purchase ID and request sent concurrently | Exactly `[201, 409]`; duplicate error exact; one stored row and one set of changes | Restore state and remove created purchase in `finally` | P1 |
| Correlation / identity | Supply valid, missing, malformed request IDs and client `X-User-Id` alongside a bearer token | Echo or generate valid request ID; token subject determines identity regardless of `X-User-Id` | Read-only | P1 |
| Mocked contract response | Call route with scenario selector and representative request, including JSON/media cases | Exact fixture status, content type, request ID, full envelope/body | No real BFF or database involved | P2 |

## 8. Traceability, execution, and gaps

### Executed results

| Track | Executed command | Result |
|---|---|---|
| All Playwright projects | `npm test` | 94 passed: 13 WireMock, 52 BFF API, 8 E2E, and 21 direct internal API |
| Direct internal API | `npm run test:pokeapi` | 21 passed |
| TypeScript test type-check | `npx tsc -p tests/tsconfig.json --noEmit` | Passed |
| Application build | `npm run build` | Passed |

The full run confirms each project executes only its intended target. In particular, the `e2e` project excludes `PokeAPI` cases so broad purchase-file patterns cannot run direct internal tests against the BFF base URL.

### Open items and contract gaps

The OpenAPI documents now enumerate error codes by operation, require and define the error `details` field, and declare `X-Request-Id` on every response. These contract improvements do not close runtime coverage gaps:

1. **Real upstream-failure mapping is not executed.** WireMock fixtures prove only the fixtures' response bodies. No isolated fault-injection profile currently demonstrates connection refusal, timeout, upstream 5xx, malformed upstream payload, or the BFF's 500 behavior.
2. **Public BFF wallet `USER_NOT_FOUND` is fixture-only.** Internal API tests exercise this error with a non-existent user, but the configured public BFF identity has a wallet.
3. **Internal database fault modes remain untested.** MySQL outage, schema-uninitialized readiness (`/ready` 503), and unexpected service exception (`500 INTERNAL_ERROR`) require an isolated fault-injection profile.
4. **No shared-service shutdown is performed for fault tests.** Tests must not stop the API container when using a shared environment; add test-only fault injection or a dedicated isolated stack before claiming fault-path coverage.
5. **Authentication is lab-grade only.** JWTs protect user-owned endpoints, but production still needs secret management, TLS, and rate limiting. Refresh and revocation are covered by AUTH-RF tests (`14-auth-sessions.md`). Keep the internal API private.

### Coverage summary

The nine public BFF route/method combinations counted before the checkout endpoint, plus `POST /api/checkouts` (`MOCK-END-005`), have at least one exact success response assertion in the WireMock suite, and every one of the 14 public error codes used by the current BFF/service error contracts is represented by an exact fixture assertion (`CHECKOUT_ID_CONFLICT` is the 14th, added with the checkout endpoint; it is also covered against the real service by `INT-CHECKOUT-005`). The direct `pokeapi` project now covers the nine internal route/method combinations counted before the checkout endpoint, plus `POST /pokemart/v1/checkouts` (`INT-CHECKOUT-001`–`013`), business errors, transactional retries, and concurrency, but not database fault paths. The mock track's 503/500 results are fixture coverage only. Do not describe this as complete upstream fault-mapping or dependency-failure coverage until the open items below are resolved.

## 9. Internal PokéMart API direct coverage

The `pokeapi` Playwright project targets `POKEMART_API_BASE_URL` directly. Each endpoint lives in its own folder under `tests/testCases/PokeAPI/`.

| Method and path | Direct test coverage | Case files |
|---|---|---|
| `GET /health` | Exact 200 liveness payload; generated request ID; no business identity required | `health/get.spec.ts` |
| `GET /ready` | Exact 200 readiness payload when MySQL is initialized | `ready/get.spec.ts` |
| `GET /pokemart/v1/catalog/pokemon` | Public internal DTO, default and boundary pagination, empty page, invalid/unknown query, ignores `X-User-Id` | `catalog/list.spec.ts` |
| `GET /pokemart/v1/catalog/pokemon/{id}` | Exact internal Pokémon/listing shape; malformed and nonexistent IDs; missing identity | `catalog/detail.spec.ts` |
| `GET /pokemart/v1/wallet` | Exact wallet DTO; missing identity; `USER_NOT_FOUND` | `wallet/get.spec.ts` |
| `GET /pokemart/v1/inventory` | Internal item shape, empty inventory, missing identity | `inventory/get.spec.ts` |
| `POST /pokemart/v1/purchases` | Exact 201 DTO/Location; duplicate ID even with changed body; body/media validation; missing identity; missing Pokémon, inactive listing, stock, funds; state unchanged on failure | `purchases/create.spec.ts` |
| `POST /pokemart/v1/purchases` retry | Failed transaction does not reserve ID; same ID succeeds after state is corrected | `purchases/retry.spec.ts` |
| `POST /pokemart/v1/purchases` concurrency | Same ID commits once; distinct IDs competing for final stock allow one commit; verify DB state | `purchases/concurrency.spec.ts` |
| `GET /pokemart/v1/purchases` | Exact service page/item DTO, pagination validation, unknown query, missing identity | `purchases/list.spec.ts` |
| `GET /pokemart/v1/purchases/{id}` | Invalid UUID, nonexistent UUID, missing identity; successful ownership-scoped detail read is checked after create | `purchases/detail.spec.ts`, `purchases/create.spec.ts` |

Internal API error-code coverage (excluding fault-only codes):

| Code | Triggering condition | Direct case |
|---|---|---|
| `VALIDATION_ERROR` | Invalid pagination/path ID/body | Catalog, wallet, inventory, purchase create/list/detail specs |
| `UNKNOWN_QUERY_PARAMETER` | Unsupported catalog/history query | `catalog/list.spec.ts`, `purchases/list.spec.ts` |
| `INVALID_JSON` | Malformed JSON | `purchases/create.spec.ts` |
| `UNSUPPORTED_MEDIA_TYPE` | Purchase body sent as `text/plain` | `purchases/create.spec.ts` |
| `POKEMON_NOT_FOUND` | Missing catalog Pokémon during purchase | `purchases/create.spec.ts` |
| `USER_NOT_FOUND` | Wallet requested for unknown user | `wallet/get.spec.ts` |
| `PURCHASE_NOT_FOUND` | Unknown or another user's purchase ID | `purchases/detail.spec.ts`, `purchases/create.spec.ts` |
| `POKEMON_NOT_FOR_SALE` | Listing deactivated | `purchases/create.spec.ts` |
| `INSUFFICIENT_STOCK` | Quantity exceeds stock, including valid maximum quantity 99 | `purchases/create.spec.ts` |
| `INSUFFICIENT_FUNDS` | Wallet set to zero; same ID retried after restoration | `purchases/create.spec.ts`, `purchases/retry.spec.ts` |
| `PURCHASE_DUPLICATE` | Committed ID reused; concurrent same-ID submissions | `purchases/create.spec.ts`, `purchases/concurrency.spec.ts` |
| `CHECKOUT_ID_CONFLICT` | Committed `checkoutId` reused with a different bag | `PokeAPI/checkouts/create.spec.ts` (`INT-CHECKOUT-005`); `mocked-bff/contract.spec.ts` (`checkout-id-conflict`) |
| `DEPENDENCY_UNAVAILABLE` | MySQL request failure | Not run; requires isolated DB fault injection |
| `INTERNAL_ERROR` | Unexpected service exception | Not run; requires safe fault injection |

The project uses one worker. Mutating cases snapshot and restore wallet/stock/inventory and remove created purchase rows in `finally` cleanup. Never direct this project at production or an unapproved shared database.

### Remaining completion gaps

1. Add an isolated, test-only fault-injection mechanism for MySQL request outage, `/ready` unavailable/uninitialized responses, and unexpected internal exceptions; do not stop a shared API or database.
2. Exercise the BFF's real upstream mapping for connection refusal, timeout, upstream 5xx, and malformed upstream response separately from WireMock's configured fixtures.
3. Add a service-to-service identity and production-grade token lifecycle controls before exposing the internal API beyond its trusted Compose network.
4. Keep public BFF, internal API, and WireMock reports separate; passing one layer is not evidence for another layer's behavior.

## 10. KYC coverage

KYC rules (levels, review status, submission, outage) are covered by their own Playwright projects, `kyc` (API through the BFF) and `kyc-ui` (browser), run with `make test-kyc`. See [`12-kyc.md`](12-kyc.md) section 11 for the data model.

**Data isolation:** one test case owns one `lab-kyc-<scenario>` account (list in `tests/support/data/kycUsers.ts`, seeded by `database/seed/014_seed_kyc_test_users.sql`). Before each test the fixture sets that account's KYC record through the KYC service test route, resets its wallet and holdings, and resets the catalog rows it buys from. Cases never share an account.

| ID | Scenario (account) | Expected |
|---|---|---|
| KYC-BUY-001 / 002 | level 0 buys a Pokémon / an ordinary item | `403 KYC_LEVEL_REQUIRED`, `details` `{ required: 1, current: 0 }`, no state change |
| KYC-BUY-003 / 004 | level 1 buys a Pokémon / an ordinary item | `201`, wallet, stock and inventory updated |
| KYC-BUY-005 | level 1 buys a Master item | `403 KYC_LEVEL_REQUIRED`, `{ required: 2, current: 1 }` |
| KYC-BUY-006 | level 2 buys a Master item | `201` |
| KYC-BUY-007 / 008 | account under review buys a Pokémon / an item | `403 KYC_PENDING_REVIEW` |
| KYC-BUY-009 | level 1 account under review buys a Pokémon | `403 KYC_PENDING_REVIEW` (review beats level) |
| KYC-BUY-010 | rejected level 0 account buys a Pokémon | `403 KYC_LEVEL_REQUIRED` |
| KYC-STATUS-001..005 | `GET /api/kyc/status` and `/api/account-info` for level 0, 1, 2, pending, rejected | `200`, matching `level` and `status` |
| KYC-SUB-001 | valid submission | `202`, `PENDING_REVIEW`, then purchases blocked |
| KYC-SUB-002 / 008 | invalid fields / unknown fields or wrong types | `400 VALIDATION_ERROR` with per-field `details` |
| KYC-SUB-003 / 004 | submit while pending / when already verified | `409 KYC_ALREADY_PENDING` / `KYC_ALREADY_VERIFIED` |
| KYC-SUB-005 | rejected account submits again | `202`, back to `PENDING_REVIEW` |
| KYC-SUB-006 | reviewer approves a pending account | purchase succeeds at the new level |
| KYC-SUB-007 | submission without a token | `401 UNAUTHORIZED` |
| KYC-DOWN-001 | KYC outage during a purchase | `503 DEPENDENCY_UNAVAILABLE`, `retryable: true`, no state change |
| KYC-DOWN-002 | KYC outage on account info and status | `account-info` `200` with `kyc: null`; `kyc/status` `503` |
| KYC-UI-001..005 | popup and Maybe later, Verify now and submit, form validation, under-review banner and blocked checkout, rejected banner and Send again | per `09-frontend.md` |

Not yet covered: the KYC `timeout` fault (only `http_500` is exercised) and the existing Pokémon purchase suites were not re-run after the tier change.

## 10. Notification lab test design

| ID | Scenario | Hardened | Naive | Spec |
|---|---|---|---|---|
| NOI-001 | Checkout gives one inbox entry and one provider send | pass | pass | [`13`](13-notifications.md) §14 |
| NOI-002 | Ambiguous timeout does not produce a second send | pass | fail | FM-1 |
| NOI-003 | Same event published twice gives one inbox entry | pass | fail | FM-2 |
| NOI-004 | Consumer killed while sending loses nothing | pass | fail | FM-3 |
| NOI-005 | Backlog drains at 5/s (12 events, see §16 item 5) | pass | fail | FM-4 |
| NOI-006 | Event past TTL is kept in inbox, not sent | pass | fail | FM-5 |
| NOI-007 | Several shipment events for one purchase: one send, latest status | pass | fail | FM-6 |
| NOI-008 | Poison message goes to DLQ, the next event still arrives | pass | fail | FM-7 |
| NOI-009 | Checkout succeeds while RabbitMQ is down; notification arrives after | pass | pass | FM-8 |
| NOI-010 | Bell: count rises after a purchase, reading lowers it, entry stays (starts from an empty inbox) | pass | pass | §9 |
| NOI-012 | Bell panel pages through the whole inbox 20 at a time; entries loaded equal the badge count | pass | pass | §9 |
| BO-001 | Customer has no back office link; /admin says no access | pass | pass | §FE |
| BO-002 | MARKETING sees promotions and coupon runs, not claims | pass | pass | §FE |
| BO-003 | ADMIN also sees the claims queue | pass | pass | §FE |
| BO-004 | Include and Exclude are searchable multi-selects (OR); picked targets are saved as `pokemon:25`, `type:fire`, `category:special-balls` | pass | pass | §FE |
| BO-005 | A campaign cannot be saved with an empty Include | pass | pass | §FE |
| BO-006 | Date picker applies only on Apply (Cancel discards, malformed text cannot be applied); end must be after start; New campaign and Campaigns are separate tabs | pass | pass | §FE |
| (catalog-options) | `GET /api/admin/catalog-options`: customer 403, staff gets only targets pricing understands; search by name, number, type, category | pass | pass | API |
| (coupon-abuse) | `payment/coupon-abuse.spec.ts` (25 tests, 3 of them wait for real time): time boundaries (before `startsAt`, quote clamped to `endsAt`, expired quote, malformed dates), quote tampering (single use, other bag, other code, client-set prices), discount limits (never above covered lines, percent rounds down, cap, minimum counts covered lines only, exclude wins, no stacking), usage limits (`perUser`, `quota` races, failed checkout keeps the coupon), personal coupons (owner only, expiry boundary, single use, race), staff rules (customer 403, invalid values 400, `If-Match`/`Idempotency-Key`, duplicate code) | pass | pass | API |

The naive results are part of the test design. A naive run that is green in NOI-002 to NOI-008 would mean the test does not catch the problem it is written for.

## 11. Wallet and card UI cases (`tests/testCases/ui-kyc/profile.spec.ts`)

| ID | Behaviour |
|---|---|
| PROFILE-UI-001..004 | Header menus, account email and level, Settings with security only, `/profile` redirect. |
| WALLET-UI-001 | No saved card: pay with a new card, leave save off, top up, the balance rises, no card is kept. |
| WALLET-UI-002 | The amount field accepts only whole amounts from 1 to 10,000. |
| WALLET-UI-003 | Test card `4000 0000 0000 0002` is saved, declined when charged, the decline is shown in the drawer, and the balance is unchanged. |
| WALLET-UI-004 | A valid number not on the lab list is refused after the code step with a clear message. |
| WALLET-UI-005 | A number that fails the check digit is rejected before the code step. |
| WALLET-UI-006 | A card added from the wallet page without topping up. |
| WALLET-UI-007 | A card saved from a top-up can be removed. |

