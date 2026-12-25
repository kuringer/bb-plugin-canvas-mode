import { fileURLToPath } from "node:url";
import { expect, type Locator, test } from "@playwright/test";
import { box, card, drag, idOf, settled, start } from "./actions";

const clip = fileURLToPath(new URL("./fixtures/clip.webm", import.meta.url));
const film = (name: string, x: number) => ({ name, video: clip, x, y: 0, w: 480, h: 306 });
const at = (video: Locator) => video.evaluate((v: HTMLVideoElement) => v.currentTime);
const playing = (video: Locator) => video.evaluate((v: HTMLVideoElement) => !v.paused);

test("plays on the card with controls, jumps by range and stops the other video", async ({ page }) => {
  const agent = await start(page, [film("One", 0), film("Two", 560)]);
  const one = card(page, "One"), two = card(page, "Two");
  const first = one.locator("video"), second = two.locator("video");
  // The first frame is there before anybody plays.
  await expect.poll(() => first.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth)).toBe(320);
  await expect(first).not.toHaveAttribute("controls");
  await one.getByRole("button", { name: "Play One" }).click();
  await expect.poll(() => at(first)).toBeGreaterThan(0.2);
  await expect(first).toHaveAttribute("controls");
  await expect(first).toBeFocused();
  expect(await first.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  await first.evaluate((v: HTMLVideoElement) => { v.currentTime = 6; });
  await expect.poll(() => first.evaluate((v: HTMLVideoElement) => !v.seeking && v.currentTime >= 6)).toBe(true);
  // Another change of the canvas must not start the video over.
  await agent.tool("canvas_mode_create", { name: "Later", note: "x", x: 0, y: 500 });
  await expect(page.locator("article")).toHaveCount(3);
  expect(await at(first)).toBeGreaterThanOrEqual(6);
  await two.getByRole("button", { name: "Play Two" }).click();
  await expect.poll(() => playing(second)).toBe(true);
  // The browser reports the start of the second one a moment later.
  await expect.poll(() => playing(first)).toBe(false);
  // At the end the Play button is back.
  await second.evaluate((v: HTMLVideoElement) => { v.currentTime = 7.9; });
  await expect(two.getByRole("button", { name: "Play Two" })).toBeVisible();
});

test("keys of a playing video are its own, a drag over it does not move the card", async ({ page }) => {
  await start(page, [film("One", 0)]);
  const one = card(page, "One");
  const video = one.locator("video");
  await one.getByRole("button", { name: "Play One" }).click();
  await expect.poll(() => playing(video)).toBe(true);
  const before = await box(one);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(() => playing(video)).toBe(false);
  const x = before.x + before.width / 2, y = before.y + before.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 60, { steps: 4 });
  await page.mouse.up();
  expect(await one.boundingBox()).toEqual(before);
  // The head still moves it.
  await drag(page, "One", 80, 52);
  await expect.poll(async () => (await one.boundingBox())?.x).not.toBe(before.x);
});

test("the full view goes on from the same moment and gives it back", async ({ page }) => {
  await start(page, [film("One", 0), film("Two", 560)]);
  const id = await idOf(page, "One"), one = card(page, "One");
  const small = one.locator("video");
  await one.getByRole("button", { name: "Play One" }).click();
  await small.evaluate((v: HTMLVideoElement) => { v.currentTime = 3; });
  await one.locator(".p-head").dblclick();
  const big = page.getByTestId(`full-${id}`).locator("video");
  await expect.poll(() => playing(big)).toBe(true);
  expect(await at(big)).toBeGreaterThanOrEqual(3);
  expect(await playing(small)).toBe(false);
  await big.evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 5; });
  await expect.poll(() => at(big)).toBe(5);
  // The arrows jump in the video that has the keyboard, they do not go to the next card.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId(`full-${id}`)).toBeVisible();
  const left = await at(big);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
  expect(await at(small)).toBeCloseTo(left, 1);
  expect(await playing(small)).toBe(false);
});

test("a comment holds the place and the moment", async ({ page }) => {
  const agent = await start(page, [film("One", 0)]);
  const one = card(page, "One");
  const video = one.locator("video");
  await one.getByRole("button", { name: "Play One" }).click();
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 4; });
  await page.locator(".p-comment-mode").click();
  await expect.poll(() => playing(video)).toBe(false);
  await settled(page);
  await one.locator(".p-shield").click({ position: { x: 200, y: 100 } });
  await page.locator(".p-comment-pop textarea").fill("Brighter here");
  await page.keyboard.press("Enter");
  await expect(page.locator(".p-pin")).toHaveCount(1);
  expect((await agent.say("Change it")).context).toMatch(/Point [\d.]+%, [\d.]+% at 0:04/);
});

test("the chat and the trash show a still picture", async ({ page }) => {
  const agent = await start(page, [film("One", 0)]);
  await page.goto(`${page.url()}&chat`);
  const preview = page.locator(".p-chat .p-thumb video");
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && { paused: v.paused, controls: v.controls }))
    .toEqual({ paused: true, controls: false });
  await page.goBack();
  await agent.tool("canvas_mode_delete", { ids: [await idOf(page, "One")] });
  await page.getByRole("button", { name: /^Trash/ }).click();
  await expect(page.locator(".p-trash .p-thumb video")).toHaveCount(1);
  await expect(page.locator(".p-trash .p-thumb button")).toHaveCount(0);
});

test("a video that another full view stopped does not start by itself later", async ({ page }) => {
  await start(page, [film("One", 0), { name: "Text", text: "x", x: 560, y: 0, w: 300, h: 200 }]);
  const one = card(page, "One");
  await one.getByRole("button", { name: "Play One" }).click();
  await expect.poll(() => at(one.locator("video"))).toBeGreaterThan(0.2);
  await card(page, "Text").locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  expect(await playing(one.locator("video"))).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
  await one.locator(".p-head").dblclick();
  const big = page.locator(".p-full video");
  // It stands on the same moment, so the check does not come too early.
  await expect.poll(() => at(big)).toBeGreaterThan(0.2);
  expect(await playing(big)).toBe(false);
});
