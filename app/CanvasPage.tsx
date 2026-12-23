// The canvas of one thread: React Flow with artifact cards, view controls and the dock with bb's composer.
import { Background, BackgroundVariant, type NodeTypes, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, useViewport } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Box, Snapshot } from "../shared/model";
import { ArtifactCard, CardContext } from "./ArtifactCard";
import { CommentContext, CommentMode, CommentOverlay, useAnnotations } from "./Comments";
import { NOTE, useCanvasMenu } from "./canvasMenu";
import { Dock, type Notice } from "./Dock";
import { type Host, HostContext, type SendRequest, useHost } from "./host";
import { type ArtifactNode, mergeNodes } from "./nodes";
import { useKeyMoves } from "./useKeyMoves";
import "./canvas.css";

const nodeTypes: NodeTypes = { artifact: ArtifactCard };
/** The user touched the view this recently: a new artifact must not move it away from them. */
const HANDS_ON_MS = 4000;
const NOTICE_MS = 8000;
const NONE: ReadonlySet<string> = new Set();
/** `done` = the server has it (false = it refused). */
type Deletion = { ids: string[]; done: Promise<boolean> };

function ViewControls({ onFit, onNote }: { onFit(): void; onNote(): void }) {
  const { Icon } = useHost();
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="p-controls" role="toolbar" aria-label="Canvas">
      <CommentMode />
      <button type="button" className="ds-tab" onClick={onNote}><Icon name="canvas-mode/note" className="ds-ic" />Note</button>
      <span className="p-sep" />
      <button type="button" className="ds-icon-btn" aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration: 150 })}><Icon name="Minus" className="ds-ic" /></button>
      <button type="button" className="p-zoom" aria-label="Zoom to 100%" title="Zoom to 100%" onClick={() => void flow.zoomTo(1, { duration: 150 })}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="ds-icon-btn" aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration: 150 })}><Icon name="Plus" className="ds-ic" /></button>
      <button type="button" className="ds-icon-btn" aria-label="Show whole canvas" title="Show whole canvas" onClick={onFit}><Icon name="Maximize2" className="ds-ic" /></button>
    </div>
  );
}

function Canvas({ threadId }: { threadId: string }) {
  const { client, changed, thread, send } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const [nodes, setNodes, onNodesChange] = useNodesState<ArtifactNode>([]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  /** Cards the user drags or resizes, or whose new place no snapshot contains yet: `at` = the version that does. */
  const held = useRef(new Map<string, { hold: number; at: number }>());
  const holds = useRef(0);
  const layouts = useRef<Promise<void>>(Promise.resolve());
  const last = useRef<Snapshot | null>(null);
  const noteSaves = useRef(new Set<() => Promise<boolean>>());
  const resizeFrom = useRef<Box | null>(null);
  const known = useRef<Set<string> | null>(null);
  const handsOn = useRef(0);
  const deleted = useRef<Deletion[]>([]);
  const noticeId = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  const say = useCallback((text: string, action: string, run: () => void) => {
    const id = ++noticeId.current;
    setNotice({ id, text, action, run: () => { setNotice(null); run(); } });
    window.setTimeout(() => setNotice((n) => (n?.id === id ? null : n)), NOTICE_MS);
  }, []);
  const fail = useCallback((what: string) => (e: unknown) => setError(`${what}: ${e instanceof Error ? e.message : String(e)}`), []);

  const frame = useCallback(
    (ids?: string[]) => {
      // Reserve two chip rows before the first pick. Once visible, they are part of the measured dock.
      const bottom = (dock.current?.offsetHeight ?? 160) + (dock.current?.querySelector(".p-chips") ? 28 : 100);
      void flow.fitView({ ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}), padding: { top: "64px", left: "32px", right: "32px", bottom: `${bottom}px` }, maxZoom: 1, minZoom: 0.15, duration: 300 });
    },
    [flow],
  );
  // bb's composer and messages load after the canvas and make the dock taller, bb's bottom bar makes the canvas lower: until the user touches the view, it adapts.
  useEffect(() => {
    if (!dock.current || !root.current) return;
    const size = new ResizeObserver(() => {
      if (known.current?.size && handsOn.current === 0) frame();
    });
    size.observe(dock.current);
    size.observe(root.current);
    return () => size.disconnect();
  }, [frame]);
  // A page that focuses its own field must not take the keyboard from the user while they type; an opened one may.
  useEffect(() => {
    let mine: HTMLElement | null = null;
    const focused = (e: FocusEvent) => { mine = e.target as HTMLElement; };
    const pressed = () => window.setTimeout(() => { if (document.activeElement === document.body) mine = null; });
    // The frame becomes the active element only after the window has lost the focus.
    const taken = () => window.setTimeout(() => {
      const frame = document.activeElement;
      if (!(frame instanceof HTMLIFrameElement) || !frame.closest(".p-card:not([data-open])")) return;
      frame.blur();
      if (mine?.isConnected) mine.focus({ preventScroll: true });
    });
    document.addEventListener("focusin", focused);
    document.addEventListener("pointerdown", pressed);
    window.addEventListener("blur", taken);
    return () => {
      document.removeEventListener("focusin", focused);
      document.removeEventListener("pointerdown", pressed);
      window.removeEventListener("blur", taken);
    };
  }, []);
  const visible = useCallback(
    (a: Artifact) => {
      const area = root.current?.getBoundingClientRect();
      if (!area) return true;
      const from = flow.flowToScreenPosition({ x: a.x, y: a.y });
      const to = flow.flowToScreenPosition({ x: a.x + a.w, y: a.y + a.h });
      return from.x >= area.left && from.y >= area.top && to.x <= area.right && to.y <= area.bottom - (dock.current?.offsetHeight ?? 0);
    },
    [flow],
  );

  /** Lets go of the cards whose place the last snapshot contains and draws it. */
  const settle = useCallback(() => {
    const now = last.current;
    if (!now) return;
    for (const [id, { at }] of held.current) if (at <= now.version) held.current.delete(id);
    const keep = new Set(held.current.keys());
    setNodes((prev) => mergeNodes(prev, now, keep));
  }, [setNodes]);
  /** Every hold is its own: the confirmation of an older move must not let go of a card the user moves again. */
  const hold = useCallback((ids: readonly string[]) => {
    const mine = ++holds.current;
    for (const id of ids) held.current.set(id, { hold: mine, at: Number.POSITIVE_INFINITY });
    /** The server has the place since version `at`; 0 = it refused, the snapshot is right. */
    return (at: number) => {
      for (const id of ids) if (held.current.get(id)?.hold === mine) held.current.set(id, { hold: mine, at });
      settle();
    };
  }, [settle]);

  /**
   * React Flow drops a drag without its stop event when the agent deletes the grabbed card. The other cards must not
   * stay held then. After a normal end the save already holds them under its own number and this does nothing.
   */
  const gesture = useCallback((ids: readonly string[]) => {
    const release = hold(ids);
    const end = () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.setTimeout(() => release(0));
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, [hold]);

  const apply = useCallback(
    (next: Snapshot) => {
      if (last.current && next.version < last.current.version) return;
      last.current = next;
      setSnapshot(next);
      settle();
      setError(null);
      const seen = known.current;
      known.current = new Set(next.artifacts.map((a) => a.id));
      if (!seen) {
        if (next.artifacts.length > 0) requestAnimationFrame(() => requestAnimationFrame(() => frame()));
        return;
      }
      const added = next.artifacts.filter((a) => !seen.has(a.id) && a.createdBy === "agent");
      const fresh = added.filter((a) => !visible(a));
      const [first] = fresh;
      // The first card of an empty canvas would otherwise stay in the corner.
      if (!first && (added.length === 0 || seen.size > 0)) return;
      // The new card must be measured before fitView can see it.
      if (openRef.current === null && Date.now() - handsOn.current > HANDS_ON_MS) requestAnimationFrame(() => requestAnimationFrame(() => frame()));
      else if (first) say(`Added: ${first.title}`, "Show", () => frame(fresh.map((a) => a.id)));
    },
    [frame, visible, say, settle],
  );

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

  const save = useCallback(
    (moved: readonly ({ id: string } & Partial<Box>)[]) => {
      handsOn.current = Date.now();
      const release = hold(moved.map((m) => m.id));
      // One after another: an older place that arrives later would win.
      layouts.current = layouts.current.then(() => client.call("layout", { threadId, items: [...moved] })).then(
        (r) => release(r.version),
        (e) => {
          release(0);
          fail("The layout was not saved")(e);
        },
      );
    },
    [client, threadId, fail, hold],
  );
  // Only what the gesture changed: a size the agent sets during a drag stays.
  const placeOf = (n: ArtifactNode) => ({ id: n.id, x: n.position.x, y: n.position.y });

  const keys = useKeyMoves({ onNodesChange, hold, save });

  const restore = useCallback(async (gone: Deletion) => {
    deleted.current = deleted.current.filter((d) => d !== gone);
    // The server must delete the card first, otherwise a slow delete arrives after the undo and wins.
    if (!(await gone.done)) return;
    client.call("restore", { threadId, ids: gone.ids }).catch((e) => {
      deleted.current.push(gone);
      fail("Restore failed")(e);
      say("The artifact stayed deleted", "Try again", () => void restore(gone));
    });
  }, [client, threadId, fail, say]);
  const remove = useCallback(
    (gone: readonly ArtifactNode[]) => {
      const ids = gone.map((n) => n.id);
      if (ids.length === 0) return;
      for (const id of ids) held.current.delete(id);
      setNodes((prev) => prev.filter((n) => !ids.includes(n.id)));
      setOpenId((id) => (id && ids.includes(id) ? null : id));
      // The focus goes away with the card or the button, Cmd+Z needs it on the canvas.
      root.current?.focus({ preventScroll: true });
      const deletion: Deletion = {
        ids,
        done: client.call("remove", { threadId, ids }).then(() => true, (e) => {
          deleted.current = deleted.current.filter((d) => d !== deletion);
          fail("Delete failed")(e);
          client.call("canvas", { threadId }).then(apply, () => {});
          return false;
        }),
      };
      deleted.current.push(deletion);
      const one = gone[0]?.data.artifact;
      say(gone.length === 1 && one ? `Deleted: ${one.kind === "note" ? "note" : one.title}` : `Deleted: ${gone.length} cards`, "Undo", () => void restore(deletion));
    },
    [client, threadId, fail, say, restore, setNodes, apply],
  );

  const addNote = useCallback(
    async (at: { x: number; y: number }) => {
      handsOn.current = Date.now();
      try {
        const note = await client.call("addNote", { threadId, text: "", x: at.x - NOTE.w / 2, y: at.y - NOTE.h / 2 });
        known.current?.add(note.id);
        apply(await client.call("canvas", { threadId }));
        setOpenId(note.id);
      } catch (e) {
        fail("The note was not added")(e);
      }
    },
    [client, threadId, apply, fail],
  );
  const middle = () => {
    const r = root.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 0) / 2, y: (r?.top ?? 0) + ((r?.height ?? 0) - (dock.current?.offsetHeight ?? 0)) / 2 });
  };

  const setOpen = useCallback((id: string | null) => {
    handsOn.current = Date.now();
    setOpenId(id);
  }, []);
  const offerSave = useCallback((note: () => Promise<boolean>) => {
    noteSaves.current.add(note);
    return () => void noteSaves.current.delete(note);
  }, []);
  const working = useMemo(() => (thread?.busy && snapshot ? new Set(snapshot.working) : NONE), [thread?.busy, snapshot]);
  const cards = useMemo(
    () => ({
      working,
      open,
      setOpen,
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
    }),
    [working, open, setOpen, offerSave, client, threadId, save, gesture],
  );

  const comments = useAnnotations({ root, threadId, snapshot, apply, setOpen, fail });
  const selected = nodes.filter((n) => n.selected);
  const menu = useCanvasMenu({ nodes, setNodes, open, setOpen, comments, addNote, frame, remove });
  const submit = async (request: SendRequest) => {
    if (!await comments.flush()) throw new Error("The comment was not saved. Try to send it again.");
    const ids = selected.map((n) => n.id);
    // A note the user has just written belongs to this message. A refusal here puts the message back into the composer.
    if ((await Promise.all([...noteSaves.current].map((note) => note()))).includes(false)) {
      throw new Error("The note was not saved. Try to send it again.");
    }
    const context = await client.call("compose", { threadId, selected: ids, locations: [...comments.locations.current.values()] });
    const delivered = await send(threadId, { ...request, input: [...request.input, { type: "text", text: context.text, mentions: [], visibility: "agent-only" }] });
    const at = delivered.delivery === "queued" ? { queueId: delivered.queuedMessage.id } : delivered.messageSequence === null ? {} : { sequence: delivered.messageSequence };
    if (context.comments.length && ids.length) setNodes((prev) => prev.map((n) => ids.includes(n.id) ? { ...n, selected: false } : n));
    // The message is out: a failure here must not put it back into the composer. The changes only repeat next time.
    await client.call("sent", { threadId, version: context.version, selected: ids, comments: context.comments, ...at }).then(apply, fail("The message was sent, but its confirmation was not saved"));
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: shortcuts of the whole canvas, every action also has a button
    <div
      className="p-canvas"
      data-commenting={comments.mode || undefined}
      ref={root}
      tabIndex={-1}
      onPointerDownCapture={() => { handsOn.current = Date.now(); }}
      onDoubleClick={(e) => {
        if (!comments.mode && (e.target as HTMLElement).classList.contains("react-flow__pane")) void addNote(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}
      onKeyDownCapture={keys.onKeyDownCapture}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("textarea, input, [contenteditable=true]")) return;
        if (e.key === "Escape") setOpen(null);
        if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
          const last = deleted.current.at(-1);
          if (last) {
            e.preventDefault();
            setNotice(null);
            void restore(last);
          }
        }
      }}
    >
      <CommentContext.Provider value={comments}>
      <CardContext.Provider value={cards}>
        <ReactFlow<ArtifactNode>
          nodes={nodes}
          nodeTypes={nodeTypes}
          onNodesChange={keys.moveNodes}
          onNodeDragStart={(_, __, moved) => gesture(moved.map((n) => n.id))}
          onNodeDragStop={(_, __, moved) => save(moved.map(placeOf))}
          onSelectionDragStart={(_, moved) => gesture(moved.map((n) => n.id))}
          onSelectionDragStop={(_, moved) => save(moved.map(placeOf))}
          onNodesDelete={remove}
          nodesDraggable={!comments.mode}
          nodesFocusable={!comments.mode}
          elementsSelectable={!comments.mode}
          selectionKeyCode={comments.mode ? null : "Shift"}
          deleteKeyCode={open || comments.mode ? null : ["Delete", "Backspace"]}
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
      </CardContext.Provider>
      {error ? <div className="ds-banner p-error" role="alert"><span>{error}</span><button type="button" className="ds-btn" onClick={load}>Try again</button></div> : null}
      {snapshot && nodes.length === 0 ? (
        <div className="p-empty">
          <h2>The canvas is empty</h2>
          <p>Tell the agent below what to make. Double-click the canvas to add a note.</p>
        </div>
      ) : null}
      <ViewControls onFit={() => frame()} onNote={() => { if (comments.mode) comments.toggle(); void addNote(middle()); }} />
      {selected.length > 0 && !open && !comments.mode ? (
        <div className="p-selection"><button type="button" className="ds-btn" onClick={() => remove(selected)}>Delete{selected.length > 1 ? ` (${selected.length})` : ""}</button></div>
      ) : null}
      <Dock
        ref={dock}
        threadId={threadId}
        selected={selected.map((n) => n.data.artifact)}
        notice={notice}
        onUnselect={(id) => setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, selected: false } : n)))}
        onSubmit={submit}
      />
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
