"use server";

import { redirect } from "next/navigation";
import { logIn, signUp } from "../lib/auth.ts";
import { getDb } from "../lib/db.ts";
import { checkProfile, InputError, saveProfile } from "../lib/profile.ts";
import { currentUser, endSession, startSession } from "../lib/session.ts";

export interface FormState {
  error?: string;
  saved?: boolean;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

// Shows mistakes the user can fix. Anything else is a real fault, so it is
// thrown and logged instead of being shown.
function toFormState(error: unknown): FormState {
  if (error instanceof InputError) return { error: error.message };
  throw error;
}

export async function signUpAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    await startSession(await signUp(getDb(), text(form, "email"), text(form, "password")));
  } catch (error) {
    return toFormState(error);
  }
  redirect("/profile");
}

export async function logInAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    await startSession(await logIn(getDb(), text(form, "email"), text(form, "password")));
  } catch (error) {
    return toFormState(error);
  }
  redirect("/profile");
}

export async function logOutAction() {
  await endSession();
  redirect("/login");
}

export async function saveProfileAction(_: FormState, form: FormData): Promise<FormState> {
  // The user comes from the cookie, never from the form, so nobody can
  // change someone else's profile.
  const user = await currentUser();
  if (!user) redirect("/login");
  const budget = text(form, "budget").trim();
  try {
    const profile = checkProfile({
      city: text(form, "city"),
      address: text(form, "address"),
      diet: text(form, "diet"),
      allergens: form.getAll("allergens").map(String),
      budget: budget ? Number(budget) : null,
    });
    await saveProfile(getDb(), user.id, profile);
  } catch (error) {
    return toFormState(error);
  }
  return { saved: true };
}
