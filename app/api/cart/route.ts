import { changeCart, clearCart, viewCart } from "../../../lib/cart.ts";
import { getDb } from "../../../lib/db.ts";
import { respond } from "../../../lib/http.ts";
import { InputError } from "../../../lib/profile.ts";

export function GET(request: Request) {
  return respond(request, (user) => viewCart(getDb(), user));
}

// Body: {"dish_id": "D0001", "quantity": 1, "mode": "add" or "set"}
export function POST(request: Request) {
  return respond(request, async (user) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.dish_id !== "string") {
      throw new InputError("Send JSON with a dish_id and a quantity.");
    }
    return changeCart(getDb(), user, {
      dish_id: body.dish_id,
      quantity: body.quantity ?? 1,
      mode: body.mode,
    });
  });
}

export function DELETE(request: Request) {
  return respond(request, async (user) => {
    await clearCart(getDb(), user);
    return viewCart(getDb(), user);
  });
}
