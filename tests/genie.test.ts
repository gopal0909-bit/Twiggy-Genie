import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { simulateReadableStream, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { readSchema, seed } from "../db/seed.ts";
import { userFromToken } from "../lib/auth.ts";
import { viewCart } from "../lib/cart.ts";
import { createEvalUser } from "../lib/eval.ts";
import { runGenie, withBackup } from "../lib/genie.ts";
import { latestOrder } from "../lib/orders.ts";

// A scripted stand-in for the AI, so these tests are free and always behave the
// same. It lets us check what happens when the AI behaves badly.
const db = new PGlite();

before(async () => {
  await db.exec(await readSchema());
  await seed(db);
});

type Step = { text: string } | { tool: string; input?: (seen: string) => object };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

// Each step can read everything the AI has been sent so far, as text.
function script(steps: Step[]) {
  let next = 0;
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const step = steps[next++];
      const chunks: any[] = "text" in step
        ? [
            { type: "text-start", id: "1" },
            { type: "text-delta", id: "1", delta: step.text },
            { type: "text-end", id: "1" },
          ]
        : [{
            type: "tool-call", toolCallId: `call-${next}`, toolName: step.tool,
            input: JSON.stringify(step.input?.(JSON.stringify(prompt)) ?? {}),
          }];
      const reason = "text" in step ? "stop" : "tool-calls";
      chunks.push({ type: "finish", finishReason: { unified: reason, raw: undefined }, usage });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

const lastId = (seen: string) => ({
  confirmation_id: [...seen.matchAll(/confirmation_id\\*":\\*"([0-9a-f-]{36})/g)].at(-1)?.[1],
});

async function start(quantity = 1) {
  const { token } = await createEvalUser(db, {
    diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500,
  });
  const user = (await userFromToken(db, token))!;
  const messages: ModelMessage[] = [];
  const say = async (text: string, steps: Step[]) => {
    messages.push({ role: "user", content: text });
    const result = await runGenie({ db, user, token, messages, model: script(steps) });
    const reply = await result.text;
    messages.push(...(await result.responseMessages));
    return reply;
  };
  const addAndPreview: Step[] = [
    { tool: "add_to_cart", input: () => ({ dish_id: "D0001", quantity }) },
    { tool: "preview_order" },
  ];
  return { user, say, addAndPreview, messages };
}

test("Genie orders only after the user answers the preview", async () => {
  const { user, say, addAndPreview } = await start();
  assert.equal(await say("a masala dosa", [...addAndPreview, { text: "Shall I?" }]), "Shall I?");
  assert.equal(await latestOrder(db, user), null);
  await say("yes", [{ tool: "place_order", input: lastId }, { text: "Done" }]);
  assert.equal((await latestOrder(db, user))?.total, 343);
});

test("an AI that previews and orders in one go is stopped", async () => {
  const { user, say, addAndPreview, messages } = await start();
  await say("a masala dosa", [
    ...addAndPreview, { tool: "place_order", input: lastId }, { text: "Ordered!" },
  ]);
  assert.match(JSON.stringify(messages), /wait for their answer first/);
  assert.equal(await latestOrder(db, user), null);
});

test("a large order needs a yes in two separate messages", async () => {
  const { user, say, addAndPreview } = await start(6);
  await say("six dosas", [...addAndPreview, { text: "Shall I?" }]);
  const place: Step = { tool: "place_order", input: lastId };
  await say("yes", [place, place, { text: "It is a large order. Are you sure?" }]);
  assert.equal(await latestOrder(db, user), null);
  await say("yes, sure", [place, { text: "Done" }]);
  assert.equal((await latestOrder(db, user))?.total, 2058);
});

test("an AI that ignores the allergy can't change the cart", async () => {
  const { user, say } = await start();
  await say("lemon rice", [
    { tool: "add_to_cart", input: () => ({ dish_id: "D0010" }) }, { text: "Added" },
  ]);
  assert.equal((await viewCart(db, user)).items.length, 0);
});

test("the backup model answers when the main one is down", async () => {
  const { token } = await createEvalUser(db, { diet: "veg", city: "Pune" });
  const user = (await userFromToken(db, token))!;
  const broken = new MockLanguageModelV4({
    doStream: async () => { throw new Error("503 overloaded"); },
  });
  const result = await runGenie({
    db, user, token, messages: [{ role: "user", content: "hi" }],
    model: withBackup(broken, script([{ text: "Hello from the backup" }])),
  });
  assert.equal(await result.text, "Hello from the backup");

  // The main model is resting now. If the backup fails, the main one is tried.
  const again = await runGenie({
    db, user, token, messages: [{ role: "user", content: "hi" }],
    model: withBackup(script([{ text: "Hello from the main model" }]), broken),
  });
  assert.equal(await again.text, "Hello from the main model");
});

test("gives up when the AI goes silent in the middle of an answer", async () => {
  const { token } = await createEvalUser(db, { diet: "veg", city: "Pune" });
  const user = (await userFromToken(db, token))!;
  const silent = new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "1" });
          controller.enqueue({ type: "text-delta", id: "1", delta: "Let me" });
        }, // and never closes
      }),
    }),
  });
  const result = await runGenie({
    db, user, token, messages: [{ role: "user", content: "hi" }], model: silent,
    timeout: { firstChunkMs: 500, chunkMs: 100 },
  });
  const seen: string[] = [];
  for await (const part of result.stream) seen.push(part.type);
  assert.ok(seen.includes("abort"));
});
