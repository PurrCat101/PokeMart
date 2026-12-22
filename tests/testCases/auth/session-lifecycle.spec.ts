import { expect, test, APIRequest, APIRequestContext, APIResponse } from '@playwright/test';

type PlaywrightRequest = { request: APIRequest };
import crypto from 'node:crypto';
import { testConfig } from '../../index';
import { MySQLConnection } from '../../support/models/MySQL/MySQLConnection';

/**
 * Session lifecycle: refresh rotation, reuse detection, logout, logout-all and the idle/hard-cap limits.
 * Spec: specs/14-auth-sessions.md (section 9 lists the AUTH-RF ids).
 *
 * Time-based cases do not wait. They backdate rows in MySQL (UTC_TIMESTAMP based), which is deterministic.
 * Each test creates its own user, so backdating never affects the shared demo account used by other suites.
 * AUTH-RF-07f waits for the real 30-minute idle timeout and runs only when SLOW_AUTH_TESTS=1.
 */

const REFRESH_COOKIE = 'pokemart_rt';
const PASSWORD = testConfig.auth.password; // users without a password_hash fall back to the demo password in pokemart-api

type Session = { accessToken: string; sessionId: string; refreshCookie: string | undefined };

let db: MySQLConnection;
const createdUsers: string[] = [];

test.beforeAll(() => {
  db = new MySQLConnection();
});

test.afterAll(async () => {
  for (const userId of createdUsers) {
    await db.query('DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
    await db.query('DELETE FROM users WHERE user_id = ?', [userId]);
  }
  await db.close();
});

async function createUser(): Promise<{ userId: string; email: string }> {
  const suffix = crypto.randomUUID().slice(0, 8);
  const userId = `auth-rf-${suffix}`;
  const email = `auth-rf-${suffix}@example.test`;
  // password_hash NULL: pokemart-api verifies against the demo password for these accounts.
  await db.query(
    'INSERT INTO users (user_id, email, display_name, password_hash, is_active) VALUES (?, ?, ?, NULL, TRUE)',
    [userId, email, 'Session Test Trainer'],
  );
  createdUsers.push(userId);
  return { userId, email };
}

function sessionIdOf(accessToken: string): string {
  const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8')) as { sid?: string };
  expect(payload.sid).toMatch(/^[0-9a-f-]{36}$/);
  return payload.sid as string;
}

function setCookies(response: APIResponse): string[] {
  return response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value);
}

function refreshCookieValue(setCookie: string[]): string | undefined {
  const cookie = setCookie.find((value) => value.startsWith(`${REFRESH_COOKIE}=`));
  if (!cookie) return undefined;
  const value = cookie.split(';')[0].slice(REFRESH_COOKIE.length + 1);
  return value || undefined; // a cleared cookie has an empty value
}

/** A request context that carries exactly one refresh cookie value, as a browser would after it received it. */
async function contextWithRefreshCookie(playwright: PlaywrightRequest, value: string): Promise<APIRequestContext> {
  return playwright.request.newContext({
    baseURL: testConfig.bffBaseUrl,
    storageState: {
      cookies: [
        {
          name: REFRESH_COOKIE,
          value,
          domain: 'localhost',
          path: '/api/auth',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Strict',
        },
      ],
      origins: [],
    },
  });
}

async function login(
  playwright: PlaywrightRequest,
  email: string,
): Promise<{ api: APIRequestContext; session: Session }> {
  const api = await playwright.request.newContext({ baseURL: testConfig.bffBaseUrl });
  const response = await api.post('/api/auth/login', { data: { email, password: PASSWORD } });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { accessToken: string; refreshToken?: unknown };
  expect(body).not.toHaveProperty('refreshToken'); // the refresh token never reaches JavaScript
  return {
    api,
    session: {
      accessToken: body.accessToken,
      sessionId: sessionIdOf(body.accessToken),
      refreshCookie: refreshCookieValue(setCookies(response)),
    },
  };
}

/** Reads the refresh cookie the BFF stored in a context (the browser's view). */

async function sessionRow(sessionId: string) {
  const [rows] = await db.query<any[]>(
    `SELECT revoked_at AS revokedAt, revoke_reason AS reason,
            TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), idle_expires_at) AS idleSecondsLeft,
            TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at) AS capSecondsLeft
     FROM auth_sessions WHERE session_id = ?`,
    [sessionId],
  );
  return rows[0] as
    { revokedAt: Date | null; reason: string | null; idleSecondsLeft: number; capSecondsLeft: number } | undefined;
}

test.describe('AUTH-RF: refresh, rotation and reuse', () => {
  test('AUTH-RF-01 login sets an HttpOnly, SameSite=Strict refresh cookie scoped to /api/auth', async ({
    playwright,
  }) => {
    const user = await createUser();
    const api = await playwright.request.newContext({ baseURL: testConfig.bffBaseUrl });
    try {
      const response = await api.post('/api/auth/login', { data: { email: user.email, password: PASSWORD } });
      expect(response.status()).toBe(200);
      const cookie = setCookies(response).find((value) => value.startsWith(`${REFRESH_COOKIE}=`));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/api/auth');
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-02 refresh rotates the refresh cookie and keeps the same session', async ({ playwright }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    try {
      const response = await api.post('/api/auth/refresh', { data: {} });
      expect(response.status()).toBe(200);
      const body = (await response.json()) as { accessToken: string; expiresIn: number };
      expect(body.expiresIn).toBe(900);
      expect(sessionIdOf(body.accessToken)).toBe(session.sessionId);

      const rotated = refreshCookieValue(setCookies(response));
      expect(rotated).toBeDefined();
      expect(rotated).not.toBe(session.refreshCookie);

      const me = await api.get('/api/auth/me', { headers: { Authorization: `Bearer ${body.accessToken}` } });
      expect(me.status()).toBe(200);
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-03 reusing a rotated refresh token outside the grace window revokes the session', async ({
    playwright,
  }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const stale = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    try {
      // Rotate once, then push the old token's use time past the 10 s grace window.
      expect((await api.post('/api/auth/refresh', { data: {} })).status()).toBe(200);
      await db.query(
        'UPDATE auth_refresh_tokens t JOIN auth_sessions s ON s.session_id = t.session_id SET t.used_at = UTC_TIMESTAMP(3) - INTERVAL 60 SECOND WHERE s.session_id = ? AND t.used_at IS NOT NULL',
        [session.sessionId],
      );

      const reuse = await stale.post('/api/auth/refresh', { data: {} });
      expect(reuse.status()).toBe(401);
      expect((await reuse.json()).error.code).toBe('INVALID_REFRESH_TOKEN');

      const row = await sessionRow(session.sessionId);
      expect(row?.revokedAt).not.toBeNull();
      expect(row?.reason).toBe('ROTATION_REUSE');

      // The newest token is dead too, because the whole session is revoked.
      const current = await api.post('/api/auth/refresh', { data: {} });
      expect(current.status()).toBe(401);
    } finally {
      await stale.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-03b reusing a rotated token inside the grace window (second tab) keeps the session and sets no cookie', async ({
    playwright,
  }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const secondTab = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    try {
      expect((await api.post('/api/auth/refresh', { data: {} })).status()).toBe(200);

      const late = await secondTab.post('/api/auth/refresh', { data: {} });
      expect(late.status()).toBe(200);
      expect(setCookies(late)).toHaveLength(0); // the browser already holds the successor from the first tab
      expect((await late.json()).refreshToken).toBeUndefined();

      const row = await sessionRow(session.sessionId);
      expect(row?.revokedAt).toBeNull();

      expect((await api.post('/api/auth/refresh', { data: {} })).status()).toBe(200);
    } finally {
      await secondTab.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-04 an access token stops working once its session is revoked by reuse', async ({ playwright }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const stale = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    try {
      expect((await api.post('/api/auth/refresh', { data: {} })).status()).toBe(200);
      await db.query(
        'UPDATE auth_refresh_tokens SET used_at = UTC_TIMESTAMP(3) - INTERVAL 60 SECOND WHERE session_id = ? AND used_at IS NOT NULL',
        [session.sessionId],
      );
      expect((await stale.post('/api/auth/refresh', { data: {} })).status()).toBe(401);

      const me = await playwright.request.newContext({
        baseURL: testConfig.bffBaseUrl,
        extraHTTPHeaders: { Authorization: `Bearer ${session.accessToken}` },
      });
      try {
        const response = await me.get('/api/auth/me');
        expect(response.status()).toBe(401);
        expect((await response.json()).error.code).toBe('UNAUTHORIZED');
      } finally {
        await me.dispose();
      }
    } finally {
      await stale.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-10 refresh and logout reject a disallowed Origin with 403', async ({ playwright }) => {
    const user = await createUser();
    const { api } = await login(playwright, user.email);
    try {
      const refresh = await api.post('/api/auth/refresh', { data: {}, headers: { Origin: 'https://evil.example' } });
      expect(refresh.status()).toBe(403);
      expect((await refresh.json()).error.code).toBe('FORBIDDEN_ORIGIN');

      const logout = await api.post('/api/auth/logout', { data: {}, headers: { Origin: 'https://evil.example' } });
      expect(logout.status()).toBe(403);
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-11 two concurrent refreshes with the same token: both succeed, only one rotates the cookie', async ({
    playwright,
  }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const tabA = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    const tabB = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    try {
      const [a, b] = await Promise.all([
        tabA.post('/api/auth/refresh', { data: {} }),
        tabB.post('/api/auth/refresh', { data: {} }),
      ]);
      expect(a.status()).toBe(200);
      expect(b.status()).toBe(200);
      expect(setCookies(a).length + setCookies(b).length).toBe(1);

      const row = await sessionRow(session.sessionId);
      expect(row?.revokedAt).toBeNull();
    } finally {
      await tabA.dispose();
      await tabB.dispose();
      await api.dispose();
    }
  });
});

test.describe('AUTH-RF: logout', () => {
  test('AUTH-RF-06 logout is idempotent and succeeds without a cookie', async ({ playwright }) => {
    const user = await createUser();
    const { api } = await login(playwright, user.email);
    const bare = await playwright.request.newContext({ baseURL: testConfig.bffBaseUrl });
    try {
      expect((await api.post('/api/auth/logout', { data: {} })).status()).toBe(204);
      expect((await api.post('/api/auth/logout', { data: {} })).status()).toBe(204);
      expect((await bare.post('/api/auth/logout', { data: {} })).status()).toBe(204);
    } finally {
      await bare.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-05b logout clears the cookie and makes the refresh token useless', async ({ playwright }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const replay = await contextWithRefreshCookie(playwright, session.refreshCookie as string);
    try {
      const logout = await api.post('/api/auth/logout', { data: {} });
      expect(logout.status()).toBe(204);
      expect(setCookies(logout).some((value) => value.startsWith(`${REFRESH_COOKIE}=;`))).toBe(true);

      const row = await sessionRow(session.sessionId);
      expect(row?.reason).toBe('LOGOUT');

      expect((await replay.post('/api/auth/refresh', { data: {} })).status()).toBe(401);
    } finally {
      await replay.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-09 logout-all revokes every session of the user', async ({ playwright }) => {
    const user = await createUser();
    const first = await login(playwright, user.email);
    const second = await login(playwright, user.email);
    // logout-all is an internal PokéMart API endpoint (spec 4.5); the BFF does not expose it.
    const internal = await playwright.request.newContext({
      baseURL: testConfig.pokemartApiBaseUrl,
      extraHTTPHeaders: { Authorization: `Bearer ${first.session.accessToken}` },
    });
    try {
      const response = await internal.post('/pokemart/v1/auth/logout-all');
      expect(response.status()).toBe(204);

      for (const session of [first.session, second.session]) {
        const me = await playwright.request.newContext({
          baseURL: testConfig.bffBaseUrl,
          extraHTTPHeaders: { Authorization: `Bearer ${session.accessToken}` },
        });
        try {
          expect((await me.get('/api/auth/me')).status()).toBe(401);
        } finally {
          await me.dispose();
        }
      }
      expect((await second.api.post('/api/auth/refresh', { data: {} })).status()).toBe(401);
    } finally {
      await internal.dispose();
      await first.api.dispose();
      await second.api.dispose();
    }
  });
});

test.describe('AUTH-RF: session limits', () => {
  test('AUTH-RF-07 refresh is refused after the hard cap (8 h from login)', async ({ playwright }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    try {
      await db.query(
        'UPDATE auth_sessions SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE session_id = ?',
        [session.sessionId],
      );
      const response = await api.post('/api/auth/refresh', { data: {} });
      expect(response.status()).toBe(401);
      expect((await response.json()).error.code).toBe('INVALID_REFRESH_TOKEN');
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-07b refresh is refused after 30 minutes without activity (idle timeout)', async ({ playwright }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    try {
      // The hard cap is still in the future; only the idle timeout has passed.
      await db.query(
        'UPDATE auth_sessions SET idle_expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE session_id = ?',
        [session.sessionId],
      );
      const response = await api.post('/api/auth/refresh', { data: {} });
      expect(response.status()).toBe(401);
      expect((await response.json()).error.code).toBe('INVALID_REFRESH_TOKEN');
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-07c a successful refresh slides the idle timeout forward but never moves the hard cap', async ({
    playwright,
  }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    try {
      // Put the idle deadline 5 minutes ahead, so a refresh that restores 30 minutes is clearly visible.
      await db.query(
        'UPDATE auth_sessions SET idle_expires_at = UTC_TIMESTAMP(3) + INTERVAL 5 MINUTE WHERE session_id = ?',
        [session.sessionId],
      );
      const before = await sessionRow(session.sessionId);
      expect(before?.idleSecondsLeft).toBeLessThanOrEqual(5 * 60);

      expect((await api.post('/api/auth/refresh', { data: {} })).status()).toBe(200);

      const after = await sessionRow(session.sessionId);
      expect(after?.idleSecondsLeft).toBeGreaterThan(25 * 60);
      expect(after?.capSecondsLeft).toBeGreaterThan(7 * 60 * 60);
      expect(after?.capSecondsLeft).toBeLessThanOrEqual(8 * 60 * 60);
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-08 refresh is refused for an inactive user', async ({ playwright }) => {
    const user = await createUser();
    const { api } = await login(playwright, user.email);
    try {
      await db.query('UPDATE users SET is_active = FALSE WHERE user_id = ?', [user.userId]);
      const response = await api.post('/api/auth/refresh', { data: {} });
      expect(response.status()).toBe(401);
      expect((await response.json()).error.code).toBe('INVALID_REFRESH_TOKEN');
    } finally {
      await api.dispose();
    }
  });

  test('AUTH-RF-07f real idle timeout after 31 minutes without activity (opt-in: SLOW_AUTH_TESTS=1)', async ({
    playwright,
  }) => {
    test.skip(process.env.SLOW_AUTH_TESTS !== '1', 'Waits 31 real minutes; set SLOW_AUTH_TESTS=1 to run.');
    test.setTimeout(35 * 60 * 1000);
    const user = await createUser();
    const { api } = await login(playwright, user.email);
    try {
      await new Promise((resolve) => setTimeout(resolve, 31 * 60 * 1000));
      const response = await api.post('/api/auth/refresh', { data: {} });
      expect(response.status()).toBe(401);
    } finally {
      await api.dispose();
    }
  });
});

/** Signs a token the way pokemart-api does, with optional sid and custom timing. Only the lab secret can produce a valid signature. */
function signedToken(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${crypto.createHmac('sha256', testConfig.auth.jwtSecret).update(unsigned).digest('base64url')}`;
}

test.describe('AUTH-RF: access token edge cases', () => {
  test('AUTH-RF-07d an expired access token is refused, and the refresh cookie renews it for the same session', async ({
    playwright,
  }) => {
    const user = await createUser();
    const { api, session } = await login(playwright, user.email);
    const now = Math.floor(Date.now() / 1000);
    const expired = signedToken({
      iss: 'pokemart-api',
      aud: 'pokemart-bff',
      sub: user.userId,
      sid: session.sessionId,
      iat: now - 1000,
      exp: now - 100,
    });
    const bearer = await playwright.request.newContext({
      baseURL: testConfig.bffBaseUrl,
      extraHTTPHeaders: { Authorization: `Bearer ${expired}` },
    });
    try {
      expect((await bearer.get('/api/auth/me')).status()).toBe(401);

      // What the browser does next: refresh with the cookie, then retry with the new access token.
      const refresh = await api.post('/api/auth/refresh', { data: {} });
      expect(refresh.status()).toBe(200);
      const renewed = ((await refresh.json()) as { accessToken: string }).accessToken;
      expect(sessionIdOf(renewed)).toBe(session.sessionId);

      const retry = await playwright.request.newContext({
        baseURL: testConfig.bffBaseUrl,
        extraHTTPHeaders: { Authorization: `Bearer ${renewed}` },
      });
      try {
        expect((await retry.get('/api/auth/me')).status()).toBe(200);
      } finally {
        await retry.dispose();
      }
    } finally {
      await bearer.dispose();
      await api.dispose();
    }
  });

  test('AUTH-RF-12 a validly signed token without a sid (issued before sessions existed) is refused', async ({
    playwright,
  }) => {
    const user = await createUser();
    const now = Math.floor(Date.now() / 1000);
    const legacy = signedToken({
      iss: 'pokemart-api',
      aud: 'pokemart-bff',
      sub: user.userId,
      iat: now,
      exp: now + 900,
    });
    const bearer = await playwright.request.newContext({
      baseURL: testConfig.bffBaseUrl,
      extraHTTPHeaders: { Authorization: `Bearer ${legacy}` },
    });
    try {
      const response = await bearer.get('/api/auth/me');
      expect(response.status()).toBe(401);
      expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    } finally {
      await bearer.dispose();
    }
  });
});
