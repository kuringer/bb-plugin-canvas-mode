// Compare on the same host with one worker. Headless frame intervals are not a device performance budget.
import { expect, test } from "@playwright/test";
import { start } from "./actions";

const html = `<!doctype html><style>body{display:grid;grid-template-columns:repeat(6,1fr);gap:3px}div{background:linear-gradient(45deg,skyblue,linen);border-radius:8px;padding:4px;box-shadow:0 2px 6px #0003}</style>${Array.from({ length: 240 }, (_, i) => `<div>Item ${i}</div>`).join("")}`;
const cards = Array.from({ length: 15 }, (_, i) => ({
  name: `Card ${i}`, x: (i % 5) * 500, y: Math.floor(i / 5) * 360, w: 480, h: 340,
  ...(i % 3 === 0 ? { html } : { text: "A paragraph of text.\n\n".repeat(18) }),
}));

test.use({ deviceScaleFactor: 2 });

test("pan and pinch a busy canvas without reloading the pages", async ({ page }) => {
  await start(page, cards);
  const body = page.frameLocator("iframe").first().frameLocator("iframe").locator("body");
  await body.evaluate((el) => { el.dataset.state = "live"; });
  for (const ctrlKey of [false, true]) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
    const profile: Record<string, number> = {};
    if (process.env.FRAME_PROFILE) {
      cdp.on("Tracing.dataCollected", ({ value }) => {
        for (const { name, dur } of value) if (name && typeof dur === "number" && ["Paint", "RasterTask", "PrePaint", "Layout"].includes(name)) profile[name] = (profile[name] ?? 0) + dur;
      });
      await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline" });
    }
    const before = await metrics();
    const result = await page.locator(".react-flow__pane").evaluate(async (pane, pinch) => {
      const view = pane.querySelector<HTMLElement>(".react-flow__viewport");
      if (!view) throw Error("Missing viewport");
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
      const intervals: number[] = [];
      let previous = await frame();
      const transforms = new Set<string>();
      for (let i = 0; i < 144; i++) {
        const sign = i % 48 < 24 ? -1 : 1;
        pane.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: pinch, clientX: 640, clientY: 320, deltaY: sign * (pinch ? 1.5 : 4) }));
        const now = await frame();
        intervals.push(now - previous);
        transforms.add(view.style.transform);
        previous = now;
      }
      intervals.sort((a, b) => a - b);
      const ms = (p: number) => Number(intervals[Math.ceil(intervals.length * p) - 1]?.toFixed(2));
      return { p50: ms(0.5), p95: ms(0.95), max: ms(1), views: transforms.size };
    }, ctrlKey);
    const after = await metrics();
    if (process.env.FRAME_PROFILE) {
      const done = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
      await cdp.send("Tracing.end");
      await done;
      console.log("trace (us)", JSON.stringify(profile));
    }
    await cdp.detach();
    const times = Object.fromEntries(["ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration"].map((k) => [k, Math.round(1000 * ((after[k] ?? 0) - (before[k] ?? 0)))]));
    console.log(ctrlKey ? "pinch" : "pan", JSON.stringify({ ...result, ...times }));
    expect(result.views).toBeGreaterThan(10);
    await expect(body).toHaveAttribute("data-state", "live");
  }
});
