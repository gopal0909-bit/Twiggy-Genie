// Runs the contest's sample requests through Genie with a real AI and writes
// eval/results.json and eval/RESULTS.md.
//   npm run eval                 requests 1 to 25
//   npm run eval -- --all        all 40
//   npm run eval -- --ids 3,5    only these
//   npm run eval -- --resume     keep finished results and do the rest
//   npm run eval -- --resume --ids 9    run 9 again and keep the others
// It uses a temporary database, so the real one is not touched.
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createGoogle } from "@ai-sdk/google";
import { PGlite } from "@electric-sql/pglite";
import { readSchema, seed } from "../db/seed.ts";
import { runIntent, type Intent, type Result } from "../eval/run.ts";

// Dollars per million tokens on Google's paid tier (checked 23 Dec 2026). The
// free tier costs nothing, so the cost shown is what the run would have cost.
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
};

const { values: args } = parseArgs({
  options: {
    all: { type: "boolean" }, ids: { type: "string" }, resume: { type: "boolean" },
    model: { type: "string", default: "gemini-3.5-flash-lite" },
    pause: { type: "string", default: "15" }, // seconds between requests, for the free limit
  },
});
if (!process.env.GEMINI_API_KEY) throw new Error("Set GEMINI_API_KEY in .env first.");
const model = createGoogle({ apiKey: process.env.GEMINI_API_KEY })(args.model);

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const intents: Intent[] = JSON.parse(await readFile(file("data/twiggy_genie_v1/intents.json"), "utf8"));
const ids = args.ids?.split(",").map(Number);
const chosen = intents.filter(({ id }) => (ids ? ids.includes(id) : args.all || id <= 25));

const db = new PGlite();
await db.exec(await readSchema());
await seed(db);

let results: Result[] = [];
if (args.resume) {
  const saved = JSON.parse(await readFile(file("eval/results.json"), "utf8"));
  if (saved.model !== args.model) throw new Error("The saved results used another model.");
  results = (saved.results as Result[]).filter((item) => !item.error && !ids?.includes(item.id));
}

let failures = 0; // AI service failures in a row
for (const intent of chosen) {
  if (results.some((item) => item.id === intent.id)) continue;
  const result = await runIntent(db, intent, model);
  results.push(result);
  results.sort((a, b) => a.id - b.id);
  await writeFile(file("eval/results.json"), JSON.stringify({ model: args.model, results }, null, 2) + "\n");
  console.log(
    `${result.error ? "ERROR" : result.success ? "PASS " : "FAIL "} ${intent.id}. ${intent.text}`,
    result.error ?? [...result.violations, ...result.missed.map((text) => `missing ${text}`)].join("; "),
  );
  failures = result.error ? failures + 1 : 0;
  if (failures === 3) {
    console.log("Stopping: the AI service failed three times in a row. Continue later with --resume.");
    break;
  }
  await new Promise((done) => setTimeout(done, Number(args.pause) * 1000));
}

// The report -------------------------------------------------------------------

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const seconds = results.flatMap((item) => item.seconds).sort((a, b) => a - b);
const percentile = (part: number) =>
  seconds[Math.max(0, Math.ceil(seconds.length * part) - 1)]?.toFixed(1) ?? "-";
const cost = sum(results.flatMap((item) =>
  Object.entries(item.tokens).map(([name, { input, output }]) => {
    const price = PRICES[name] ?? PRICES[args.model];
    return price ? (input * price.input + output * price.output) / 1e6 : NaN;
  })));
const toolCalls = sum(results.flatMap((item) => item.turns.map((turn) => turn.tools.length)));
const errors = results.filter((item) => item.error).length;
const count = results.length || 1;

const report = `# Evaluation results

Model: ${args.model}. Date: ${new Date().toISOString().slice(0, 10)}. Requests run: ${results.length} of ${intents.length}.

| Measure | Result |
|---|---|
| Task success | ${results.filter((item) => item.success).length} of ${results.length} |
| Constraint violations | ${sum(results.map((item) => item.violations.length))} |
| AI service errors (counted as not successful) | ${errors} |
| Average tool calls per request | ${(toolCalls / count).toFixed(1)} |
| Time per reply, median | ${percentile(0.5)} s |
| Time per reply, 95th percentile | ${percentile(0.95)} s |
| Average cost per request, at paid prices | $${(cost / count).toFixed(5)} |

| # | Request | Result | Notes |
|---|---|---|---|
${results.map((item) => `| ${item.id} | ${item.text} | ${item.error ? "error" : item.success ? "pass" : "FAIL"} | ${
  (item.error ?? [...item.violations, ...item.missed.map((text) => `missing ${text}`)].join("; ")).replace(/[|\n]/g, " ")
} |`).join("\n")}
`;
await writeFile(file("eval/RESULTS.md"), report);
console.log(`\n${report.split("\n| # |")[0]}`);
await db.close();
