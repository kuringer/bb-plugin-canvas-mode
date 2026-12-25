import { expect, test } from "@playwright/test";
import { card, idOf, placeOf, slow, start } from "./actions";

test("a move by the arrow keys stays after reload, for every marked card", async ({ page }) => {
  const agent = await start(page, [{ name: "One", text: "1" }, { name: "Two", text: "2" }]);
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
  await start(page, [{ name: "Card", text: "A" }]);
  const [x = 0] = await placeOf(page, "Card");
  const save = await slow(page, "layout");
  let done = 0;
  page.on("response", (r) => { if (r.url().includes("rpc/layout")) done++; });
  await card(page, "Card").locator(".p-head").click();
  await card(page, "Card").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(save.calls).toBe(1);
  await page.keyboard.press("ArrowRight");
  // The second save must wait: there is nothing to see.
  await page.waitForTimeout(300);
  save.release();
  await expect.poll(() => done).toBe(2);
  await page.reload();
  await expect(card(page, "Card")).toBeVisible();
  expect((await placeOf(page, "Card"))[0]).toBe(x + 10);
});

test("a held arrow key is 1 save and 1 undo step", async ({ page }) => {
  await start(page, [{ name: "Card", text: "A" }]);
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
