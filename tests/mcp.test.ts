import assert from "node:assert/strict";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readSchema, seed } from "../db/seed.ts";
import { createEvalUser } from "../lib/eval.ts";
import { handleMcp } from "../lib/mcp.ts";

// These tests use the official MCP client, which also checks every answer
// against the tool's output schema.
const db = new PGlite();
const profile = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };

before(async () => {
  await db.exec(await readSchema());
  await seed(db);
});

async function connect(changes = {}) {
  const { token } = await createEvalUser(db, { ...profile, ...changes });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (url, init) => {
        const request = new Request(url, init);
        return request.method === "POST"
          ? handleMcp(db, request)
          : new Response(null, { status: 405 });
      },
    }),
  );
  await client.listTools(); // the client learns the output schemas here
  return async (name: string, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return {
      failed: result.isError === true,
      text: (result.content as { text: string }[])[0].text,
      data: result.structuredContent as any,
    };
  };
}

test("lists exactly the eight tools, all with input and output schemas", async () => {
  const { token } = await createEvalUser(db, profile);
  const response = await handleMcp(db, new Request("http://test/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  const { tools } = (await response.json()).result;
  assert.deepEqual(tools.map((tool: any) => tool.name).sort(), [
    "add_to_cart", "cancel_order", "get_menu", "place_order",
    "preview_order", "search_restaurants", "track_order", "view_cart",
  ]);
  assert.ok(tools.every((tool: any) => tool.inputSchema && tool.outputSchema));
});

test("refuses a missing or wrong token", async () => {
  for (const headers of [undefined, { Authorization: "Bearer wrong" }]) {
    const response = await handleMcp(db, new Request("http://test/mcp", { method: "POST", headers }));
    assert.equal(response.status, 401);
  }
});

test("a whole order through the tools", async () => {
  const call = await connect();
  const found = await call("search_restaurants", { max_price: 300, min_spice: 3 });
  const dish = found.data.restaurants[0].dishes[0];
  await call("add_to_cart", { dish_id: dish.dish_id });
  assert.equal((await call("add_to_cart", { dish_id: dish.dish_id, quantity: 2, mode: "set" })).data.total, dish.price * 2);
  assert.equal((await call("view_cart")).data.items[0].quantity, 2);
  const preview = await call("preview_order");
  const result = await call("place_order", { confirmation_id: preview.data.confirmation_id });
  assert.equal(result.data.placed, true);
  const { order_id } = result.data.order;
  assert.equal((await call("track_order")).data.order_id, order_id);
  assert.equal((await call("cancel_order", { order_id })).data.status, "CANCELLED");
});

test("place_order fails without a real confirmation id", async () => {
  const call = await connect();
  await call("add_to_cart", { dish_id: "D0001" });
  for (const args of [{}, { confirmation_id: "the user said yes" }]) {
    assert.ok((await call("place_order", args)).failed);
  }
  assert.match((await call("track_order")).text, /no orders yet/);
});

test("allergens and the wrong diet are refused with a reason", async () => {
  const call = await connect();
  assert.match((await call("add_to_cart", { dish_id: "D0010" })).text, /peanut/);
  assert.match((await call("add_to_cart", { dish_id: "D0002" })).text, /veg diet/);
  assert.equal((await call("get_menu", { restaurant_id: "R001" })).data.dishes.length, 25);
});

test("a large order asks for a second yes", async () => {
  const call = await connect();
  await call("add_to_cart", { dish_id: "D0001", quantity: 6 });
  const { confirmation_id } = (await call("preview_order")).data;
  const first = await call("place_order", { confirmation_id });
  assert.deepEqual([first.failed, first.data.placed], [false, false]);
  assert.equal((await call("place_order", { confirmation_id: first.data.confirmation_id })).data.placed, true);
});

test("two users never share a cart", async () => {
  const [first, second] = [await connect(), await connect()];
  await first("add_to_cart", { dish_id: "D0001" });
  assert.equal((await second("view_cart")).data.items.length, 0);
});

test("the test token accepts every diet in the contract and refuses bad profiles", async () => {
  for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
    assert.ok((await createEvalUser(db, { ...profile, diet })).token);
  }
  await assert.rejects(createEvalUser(db, null), /diet and a city/);
  await assert.rejects(createEvalUser(db, { ...profile, diet: "keto" }), /Choose a diet/);
  await assert.rejects(createEvalUser(db, { ...profile, allergens: ["xyz"] }), /don't know/);
});
