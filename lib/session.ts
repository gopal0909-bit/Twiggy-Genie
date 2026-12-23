import { cookies } from "next/headers";
import { createToken, deleteToken, TOKEN_DAYS, userFromToken } from "./auth.ts";
import { getDb } from "./db.ts";

const COOKIE = "twiggy_token";

export async function startSession(userId: string) {
  const token = await createToken(getDb(), userId);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, // scripts on the page can't read it
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // other websites can't submit forms as the user
    path: "/",
    maxAge: TOKEN_DAYS * 24 * 60 * 60,
  });
}

export const sessionToken = async () => (await cookies()).get(COOKIE)?.value;

export async function currentUser() {
  const token = await sessionToken();
  return token ? userFromToken(getDb(), token) : null;
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await deleteToken(getDb(), token);
  jar.delete(COOKIE);
}
