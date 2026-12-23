// Runs a throwaway Postgres on this computer, already filled with the contest
// data, so you can try the website without touching the hosted database.
// Everything in it is lost when it stops. Run with: npm run db:local
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { readSchema, seed } from "../db/seed.ts";

const db = await PGlite.create();
await db.exec(await readSchema());
await seed(db);
const server = new PGLiteSocketServer({ db, port: 5433, maxConnections: 10 });
await server.start();
console.log("Ready: postgresql://postgres@127.0.0.1:5433/postgres");
