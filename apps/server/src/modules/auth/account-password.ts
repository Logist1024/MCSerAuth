import argon2 from 'argon2';
import { and, eq } from 'drizzle-orm';
import type { DbService } from '../../db/db.service.js';
import { account as accountTable } from '../../db/schema/index.js';
/**
 * Shared credential-password verification for anything that must re-prove the
 * account password outside better-auth's own endpoints (email change,
 * Yggdrasil authenticate). better-auth holds the argon2id hash produced by our
 * custom hasher in the `credential` provider account row.
 */

// Memoized argon2id hash with the same parameters as the account hasher (npm
// defaults: m=65536, t=3, p=4), generated on first use. Verifying an unknown
// account burns one verify round so response time does not reveal whether the
// e-mail exists.
let dummyHash: Promise<string> | null = null;

/** Runs one full argon2 verification against a fixed dummy hash. */
export async function burnPasswordVerification(password: string): Promise<void> {
  dummyHash ??= argon2.hash('mcserauth-timing-equalizer', { type: argon2.argon2id });
  try {
    await argon2.verify(await dummyHash, password);
  } catch {
    // Verification of a well-formed dummy hash cannot fail for input reasons;
    // swallow regardless so timing equalization never fails a request.
  }
}

export async function findCredentialAccount(
  db: DbService,
  userId: string,
): Promise<{
  id: string;
  passwordHash: string;
} | null> {
  const row = (
    await db.db
      .select({ id: accountTable.id, password: accountTable.password })
      .from(accountTable)
      .where(and(eq(accountTable.userId, userId), eq(accountTable.providerId, 'credential')))
  )[0];
  if (!row?.password) {
    return null;
  }
  return { id: row.id, passwordHash: row.password };
}
export async function verifyAccountPassword(
  db: DbService,
  userId: string,
  password: string,
): Promise<boolean> {
  const account = await findCredentialAccount(db, userId);
  if (!account) {
    // No credential row: burn the same argon2 round the success path would
    // spend, then fail — otherwise "no account" would answer ~60ms faster.
    await burnPasswordVerification(password);
    return false;
  }
  try {
    return await argon2.verify(account.passwordHash, password);
  } catch {
    return false;
  }
}
