// The canvas page: what bb gives it, around the canvas itself.
import { ReactFlowProvider } from "@xyflow/react";
import { Canvas } from "./Canvas";
import { type Host, HostContext, LookContext } from "./host";

/** `show` = cards to bring into view, the user comes for them from the chat. */
export function CanvasPage({ threadId, host, show }: { threadId: string; host: Host; show?: readonly string[] }) {
  return (
    <HostContext.Provider value={host}>
      <LookContext.Provider value={host}>
        <div className="ds ds-container p-app" data-nav={host.navigation || undefined}>
          <ReactFlowProvider>
            <Canvas threadId={threadId} show={show} />
          </ReactFlowProvider>
        </div>
      </LookContext.Provider>
    </HostContext.Provider>
  );
}
