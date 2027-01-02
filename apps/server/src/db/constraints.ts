/**
 * Driver-agnostic constraint-violation detection.
 *
 * The same "duplicate e-mail" race surfaces as different errors per dialect:
 * PostgreSQL SQLSTATE 23505 (node-postgres `code`), MySQL ER_DUP_ENTRY 1062
 * (mysql2 `code`/`errno`), SQLite `SQLITE_CONSTRAINT_UNIQUE` (better-sqlite3).
 * Message matching (`user.email`) only ever worked on SQLite, because MySQL
 * names the constraint `user_email_unique` and PostgreSQL reports the code.
 */
interface DriverErrorFields {
  code?: unknown;
  errno?: unknown;
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const fields = error as Error & DriverErrorFields;
  // PostgreSQL: SQLSTATE 23505 (unique_violation).
  if (fields.code === '23505') {
    return true;
  }
  // MySQL: ER_DUP_ENTRY 1062 (mysql2 sets both `code` and `errno`).
  if (fields.code === 'ER_DUP_ENTRY' || fields.errno === 1062) {
    return true;
  }
  // SQLite (better-sqlite3): coded SqliteError or the classic message form.
  if (
    fields.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    error.message.includes('UNIQUE constraint failed')
  ) {
    return true;
  }
  return false;
}
