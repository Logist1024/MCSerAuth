import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { ErrorCode } from '@mcserauth/shared';

vi.setConfig({ testTimeout: 60_000 });

import { createE2eContext, type E2eContext } from '../helpers/e2e.js';

// P0-1: the five protected console routes are guarded by requireSession —
// an unauthenticated request must get 401 without leaking data or crashing
// the process (requireSession rejects; a missing await used to turn that
// into an unhandled rejection that either killed the process or let the
// handler run anyway).

const CONSOLE_KEY = 'e2e-console-key-0123456789';

let ctx: E2eContext;

beforeAll(async () => {
  process.env.CONSOLE_KEY = CONSOLE_KEY;
  ctx = await createE2eContext();
});

afterAll(async () => {
  await ctx.close();
});

const protectedRoutes: Array<{ method: 'get' | 'patch'; path: string; body?: object }> = [
  { method: 'get', path: '/api/console/settings' },
  { method: 'patch', path: '/api/console/settings', body: {} },
  { method: 'get', path: '/api/console/staff' },
  { method: 'get', path: '/api/console/users?search=a' },
  { method: 'patch', path: '/api/console/staff/some-id/role', body: { role: 'admin' } },
];

test('protected console routes reject requests without a session cookie', async () => {
  for (const route of protectedRoutes) {
    const call =
      route.method === 'get'
        ? ctx.request().get(route.path)
        : ctx.request().patch(route.path).send(route.body);
    const response = await call;
    expect(response.status, route.path).toBe(401);
    expect(response.body.code, route.path).toBe(ErrorCode.UNAUTHORIZED);
    expect(response.body.data, route.path).toBeUndefined();
  }
  // Reaching this point with the app still responsive proves the process
  // did not exit on an unhandled rejection.
  const alive = await ctx.request().get('/health/live');
  expect(alive.status).toBe(200);
});

test('a forged session cookie is rejected like a missing one', async () => {
  const response = await ctx
    .request()
    .get('/api/console/settings')
    .set('Cookie', 'mcserauth_console=v1.9999999999.forged-signature');
  expect(response.status).toBe(401);
  expect(response.body.code).toBe(ErrorCode.UNAUTHORIZED);
});

test('login with the wrong key is rejected without setting a cookie', async () => {
  const response = await ctx.request().post('/api/console/login').send({ key: 'wrong-key-0000' });
  expect(response.status).toBe(401);
  expect(response.headers['set-cookie']).toBeUndefined();
});

test('a valid console session passes the guard and reads settings', async () => {
  const login = await ctx.request().post('/api/console/login').send({ key: CONSOLE_KEY });
  expect(login.status).toBe(200);
  const header = login.headers['set-cookie'];
  const cookies = Array.isArray(header) ? header : header !== undefined ? [header] : [];
  expect(cookies.length).toBeGreaterThan(0);
  const cookie = cookies.map((entry) => entry.split(';')[0]).join('; ');
  expect(cookie).toContain('mcserauth_console=');

  const settings = await ctx.request().get('/api/console/settings').set('Cookie', cookie);
  expect(settings.status).toBe(200);
  expect(settings.body.code).toBe(0);
  expect(settings.body.data).toBeDefined();

  const staff = await ctx.request().get('/api/console/staff').set('Cookie', cookie);
  expect(staff.status).toBe(200);
  expect(staff.body.code).toBe(0);

  const logout = await ctx.request().post('/api/console/logout');
  expect(logout.status).toBe(200);
});
