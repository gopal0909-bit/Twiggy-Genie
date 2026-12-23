import pg from "pg";

// The two methods we need. The in-memory Postgres used by the tests (PGlite)
// already has both, so the same code runs against it and a real Postgres.
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}
export interface Database extends Db {
  // Runs several queries as one step: all of them are saved, or none.
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}

// The development server reloads files often. Keeping the pool on globalThis
// stops each reload from opening more connections.
const store = globalThis as unknown as { twiggyPool?: pg.Pool };

function getPool(): pg.Pool {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  if (!store.twiggyPool) {
    store.twiggyPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
    // The database closes connections that are not in use. Without this line, that
    // would stop the whole app. The pool opens a new connection when it needs one.
    store.twiggyPool.on("error", (error) => console.warn("Database connection closed:", error.message));
  }
  return store.twiggyPool;
}

export function getDb(): Database {
  const pool = getPool();
  return {
    query: (sql, params) => pool.query(sql, params),
    async transaction(work) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        // If even this fails, the connection is lost: don't use it again.
        await client.query("ROLLBACK").catch(() => { broken = true; });
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}
