import type { User } from "./auth.ts";

// The safety rules. Search, menus and the cart all call dishProblem, so the
// rules live in one place and don't depend on the AI remembering them.

export interface DishFacts {
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
}

type Eater = Pick<User, "diet" | "allergens">;

function fitsDiet(diet: Eater["diet"], dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.veg_type !== "nonveg";
    case "veg": return dish.veg_type === "veg";
    case "jain": return dish.veg_type === "veg" && dish.jain_friendly;
    default: return false; // an unknown diet never counts as a match
  }
}

// Why this user must not have this dish, or null if it is fine.
export function dishProblem(user: Eater, dish: DishFacts): string | null {
  const found = dish.allergens.filter((name) =>
    (user.allergens as string[]).includes(name),
  );
  if (found.length > 0) return `Contains ${found.join(", ")}, which you avoid.`;
  if (!fitsDiet(user.diet, dish)) return `Does not fit your ${user.diet} diet.`;
  return null;
}
