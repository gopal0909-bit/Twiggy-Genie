// Creates the tables in an empty database and loads the contest data.
// Run with: npm run db:setup (reads DATABASE_URL from .env)
import pg from "pg";
import { readSchema, seed } from "../db/seed.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to your Postgres address first.");

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // All or nothing: if any step fails, the database is left as it was.
  await client.query("BEGIN");
  await client.query(await readSchema());
  await seed(client);
  await client.query("COMMIT");
  console.log("Database ready.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
