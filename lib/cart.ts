import type { User } from "./auth.ts";
import {
  DISH_COLUMNS, findRestaurant, requireProfile, travelMinutes,
  type Dish, type Restaurant,
} from "./catalog.ts";
import type { Database, Db } from "./db.ts";
import { InputError } from "./profile.ts";
import { dishProblem } from "./rules.ts";

const MAX_QUANTITY = 50;

// Why this restaurant can't deliver to this user now, or null if it can.
export function restaurantProblem(user: User, place: Restaurant): string | null {
  if (!place.is_open) return `${place.name} is closed and can't take orders.`;
  if (place.city !== user.city) {
    return `${place.name} is in ${place.city} and can't deliver to ${user.city}.`;
  }
  return null;
}

export async function viewCart(db: Db, someone: User) {
  const user = requireProfile(someone);
  const cart = (
    await db.query("SELECT restaurant_id, version FROM carts WHERE user_id = $1", [user.id])
  ).rows[0];
  if (!cart?.restaurant_id) {
    return {
      version: (cart?.version ?? 0) as number,
      restaurant: null, items: [], total: 0,
      eta_minutes: null, over_budget: false, problems: [],
    };
  }
  const place = await findRestaurant(db, cart.restaurant_id);
  const rows: (Dish & { quantity: number })[] = (
    await db.query(
      `SELECT ${DISH_COLUMNS}, quantity
       FROM cart_items JOIN dishes ON dishes.id = cart_items.dish_id
       WHERE user_id = $1 ORDER BY dishes.id`,
      [user.id],
    )
  ).rows;
  const total = rows.reduce((sum, dish) => sum + dish.price * dish.quantity, 0);
  return {
    version: cart.version as number,
    restaurant: { restaurant_id: place.id, name: place.name },
    items: rows.map((dish) => ({
      dish_id: dish.id,
      name: dish.name,
      price: dish.price,
      quantity: dish.quantity,
      line_total: dish.price * dish.quantity,
      spice_level: dish.spice_level,
    })),
    total,
    // The kitchen cooks everything together, so the slowest dish decides.
    eta_minutes:
      Math.max(...rows.map((dish) => dish.prep_minutes)) + travelMinutes(place, user),
    over_budget: user.budget !== null && total > user.budget,
    // Checked again on every look, because the profile or the restaurant may
    // have changed after a dish was added.
    problems: [
      restaurantProblem(user, place),
      ...rows.map((dish) => {
        const problem = dishProblem(user, dish);
        return problem && `${dish.name}: ${problem}`;
      }),
    ].filter((problem) => problem !== null),
  };
}

export type CartView = Awaited<ReturnType<typeof viewCart>>;

export interface CartChange {
  dish_id: string;
  quantity: number;
  // "add" adds to what is there. "set" makes this the new quantity, and
  // setting 0 removes the dish.
  mode?: "add" | "set";
}

export async function changeCart(db: Database, someone: User, change: CartChange) {
  const user = requireProfile(someone);
  const { dish_id, quantity, mode = "add" } = change;
  if (mode !== "add" && mode !== "set") {
    throw new InputError('mode must be "add" or "set".');
  }
  const least = mode === "set" ? 0 : 1;
  if (!Number.isInteger(quantity) || quantity < least || quantity > MAX_QUANTITY) {
    throw new InputError(`Quantity must be a whole number from ${least} to ${MAX_QUANTITY}.`);
  }

  return db.transaction(async (tx) => {
    // Creating or touching the cart row locks it, so two changes at the same
    // moment happen one after the other. The new version makes any earlier
    // order preview out of date.
    const cart = (
      await tx.query(
        `INSERT INTO carts (user_id) VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET version = carts.version + 1
         RETURNING restaurant_id`,
        [user.id],
      )
    ).rows[0];

    if (quantity === 0) {
      await tx.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [
        user.id, dish_id,
      ]);
      // An empty cart no longer belongs to a restaurant.
      await tx.query(
        `UPDATE carts SET restaurant_id = NULL
         WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM cart_items WHERE user_id = $1)`,
        [user.id],
      );
      return viewCart(tx, user);
    }

    const dish: Dish | undefined = (
      await tx.query(`SELECT ${DISH_COLUMNS} FROM dishes WHERE id = $1`, [dish_id])
    ).rows[0];
    if (!dish) throw new InputError(`There is no dish with id "${dish_id}".`);
    const place = await findRestaurant(tx, dish.restaurant_id);

    const problem = dishProblem(user, dish);
    if (problem) throw new InputError(`${dish.name} was not added. ${problem}`);
    const closed = restaurantProblem(user, place);
    if (closed) throw new InputError(`${dish.name} was not added. ${closed}`);
    if (cart.restaurant_id && cart.restaurant_id !== place.id) {
      throw new InputError(
        "Your cart has dishes from another restaurant. Remove them first, " +
          "because one order comes from one restaurant.",
      );
    }

    await tx.query("UPDATE carts SET restaurant_id = $2 WHERE user_id = $1", [
      user.id, place.id,
    ]);
    const { rows } = await tx.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dish_id) DO UPDATE
         SET quantity = CASE WHEN $4 THEN $3 ELSE cart_items.quantity + $3 END
       RETURNING quantity`,
      [user.id, dish_id, quantity, mode === "set"],
    );
    if (rows[0].quantity > MAX_QUANTITY) {
      throw new InputError(`You can order at most ${MAX_QUANTITY} of one dish.`);
    }
    return viewCart(tx, user);
  });
}

// Call this inside a transaction.
export async function emptyCart(tx: Db, userId: string) {
  await tx.query(
    "UPDATE carts SET restaurant_id = NULL, version = version + 1 WHERE user_id = $1",
    [userId],
  );
  await tx.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
}

export const clearCart = (db: Database, user: User) =>
  db.transaction((tx) => emptyCart(tx, user.id));
