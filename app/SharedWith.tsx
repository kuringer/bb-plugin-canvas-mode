// At the top of a canvas more threads have: who else is here, and the way out.
import { useEffect, useRef, useState } from "react";
import { useHost } from "./host";
import { useSharing } from "./sharing";

export function SharedWith({ others }: { others: readonly string[] }) {
  const { Icon, Title, toThread } = useHost();
  const { leave } = useSharing();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"asks" | "leaves" | "failed">();
  const [why, setWhy] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setState(undefined);
    const away = (e: Event) => { if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false); };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const [first] = others;
  if (!first) return null;
  const go = () => {
    setState("leaves");
    leave().catch((e) => {
      setState("failed");
      setWhy(e instanceof Error ? e.message : String(e));
    });
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the panel from any button in it
    <div className="p-shared" ref={box} onKeyDown={(e) => {
      if (e.key !== "Escape" || !open) return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    }}>
      <button type="button" className="p-pill" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="canvas-mode/canvas" className="ds-ic" /><span>Shared with <Title threadId={first} /></span>{others.length > 1 ? <em>+{others.length - 1}</em> : null}
      </button>
      {open ? (
        <section className="p-shared-panel" aria-label="Shared canvas">
          <p>These threads see and change the same cards:</p>
          <ul>{others.map((id) => <li key={id}><button type="button" title="Open the chat" onClick={() => toThread(id)}><Title threadId={id} /></button></li>)}</ul>
          <footer>
            {state === "failed" ? <span role="alert">{why}</span> : null}
            {state === undefined ? <button type="button" className="ds-btn" onClick={() => setState("asks")}>Stop sharing here</button> : <>
              {state === "failed" ? null : <span>This thread starts with an empty canvas. All cards stay with the others.</span>}
              <button type="button" className="ds-btn" disabled={state === "leaves"} onClick={() => setState(undefined)}>Cancel</button>
              <button type="button" className="ds-btn ds-btn-primary" disabled={state === "leaves"} onClick={go}>Stop sharing</button>
            </>}
          </footer>
        </section>
      ) : null}
    </div>
  );
}
