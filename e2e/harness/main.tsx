// The real canvas page with stand-ins for what bb provides (composer, timeline, icons). ?t=<thread id>, &chat = come from the chat, &whole = the setting "The whole canvas", &nav = the setting "Experimental navigation".
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { CanvasPage } from "../../app/CanvasPage";
import { ChatCards } from "../../app/ChatCards";
import { inRow } from "../../app/chatRow";
import type { Client, ComposerProps, Host } from "../../app/host";
import type { Artifact, Turn } from "../../shared/model";
// Last: in bb the other plugins bring the same sheet after ours.
import "../../app/bb-ds.css";

const threadId = new URLSearchParams(location.search).get("t") ?? "thr_e2e";
const start = new URLSearchParams(location.search).has("whole") ? "whole" : "last";
const navigation = new URLSearchParams(location.search).has("nav");
const chat = new URLSearchParams(location.search).has("chat");

async function post<R>(path: string, body: object): Promise<R> {
  const res = await fetch(`/api/${path}`, { method: "POST", body: JSON.stringify(body) });
  const json = (await res.json()) as R & { message?: string };
  // Like bb: a handler that throws has its own code, a broken connection does not.
  if (!res.ok) throw Object.assign(new Error(json.message), { code: "handler_error" });
  return json;
}

/** Like bb: an undefined field is an error. JSON.stringify would drop it and hide a message that cannot be sent. */
function strictJson(value: unknown, path = "$input") {
  if (value === undefined) throw new Error(`rpc input at ${path} is not a JSON value`);
  if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) strictJson(v, `${path}.${k}`);
}
const client = { call: async (method: string, input: object) => {
  strictJson(input);
  return post(`rpc/${method}`, { threadId, input });
} } as unknown as Client;

function Composer({ destination, onSubmit }: ComposerProps) {
  const [text, setText] = useState("");
  return (
    <form className="fake-composer" onSubmit={(e) => { e.preventDefault(); void onSubmit({ input: [{ type: "text", text }] }).then(() => setText(""), () => {}); }}>
      {destination(!text.trim())}
      <input placeholder="Say what to make or change" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} />
      <button className="ds-btn ds-btn-primary" disabled={!text.trim()} type="submit">Send</button>
      {/* bb's menus open outside the plugin, but React brings their keys to it. */}
      {createPortal(<div role="listbox" style={{ position: "fixed", right: 0, bottom: 0, opacity: 0, pointerEvents: "none" }}><div role="option" aria-selected="false" tabIndex={-1}>Sonnet</div></div>, document.body)}
    </form>
  );
}

const Timeline: Host["Timeline"] = () => <p>Messages</p>;
const Markdown: Host["Markdown"] = ({ content }) => <>{content.split("\n\n").map((line, i) => {
  const Tag = line.startsWith("# ") ? "h2" : line.startsWith("- ") ? "li" : "p";
  // biome-ignore lint/suspicious/noArrayIndexKey: fake markdown, replaced in full
  return <Tag key={i}>{line.replace(/^[#-] /, "")}</Tag>;
})}</>;
const Icon: Host["Icon"] = ({ name, className }) => <span className={className} data-icon={name} />;

function App() {
  const [state, setState] = useState({ signal: "", busy: false });
  const [changed, setChanged] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const next = await post<{ signal: string; busy: boolean }>("state", { threadId });
      setState((old) => (old.signal === next.signal && old.busy === next.busy ? old : next));
    }, 100);
    return () => window.clearInterval(timer);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new signal = bb's realtime "changed"
  useEffect(() => setChanged((n) => n + 1), [state.signal]);
  const host = useMemo<Host>(
    () => ({
      client,
      thread: { busy: state.busy, waiting: false, projectId: null, environmentId: null, providerId: null },
      start,
      navigation,
      changed,
      send: (id, request) => post("send", { threadId: id, request }),
      uploadUrl: (id, at) => `/api/upload?id=${id}&at=${at}`,
      toChat: () => {},
      mediaUrl: (file) => `/api/media/${file}`,
      Composer,
      Timeline,
      Markdown,
      Icon,
    }),
    [state.busy, changed],
  );
  const [show, setShow] = useState<string[]>();
  /** The event "away" = bb goes to the chat and back without a new page. */
  const [away, setAway] = useState(false);
  useEffect(() => {
    const toggle = () => setAway((a) => !a);
    window.addEventListener("away", toggle);
    return () => window.removeEventListener("away", toggle);
  }, []);
  if (away) return <p>Away</p>;
  return chat && !show ? <Chat look={host} show={setShow} /> : <CanvasPage threadId={threadId} host={host} show={show} />;
}

/** The chat with the cards of the last turn. */
function Chat({ look, show }: { look: Host; show(ids: string[]): void }) {
  const [turn, setTurn] = useState<Turn>();
  const [contents, setContents] = useState<Artifact[]>();
  useEffect(() => void client.call("turns", { threadId }).then(async (turns) => {
    const last = turns.at(-1);
    setTurn(last);
    if (last) setContents(await client.call("cards", { threadId, cards: inRow(last).map(({ id, rev }) => ({ id, rev })) }));
  }), []);
  return <main style={{ width: 760, margin: "40px auto" }}>{turn ? <ChatCards turn={turn} contents={contents} look={look} show={show} /> : null}<p>Reply</p></main>;
}

const root = document.getElementById("root");
if (!root) throw new Error("harness: #root missing");
createRoot(root).render(<App />);
