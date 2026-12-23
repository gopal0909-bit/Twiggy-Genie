import pg from "pg";

// The one method we need, so the same code works with a real Postgres (pg)
// and the small in-memory Postgres used by the tests (PGlite).
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

// The development server reloads files often. Keeping the pool on globalThis
// stops each reload from opening more connections.
const store = globalThis as unknown as { twiggyPool?: pg.Pool };

export function getDb(): pg.Pool {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  return (store.twiggyPool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
  }));
}
