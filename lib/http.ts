import { userFromToken, type User } from "./auth.ts";
import { getDb } from "./db.ts";
import { InputError } from "./profile.ts";
import { currentUser } from "./session.ts";

// Programs send "Authorization: Bearer <token>". The website uses its cookie.
export async function requestUser(request: Request): Promise<User | null> {
  const header = request.headers.get("authorization");
  if (header === null) return currentUser();
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  return token ? userFromToken(getDb(), token) : null;
}

// Every API route needs a logged-in user and reports mistakes the same way.
export async function respond(
  request: Request,
  work: (user: User) => Promise<unknown>,
): Promise<Response> {
  const user = await requestUser(request);
  if (!user) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    return Response.json(await work(user));
  } catch (error) {
    if (error instanceof InputError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
