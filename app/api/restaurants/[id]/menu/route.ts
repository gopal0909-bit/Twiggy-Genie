import { getMenu } from "../../../../../lib/catalog.ts";
import { getDb } from "../../../../../lib/db.ts";
import { respond } from "../../../../../lib/http.ts";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return respond(request, (user) => getMenu(getDb(), user, id));
}
