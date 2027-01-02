import argon2 from 'argon2';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  burnPasswordVerification,
  verifyAccountPassword,
} from '../src/modules/auth/account-password.js';
import { account as accountTable, user as userTable } from '../src/db/schema/index.js';
import { createTestContext, type TestContext } from './helpers/db.js';

// P0-9: an unknown e-mail used to skip argon2 entirely (~2ms vs ~68ms for a
// wrong password), letting launchers enumerate accounts by response time.
// Every failure path now burns one verify round — asserted here with a spy on
// argon2.verify (a wall-clock threshold would be flaky in CI).

describe('password verification timing equalization', () => {
  let ctx: TestContext;
  const userId = 'user-timing';

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.db.db
      .insert(userTable)
      .values({ id: userId, email: 'timing@example.com', name: 'Timing' });
    await ctx.db.db.insert(accountTable).values({
      id: 'account-timing',
      accountId: userId,
      userId,
      providerId: 'credential',
      password: await argon2.hash('correct-horse'),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  afterEach(async () => {
    await ctx.cleanup();
    vi.restoreAllMocks();
  });

  it('burns an argon2 round when the credential account is missing', async () => {
    const verify = vi.spyOn(argon2, 'verify');
    const ok = await verifyAccountPassword(ctx.db, 'no-such-user', 'whatever-guess');
    expect(ok).toBe(false);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('verifies a wrong password through argon2 as before', async () => {
    const verify = vi.spyOn(argon2, 'verify');
    const ok = await verifyAccountPassword(ctx.db, userId, 'wrong-guess');
    expect(ok).toBe(false);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]?.[1]).toBe('wrong-guess');
  });

  it('still accepts the correct password', async () => {
    const ok = await verifyAccountPassword(ctx.db, userId, 'correct-horse');
    expect(ok).toBe(true);
  });

  it('burnPasswordVerification runs a full verify round', async () => {
    const verify = vi.spyOn(argon2, 'verify');
    await burnPasswordVerification('some-guess');
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
