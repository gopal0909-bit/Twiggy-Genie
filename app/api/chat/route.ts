import {
  convertToModelMessages, createUIMessageStreamResponse, toUIMessageStream, type UIMessage,
} from "ai";
import { requireProfile } from "../../../lib/catalog.ts";
import { getDb } from "../../../lib/db.ts";
import { runGenie } from "../../../lib/genie.ts";
import { InputError } from "../../../lib/profile.ts";
import { currentUser, sessionToken } from "../../../lib/session.ts";

export const maxDuration = 60; // seconds

const MAX_MESSAGES = 40;
const MAX_BODY = 500_000; // characters, so nobody can run up a huge AI bill

export async function POST(request: Request) {
  const user = await currentUser();
  const token = await sessionToken();
  if (!user || !token) return new Response("Log in first.", { status: 401 });

  const body = await request.text();
  if (body.length > MAX_BODY) {
    return new Response("This chat is too long. Start a new one.", { status: 413 });
  }
  let messages;
  try {
    requireProfile(user);
    const chat = (JSON.parse(body) as { messages: UIMessage[] }).messages.slice(-MAX_MESSAGES);
    // The page may only send what the user and Genie said, never new rules.
    messages = await convertToModelMessages(chat.filter((message) => message.role !== "system"));
  } catch (error) {
    const text = error instanceof InputError ? error.message : "That message could not be read.";
    return new Response(text, { status: 400 });
  }

  const result = await runGenie({ db: getDb(), user, token, messages, signal: request.signal });
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: () => "Genie could not answer just now. Wait a moment and try again.",
    }),
  });
}
