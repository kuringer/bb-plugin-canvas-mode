// A folder on the canvas: its last cards look out of it. Double click opens it as its own surface.
import type { NodeProps } from "@xyflow/react";
import { createContext, memo, useContext, useEffect, useRef, useState } from "react";
import { TITLE_MAX } from "../shared/model";
import { useCard } from "./ArtifactCard";
import { Thumb } from "./Content";
import { MarkRing } from "./MarkRing";
import type { ArtifactNode } from "./nodes";

/** The folder under the dragged cards; `opening` = it opens when the user stays. */
export const DropContext = createContext<{ id: string; opening: boolean } | null>(null);
export const cardCount = (n: number) => (n === 0 ? "empty" : n === 1 ? "1 card" : `${n} cards`);

function Name({ title, onDone }: { title: string; onDone(next: string | null): void }) {
  const [text, setText] = useState(title);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  return (
    <input
      ref={field}
      className="nodrag nopan"
      aria-label="Folder name"
      maxLength={TITLE_MAX}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text)}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        e.stopPropagation();
        finish(e.key === "Enter" ? text : null);
      }}
    />
  );
}

export const FolderCard = memo(function FolderCard({ id, data, selected }: NodeProps<ArtifactNode>) {
  const { artifact, inside = [] } = data;
  const card = useCard();
  const drop = useContext(DropContext);
  const renaming = card.editing === id;
  const box = useRef<HTMLElement>(null);
  const over = drop?.id === id ? (drop.opening ? "opening" : "over") : undefined;
  return (
    <article
      ref={box}
      className="p-folder"
      data-testid={`artifact-${id}`}
      data-kind="folder"
      data-selected={selected || undefined}
      data-over={over}
      onDoubleClick={() => card.enter(id)}
    >
      <div className="p-folder-back" />
      <div className="p-folder-peek">{inside.slice(-3).map((a) => <Thumb key={a.id} artifact={a} w={132} h={100} />)}</div>
      <div className="p-folder-flap">{inside.some((a) => card.working.has(a.id)) ? "agent is working" : cardCount(inside.length)}</div>
      <div className="p-folder-name">
        {renaming ? (
          <Name
            title={artifact.title}
            onDone={(next) => {
              // The next key belongs to the folder, not to a field that is gone.
              if (box.current?.contains(document.activeElement)) box.current.closest<HTMLElement>(".p-canvas")?.focus({ preventScroll: true });
              card.setEditing(null);
              const title = next?.trim();
              if (title && title !== artifact.title) card.rename(id, title);
            }}
          />
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: F2 and the menu rename too
          <span title={artifact.title} onDoubleClick={(e) => { e.stopPropagation(); card.setEditing(id); }}>{artifact.title}</span>
        )}
      </div>
      {selected ? <MarkRing many={card.many} /> : null}
    </article>
  );
});
