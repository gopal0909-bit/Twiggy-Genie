import { getDb } from "../../../../lib/db.ts";
import { respond } from "../../../../lib/http.ts";
import { trackOrder } from "../../../../lib/orders.ts";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return respond(request, (user) => trackOrder(getDb(), user, id));
}
