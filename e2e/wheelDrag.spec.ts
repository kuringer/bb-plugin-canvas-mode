import { expect, type Locator, type Page, test } from "@playwright/test";
import { box, card, placeOf, start, text } from "./actions";

const long = { ...text("Long", 0), text: "Scroll me.\n\n".repeat(60) };
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((el) => {
  const { a: zoom, f: y } = new DOMMatrix(getComputedStyle(el).transform);
  return { zoom, y };
});
async function hold(page: Page, target: Locator, dy: number) {
  const b = await box(target);
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y + dy, { steps: 4 });
  await expect(page.locator(".p-drop")).toBeAttached();
  return { x, y };
}

test("a wheel pan stays on the canvas through a drop over selected text", async ({ page }) => {
  await start(page, [long]);
  await page.locator(".p-head").click();
  const scroll = card(page, "Long").locator(".p-scroll");
  await hold(page, scroll, 10);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  // The gap between events is part of the gesture, not the speed of the test machine.
  const wheel = (timeStamp: number) => scroll.evaluate((el, value) => {
    const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 24 });
    return !el.dispatchEvent(Object.defineProperty(e, "timeStamp", { value }));
  }, timeStamp);
  const before = await view(page);
  expect(await wheel(100)).toBe(true);
  await expect.poll(async () => (await view(page)).y).toBeCloseTo(before.y - 24);
  await page.mouse.up();
  await expect(page.locator(".p-drop")).toHaveCount(0);
  expect(await wheel(180)).toBe(true);
  await expect.poll(async () => (await view(page)).y).toBeCloseTo(before.y - 48);
  expect(await wheel(400)).toBe(false);
});

test("a cumulative WebKit pinch does not restart at a drop", async ({ page }) => {
  await start(page, [long]);
  const at = await hold(page, page.locator(".p-head"), 15);
  const gesture = (name: string, scale: number) => page.locator(".p-canvas").evaluate((el, { name, scale, at }) => {
    el.dispatchEvent(Object.assign(new MouseEvent(name, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }), { scale }));
  }, { name, scale, at });
  const before = await view(page);
  await gesture("gesturestart", 1);
  await gesture("gesturechange", 1.5);
  await expect.poll(async () => (await view(page)).zoom / before.zoom).toBeCloseTo(1.5);
  await page.mouse.up();
  await expect(page.locator(".p-drop")).toHaveCount(0);
  await gesture("gesturechange", 1.52);
  await gesture("gestureend", 1.52);
  await expect.poll(async () => (await view(page)).zoom / before.zoom).toBeCloseTo(1.52);
});

for (const over of ["pane", "card", "card in Select mode"]) {
  test(`Escape keeps the group marked on release over the ${over}`, async ({ page }) => {
    await start(page, [text("Alpha", 0), text("Beta", 300), text("Gamma", 600)]);
    const head = card(page, "Beta").locator(".p-head");
    await head.click();
    await page.keyboard.press("ControlOrMeta+a");
    const marks = page.locator(".react-flow__node.selected");
    await expect(marks).toHaveCount(3);
    if (over.endsWith("Select mode")) await page.locator(".p-select-mode").click();
    const original = await placeOf(page, "Beta");
    const at = await hold(page, head, 200);
    await page.keyboard.press("Escape");
    await expect(page.locator(".p-drop")).toHaveCount(0);
    await expect.poll(() => placeOf(page, "Beta")).toEqual(original);
    if (over !== "pane") await page.mouse.move(at.x, at.y);
    await expect(marks).toHaveCount(3);
    await page.mouse.up();
    await expect(marks).toHaveCount(3);
    await head.click();
    await expect(marks).toHaveCount(over.endsWith("Select mode") ? 2 : 1);
  });
}
