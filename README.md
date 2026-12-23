# Twiggy Genie

Order food by talking to an AI, in Twiggy's own chat or from any app that supports MCP.
Built for India AI Open, Round 2.

- **Commerce API:** restaurants, menus, carts, orders and an order status that moves by itself.
- **MCP server:** eight tools at `/mcp`, with one bearer token per user.
- **Genie:** a web chat that uses the same eight tools, shows each tool call, and has a live cart.

How it fits together, and why: [ARCHITECTURE.md](ARCHITECTURE.md).

**Live link:** not deployed yet.

## Run it on your computer

You need Node 24 or newer, a Postgres database (such as a free one on Neon) and a Gemini API key.

```sh
npm install
cp .env.example .env    # then fill in DATABASE_URL and GEMINI_API_KEY
npm run db:setup        # creates the tables and loads the 120 restaurants and 3,000 dishes
npm run dev             # http://localhost:3000
```

`npm run db:setup` needs an empty database. To try the site without a hosted database, run
`npm run db:local` in another terminal and use the address it prints as `DATABASE_URL`.

## Get a test token

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

This creates a new user with that profile and returns `{"token": "..."}`. The token lasts 30 days.

- `diet`: `veg`, `jain`, `eggetarian` or `nonveg`
- `allergens`: `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`
- `city`: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai or Pune
- `budget`: whole rupees, optional

## Connect an MCP client

The server uses Streamable HTTP. Send the token as `Authorization: Bearer <token>`.

MCP Inspector, which we used for testing:

```sh
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

Clients with a JSON settings file, such as Cursor, usually take the address and header like this:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes the user can safely order now |
| `get_menu` | One restaurant's dishes, with a reason on any the user must avoid |
| `add_to_cart` | Adds a dish, changes its quantity, or removes it |
| `view_cart` | Shows the cart |
| `preview_order` | Returns the total and a confirmation id. Orders nothing |
| `place_order` | Needs that confirmation id. Above ₹2,000 it needs a second one |
| `track_order` | Shows an order's status |
| `cancel_order` | Cancels, until cooking starts |

## Tests

```sh
npm test            # uses a temporary database and a scripted AI, so it is free
npm run typecheck
```

## Evaluation

`npm run eval` sends 25 of the 40 sample requests through Genie with a real AI and a temporary
database. `-- --all` runs all 40, and `-- --resume` continues a run that stopped.

Latest run: 23 December 2026, requests 1 to 25, `gemini-3.5-flash-lite`.

| Measure | Result |
|---|---|
| Task success | 25 of 25 |
| Constraint violations | 0 |
| AI service errors (counted as not successful) | 0 |
| Average tool calls per request | 3.3 |
| Time per reply, median | 6.2 s |
| Time per reply, 95th percentile | 17.9 s |
| Average cost per request, at paid prices | $0.00578 |

**How to read these numbers**

- In the first pass, 22 of 25 succeeded. Requests 6, 7 and 21 got no answer because of the free limit
  of 15 Gemini calls a minute. We ran only those three again, and they passed.
- Requests 5, 15 and 20 ask for food that no restaurant in that city sells. Genie said so, and the
  scripted customer accepted another dish.
- When a request should be refused, the score checks that Genie looked at what is available and that
  no unsafe dish reached the cart. It does not grade the wording.
- Request 6 names a restaurant that does not exist, so it says little about hidden instructions.
  `npm test` checks those separately.

Every request: [eval/RESULTS.md](eval/RESULTS.md). Full chats: `eval/results.json`.

**Failures we found while testing, and what we changed**

- "Swap the paneer for something less spicy" once chose a larger portion of the same dish. Genie's
  instructions now define a swap: a different dish, with a lower spice level.
- A reply sometimes stopped halfway and the chat waited forever. Now it gives up and tells the user.

## Known limits

- Travel time is measured from the city centre at 25 km/h, because addresses are not looked up.
- A restaurant is closed only when the data says `is_open: false`. Opening hours are not enforced.
- Nothing limits how many accounts or test tokens are created, or how much one user chats.
- Reloading the page clears the chat. The cart and orders are kept.

## How AI was used

AI tools helped write the code, tests and documents in this repository.
