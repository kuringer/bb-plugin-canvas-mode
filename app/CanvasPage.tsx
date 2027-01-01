// The canvas page: what bb gives it, around the canvas itself.
import { ReactFlowProvider } from "@xyflow/react";
import { useMemo, useRef, useState } from "react";
import { Canvas } from "./Canvas";
import { CanvasPicker } from "./CanvasPicker";
import { type Host, HostContext, LookContext } from "./host";
import { type Own, type Sharing, SharingContext } from "./sharing";
import "./sharing.css";

/** `show` = cards to bring into view, the user comes for them from the chat. */
export function CanvasPage({ threadId, host, show }: { threadId: string; host: Host; show?: readonly string[] }) {
  /** The id of the other canvas the thread got since the page opened: the undo steps, the open folder and the marked cards belong to the one before. */
  const [canvas, setCanvas] = useState<string>();
  const [own, setOwn] = useState<Own>();
  const shown = useRef<string>(undefined);
  const { client } = host;
  const sharing = useMemo<Sharing>(() => {
    const moved = (id: string) => { shown.current = id; setOwn(undefined); setCanvas(id); };
    return {
      threadId, choose: setOwn, moved, shown,
      share: async (to, moves) => moved((await client.call("share", { threadId, withId: to.threadId, to: to.canvas, moves, canvas: shown.current })).canvas),
      leave: async () => moved((await client.call("leave", { threadId, canvas: shown.current })).canvas),
    };
  }, [client, threadId]);
  // The place the user left and the cards they came for were on the canvas before.
  const here = useMemo<Host>(() => (canvas && host.start ? { ...host, start: "whole" } : host), [host, canvas]);
  return (
    <HostContext.Provider value={here}>
      <LookContext.Provider value={here}>
        <SharingContext.Provider value={sharing}>
          <div className="ds ds-container p-app" data-nav={host.navigation || undefined}>
            <ReactFlowProvider key={canvas}>
              <Canvas threadId={threadId} show={canvas ? undefined : show} />
            </ReactFlowProvider>
            {own ? <CanvasPicker own={own} onClose={() => setOwn(undefined)} /> : null}
          </div>
        </SharingContext.Provider>
      </LookContext.Provider>
    </HostContext.Provider>
  );
}
