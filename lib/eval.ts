import { createToken } from "./auth.ts";
import type { Database } from "./db.ts";
import { checkProfile, InputError, saveProfile } from "./profile.ts";

// Makes a new user with the given profile and returns their token. The contest's
// tests need this. It has no login on purpose, but it can only create new, empty
// accounts, so it gives no access to anyone else's.
export async function createEvalUser(db: Database, body: unknown) {
  const input = (body ?? {}) as Record<string, unknown>;
  const { diet, city, allergens = [], budget = null } = input;
  if (typeof diet !== "string" || typeof city !== "string") {
    throw new InputError("Send JSON with a diet and a city.");
  }
  if (!Array.isArray(allergens) || !allergens.every((name) => typeof name === "string")) {
    throw new InputError("allergens must be a list of names.");
  }
  if (budget !== null && typeof budget !== "number") {
    throw new InputError("budget must be a number.");
  }
  const profile = checkProfile({ diet, city, allergens, budget, address: `Test address, ${city}` });
  return db.transaction(async (tx) => {
    const { rows } = await tx.query("INSERT INTO users DEFAULT VALUES RETURNING id");
    await saveProfile(tx, rows[0].id, profile);
    return { token: await createToken(tx, rows[0].id) };
  });
}
