// What the canvas must not do: send again what the page has, and run what nobody sees.
import { expect, test } from "@playwright/test";
import { nodes, start } from "./actions";

const LONG = "word ".repeat(2000);
const ticking = "<!doctype html><script>window.ticks = 0; (function tick() { ticks++; requestAnimationFrame(tick); })()</script><h1>Ticks</h1>";

test("a change of 1 card does not bring the content of the others again, and they keep it", async ({ page }) => {
  const a = await start(page, [{ name: "Long", text: LONG }, { name: "Short", text: "one" }]);
  const answer = page.waitForResponse("**/api/rpc/canvas");
  await a.update(1, { text: "two" });
  const body = await (await answer).text();
  expect(body).toContain("two");
  expect(body).not.toContain("word");
  await expect(nodes(page).nth(1)).toContainText("two");
  await expect(nodes(page).first()).toContainText("word word");
});

test("a page under the full view stands still and goes on after it, without a new start", async ({ page }) => {
  await start(page, [{ name: "Page", html: ticking }, { name: "Text", text: "Text" }]);
  const inner = page.frames().find((f) => f.parentFrame()?.parentFrame());
  if (!inner) throw new Error("the page has no frame");
  const ticks = () => inner.evaluate(() => (window as unknown as { ticks: number }).ticks);
  await expect.poll(ticks).toBeGreaterThan(5);
  await nodes(page).nth(1).locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  await page.waitForTimeout(300);
  const covered = await ticks();
  await page.waitForTimeout(500);
  expect(await ticks() - covered).toBeLessThan(3);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
  await expect.poll(ticks).toBeGreaterThan(covered + 5);
});

test("small pictures of cards are not scrollers, which would slow down every move of the canvas", async ({ page }) => {
  await start(page, [{ name: "Text", text: LONG }, { name: "Table", table: { columns: ["A"], rows: Array.from({ length: 90 }, (_, i) => [i]) } }]);
  await page.goto(`${page.url()}&chat`);
  const pictures = page.locator(".p-thumb");
  await expect(pictures).toHaveCount(2);
  await expect(pictures.first()).toContainText("word word");
  const scrollers = await pictures.locator("*").evaluateAll((all) => all.filter((e) => /auto|scroll|hidden/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight).map((e) => e.className));
  expect(scrollers).toEqual([]);
});
