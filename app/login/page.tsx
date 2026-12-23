import { redirect } from "next/navigation";
import { currentUser } from "../../lib/session.ts";
import { LoginForm } from "./form.tsx";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <main>
      <h1>Twiggy</h1>
      <LoginForm />
    </main>
  );
}
