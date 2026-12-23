// The browser harness also imports host.ts, so only this wrapper depends on Vitest.
import { onTestFinished } from "vitest";
import { canvasHost } from "./host";

export { type CanvasHost, PNG, T } from "./host";

export async function host(opts?: Parameters<typeof canvasHost>[0]) {
  const h = await canvasHost(opts);
  onTestFinished(() => h.harness.lifecycle.dispose());
  return h;
}
