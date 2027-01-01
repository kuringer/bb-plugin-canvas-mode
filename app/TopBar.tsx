// Top of the canvas. Left: where the user is and what they can do with the marked cards. Right: the tools, a note and the view.
import { useReactFlow, useViewport } from "@xyflow/react";
import type { Artifact } from "../shared/model";
import { CommentMode, useComments } from "./Comments";
import type { MenuItem } from "./ContextMenu";
import { useHost } from "./host";
import { motion } from "./motion";
import { SharedWith } from "./SharedWith";
import type { Tool } from "./useCanvasKeys";

export function TopBar({ folder, others, full, working, over, actions, marked, onClear, onGo }: {
  folder: Artifact | undefined;
  /** The other threads on this canvas. */
  others: readonly string[] | undefined;
  full: Artifact | undefined;
  /** The agent works on the card in the full view. */
  working: boolean;
  /** Dragged cards are over the path. */
  over: boolean;
  actions: MenuItem[];
  /** How many cards. */
  marked: number;
  onClear(): void;
  /** null = the canvas. */
  onGo(folder: string | null): void;
}) {
  const { mode } = useComments();
  const { Icon } = useHost();
  return (
    <div className="p-top">
      {folder || full ? (
        <nav className="p-bar p-crumb" aria-label="Path">
          <button type="button" data-drop="canvas" data-over={over || undefined} onClick={() => onGo(null)}>Canvas</button>
          {folder ? <><i>/</i>{full ? <button type="button" onClick={() => onGo(folder.id)}>{folder.title}</button> : <strong>{folder.title}</strong>}</> : null}
          {full ? <><i>/</i><strong>{full.title}</strong>{working ? <span className="p-crumb-work">agent is working</span> : null}</> : null}
        </nav>
      ) : null}
      {others && !full && !marked ? <SharedWith others={others} /> : null}
      {marked > 0 ? (
        <div className="p-bar" role="toolbar" aria-label="Selection">
          <span className="p-marked">
            <span role="status">{marked} selected</span>
            <button type="button" aria-label="Clear the selection" title="Clear the selection" onClick={onClear}><Icon name="X" className="ds-ic" /></button>
          </span>
          {actions.map((a) => <button key={a.label} type="button" data-danger={a.danger || undefined} onClick={(e) => a.run(e.currentTarget)}>{a.label}</button>)}
        </div>
      ) : null}
      {mode ? <span className="p-comment-tip">Click an element or select words in a text.</span> : null}
    </div>
  );
}

const MAC = navigator.platform.startsWith("Mac");

function Control({ name, icon, keys, hint, pressed, run, zoom }: {
  name: string; icon?: string; keys?: string; /** When the shortcut is more than 1 letter. */ hint?: string; pressed?: boolean; run(): void; zoom?: string;
}) {
  const { Icon } = useHost();
  return <button type="button" className={icon ? "ds-icon-btn" : "p-percent"} aria-label={name} aria-keyshortcuts={keys} aria-pressed={pressed} onClick={run}>
    {icon ? <Icon name={icon} className="ds-ic" /> : <span className="p-zoom">{zoom}</span>}
    <span className="p-tool-tip" aria-hidden="true">{name}{keys && <kbd className="ds-kbd">{hint ?? keys[0]}</kbd>}</span>
  </button>;
}

export function ViewControls({ tool, pick, finding, onFind, onFit, onNote }: { tool: Tool; pick(next: Tool): void; finding: boolean; onFind(): void; onFit(): void; onNote(): void }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="p-controls p-tools" role="toolbar" aria-label="Canvas" onClickCapture={(e) => {
      // After a mouse click Space pans, but the search takes the focus. A keyboard click keeps the focus on the button.
      if (e.detail && !(e.target as Element).closest('[aria-label=Find]')) e.currentTarget.closest<HTMLElement>(".p-canvas")?.focus({ preventScroll: true });
    }}>
      <Control name="Find" keys={MAC ? "Meta+F" : "Control+F"} hint={MAC ? "⌘F" : "Ctrl F"} icon="Search" pressed={finding} run={onFind} />
      <span className="p-sep" />
      <Control name="Select" keys="V S" icon="canvas-mode/select" pressed={tool === "select"} run={() => pick("select")} />
      <Control name="Hand" keys="H" icon="canvas-mode/hand" pressed={tool === "hand"} run={() => pick("hand")} />
      <CommentMode />
      <span className="p-sep" />
      <Control name="Add a note" icon="canvas-mode/note" run={onNote} />
      <span className="p-sep" />
      <Control name="Zoom out" icon="Minus" run={() => void flow.zoomOut({ duration: motion(150) })} />
      <Control name="Zoom to 100%" zoom={`${Math.round(zoom * 100)}%`} run={() => void flow.zoomTo(1, { duration: motion(150) })} />
      <Control name="Zoom in" icon="Plus" run={() => void flow.zoomIn({ duration: motion(150) })} />
      <Control name="Show whole canvas" icon="Maximize2" run={onFit} />
    </div>
  );
}
