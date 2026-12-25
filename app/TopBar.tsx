// Top of the canvas. Left: where the user is and what they can do with the marked cards. Right: select, comment, note, view.
import { useReactFlow, useViewport } from "@xyflow/react";
import type { Artifact } from "../shared/model";
import { CommentMode, useComments } from "./Comments";
import type { MenuItem } from "./ContextMenu";
import { useHost } from "./host";
import { motion } from "./motion";

export function TopBar({ folder, full, working, over, actions, marking, marked, onMark, onGo }: {
  folder: Artifact | undefined;
  full: Artifact | undefined;
  /** The agent works on the card in the full view. */
  working: boolean;
  /** Dragged cards are over the path. */
  over: boolean;
  actions: MenuItem[];
  /** The Select mode is on. */
  marking: boolean;
  /** How many cards. */
  marked: number;
  onMark(all: boolean): void;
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
      {actions.length > 0 || marking ? (
        <div className="p-bar" role="toolbar" aria-label="Selection">
          {marked > 1 || (marking && marked > 0) ? (
            <span className="p-marked">
              <span role="status">{marked} selected</span>
              <button type="button" aria-label="Clear the selection" title="Clear the selection" onClick={() => onMark(false)}><Icon name="X" className="ds-ic" /></button>
            </span>
          ) : null}
          {marking && marked === 0 ? <span className="p-select-tip">Click a card or drag a frame. Shift adds more.</span> : null}
          {marking ? <button type="button" onClick={() => onMark(true)}>Select all</button> : null}
          {actions.map((a) => <button key={a.label} type="button" data-danger={a.danger || undefined} onClick={(e) => a.run(e.currentTarget)}>{a.label}</button>)}
        </div>
      ) : null}
      {mode ? <span className="p-comment-tip">Click an element or select words in a text.</span> : null}
    </div>
  );
}

export function ViewControls({ selecting, onSelect, onFit, onNote }: { selecting: boolean; onSelect(): void; onFit(): void; onNote(): void }) {
  const { Icon } = useHost();
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="p-controls" role="toolbar" aria-label="Canvas">
      <button type="button" className="ds-tab p-select-mode" aria-pressed={selecting} aria-keyshortcuts="S" onClick={onSelect}>Select <kbd className="ds-kbd">S</kbd></button>
      <CommentMode />
      <button type="button" className="ds-tab" onClick={onNote}><Icon name="canvas-mode/note" className="ds-ic" />Note</button>
      <span className="p-sep" />
      <button type="button" className="ds-icon-btn" aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration: motion(150) })}><Icon name="Minus" className="ds-ic" /></button>
      <button type="button" className="p-zoom" aria-label="Zoom to 100%" title="Zoom to 100%" onClick={() => void flow.zoomTo(1, { duration: motion(150) })}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="ds-icon-btn" aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration: motion(150) })}><Icon name="Plus" className="ds-ic" /></button>
      <button type="button" className="ds-icon-btn" aria-label="Show whole canvas" title="Show whole canvas" onClick={onFit}><Icon name="Maximize2" className="ds-ic" /></button>
    </div>
  );
}
