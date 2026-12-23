import Link from "next/link";
import { redirect } from "next/navigation";
import { ALLERGENS, CITIES, DIETS } from "../../lib/profile.ts";
import { currentUser } from "../../lib/session.ts";
import { logOutAction } from "../actions.ts";
import { ProfileForm } from "./form.tsx";

export default async function ProfilePage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return (
    <main>
      <h1>Your profile</h1>
      <p>
        Logged in as {user.email}. {user.city && <Link href="/">Back to Genie</Link>}
      </p>
      <ProfileForm
        profile={{
          city: user.city ?? "",
          address: user.address ?? "",
          // A new user must choose, instead of silently getting a default diet.
          diet: user.city ? user.diet : "",
          allergens: user.allergens,
          budget: user.budget,
        }}
        cities={Object.keys(CITIES)}
        diets={DIETS}
        allergens={ALLERGENS}
      />
      <form action={logOutAction}>
        <button className="quiet">Log out</button>
      </form>
    </main>
  );
}
