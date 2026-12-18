# 14 — Auth Sessions: Refresh Rotation and Revocation

Status: **implemented** (migrations `015` and `016`, changeset `004-notifications-payments-auth`). This spec replaces the stateless-JWT-only demo login for the lab's session flow. It supersedes the "no refresh/revocation" statements listed in section 10.

**Implementation notes (where the code differs from the first draft):**
- All time comparisons use `UTC_TIMESTAMP(3)`, not `NOW(3)`. The API and the DB both work in UTC, so the JS clock and the DB agree.
- `auth_sessions.user_id` has `ON DELETE CASCADE` (changeset `004-notifications-payments-auth`), so deleting a user also removes its sessions.
- The PokéMart API's `POST /pokemart/v1/auth/logout-all` is internal only. The BFF does not expose it, so a public route returns 404.
- Test helper `tests/testCases/PokeAPI/support.ts` creates a real `auth_sessions` row for the user it signs, because tokens without a `sid` are rejected by design.

## 1. Purpose and boundary

Add refresh-token rotation, server-side logout, and session revocation to the existing email/password login. After this change:

- A session outlives one access token and can be renewed without asking for the password again.
- Logout ends the server-side session, so the access token stops working immediately, not at expiry.
- Reuse of an already-rotated refresh token is treated as theft and revokes the whole session.
- All sessions of one user can be revoked at once (for example after a password change, a future feature).

Out of scope: registration, password reset, MFA, a user-facing "active devices" list, login rate limiting, and IP or device fingerprinting. Those stay in the production-gap list in `01-scope-and-architecture.md`.

## 2. Token model

| Token | Format | Lifetime | Where it lives | Verified by |
|---|---|---|---|---|
| Access token | JWT, HS256, `iss`/`aud` as today | 15 min (`ACCESS_TOKEN_TTL_SECONDS=900`) | Browser memory only | PokéMart API, per request |
| Refresh token | Opaque, 256-bit random, base64url | Sliding idle timeout 30 min (`REFRESH_IDLE_TTL_SECONDS=1800`), hard cap 8 h from login (`SESSION_MAX_AGE_SECONDS=28800`) | `HttpOnly` cookie set by the BFF | PokéMart API, DB lookup by SHA-256 hash |

**Access token claims:** `sub` (user ID), `sid` (session ID, new), `iss`, `aud`, `iat`, `exp`. The `sid` claim binds the access token to a row in `auth_sessions`.

**Why the refresh token is opaque:** it is only ever checked on the server, so it does not need to carry claims. Storing only its hash means a database leak does not yield usable refresh tokens.

## 3. Data model

Migration: `database/migrations/015_auth_sessions.sql`, registered as a new changeSet `004-notifications-payments-auth` in `database/liquibase/db.changelog-master.yaml` (same pattern as the other schema migrations). Liquibase is the source of truth for the lab schema. `database/migrations/*.sql` is applied only through the changelog. Add the new `idle_expires_at` column to both tables in the file, not as a later ALTER.

### `auth_sessions`

| Column | Type | Notes |
|---|---|---|
| `session_id` | `CHAR(36)` PK | UUID v4, generated at login |
| `user_id` | `VARCHAR`, FK → `users.user_id` | Same type as `users.user_id` |
| `created_at` | `DATETIME(3)` | |
| `expires_at` | `DATETIME(3)` | Hard cap: `created_at + SESSION_MAX_AGE_SECONDS`. Never extended. |
| `idle_expires_at` | `DATETIME(3)` | `last_used_at + REFRESH_IDLE_TTL_SECONDS`. Pushed forward on each successful refresh. |
| `last_used_at` | `DATETIME(3)` NULL | Updated on refresh |
| `revoked_at` | `DATETIME(3)` NULL | NULL = active |
| `revoke_reason` | `ENUM('LOGOUT','ROTATION_REUSE','USER_REVOKED_ALL','ADMIN')` NULL | Set with `revoked_at` |

Index: `(user_id, revoked_at)` for revoke-all and listing.

### `auth_refresh_tokens`

| Column | Type | Notes |
|---|---|---|
| `token_id` | `CHAR(36)` PK | |
| `session_id` | `CHAR(36)`, FK → `auth_sessions.session_id` ON DELETE CASCADE | |
| `token_hash` | `CHAR(64)` UNIQUE | Hex SHA-256 of the raw token |
| `issued_at` | `DATETIME(3)` | |
| `used_at` | `DATETIME(3)` NULL | Set when this token is exchanged for a new one |

A session has a chain of refresh-token rows. Only the row with `used_at IS NULL` is current. Old rows are kept so reuse can be detected; a retention job may delete rows older than the session's `expires_at`.

No token value and no hash is written to logs.

## 4. Behavior

### 4.1 Login

1. Verify email/password as today (scrypt, `is_active`).
2. Insert `auth_sessions` row (`session_id` new UUID).
3. Generate refresh token, insert `auth_refresh_tokens` row (hash only).
4. Return access token (with `sid`) and the raw refresh token to the BFF.

### 4.2 Authenticated request

The PokéMart API verifies the JWT signature, algorithm, `iss`, `aud`, and `exp` (as today). It then runs one query that checks the user and the session together:

```sql
SELECT u.user_id AS userId, u.email, u.display_name AS displayName
FROM users u
JOIN auth_sessions s ON s.user_id = u.user_id
WHERE u.user_id = ? AND u.is_active = TRUE
  AND s.session_id = ? AND s.revoked_at IS NULL
  AND s.expires_at > UTC_TIMESTAMP(3) AND s.idle_expires_at > UTC_TIMESTAMP(3)
```

This keeps revocation immediate with no extra round trip. Any failure returns `401 UNAUTHORIZED` with the generic message (no distinction between revoked, expired, and unknown session).

Access tokens issued before this change have no `sid` and are rejected. Users sign in again once after deployment.

### 4.3 Refresh (rotation)

Internal: `POST /pokemart/v1/auth/refresh` with `{ "refreshToken": "..." }`.

1. Hash the token. In one transaction, `SELECT ... FOR UPDATE` the matching `auth_refresh_tokens` row joined to its session.
2. If no row, or session is revoked, or `expires_at` / `idle_expires_at` has passed, or the user is inactive → `401 INVALID_REFRESH_TOKEN`.
3. If the row exists but `used_at IS NOT NULL`:
   - **Within grace window** (`NOW() - used_at <= REFRESH_REUSE_GRACE_MS`, default `10000`): this is a second tab racing the first. Do **not** rotate and do **not** revoke. Return a new access token for the same `sid` and `expiresIn`, with **no** `Set-Cookie`. The browser cookie jar is shared across tabs, so the successor refresh token is already stored from the first tab's response.
   - **Outside grace window:** **reuse detected**. Set the session `revoked_at = NOW()`, `revoke_reason = 'ROTATION_REUSE'`, commit, and return `401 INVALID_REFRESH_TOKEN`. Log a security event with `session_id` and `user_id` (no token).
4. Otherwise (current token): set `used_at = NOW()`, insert a new refresh-token row for the same session, set `last_used_at = NOW()` and `idle_expires_at = NOW() + REFRESH_IDLE_TTL_SECONDS` (capped by `expires_at`), check the user is still `is_active`, commit.
5. Return a new access token (same `sid`), the new refresh token, and `expiresIn`.

The hard cap `expires_at` is never extended. Only `idle_expires_at` slides.

**Race between two tabs:** both send the same refresh token within the grace window. The first request rotates; the second gets an access token only, and the session survives in both tabs. Reuse after the window is treated as theft. See the grace-window note in section 12.

**Known edge:** if the first tab's response is lost on the network, the browser keeps the old cookie. Its next refresh falls outside the grace window and revokes the session, so the user signs in again. This is an acceptable failure mode.

### 4.4 Logout

Internal: `POST /pokemart/v1/auth/logout` with `{ "refreshToken": "..." }`.

- Look up the session by refresh-token hash. If found and not revoked, set `revoked_at`, `revoke_reason = 'LOGOUT'`.
- Always return `204`, even for unknown or already-revoked tokens (no oracle).
- After logout, the access token fails the check in 4.2 on its next request.

### 4.5 Logout everywhere

Internal: `POST /pokemart/v1/auth/logout-all`, requires a valid access token.

- Revokes every non-revoked session of `res.locals.userId` with `revoke_reason = 'USER_REVOKED_ALL'`.
- Returns `204`. The caller's own access token stops working at once.

Not exposed in the public UI in this change. Intended for the future password-change flow and for operators.

### 4.6 Login after inactive user

If `is_active` becomes FALSE, both refresh (step 4.3.4) and authenticated requests (4.2) fail. No session revocation is needed for that case.

## 5. BFF (public entry point)

The refresh token never reaches browser JavaScript. The BFF is the only component that sets or reads the cookie.

| Public route | Behavior |
|---|---|
| `POST /api/auth/login` | Relay to internal login. Set cookie. Response body: `{ accessToken, tokenType, expiresIn, user }` (no refresh token in body). |
| `POST /api/auth/refresh` | Read cookie. No cookie → `401 INVALID_REFRESH_TOKEN`. Relay to internal refresh. On success set rotated cookie and return `{ accessToken, tokenType, expiresIn }`. On failure clear cookie and return `401`. |
| `POST /api/auth/logout` | Read cookie (if any). Relay to internal logout when present. Clear cookie. Always `204`. |
| `GET /api/auth/me` | Unchanged. |

**Cookie attributes:** `HttpOnly`; `Secure` (on everywhere except local `http://localhost` lab, controlled by `AUTH_COOKIE_SECURE`); `SameSite=Strict`; `Path=/api/auth`; `Max-Age` equal to remaining refresh lifetime; name `pokemart_rt`.

**CSRF for cookie-authenticated routes** (`refresh`, `logout`):

- `SameSite=Strict` blocks cross-site sends in modern browsers.
- Require `Content-Type: application/json` (the BFF already enforces this for POST bodies).
- Reject requests whose `Origin` header is present and not in the configured allowed-origin list (`403 FORBIDDEN_ORIGIN`).

The BFF still forwards `Authorization` unchanged for all other routes.

## 6. Frontend (`apps/web`)

- Access token is stored in a module-level variable in `lib/api.ts`. **Remove** `localStorage` key `pokemart_token` and the `saveToken`/`clearToken` storage writes. On app start, delete any leftover `pokemart_token` key.
- **Session restore on load:** `AppContext` calls `POST /api/auth/refresh` once at boot. Success → signed in. `401` → signed out. This replaces `hasStoredToken()` as the signed-in signal. `sessionReady` stays `false` until this call settles.
- **401 handling:** when an authenticated call returns `401`, call refresh once (single in-flight promise shared by concurrent callers), then retry the original call once. If refresh fails, switch to signed-out state. No retry loop.
- **Proactive refresh (optional):** schedule refresh at `expiresIn - 60s`. The 401 path alone is sufficient for correctness.
- **Logout:** call `POST /api/auth/logout`, clear memory token, and broadcast over `BroadcastChannel('pokemart-auth')` so other tabs sign out.
- Keep the existing `expired`/`unauthorized` UI copy; it now also covers "session ended in another tab."

## 7. Configuration

| Variable | Default (local) | Notes |
|---|---|---|
| `AUTH_JWT_SECRET` | existing | Unchanged rule: ≥ 32 random bytes outside the lab |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Was 3600 |
| `REFRESH_IDLE_TTL_SECONDS` | `1800` | 30 min sliding idle timeout |
| `SESSION_MAX_AGE_SECONDS` | `28800` | 8 h hard cap from login |
| `REFRESH_REUSE_GRACE_MS` | `10000` | Window for a concurrent second-tab refresh (section 4.3) |
| `AUTH_COOKIE_SECURE` | `false` | Must be `true` for any non-local deployment |
| `AUTH_ALLOWED_ORIGINS` | `http://localhost:4001` (BFF web origin, adjust to actual) | Used for the `Origin` check |

Update `specs/05-operations.md` and `docker-compose.yml` together when these are added.

## 8. Errors

| Code | HTTP | When |
|---|---|---|
| `UNAUTHORIZED` | 401 | Access token invalid, expired, `sid` revoked/expired, or user inactive |
| `INVALID_REFRESH_TOKEN` | 401 | Refresh token missing, unknown, expired, session revoked, reused, or user inactive |
| `FORBIDDEN_ORIGIN` | 403 | BFF cookie route called with a disallowed `Origin` |

Login still returns `INVALID_CREDENTIALS` for any bad email/password.

## 9. Test plan

Add to `tests/testCases/auth/` (new file `session-lifecycle.spec.ts`) and update `token-security.spec.ts`.

| ID | Scenario | Expected |
|---|---|---|
| AUTH-RF-01 | Login via BFF | 200; `Set-Cookie: pokemart_rt` with `HttpOnly`, `SameSite=Strict`, `Path=/api/auth`; refresh token absent from body |
| AUTH-RF-02 | Refresh with valid cookie | 200; new access token; cookie rotated; `sid` unchanged |
| AUTH-RF-03 | Reuse old refresh token after rotation, outside grace window (seed `used_at` > 10 s ago) | 401 `INVALID_REFRESH_TOKEN`; session revoked; the **new** refresh token also now fails |
| AUTH-RF-03b | Reuse old refresh token within grace window (second tab) | 200 with access token; **no** `Set-Cookie`; session stays active; the current refresh token still works |
| AUTH-RF-04 | Access token of a reused/revoked session | 401 `UNAUTHORIZED` on `/api/auth/me` and `/api/wallet` |
| AUTH-RF-05 | Logout, then use old access token before its `exp` | 401 `UNAUTHORIZED` (replaces the current "stateless JWT limitation" test) |
| AUTH-RF-06 | Logout twice / logout with no cookie | 204 both times |
| AUTH-RF-07 | Refresh after hard cap (seeded past `expires_at`) | 401 `INVALID_REFRESH_TOKEN` |
| AUTH-RF-07b | Refresh after idle timeout (seeded past `idle_expires_at`, before `expires_at`) | 401 `INVALID_REFRESH_TOKEN` |
| AUTH-RF-07c | Successful refresh slides `idle_expires_at` forward, `expires_at` unchanged | Verified in DB |
| AUTH-RF-07d | Active user: access token expires, API call triggers refresh, session continues | 200 after refresh; `idle_expires_at` moved forward |
| AUTH-RF-07e | Idle user: seed `idle_expires_at` to 1 min ago (simulates 30 min without activity) | Next API call → refresh 401 → UI signed out. Deterministic, no real wait. |
| AUTH-RF-07f | Real-time idle check: no activity for 31 min, then one API call | 401; signed out. Slow, so run only in a nightly or manual suite. |
| AUTH-RF-07g | Hard cap: seed `expires_at` to 1 min ago while `idle_expires_at` is fresh | Refresh 401 even though the user was active |
| AUTH-RF-08 | Refresh after user set `is_active = FALSE` | 401 `INVALID_REFRESH_TOKEN` |
| AUTH-RF-09 | Logout-all with access token from two logins | Both access tokens 401 afterwards |
| AUTH-RF-10 | Refresh with disallowed `Origin` | 403 `FORBIDDEN_ORIGIN` |
| AUTH-RF-11 | Two concurrent refreshes with the same token, both within grace window | Both 200; exactly one `Set-Cookie`; session active in both tabs |
| AUTH-RF-11b | Two concurrent refreshes where the second arrives after the grace window | Second 401; session revoked |
| AUTH-RF-12 | Old access token from before deployment (no `sid`) | 401 `UNAUTHORIZED` |
| AUTH-RF-13 | UI: reload page while signed in | Session restored via refresh; no `pokemart_token` in `localStorage` |
| AUTH-RF-14 | UI: access token expired mid-session | One refresh, original request succeeds |
| AUTH-RF-15 | UI: sign out in tab A | Tab B signs out via BroadcastChannel |

**Implementation status:** all AUTH-RF ids are implemented. AUTH-RF-01 to 07c, 07d, 07f (opt-in), 08, 09, 10, 11, 12, and 03b live in `tests/testCases/auth/session-lifecycle.spec.ts`. AUTH-RF-05 and TOKEN-003 are in `token-security.spec.ts`. AUTH-RF-13 to 15 are in `tests/testCases/ui/session-restore.spec.ts`. Three ids have no separate test because they repeat another check: AUTH-RF-07e (same as 07b), AUTH-RF-07g (the hard cap is checked by 07 while the idle deadline is still fresh), and AUTH-RF-11b (same as 03).

Existing tests that assert the old behavior must be updated in the same change: `token-security.spec.ts` "token cannot be used after logout" (currently expects success, documenting the limitation) and any test that depends on the 3600 s TTL (`token expires after configured TTL`).

## 10. Documents to update in the same change

These currently say refresh/revocation is absent. Each needs a one-line change once this is implemented:

- `specs/01-scope-and-architecture.md` (line 41, production-gap list)
- `specs/02-data.md` (line 47, and add the two new tables)
- `specs/03-api-contract.md` (line 12)
- `specs/03b-bff.md` (line 83, and the cookie behavior)
- `specs/03c-pokemart-api.md` (line 19, and new internal endpoints)
- `specs/06-acceptance-and-decisions.md` (line 69, add a decision entry)
- `specs/08-test-design.md` (line 151, and the AUTH-RF table)
- `specs/09-frontend.md` (line 86, and the session restore behavior)
- `specs/00-readme.md` (line 113)
- `specs/openapi.yaml` and `specs/pokemart-openapi.yaml` (new endpoints, cookie security scheme, shortened `expiresIn`)

## 11. Rollout

1. Apply migration `015` (additive, no data change).
2. Deploy PokéMart API with new login/refresh/logout and the `sid` check. Pre-existing access tokens lose access; users sign in again once.
3. Deploy BFF cookie routes.
4. Deploy frontend. Old `localStorage` token is ignored and deleted.

Rollback: the frontend can be rolled back independently only if the BFF keeps the old login body shape. Plan to roll back the whole set together.

## 12. Decisions and open questions

**Decided (user review):**
- **Q1 — Rotation race: grace window.** A second tab that refreshes with the just-rotated token inside `REFRESH_REUSE_GRACE_MS` (10 s) gets an access token and keeps the session. No rotation, no revoke, no `Set-Cookie`. Reuse outside the window still revokes. Implemented in section 4.3.
- **Q2 — Lifetime: 30 min idle, 8 h hard cap.** Sliding idle timeout 30 min, hard cap 8 h from login. Both are config values. The earlier 30-day TTL is removed.
  - **Precision:** the access token expires every 15 min, so an active user is refreshed at least that often. Idle is therefore measured to the last refresh, and the real idle cut-off falls between 30 and 45 min of inactivity. Acceptable for this lab; tighten with a shorter access token if needed.
  - **Effect on the user:** a user who steps away for 30 min must sign in again. Purchases and wallet data are server-side, so nothing is lost on logout.

**Decided (accepted defaults):**
- **Q3 — Cookie via BFF** for the refresh token. Not `localStorage`.

**Still open:**
- **Q4 — Resolved.** Liquibase applies `database/migrations/*.sql` through `db.changelog-master.yaml`. The new migration is registered there as changeSet `017-auth-sessions`.

**Testing time-based expiry without waiting 30 minutes:**
- **Primary: backdate rows in MySQL** (`idle_expires_at`, `expires_at`, `used_at`) from the test, then make the request. Deterministic and fast. Used for AUTH-RF-03, 07b, 07e, 07g, 11b.
- **Secondary: shorter TTL env in a test-only stack** (for example `ACCESS_TOKEN_TTL_SECONDS=5`, `REFRESH_IDLE_TTL_SECONDS=10`). Needed only to observe real expiry. Not enabled by default. Lives in an override file, never in the default `docker-compose.yml` values.
- **Real 31-minute wait (AUTH-RF-07f):** opt-in, excluded from the default suite.
