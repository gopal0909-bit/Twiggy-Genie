import { searchRestaurants } from "../../../lib/catalog.ts";
import { getDb } from "../../../lib/db.ts";
import { respond } from "../../../lib/http.ts";

// Example: GET /api/restaurants?query=biryani&max_price=300&max_eta_minutes=30
export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const text = (name: string) => params.get(name) || undefined;
  const number = (name: string) => (params.get(name) ? Number(params.get(name)) : undefined);
  return respond(request, (user) =>
    searchRestaurants(getDb(), user, {
      query: text("query"),
      cuisine: text("cuisine"),
      veg_only: params.get("veg_only") === "true",
      max_price: number("max_price"),
      min_rating: number("min_rating"),
      min_spice: number("min_spice"),
      max_spice: number("max_spice"),
      max_eta_minutes: number("max_eta_minutes"),
      avoid_allergens: text("avoid_allergens")?.split(","),
    }),
  );
}
