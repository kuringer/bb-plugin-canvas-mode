// Gestures cut in the middle: a switch of the window, of the surface, of a key.
import { expect, type Page, test } from "@playwright/test";
import { box, card, flap, settled, start, text } from "./actions";

const view = (page: Page) => page.locator(".react-flow__viewport").evaluate(el => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  return { x: m.e, y: m.f, zoom: m.a };
});
const painted = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

// A discrete navigation arrives before the wheel batch is committed.
test("back from a folder wins over its queued wheel batch", async ({ page }) => {
  await start(page, [text("Outside", 0), text("Inside", 550)]);
  await card(page, "Inside").locator(".p-head").click();
  await page.keyboard.press("ControlOrMeta+g");
  await page.getByLabel("Folder name").fill("Folder");
  await page.keyboard.press("Enter");
  await settled(page);
  const outer = await view(page);
  await flap(page).dblclick();
  const back = page.getByRole("button", { name: "Canvas", exact: true });
  await back.waitFor();
  await settled(page);
  await back.evaluate(el => {
    document.querySelector(".react-flow__pane")?.dispatchEvent(new WheelEvent("wheel", { deltaX: 100, deltaY: 123, bubbles: true, cancelable: true }));
    (el as HTMLElement).click();
  });
  await painted(page);
  const after = await view(page);
  await expect(back).toHaveCount(0);
  expect(after).toEqual(outer);
});

test("losing window focus cancels an active hand drag, including React Flow", async ({ page }) => {
  await start(page, [text("Card", 0)]);
  const b = await box(page.locator(".p-head"));
  await page.mouse.move(b.x + 30, b.y + 10);
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30);
  const canvas = page.locator(".p-canvas");
  await expect(canvas).toHaveAttribute("data-hand", "down");
  const before = await view(page);
  await page.evaluate(({ x, y }) => {
    window.dispatchEvent(new FocusEvent("blur"));
    // The button was released outside the window. No mouseup reaches d3-zoom.
    window.dispatchEvent(new MouseEvent("mousemove", { view: window, clientX: x, clientY: y, buttons: 0 }));
  }, { x: b.x + 130, y: b.y + 85 });
  await painted(page);
  const after = await view(page);
  expect(after).toEqual(before);
  await expect(canvas).not.toHaveAttribute("data-hand");
});

test("middle drag from a previously focused card keeps its grabbing cursor", async ({ page }) => {
  await start(page, [text("Card", 0)]);
  const head = page.locator(".p-head");
  await head.click();
  const b = await box(head);
  await page.mouse.move(b.x + 30, b.y + 10);
  await page.mouse.down({ button: "middle" });
  const actual = await page.locator(".p-canvas").getAttribute("data-hand");
  await page.mouse.up({ button: "middle" });
  expect(actual).toBe("down");
});

test("a wheel after a switch of the window is a new gesture", async ({ page }) => {
  await start(page, [{ ...text("Long", 0), text: "Scroll.\n\n".repeat(60) }]);
  await page.locator(".p-head").click();
  const canvas = page.locator(".p-canvas");
  const before = await view(page);
  await canvas.evaluate(el => {
    const go = (selector: string, dy: number) => el.querySelector(selector)?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: dy }));
    go(".p-scroll", 10);
    window.dispatchEvent(new FocusEvent("blur"));
    window.dispatchEvent(new FocusEvent("focus"));
    go(".react-flow__pane", 27);
  });
  await painted(page);
  const after = await view(page);
  expect(after.y).toBe(before.y - 27);
});

test("a single pinch delivered in both WebKit event formats scales only once", async ({ page }) => {
  await start(page, [text("Card", 0)]);
  const before = await view(page);
  await page.locator(".react-flow__pane").evaluate(el => {
    const gesture = (type: string, scale: number) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX: 600, clientY: 300, scale }));
    gesture("gesturestart", 1);
    gesture("gesturechange", 2 ** 0.1);
    el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 600, clientY: 300, deltaY: -5, ctrlKey: true }));
    gesture("gestureend", 2 ** 0.1);
  });
  await painted(page);
  const ratio = (await view(page)).zoom / before.zoom;
  expect(ratio).toBeCloseTo(2 ** 0.1, 4);
});

test("Space drag from a focused card keeps its cursor and its key over repeated drags", async ({ page }) => {
  await start(page, [text("Card", 0)]);
  const node = page.locator(".react-flow__node");
  await node.focus();
  await expect(node).toBeFocused();
  const b = await box(page.locator(".p-head"));
  await page.mouse.move(b.x + 30, b.y + 10);
  await page.keyboard.down("Space");
  const canvas = page.locator(".p-canvas");
  await expect(canvas).toHaveAttribute("data-hand", "ready");
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30);
  const down = await canvas.getAttribute("data-hand");
  await page.mouse.up();
  const next = await canvas.getAttribute("data-hand");
  await page.keyboard.up("Space");
  expect({ down, next }).toEqual({ down: "down", next: "ready" });
});

test("Cmd pressed in the momentum of a pan does not zoom, a new gesture does", async ({ page }) => {
  await start(page, [text("Card", 0)]);
  const before = await view(page);
  const wheel = (metaKey: boolean) => page.locator(".react-flow__pane").evaluate((el, metaKey) => {
    el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 600, clientY: 300, deltaY: 20 }));
    el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 600, clientY: 300, deltaY: 20, metaKey }));
  }, metaKey);
  await wheel(true);
  await painted(page);
  expect(await view(page)).toEqual({ ...before, y: before.y - 40 });
  await page.waitForTimeout(190);
  await page.keyboard.down("Meta");
  await page.mouse.move(600, 300);
  await page.mouse.wheel(0, 20);
  await painted(page);
  await page.keyboard.up("Meta");
  expect((await view(page)).zoom).toBeLessThan(before.zoom);
});
