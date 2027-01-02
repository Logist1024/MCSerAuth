import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isUniqueConstraintError } from '../src/db/constraints.js';
import { user as userTable } from '../src/db/schema/index.js';
import { createTestContext, type TestContext } from './helpers/db.js';

describe('isUniqueConstraintError', () => {
  it('detects the PostgreSQL SQLSTATE 23505', () => {
    const error = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
    });
    expect(isUniqueConstraintError(error)).toBe(true);
  });

  it('detects the MySQL ER_DUP_ENTRY code and errno 1062', () => {
    const byCode = Object.assign(new Error("Duplicate entry 'a@b.c' for key 'user_email_unique'"), {
      code: 'ER_DUP_ENTRY',
      errno: 1062,
    });
    const byErrno = Object.assign(new Error('dup'), { errno: 1062 });
    expect(isUniqueConstraintError(byCode)).toBe(true);
    expect(isUniqueConstraintError(byErrno)).toBe(true);
  });

  it('detects better-sqlite3 coded and message forms', () => {
    const byCode = Object.assign(new Error('UNIQUE constraint failed: user.email'), {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
    });
    const byMessage = new Error('UNIQUE constraint failed: user.email');
    expect(isUniqueConstraintError(byCode)).toBe(true);
    expect(isUniqueConstraintError(byMessage)).toBe(true);
  });

  it('does not match unrelated driver errors', () => {
    expect(isUniqueConstraintError(new Error('SQLITE_BUSY: database is locked'))).toBe(false);
    expect(isUniqueConstraintError(Object.assign(new Error('x'), { code: '23503' }))).toBe(false);
    expect(isUniqueConstraintError(null)).toBe(false);
    expect(isUniqueConstraintError('nope')).toBe(false);
  });

  it('recognizes the real driver error from a duplicate e-mail update', async () => {
    // Runs on SQLite locally and on MySQL/PostgreSQL in the CI matrix: the
    // same race must map to a unique-violation on every dialect.
    let ctx: TestContext | null = null;
    try {
      ctx = await createTestContext();
      await ctx.db.db
        .insert(userTable)
        .values({ id: 'u-1', email: 'taken@example.com', name: 'A' });
      await ctx.db.db.insert(userTable).values({ id: 'u-2', email: 'free@example.com', name: 'B' });
      let caught: unknown = null;
      try {
        await ctx.db.db
          .update(userTable)
          .set({ email: 'taken@example.com' })
          .where(eq(userTable.id, 'u-2'));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(isUniqueConstraintError(caught)).toBe(true);
    } finally {
      await ctx?.cleanup();
    }
  });
});
