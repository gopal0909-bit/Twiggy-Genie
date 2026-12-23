import { getDb } from "../../../../lib/db.ts";
import { respond } from "../../../../lib/http.ts";
import { previewOrder } from "../../../../lib/orders.ts";

export function POST(request: Request) {
  return respond(request, (user) => previewOrder(getDb(), user));
}
