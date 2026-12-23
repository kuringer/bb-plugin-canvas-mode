import { expect, test } from "@playwright/test";
import { card, idOf, placeOf, settled, start } from "./actions";

test("a move by the arrow keys stays after reload, for every marked card", async ({ page }) => {
  const agent = await start(page);
  await agent.tool("canvas_mode_create", { name: "One", text: "1" });
  await agent.tool("canvas_mode_create", { name: "Two", text: "2" });
  await expect(card(page, "Two")).toBeVisible();
  await settled(page);
  const before = [await placeOf(page, "One"), await placeOf(page, "Two")];
  await card(page, "One").locator(".p-head").click();
  await card(page, "Two").locator(".p-head").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Two").focus();
  const saved = page.waitForResponse("**/api/rpc/layout");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowRight");
  await agent.tool("canvas_mode_update", { id: await idOf(page, "One"), rev: 1, text: "changed" });
  await expect(card(page, "One")).toContainText("changed");
  await page.keyboard.up("ArrowRight");
  await saved;
  const after = [await placeOf(page, "One"), await placeOf(page, "Two")];
  expect(after.map((p) => p[0])).toEqual(before.map((p) => (p[0] ?? 0) + 10));
  await page.reload();
  await expect(card(page, "One")).toBeVisible();
  expect([await placeOf(page, "One"), await placeOf(page, "Two")]).toEqual(after);
});

test("the last of two quick moves wins even when the first one arrives late", async ({ page }) => {
  const agent = await start(page);
  await agent.tool("canvas_mode_create", { name: "Card", text: "A" });
  await settled(page);
  const [x = 0] = await placeOf(page, "Card");
  let arrive = () => {};
  const slow = new Promise<void>((done) => { arrive = done; });
  let calls = 0;
  let done = 0;
  page.on("response", (r) => { if (r.url().includes("rpc/layout")) done++; });
  await page.route("**/api/rpc/layout", async (r) => { if (++calls === 1) await slow; await r.continue(); });
  await card(page, "Card").locator(".p-head").click();
  await card(page, "Card").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => calls).toBe(1);
  await page.keyboard.press("ArrowRight");
  // The second save must wait: there is nothing to see.
  await page.waitForTimeout(300);
  arrive();
  await expect.poll(() => done).toBe(2);
  await page.reload();
  await expect(card(page, "Card")).toBeVisible();
  expect((await placeOf(page, "Card"))[0]).toBe(x + 10);
});

test("a held arrow key is 1 save and 1 undo step", async ({ page }) => {
  const agent = await start(page);
  await agent.tool("canvas_mode_create", { name: "Card", text: "A" });
  await settled(page);
  const [x = 0] = await placeOf(page, "Card");
  let saves = 0;
  page.on("request", (r) => { if (r.url().includes("rpc/layout")) saves++; });
  await card(page, "Card").locator(".p-head").click();
  await card(page, "Card").focus();
  for (let i = 1; i <= 6; i++) {
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await placeOf(page, "Card"))[0]).toBe(x + 5 * i);
  }
  expect(saves).toBe(0);
  await page.keyboard.up("ArrowRight");
  await expect.poll(() => saves).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await placeOf(page, "Card"))[0]).toBe(x);
});
