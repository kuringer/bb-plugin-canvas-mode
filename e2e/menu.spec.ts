import { expect, type Page, test } from "@playwright/test";
import { start } from "./commentActions";

const menu = (page: Page) => page.getByRole("menu");
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
const nodes = (page: Page) => page.locator(".react-flow__node");
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const cards = [
  { name: "Text", text: "# Head\n\nParagraph", x: 0, y: 0, w: 320, h: 200 },
  { name: "Page", html: "<h1>Title</h1>", x: 360, y: 0, w: 320, h: 200 },
];

test("right click on a card deletes it, Cmd+Z right after brings it back", async ({ page }) => {
  await start(page, cards);
  await nodes(page).filter({ hasText: "Paragraph" }).click({ button: "right" });
  await expect(menu(page)).toHaveText(/Full view.*Comment.*Move to….*Show whole card.*Delete/);
  await expect(page.getByRole("list", { name: "Message is about" })).toContainText("Text");
  await shot(page, "menu-card");
  await item(page, /Delete/).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(nodes(page)).toHaveCount(2);
  // The same after the button and after the key.
  await page.locator(".p-head").first().click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(nodes(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(nodes(page)).toHaveCount(2);
  await page.locator(".p-head").first().click();
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(nodes(page)).toHaveCount(2);
});

test("the full view opens from the menu, Escape goes back and the canvas keeps its shortcuts", async ({ page }) => {
  await start(page, cards);
  const html = nodes(page).filter({ has: page.locator("iframe") });
  await html.click({ button: "right" });
  await item(page, "Full view").click();
  await expect(page.locator(".p-full")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
  await html.locator(".p-head").click({ button: "right" });
  await item(page, /Delete/).click();
  await expect(nodes(page)).toHaveCount(1);
  await page.locator(".p-head").click();
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(0);
});

test("a marked group is deleted as a whole", async ({ page }) => {
  await start(page, cards);
  const heads = page.locator(".p-head");
  await heads.nth(0).click();
  await heads.nth(1).click({ modifiers: ["ControlOrMeta"] });
  await heads.nth(1).click({ button: "right" });
  await expect(item(page, "Comment")).toHaveCount(0);
  await item(page, "Delete (2)").click();
  await expect(nodes(page)).toHaveCount(0);
});

test("a comment on the part under the pointer; the head switches the comment mode on", async ({ page }) => {
  await start(page, cards);
  await page.locator(".p-text p").click({ button: "right" });
  await item(page, "Comment").click();
  await expect(page.getByRole("dialog", { name: "Comment" })).toContainText("Paragraph");
  await page.getByRole("textbox", { name: "Comment" }).fill("Shorten");
  await page.keyboard.press("Enter");
  await expect(page.locator(".p-chip")).toContainText("Shorten");
  const box = await page.locator("iframe").boundingBox();
  if (!box) throw new Error("no page");
  await page.mouse.click(box.x + 30, box.y + 40, { button: "right" });
  await item(page, "Comment").click();
  await expect(page.getByRole("dialog", { name: "Comment" })).toContainText("Title");
  await page.keyboard.press("Escape");
  await page.locator(".p-head").first().click({ button: "right" });
  await item(page, "Comment").click();
  await expect(page.locator(".p-comment-mode")).toHaveAttribute("aria-pressed", "true");
  // Escape closes only the menu, not the comment mode under it.
  await page.locator(".p-head").first().click({ button: "right" });
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator(".p-comment-mode")).toHaveAttribute("aria-pressed", "true");
});

test("empty canvas offers a note at that place; keyboard, edge and closing", async ({ page }) => {
  await start(page, cards);
  const pane = await page.locator(".react-flow__pane").boundingBox();
  if (!pane) throw new Error("no canvas");
  const corner = { x: pane.x + pane.width - 5, y: pane.y + pane.height - 5 };
  await page.mouse.click(corner.x, corner.y, { button: "right" });
  const at = await menu(page).boundingBox();
  expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(pane.x + pane.width);
  expect((at?.y ?? 0) + (at?.height ?? 0)).toBeLessThanOrEqual(pane.y + pane.height);
  await page.mouse.wheel(0, 20);
  await expect(menu(page)).toHaveCount(0);

  await page.mouse.click(pane.x + 40, pane.y + 90, { button: "right" });
  await shot(page, "menu-pane");
  await expect(menu(page)).toHaveText(/Add note here.*New folder here.*Tidy up.*Show whole canvas/);
  await page.keyboard.press("ArrowUp");
  await expect(item(page, "Show whole canvas")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Note text")).toBeFocused();
  await page.keyboard.type("Here");
  const note = await nodes(page).filter({ has: page.locator("textarea") }).boundingBox();
  expect(Math.abs((note?.x ?? 0) - pane.x - 40)).toBeLessThan(3);
  expect(Math.abs((note?.y ?? 0) - pane.y - 90)).toBeLessThan(3);
});

test("the bar at the top moves the marked cards to a folder", async ({ page }) => {
  await start(page, cards);
  await page.locator(".p-head").first().click({ button: "right" });
  await item(page, "Move to…").click();
  await item(page, "New folder").click();
  await page.getByLabel("Folder name").fill("Ideas");
  await page.keyboard.press("Enter");
  await expect(page.locator(".p-folder-flap")).toHaveText("1 card");
  await page.locator(".p-head").click();
  const button = page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Move to…" });
  const from = await button.boundingBox();
  await button.click();
  const to = await menu(page).boundingBox();
  expect(to?.x).toBeCloseTo(from?.x ?? 0, 0);
  expect(to?.y).toBeCloseTo((from?.y ?? 0) + (from?.height ?? 0) + 6, 0);
  await item(page, "Ideas").click();
  await expect(page.locator(".p-folder-flap")).toHaveText("2 cards");
});

test("less motion: the view changes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, cards);
  const zoom = () => page.locator(".react-flow__viewport").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  const before = await zoom();
  const seen = await page.getByRole("button", { name: "Zoom in" }).evaluate(async (button: HTMLElement) => {
    const view = document.querySelector<HTMLElement>(".react-flow__viewport");
    const zooms = new Set<number>();
    button.click();
    for (const end = performance.now() + 300; performance.now() < end;) {
      zooms.add(new DOMMatrix(view?.style.transform).a);
      await new Promise(requestAnimationFrame);
    }
    return [...zooms];
  });
  // The old zoom may be there for the first frame, but nothing between it and the new one.
  expect(seen.filter((z) => z !== before)).toHaveLength(1);
});

test("the controls do not cover a wide canvas shown whole", async ({ page }) => {
  // Wide and low: the width decides the zoom, so without room at the top the cards would sit under the controls.
  await start(page, [0, 1, 2, 3].map((i) => ({ name: `Card ${i}`, text: "a", x: i * 640, y: 0, w: 600, h: 1100 })));
  await page.getByRole("button", { name: "Show whole canvas" }).click();
  await page.waitForTimeout(450);
  const bar = await page.getByRole("toolbar", { name: "Canvas" }).boundingBox();
  const last = await nodes(page).last().boundingBox();
  expect(last?.y).toBeGreaterThan((bar?.y ?? 0) + (bar?.height ?? 0));
});
