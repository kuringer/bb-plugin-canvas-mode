// bb-plugin-canvas-mode frontend entry: the only file that imports the SDK. It gives app/CanvasPage.tsx bb's composer,
// timeline and data through Host (e2e/harness gives it stand-ins). The canvas itself loads only when it is opened.
import {
  definePluginApp,
  experimental_FollowUpComposer as FollowUpComposer,
  experimental_Icon as Icon,
  experimental_lazy,
  experimental_THREAD_ACTION_GROUPS as GROUPS,
  experimental_useSidebarThreads,
  experimental_useThread,
  Markdown,
  ThreadChat,
  ThreadTitle,
  useBbNavigate,
  useComposers,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { type ComponentProps, useEffect, useMemo, useState } from "react";
import type { ComposerProps, Host, SendRequest } from "./app/host";
import type { Contract } from "./shared/contract";
import "./app/bb-ds.css";
import "./app/head.css";

type FollowUp = Parameters<ComponentProps<typeof FollowUpComposer>["onSubmit"]>[0];
const CanvasPage = experimental_lazy(() => import("./app/CanvasPage").then((m) => ({ default: m.CanvasPage })));

/** Canvas is for the Mac: on a phone the thread stays a normal chat. */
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

const threadOf = (subPath: string) => decodeURIComponent(subPath.split("/")[0] ?? "");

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

  const { thread } = state;
  const status = thread?.runtime.displayStatus;
  const host = useMemo<Host>(
    () => ({
      client,
      thread: thread
        ? { busy: status !== "idle" && status !== "error", waiting, projectId: thread.projectId, environmentId: thread.environmentId, providerId: thread.providerId }
        : null,
      changed,
      send: (id, request) => sdk.threads.send({ threadId: id, ...(request as SendRequest & FollowUp) }),
      toChat: () => navigate.toThread(threadId),
      imageUrl: (file) => `/api/v1/plugins/canvas-mode/http/image?f=${encodeURIComponent(file)}`,
      Composer: HostComposer,
      Timeline: HostTimeline,
      Markdown,
      Icon,
    }),
    [client, sdk, navigate, threadId, thread, status, waiting, changed],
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
  return <CanvasPage key={threadId} threadId={threadId} host={host} />;
}

function HeadTitle({ subPath }: { subPath: string }) {
  return <ThreadTitle threadId={threadOf(subPath)} />;
}

function HeadSwitch({ subPath }: { subPath: string }) {
  const threadId = threadOf(subPath);
  const navigate = useBbNavigate();
  const client = useRpc<Contract>();
  return (
    <fieldset className="ds canvas-mode-switch" aria-label="Thread view">
      <button
        type="button"
        className="ds-tab"
        aria-pressed={false}
        onClick={() => {
          void client.call("leave", { threadId }).catch(() => {});
          navigate.toThread(threadId);
        }}
      >
        Chat
      </button>
      <button type="button" className="ds-tab" aria-pressed>Canvas</button>
    </fieldset>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "canvas",
    title: "Canvas",
    icon: "canvas-mode/canvas",
    path: "t",
    component: CanvasRoute,
    headerContent: HeadSwitch,
    experimental_headerTitle: HeadTitle,
    experimental_hideFromNavigation: true,
  });
  app.slots.experimental_threadAction({
    id: "open-canvas",
    title: "Canvas",
    icon: "canvas-mode/canvas",
    group: GROUPS.open,
    placement: "header",
    useData: useCompact,
    item: ({ thread, data: compact, navigate }) =>
      compact ? null : { label: "Canvas", detail: "Open the thread as a canvas", icon: "canvas-mode/canvas", run: () => navigate.toPluginPanel("t", { subPath: thread.id }) },
  });
});
