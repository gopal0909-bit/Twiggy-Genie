import { getDb } from "../../lib/db.ts";
import { handleMcp } from "../../lib/mcp.ts";

export function POST(request: Request) {
  return handleMcp(getDb(), request);
}

// GET would open a stream for messages started by the server, and DELETE would
// end a session. We have neither, and the MCP standard says to answer 405.
const notUsed = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export { notUsed as GET, notUsed as DELETE };
