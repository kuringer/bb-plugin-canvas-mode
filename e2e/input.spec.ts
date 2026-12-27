import { expect, type Locator, type Page, test } from "@playwright/test";
import { box, card, center, flap, makeFolder, painted, placeOf, settled, start, text, view } from "./actions";

const long = { ...text("Long", 0), text: "Scroll me.\n\n".repeat(60) };
const roundedCenter = async (el: Locator) => {
  const { x, y } = await center(el);
  return { x: Math.round(x), y: Math.round(y) };
};
const pause = (page: Page) => page.waitForTimeout(190); // A new gesture, not a continuation of momentum.
async function wheel(page: Page, at: { x: number; y: number }, modifiers: number, deltaY: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...at, deltaX: 0, deltaY, modifiers });
  await cdp.detach();
  await painted(page);
}
const synthetic = (target: Locator, init: Pick<WheelEventInit, "deltaY" | "ctrlKey" | "deltaX" | "deltaMode">) => target.evaluate((el, options) => {
  const r = el.getBoundingClientRect();
  return !el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: r.x + 8, clientY: r.y + 8, ...options }));
}, init);

test("one pan from empty space crosses a selected scrollable card and does not stick", async ({ page }) => {
  await start(page, [long]);
  await page.locator(".p-head").click();
  const body = page.locator(".p-scroll");
  const b = await box(body);
  const before = await view(page);
  await page.mouse.move(b.x + 60, b.y + b.height + 5);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -18);
  await painted(page);
  expect(await view(page)).toEqual({ ...before, y: before.y + 90 });
  // Start above the card too: now the card really could scroll in this direction.
  await pause(page);
  const hits = await body.evaluate(async (el) => {
    const r = el.getBoundingClientRect(), x = r.x + 50, y = r.top - 50;
    const targets = [];
    for (let i = 0; i < 8; i++) {
      const target = document.elementFromPoint(x, y);
      targets.push(!!target?.closest(".p-scroll"));
      target?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: 15 }));
      await new Promise(requestAnimationFrame);
    }
    return targets;
  });
  await painted(page);
  expect(hits[0]).toBe(false);
  expect(hits.at(-1)).toBe(true);
  expect(await view(page)).toEqual({ ...before, y: before.y - 30 });
  expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
});

test("in Hand the wheel scrolls the selected card as in Select, over another card it pans", async ({ page }) => {
  await start(page, [long, { ...long, name: "Other", x: 320 }]);
  const scroller = card(page, "Long").locator(".p-scroll"), other = card(page, "Other").locator(".p-scroll");
  await scroller.click();
  await page.keyboard.press("h");
  const before = await view(page), at = await roundedCenter(scroller), beside = await roundedCenter(other);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scroller.evaluate((e) => e.scrollTop)).toBe(60);
  expect(await view(page)).toEqual(before);
  await pause(page);
  await page.mouse.move(beside.x, beside.y);
  await page.mouse.wheel(0, 40);
  await expect.poll(async () => (await view(page)).y).toBe(before.y - 40);
  expect(await other.evaluate((e) => e.scrollTop)).toBe(0);
});

test("only a single selected card with room on the requested axis scrolls, through momentum", async ({ page }) => {
  await start(page, [long, text("Short", 320)]);
  const scroller = card(page, "Long").locator(".p-scroll");
  const before = await view(page);
  await scroller.hover();
  await page.mouse.wheel(0, 20);
  await painted(page);
  expect.soft((await view(page)).y).toBe(before.y - 20);
  await scroller.click();
  await pause(page);
  const selected = await view(page);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  // Polling for the native scroll can take longer than the gesture timeout. Replay a
  // separate uninterrupted gesture that reaches the bottom and then leaves the card.
  await pause(page);
  await scroller.evaluate((el) => {
    const next = (target: Element) => target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 20 }));
    next(el);
    el.scrollTop = el.scrollHeight;
    next(el);
    const pane = document.querySelector(".react-flow__pane");
    if (pane) next(pane);
  });
  await painted(page);
  expect.soft(await view(page)).toEqual(selected);
  await pause(page);
  await scroller.hover();
  await page.mouse.wheel(0, 10);
  await painted(page);
  expect.soft((await view(page)).y).toBe(selected.y - 10);
  await pause(page);
  await page.mouse.wheel(20, 0);
  await painted(page);
  expect.soft((await view(page)).x).toBe(selected.x - 20);
  await page.keyboard.press("ControlOrMeta+a");
  await pause(page);
  await page.mouse.wheel(0, -20);
  await painted(page);
  expect((await view(page)).y).toBe(selected.y + 10);
});

test("text, table, note, shield, controls, dock and trash accept pan and prevent browser pinch", async ({ page }) => {
  await start(page, [text("Short", 0), { name: "Prices", table: { columns: ["Price"], rows: [[123]] }, x: 320, y: 0 }, { name: "Sticky", note: "Check", x: 0, y: 300 }, { name: "Page", html: "<p>Preview</p>", x: 500, y: 300 }]);
  for (const selector of [".p-text", ".p-table", ".p-note", ".p-shield", ".p-controls", ".p-dock", ".p-pill"]) {
    const target = page.locator(selector);
    const before = await view(page);
    expect.soft(await synthetic(target, { deltaY: 12 }), selector).toBe(true);
    await painted(page);
    expect.soft((await view(page)).y, selector).toBeCloseTo(before.y - 12, 1);
    expect.soft(await synthetic(target, { deltaY: -1, ctrlKey: true }), selector).toBe(true);
    await painted(page);
    expect.soft((await view(page)).zoom, selector).toBeGreaterThan(before.zoom);
  }
});

for (const [modifier, name] of [[2, "Ctrl"], [4, "Cmd"]] as const) {
  test(`${name} + wheel is a bounded notch anchored at the cursor even on a selected card`, async ({ page }) => {
    await start(page, [long]);
    const scroll = page.locator(".p-scroll");
    await scroll.click();
    const at = await roundedCenter(scroll);
    const before = await view(page);
    await wheel(page, at, modifier, -100);
    const after = await view(page);
    const ratio = after.zoom / before.zoom;
    expect(ratio).toBeGreaterThanOrEqual(1.1);
    expect(ratio).toBeLessThanOrEqual(1.25);
    for (const k of ["x", "y"] as const) expect(at[k] - after[k]).toBeCloseTo((at[k] - before[k]) * ratio, 1);
    await page.mouse.move(40, 100);
    await page.mouse.wheel(20, -35);
    await painted(page);
    expect(await view(page)).toEqual({ ...after, x: after.x - 20, y: after.y + 35 });
  });
}

test("Mac Ctrl wheel on the pane does not jump; Shift wheel moves horizontally", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { value: "Macintosh" }));
  await start(page, [long]);
  const before = await view(page);
  await wheel(page, { x: 150, y: 150 }, 2, -100);
  const zoomed = await view(page);
  expect.soft(zoomed.zoom / before.zoom).toBeLessThanOrEqual(1.25);
  expect.soft(zoomed.zoom / before.zoom).toBeGreaterThanOrEqual(1.1);
  await wheel(page, { x: 150, y: 150 }, 8, 60);
  expect(await view(page)).toEqual({ ...zoomed, x: zoomed.x - 60 });
});

for (const [tool, key] of [["Select", "v"], ["Hand", "h"], ["Comment", "c"]] as const) {
  for (const button of ["left", "middle"] as const) {
    test(`${tool}: ${button === "left" ? "Space" : "middle"} drag pans from a card without moving it`, async ({ page }) => {
      await start(page, [long]);
      if (button === "left") await page.getByRole("button", { name: tool, exact: true }).click();
      else await page.keyboard.press(key);
      const before = await view(page), pos = await placeOf(page, "Long");
      const at = await roundedCenter(page.locator(".p-scroll"));
      await page.mouse.move(at.x, at.y);
      if (button === "left") await page.keyboard.down("Space");
      const cursor = () => page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y) as Element).cursor, at);
      if (button === "left") expect.soft(await cursor()).toBe("grab");
      await page.mouse.down({ button });
      await page.mouse.move(at.x + 60, at.y - 20, { steps: 4 });
      expect.soft(await cursor()).toBe("grabbing");
      await page.mouse.up({ button });
      if (button === "left") await page.keyboard.up("Space");
      await painted(page);
      expect(await view(page)).toEqual({ ...before, x: before.x + 60, y: before.y - 20 });
      expect(await placeOf(page, "Long")).toEqual(pos);
      await expect(page.locator("article[data-selected]")).toHaveCount(0);
      await expect(page.locator(".p-tools [aria-pressed=true]")).toHaveAccessibleName(tool);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }
}

test("Space still presses a focused button and types; editing a note keeps its scroll", async ({ page }) => {
  await start(page, [long]);
  await page.getByRole("button", { name: "Add a note", exact: true }).press("Space");
  const note = page.getByLabel("Note text");
  await note.pressSequentially("one two");
  await expect(note).toHaveValue("one two");
  await note.fill("Row\n".repeat(60));
  await note.evaluate((el) => { el.scrollTop = 0; });
  await note.hover();
  const before = await view(page);
  await page.mouse.wheel(0, 45);
  await expect.poll(() => note.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(await view(page)).toEqual(before);
  expect(await synthetic(note, { ctrlKey: true, deltaY: -3 })).toBe(true);
  await painted(page);
  expect((await view(page)).zoom).toBeGreaterThan(before.zoom);
});

test("a wheel under a held card moves a folder under the pointer; a pinch preserves the grab", async ({ page }) => {
  await start(page, [text("Other", 0), { ...long, x: 320 }, text("Box", 640)]);
  await makeFolder(page, ["Box"], "Folder");
  const head = card(page, "Long").locator(".p-head");
  const at = await roundedCenter(head), to = await roundedCenter(flap(page));
  const x = at.x + 40, y = at.y + 40;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 4 });
  const held = await box(head);
  await page.mouse.wheel(to.x - x, to.y - y);
  await painted(page);
  const moved = await box(head);
  expect.soft(moved.x).toBeCloseTo(held.x, 0);
  expect.soft(moved.y).toBeCloseTo(held.y, 0);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -5);
  await page.keyboard.up("Control");
  await painted(page);
  const zoom = (await view(page)).zoom;
  expect(zoom).toBeGreaterThan(1);
  const pinched = await box(head);
  expect((x - pinched.x) / zoom).toBeCloseTo(x - held.x, 0);
  expect((y - pinched.y) / zoom).toBeCloseTo(y - held.y, 0);
  await expect(page.locator(".p-folder")).toHaveAttribute("data-over", /over|opening/, { timeout: 500 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__node-artifact")).toHaveCount(1);
});

test("comments and menus allow navigation; input takes over a fit and a new card cannot steal it", async ({ page }) => {
  const a = await start(page, [long]);
  await page.keyboard.press("c");
  const before = await view(page);
  await page.locator(".p-scroll").hover();
  await page.mouse.wheel(0, 100);
  await painted(page);
  expect((await view(page)).y).toBe(before.y - 100);
  await page.keyboard.press("c");
  await page.mouse.click(100, 100, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.move(50, 200);
  await page.mouse.wheel(0, 50);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByLabel("Show whole canvas").click();
  await painted(page);
  await synthetic(page.locator(".p-controls"), { deltaY: -65 });
  await painted(page);
  const held = await view(page);
  await a.tool("canvas_mode_create", text("Far", 5000));
  await expect(page.locator(".p-notice")).toBeVisible();
  await settled(page);
  expect(await view(page)).toEqual(held);
});

test("a pinch interrupts animated zoom and a burst of wheel events commits once", async ({ page }) => {
  await start(page, [long]);
  await page.getByLabel("Zoom in", { exact: true }).click();
  await painted(page);
  await synthetic(page.locator(".p-controls"), { deltaY: 100, ctrlKey: true });
  await painted(page);
  const stopped = await view(page);
  expect(stopped.zoom).toBeLessThan(1.1);
  await settled(page);
  expect(await view(page)).toEqual(stopped);
  const changes = await page.locator(".react-flow__viewport").evaluate(async (el) => {
    const styles = new Set<string>();
    const observer = new MutationObserver(() => styles.add((el as HTMLElement).style.transform));
    observer.observe(el, { attributes: true, attributeFilter: ["style"] });
    for (let i = 0; i < 10; i++) el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 1.5, deltaY: 2 }));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    observer.disconnect();
    return styles.size;
  });
  expect(changes).toBe(1);
  const moved = await view(page);
  expect(moved.x).toBeCloseTo(stopped.x - 15, 2);
  expect(moved.y).toBeCloseTo(stopped.y - 20, 2);
});

test("wheel alone protects the view from new cards, including while a dock scrolls", async ({ page }) => {
  const agent = await start(page, [long]);
  const dock = page.locator(".p-dock");
  const before = await view(page);
  expect(await synthetic(dock, { deltaX: -50, deltaY: 15 })).toBe(true);
  await painted(page);
  await agent.tool("canvas_mode_create", text("Far", 5000));
  await expect(page.locator(".p-notice")).toBeVisible();
  expect(await view(page)).toEqual({ ...before, x: before.x + 50, y: before.y - 15 });
  await page.locator(".p-messages-toggle").click();
  // Give the fake host a scrolling message list.
  const messages = page.locator(".p-timeline");
  await messages.evaluate((el) => {
    el.style.overflow = "auto";
    el.append(Object.assign(document.createElement("div"), { textContent: "Message ".repeat(1000) }));
  });
  const held = await view(page);
  await pause(page);
  await messages.hover();
  await page.mouse.wheel(0, 40);
  await expect.poll(() => messages.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await view(page)).toEqual(held);
  await pause(page);
  // Known in advance: a slow `hover` between the two would make the second one a new gesture.
  const over = await center(messages);
  await page.mouse.move(30, 200);
  await page.mouse.wheel(0, -10);
  await page.mouse.move(over.x, over.y);
  await page.mouse.wheel(0, -20);
  await painted(page);
  expect((await view(page)).y).toBe(held.y + 30);
});

test("the trash and tall menus keep their own native scrolling", async ({ page }) => {
  await start(page, Array.from({ length: 10 }, (_, i) => text(`Card ${i}`, i * 300)));
  await page.mouse.click(100, 100);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "Trash, 10" }).click();
  const list = page.locator(".p-trash ul");
  const held = await view(page);
  await list.hover();
  await page.mouse.wheel(0, 55);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.mouse.click(100, 100, { button: "right" });
  const menu = page.getByRole("menu");
  await menu.evaluate((el) => { el.style.maxHeight = "42px"; });
  await pause(page);
  await menu.hover();
  await page.mouse.wheel(0, 30);
  await expect.poll(() => menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await view(page)).toEqual(held);
});

test.describe("touchscreen", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("React Flow still pans with one finger and zooms with two", async ({ page }) => {
    await start(page, [long]);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", xs: number[]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: xs.map((x, id) => ({ id, x, y: 180 })) });
    const before = await view(page);
    await touch("touchStart", [120]);
    await touch("touchMove", [170]);
    await touch("touchEnd", []);
    await painted(page);
    expect((await view(page)).x).toBeGreaterThan(before.x);
    await touch("touchStart", [100, 240]);
    await touch("touchMove", [60, 280]);
    await touch("touchEnd", []);
    await painted(page);
    expect((await view(page)).zoom).toBeGreaterThan(before.zoom);
    expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
  });
});

test("WebKit gesture scales are cumulative, not multipliers, and do not reach the browser", async ({ page }) => {
  await start(page, [long]);
  const before = await view(page);
  const prevented = await page.locator(".p-text").evaluate((el) => [1, 1.1, 1.2, 1.2].map((scale, i) => {
    const event = new Event(i === 0 ? "gesturestart" : i === 3 ? "gestureend" : "gesturechange", { bubbles: true, cancelable: true });
    return !el.dispatchEvent(Object.assign(event, { clientX: 600, clientY: 300, scale }));
  }));
  await painted(page);
  expect(prevented).toEqual([true, true, true, true]);
  expect((await view(page)).zoom).toBeCloseTo(before.zoom * 1.2);
});

test("full view keeps live page scrolling and cancels pinch locally", async ({ page }) => {
  await start(page, [{ name: "Live", html: "<!doctype html><html style='--page:live'><body><div style='height:3000px'>Scroll</div></body></html>" }]);
  await page.locator(".p-head").dblclick();
  const body = page.locator(".p-full").frameLocator("iframe").frameLocator("iframe").locator("body");
  await expect(body).toBeVisible();
  expect(await body.evaluate(() => document.documentElement.style.getPropertyValue("--page"))).toBe("live");
  const before = await view(page);
  await page.mouse.move(640, 320);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => body.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(await synthetic(body, { ctrlKey: true, deltaY: 20 })).toBe(true);
  expect(await synthetic(page.locator(".p-dock"), { ctrlKey: true, deltaY: 20 })).toBe(true);
  expect(await view(page)).toEqual(before);
});
