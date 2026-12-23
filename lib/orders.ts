import type { User } from "./auth.ts";
import { emptyCart, viewCart } from "./cart.ts";
import { requireProfile } from "./catalog.ts";
import type { Database, Db } from "./db.ts";
import { InputError } from "./profile.ts";

export const SECOND_YES_ABOVE = 2000; // rupees
const CONFIRMATION_MINUTES = 10;

// The simulator: how many seconds after placing an order reaches each status.
// It is faster than a real delivery so that people can watch it happen.
const STAGES = [
  { status: "PLACED", after: 0 },
  { status: "ACCEPTED", after: 20 },
  { status: "PREPARING", after: 60 },
  { status: "OUT_FOR_DELIVERY", after: 120 },
  { status: "DELIVERED", after: 180 },
] as const;
const CAN_CANCEL = ["PLACED", "ACCEPTED"]; // before cooking starts

const isId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

// Reads the cart and holds it, so it can't change until the transaction ends.
async function lockCart(tx: Db, user: User) {
  await tx.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [user.id]);
  const cart = await viewCart(tx, user);
  if (cart.items.length === 0) throw new InputError("Your cart is empty.");
  if (cart.problems.length > 0) {
    throw new InputError(`This cart can't be ordered. ${cart.problems.join(" ")}`);
  }
  return cart;
}

async function newConfirmation(
  tx: Db, userId: string, cart: { version: number; total: number },
  address: string, isSecond: boolean,
) {
  const { rows } = await tx.query(
    `INSERT INTO confirmations
       (user_id, cart_version, total, address, first_yes_at, expires_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END,
             now() + make_interval(mins => $6))
     RETURNING id, expires_at`,
    [userId, cart.version, cart.total, address, isSecond, CONFIRMATION_MINUTES],
  );
  return rows[0] as { id: string; expires_at: Date };
}

// Shows exactly what would be ordered and creates the id that place_order needs.
export function previewOrder(db: Database, someone: User) {
  const user = requireProfile(someone);
  return db.transaction(async (tx) => {
    const { problems, version, ...cart } = await lockCart(tx, user);
    const confirmation = await newConfirmation(
      tx, user.id, { version, total: cart.total }, user.address, false,
    );
    return {
      confirmation_id: confirmation.id,
      expires_at: confirmation.expires_at.toISOString(),
      ...cart,
      budget: user.budget,
      address: user.address,
      needs_second_confirmation: cart.total > SECOND_YES_ABOVE,
    };
  });
}

export function placeOrder(db: Database, someone: User, confirmationId: string) {
  const user = requireProfile(someone);
  if (!isId(confirmationId)) {
    throw new InputError("That is not a valid confirmation id. Preview the order first.");
  }
  return db.transaction(async (tx) => {
    const cartRow = await tx.query(
      "SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [user.id],
    );
    const saved = (
      await tx.query(
        `SELECT cart_version, total, address, first_yes_at, used_at,
                expires_at <= now() AS expired
         FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [confirmationId, user.id],
      )
    ).rows[0];
    if (!saved || cartRow.rows.length === 0) {
      throw new InputError("That confirmation id does not exist. Preview the order first.");
    }
    if (saved.used_at) throw new InputError("That confirmation id was already used.");
    if (saved.expired) {
      throw new InputError("That confirmation id has expired. Preview the order again.");
    }

    // The user agreed to one exact order. If anything changed since the
    // preview, they must see it again.
    const cart = await lockCart(tx, user);
    if (
      cart.version !== saved.cart_version ||
      cart.total !== saved.total ||
      user.address !== saved.address
    ) {
      throw new InputError("The order changed after the preview. Preview it again.");
    }

    // A large order needs two separate ids. The first yes ends the first id and
    // creates the second, so repeating the same call can never place the order.
    if (cart.total > SECOND_YES_ABOVE && !saved.first_yes_at) {
      await tx.query("UPDATE confirmations SET expires_at = now() WHERE id = $1", [
        confirmationId,
      ]);
      const second = await newConfirmation(tx, user.id, cart, user.address, true);
      return {
        placed: false as const,
        reason: `This order is ₹${cart.total}, which is above ₹${SECOND_YES_ABOVE}. ` +
          "Ask the user to confirm again, then use the new confirmation id.",
        total: cart.total,
        confirmation_id: second.id,
        expires_at: second.expires_at.toISOString(),
      };
    }

    const { rows } = await tx.query(
      `INSERT INTO orders
         (user_id, restaurant_id, confirmation_id, total, address, eta_minutes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        user.id, cart.restaurant!.restaurant_id, confirmationId,
        cart.total, user.address, cart.eta_minutes,
      ],
    );
    const orderId: string = rows[0].id;
    await tx.query(
      `INSERT INTO order_items (order_id, dish_id, name, price, quantity)
       SELECT $1, d.id, d.name, d.price, c.quantity
       FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $2`,
      [orderId, user.id],
    );
    await tx.query("UPDATE confirmations SET used_at = now() WHERE id = $1", [confirmationId]);
    await emptyCart(tx, user.id);
    return { placed: true as const, order: (await readOrder(tx, user, orderId))! };
  });
}

// Moves the order to the status it should have by now. It is worked out from the
// clock when someone looks, so no background program has to keep running.
// Every query includes the user's id, so nobody can reach another user's order.
async function readOrder(tx: Db, user: User, orderId?: string) {
  if (orderId !== undefined && !isId(orderId)) {
    throw new InputError("That is not a valid order id.");
  }
  const order = (
    await tx.query(
      `SELECT o.id, o.status, o.total, o.address, o.eta_minutes, o.placed_at,
              r.name AS restaurant,
              extract(epoch FROM now() - o.placed_at)::float8 AS seconds
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = $1 AND ($2::uuid IS NULL OR o.id = $2)
       ORDER BY o.placed_at DESC LIMIT 1 FOR UPDATE OF o`,
      [user.id, orderId ?? null],
    )
  ).rows[0];
  if (!order) return null;

  if (order.status !== "CANCELLED") {
    const stage = STAGES.findLast((item) => item.after <= order.seconds) ?? STAGES[0];
    if (stage.status !== order.status) {
      await tx.query(
        `UPDATE orders SET status = $2, status_at = placed_at + make_interval(secs => $3)
         WHERE id = $1`,
        [order.id, stage.status, stage.after],
      );
      order.status = stage.status;
    }
  }
  const { rows: items } = await tx.query(
    "SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id",
    [order.id],
  );
  return {
    order_id: order.id as string,
    status: order.status as string,
    restaurant: order.restaurant as string,
    items: items as { dish_id: string; name: string; price: number; quantity: number }[],
    total: order.total as number,
    address: order.address as string,
    eta_minutes: order.eta_minutes as number,
    placed_at: order.placed_at.toISOString() as string,
    can_cancel: CAN_CANCEL.includes(order.status),
  };
}

export const latestOrder = (db: Database, user: User) =>
  db.transaction((tx) => readOrder(tx, user));

// Without an id, this is the user's latest order.
export async function trackOrder(db: Database, user: User, orderId?: string) {
  const order = await db.transaction((tx) => readOrder(tx, user, orderId));
  if (!order) {
    throw new InputError(orderId ? "You have no order with that id." : "You have no orders yet.");
  }
  return order;
}

export function cancelOrder(db: Database, user: User, orderId: string) {
  return db.transaction(async (tx) => {
    const order = await readOrder(tx, user, orderId);
    if (!order) throw new InputError("You have no order with that id.");
    if (!order.can_cancel) {
      throw new InputError(`This order is ${order.status} and can't be cancelled any more.`);
    }
    await tx.query(
      "UPDATE orders SET status = 'CANCELLED', status_at = now() WHERE id = $1",
      [order.order_id],
    );
    return { ...order, status: "CANCELLED", can_cancel: false };
  });
}
