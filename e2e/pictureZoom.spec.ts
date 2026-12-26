// A picture in the full view: closer to a detail and back, with its comments in place.
import { expect, type Page, test } from "@playwright/test";
import { add, box, node, painted, start } from "./actions";
import { bring, cardsOf, type Made } from "./fileActions";
import { pair, pick, rewrite } from "./versionActions";

type Point = { x: number; y: number };
const TALL: Made = { name: "tall.png", w: 600, h: 1600 };
const image = (page: Page) => page.locator(".p-full-card .p-image").first();
const whole = (page: Page) => page.getByRole("button", { name: "Show whole picture" });

/** The picture itself on the screen, without the empty sides of its place. */
const shown = (page: Page) => image(page).evaluate((el: HTMLImageElement) => {
  const r = el.getBoundingClientRect(), fit = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
  const w = el.naturalWidth * fit, h = el.naturalHeight * fit;
  return { x: r.x + (r.width - w) / 2, y: r.y + (r.height - h) / 2, w, h };
});
/** The part of the picture under a point of the screen, in %. */
async function under(page: Page, at: Point) {
  const r = await shown(page);
  return { x: (at.x - r.x) / r.w * 100, y: (at.y - r.y) / r.h * 100 };
}
async function spot(page: Page, x: number, y: number) {
  const r = await shown(page);
  return { x: Math.round(r.x + r.w * x), y: Math.round(r.y + r.h * y) };
}
/** Chromium reports a pinch as a wheel with Ctrl. */
async function wheel(page: Page, at: Point, key: "ctrlKey" | "metaKey" | null, deltaY: number, times = 1, deltaX = 0) {
  await page.evaluate(({ at, key, deltaY, deltaX, times }) => {
    for (let i = 0; i < times; i++) document.elementFromPoint(at.x, at.y)?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, deltaX, deltaY, ...(key && { [key]: true }) }));
  }, { at, key, deltaY, deltaX, times });
  await painted(page);
}
async function open(page: Page, files = [TALL]) {
  const agent = await start(page);
  await bring(page, "drop", files, { x: 500, y: 200 });
  await expect(page.locator("article")).toHaveCount(files.length);
  await node(page, "tall.png").locator(".p-body").dblclick();
  await expect.poll(() => image(page).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(600);
  // The way in is animated.
  await page.locator(".p-full-area").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  return agent;
}

for (const key of ["ctrlKey", "metaKey"] as const) {
  test(`${key === "ctrlKey" ? "a pinch" : "Cmd and the wheel"} comes closer to the part under the pointer and back to the whole picture`, async ({ page }) => {
    await open(page);
    const first = await shown(page), at = await spot(page, 0.2, 0.3), part = await under(page, at);
    await wheel(page, at, key, -10, 8);
    const near = await shown(page), now = await under(page, at);
    expect(near.w / first.w).toBeCloseTo(2 ** 1.6, 1);
    expect(now.x).toBeCloseTo(part.x, 0);
    expect(now.y).toBeCloseTo(part.y, 0);
    await page.waitForTimeout(190);
    await wheel(page, await spot(page, 0.5, 0.5), key, 10, 20);
    const back = await shown(page);
    for (const k of ["x", "y", "w", "h"] as const) expect(back[k]).toBeCloseTo(first[k], 0);
  });
}

test("a close picture moves with two fingers and by a drag, never out of its place, and one button shows it whole", async ({ page }) => {
  await open(page);
  const first = await shown(page), at = await spot(page, 0.5, 0.5);
  await wheel(page, at, null, 60);
  expect(await shown(page)).toEqual(first);
  await expect(whole(page)).toBeDisabled();
  await wheel(page, at, "ctrlKey", -10, 10);
  await page.waitForTimeout(190);
  const near = await shown(page);
  await wheel(page, at, null, 60, 1, 20);
  expect((await shown(page)).y).toBeCloseTo(near.y - 60, 0);
  expect((await shown(page)).x).toBeCloseTo(near.x - 20, 0);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 60, { steps: 4 });
  await page.mouse.up();
  await painted(page);
  expect((await shown(page)).y).toBeCloseTo(near.y, 0);
  expect((await shown(page)).x).toBeCloseTo(near.x, 0);
  await page.mouse.move(at.x + 90, at.y + 90);
  await wheel(page, at, null, -900, 9, -900);
  const edge = await shown(page);
  expect(edge.x).toBeCloseTo(first.x, 0);
  expect(edge.y).toBeCloseTo(first.y, 0);
  await whole(page).click();
  await expect.poll(async () => (await shown(page)).w).toBeCloseTo(first.w, 0);
});

test("a comment on a close picture is about the part under the pointer and its pin stays there", async ({ page }) => {
  const agent = await open(page);
  await wheel(page, await spot(page, 0.7, 0.6), "ctrlKey", -10, 10);
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const at = await spot(page, 0.68, 0.62), part = await under(page, at);
  await page.mouse.click(at.x, at.y);
  // The mark of an open comment follows the picture too.
  const mark = page.locator(".p-part-box");
  const off = async () => {
    const m = await box(mark), r = await shown(page);
    return [(m.x + m.width / 2 - r.x) / r.w * 100 - part.x, (m.y + m.height / 2 - r.y) / r.h * 100 - part.y].map(Math.abs);
  };
  expect(Math.max(...await off())).toBeLessThan(0.3);
  await wheel(page, at, "ctrlKey", 10, 3);
  await expect.poll(async () => Math.max(...await off())).toBeLessThan(0.5);
  await add(page, "Point", "This text is small");
  await expect.poll(async () => Math.max(...await off())).toBeLessThan(0.5);
  await whole(page).click();
  await expect.poll(async () => Math.max(...await off())).toBeLessThan(1);
  const { comments } = await agent.post<{ comments: { anchor: Point }[] }>("rpc/canvas");
  expect(comments[0]?.anchor.x).toBeCloseTo(part.x, 0);
  expect(comments[0]?.anchor.y).toBeCloseTo(part.y, 0);
  // Moved out of the picture's place, the pin waits in the corner instead of lying over the message.
  await wheel(page, await spot(page, 0.1, 0.05), "ctrlKey", -10, 14);
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /^out of view/);
  await expect(mark).toHaveCount(0);
});

test("the next picture opens whole, arrows and Escape work as before", async ({ page }) => {
  const agent = await open(page, [TALL, { name: "wide.png", w: 900, h: 300 }]);
  const first = await shown(page);
  await wheel(page, await spot(page, 0.5, 0.5), "ctrlKey", -10, 10);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("region", { name: "Full view: wide.png" })).toBeVisible();
  await expect(whole(page)).toBeDisabled();
  const place = await box(page.locator(".p-full-card")), wide = await shown(page);
  expect(wide.w).toBeCloseTo(place.width, 0);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await shown(page)).w).toBeCloseTo(first.w, 0);
  await wheel(page, await spot(page, 0.5, 0.5), "ctrlKey", -10, 10);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
  expect(await cardsOf(agent)).toHaveLength(2);
});

test("2 versions side by side come closer together", async ({ page }) => {
  const agent = await open(page);
  await rewrite(agent, "tall.png", { image: "/tmp/test.png" });
  await agent.idle();
  await page.getByRole("button", { name: /^Versions, now/ }).click();
  await pick(page, 1);
  await pair(page).click();
  const images = page.locator(".p-full-card .p-image");
  await expect(images).toHaveCount(2);
  const widths = () => images.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().width));
  await expect.poll(async () => (await widths()).every((w) => w > 0)).toBe(true);
  const [a = 0, b = 0] = await widths();
  await wheel(page, await spot(page, 0.5, 0.5), "ctrlKey", -10, 5);
  const [nearA = 0, nearB = 0] = await widths();
  expect(nearA / a).toBeCloseTo(2, 1);
  expect(nearB / b).toBeCloseTo(2, 1);
});
