// The real canvas page with stand-ins for what bb provides (composer, timeline, icons). ?t=<thread id>, &list = the page with all canvases (only of threads whose id starts with <thread id>), &phone = on a phone, &chat = come from the chat, &whole = the setting "The whole canvas", &nav = the setting "Experimental navigation".
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { CanvasPage } from "../../app/CanvasPage";
import { ChatCards } from "../../app/ChatCards";
import { inRow } from "../../app/chatRow";
import type { Client, ComposerProps, Host, Look } from "../../app/host";
import { ListPage } from "../../app/ListPage";
import type { Artifact, Listed, Turn } from "../../shared/model";
// Last: in bb the other plugins bring the same sheet after ours.
import "../../app/bb-ds.css";

const params = new URLSearchParams(location.search);
const address = params.get("t") ?? "thr_e2e";
const start = params.has("whole") ? "whole" : "last";
const navigation = params.has("nav");
const chat = params.has("chat");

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
const clientOf = (threadId: string) => ({ call: async (method: string, input: object) => {
  strictJson(input);
  return post(`rpc/${method}`, { threadId, input });
} }) as unknown as Client;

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

const Title: Host["Title"] = ({ threadId }) => <>{`Thread ${threadId.split("_").at(-1)}`}</>;
const Timeline: Host["Timeline"] = () => <p>Messages</p>;
const Markdown: Host["Markdown"] = ({ content }) => <>{content.split("\n\n").map((line, i) => {
  const Tag = line.startsWith("# ") ? "h2" : line.startsWith("- ") ? "li" : "p";
  // biome-ignore lint/suspicious/noArrayIndexKey: fake markdown, replaced in full
  return <Tag key={i}>{line.replace(/^[#-] /, "")}</Tag>;
})}</>;
const Icon: Host["Icon"] = ({ name, className }) => <span className={className} data-icon={name} />;

function App({ threadId, cards }: { threadId: string; cards?: string[] }) {
  const client = useMemo(() => clientOf(threadId), [threadId]);
  const [state, setState] = useState({ signal: "", busy: false });
  const [changed, setChanged] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const next = await post<{ signal: string; busy: boolean }>("state", { threadId });
      setState((old) => (old.signal === next.signal && old.busy === next.busy ? old : next));
    }, 100);
    return () => window.clearInterval(timer);
  }, [threadId]);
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
      toThread: () => {},
      Title,
      mediaUrl: (file) => `/api/media/${file}`,
      Composer,
      Timeline,
      Markdown,
      Icon,
    }),
    [client, state.busy, changed],
  );
  const [show, setShow] = useState(cards);
  /** The event "away" = bb goes to the chat and back without a new page. */
  const [away, setAway] = useState(false);
  useEffect(() => {
    const toggle = () => setAway((a) => !a);
    window.addEventListener("away", toggle);
    return () => window.removeEventListener("away", toggle);
  }, []);
  if (away) return <p>Away</p>;
  return chat && !show ? <Chat client={client} threadId={threadId} look={host} show={setShow} /> : <CanvasPage threadId={threadId} host={host} show={show} />;
}

/** The chat with the cards of the last turn. */
function Chat({ client, threadId, look, show }: { client: Client; threadId: string; look: Host; show(ids: string[]): void }) {
  const [turn, setTurn] = useState<Turn>();
  const [contents, setContents] = useState<Artifact[]>();
  useEffect(() => void client.call("turns", { threadId }).then(async (turns) => {
    const last = turns.at(-1);
    setTurn(last);
    if (last) setContents(await client.call("cards", { threadId, cards: inRow(last).map(({ id, rev }) => ({ id, rev })) }));
  }), [client, threadId]);
  return <main style={{ width: 760, margin: "40px auto" }}>{turn ? <ChatCards turn={turn} contents={contents} look={look} show={show} /> : null}<p>Reply</p></main>;
}

const look: Look = { mediaUrl: (file) => `/api/media/${file}`, Markdown, Icon };
const load = (threadId: string, cards: { id: string; rev: number }[]) => clientOf(threadId).call("cards", { threadId, cards });
/** The list, the canvas it opens and the way back. In bb the button is in the title bar. */
function List({ phone }: { phone: boolean }) {
  const [canvases, setCanvases] = useState<Listed[]>();
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState<{ threadId: string; card?: string }>();
  const read = useCallback(() => {
    setFailed(false);
    clientOf(address).call("list", {}).then((all) => setCanvases(all.filter((c) => c.threadId.startsWith(address))), () => setFailed(true));
  }, []);
  useEffect(read, [read]);
  /** The event "reread" = bb reads the list again after a change. */
  useEffect(() => {
    window.addEventListener("reread", read);
    return () => window.removeEventListener("reread", read);
  }, [read]);
  if (at && phone) return <p>Chat of {at.threadId}</p>;
  if (at) return <><button type="button" style={{ position: "fixed", zIndex: 9, right: 0 }} onClick={() => setAt(undefined)}>Canvases</button><App threadId={at.threadId} cards={at.card ? [at.card] : undefined} /></>;
  return <ListPage canvases={canvases} failed={failed} retry={read} compact={phone} look={look} load={load} open={(threadId, card) => setAt({ threadId, card })} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("harness: #root missing");
createRoot(root).render(params.has("list") ? <List phone={params.has("phone")} /> : <App threadId={address} />);
