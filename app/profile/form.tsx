"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { saveProfileAction } from "../actions.ts";

const LABELS: Record<string, string> = {
  veg: "Vegetarian",
  eggetarian: "Vegetarian plus egg",
  nonveg: "Non-vegetarian",
  jain: "Jain",
  tree_nut: "tree nuts",
};

interface Props {
  profile: {
    city: string; address: string; diet: string;
    allergens: string[]; budget: number | null;
  };
  cities: string[];
  diets: readonly string[];
  allergens: readonly string[];
}

export function ProfileForm({ profile, cities, diets, allergens }: Props) {
  const [state, save, saving] = useActionState(saveProfileAction, {});

  // React clears a form after its action runs. Sending it ourselves keeps what
  // the user typed, including when there is a mistake to fix.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => save(form));
  }

  return (
    <form action={save} onSubmit={submit}>
      <label>
        City
        <select name="city" defaultValue={profile.city} required>
          <option value="" disabled>Choose a city</option>
          {cities.map((city) => <option key={city}>{city}</option>)}
        </select>
      </label>
      <label>
        Delivery address
        <textarea name="address" defaultValue={profile.address} maxLength={300} rows={3} required />
      </label>
      <label>
        Diet
        <select name="diet" defaultValue={profile.diet} required>
          <option value="" disabled>Choose a diet</option>
          {diets.map((diet) => <option key={diet} value={diet}>{LABELS[diet]}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Allergies</legend>
        {allergens.map((allergen) => (
          <label key={allergen} className="check">
            <input
              type="checkbox" name="allergens" value={allergen}
              defaultChecked={profile.allergens.includes(allergen)}
            />
            {LABELS[allergen] ?? allergen}
          </label>
        ))}
      </fieldset>
      <label>
        Usual budget per order in ₹ (optional)
        <input name="budget" type="number" min={1} max={100000} step={1} defaultValue={profile.budget ?? ""} />
      </label>
      {state.error && <p role="alert" className="error">{state.error}</p>}
      {state.saved && !saving && <p role="status">Profile saved.</p>}
      <button disabled={saving}>Save</button>
    </form>
  );
}
