// A button or a field that goes away takes the focus with it: the next key still belongs to the canvas.
import { expect, type Page, test } from "@playwright/test";
import { type Agent, drag, node, nodes, saved, start, text, undo } from "./actions";

const cards = [text("Alpha", 0), text("Beta", 300)];
/** The step that the key has to take back. */
async function moveAlpha(page: Page, a: Agent) {
  await drag(page, "Alpha", 0, 60);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBeGreaterThan(0);
}
const alphaIsBack = (a: Agent) => expect.poll(async () => (await saved(a, "Alpha")).y).toBe(0);
async function deleteBeta(page: Page) {
  await node(page, "Beta").locator(".p-head").click();
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(1);
}

test("undo by the key after the Undo button of the notice", async ({ page }) => {
  const a = await start(page, cards);
  await moveAlpha(page, a);
  await deleteBeta(page);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(nodes(page)).toHaveCount(2);
  await undo(page);
  await alphaIsBack(a);
});

test("undo by the key after a card was put back from the trash", async ({ page }) => {
  await start(page, cards);
  await deleteBeta(page);
  await page.getByRole("button", { name: /^Trash, 1/ }).click();
  await page.getByRole("button", { name: /^Put back/ }).click();
  await expect(nodes(page)).toHaveCount(2);
  await undo(page);
  await expect(nodes(page)).toHaveCount(1);
});

test("Escape in the trash gives the focus back to its button", async ({ page }) => {
  await start(page, cards);
  await deleteBeta(page);
  await page.getByRole("button", { name: /^Trash, 1/ }).click();
  await expect(page.getByRole("button", { name: /^Put back/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Trash, 1/ })).toBeFocused();
});

test("after Escape in a note the keys delete it and bring it back", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0), { name: "N", note: "hello", x: 300, y: 0 }]);
  await moveAlpha(page, a);
  await page.locator(".p-note").dblclick();
  await expect(page.getByLabel("Note text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Note text")).toHaveCount(0);
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(1);
  await undo(page);
  await expect(nodes(page)).toHaveCount(2);
  await undo(page);
  await alphaIsBack(a);
});

test("undo by the key after Escape in a comment", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0)]);
  await moveAlpha(page, a);
  await page.keyboard.press("c");
  await page.locator(".p-text h2").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await undo(page);
  await alphaIsBack(a);
});

test("a dialog, a menu or a field of bb keeps its keys", async ({ page }) => {
  const a = await start(page, cards);
  await moveAlpha(page, a);
  await node(page, "Beta").locator(".p-head").click();
  await page.evaluate(() => {
    const outside = document.createElement("div");
    outside.innerHTML = `<div role="dialog" tabindex="-1">Dialog</div><div role="menu" tabindex="-1">Menu</div><textarea></textarea><div contenteditable="true">Text</div>`;
    document.body.append(outside);
  });
  for (const place of ["body > div > [role=dialog]", "body > div > [role=menu]", "body > div > textarea", "body > div > [contenteditable]"]) {
    await page.locator(place).focus();
    for (const key of ["ControlOrMeta+z", "ControlOrMeta+a", "ControlOrMeta+g", "Enter", "Escape"]) await page.keyboard.press(key);
  }
  // The browser gives the focus to the body, but a dialog already took this key.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    document.addEventListener("keydown", (e) => e.preventDefault(), { capture: true, once: true });
  });
  await page.keyboard.press("Escape");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  await expect(nodes(page)).toHaveCount(2);
  expect((await saved(a, "Alpha")).y).toBeGreaterThan(0);
});

test("after a click elsewhere in bb the keys do not belong to the canvas", async ({ page }) => {
  const a = await start(page, cards);
  await moveAlpha(page, a);
  await page.evaluate(() => {
    const header = document.createElement("header");
    header.textContent = "bb header";
    header.style.cssText = "position: fixed; inset: 0 auto auto 0; z-index: 9999";
    document.body.append(header);
  });
  await page.getByText("bb header").click();
  await expect(page.locator("body")).toBeFocused();
  await undo(page);
  await page.keyboard.press("ControlOrMeta+a");
  // There is nothing to wait for: no request may go out.
  await page.waitForTimeout(300);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  expect((await saved(a, "Alpha")).y).toBeGreaterThan(0);
  await page.locator(".react-flow__pane").click({ position: { x: 900, y: 90 } });
  await undo(page);
  await alphaIsBack(a);
});

test("with the focus nowhere the full view knows only undo and Escape", async ({ page }) => {
  const a = await start(page, cards);
  await moveAlpha(page, a);
  const full = page.locator(".p-full");
  const openBeta = async () => {
    await node(page, "Beta").locator(".p-head").dblclick();
    await expect(full).toContainText("2 / 2");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(page.locator("body")).toBeFocused();
  };
  await openBeta();
  for (const key of ["ControlOrMeta+a", "ControlOrMeta+g", "F2", "Backspace"]) await page.keyboard.press(key);
  await expect(full).toBeVisible();
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
  // 1 press leaves only the full view, the card stays marked.
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  await expect(nodes(page)).toHaveCount(2);
  await openBeta();
  await undo(page);
  await alphaIsBack(a);
  await expect(full).toHaveCount(0);
});

test("the trash calls a note by its first words", async ({ page }) => {
  const a = await start(page, [{ name: "N", note: "Ask Eva\nabout the price", x: 0, y: 0 }]);
  const { artifacts: [note] } = await a.post<{ artifacts: { id: string }[] }>("rpc/canvas");
  await a.post("rpc/remove", { ids: [note?.id] });
  await page.getByRole("button", { name: /^Trash, 1/ }).click();
  await expect(page.getByRole("button", { name: "Put back: Ask Eva", exact: true })).toBeVisible();
});
