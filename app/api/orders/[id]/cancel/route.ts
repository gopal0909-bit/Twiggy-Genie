import { getDb } from "../../../../../lib/db.ts";
import { respond } from "../../../../../lib/http.ts";
import { cancelOrder } from "../../../../../lib/orders.ts";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return respond(request, (user) => cancelOrder(getDb(), user, id));
}
