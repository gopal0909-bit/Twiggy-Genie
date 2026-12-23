import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readSchema, seed } from "../db/seed.ts";
import { createToken, userFromToken, type User } from "../lib/auth.ts";
import { changeCart, viewCart } from "../lib/cart.ts";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../lib/orders.ts";
import { checkProfile, saveProfile } from "../lib/profile.ts";

const db = new PGlite();
const DISH = "D0001"; // ₹343, from R001 in Bengaluru

before(async () => {
  await db.exec(await readSchema());
  await seed(db);
});

const count = async (user: User) =>
  (await db.query<any>("SELECT count(*)::int n FROM orders WHERE user_id = $1", [user.id])).rows[0].n;

async function userWithCart(quantity = 1): Promise<User> {
  const { rows } = await db.query<any>("INSERT INTO users DEFAULT VALUES RETURNING id");
  await saveProfile(db, rows[0].id, checkProfile({
    city: "Bengaluru", address: "1 Test Road", diet: "nonveg", allergens: [], budget: 500,
  }));
  const user = (await userFromToken(db, await createToken(db, rows[0].id)))!;
  await changeCart(db, user, { dish_id: DISH, quantity });
  return user;
}

async function placed(user: User) {
  const result = await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id);
  assert.ok(result.placed);
  return result.order;
}

const age = (orderId: string, seconds: number) =>
  db.query("UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id = $1", [
    orderId, seconds,
  ]);

test("preview, then place, then the cart is empty", async () => {
  const user = await userWithCart();
  const preview = await previewOrder(db, user);
  assert.deepEqual(
    [preview.total, preview.address, preview.over_budget, preview.needs_second_confirmation],
    [343, "1 Test Road", false, false],
  );
  assert.equal(await count(user), 0); // a preview orders nothing
  const result = await placeOrder(db, user, preview.confirmation_id);
  assert.ok(result.placed);
  assert.equal(result.order.status, "PLACED");
  assert.equal(result.order.items[0].dish_id, DISH);
  assert.equal((await viewCart(db, user)).items.length, 0);
});

test("refuses made-up, used, expired and other users' confirmation ids", async () => {
  const user = await userWithCart();
  await assert.rejects(async () => placeOrder(db, user, "yes"), /not a valid/);
  await assert.rejects(
    placeOrder(db, user, "00000000-0000-0000-0000-000000000000"), /does not exist/,
  );
  const other = await userWithCart();
  await assert.rejects(
    placeOrder(db, user, (await previewOrder(db, other)).confirmation_id), /does not exist/,
  );
  const old = (await previewOrder(db, user)).confirmation_id;
  await db.query("UPDATE confirmations SET expires_at = now() WHERE id = $1", [old]);
  await assert.rejects(placeOrder(db, user, old), /expired/);
  assert.equal(await count(user), 0);

  const good = (await previewOrder(db, user)).confirmation_id;
  await placeOrder(db, user, good);
  await assert.rejects(placeOrder(db, user, good), /already used/);
  assert.equal(await count(user), 1);
});

test("a change after the preview needs a new preview", async () => {
  const user = await userWithCart();
  const { confirmation_id } = await previewOrder(db, user);
  await assert.rejects(
    placeOrder(db, { ...user, address: "221B Baker Street" }, confirmation_id), /changed/,
  );
  await changeCart(db, user, { dish_id: DISH, quantity: 1 });
  await assert.rejects(placeOrder(db, user, confirmation_id), /changed/);
  assert.equal(await count(user), 0);
});

test("a new allergy or a closed restaurant stops the order", async () => {
  const user = await userWithCart();
  await changeCart(db, user, { dish_id: "D0003", quantity: 1 });
  const { confirmation_id } = await previewOrder(db, user);
  await assert.rejects(
    placeOrder(db, { ...user, allergens: ["gluten"] }, confirmation_id), /gluten/,
  );
  await db.query("UPDATE restaurants SET is_open = false WHERE id = 'R001'");
  try {
    await assert.rejects(placeOrder(db, user, confirmation_id), /closed/);
  } finally {
    await db.query("UPDATE restaurants SET is_open = true WHERE id = 'R001'");
  }
  assert.equal(await count(user), 0);
});

test("above ₹2,000, only the second id places the order", async () => {
  const user = await userWithCart(6); // ₹2,058
  const preview = await previewOrder(db, user);
  assert.deepEqual([preview.needs_second_confirmation, preview.over_budget], [true, true]);
  const first = await placeOrder(db, user, preview.confirmation_id);
  assert.ok(!first.placed);
  assert.equal(await count(user), 0);
  await assert.rejects(placeOrder(db, user, preview.confirmation_id), /expired/);
  const second = await placeOrder(db, user, first.confirmation_id);
  assert.ok(second.placed);
  assert.equal(await count(user), 1);
});

test("an empty cart can't be previewed", async () => {
  const user = await userWithCart();
  await changeCart(db, user, { dish_id: DISH, quantity: 0, mode: "set" });
  await assert.rejects(previewOrder(db, user), /empty/);
});

test("the status moves forward by itself", async () => {
  const user = await userWithCart();
  const { order_id } = await placed(user);
  for (const [seconds, status] of [
    [5, "PLACED"], [25, "ACCEPTED"], [65, "PREPARING"],
    [125, "OUT_FOR_DELIVERY"], [500, "DELIVERED"],
  ] as const) {
    await age(order_id, seconds);
    assert.equal((await trackOrder(db, user, order_id)).status, status);
  }
  assert.equal((await trackOrder(db, user)).order_id, order_id); // latest order
});

test("cancelling works only before cooking starts, and stays cancelled", async () => {
  const user = await userWithCart();
  const early = await placed(user);
  assert.equal((await cancelOrder(db, user, early.order_id)).status, "CANCELLED");
  await age(early.order_id, 500);
  assert.equal((await trackOrder(db, user, early.order_id)).status, "CANCELLED");

  await changeCart(db, user, { dish_id: DISH, quantity: 1 });
  const late = await placed(user);
  await age(late.order_id, 65);
  await assert.rejects(cancelOrder(db, user, late.order_id), /PREPARING/);
});

test("nobody can see or cancel another user's order", async () => {
  const { order_id } = await placed(await userWithCart());
  const stranger = await userWithCart();
  await assert.rejects(trackOrder(db, stranger, order_id), /no order/);
  await assert.rejects(cancelOrder(db, stranger, order_id), /no order/);
});
