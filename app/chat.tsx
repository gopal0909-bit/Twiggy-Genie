"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type DynamicToolUIPart } from "ai";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CartView } from "../lib/cart.ts";
import type { latestOrder } from "../lib/orders.ts";

type Order = Awaited<ReturnType<typeof latestOrder>>;

const TOOL_NAMES: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read a menu",
  add_to_cart: "Changed the cart",
  view_cart: "Looked at the cart",
  preview_order: "Previewed the order",
  place_order: "Sent the order to Twiggy",
  track_order: "Checked the order",
  cancel_order: "Asked Twiggy to cancel",
};

const EXAMPLES = [
  "Something spicy that arrives in 40 minutes",
  "What desserts can I have?",
  "Where is my order?",
];

const isMoving = (order: Order) =>
  order !== null && !["DELIVERED", "CANCELLED"].includes(order.status);

// One line per tool the AI used. Opening it shows exactly what was sent and returned.
function ToolCall({ part }: { part: DynamicToolUIPart }) {
  const output = part.output as
    | { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] }
    | undefined;
  const failed = part.state === "output-error" || output?.isError;
  const done = part.state === "output-available" || part.state === "output-error";
  return (
    <details className="tool">
      <summary>
        {failed ? "✕" : done ? "✓" : "…"} {TOOL_NAMES[part.toolName] ?? part.toolName}
        {failed && `: ${output?.content?.[0]?.text ?? part.errorText}`}
      </summary>
      <pre>
        {part.toolName} {JSON.stringify(part.input ?? {}, null, 2)}
        {output !== undefined &&
          `\n\n${JSON.stringify(output.structuredContent ?? output.content, null, 2)}`}
      </pre>
    </details>
  );
}

export function Chat() {
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<Order>(null);
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const [cartReply, orderReply] = await Promise.all([fetch("/api/cart"), fetch("/api/orders")]);
    if (cartReply.ok) setCart(await cartReply.json());
    if (orderReply.ok) setOrder((await orderReply.json()).order);
  }, []);

  const { messages, sendMessage, status, stop, error } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const busy = status === "submitted" || status === "streaming";

  // Genie should always end with words. If it stopped after a tool call or said
  // nothing, tell the user, because silence looks like a broken page.
  const last = messages.at(-1);
  const ending = last?.parts.findLast((part) =>
    part.type === "dynamic-tool" || (part.type === "text" && part.text.trim() !== ""));
  const noReply = status === "ready" && last?.role === "assistant" && ending?.type !== "text";

  // Finished tool calls may have changed the cart, so load it again each time.
  const finishedTools = messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "dynamic-tool" && part.state === "output-available").length;
  useEffect(() => {
    void refresh();
  }, [refresh, finishedTools]);

  // While food is on its way, keep the order status up to date.
  const moving = isMoving(order);
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [moving, refresh]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, status]);

  function send(text: string) {
    if (busy || !text.trim()) return;
    void sendMessage({ text });
    setInput("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send(input);
  }

  return (
    <div className="columns">
      <section className="chat" aria-label="Chat with Genie">
        <div className="messages" aria-live="polite">
          {messages.length === 0 && (
            <div className="welcome">
              <p>Hi! What would you like to eat?</p>
              {EXAMPLES.map((text) => (
                <button key={text} className="quiet" onClick={() => send(text)}>{text}</button>
              ))}
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={message.role}>
              {message.parts.map((part, index) =>
                part.type === "text" ? <p key={index} className="bubble">{part.text}</p>
                : part.type === "dynamic-tool" ? <ToolCall key={index} part={part} />
                : null,
              )}
            </div>
          ))}
          {status === "submitted" && <p className="note">Genie is thinking…</p>}
          {noReply && <p role="alert" className="error">Genie stopped before finishing. Check your cart, then ask again.</p>}
          {error && (
            <p role="alert" className="error">
              Genie could not answer just now. Wait a moment and try again.
            </p>
          )}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <input
            aria-label="Message" value={input} maxLength={1000}
            placeholder="Type your order"
            onChange={(event) => setInput(event.target.value)}
          />
          {busy
            ? <button type="button" className="quiet" onClick={() => void stop()}>Stop</button>
            : <button>Send</button>}
        </form>
      </section>

      <aside>
        <section>
          <h2>Your cart</h2>
          {cart?.restaurant ? (
            <>
              <p className="note">{cart.restaurant.name}, about {cart.eta_minutes} minutes</p>
              <ul>
                {cart.items.map((item) => (
                  <li key={item.dish_id}>
                    <span>{item.quantity} × {item.name}</span><span>₹{item.line_total}</span>
                  </li>
                ))}
              </ul>
              <p className="total"><span>Total</span><span>₹{cart.total}</span></p>
              {cart.over_budget && <p className="error">This is over your usual budget.</p>}
              {cart.problems.map((problem) => <p key={problem} className="error">{problem}</p>)}
            </>
          ) : <p className="note">Nothing here yet.</p>}
        </section>
        {order && (
          <section>
            <h2>Latest order</h2>
            <p className="status">{order.status.replaceAll("_", " ").toLowerCase()}</p>
            <p className="note">{order.restaurant}, ₹{order.total}</p>
          </section>
        )}
      </aside>
    </div>
  );
}
