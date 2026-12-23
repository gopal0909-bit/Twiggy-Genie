import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../lib/session.ts";
import { logOutAction } from "./actions.ts";
import { Chat } from "./chat.tsx";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!user.city) redirect("/profile");
  return (
    <div className="shop">
      <header>
        <h1>Twiggy Genie</h1>
        <nav>
          <Link href="/profile">Profile</Link>
          <form action={logOutAction}><button className="link">Log out</button></form>
        </nav>
      </header>
      <Chat />
    </div>
  );
}
