// bb-plugin-canvas-mode frontend entry: the only file that uses bb's app SDK at runtime. It gives app/CanvasPage.tsx bb's composer,
// timeline and data through Host (e2e/harness gives it stand-ins). The canvas itself loads only when it is opened.
import {
  definePluginApp,
  type ExperimentalMessageMetadataProps,
  type ExperimentalThreadRowMetadataProps,
  experimental_lazy,
  experimental_threadDisplayTitle,
  experimental_useConversationOutline,
  experimental_useRpcKeyedQuery,
  experimental_useRpcQuery,
  experimental_useSidebarThreads,
  experimental_useThread,
  experimental_FollowUpComposer as FollowUpComposer,
  experimental_THREAD_ACTION_GROUPS as GROUPS,
  experimental_Icon as Icon,
  Markdown,
  ThreadChat,
  ThreadTitle,
  useBbNavigate,
  useComposer,
  useComposers,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  useSdk,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { type ComponentProps, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { inRow } from "./app/chatRow";
import { type ComposerProps, type Host, type Look, type SendRequest, ShowContext } from "./app/host";
import { forget } from "./app/listPlace";
import { type Contract, contract } from "./shared/contract";
import type { Listed, Turn } from "./shared/model";
import "./app/bb-ds.css";
import "./app/head.css";

type FollowUp = Parameters<ComponentProps<typeof FollowUpComposer>["onSubmit"]>[0];
const CanvasPage = experimental_lazy(() => import("./app/CanvasPage").then((m) => ({ default: m.CanvasPage })));

const ChatCards = experimental_lazy(() => import("./app/ChatCards").then((m) => ({ default: m.ChatCards })));

const ListPage = experimental_lazy(() => import("./app/ListPage").then((m) => ({ default: m.ListPage })));

const look: Look = {
  mediaUrl: (file) => `/api/v1/plugins/canvas-mode/http/media?f=${encodeURIComponent(file)}`,
  Markdown,
  Icon,
};

/** On narrow screens the thread stays a normal chat. */
const COMPACT = "(max-width: 767px)";
function useCompact(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT).matches);
  useEffect(() => {
    const query = window.matchMedia(COMPACT);
    const change = () => setCompact(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return compact;
}

/** Addresses of the pages: 1 canvas and the list of all. */
const CANVAS = "t";
const LIST = "all";
/** `<thread>` or `<thread>/<card>,<card>`: the cards to bring into view. */
const threadOf = (subPath: string) => decodeURIComponent(subPath.split("/")[0] ?? "");
const cardsOf = (subPath: string) => decodeURIComponent(subPath.split("/")[1] ?? "").split(",").filter(Boolean);

function HostComposer({ threadId, thread, destination, onSubmit }: ComposerProps) {
  // The host refuses empty drafts. Never offer the shortcut alongside typed text, mentions or attachments.
  const composer = useComposers().find(({ scope }) => scope.kind === "threads" && scope.threadIds.length === 1 && scope.threadIds[0] === threadId);
  return (
    <FollowUpComposer
      threadIds={[threadId]}
      projectId={thread?.projectId ?? null}
      environmentId={thread?.environmentId ?? null}
      providerId={thread?.providerId ?? null}
      draftKey={`canvas-mode:${threadId}`}
      placeholder="Say what to make or change"
      submitLabel="Send to the thread"
      steerable={thread?.busy ?? false}
      destination={destination(composer?.isEmpty ?? true)}
      onSubmit={onSubmit}
    />
  );
}
const HostTimeline = ({ threadId }: { threadId: string }) => <ThreadChat threadId={threadId} variant="timeline" />;

function CanvasRoute({ subPath }: { subPath: string }) {
  const threadId = threadOf(subPath);
  const client = useRpc<Contract>();
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const compact = useCompact();
  useEffect(() => forget, []);
  const settings = useSettings();
  const start = settings.isLoading && !settings.values ? null : settings.values?.start === "whole" ? "whole" : "last";
  const navigation = settings.values?.navigation === true;
  const state = experimental_useThread(threadId);
  const waiting = experimental_useSidebarThreads().threads.some((t) => t.id === threadId && t.hasPendingInteraction);
  const [changed, setChanged] = useState(0);
  useRealtime("changed", (payload) => {
    if ((payload as { threadId?: string } | null)?.threadId === threadId) setChanged((n) => n + 1);
  });
  // Signals sent while the connection was down are lost: read again when it is back.
  const connection = useRealtimeConnectionState();
  useEffect(() => {
    if (connection === "connected") setChanged((n) => n + 1);
  }, [connection]);

  const show = useMemo(() => cardsOf(subPath), [subPath]);
  const { thread } = state;
  const status = thread?.runtime.displayStatus;
  const host = useMemo<Host>(
    () => ({
      client,
      thread: thread
        ? { busy: status !== "idle" && status !== "error", waiting, projectId: thread.projectId, environmentId: thread.environmentId, providerId: thread.providerId }
        : null,
      start,
      navigation,
      changed,
      send: (id, request) => sdk.threads.send({ threadId: id, ...(request as SendRequest & FollowUp) }),
      uploadUrl: (id, at) => `/api/v1/plugins/canvas-mode/http/upload?id=${id}&at=${at}`,
      toChat: () => navigate.toThread(threadId),
      toThread: navigate.toThread,
      Title,
      ...look,
      Composer: HostComposer,
      Timeline: HostTimeline,
    }),
    [client, sdk, navigate, threadId, thread, status, waiting, start, navigation, changed],
  );

  if (state.status === "notFound" || compact) {
    return (
      <div className="ds">
        <div className="ds-empty">
          <h2>{compact ? "The canvas works on a computer only" : "Thread not found"}</h2>
          <p>{compact ? "On a phone, go on in the chat. It is the same thread." : "The thread was deleted or the link is wrong."}</p>
          {compact ? <button type="button" className="ds-btn ds-btn-primary" onClick={() => navigate.toThread(threadId)}>Open chat</button> : null}
        </div>
      </div>
    );
  }
  return <CanvasPage key={threadId} threadId={threadId} host={host} show={show.length ? show : undefined} />;
}

function ListRoute() {
  const client = useRpc<Contract>();
  const navigate = useBbNavigate();
  const compact = useCompact();
  const { data, error, refetch } = experimental_useRpcQuery({ contract, method: "list", input: {} });
  const load = useCallback((threadId: string, cards: Listed["covers"]) => client.call("cards", { threadId, cards }), [client]);
  return (
    <ListPage canvases={data} failed={error !== null} retry={() => void refetch()} compact={compact} look={look} load={load}
      open={(threadId, card) => (compact ? navigate.toThread(threadId) : navigate.toPluginPanel(CANVAS, { subPath: card ? `${threadId}/${card}` : threadId }))} />
  );
}

const useCounts = (threadIds: string[], enabled: boolean): Record<string, number> =>
  experimental_useRpcKeyedQuery({ contract, method: "counts", keys: threadIds, enabled: enabled && threadIds.length > 0 }).data ?? {};
const cardsText = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/** bb's title shows only threads of the sidebar: an archived or a side thread would have none. */
function Title({ threadId }: { threadId: string }) {
  const listed = experimental_useSidebarThreads().threads.some((t) => t.id === threadId);
  const { thread } = experimental_useThread(threadId);
  if (listed) return <ThreadTitle threadId={threadId} />;
  return thread ? <>{experimental_threadDisplayTitle(thread)}</> : null;
}

/** The title of a thread with Chat | Canvas before it: the same place in the chat and on the canvas. */
function Head({ threadId, view }: { threadId: string; view: "chat" | "canvas" }) {
  const navigate = useBbNavigate();
  const compact = useCompact();
  // An address without a thread: one bad id would refuse the counts of the whole list.
  const count = useCounts(threadId ? [threadId] : [], !compact)[threadId] ?? 0;
  const title = <span className="canvas-mode-title"><Title threadId={threadId} /></span>;
  if (compact) return title;
  return (
    <div className="canvas-mode-head">
      {view === "canvas" ? (
        <span className="ds canvas-mode-back">
          <button type="button" className="ds-tab" title="All canvases" onClick={() => navigate.toPluginPanel(LIST)}><Icon name="ArrowLeft" className="ds-ic" />Canvases</button>
        </span>
      ) : null}
      <fieldset className="ds canvas-mode-switch" aria-label="Thread view">
        <button type="button" className="ds-tab" aria-pressed={view === "chat"} onClick={() => view === "chat" || navigate.toThread(threadId)}>Chat</button>
        <button type="button" className="ds-tab" aria-pressed={view === "canvas"} title={count ? cardsText(count) : undefined} onClick={() => view === "canvas" || navigate.toPluginPanel(CANVAS, { subPath: threadId })}>
          Canvas{count ? <span className="canvas-mode-n">{count}</span> : null}
        </button>
      </fieldset>
      {title}
    </div>
  );
}
const ChatHead = ({ threadId }: { threadId: string }) => <Head threadId={threadId} view="chat" />;
const CanvasHead = ({ subPath }: { subPath: string }) => <Head threadId={threadOf(subPath)} view="canvas" />;

function RowCount({ thread, data }: ExperimentalThreadRowMetadataProps<Record<string, number>>) {
  const count = data[thread.id];
  return count ? <span className="canvas-mode-count" title="On the canvas of this thread"><Icon name="canvas-mode/canvas" className="canvas-mode-ic" />{cardsText(count)}</span> : null;
}

type Message = ExperimentalMessageMetadataProps["message"];
/** The cards of a turn, at its last reply. */
function TurnCards({ message, turn }: { message: Message; turn: Turn }) {
  const { threadId } = message;
  const navigate = useBbNavigate();
  const showHere = useContext(ShowContext);
  const { items } = experimental_useConversationOutline(threadId, "assistant");
  const at = items.findIndex((m) => m.id === message.id);
  const next = items[at + 1];
  const last = at >= 0 && (!next || (turn.until !== null && next.messageSeq > turn.until));
  const { data } = experimental_useRpcQuery({ contract, method: "cards", input: { threadId, cards: inRow(turn).map(({ id, rev }) => ({ id, rev })) }, enabled: last });
  // A new revision is a new question: until its answer comes, the pictures stay as they were.
  const before = useRef(data);
  useEffect(() => { if (data) before.current = data; }, [data]);
  const contents = data ?? before.current;
  if (!last) return null;
  return <ChatCards turn={turn} contents={contents} look={look} show={showHere ?? ((ids) => navigate.toPluginPanel(CANVAS, { subPath: `${threadId}/${ids.join(",")}` }))} />;
}
function MessageCards({ message }: ExperimentalMessageMetadataProps) {
  const compact = useCompact();
  const { threadId, messageSeq } = message;
  const turns = experimental_useRpcQuery({ contract, method: "turns", input: { threadId }, enabled: message.role === "assistant" && !compact }).data;
  const turn = message.role === "assistant" && !compact ? turns?.find((t) => messageSeq > t.after && (t.until === null || messageSeq <= t.until)) : undefined;
  return turn ? <TurnCards message={message} turn={turn} /> : null;
}

const THREAD = /\bthr_[a-z0-9]+/g;
/** Over the message box of a new thread: with the pill in the message it starts on the canvas of the thread it goes on from. */
function ShareOffer() {
  const composer = useComposer();
  const { text, draft } = composer;
  const named = [...draft.mentions.flatMap((m) => (m.kind === "thread" ? [m.threadId] : [])), ...(text.match(THREAD) ?? [])];
  const has = draft.mentions.some((m) => m.kind === "plugin" && m.pluginId === "canvas-mode");
  const counts = useCounts([...new Set(named)], !has);
  const from = has ? undefined : named.find((id) => counts[id]);
  return from ? <ShareFrom threadId={from} count={counts[from] ?? 0} add={(label) => composer.insert({ provider: "canvas", id: from, label }, { at: "end" })} /> : null;
}
function ShareFrom({ threadId, count, add }: { threadId: string; count: number; add(label: string): void }) {
  const { thread } = experimental_useThread(threadId);
  if (!thread) return null;
  const title = experimental_threadDisplayTitle(thread);
  return (
    <div className="ds canvas-mode-offer">
      <Icon name="canvas-mode/canvas" className="canvas-mode-ic" />
      <span><b>{title}</b> has {cardsText(count)} on its canvas.</span>
      <button type="button" className="ds-btn" onClick={() => add(`Canvas: ${title}`)}>Share its canvas</button>
    </div>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({ id: "share", scopes: ["new-thread"], banners: [{ id: "share", chrome: "bare", component: ShareOffer }] });
  app.slots.experimental_messageMetadata({ id: "cards", component: MessageCards });
  app.slots.navPanel({
    id: "canvases",
    title: "Canvases",
    icon: "canvas-mode/canvas",
    path: LIST,
    component: ListRoute,
  });
  app.slots.navPanel({
    id: "canvas",
    title: "Canvas",
    icon: "canvas-mode/canvas",
    path: CANVAS,
    component: CanvasRoute,
    experimental_headerTitle: CanvasHead,
    experimental_hideFromNavigation: true,
  });
  app.slots.experimental_threadHeaderTitle({ id: "head", component: ChatHead });
  app.slots.experimental_threadRowMetadata<Record<string, number>>({
    id: "count",
    useData: ({ threads }) => {
      const compact = useCompact();
      return useCounts(threads.map((t) => t.id), !compact);
    },
    component: RowCount,
  });
  // Also the way in when another plugin draws the title.
  app.slots.experimental_threadAction({
    id: "open-canvas",
    title: "Open canvas",
    icon: "canvas-mode/canvas",
    group: GROUPS.open,
    useData: useCompact,
    item: ({ thread, data: compact, navigate }) =>
      compact ? null : { label: "Open canvas", icon: "canvas-mode/canvas", run: () => navigate.toPluginPanel(CANVAS, { subPath: thread.id }) },
  });
});
