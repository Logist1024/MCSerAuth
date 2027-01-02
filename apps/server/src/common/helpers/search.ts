import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * Case-insensitive substring match that behaves the same on SQLite, MySQL and
 * PostgreSQL.
 *
 * PostgreSQL's `LIKE` is case-sensitive while SQLite and MySQL default
 * collations are case-insensitive. Lowercasing both sides keeps search results
 * identical across dialects (at the cost of not using a plain index, which a
 * leading-wildcard search could not use anyway).
 *
 * `%`, `_` and `\` in the term are escaped and matched with an explicit
 * `ESCAPE '\'` so a user typing "50%" gets a literal match instead of a
 * wildcard — same behaviour as the forum search (forum.service.ts).
 */
export function containsIgnoreCase(column: SQLWrapper, term: string): SQL {
  const escaped = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return sql`lower(${column}) like ${`%${escaped.toLowerCase()}%`} escape ${'\\'}`;
}
