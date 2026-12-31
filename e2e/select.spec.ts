// Marking many cards: Shift, the frame, the bar and what the agent gets.
import { expect, type Page, test } from "@playwright/test";
import { beginFrame, box, card, drag, marked, mode, node, painted, placeOf, saved, settled, shot, start, text, three, undo } from "./actions";

const tool = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selection" });
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((e: HTMLElement) => e.style.transform);
async function frame(page: Page, from: string, to: string, up = true) {
  await beginFrame(page, from, to);
  await painted(page);
  if (up) await page.mouse.up();
}

test("Shift draws a frame that adds the cards it touches; Shift + click takes one out", async ({ page }) => {
  await start(page, three);
  await card(page, "Three").locator(".p-head").click();
  const before = await view(page);
  await page.keyboard.down("Shift");
  await frame(page, "One", "Two", false);
  await expect(page.locator(".p-select-box")).toBeVisible();
  await shot(page, "select-frame");
  await page.mouse.up();
  await expect(page.locator(".p-select-box")).toBeHidden();
  await expect(marked(page)).toHaveCount(3);
  // The click after a frame must not mark or clear anything, and the next one works at once.
  await card(page, "Two").locator(".p-head").click();
  await expect(marked(page)).toHaveCount(2);
  await card(page, "Two").locator(".p-head").click();
  await expect(marked(page)).toHaveCount(3);
  await card(page, "One").locator(".p-head").click();
  await page.keyboard.up("Shift");
  await expect(bar(page)).toContainText("2 selected");
  expect(await view(page)).toBe(before);
  // Corners would resize only one of them.
  await expect(page.locator(".p-resize-handle")).toHaveCount(0);
  // A plain click on one of them leaves only that one.
  await card(page, "Three").locator(".p-head").click();
  await expect(marked(page)).toHaveCount(1);
  await expect(marked(page)).toContainText("Three");
  await expect(page.locator(".p-resize-handle")).not.toHaveCount(0);
});

test("click, frame, drag of the group, one undo", async ({ page }) => {
  const a = await start(page, three);
  await expect(mode(page)).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toHaveCount(0);
  await shot(page, "select-empty");
  const before = await view(page);
  await card(page, "One").locator(".p-body").click();
  await card(page, "Three").locator(".p-body").click({ modifiers: ["Shift"] });
  await expect(bar(page)).toContainText("2 selected");
  await shot(page, "select-two");
  const places = [await placeOf(page, "One"), await placeOf(page, "Two"), await placeOf(page, "Three")];
  const h = await box(card(page, "Three").locator(".p-body"));
  await page.mouse.move(h.x + 60, h.y + 60);
  await page.mouse.down();
  await page.mouse.move(h.x + 60, h.y + 130, { steps: 5 });
  await page.mouse.up();
  const now = [await placeOf(page, "One"), await placeOf(page, "Two"), await placeOf(page, "Three")];
  expect(now[0]?.[1]).toBeGreaterThan(places[0]?.[1] ?? 0);
  expect(now[2]?.[1]).toBeGreaterThan(places[2]?.[1] ?? 0);
  expect(now[1]).toEqual(places[1]);
  await expect(marked(page)).toHaveCount(2);
  await expect.poll(async () => (await saved(a, "One")).y).toBe(now[0]?.[1]);
  await undo(page);
  await expect.poll(async () => [await placeOf(page, "One"), await placeOf(page, "Three")]).toEqual([places[0], places[2]]);
  // Shift + click on a marked card takes it out.
  await card(page, "Three").locator(".p-body").click({ modifiers: ["Shift"] });
  await expect(bar(page)).toContainText("1 selected");
  await frame(page, "One", "Three");
  await expect(bar(page)).toContainText("3 selected");
  expect(await view(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(marked(page)).toHaveCount(0);
  await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
});

test("a frame or a click starts a new selection, Shift adds, the empty canvas clears", async ({ page }) => {
  // Keep the first corner away from the auto-pan strip while drawing just around One.
  await page.setViewportSize({ width: 1500, height: 800 });
  await start(page, [...three, text("Four", 960)]);
  await frame(page, "One", "Two");
  await expect(marked(page)).toHaveText([/One/, /Two/]);
  await frame(page, "Three", "Four");
  await expect(marked(page)).toHaveText([/Three/, /Four/]);
  await page.keyboard.down("Shift");
  await frame(page, "One", "One");
  await page.keyboard.up("Shift");
  await expect(marked(page)).toHaveCount(3);
  // A click on one of the marked cards leaves only that one, a click on another moves the selection there.
  await card(page, "Four").locator(".p-body").click();
  await expect(marked(page)).toHaveText([/Four/]);
  await card(page, "Two").locator(".p-body").click();
  await expect(marked(page)).toHaveText([/Two/]);
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 }, modifiers: ["Shift"] });
  await expect(marked(page)).toHaveCount(1);
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });
  await expect(marked(page)).toHaveCount(0);
  await page.locator(".react-flow__pane").dblclick({ position: { x: 5, y: 300 } });
  await expect(page.getByLabel("Note text")).toBeFocused();
  await expect(page.locator("article")).toHaveCount(5);
  await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
});

test("Escape gives up a frame, arrows move what a frame marked", async ({ page }) => {
  const a = await start(page, three);
  await card(page, "Three").locator(".p-head").click();
  await page.keyboard.press("s");
  await frame(page, "One", "Two", false);
  await expect(marked(page)).toHaveText([/One/, /Two/]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(marked(page)).toHaveText([/Three/]);
  await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Clear the selection" }).click();
  await expect(marked(page)).toHaveCount(0);
  await frame(page, "One", "Two");
  await expect(marked(page)).toHaveCount(2);
  const [x = 0] = await placeOf(page, "One");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await saved(a, "One")).x).toBeGreaterThan(x);
  expect((await saved(a, "Two")).x - (await saved(a, "One")).x).toBe(320);
  expect((await saved(a, "Three")).x).toBe(640);
});

test("a frame follows a wheel and moves the canvas at its edge", async ({ page }) => {
  await start(page, [...three, text("Far", 1500)]);
  await page.getByRole("button", { name: "Zoom to 100%" }).click();
  await settled(page);
  const pane = await box(page.locator(".p-canvas"));
  await page.locator(".react-flow__pane").evaluate((e) => e.dispatchEvent(new WheelEvent("wheel", { deltaX: -2000, bubbles: true, cancelable: true })));
  await painted(page);
  await page.mouse.move(pane.x + 200, pane.y + 100);
  await page.mouse.down();
  await page.mouse.move(pane.x + 300, pane.y + pane.height / 2, { steps: 3 });
  await painted(page);
  const wide = (await box(page.locator(".p-select-box"))).width;
  await page.mouse.wheel(40, 0);
  await painted(page);
  expect((await box(page.locator(".p-select-box"))).width).toBeCloseTo(wide + 40, 0);
  await page.mouse.move(pane.x + pane.width - 3, pane.y + pane.height / 2, { steps: 3 });
  await expect.poll(() => marked(page).count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.mouse.up();
  const still = await view(page);
  await painted(page);
  expect(await view(page)).toBe(still);
});

test("more than 4 marked cards are 1 chip, the message is about all of them", async ({ page }) => {
  const names = ["A1", "A2", "A3", "A4", "A5", "A6"];
  const a = await start(page, names.map((n, i) => text(n, i * 280)));
  await page.keyboard.press("ControlOrMeta+a");
  await expect(bar(page)).toContainText("6 selected");
  const about = page.getByRole("list", { name: "Message is about" });
  await expect(about.getByRole("listitem")).toHaveText(["6 cards"]);
  await shot(page, "select-many");
  const { context } = await a.say("Make them shorter");
  for (const name of names) expect(context.split("Selected, the message is about these")[1]).toContain(name);
  await about.getByRole("button", { name: "Unselect all" }).click();
  await expect(marked(page)).toHaveCount(0);
});

test("the tools are exclusive, a fresh canvas always opens in Select", async ({ page }) => {
  await start(page, three);
  const active = (name: string) => expect(page.locator('.p-tools [aria-pressed="true"]')).toHaveAccessibleName(name);
  await active("Select");
  for (const [key, name] of [["v", "Select"], ["h", "Hand"], ["h", "Hand"], ["c", "Comment"], ["c", "Select"], ["c", "Comment"], ["h", "Hand"], ["s", "Select"], ["h", "Hand"], ["v", "Select"]] as const) {
    await page.keyboard.press(key);
    await active(name);
  }
  for (const name of ["Comment", "Hand", "Select", "Hand", "Hand", "Comment", "Select", "Hand"]) {
    await tool(page, name).click();
    await active(name);
  }
  await page.reload();
  await settled(page);
  await active("Select");
  await drag(page, "One", 60, 30);
  await expect.poll(() => placeOf(page, "One")).not.toEqual([0, 0]);
  await card(page, "Two").locator(".p-body").dblclick();
  await expect(page.getByRole("toolbar", { name: "Canvas" })).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Full view" })).toBeVisible();
});

test("adding a note returns to Select; a note that is open is saved and closed", async ({ page }) => {
  const a = await start(page, three);
  await tool(page, "Hand").click();
  await tool(page, "Add a note").click();
  await page.getByLabel("Note text").fill("Remember this");
  await page.getByLabel("Note text").press("Shift+S");
  await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Note text").fill("Remember this");
  await page.keyboard.down("Shift");
  await card(page, "One").locator(".p-head").click();
  await page.keyboard.up("Shift");
  await expect(page.getByLabel("Note text")).toHaveCount(0);
  await expect(card(page, "One").locator("article")).toHaveAttribute("data-selected");
  await expect.poll(async () => JSON.stringify(await a.post("rpc/canvas"))).toContain("Remember this");
});

for (const [width, height] of [[560, 720], [900, 700]] as const) {
  test(`in a window ${width} px wide every action stays in the bar, off the other controls`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page, three);
    await page.keyboard.press("ControlOrMeta+a");
    await expect(bar(page).getByRole("button", { name: "Select all" })).toHaveCount(0);
    await expect(bar(page)).toContainText("3 selected");
    await shot(page, `select-${width}`);
    const b = await box(bar(page));
    for (const button of await bar(page).getByRole("button").all()) {
      const { x, y, width: w, height: h } = await box(button);
      expect(x + w).toBeLessThanOrEqual(b.x + b.width);
      expect(y + h).toBeLessThanOrEqual(b.y + b.height);
    }
    for (const other of [page.getByRole("toolbar", { name: "Canvas" }), page.locator(".p-pill")]) {
      const o = await box(other);
      expect(b.x + b.width <= o.x || b.y >= o.y + o.height || b.y + b.height <= o.y).toBe(true);
    }
  });
}

const [MOD_F, HINT_F] = process.platform === "darwin" ? ["Meta+F", "⌘F"] : ["Control+F", "Ctrl F"];
test("each canvas control has an icon or a percentage and a delayed, non-interactive tooltip", async ({ page }) => {
  await start(page, three);
  const names = ["Find", "Select", "Hand", "Comment", "Add a note", "Zoom out", "Zoom to 100%", "Zoom in", "Show whole canvas"];
  const buttons = page.getByRole("toolbar", { name: "Canvas" }).getByRole("button");
  await expect(buttons).toHaveCount(names.length);
  const canvas = await box(page.locator(".p-canvas"));
  for (const [i, name] of names.entries()) {
    const button = buttons.nth(i);
    const keys = [MOD_F, "V S", "H", "C"][i];
    await expect(button).toHaveAccessibleName(name);
    await expect(button).not.toHaveAttribute("title");
    if (keys) await expect(button).toHaveAttribute("aria-keyshortcuts", keys);
    if (name !== "Zoom to 100%") await expect(button.locator(".ds-ic")).toHaveCount(1);
    const tip = button.locator(".p-tool-tip");
    await button.hover();
    await expect(tip).toBeHidden();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(name + (i ? keys?.[0] ?? "" : HINT_F));
    await expect(tip).toHaveCSS("pointer-events", "none");
    const r = await box(tip), b = await box(button);
    expect(r.y).toBeGreaterThan(b.y + b.height);
    expect(r.x + r.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  }
  await page.mouse.move(20, 200);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tool(page, "Select").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".p-tool-tip:visible")).toHaveText("HandH");
  await page.keyboard.press("Space");
  await expect(tool(page, "Hand")).toBeFocused();
  await expect(tool(page, "Hand")).toHaveAttribute("aria-pressed", "true");
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("one finger pans from the pane, two fingers still zoom, a tap replaces the selection", async ({ page }) => {
    await start(page, three);
    await tool(page, "Select").tap();
    await page.waitForTimeout(350);
    await expect(page.locator(".p-tool-tip:visible")).toHaveCount(0);
    await card(page, "Three").locator(".p-body").tap();
    await card(page, "Two").locator(".p-body").tap();
    await expect(marked(page)).toHaveCount(1);
    const one = await box(node(page, "One"));
    const before = await view(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number; id?: number }[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", { x: one.x - 15, y: one.y - 15 });
    for (const d of [10, 25, 40]) await touch("touchMove", { x: one.x + d, y: one.y + d });
    await painted(page);
    await touch("touchEnd");
    await expect(marked(page)).toHaveText([/Two/]);
    await expect.poll(() => view(page)).not.toBe(before);
    const zoom = await page.locator(".p-zoom").innerText();
    const at = { x: one.x + 20, y: one.y - 40 };
    await touch("touchStart", { ...at, id: 0 });
    await touch("touchStart", { ...at, id: 0 }, { x: at.x + 60, y: at.y, id: 1 });
    for (const d of [80, 110, 140]) await touch("touchMove", { ...at, id: 0 }, { x: at.x + d, y: at.y, id: 1 });
    await touch("touchEnd");
    await expect(page.locator(".p-zoom")).not.toHaveText(zoom);
    await expect(page.locator(".p-select-box")).toBeHidden();
    await expect(marked(page)).toHaveText([/Two/]);
  });
});

test("marks are seen at any zoom: a line around 1 card, a check on more of them and the others step back", async ({ page }) => {
  await start(page, [
    { name: "Page", html: "<body style='background:#fff'><h1>White page</h1></body>", x: 0, y: 0, w: 260, h: 170 },
    text("Two", 320), text("Three", 640), { name: "Note", note: "A note", x: 0, y: 220, w: 260, h: 120 }, { name: "Folder", folder: true, x: 320, y: 220 }, text("Far", 4000),
  ]);
  const checks = page.locator(".p-check"), ring = page.locator(".p-ring");
  const back = (name: string) => node(page, name).evaluate((e) => getComputedStyle(e, "::after").content !== "none");
  await node(page, "Two").locator(".p-head").click();
  await expect(ring).toHaveCount(1);
  await expect(checks).toHaveCount(0);
  expect((await box(ring)).width - (await box(node(page, "Two").locator(".p-card"))).width).toBeCloseTo(3, 0);
  expect(await back("Three")).toBe(false);
  await shot(page, "mark-one");
  await page.keyboard.down("Shift");
  await node(page, "Page").locator(".p-head").click();
  await page.keyboard.up("Shift");
  await expect(checks).toHaveCount(2);
  await expect(ring).toHaveCount(0);
  expect([await back("Two"), await back("Page"), await back("Three"), await back("Note"), await back("Folder")]).toEqual([false, false, true, true, true]);
  await shot(page, "mark-two");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await shot(page, "mark-two-dark");
  expect((await box(checks.first())).width).toBeCloseTo(18, 0);
  await page.getByRole("button", { name: "Zoom to 100%" }).click();
  await settled(page);
  expect((await box(checks.first())).width).toBeCloseTo(18, 0);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(checks).toHaveCount(6);
  await tool(page, "Select").click();
  await page.keyboard.press("Escape");
  await expect(checks).toHaveCount(0);
  expect(await back("Three")).toBe(false);
});
