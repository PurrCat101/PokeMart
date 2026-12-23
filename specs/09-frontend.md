# 09 — Web Frontend

## 1. Purpose and scope

The PokéMart web application is a browser client for the public BFF. It provides a local commerce experience for browsing the Pokémon catalog, signing in as a trainer, managing a cart, purchasing listings, and reviewing wallet, inventory, and purchase history.

The frontend is part of the monorepo at `apps/web`. It is not included in `docker-compose.yml`; run it separately from the repository root. It must use the public BFF and must not call the internal PokéMart API directly.

## 2. Technology and local runtime

- Next.js App Router with React and TypeScript.
- Tailwind CSS for application styles.
- Development and production server port: `4003`.
- Public BFF default URL: `http://localhost:4001`.
- `apps/web/next.config.ts` rewrites browser requests from `/api/:path*` to the configured BFF URL.

Configure the BFF URL with `NEXT_PUBLIC_BFF_URL` or `BFF_INTERNAL_URL`; if neither is set, the app uses `http://localhost:4001`. The example values are in `apps/web/.env.example`.

Run from the repository root:

```bash
npm run dev
npm run build:web
npm run start:web
```

The BFF and its downstream services must be running for API-backed features to work. For a local full-stack session, start the Compose services and the web app in separate terminals.

## 3. Application areas

- **Catalog:** load Pokémon and item listings from the public API; search by name or ID (the query runs when the trainer presses Search or Enter, not on every keystroke); switch between product families; filter Pokémon by type or items by category and availability; sort by ID, price, or name; browse 12 results per page.
- **Cart and checkout:** Pokémon and item listings share one bag. Catalog cards show availability and add one unit. Product detail pages offer a quantity stepper and Buy now, which adds the chosen units to the shared cart and opens it for review after login. Checkout submits the whole bag in one `POST /api/checkouts` with a client-generated `checkoutId` and one line per bag line (`pokemonId` or `itemId`, plus `quantity`). It is all-or-nothing: if any line is rejected, nothing is bought or charged and every line stays in the bag. The dialog then says "Your order was not placed". The cart is stored in browser `localStorage`; bags saved before items existed (lines without `kind`) are read as Pokémon.
- **Verification awareness:** item listings may need a higher verification level. The UI never says "KYC"; it uses account-verification wording, like an exchange account: *not verified* (level 0) cannot buy anything, *basic verification* (1) unlocks Pokémon and ordinary items, *advanced verification* (2) also unlocks the Master tier. Pokémon always need level 1 (the catalog API returns no level for them), items carry their own `requiredKycLevel`. The bag and checkout compare the item's requirement with the verification record (`level` **and** `status`) from `GET /api/account-info` and warn early, for example "Needs advanced verification. Your account is not verified yet" A known shortfall disables checkout for the bag; an unknown level (the verification service is unavailable) only warns. The API stays the source of truth and still rejects with `KYC_LEVEL_REQUIRED`, which the UI shows as a plain-language message. The numeric level never appears on screen. Selector names such as `item-kyc-{itemId}` and `cart-kyc-warning` keep their original names so tests do not break when copy changes. The check uses `status` as well as the level: only an `ACTIVE` record grants its level, a `REJECTED` record never does, and a `PENDING_REVIEW` account is blocked from every purchase (the API returns `403 KYC_PENDING_REVIEW`; the bag and checkout show "Verification under review" and disable payment).
- **Identity verification flow:** a signed-in account that is not verified (`level` 0, `status` `ACTIVE`) sees a popup, "Verify your identity", once per browser session (remembered per account in `sessionStorage`). "Maybe later" or the close button dismisses it; "Verify now" opens a full-page form (not a route; it replaces the tab content). The form asks for full name, 13-digit national ID, date of birth (18+), 10-digit phone, address and a confirmation checkbox, validates on submit with the same rules as the API (see [`12-kyc.md`](12-kyc.md) section 10), and shows server `details` next to the matching fields. A successful `POST /api/kyc/submissions` returns the user to the shop, and every tab then shows a banner: *Your verification is under review* (`PENDING_REVIEW`; browsing works, purchases are rejected by the API) or *We couldn't verify your identity* with a **Send again** button (`REJECTED`). The popup does not open while sign-in, checkout or the form is open. Approval or rejection happens out of band (test-only `PUT /__test/users/{userId}` on the KYC service); the UI picks it up the next time account info is loaded (page load or sign-in).
- **Trainer sign-in:** use the demo login endpoint to establish a session. The access token is kept in memory only and attached as a bearer token to authenticated API requests; an HttpOnly refresh cookie restores the session after a reload (`14-auth-sessions.md`).
- **Wallet:** display the signed-in trainer's balance and refresh it after purchase activity.
- **No inventory page:** this is a shop, so the web has no Inventory screen. What a trainer bought is their order history, and everything bought (Pokémon or items) is delivered.
- **Orders (`/orders`):** a real route. Pokémon orders and item orders sit on two tabs of the same page (`orders-kind-pokemon`, `orders-kind-items`). Every order row shows its delivery status and tracking number, and opens the same order-detail dialog with the shipment timeline. A successful checkout opens `/orders`. Signed-out visitors see a sign-in prompt.
- **Purchase history:** show the signed-in trainer's purchase ledger with paginated results. Each order row/card displays a compact customer-facing delivery status and tracking number when available, without requiring navigation into the order.
- **Order detail:** selecting an order opens a dedicated detail view with purchased Pokémon, totals, purchase timestamp, tracking number, current delivery status, and a chronological shipment timeline.

### Product detail

Open a name or View details to visit /pokemon/[id] or /items/[id]. The public shop endpoints GET /api/pokemon/{id} and GET /api/items/{id} supply identity, image, type or category, KYC, price and exact stock. Keep the number on detail pages. A missing listing has no purchase controls. A failed shop request offers retry.

Pokémon images on catalog cards and bag lines use PokeAPI official artwork. The web app derives the URL from the stored `spriteUrl` (`.../sprites/pokemon/25.png` becomes `.../sprites/pokemon/other/official-artwork/25.png`), so the database and API contract do not change. Item images stay pixel sprites.

Basic verification is a shared purchase requirement. Omit it from catalog cards. Highlight advanced restrictions only for available items when access is unconfirmed. On detail pages show the next action for guests and underverified accounts, a review message for pending accounts and no prompt for eligible shoppers or sold out products.

Only a loaded Pokémon requests PokéAPI measurements, abilities, base stats and English species text without credentials. Optional information can fail independently. The quantity limit is the smaller of stock and 99, less units already in the cart. Reload shop data after purchase. Stock is not reserved until checkout commits.

Catalog browsing is public. Wallet, inventory, and purchase operations require authentication. The API remains the source of truth for balances, stock, authorization, purchase results, and delivery status; frontend validation is for user experience only.

Login fields start blank; the UI does not prefill or auto-fill demo credentials. The local seeded login account is documented in the repository root `README.md`.

## 4. API boundary and request behavior

The frontend calls public routes such as `/api/pokemon`, `/api/items`, `/api/auth/login`, `/api/wallet`, `/api/inventory`, and `/api/purchases`. Next.js rewrites these requests to the BFF. The browser does not need a direct URL or credential for the internal API.

The shared API client in `apps/web/src/lib/api.ts` sends an `X-Request-Id`, adds the stored bearer token when present, and converts public API error envelopes into `ApiError` instances. A bag is bought with one `POST /api/checkouts` carrying a client-generated UUID `checkoutId`; a single purchase uses `purchaseId`, following the public API contract.

## 5. UX states and data persistence

- Keep the catalog, inventory, and purchase history loading states visible while requests are in flight.
- Show a catalog service error if the BFF or an upstream service cannot provide catalog data.
- Provide empty states for a signed-out trainer, an empty inventory, and an empty cart where applicable.
- Keep cart contents across page reloads using `pokemart_cart` in browser `localStorage`.
- Never store the access token in browser storage; signing out clears it from memory and revokes the session.
- A top-up or checkout saves its ID before sending. If storage is full, blocked or cannot be read, nothing is sent and the screen says what to do (`topup-result`, `checkout-storage-warning`). A damaged saved order is cleared only by the user (`checkout-discard-saved`).
- If the balance or saved cards cannot be reloaded after a confirmed action, keep the result and show a reload control (`account-stale-warning`/`account-refresh`, `methods-stale-warning`/`methods-reload`). Reloading never sends a new top-up or order.
- Order history status is read from the public purchase/shipment APIs. The browser must never call Shipping Mock test-control endpoints.
- Refresh or re-fetch shipment status when opening order detail and when the user activates refresh; do not assume status changes only while the page is open. Optional short polling may be used while the detail view is visible, with a bounded interval and cleanup on navigation.
- If shipping is waiting for a label, show `Preparing shipment` and an explanatory message; do not show `Delivered` merely because the provider accepted the shipment or generated a tracking number.
- When the provider is unavailable, retain the last known status and show a non-blocking notice if the latest status cannot be refreshed. Purchase history and order detail should still render from local PokéMart API state.
- Do not treat browser-held cart data, token state, prices, or stock as trusted server-side state.

### Error disclosure: the user sees only what they need

The user gets a plain-language message and, only when they cannot fix the problem themselves, one **reference** to quote to support.

- **Business and input errors** (`VALIDATION_ERROR`, `INSUFFICIENT_FUNDS`, `INSUFFICIENT_STOCK`, `INVALID_CREDENTIALS`, `UNAUTHORIZED`, `KYC_*`, and the other codes in `USER_ACTIONABLE_CODES` in `lib/api.ts`) show the message only. No reference, no status code, no error code.
- **System faults** (any `5xx`, or an error code the app does not recognise, or a non-envelope response) show the message plus `Reference <requestId>` with a copy button. `ApiError.isSystemFault` and `ApiError.reference` are the single rule; screens call `errorReference(err)` and never decide on their own.
- **Network failure** (the request never reached the BFF) shows "We can't reach the server" and no reference, because there is no log line to find.
- HTTP status, error codes, internal service names and `statusText` are never shown. A route-level crash shows the Next.js error digest as its reference. The 404 page shows none.
- A checkout that fails with `503` or a network failure is **uncertain**: the whole bag may have been bought before the answer was lost (it is atomic, so all or none). The dialog says "We could not confirm this order" and asks the user to check My orders before paying again. The reference is shown next to each line. The client keeps one `checkoutId` per bag (the same lines and quantities, in any order) and re-sends it on the next try; the API then replays the first result (`Idempotent-Replayed: true`) instead of buying again, and the dialog shows it as the committed order. A clear rejection frees the id; a changed bag gets a new id.
- There are no toasts. Add to cart, sign in and sign out give no popup: the cart badge and the header already show the change. Errors use inline alerts that carry the reference.

### Purchase retry and session checks

- **One `checkoutId` per bag until the outcome is known** (`lib/purchase-attempts.ts`, keyed by the sorted lines and quantities). An uncertain result (`5xx`, timeout, network loss) keeps the id, so paying again re-sends it. If the first try had committed, the API replays the stored `201` (`Idempotent-Replayed: true`) and the UI shows the receipts as normal; there is no read-back. A clear rejection (`4xx`) or a success frees the id, and the next attempt is a new checkout. Ids are forgotten on sign-in and sign-out. They live in memory, so a full page reload starts fresh; the order history is the way to check after a reload.
- **A failed session check is not a sign-out.** On load, `GET /api/account-info` answering `401` means signed out and the dead token is removed. Any other failure (`503`, network) with a saved token shows the `session-unavailable` notice with **Try again** and the reference, keeps whatever is already on screen, and makes `/orders` and `/profile` show nothing in place of the "Sign in" prompt, because the user may well still be signed in.

Support finds the request in Grafana by pasting the reference into the *Request ID* box ([`05-operations.md`](05-operations.md)).

## 6. Limitations

- Authentication is for the local lab only. A browser-stored bearer token is accessible to JavaScript and is not a production session design.
- The demo does not implement registration, password recovery, or production abuse controls. Session restore and cross-tab sign-out are described in `14-auth-sessions.md`, section 6.
- The frontend is not a Docker Compose service. Start it using the npm workspace scripts.
- Playwright suites documented in this repository exercise API and service behavior; they are not a substitute for dedicated browser UI coverage.

For public routes and response shapes, see `specs/openapi.yaml`. For purchase rules and retry behavior, see `specs/03-api-contract.md`.

## 7. Playwright UI automation contract

Use `data-testid` attributes as the frontend-to-QA selector contract. This contract is the source of truth even when no Figma file exists; when Figma is available, map the named screen elements and user actions to these selectors rather than inventing selectors from pixels or layer order.

### Naming rules

| Rule | Convention | Example |
|---|---|---|
| Stable name | lowercase kebab-case; name the feature and purpose, not CSS/component implementation | `catalog-search`, not `blue-input` |
| Action or field | `{feature}-{purpose}` | `login-submit`, `cart-clear` |
| Repeated domain entity | `{entity}-{purpose}-{stableDomainId}` | `pokemon-stock-25`, `purchase-row-<uuid>` |
| State | `{feature}-{state}` | `catalog-empty`, `checkout-success` |
| Position-specific UI | Use a position only when position itself is the behavior under test | `catalog-page-2`; never `button-1` |
| Stability | Keep selector unchanged across copy, style, layout, and component refactors | `login-submit` stays the same if its label changes |
| Uniqueness | A selector identifies one target in its active screen; scope repeated content by entity ID | `page.getByTestId('pokemon-add-to-cart-25')` |
| Accessibility | Test IDs complement semantic roles and accessible names; they do not replace labels or roles | Use `getByRole('button', { name: 'Connect Session' })` for an accessibility assertion |

Do not build selectors from CSS classes, DOM nesting, text, Figma coordinates, or generated array indices. Prefer `page.getByTestId()`; use role/name locators when the assertion is specifically about accessibility or user-facing labeling.

### Figma/user-flow to Playwright locator table

QA can use this mapping from requirements or a Figma screen to design a test before implementation. The `data-testid` value should be included in the test case/design handoff; frontend implementation then adds the same attribute. Existing selectors below are the required contract for the current UI.

| Screen / user intent | Figma concept or requirement | Required `data-testid` | Playwright locator |
|---|---|---|---|
| Open the app | Main application is ready | `app-shell` | `page.getByTestId('app-shell')` |
| Navigate | Open catalog (`/`) or orders (`/orders`) | `nav-catalog`, `nav-orders` | `page.getByTestId('nav-orders')` |
| See current balance | Signed-in trainer wallet amount | `wallet-balance` | `page.getByTestId('wallet-balance')` |
| Search catalog | Type in the search field, then press Search (or Enter); the catalog is not queried while typing | `catalog-search`, `catalog-search-submit` | `page.getByTestId('catalog-search').fill('potion'); page.getByTestId('catalog-search-submit').click()` |
| Browse items | Switch to item catalog and choose an item category from the dropdown (there are 50+ categories) | `catalog-kind-items`, `catalog-item-category` | `page.getByTestId('catalog-kind-items')`; `page.getByTestId('catalog-item-category').selectOption('standard-balls')` |
| View an item | Item card, name, price, and stock | `item-card-{itemId}`, `item-name-{itemId}`, `item-price-{itemId}`, `item-stock-{itemId}` | `page.getByTestId('item-card-1')` |
| Choose a Pokémon | Catalog card, name, price, available stock | `pokemon-card-{pokemonId}`, `pokemon-name-{pokemonId}`, `pokemon-price-{pokemonId}`, `pokemon-stock-{pokemonId}` | `page.getByTestId('pokemon-card-25')`; `page.getByTestId('pokemon-stock-25')` |
| Add to cart | Item action and quantity | `pokemon-add-to-cart-{pokemonId}` | `page.getByTestId('pokemon-add-to-cart-25')` |
| Review cart | Drawer, item quantity, remove, proceed | `cart-drawer`, `cart-item-{pokemonId}`, `cart-item-quantity-{pokemonId}`, `cart-proceed-to-checkout` | `page.getByTestId('cart-item-25')`; `page.getByTestId('cart-proceed-to-checkout')` |
| Sign in | Email/password, submit, validation error | `login-dialog`, `login-email`, `login-password`, `login-submit`, `login-error` | `page.getByTestId('login-email')` |
| Complete checkout | Confirm, successful state, created purchase ID | `checkout-dialog`, `checkout-confirm`, `checkout-success`, `checkout-purchase-{purchaseId}` | `page.getByTestId('checkout-confirm')` |
| Verify inventory | Inventory entry and quantity by Pokémon | `inventory-view`, `inventory-item-{pokemonId}` | `page.getByTestId('inventory-item-25')` |
| Verify item inventory | Owned item and quantity | `item-inventory`, `item-inventory-item-{itemId}`, `item-inventory-empty` | `page.getByTestId('item-inventory-item-17')` |
| Verify item orders | Row, item name and quantity of an item order | `item-order-row-{purchaseId}`, `item-order-item-{purchaseId}`, `item-order-quantity-{purchaseId}`, `item-orders-empty` | `page.getByTestId('item-order-row-' + id)` |
| Verify purchase history | Purchase row and its item/quantity | `purchases-table`, `purchase-row-{purchaseId}`, `purchase-item-{purchaseId}`, `purchase-quantity-{purchaseId}` | `page.getByTestId(\`purchase-quantity-${purchaseId}\`)` |
| Verify failure or feedback | Inline error alert | `login-error`, `checkout-errors`, `catalog-service-error` | `page.getByTestId('checkout-errors')` |

For a repeated control whose domain ID is unknown until runtime, enumerate its documented region, then read the stable domain ID from its documented selector before building the direct test ID locator:

```ts
const cards = page.getByTestId('catalog-grid').locator('[data-testid^="pokemon-card-"]');
const card = cards.first();
const testId = await card.getAttribute('data-testid');
const pokemonId = testId?.replace('pokemon-card-', '');
if (!pokemonId) throw new Error(`Unexpected Pokémon card test ID: ${testId}`);

await expect(page.getByTestId(`pokemon-stock-${pokemonId}`)).toBeVisible();
await page.getByTestId(`pokemon-add-to-cart-${pokemonId}`).click();
```

Known IDs should always use `page.getByTestId('pokemon-card-25')` directly. Do not use positional selectors such as `nth(0)` for a specific business entity.

### Product detail locator examples

Use the numeric shop ID for catalog links and Buy now. On the detail page each field has a single target. Repeated types, abilities and stats use their original API slug, for example `special-attack`. Check visibility only when the state applies. Missing products, including invalid IDs, share the same back link and missing state. Only a recoverable shop error offers retry.

| Intent | Playwright locator |
|---|---|
| Open a Pokémon by name | `page.getByTestId('pokemon-name-link-25')` |
| Open an item from View details | `page.getByTestId('item-details-17')` |
| Increase the selected quantity | `page.getByTestId('product-quantity-increase')` |
| Read a specific base stat | `page.getByTestId('pokedex-stat-special-attack')` |
| Retry a failed shop request | `page.getByTestId('product-retry')` |

### Current selector inventory

| Area | Selector IDs |
|---|---|
| App shell | `app-shell`, `app-header`, `app-main` |
| Navigation and cart entry | `nav-catalog`, `nav-orders`, `nav-catalog-mobile`, `nav-orders-mobile`, `open-cart`, `sign-in`, `sign-out` |
| Catalog controls and states | `catalog-kind-pokemon`, `catalog-kind-items`, `catalog-search`, `catalog-search-submit`, `catalog-in-stock-filter`, `catalog-sort`, `catalog-refresh`, `catalog-retry`, `catalog-service-error`, `catalog-type` (Pokémon type `<select>`, value = type or `all`), `catalog-item-category` (item category `<select>`, value = category slug or `all`), `catalog-results-summary`, `catalog-clear-filters`, `catalog-loading`, `catalog-empty`, `catalog-grid`, `catalog-pagination`, `catalog-page-previous`, `catalog-page-next`, `catalog-page-{number}` |
| Catalog item | `pokemon-card-{pokemonId}`, `pokemon-name-{pokemonId}`, `pokemon-price-{pokemonId}`, `pokemon-stock-{pokemonId}`, `pokemon-add-to-cart-{pokemonId}` |
| Catalog links | `pokemon-name-link-{pokemonId}`, `pokemon-details-{pokemonId}`, `item-name-link-{itemId}`, `item-details-{itemId}` |
| Product identity | `product-detail`, `product-image`, `product-name`, `product-price`, `product-stock`, `product-number` (Pokémon), `product-type-{slug}`, `product-category` (item) |
| Product actions | `product-back`, `product-quantity`, `product-quantity-decrease`, `product-quantity-increase`, `product-add`, `product-in-cart`, `pokemon-buy-now-{pokemonId}`, `item-buy-now-{itemId}` |
| Product eligibility | `product-verification`, `product-sign-in`, `product-verify` |
| Product states | `product-loading`, `product-not-found`, `product-error`, `product-retry` |
| Pokédex | `product-pokedex`, `pokedex-loading`, `pokedex-error`, `pokedex-description`, `pokedex-height`, `pokedex-weight`, `pokedex-ability-{slug}`, `pokedex-stat-{slug}` |
| Item catalog item | `item-card-{itemId}`, `item-name-{itemId}`, `item-price-{itemId}`, `item-stock-{itemId}`, `item-kyc-{itemId}`, `item-add-to-cart-{itemId}` |
| Sign in | `login-dialog`, `login-email`, `login-password`, `login-submit`, `login-error`, `login-close` |
| Verification | `kyc-prompt-dialog`, `kyc-prompt-verify`, `kyc-prompt-later`, `kyc-prompt-close`; form: `kyc-view`, `kyc-form`, `kyc-fullName`, `kyc-nationalId`, `kyc-dateOfBirth`, `kyc-phone`, `kyc-address`, `kyc-consent`, `kyc-submit`, `kyc-cancel`, `kyc-back`, `kyc-form-error`, per-field errors `kyc-{field}-error`; banners: `kyc-banner-pending`, `kyc-banner-rejected`, `kyc-banner-retry` |
| Cart | `cart-drawer`, `cart-empty`, `cart-close`, `cart-clear`, `cart-sign-in`, `cart-proceed-to-checkout`, `cart-kyc-warning`, `cart-kyc-pending`; Pokémon lines: `cart-item-{pokemonId}`, `cart-item-quantity-{pokemonId}`, `cart-item-remove-{pokemonId}`, `cart-item-kyc-{pokemonId}`; item lines (note the `item-` infix, so the two ID spaces never collide): `cart-item-item-{itemId}`, `cart-item-item-quantity-{itemId}`, `cart-item-item-remove-{itemId}`, `cart-item-item-kyc-{itemId}` |
| Checkout | `checkout-dialog`, `checkout-progress`, `checkout-confirm`, `checkout-close`, `checkout-success`, `checkout-errors`, `checkout-kyc-warning`, `checkout-kyc-pending`, `checkout-purchase-{purchaseId}` (one receipt per completed line, Pokémon or item) |
| Inventory | `inventory-view`, `inventory-loading`, `inventory-auth-required`, `inventory-empty`, `inventory-refresh`, `inventory-sign-in`, `inventory-item-{pokemonId}` |
| Purchase history | `purchases-view`, `purchases-auth-required`, `purchases-table`, `purchases-empty`, `purchase-row-{purchaseId}`, `purchase-item-{purchaseId}`, `purchase-quantity-{purchaseId}`, `purchase-delivery-status-{purchaseId}`, `purchase-tracking-number-{purchaseId}`, `purchase-open-detail-{purchaseId}`, `purchases-refresh`, `purchases-sign-in`, `purchases-page-previous`, `purchases-page-next` |
| Order detail and shipping | `order-detail-{purchaseId}`, `order-detail-delivery-status`, `order-detail-tracking-number`, `order-detail-shipment-timeline`, `order-detail-refresh`, `order-detail-shipping-notice`, `shipment-timeline-step-{status}`, `shipment-timeline-current`, `shipment-timeline-loading`, `shipment-timeline-error` |
| Order detail close | `order-detail-close` |
| Catalog empty-state action | `catalog-reset-filters` |
| Theme | `theme-toggle` |
| Trainer wallet | `wallet-balance` (text is exactly `₽ {amount}`) |
| Session check | `session-unavailable`, `session-retry` |
| Error reference | `error-reference` (login, KYC form, orders notice), `checkout-error-reference`, `checkout-uncertain-note` (`ErrorPage` shows no reference: a full-page outage gives the user nothing to act on) |

Back office pages live under `/admin` in the same web app, separate from Settings: `/admin/promotions` (campaign form and list), `/admin/coupon-runs` (runs and Retry) and `/admin/claims` (ADMIN only). The layout reads the role from `GET /api/membership` and shows the links that role may use; a customer sees `admin-forbidden`. The role only decides what to show, the BFF checks it on every `/api/admin` request. Test IDs: `admin-shell`, `admin-role`, `admin-nav-promotions`, `admin-nav-coupon-runs`, `admin-nav-claims`, `admin-forbidden`, `admin-auth-required`, `profile-menu-back-office` (account menu link, staff only). Include and Exclude on the campaign form are searchable multi-selects (`campaign-include`, `campaign-exclude`, chips `…-chip`): type to search, pick as many as you like. Include matches a line if it matches ANY chip (OR), and Exclude removes a line if it matches ANY chip. Suggestions come from `GET /api/admin/catalog-options?q=`. Seeded accounts are in `docs/test-users.md`.

Back office UI rules: `/admin/promotions` has two tabs, **New campaign** (the form; reads **Edit draft** while a draft is open) and **Campaigns (n)** (the list). A saved draft switches to the list with a confirmation. Dates use `DateTimePicker`: a button (`campaign-start-trigger`, `campaign-end-trigger`) opens a calendar with hour and minute selects and a typed field (`YYYY-MM-DD HH:mm`, Bangkok). Nothing changes until **Apply** (`*-apply`); **Cancel** (`*-cancel`), Escape or a click outside discards the draft. The end must be after the start. Publish, pause and resume ask for confirmation inline, not with a browser dialog. Coupon runs and claims show a status badge per row; Refresh buttons stay for staff, customers' lists refresh on tab return.

Member dashboard lives at `/account` (menu item `profile-menu-account`), not in Settings, which keeps only editable security details. Sections: `account-membership` (`membership-tier`, `membership-points`, `membership-orders`, `membership-spend`), `account-points` (`points-list`, `points-empty`), `account-coupons` (`coupon-list`, `coupons-empty`), `account-claims`. Signed-out visitors see `account-auth-required`.

UI tests belong in `tests/testCases/ui/` and run as Playwright project `ui`, independently of the real-state/database setup and other API test projects. Error and retry behavior is covered by browser-stubbed specs that use the real sign-in and catalog and stub only the failing endpoint with `page.route`: `error-reference.spec.ts` (when a reference is shown), `purchase-retry.spec.ts` (same `purchaseId` after an uncertain result) and `session-outage.spec.ts` (a failed session check is not a sign-out). They change no database state. The UI suite intentionally contains one complete successful-purchase E2E case: it signs in, chooses an affordable in-stock Pokémon, and verifies the wallet debit, stock reduction, inventory quantity increase, and purchase history entry against values observed before checkout. Configure the target origin with `WEB_BASE_URL`; it defaults to `http://localhost:4003`. Run with `npm run test:ui` after making the target web server reachable. For example:

```powershell
$env:WEB_BASE_URL = 'https://web-under-test.example'
npm run test:ui
```

```bash
WEB_BASE_URL=https://web-under-test.example npm run test:ui
```

The target must have the demo trainer and a funded wallet configured with the credentials in the selected test environment (`AUTH_TEST_EMAIL` and `AUTH_TEST_PASSWORD`). The test does not launch the application or reset data, and it creates a real purchase; use only an isolated test environment. It does not depend on the API test project's global state setup.


## 8. Purchase history and order detail — shipping UX

### Purchase history quick status

Each purchase row/card must show a compact delivery-status label without requiring a click into the order. Use the API's `deliveryStatus` as the source of truth:

| API status | Display label |
|---|---|
| `WAITING_FOR_SHIPMENT` | Preparing shipment |
| `LABEL_CREATED` | Awaiting shipment |
| `IN_TRANSIT` | In transit |
| `OUT_FOR_DELIVERY` | Out for delivery |
| `DELIVERED` | Delivered |
| `DELIVERY_FAILED` | Delivery failed |

UI copy is English. The order detail timeline reads `Order placed` → `Tracking number issued` → `Awaiting shipment` → `In transit` → `Out for delivery` → `Delivered` (`Delivery failed` replaces the remaining steps on failure). `Tracking number issued` and `Awaiting shipment` are both reached at `LABEL_CREATED`; `WAITING_FOR_SHIPMENT` (no tracking number yet) leaves `Order placed` as the latest step.

The order itself may also display the order milestone `ORDER_PLACED` (Order placed), but this must not replace the shipment status. When there is no shipment record because of a legacy order, show a safe neutral fallback rather than treating the order as delivered. Show the tracking number only after one has been issued.

### Order detail

Selecting a purchase opens a dedicated order-detail route or view scoped to that purchase. It must show the order summary and a shipment section containing current status, tracking number (if issued), last status update time, and a chronological timeline. The timeline distinguishes label creation from actual movement and delivery; `LABEL_CREATED` is not `IN_TRANSIT` and neither means `DELIVERED`.

Use accessible text in addition to any color/icon status treatment. Loading and refresh errors must not erase the last known status. A provider outage should produce a non-blocking notice, not a blank order detail page. The user-facing application must call only public BFF endpoints; test-only provider controls are for local API/Playwright exercises and must never be exposed in the UI.

### UI acceptance scenarios

1. After checkout, the purchase appears in history with `Preparing shipment` while shipment label creation is pending.
2. After the worker recovers from a simulated provider outage and creates a tracking number, the history row updates to `Awaiting shipment` without opening the order; the detail view shows the tracking number.
3. After a test operator advances provider status to `IN_TRANSIT`, `OUT_FOR_DELIVERY`, and `DELIVERED`, the reconciliation worker updates PokéMart state; history quick status and the order detail timeline show the latest status.
4. If Shipping is down, history and detail remain available and display the last known state plus a non-blocking notice when appropriate.
5. Verify loading, no-tracking-number, failed shipment creation, delivery failure, and refresh-error states.
