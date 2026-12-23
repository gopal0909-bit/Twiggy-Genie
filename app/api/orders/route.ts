import { getDb } from "../../../lib/db.ts";
import { respond } from "../../../lib/http.ts";
import { latestOrder, placeOrder } from "../../../lib/orders.ts";
import { InputError } from "../../../lib/profile.ts";

// The latest order, or null if there is none. The chat page uses this.
export function GET(request: Request) {
  return respond(request, async (user) => ({ order: await latestOrder(getDb(), user) }));
}

// Body: {"confirmation_id": "..."} from the preview
export function POST(request: Request) {
  return respond(request, async (user) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.confirmation_id !== "string") {
      throw new InputError("Send JSON with the confirmation_id from the preview.");
    }
    return placeOrder(getDb(), user, body.confirmation_id);
  });
}
