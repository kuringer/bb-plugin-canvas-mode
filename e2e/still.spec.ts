// A picture of a page in the list: it draws itself, then it stands and costs nothing.
import { expect, type Page, test } from "@playwright/test";
import { drawnDoc } from "../shared/sandbox";

const STOPPED_MS = 1850;
async function cover(page: Page, html: string) {
  await page.setContent('<div style="width:320px;height:220px"><iframe sandbox="allow-scripts" style="width:100%;height:100%;border:0"></iframe></div>');
  await page.locator("iframe").evaluate((el, doc) => { (el as HTMLIFrameElement).srcdoc = doc; }, drawnDoc(`<!doctype html>${html}`));
  return page.frameLocator("iframe").frameLocator("iframe").locator("p");
}

test("another size draws again what an interval draws, with its arguments", async ({ page }) => {
  const p = await cover(page, "<p></p><script>setInterval(name => { document.querySelector('p').textContent = name + ' ' + innerWidth; }, 50, 'chart')</script>");
  await expect(p).toHaveText("chart 320");
  await page.waitForTimeout(STOPPED_MS);
  await p.evaluate((el) => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => seen.push(el.textContent ?? "")).observe(el, { childList: true });
  });
  await page.locator("div").evaluate((el) => { el.style.width = "450px"; });
  await expect(p).toHaveText("chart 450");
  expect(await p.evaluate(() => (window as never as { seen: string[] }).seen[0])).toBe("chart 450");
});

test("an animation that runs backward stands at its own end", async ({ page }) => {
  const p = await cover(page, "<p>Loading</p><script>document.querySelector('p').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 3000, fill: 'both' }).reverse()</script>");
  await expect(p).toHaveText("Loading");
  await page.waitForTimeout(STOPPED_MS);
  expect(Number(await p.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(0.01);
});

test("an endless animation that runs backward stands where it is", async ({ page }) => {
  const p = await cover(page, "<p>Turning</p><script>const a = document.querySelector('p').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 10000, iterations: Infinity }); a.currentTime = 5000; a.playbackRate = -1;</script>");
  await expect(p).toHaveText("Turning");
  await page.waitForTimeout(STOPPED_MS);
  expect(await p.evaluate((el) => Number(el.getAnimations()[0]?.currentTime))).toBeGreaterThan(3000);
});

test("an interval that starts after the stop does not wake the browser", async ({ page, context }) => {
  const p = await cover(page, "<p>Waiting</p><script>const p = document.querySelector('p'); new ResizeObserver(() => { if (p.style.width) { p.textContent = 'Late'; setInterval(() => {}, 16); } }).observe(p)</script>");
  await expect(p).toHaveText("Waiting");
  await page.waitForTimeout(STOPPED_MS);
  await p.evaluate((el) => { el.style.width = "50px"; });
  await expect(p).toHaveText("Late");
  const client = await context.newCDPSession(page);
  let fired = 0;
  client.on("Tracing.dataCollected", (e) => { fired += e.value.filter((v) => (v as { name?: string }).name === "TimerFire").length; });
  const done = new Promise<void>((end) => client.once("Tracing.tracingComplete", () => end()));
  await client.send("Tracing.start", { categories: "devtools.timeline" });
  await page.waitForTimeout(600);
  await client.send("Tracing.end");
  await done;
  expect(fired).toBeLessThan(5);
});
