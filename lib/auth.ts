import {
  createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import type { Db } from "./db.ts";
import { InputError, type Allergen, type Diet } from "./profile.ts";

const scrypt = promisify(scryptCallback) as (
  password: string, salt: Buffer, length: number,
) => Promise<Buffer>;

export const TOKEN_DAYS = 30;

export interface User {
  id: string;
  email: string | null;
  city: string | null; // empty until the profile is filled in
  address: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: Allergen[];
  budget: number | null;
}

// Passwords ------------------------------------------------------------------

// scrypt is slow on purpose, so guessing stolen hashes is expensive. The random
// salt gives two people with the same password different hashes.
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return timingSafeEqual(await scrypt(password, salt, 64), hash);
}

// Checked when the email is unknown, so both cases take equally long and
// nobody can find out which emails have accounts by timing the reply.
const decoyHash = hashPassword(randomBytes(16).toString("hex"));

const cleanEmail = (email: string) => email.trim().toLowerCase();

export async function signUp(db: Db, emailInput: string, password: string) {
  const email = cleanEmail(emailInput);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new InputError("Enter a valid email address.");
  }
  if (password.length < 8 || password.length > 200) {
    throw new InputError("Use a password of 8 to 200 characters.");
  }
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, await hashPassword(password)],
  );
  if (!rows[0]) throw new InputError("That email already has an account. Log in instead.");
  return rows[0].id as string;
}

const MAX_FAILURES = 10;
const FAILURE_MINUTES = 15;

export async function logIn(db: Db, emailInput: string, password: string) {
  const email = cleanEmail(emailInput);
  // Kept in the database, because the live site runs as many short-lived copies
  // that don't share memory. Unknown emails are limited too, so the limit
  // doesn't show which emails have accounts.
  const recent = await db.query(
    `SELECT count(*)::int AS failures FROM login_failures
     WHERE email = $1 AND failed_at > now() - make_interval(mins => $2)`,
    [email, FAILURE_MINUTES],
  );
  if (recent.rows[0].failures >= MAX_FAILURES) {
    throw new InputError(`Too many wrong passwords. Try again in ${FAILURE_MINUTES} minutes.`);
  }
  const { rows } = await db.query(
    "SELECT id, password_hash FROM users WHERE email = $1",
    [email],
  );
  const stored: string | null = rows[0]?.password_hash ?? null;
  const matches =
    password.length <= 200 &&
    (await passwordMatches(password, stored ?? (await decoyHash)));
  if (!stored || !matches) {
    await db.query("INSERT INTO login_failures (email) VALUES ($1)", [email.slice(0, 254)]);
    throw new InputError("Wrong email or password.");
  }
  await db.query("DELETE FROM login_failures WHERE email = $1", [email]);
  return rows[0].id as string;
}

// Tokens ---------------------------------------------------------------------

// The token is like a key to the account. Only its hash is stored, so someone
// who reads the database still can't log in as a user.
const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function createToken(db: Db, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `INSERT INTO access_tokens (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hashToken(token), userId, TOKEN_DAYS],
  );
  return token;
}

export async function userFromToken(db: Db, token: string): Promise<User | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.city, u.address, u.lat, u.lng,
            u.diet, u.allergens, u.budget
     FROM access_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.expires_at > now()`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

// Reads "Authorization: Bearer <token>", which programs and AI apps send.
export async function userFromHeader(db: Db, request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  return token ? userFromToken(db, token) : null;
}

export async function deleteToken(db: Db, token: string) {
  await db.query("DELETE FROM access_tokens WHERE token_hash = $1", [
    hashToken(token),
  ]);
}
