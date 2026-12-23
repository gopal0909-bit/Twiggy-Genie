import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readSchema } from "../db/seed.ts";
import { createToken, deleteToken, logIn, signUp, userFromToken } from "../lib/auth.ts";
import { checkProfile, saveProfile, toAllergens } from "../lib/profile.ts";

const db = new PGlite();
const password = "a test password";
const good = {
  city: "Pune", address: "1 Test Road", diet: "jain",
  allergens: ["peanut"], budget: 500,
};

before(async () => {
  await db.exec(await readSchema());
});

test("sign up, then log in with the same details", async () => {
  const id = await signUp(db, " Asha@Example.com ", password);
  assert.equal(await logIn(db, "asha@example.com", password), id);
});

test("the password itself is never stored", async () => {
  const { rows } = await db.query<any>("SELECT password_hash FROM users");
  assert.ok(rows.every((row) => !row.password_hash.includes(password)));
});

test("a wrong password and an unknown email give the same message", async () => {
  const same = { message: "Wrong email or password." };
  await assert.rejects(logIn(db, "asha@example.com", "wrong password"), same);
  await assert.rejects(logIn(db, "nobody@example.com", password), same);
});

test("ten wrong passwords block that email for a while, even with the right one", async () => {
  await signUp(db, "target@example.com", password);
  for (let i = 0; i < 10; i++) {
    await assert.rejects(logIn(db, "target@example.com", "a wrong guess"), /Wrong email/);
  }
  await assert.rejects(logIn(db, "Target@example.com", password), /Too many/);
  await logIn(db, "asha@example.com", password); // other accounts are not affected
  await db.query("UPDATE login_failures SET failed_at = now() - interval '16 minutes'");
  await logIn(db, "target@example.com", password);
});

test("refuses a used email, a bad email and a short password", async () => {
  await assert.rejects(signUp(db, "ASHA@example.com", password), /already has an account/);
  await assert.rejects(signUp(db, "not-an-email", password), /valid email/);
  await assert.rejects(signUp(db, "new@example.com", "short"), /8 to 200/);
});

test("a token works until it is deleted or expires, and only its hash is stored", async () => {
  const id = await signUp(db, "token@example.com", password);
  const token = await createToken(db, id);
  assert.equal((await userFromToken(db, token))?.id, id);
  const { rows } = await db.query<any>("SELECT token_hash FROM access_tokens");
  assert.ok(rows.every((row) => row.token_hash !== token));
  await deleteToken(db, token);
  assert.equal(await userFromToken(db, token), null);

  const old = await createToken(db, id);
  await db.query("UPDATE access_tokens SET expires_at = now() - interval '1 second'");
  assert.equal(await userFromToken(db, old), null);
});

test("saving a profile changes only that user", async () => {
  const first = await signUp(db, "first@example.com", password);
  const second = await signUp(db, "second@example.com", password);
  await saveProfile(db, first, checkProfile(good));
  const saved = await userFromToken(db, await createToken(db, first));
  assert.equal(saved?.diet, "jain");
  assert.equal(saved?.budget, 500);
  assert.deepEqual(saved?.allergens, ["peanut"]);
  assert.equal((await userFromToken(db, await createToken(db, second)))?.city, null);
});

test("understands common allergen names and refuses unknown ones", () => {
  assert.deepEqual(toAllergens(["Peanuts", "tree nuts", "Eggs"]), ["egg", "peanut", "tree_nut"]);
  assert.deepEqual(toAllergens(["nuts"]), ["peanut", "tree_nut"]);
  assert.throws(() => toAllergens(["kryptonite"]), /don't know the allergen/);
});

test("refuses a bad profile", () => {
  assert.throws(() => checkProfile({ ...good, city: "Paris" }), /city/);
  assert.throws(() => checkProfile({ ...good, address: "  " }), /address/);
  assert.throws(() => checkProfile({ ...good, diet: "keto" }), /diet/);
  assert.throws(() => checkProfile({ ...good, budget: -5 }), /Budget/);
  assert.throws(() => checkProfile({ ...good, budget: NaN }), /Budget/);
});
