import { getDb } from "../../../../lib/db.ts";
import { createEvalUser } from "../../../../lib/eval.ts";
import { InputError } from "../../../../lib/profile.ts";

// Body: {"diet": "veg", "allergens": ["peanut"], "city": "Pune", "budget": 500}
export async function POST(request: Request) {
  try {
    return Response.json(await createEvalUser(getDb(), await request.json().catch(() => null)));
  } catch (error) {
    if (error instanceof InputError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
