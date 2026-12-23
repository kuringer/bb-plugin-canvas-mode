// The canvas of one thread: React Flow with the cards of 1 surface (the canvas or an open folder), the full view of a
// card, the bars, the trash and the dock with bb's composer.
import { Background, BackgroundVariant, type NodeTypes, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Box, Snapshot } from "../shared/model";
import { ArtifactCard, CardContext } from "./ArtifactCard";
import { CommentContext, CommentOverlay, useAnnotations } from "./Comments";
import { NOTE, useCanvasMenu } from "./canvasMenu";
import { Dock, type Notice } from "./Dock";
import { DropContext, FolderCard } from "./Folder";
import { FullView } from "./FullView";
import { type Host, HostContext, type SendRequest, useHost } from "./host";
import { type ArtifactNode, NONE } from "./nodes";
import { TopBar, ViewControls } from "./TopBar";
import { TrashPanel } from "./TrashPanel";
import { readingOrder } from "./tidy";
import { useCanvasKeys } from "./useCanvasKeys";
import { useCardDrag } from "./useCardDrag";
import { DropLayer, useDrop } from "./useDrop";
import { useFrameGuard } from "./useFrameGuard";
import { useKeyMoves } from "./useKeyMoves";
import { useOrganize } from "./useOrganize";
import { usePlaces } from "./usePlaces";
import { useUndo } from "./useUndo";
import "./canvas.css";
import "./organize.css";

const nodeTypes: NodeTypes = { artifact: ArtifactCard, folder: FolderCard };
/** The user touched the view this recently: a new artifact must not move it away from them. */
const HANDS_ON_MS = 4000;
const NOTICE_MS = 8000;
const afterPaint = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

function Canvas({ threadId }: { threadId: string }) {
  const { client, changed, thread, send } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const [nodes, setNodes, onNodesChange] = useNodesState<ArtifactNode>([]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The open folder, null = the canvas. */
  const [folder, setFolder] = useState<string | null>(null);
  /** The card in the full view and where it was on the screen. */
  const [full, setFullCard] = useState<{ id: string; from: DOMRect | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const last = useRef<Snapshot | null>(null);
  const noteSaves = useRef(new Set<() => Promise<boolean>>());
  const resizeFrom = useRef<Box | null>(null);
  const handsOn = useRef(0);
  const noticeId = useRef(0);
  const folderRef = useRef(folder);
  /** Where the user left the canvas when they opened a folder. */
  const canvasView = useRef<Viewport | null>(null);
  const now = useRef({ open, full });
  now.current = { open, full };
  useFrameGuard();

  const say = useCallback((text: string, action: string, run: () => void) => {
    const id = ++noticeId.current;
    setNotice({ id, text, action, run: () => { setNotice(null); run(); } });
    window.setTimeout(() => setNotice((n) => (n?.id === id ? null : n)), NOTICE_MS);
  }, []);
  /** Answers false, so that a save can end with it: `.then(() => true, fail("..."))`. */
  const fail = useCallback((what: string) => (e: unknown) => {
    setError(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }, []);

  const frame = useCallback((ids?: string[], duration = 300) => {
    // Reserve two chip rows before the first pick. Once visible, they are part of the measured dock.
    const bottom = (dock.current?.offsetHeight ?? 160) + (dock.current?.querySelector(".p-chips") ? 28 : 100);
    void flow.fitView({ ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}), padding: { top: "64px", left: "32px", right: "32px", bottom: `${bottom}px` }, maxZoom: 1, minZoom: 0.15, duration });
  }, [flow]);
  // bb's composer and messages load after the canvas and make the dock taller, bb's bottom bar makes the canvas lower: until the user touches the view, it adapts.
  useEffect(() => {
    if (!dock.current || !root.current) return;
    const size = new ResizeObserver(() => {
      root.current?.style.setProperty("--p-dock-h", `${dock.current?.offsetHeight ?? 0}px`);
      if (last.current?.artifacts.length && handsOn.current === 0 && !now.current.full) frame();
    });
    size.observe(dock.current);
    size.observe(root.current);
    return () => size.disconnect();
  }, [frame]);
  const visible = useCallback((a: Box) => {
    const area = root.current?.getBoundingClientRect();
    if (!area) return true;
    const from = flow.flowToScreenPosition({ x: a.x, y: a.y });
    const to = flow.flowToScreenPosition({ x: a.x + a.w, y: a.y + a.h });
    return from.x >= area.left && from.y >= area.top && to.x <= area.right && to.y <= area.bottom - (dock.current?.offsetHeight ?? 0);
  }, [flow]);

  const applyRef = useRef<(s: Snapshot) => void>(() => {});
  const goRef = useRef<(to: string | null, focus?: string[]) => void>(() => {});
  const undo = useUndo({ say, fail, show: useCallback((surface: string | null) => { if (surface !== folderRef.current || now.current.full) goRef.current(surface); }, []) });
  const places = usePlaces({ root, client, threadId, folder: folderRef, last, setNodes, apply: applyRef, fail, undo });
  const { settle, carried, gesture, save, hold, remember, inOrder } = places;

  const setOpen = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setOpenId(id);
  }, []);
  const setFull = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setOpenId(null);
    const before = now.current.full;
    if (id === null) {
      setFullCard(null);
      const at = before ? flow.getNode(before.id) : undefined;
      if (at && !visible({ ...at.position, w: at.width ?? 0, h: at.height ?? 0 })) frame([at.id]);
      root.current?.focus({ preventScroll: true });
      return;
    }
    const from = before?.from ?? root.current?.querySelector(`.react-flow__node[data-id="${id}"]`)?.getBoundingClientRect() ?? null;
    setFullCard({ id, from });
    setNodes((prev) => prev.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
  }, [flow, frame, visible, setNodes]);
  /** Shows a surface. `carry` = cards the user holds in the hand, `focus` = cards to bring into view. */
  const go = useCallback((to: string | null, focus?: string[], carry: readonly string[] = []) => {
    setFullCard(null);
    setOpenId(null);
    // A new card may still move the view, except under the user's hand.
    handsOn.current = carry.length ? Date.now() : 0;
    const from = folderRef.current;
    if (from === null && to !== null) canvasView.current = flow.getViewport();
    folderRef.current = to;
    setFolder(to);
    carried.current = new Set(carry);
    if (from !== to) setNodes((prev) => prev.filter((n) => carry.includes(n.id)));
    settle();
    root.current?.focus({ preventScroll: true });
    const cards = (last.current?.artifacts ?? []).filter((a) => a.parent === to && !carry.includes(a.id));
    if (focus) return afterPaint(() => frame(focus));
    if (from === to) return;
    if (to === null && canvasView.current) {
      handsOn.current = Date.now();
      return void flow.setViewport(canvasView.current);
    }
    if (cards.length) afterPaint(() => frame(cards.map((a) => a.id), 0));
    else void flow.setViewport({ x: 120, y: 120, zoom: 1 });
  }, [flow, frame, carried, setNodes, settle]);
  goRef.current = go;

  const apply = useCallback((next: Snapshot) => {
    const before = last.current;
    if (before && next.version < before.version) return;
    const surface = folderRef.current;
    last.current = next;
    setSnapshot(next);
    setError(null);
    const gone = (id: string) => !next.artifacts.some((a) => a.id === id);
    // Someone deleted what is open.
    if (now.current.full && gone(now.current.full.id)) setFullCard(null);
    if (surface !== null && gone(surface)) goRef.current(null);
    else settle();
    if (!before) {
      if (next.artifacts.length > 0) afterPaint(() => frame());
      return;
    }
    const seen = new Set(before.artifacts.map((a) => a.id));
    const added = next.artifacts.filter((a) => !seen.has(a.id) && a.createdBy === "agent");
    const wasEmpty = !before.artifacts.some((a) => a.parent === surface);
    const elsewhere = added.filter((a) => a.parent !== folderRef.current);
    const [other] = elsewhere;
    const away = now.current.full !== null;
    const fresh = added.filter((a) => a.parent === folderRef.current && (away || !visible(a)));
    const [first] = fresh;
    const show = (a: Artifact, all: Artifact[]) => say(`Added${a.parent === folderRef.current ? "" : ` ${a.parent === null ? "on the canvas" : `to ${next.artifacts.find((f) => f.id === a.parent)?.title}`}`}: ${a.title}`, "Show", () => goRef.current(a.parent, all.filter((o) => o.parent === a.parent).map((o) => o.id)));
    // The first card of an empty canvas would otherwise stay in the corner.
    const here = added.length > elsewhere.length;
    if (first ? !away : here && wasEmpty) {
      // The new card must be measured before fitView can see it.
      if (now.current.open === null && Date.now() - handsOn.current > HANDS_ON_MS) return afterPaint(() => frame());
    }
    if (first) show(first, fresh);
    else if (other) show(other, elsewhere);
  }, [frame, visible, say, settle]);
  applyRef.current = apply;

  // The first load also compares the queue with bb, so it repeats until it succeeds; every later signal only reads.
  const opened = useRef(false);
  const load = useCallback(() => {
    client.call(opened.current ? "canvas" : "open", { threadId }).then((s) => {
      opened.current = true;
      apply(s);
    }, fail("The canvas did not load"));
  }, [client, threadId, apply, fail]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changed` is the signal to read again
  useEffect(load, [threadId, changed]);

  const organize = useOrganize({ client, threadId, folder: folderRef, last, apply: applyRef, setNodes, setOpen, go, say, fail, places, undo });
  const { remove, rename } = organize;
  const keys = useKeyMoves({ onNodesChange, save, hold: useCallback((ids: string[]) => { remember(ids); hold(ids); }, [remember, hold]) });
  const drop = useDrop({ root, folder: folderRef, open: useCallback((to: string | null, carry: readonly string[]) => go(to, undefined, carry), [go]) });
  const { startDrag, stopDrag } = useCardDrag({ drop, places, organize, folder: folderRef, go });

  const addNote = useCallback(async (at: { x: number; y: number }) => {
    handsOn.current = Date.now();
    const surface = folderRef.current;
    try {
      const note = await client.call("addNote", { threadId, text: "", x: at.x - NOTE.w / 2, y: at.y - NOTE.h / 2, parent: surface });
      undo.push({ ids: [note.id], done: Promise.resolve(true), surface, back: async () => apply(await inOrder(() => client.call("remove", { threadId, ids: [note.id] }))) });
      apply(await client.call("canvas", { threadId }));
      setOpenId(note.id);
    } catch (e) {
      fail("The note was not added")(e);
    }
  }, [client, threadId, apply, inOrder, fail, undo]);
  const middle = () => {
    const r = root.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 0) / 2, y: (r?.top ?? 0) + ((r?.height ?? 0) - (dock.current?.offsetHeight ?? 0)) / 2 });
  };

  const offerSave = useCallback((note: () => Promise<boolean>) => {
    noteSaves.current.add(note);
    return () => void noteSaves.current.delete(note);
  }, []);
  const working = useMemo(() => (thread?.busy && snapshot ? new Set(snapshot.working) : NONE), [thread?.busy, snapshot]);
  const cards = useMemo(() => ({
    working,
    open,
    setOpen,
    full: full?.id ?? null,
    setFull,
    enter: (id: string) => go(id),
    rename,
    offerSave,
    saveNote: (id: string, baseRev: number, text: string) => client.call("saveNote", { threadId, id, baseRev, text }),
    onResizeStart: (id: string, from: Box) => {
      resizeFrom.current = from;
      gesture([id]);
    },
    onResizeEnd: (id: string, to: Box) => {
      const from = resizeFrom.current;
      const changed = (["x", "y", "w", "h"] as const).filter((k) => to[k] !== from?.[k]);
      save([{ id, ...Object.fromEntries(changed.map((k) => [k, to[k]])) }]);
    },
  }), [working, open, setOpen, full, setFull, go, rename, offerSave, client, threadId, save, gesture]);

  const comments = useAnnotations({ root, threadId, snapshot, apply, setOpen, fail });
  const all = snapshot?.artifacts ?? [];
  const fullCard = all.find((a) => a.id === full?.id);
  const selected = nodes.filter((n) => n.selected);
  const menu = useCanvasMenu({ nodes, setNodes, folder, folders: all.filter((a) => a.kind === "folder"), open, setOpen, setFull, go, comments, addNote, frame, organize });
  const submit = async (request: SendRequest) => {
    if (!await comments.flush()) throw new Error("The comment was not saved. Try to send it again.");
    const ids = fullCard ? [fullCard.id] : selected.map((n) => n.id);
    // A note the user has just written belongs to this message. A refusal here puts the message back into the composer.
    if ((await Promise.all([...noteSaves.current].map((note) => note()))).includes(false)) {
      throw new Error("The note was not saved. Try to send it again.");
    }
    const context = await client.call("compose", { threadId, selected: ids, folder, locations: [...comments.locations.current.values()] });
    const delivered = await send(threadId, { ...request, input: [...request.input, { type: "text", text: context.text, mentions: [], visibility: "agent-only" }] });
    const at = delivered.delivery === "queued" ? { queueId: delivered.queuedMessage.id } : delivered.messageSequence === null ? {} : { sequence: delivered.messageSequence };
    if (context.comments.length && ids.length) setNodes((prev) => prev.map((n) => ids.includes(n.id) ? { ...n, selected: false } : n));
    // The message is out: a failure here must not put it back into the composer. The changes only repeat next time.
    await client.call("sent", { threadId, version: context.version, selected: ids, comments: context.comments, ...at }).then(apply, fail("The message was sent, but its confirmation was not saved"));
  };

  const press = useCanvasKeys({
    selected, folder, full: !!full, open, commenting: comments.mode, setNodes, setOpen, setFull, go, organize,
    undo: () => {
      if (!undo.any()) return false;
      setNotice(null);
      void undo.undo();
      return true;
    },
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: shortcuts of the whole canvas, every action also has a button
    <div
      className="p-canvas"
      data-commenting={comments.mode || undefined}
      data-over={drop.target ? "" : undefined}
      ref={root}
      tabIndex={-1}
      onPointerDownCapture={() => { handsOn.current = Date.now(); }}
      onDoubleClick={(e) => {
        if (!comments.mode && (e.target as HTMLElement).classList.contains("react-flow__pane")) void addNote(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}
      onKeyDownCapture={(e) => {
        if (e.key.startsWith("Arrow")) handsOn.current = Date.now();
        keys.onKeyDownCapture(e);
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("textarea, input, [contenteditable=true], [role=menu]")) return;
        if (press(e)) e.preventDefault();
      }}
    >
      <CommentContext.Provider value={comments}>
      <CardContext.Provider value={cards}>
        <DropContext.Provider value={drop.target?.kind === "folder" ? { id: drop.target.id, opening: drop.opening } : null}>
        <ReactFlow<ArtifactNode>
          nodes={nodes}
          nodeTypes={nodeTypes}
          onNodesChange={keys.moveNodes}
          onNodeDragStart={(e, _, moved) => startDrag(e, moved)}
          onNodeDragStop={(_, __, moved) => stopDrag(moved)}
          onSelectionDragStart={(e, moved) => startDrag(e, moved)}
          onSelectionDragStop={(_, moved) => stopDrag(moved)}
          autoPanOnNodeDrag={drop.target === null}
          onNodesDelete={(gone) => remove(gone.map((n) => n.id))}
          nodesDraggable={!comments.mode}
          nodesFocusable={!comments.mode}
          elementsSelectable={!comments.mode}
          selectionKeyCode={comments.mode ? null : "Shift"}
          deleteKeyCode={open || full || comments.mode ? null : ["Delete", "Backspace"]}
          onMoveStart={(e) => { if (e) handsOn.current = Date.now(); }}
          onMoveEnd={(e) => { if (e) handsOn.current = Date.now(); }}
          onPaneClick={() => setOpen(null)}
          onNodeContextMenu={(e, node) => menu.open(e, [node])}
          onSelectionContextMenu={menu.open}
          onPaneContextMenu={(e) => menu.open(e, [])}
          panOnScroll
          zoomOnDoubleClick={false}
          nodesConnectable={false}
          minZoom={0.1}
          maxZoom={3}
          nodeDragThreshold={3}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} />
        </ReactFlow>
        </DropContext.Provider>
        {fullCard ? <FullView artifact={fullCard} cards={readingOrder(all.filter((a) => a.parent === fullCard.parent && a.kind !== "folder"))} from={full?.from ?? null} /> : null}
      </CardContext.Provider>
      {error ? <div className="ds-banner p-error" role="alert"><span>{error}</span><button type="button" className="ds-btn" onClick={load}>Try again</button></div> : null}
      {snapshot && nodes.length === 0 && !drop.drag ? (
        <div className="p-empty">
          <h2>{folder === null ? "The canvas is empty" : "The folder is empty"}</h2>
          <p>{folder === null ? "Tell the agent below what to make. Double-click the canvas to add a note." : "Drag cards into it, or tell the agent below what to make here."}</p>
        </div>
      ) : null}
      <TopBar
        folder={all.find((a) => a.id === folder)}
        full={fullCard}
        working={!!fullCard && working.has(fullCard.id)}
        over={drop.target?.kind === "canvas"}
        actions={open || full || comments.mode || drop.drag ? [] : menu.actions()}
        onGo={(to) => (to === folder ? setFull(null) : go(to))}
      />
      {fullCard ? null : <ViewControls onFit={() => frame()} onNote={() => { if (comments.mode) comments.toggle(); void addNote(middle()); }} />}
      <Dock
        ref={dock}
        threadId={threadId}
        selected={fullCard ? [fullCard] : selected.map((n) => n.data.artifact)}
        full={!!fullCard}
        notice={notice}
        onUnselect={(id) => setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, selected: false } : n)))}
        onSubmit={submit}
      />
      {fullCard || drop.drag ? null : (
        <TrashPanel
          count={snapshot?.trashed ?? 0}
          version={snapshot?.version ?? 0}
          load={() => client.call("trash", { threadId })}
          onRestore={(item, at) => void organize.putBack(item, at && flow.screenToFlowPosition(at))}
          onEmpty={organize.empty}
        />
      )}
      <DropLayer root={root} folder={folder} drop={drop} />
      <CommentOverlay />
      {menu.view}
      </CommentContext.Provider>
    </div>
  );
}

export function CanvasPage({ threadId, host }: { threadId: string; host: Host }) {
  return (
    <HostContext.Provider value={host}>
      <div className="ds ds-container p-app">
        <ReactFlowProvider>
          <Canvas threadId={threadId} />
        </ReactFlowProvider>
      </div>
    </HostContext.Provider>
  );
}
