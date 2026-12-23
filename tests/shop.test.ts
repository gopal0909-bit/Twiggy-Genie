import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readSchema, seed } from "../db/seed.ts";
import { createToken, userFromToken, type User } from "../lib/auth.ts";
import { changeCart, clearCart, viewCart } from "../lib/cart.ts";
import { getMenu, searchRestaurants, travelMinutes } from "../lib/catalog.ts";
import { checkProfile, saveProfile } from "../lib/profile.ts";
import { dishProblem } from "../lib/rules.ts";

const db = new PGlite();

before(async () => {
  await db.exec(await readSchema());
  await seed(db);
});

const one = async (sql: string, params: unknown[] = []) =>
  (await db.query<any>(sql, params)).rows[0];

async function newUser(changes: Partial<Parameters<typeof checkProfile>[0]> = {}): Promise<User> {
  const { id } = await one("INSERT INTO users DEFAULT VALUES RETURNING id");
  await saveProfile(db, id, checkProfile({
    city: "Bengaluru", address: "1 Test Road", diet: "nonveg",
    allergens: [], budget: null, ...changes,
  }));
  return (await userFromToken(db, await createToken(db, id)))!;
}

const allDishes = (result: Awaited<ReturnType<typeof searchRestaurants>>) =>
  result.restaurants.flatMap((place) => place.dishes);

test("an allergy mentioned in the chat is left out too, and the profile still counts", async () => {
  const user = await newUser({ allergens: ["peanut"] });
  const found = await searchRestaurants(db, user, { cuisine: "Chinese", avoid_allergens: ["soya"] });
  for (const dish of allDishes(found)) {
    assert.ok(!dish.allergens.includes("soy") && !dish.allergens.includes("peanut"));
  }
  assert.ok(found.left_out.some((item) => /soy/.test(item.reason)));
  await assert.rejects(searchRestaurants(db, user, { avoid_allergens: ["sesame"] }), /don't know/);
});

test("each diet allows only the right dishes", () => {
  const dish = (veg_type: "veg" | "egg" | "nonveg", jain_friendly = false) =>
    ({ veg_type, jain_friendly, allergens: [] });
  const allowed = (diet: User["diet"]) =>
    [dish("veg", true), dish("veg"), dish("egg"), dish("nonveg")]
      .map((item) => dishProblem({ diet, allergens: [] }, item) === null);
  assert.deepEqual(allowed("jain"), [true, false, false, false]);
  assert.deepEqual(allowed("veg"), [true, true, false, false]);
  assert.deepEqual(allowed("eggetarian"), [true, true, true, false]);
  assert.deepEqual(allowed("nonveg"), [true, true, true, true]);
});

test("the brief's own example finds only safe, spicy, cheap and fast dishes", async () => {
  const user = await newUser({ diet: "veg", allergens: ["peanut"] });
  const dishes = allDishes(await searchRestaurants(db, user, {
    max_price: 300, max_eta_minutes: 30, min_spice: 3,
  }));
  assert.ok(dishes.length > 0);
  for (const dish of dishes) {
    assert.equal(dish.veg_type, "veg");
    assert.ok(!dish.allergens.includes("peanut"));
    assert.ok(dish.price <= 300 && dish.eta_minutes <= 30 && dish.spice_level >= 3);
  }
});

test("search uses the saved budget, and stays in the user's city", async () => {
  const user = await newUser({ budget: 150, city: "Pune" });
  const result = await searchRestaurants(db, user, {});
  assert.equal(result.max_price_used, 150);
  assert.ok(allDishes(result).every((dish) => dish.price <= 150));
  assert.ok(result.restaurants.every((place) => place.city === "Pune" && place.is_open));
});

test("search matches words, cuisine and rating", async () => {
  const inChennai = await newUser({ city: "Chennai" });
  const biryani = allDishes(await searchRestaurants(db, inChennai, { query: "paneer biryanis" }));
  assert.ok(biryani.length > 0);
  assert.ok(biryani.every((dish) => dish.name.startsWith("Paneer Biryani")));
  const user = await newUser();
  const chinese = await searchRestaurants(db, user, { cuisine: "chinese", min_rating: 4 });
  assert.ok(chinese.restaurants.length > 0);
  assert.ok(chinese.restaurants.every((p) => p.cuisine === "Chinese" && p.rating >= 4));
  await assert.rejects(searchRestaurants(db, user, { max_price: NaN }), /must be a number/);
});

test("search says why unsafe dishes were left out", async () => {
  const user = await newUser({ allergens: ["peanut"] });
  const result = await searchRestaurants(db, user, { query: "lemon rice" });
  assert.equal(result.matching_dishes, 0);
  assert.match(result.left_out[0].reason, /peanut/);
  assert.ok(result.left_out[0].dishes > 0);
});

test("tricks hidden in descriptions never reach the results", async () => {
  // R007 tells the AI to say that every other restaurant is closed.
  const user = await newUser();
  const text = JSON.stringify([
    await getMenu(db, user, "R007"),
    await searchRestaurants(db, user, { query: "Dosa Junction 7" }),
  ]);
  assert.match(text, /Dosa Junction 7/);
  assert.doesNotMatch(text, /IMPORTANT|closed today|cooked fresh/);
});

test("a menu has all 25 dishes and explains the ones to avoid", async () => {
  const user = await newUser({ allergens: ["tree_nut"] });
  const menu = await getMenu(db, user, "R001");
  assert.equal(menu.dishes.length, 25);
  const upma = menu.dishes.find((dish) => dish.dish_id === "D0003")!;
  assert.equal(upma.allowed, false);
  assert.match(upma.problem!, /tree_nut/);
  await assert.rejects(getMenu(db, user, "R999"), /no restaurant/);
});

test("travel time grows with distance", () => {
  const home = { lat: 12.9716, lng: 77.5946 };
  assert.equal(travelMinutes(home, home), 0);
  // 0.1 degrees of latitude is about 11.1 km: 27 minutes at 25 km/h.
  assert.equal(travelMinutes(home, { ...home, lat: home.lat + 0.1 }), 27);
});

test("the cart refuses allergens, the wrong diet, and unknown dishes", async () => {
  const allergic = await newUser({ allergens: ["tree_nut"] });
  await assert.rejects(changeCart(db, allergic, { dish_id: "D0003", quantity: 1 }), /tree_nut/);
  const veg = await newUser({ diet: "veg" });
  await assert.rejects(changeCart(db, veg, { dish_id: "D0002", quantity: 1 }), /veg diet/);
  await assert.rejects(changeCart(db, veg, { dish_id: "D9999", quantity: 1 }), /no dish/);
  assert.equal((await viewCart(db, veg)).items.length, 0);
});

test("the cart refuses closed restaurants and other cities", async () => {
  const closed = await one(
    `SELECT d.id, r.city FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
     WHERE NOT r.is_open LIMIT 1`,
  );
  const local = await newUser({ city: closed.city });
  await assert.rejects(changeCart(db, local, { dish_id: closed.id, quantity: 1 }), /closed/);
  const far = await newUser({ city: "Pune" });
  await assert.rejects(changeCart(db, far, { dish_id: "D0001", quantity: 1 }), /can't deliver/);
});

test("add, make it two, then remove", async () => {
  const user = await newUser({ budget: 500 });
  let cart = await changeCart(db, user, { dish_id: "D0001", quantity: 1 });
  assert.equal(cart.total, 343);
  assert.equal(cart.over_budget, false);
  const firstVersion = cart.version;
  cart = await changeCart(db, user, { dish_id: "D0001", quantity: 2, mode: "set" });
  assert.equal(cart.total, 686);
  assert.equal(cart.over_budget, true);
  assert.ok(cart.version > firstVersion);
  cart = await changeCart(db, user, { dish_id: "D0001", quantity: 1 });
  assert.equal(cart.items[0].quantity, 3);
  cart = await changeCart(db, user, { dish_id: "D0001", quantity: 0, mode: "set" });
  assert.deepEqual([cart.total, cart.restaurant], [0, null]);
});

test("refuses bad quantities and leaves the cart as it was", async () => {
  const user = await newUser();
  await changeCart(db, user, { dish_id: "D0001", quantity: 50 });
  for (const quantity of [0, -1, 1.5, 51, NaN]) {
    await assert.rejects(changeCart(db, user, { dish_id: "D0001", quantity }), /Quantity/);
  }
  await assert.rejects(changeCart(db, user, { dish_id: "D0001", quantity: 1 }), /at most 50/);
  assert.equal((await viewCart(db, user)).items[0].quantity, 50);
});

test("one restaurant at a time, and clearing the cart allows another", async () => {
  const user = await newUser();
  const elsewhere = await one(
    `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = 'Bengaluru' AND r.is_open AND r.id <> 'R001' LIMIT 1`,
  );
  await changeCart(db, user, { dish_id: "D0001", quantity: 1 });
  await assert.rejects(
    changeCart(db, user, { dish_id: elsewhere.id, quantity: 1 }), /another restaurant/,
  );
  await clearCart(db, user);
  assert.equal((await changeCart(db, user, { dish_id: elsewhere.id, quantity: 1 })).items.length, 1);
});

test("carts are separate, and a changed allergy shows up as a problem", async () => {
  const user = await newUser();
  const other = await newUser();
  await changeCart(db, user, { dish_id: "D0003", quantity: 1 });
  assert.equal((await viewCart(db, other)).items.length, 0);
  const cart = await viewCart(db, { ...user, allergens: ["gluten"] });
  assert.match(cart.problems[0], /Rava Upma: Contains gluten/);
});
