// The canvas of one thread: React Flow with the cards of 1 surface (the canvas or an open folder), the full view of a
// card, the bars, the trash and the dock with bb's composer.
import { Background, BackgroundVariant, type NodeTypes, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Box, Snapshot } from "../shared/model";
import { ArtifactCard, CardContext } from "./ArtifactCard";
import { CommentContext, CommentOverlay, useAnnotations } from "./Comments";
import { NOTE, useCanvasMenu } from "./canvasMenu";
import { Dock } from "./Dock";
import { EmptySurface } from "./EmptySurface";
import { DropContext, FolderCard } from "./Folder";
import { FullView } from "./FullView";
import { type Host, HostContext, LookContext, ShowContext, useHost } from "./host";
import { Links } from "./Links";
import { leanClient } from "./leanClient";
import { afterPaint } from "./motion";
import { type ArtifactNode, keepSame, NONE } from "./nodes";
import { TopBar, ViewControls } from "./TopBar";
import { TrashPanel } from "./TrashPanel";
import { readingOrder } from "./tidy";
import { useCanvasKeys, useHand } from "./useCanvasKeys";
import { useCardDrag } from "./useCardDrag";
import { DropLayer, useDrop } from "./useDrop";
import { useFrameGuard } from "./useFrameGuard";
import { useFraming } from "./useFraming";
import { useKeyMoves } from "./useKeyMoves";
import { useLastView } from "./useLastView";
import { useLinks } from "./useLinks";
import { addedText, useNotice } from "./useNotice";
import { useOrganize } from "./useOrganize";
import { usePlaces } from "./usePlaces";
import { useSelect } from "./useSelect";
import { useSubmit } from "./useSubmit";
import { useUndo } from "./useUndo";
import { inputProps, useWheel } from "./useWheel";
import "./canvas.css";
import "./links.css";
import "./organize.css";

const nodeTypes: NodeTypes = { artifact: ArtifactCard, folder: FolderCard };
/** The user touched the view this recently: a new artifact must not move it away from them. */
const HANDS_ON_MS = 4000;

function Canvas({ threadId, show }: { threadId: string; show?: readonly string[] }) {
  const { client: rpc, changed, thread, start } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const [nodes, setNodes, onNodesChange] = useNodesState<ArtifactNode>([]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditingId] = useState<string | null>(null);
  /** The open folder, null = the canvas. */
  const [folder, setFolder] = useState<string | null>(null);
  /** The card in the full view and where it was on the screen. */
  const [full, setFullCard] = useState<{ id: string; from: DOMRect | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<Snapshot | null>(null);
  const client = useMemo(() => leanClient(rpc, () => snapshotRef.current?.artifacts ?? []), [rpc]);
  const noteSaves = useRef(new Set<() => Promise<boolean>>());
  const resizeFrom = useRef<Box | null>(null);
  const handsOn = useRef(0);
  const folderRef = useRef(folder);
  /** Where the user left the canvas when they opened a folder. */
  const canvasView = useRef<Viewport | null>(null);
  const view = useRef({ editing, full });
  view.current = { editing, full };
  useFrameGuard();

  const { notice, say, dismiss } = useNotice();
  /** Answers false, so that a save can end with it: `.then(() => true, fail("..."))`. */
  const fail = useCallback((what: string) => (e: unknown) => {
    setError(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }, []);

  const { frame, visible, middle, untouched } = useFraming({ root, dock, handsOn, adapts: useCallback(() => !!snapshotRef.current?.artifacts.length && !view.current.full, []) });

  const applyRef = useRef<(s: Snapshot) => void>(() => {});
  const goRef = useRef<(to: string | null, focus?: string[]) => void>(() => {});
  const undo = useUndo({ say, fail, show: useCallback((surface: string | null) => {
    if (surface !== null && !snapshotRef.current?.artifacts.some((a) => a.id === surface && a.kind === "folder")) return;
    if (surface !== folderRef.current || view.current.full) goRef.current(surface);
  }, []) });
  const places = usePlaces({ root, client, threadId, folder: folderRef, snapshot: snapshotRef, setNodes, apply: applyRef, fail, undo });
  const { settle, carried, gesture, save, hold, remember, run } = places;

  const setEditing = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setEditingId(id);
  }, []);
  const setFull = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setEditingId(null);
    const before = view.current.full;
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
    setEditingId(null);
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
    const cards = (snapshotRef.current?.artifacts ?? []).filter((a) => a.parent === to && !carry.includes(a.id));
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
  /** Goes to these cards, wherever they lie; when they lie on more surfaces, to those next to the first one. */
  const showCards = useCallback((ids: readonly string[]) => {
    const cards = (snapshotRef.current?.artifacts ?? []).filter((a) => ids.includes(a.id));
    const [first] = cards;
    if (first) goRef.current(first.parent, cards.filter((a) => a.parent === first.parent).map((a) => a.id));
  }, []);
  const showRef = useRef(show);
  showRef.current = show;
  // The first load shows them itself, before it there is nothing to go to.
  useEffect(() => { if (show) showCards(show); }, [show, showCards]);

  const goBack = useLastView({ threadId, start, root, canvasView, handsOn, folder: folderRef, snapshot: snapshotRef, view, setFolder, setFull: setFullCard, untouched });

  // A card that returns from the trash is not news.
  const seen = useRef(new Set<string>());
  const apply = useCallback((got: Snapshot) => {
    const before = snapshotRef.current;
    if (before && got.version < before.version) return;
    const next = before ? keepSame(before, got) : got;
    const surface = folderRef.current;
    snapshotRef.current = next;
    setSnapshot(next);
    setError(null);
    const known = !before && !showRef.current ? goBack(next.artifacts) : null;
    const gone = (id: string) => !next.artifacts.some((a) => a.id === id);
    // Someone deleted what is open.
    if (view.current.full && gone(view.current.full.id)) setFullCard(null);
    if (surface !== null && gone(surface)) goRef.current(null);
    else settle();
    const added = next.artifacts.filter((a) => a.createdBy === "agent" && !seen.current.has(a.id));
    for (const a of added) seen.current.add(a.id);
    // Cards out of sight.
    const tell = (news: readonly Artifact[]) => {
      const [first] = news;
      if (first) say(addedText(first, folderRef.current, next.artifacts), "Show", () => goRef.current(first.parent, news.filter((a) => a.parent === first.parent).map((a) => a.id)));
    };
    if (known) return afterPaint(() => tell(added.filter((a) => !known.has(a.id) && (view.current.full || a.parent !== folderRef.current || !visible(a)))));
    if (!before) {
      if (next.artifacts.length > 0) afterPaint(() => {
        if (handsOn.current) return;
        const to = showRef.current;
        frame(undefined, to ? 0 : undefined);
        // From the whole canvas to the cards: the user sees where they lie.
        if (to) showCards(to);
      });
      return;
    }
    const wasEmpty = !before.artifacts.some((a) => a.parent === surface);
    const here = added.filter((a) => a.parent === folderRef.current);
    const inFull = view.current.full !== null;
    const unseen = here.filter((a) => inFull || !visible(a));
    // The first card of an empty canvas would otherwise stay in the corner.
    if (unseen.length ? !inFull : here.length && wasEmpty) {
      // The new card must be measured before fitView can see it.
      if (view.current.editing === null && Date.now() - handsOn.current > HANDS_ON_MS) {
        return afterPaint(() => { if (Date.now() - handsOn.current > HANDS_ON_MS) frame(); });
      }
    }
    tell(unseen.length ? unseen : added.filter((a) => !here.includes(a)));
  }, [frame, visible, say, settle, showCards, goBack]);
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
  useEffect(() => { if (start) load(); }, [threadId, changed, !!start]);

  const organize = useOrganize({ client, threadId, folder: folderRef, snapshot: snapshotRef, setNodes, setEditing, go, say, fail, places, undo });
  const { remove, rename } = organize;
  const keys = useKeyMoves({ onNodesChange, save, hold: useCallback((ids: string[]) => { remember(ids); hold(ids); }, [remember, hold]) });
  const drop = useDrop({ root, folder: folderRef, open: useCallback((to: string | null, carry: readonly string[]) => go(to, undefined, carry), [go]) });
  useHand(root, !!full);
  const { startDrag, stopDrag } = useCardDrag({ drop, places, organize, folder: folderRef, go });

  const addNote = useCallback(async (at: { x: number; y: number }) => {
    handsOn.current = Date.now();
    const surface = folderRef.current;
    try {
      const note = await client.call("addNote", { threadId, text: "", x: at.x - NOTE.w / 2, y: at.y - NOTE.h / 2, parent: surface });
      undo.push({ ids: [note.id], done: Promise.resolve(true), surface, back: () => run(() => client.call("remove", { threadId, ids: [note.id] })) });
      apply(await client.call("canvas", { threadId }));
      setEditingId(note.id);
    } catch (e) {
      fail("The note was not added")(e);
    }
  }, [client, threadId, apply, run, fail, undo]);

  const offerSave = useCallback((note: () => Promise<boolean>) => {
    noteSaves.current.add(note);
    return () => void noteSaves.current.delete(note);
  }, []);
  const working = useMemo(() => (thread?.busy ? new Set(snapshot?.working) : NONE), [thread?.busy, snapshot?.working]);
  const comments = useAnnotations({ root, threadId, snapshot, apply, setEditing, fail });
  const stopComments = () => { if (comments.mode) comments.toggle(); };
  const { selected, many, selecting, setSelecting, mark, ...select } = useSelect({ root, nodes, setNodes, handsOn, surface: folderRef, commenting: comments.mode, off: !!full, onStart: () => setEditing(null) });
  const off = comments.mode || !!full;
  const links = useLinks({ root, client, threadId, folder, snapshot, nodes, marked: selected.length, mark, off, places, undo, fail });
  useWheel({ root, handsOn, surface: folderRef, full: !!full, dragging: !!drop.drag || select.drawing || links.pulling });
  const cards = useMemo(() => ({
    working,
    many,
    editing,
    setEditing,
    full: full?.id ?? null,
    setFull,
    enter: go,
    rename,
    offerSave,
    saveNote: (id: string, baseRev: number, text: string) => client.call("saveNote", { threadId, id, baseRev, text }),
    readNote: async (id: string) => (await client.call("canvas", { threadId })).artifacts?.find((a) => a.id === id),
    onResizeStart: (id: string, from: Box) => {
      resizeFrom.current = from;
      gesture([id]);
    },
    onResizeEnd: (id: string, to: Box) => {
      const from = resizeFrom.current;
      const changed = (["x", "y", "w", "h"] as const).filter((k) => to[k] !== from?.[k]);
      save([{ id, ...Object.fromEntries(changed.map((k) => [k, to[k]])) }]);
    },
  }), [working, many, editing, setEditing, full, setFull, go, rename, offerSave, client, threadId, save, gesture]);

  const all = snapshot?.artifacts ?? [];
  const fullCard = all.find((a) => a.id === full?.id);
  const menu = useCanvasMenu({ nodes, mark, folder, folders: all.filter((a) => a.kind === "folder"), editing, setEditing, setFull, go, comments, addNote, frame, organize });
  const submit = useSubmit({ client, threadId, folder, ids: fullCard ? [fullCard.id] : selected.map((n) => n.id), comments, notes: noteSaves, links: links.flush, setNodes, apply, fail });

  const { press, own } = useCanvasKeys({
    root, selected, folder, full: !!full, editing, commenting: comments.mode, selecting, setSelecting, mark, setEditing, setFull, go, organize, links,
    undo: () => {
      if (!undo.any()) return false;
      dismiss();
      void undo.undo();
      return true;
    },
  });

  const busy = editing || full || comments.mode || drop.drag;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: shortcuts of the whole canvas, every action also has a button
    <div
      className="p-canvas"
      data-commenting={comments.mode || undefined}
      data-selecting={selecting || undefined}
      data-marked={(many && selected.length > 0 && !comments.mode) || undefined}
      data-over={drop.target ? "" : undefined}
      ref={root}
      tabIndex={-1}
      onPointerDownCapture={() => { handsOn.current = Date.now(); own(); }}
      onFocusCapture={own}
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
          onNodeClick={select.click}
          autoPanOnNodeDrag={drop.target === null}
          onNodesDelete={(gone) => remove(gone.map((n) => n.id))}
          nodesDraggable={!comments.mode}
          nodesFocusable={!comments.mode}
          elementsSelectable={!comments.mode}
          selectionKeyCode={null}
          deleteKeyCode={editing || full || comments.mode ? null : ["Delete", "Backspace"]}
          onMove={(e) => { if (e) handsOn.current = Date.now(); }}
          onMoveEnd={(e) => { if (e) handsOn.current = Date.now(); }}
          onPaneClick={() => { setEditing(null); links.select(null); }}
          onNodeContextMenu={(e, node) => menu.open(e, [node])}
          onPaneContextMenu={(e) => menu.open(e, [])}
          {...inputProps}
          nodesConnectable={false}
          nodeDragThreshold={3}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} />
          <Links root={root} nodes={nodes} actions={links} handsOn={handsOn} off={off} busy={!!busy || many || links.editing} />
        </ReactFlow>
        </DropContext.Provider>
        {fullCard ? <FullView artifact={fullCard} cards={readingOrder(all.filter((a) => a.parent === fullCard.parent && a.kind !== "folder"))} from={full?.from ?? null} /> : null}
      </CardContext.Provider>
      {error ? <div className="ds-banner p-error" role="alert"><span>{error}</span><button type="button" className="ds-btn" onClick={load}>Try again</button></div> : null}
      {snapshot && nodes.length === 0 && !drop.drag ? <EmptySurface folder={folder !== null} /> : null}
      <TopBar
        folder={all.find((a) => a.id === folder)}
        full={fullCard}
        working={!!fullCard && working.has(fullCard.id)}
        over={drop.target?.kind === "canvas"}
        actions={busy ? [] : menu.actions()}
        marking={selecting && !fullCard && !drop.drag}
        marked={busy ? 0 : selected.length}
        onMark={(on) => mark(() => on)}
        onGo={(to) => (to === folder ? setFull(null) : go(to))}
      />
      {fullCard ? null : <ViewControls selecting={selecting} onSelect={() => { stopComments(); setSelecting(!selecting); }} onFit={() => frame()} onNote={() => { stopComments(); void addNote(middle()); }} />}
      <ShowContext.Provider value={showCards}>
        <Dock
          ref={dock}
          threadId={threadId}
          selected={fullCard ? [fullCard] : selected.map((n) => n.data.artifact)}
          full={!!fullCard}
          notice={notice}
          onUnselect={(id) => mark((n) => id !== undefined && n.id !== id && !!n.selected)}
          onSubmit={submit}
        />
      </ShowContext.Provider>
      {fullCard || drop.drag ? null : (
        <TrashPanel
          count={snapshot?.trashed ?? 0}
          version={snapshot?.version ?? 0}
          load={() => client.call("trash", { threadId })}
          onRestore={(item, at) => organize.putBack(item, at && flow.screenToFlowPosition(at))}
          onEmpty={organize.empty}
        />
      )}
      <div className="p-select-box" ref={select.box} hidden />
      <DropLayer root={root} folder={folder} drop={drop} />
      <CommentOverlay />
      {menu.view}
      </CommentContext.Provider>
    </div>
  );
}

/** `show` = cards to bring into view, the user comes for them from the chat. */
export function CanvasPage({ threadId, host, show }: { threadId: string; host: Host; show?: readonly string[] }) {
  return (
    <HostContext.Provider value={host}>
      <LookContext.Provider value={host}>
        <div className="ds ds-container p-app">
          <ReactFlowProvider>
            <Canvas threadId={threadId} show={show} />
          </ReactFlowProvider>
        </div>
      </LookContext.Provider>
    </HostContext.Provider>
  );
}
