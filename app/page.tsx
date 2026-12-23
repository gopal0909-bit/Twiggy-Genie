import { redirect } from "next/navigation";
import { currentUser } from "../lib/session.ts";

// The Genie chat will live here. Until then, go to the profile.
export default async function Home() {
  redirect((await currentUser()) ? "/profile" : "/login");
}
