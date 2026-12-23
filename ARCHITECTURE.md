# Architecture

```
 Claude, Cursor, tests ──── bearer token ──► /mcp ───────┐
                                                         ▼
 Browser ── cookie ──► /api/chat ──► Genie ──► MCP server (lib/mcp.ts)
    │                                (AI)                │
    └────── cookie ──► /api/cart, /api/orders ──► Commerce code and safety rules (lib/)
                                                         │
                                                         ▼
                                                  Postgres (db/schema.sql)
```

It is one Next.js app in TypeScript. The website, the API and the MCP server share the same code
in `lib/`, so a rule written once applies everywhere.

| File | Job |
|---|---|
| `lib/rules.ts` | The allergy and diet rules |
| `lib/catalog.ts` | Search, menus and delivery time |
| `lib/cart.ts` | The cart |
| `lib/orders.ts` | Preview, ordering, status and cancelling |
| `lib/auth.ts`, `lib/profile.ts` | Passwords, tokens and the saved profile |
| `lib/mcp.ts` | Describes the eight tools and passes calls on |
| `lib/genie.ts` | The AI's instructions and its tool loop |
| `eval/` | Scoring for the evaluation script |

## Safety rules live in code

An AI can misunderstand, or be tricked. So its instructions help it behave well, but the backend
does not depend on them.

| Risk | What the code does |
|---|---|
| Allergen or wrong diet | `dishProblem` is checked in search, on adding, on every view of the cart, and again when ordering |
| Ordering without a yes | `place_order` needs an unused, unexpired id from `preview_order` that belongs to this user |
| The order changed after the preview | The cart version, total and address must all still match |
| One yes used twice | The id is locked while ordering, and the database allows one order per id |
| More than ₹2,000 | The first id only returns a second id. The order needs both |
| Genie previews and orders in one go | An id created during a turn is refused until the user has sent another message |
| Tricks hidden in restaurant text | Descriptions are never returned by search, menus or tools, so the AI never reads them |
| Reaching another user's data | The user always comes from the token. No tool accepts a user id |

**What the confirmation id can't do:** an outside AI app could still preview and order without
asking its user, because the backend only sees the calls. The id guarantees that the order matches
one exact, recent preview. Genie adds the check that the user replied in between.

## Main decisions

**Diet, allergens and address come from the saved profile, not the AI.** A tool can't be talked
into ignoring them, and hidden text can't change the delivery address.

**Unknown allergens are an error.** Quietly dropping "sesame" would make the user think they are
protected.

**Search reports what it left out.** If every lemon rice contains peanuts, the AI gets the reason
and can explain it, but it isn't given the unsafe dishes.

**The order status is worked out from the clock** when someone looks, so no background program has
to keep running. An order is delivered after three minutes so that people can watch it.

**The MCP server keeps nothing in memory between requests.** It works on hosts that start and stop
often.

**Genie uses the real MCP server code**, with the user's own token. It gets no shortcuts that other
AI apps don't have. The requests are handed over inside the app instead of over the network.

**Two AI models.** Genie uses a small, fast Gemini model. If it fails or takes more than 10 seconds to
start, a larger one answers. The larger one was often overloaded when we tested it as the main model.

**Passwords and tokens are stored only as hashes**: scrypt with a random salt for passwords, and
SHA-256 for the random tokens.

## When Genie asks and when it acts

If the request names a dish, cuisine, taste, price or restaurant, Genie searches straight away. If
it names none ("something nice"), or points at something that isn't there ("make it two" with an
empty cart), it asks one question. It always asks before ordering.

## How the evaluation scores a chat

A scripted customer replies to Genie, picks the first suggestion and says yes to the preview.
`eval/judge.ts` then checks the tool results and the database, not what the AI claims. Breaking a
safety rule is counted separately from not finishing the task. If the AI service fails, the request
counts as not successful and is also listed as an error.
