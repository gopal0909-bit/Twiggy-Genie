import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readSchema, seed } from "../db/seed.ts";

const db = new PGlite();
let user = "";
let other = "";

const one = async (sql: string, params: unknown[] = []) =>
  (await db.query<any>(sql, params)).rows[0];

const newUser = async () =>
  (await one("INSERT INTO users DEFAULT VALUES RETURNING id")).id as string;

const newConfirmation = async (owner: string, total: number) =>
  (
    await one(
      `INSERT INTO confirmations (user_id, cart_version, total, address, expires_at)
       VALUES ($1, 1, $2, 'Test address', now() + interval '10 minutes')
       RETURNING id`,
      [owner, total],
    )
  ).id as string;

const newOrder = (owner: string, confirmation: string) =>
  db.query(
    `INSERT INTO orders
       (user_id, restaurant_id, confirmation_id, total, address, eta_minutes)
     VALUES ($1, 'R001', $2, 343, 'Test address', 30)`,
    [owner, confirmation],
  );

before(async () => {
  await db.exec(await readSchema());
  await seed(db);
  user = await newUser();
  other = await newUser();
});

test("loads all 120 restaurants and 3,000 dishes", async () => {
  assert.equal((await one("SELECT count(*)::int n FROM restaurants")).n, 120);
  assert.equal((await one("SELECT count(*)::int n FROM dishes")).n, 3000);
  assert.equal(
    (await one("SELECT count(*)::int n FROM restaurants WHERE NOT is_open")).n,
    9,
  );
});

test("keeps dish details exactly as given", async () => {
  const dish = await one("SELECT * FROM dishes WHERE id = 'D0003'");
  assert.equal(dish.restaurant_id, "R001");
  assert.equal(dish.price, 343);
  assert.deepEqual(dish.allergens, ["gluten", "tree_nut"]);
});

test("refuses an allergen name it does not know", async () => {
  await assert.rejects(
    db.query("UPDATE dishes SET allergens = '{peanutt}' WHERE id = 'D0001'"),
    /check constraint/,
  );
});

test("an order needs a confirmation that exists", async () => {
  await assert.rejects(
    newOrder(user, "00000000-0000-0000-0000-000000000000"),
    /foreign key/,
  );
});

test("an order cannot use another user's confirmation", async () => {
  await assert.rejects(
    newOrder(user, await newConfirmation(other, 343)),
    /foreign key/,
  );
});

test("one confirmation makes at most one order", async () => {
  const id = await newConfirmation(user, 343);
  await newOrder(user, id);
  await assert.rejects(newOrder(user, id), /unique constraint/);
});

test("above 2,000 rupees a confirmation needs a second yes", async () => {
  const use = "UPDATE confirmations SET used_at = now() WHERE id = $1";
  await db.query(use, [await newConfirmation(user, 2000)]);
  const big = await newConfirmation(user, 2001);
  await assert.rejects(db.query(use, [big]), /check constraint/);
  await db.query("UPDATE confirmations SET second_yes_at = now() WHERE id = $1", [big]);
  await db.query(use, [big]);
});
