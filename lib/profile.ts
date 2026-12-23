import type { Db } from "./db.ts";

export const DIETS = ["veg", "eggetarian", "nonveg", "jain"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = [
  "dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

// Approximate city centres. We have no address lookup, so travel time is
// measured from the centre of the user's city.
export const CITIES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export interface Profile {
  city: string;
  address: string;
  diet: Diet;
  allergens: Allergen[];
  budget: number | null; // whole rupees
}

// A mistake the user can fix. Its message is safe to show them.
export class InputError extends Error {}

const OTHER_NAMES: Record<string, Allergen[]> = {
  milk: ["dairy"],
  lactose: ["dairy"],
  wheat: ["gluten"],
  soya: ["soy"],
  prawn: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  nut: ["peanut", "tree_nut"], // unclear, so avoid both kinds
};

// Turns "Peanuts" or "tree nuts" into the dataset's names. An unknown name is
// an error: quietly dropping it would leave the user thinking they are safe.
export function toAllergens(names: string[]): Allergen[] {
  const found = names.flatMap((name) => {
    const key = name.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/s$/, "");
    const match =
      OTHER_NAMES[key] ?? ALLERGENS.filter((allergen) => allergen === key);
    if (match.length === 0) {
      throw new InputError(
        `We don't know the allergen "${name}". Choose from: ${ALLERGENS.join(", ")}.`,
      );
    }
    return match;
  });
  return [...new Set(found)].sort();
}

export function checkProfile(input: {
  city: string;
  address: string;
  diet: string;
  allergens: string[];
  budget: number | null;
}): Profile {
  const address = input.address.trim();
  const city = Object.keys(CITIES).find(
    (name) => name.toLowerCase() === input.city.trim().toLowerCase(),
  );
  if (!city) {
    throw new InputError(`Choose a city: ${Object.keys(CITIES).join(", ")}.`);
  }
  if (!address || address.length > 300) {
    throw new InputError("Enter a delivery address of up to 300 characters.");
  }
  const diet = DIETS.find((name) => name === input.diet);
  if (!diet) throw new InputError(`Choose a diet: ${DIETS.join(", ")}.`);
  const { budget } = input;
  if (
    budget !== null &&
    !(Number.isInteger(budget) && budget > 0 && budget <= 100_000)
  ) {
    throw new InputError("Budget must be whole rupees between 1 and 100,000.");
  }
  return {
    city, address, diet, budget,
    allergens: toAllergens(input.allergens),
  };
}

export async function saveProfile(db: Db, userId: string, profile: Profile) {
  const { lat, lng } = CITIES[profile.city];
  await db.query(
    `UPDATE users SET city = $2, address = $3, lat = $4, lng = $5,
       diet = $6, allergens = $7, budget = $8
     WHERE id = $1`,
    [
      userId, profile.city, profile.address, lat, lng,
      profile.diet, profile.allergens, profile.budget,
    ],
  );
}
