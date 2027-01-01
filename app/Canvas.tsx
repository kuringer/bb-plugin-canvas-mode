// The canvas of one thread: React Flow with the cards of 1 surface (the canvas or an open folder), the full view of a
// card, the bars, the trash and the dock with bb's composer.
import { Background, BackgroundVariant, ReactFlow, useNodesState, useReactFlow, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Snapshot } from "../shared/model";
import { CardContext } from "./ArtifactCard";
import { CommentContext, CommentOverlay, useAnnotations } from "./Comments";
import { useCanvasMenu } from "./canvasMenu";
import { Dock } from "./Dock";
import { EmptySurface } from "./EmptySurface";
import { BackPill, Find } from "./Find";
import { DropContext } from "./Folder";
import { FullView } from "./FullView";
import { ShowContext, useHost } from "./host";
import { Links } from "./Links";
import { leanClient } from "./leanClient";
import { afterPaint, motion } from "./motion";
import { MarkContext } from "./NewDot";
import { type ArtifactNode, keepSame, NONE } from "./nodes";
import { useSharing } from "./sharing";
import { TopBar, ViewControls } from "./TopBar";
import { TrashPanel } from "./TrashPanel";
import { readingOrder } from "./tidy";
import { useAddNote } from "./useAddNote";
import { useArrivals } from "./useArrivals";
import { type Tool, useCanvasKeys, useHand } from "./useCanvasKeys";
import { useCardDrag } from "./useCardDrag";
import { useCards, useNoteSaves } from "./useCards";
import { DropLayer, useDrop } from "./useDrop";
import { ComingCards, FileDrop, useFiles } from "./useFiles";
import { type Finder, useFind } from "./useFind";
import { useFrameGuard } from "./useFrameGuard";
import { useFraming } from "./useFraming";
import { useKeyMoves } from "./useKeyMoves";
import { useLastView } from "./useLastView";
import { useLinks } from "./useLinks";
import { useNav } from "./useNav";
import { useFailure, useNotice } from "./useNotice";
import { useOrganize } from "./useOrganize";
import type { Picture } from "./usePicture";
import { usePlaces } from "./usePlaces";
import { GroupContext, nodeTypes, useSelect } from "./useSelect";
import { useSubmit } from "./useSubmit";
import { useTake } from "./useTake";
import { useUndo } from "./useUndo";
import { useVersions } from "./useVersions";
import { inputProps, useWheel } from "./useWheel";
import "./canvas.css";
import "./links.css";
import "./organize.css";

export function Canvas({ threadId, show }: { threadId: string; show?: readonly string[] }) {
  const { client: rpc, changed, thread, start, navigation } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const { moved, shown } = useSharing();
  const [nodes, setNodes, onNodesChange] = useNodesState<ArtifactNode>([]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [editing, setEditingId] = useState<string | null>(null);
  /** The open folder, null = the canvas. */
  const [folder, setFolder] = useState<string | null>(null);
  /** The card in the full view and where it was on the screen. */
  const [full, setFullCard] = useState<{ id: string; from: DOMRect | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<Snapshot | null>(null);
  const client = useMemo(() => leanClient(rpc, () => snapshotRef.current?.artifacts ?? []), [rpc]);
  const { offerSave, saveNotes } = useNoteSaves();
  const handsOn = useRef(0);
  const folderRef = useRef(folder);
  /** Where the user left the canvas when they opened a folder. */
  const canvasView = useRef<Viewport | null>(null);
  const view = useRef({ editing, full });
  view.current = { editing, full };
  useFrameGuard();

  const { notice, say, dismiss } = useNotice();
  const { error, fail, wasRead, clearRead } = useFailure();

  const all = snapshot?.artifacts ?? [];
  const fullCard = all.find((a) => a.id === full?.id);
  const [tool, setToolOnly] = useState<Tool>("select");
  const versions = useVersions({ client, threadId, card: fullCard, fail, saveNotes, commenting: tool === "comment" });
  const { show: showVersions, leave: leaveVersion } = versions;

  const { frame, frameCard, visible, middle, untouched } = useFraming({ root, dock, handsOn, adapts: useCallback(() => !!snapshotRef.current?.artifacts.length && !view.current.full, []) });

  const applyRef = useRef<(s: Snapshot) => void>(() => {});
  const goRef = useRef<(to: string | null, focus?: string[]) => void>(() => {});
  const undo = useUndo({ say, fail, show: useCallback((surface: string | null, inFull?: string) => {
    if (inFull && view.current.full?.id === inFull) return;
    if (surface !== null && !snapshotRef.current?.artifacts.some((a) => a.id === surface && a.kind === "folder")) return;
    if (surface !== folderRef.current || view.current.full) goRef.current(surface);
  }, []) });
  const places = usePlaces({ root, client, threadId, folder: folderRef, snapshot: snapshotRef, setNodes, apply: applyRef, fail, undo });
  const { settle, carried, gesture, save, hold, remember, run } = places;

  const setEditing = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setEditingId(id);
  }, []);
  const setFull = useCallback((id: string | null, withVersions = false) => {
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
    if (withVersions) showVersions();
    setNodes((prev) => prev.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
  }, [flow, frame, visible, setNodes, showVersions]);
  const finder = useRef<Finder | null>(null);
  /** Shows a surface. `carry` = cards the user holds in the hand, `focus` = cards to bring into view, `at` = the exact view of the search. */
  const go = useCallback((to: string | null, focus?: string[], carry: readonly string[] = [], at?: Viewport) => {
    if (!at) finder.current?.forget();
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
    if (at) {
      handsOn.current = Date.now();
      return void flow.setViewport(at);
    }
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
  const goTo = useCallback((to: string | null, at: Viewport) => {
    if (to !== folderRef.current || view.current.full) return go(to, undefined, [], at);
    handsOn.current = Date.now();
    void flow.setViewport(at, { duration: motion(260) });
  }, [flow, go]);
  const showRef = useRef(show);
  showRef.current = show;
  // The first load shows them itself, before it there is nothing to go to.
  useEffect(() => { if (show) showCards(show); }, [show, showCards]);

  const goBack = useLastView({ threadId, start, root, canvasView, handsOn, folder: folderRef, snapshot: snapshotRef, view, setFolder, setFull: setFullCard, untouched, frame });

  const arrived = useArrivals({ folder: folderRef, view, handsOn, show: showRef, goRef, showCards, frame, visible, say });
  const apply = useCallback((got: Snapshot) => {
    const before = snapshotRef.current;
    shown.current = got.canvas;
    if (before && got.canvas !== before.canvas) return moved(got.canvas);
    if (before && got.version < before.version) return;
    const next = before ? keepSame(before, got) : got;
    const surface = folderRef.current;
    snapshotRef.current = next;
    setSnapshot(next);
    // A new card must not take the user away from what they have found.
    if (finder.current?.open) handsOn.current = Date.now();
    clearRead();
    const known = !before && !showRef.current ? goBack(next.artifacts) : null;
    const gone = (id: string) => !next.artifacts.some((a) => a.id === id);
    // Someone deleted what is open.
    if (view.current.full && gone(view.current.full.id)) setFullCard(null);
    if (surface !== null && gone(surface)) goRef.current(null);
    else settle();
    arrived(before, next, surface, known);
  }, [settle, goBack, clearRead, arrived, moved, shown]);
  applyRef.current = apply;

  // The first load also compares the queue with bb, so it repeats until it succeeds; every later signal only reads.
  const opened = useRef(false);
  const load = useCallback(() => {
    client.call(opened.current ? "canvas" : "open", { threadId }).then((s) => {
      opened.current = true;
      apply(s);
    }, (e) => {
      fail("The canvas did not load")(e);
      wasRead();
    });
  }, [client, threadId, apply, fail, wasRead]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changed` is the signal to read again
  useEffect(() => { if (start) load(); }, [threadId, changed, !!start]);

  const organize = useOrganize({ client, threadId, folder: folderRef, snapshot: snapshotRef, setNodes, setEditing, go, say, fail, places, undo, saveNotes });
  const { remove, rename } = organize;
  const keys = useKeyMoves({ onNodesChange, save, hold: useCallback((ids: string[]) => { remember(ids); hold(ids); }, [remember, hold]) });
  const drop = useDrop({ root, folder: folderRef, open: useCallback((to: string | null, carry: readonly string[]) => go(to, undefined, carry), [go]) });
  const setTool = useCallback((next: Tool) => {
    // Comments are about the card on the canvas.
    if (next === "comment") leaveVersion();
    setToolOnly(next);
  }, [leaveVersion]);
  useHand(root, !!full, tool === "hand");
  const { startDrag, stopDrag } = useCardDrag({ drop, places, organize, folder: folderRef, go });

  const touch = useCallback(() => { handsOn.current = Date.now(); }, []);
  const addNote = useAddNote({ client, threadId, folder: folderRef, touch, apply, setEditing: setEditingId, run, undo, fail });
  const files = useFiles({ client, threadId, folder: folderRef, off: !!full, root, middle, touch, setNodes, run, undo, offerSave, say, fail });

  const working = useMemo(() => (thread?.busy ? new Set(snapshot?.working) : NONE), [thread?.busy, snapshot?.working]);
  const comments = useAnnotations({ root, threadId, snapshot, apply, setEditing, fail }, tool === "comment", setTool);
  const pick = (next: Tool) => {
    if (next === tool) return;
    void comments.flush();
    setEditing(null);
    setTool(next);
  };
  const find = useFind({ root, snapshot: snapshotRef, folder: folderRef, canvasView, view, versions, setFull: setFullCard, setEditing, goTo, leave: () => { pick("select"); setEditing(null); } });
  finder.current = find;
  const { open: finding, stay } = find;
  // A card opened from the search is what the user was looking for.
  useEffect(() => { if (full && finding) stay(); }, [full, finding, stay]);
  const off = tool !== "select" || !!full;
  const { selected, many, mark, ...select } = useSelect({ root, nodes, setNodes, handsOn, surface: folderRef, off, onStart: () => setEditing(null) });
  const links = useLinks({ root, client, threadId, folder, snapshot, nodes, marked: selected.length, mark, off, places, undo, fail });
  const nav = useNav({ on: navigation, client, threadId, snapshot, folder, full: full?.id ?? null, marked: many ? undefined : selected[0]?.id, root, dock, handsOn, frameCard, showCards });
  const picture = useRef<Picture | null>(null);
  useWheel({ root, handsOn, surface: folderRef, full: !!full, picture, dragging: !!drop.drag || select.drawing || links.pulling });
  const cards = useCards({ client, threadId, offerSave, working, editing, setEditing, full: full?.id ?? null, setFull, enter: go, rename, gesture, save });

  const take = useTake({ client, threadId, root, snapshot: snapshotRef, saveNotes, say, fail });
  const menu = useCanvasMenu({ snapshot, nodes, mark, folder, folders: all.filter((a) => a.kind === "folder"), editing, setEditing, setFull, go, comments, addNote, frame, files, organize, take });
  const viewing = versions.old && { id: versions.old.id, n: versions.old.n };
  const submit = useSubmit({ client, threadId, folder, ids: fullCard ? [fullCard.id] : selected.map((n) => n.id), viewing, comments, saveNotes, links: links.flush, setNodes, apply, fail });

  const { press, own } = useCanvasKeys({
    root, selected, folder, full: !!full, editing, tool, pick, mark, setEditing, setFull, back: versions.back, go, organize, links, find,
    copy: () => take.copy(fullCard ? versions.old ?? fullCard : many ? undefined : selected[0]?.data.artifact),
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
      data-marked={(many && !comments.mode) || undefined}
      data-over={drop.target ? "" : undefined}
      data-finding={finding || undefined}
      ref={root}
      tabIndex={-1}
      onPointerDownCapture={() => { handsOn.current = Date.now(); nav.stop(); own(); }}
      onFocusCapture={own}
      onDoubleClick={(e) => {
        if (!off && (e.target as HTMLElement).classList.contains("react-flow__pane")) void addNote(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}
      onKeyDownCapture={(e) => {
        if (e.key.startsWith("Arrow")) handsOn.current = Date.now();
        keys.onKeyDownCapture(e);
      }}
      onKeyDown={(e) => {
        if (press(e)) e.preventDefault();
      }}
    >
      <CommentContext.Provider value={comments}>
      <CardContext.Provider value={cards}>
        <DropContext.Provider value={drop.target?.kind === "folder" ? { id: drop.target.id, opening: drop.opening } : null}>
        <GroupContext.Provider value={many}>
        <MarkContext.Provider value={nav.marks}>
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
          <Links root={root} nodes={nodes} actions={links} handsOn={handsOn} off={off} busy={!!busy || off || many || links.editing} />
          {finding ? <Find finder={find} snapshot={snapshot} folder={folder} nodes={nodes} root={root} dock={dock} handsOn={handsOn} goTo={goTo} /> : null}
          <ComingCards coming={files.coming} folder={folder} />
        </ReactFlow>
        </MarkContext.Provider>
        </GroupContext.Provider>
        </DropContext.Provider>
        {fullCard ? (
          <FullView
            picture={picture}
            take={take}
            artifact={fullCard}
            cards={readingOrder(all.filter((a) => a.parent === fullCard.parent && a.kind !== "folder"))}
            from={full?.from ?? null}
            versions={versions}
            look={(n, pair) => { pick("select"); void versions.choose(n, pair); }}
            putBack={(n) => void organize.revert(fullCard.id, n)}
          />
        ) : null}
      </CardContext.Provider>
      {find.away && !fullCard ? <BackPill finder={find} /> : null}
      {error ? <div className="ds-banner p-error" role="alert"><span>{error}</span><button type="button" className="ds-btn" onClick={() => { wasRead(); load(); }}>Try again</button></div> : null}
      {snapshot && nodes.length === 0 && !drop.drag && !files.coming.length ? <EmptySurface folder={folder !== null} /> : null}
      <TopBar
        folder={all.find((a) => a.id === folder)}
        others={snapshot?.others}
        full={fullCard}
        working={!!fullCard && working.has(fullCard.id)}
        over={drop.target?.kind === "canvas"}
        actions={busy ? [] : menu.actions()}
        marked={busy ? 0 : selected.length}
        onClear={() => mark(() => false)}
        onGo={(to) => (to === folder ? setFull(null) : go(to))}
      />
      {fullCard ? null : <ViewControls tool={tool} pick={pick} finding={finding} onFind={() => (finding ? find.back() : find.start())} onFit={() => { nav.leave(); frame(); }} onNote={() => { pick("select"); void addNote(middle()); }} />}
      <ShowContext.Provider value={showCards}>
        <Dock
          ref={dock}
          threadId={threadId}
          selected={fullCard ? [versions.old ?? fullCard] : selected.map((n) => n.data.artifact)}
          full={!!fullCard}
          version={viewing?.n ?? null}
          notice={notice}
          nav={nav.strip}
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
      <FileDrop root={root} off={!!full} add={files.add} />
      <DropLayer root={root} folder={folder} drop={drop} />
      <CommentOverlay />
      {menu.view}
      </CommentContext.Provider>
    </div>
  );
}
