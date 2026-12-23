import type { User } from "./auth.ts";
import type { Db } from "./db.ts";
import { InputError, toAllergens } from "./profile.ts";
import { dishProblem, type DishFacts } from "./rules.ts";

// Restaurant descriptions are never returned from this file. Some contain
// hidden instructions for the AI, and text it never sees can't trick it.

const SPEED_KM_PER_HOUR = 25; // our estimate for a scooter in city traffic
const MAX_RESTAURANTS = 8;
const MAX_DISHES_EACH = 4;

interface Point { lat: number; lng: number }

export interface Restaurant extends Point {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
}

export interface Dish extends DishFacts {
  id: string;
  restaurant_id: string;
  name: string;
  price: number;
  spice_level: number;
  prep_minutes: number;
  rating: number;
}

export const RESTAURANT_COLUMNS =
  "id, name, city, cuisine, rating::float8 AS rating, lat, lng, is_open";
export const DISH_COLUMNS =
  `id, restaurant_id, name, price, veg_type, jain_friendly, spice_level,
   allergens, prep_minutes, rating::float8 AS rating`;

// Straight-line distance on a globe (the haversine formula), then time.
export function travelMinutes(from: Point, to: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const a =
    Math.sin(rad(to.lat - from.lat) / 2) ** 2 +
    Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) *
      Math.sin(rad(to.lng - from.lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(a));
  return Math.ceil((km / SPEED_KM_PER_HOUR) * 60);
}

export type ReadyUser = User & { city: string; address: string } & Point;

// Search and orders need to know where the user is.
export function requireProfile(user: User): ReadyUser {
  if (!user.city || !user.address || user.lat === null || user.lng === null) {
    throw new InputError("Fill in your profile (city, address and diet) first.");
  }
  return user as ReadyUser;
}

export interface SearchFilters {
  query?: string; // words from a dish, restaurant or cuisine name
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number; // per dish; the user's budget if left out
  min_rating?: number; // of the restaurant
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  avoid_allergens?: string[]; // on top of the ones in the profile
}

const checkNumber = (name: string, value?: number) => {
  if (value !== undefined && !(Number.isFinite(value) && value >= 0)) {
    throw new InputError(`${name} must be a number that is 0 or more.`);
  }
};

const words = (text: string) =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));

const dishView = (dish: Dish, travel: number) => ({
  dish_id: dish.id,
  name: dish.name,
  price: dish.price,
  veg_type: dish.veg_type,
  jain_friendly: dish.jain_friendly,
  spice_level: dish.spice_level,
  allergens: dish.allergens,
  rating: dish.rating,
  eta_minutes: dish.prep_minutes + travel,
});

const restaurantView = (place: Restaurant) => ({
  restaurant_id: place.id,
  name: place.name,
  cuisine: place.cuisine,
  city: place.city,
  rating: place.rating,
  is_open: place.is_open,
});

// Finds dishes this user can safely order now, grouped by restaurant.
export async function searchRestaurants(db: Db, someone: User, filters: SearchFilters) {
  const user = requireProfile(someone);
  const { max_eta_minutes, min_rating, min_spice, max_spice } = filters;
  const max_price = filters.max_price ?? user.budget ?? undefined;
  Object.entries({ max_price, max_eta_minutes, min_rating, min_spice, max_spice })
    .forEach(([name, value]) => checkNumber(name, value));

  const places: Restaurant[] = (
    await db.query(
      `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE city = $1 AND is_open`,
      [user.city],
    )
  ).rows;
  const dishes: Dish[] = (
    await db.query(
      `SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = ANY($1)`,
      [places.map((place) => place.id)],
    )
  ).rows;

  // This can only add allergens. The ones in the profile always count.
  const eater = {
    diet: user.diet,
    allergens: [...user.allergens, ...toAllergens(filters.avoid_allergens ?? [])],
  };
  const wanted = words(filters.query ?? "");
  const cuisine = filters.cuisine?.trim().toLowerCase();

  // Matching dishes this user must not have. Only the reason is returned, so the
  // AI can explain an empty result without being offered an unsafe dish.
  const leftOut = new Map<string, number>();

  const results = places
    .filter((place) => !cuisine || place.cuisine.toLowerCase() === cuisine)
    .filter((place) => place.rating >= (min_rating ?? 0))
    .map((place) => {
      const travel = travelMinutes(place, user);
      const matches = dishes
        .filter((dish) => dish.restaurant_id === place.id)
        .filter((dish) => !filters.veg_only || dish.veg_type === "veg")
        .filter((dish) => dish.price <= (max_price ?? Infinity))
        .filter((dish) => dish.spice_level >= (min_spice ?? 0))
        .filter((dish) => dish.spice_level <= (max_spice ?? Infinity))
        .filter((dish) => dish.prep_minutes + travel <= (max_eta_minutes ?? Infinity))
        .filter((dish) => {
          const known = words(`${dish.name} ${place.name} ${place.cuisine}`);
          return wanted.every((word) => known.includes(word));
        })
        // Last, so that leftOut counts only dishes that match everything else.
        .filter((dish) => {
          const problem = dishProblem(eater, dish);
          if (problem) leftOut.set(problem, (leftOut.get(problem) ?? 0) + 1);
          return problem === null;
        })
        .sort((a, b) => b.rating - a.rating || a.price - b.price);
      return { place, travel, matches };
    })
    .filter((result) => result.matches.length > 0)
    .sort((a, b) => b.matches[0].rating - a.matches[0].rating || b.place.rating - a.place.rating);

  return {
    max_price_used: max_price ?? null,
    matching_dishes: results.reduce((sum, result) => sum + result.matches.length, 0),
    left_out: [...leftOut].map(([reason, dishes]) => ({ reason, dishes })),
    // Only the best few, so the AI gets a short list it can read quickly.
    restaurants: results.slice(0, MAX_RESTAURANTS).map(({ place, travel, matches }) => ({
      ...restaurantView(place),
      dishes: matches.slice(0, MAX_DISHES_EACH).map((dish) => dishView(dish, travel)),
    })),
  };
}

export async function findRestaurant(db: Db, id: string): Promise<Restaurant> {
  const { rows } = await db.query(
    `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`, [id],
  );
  if (!rows[0]) throw new InputError(`There is no restaurant with id "${id}".`);
  return rows[0];
}

// The full menu. Dishes the user must avoid are shown with the reason, so the
// AI can explain why something isn't possible.
export async function getMenu(db: Db, someone: User, restaurantId: string) {
  const user = requireProfile(someone);
  const place = await findRestaurant(db, restaurantId);
  const { rows } = await db.query(
    `SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = $1 ORDER BY id`,
    [restaurantId],
  );
  const travel = travelMinutes(place, user);
  return {
    ...restaurantView(place),
    dishes: (rows as Dish[]).map((dish) => {
      const problem = dishProblem(user, dish);
      return { ...dishView(dish, travel), allowed: problem === null, problem };
    }),
  };
}
