import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Locator, test } from "@playwright/test";
import { add, box, card, drag, idOf, makeFolder, saved, settled, shot, start } from "./actions";

const clip = fileURLToPath(new URL("./fixtures/clip.webm", import.meta.url));

/** Mono PCM, with different envelopes so the quietest clip also has a visible tail. */
async function sound(name: string, seconds = 8, pulses = 1) {
  const rate = 16000, frames = rate * seconds;
  const bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const t = i / rate, phase = i / frames * pulses;
    const gain = pulses === 1 ? 180 : 12000 * (0.65 + 0.3 * Math.cos(phase * 2));
    const envelope = Math.exp(-5 * (phase % 1)) * Math.min(1, (phase % 1) * 40);
    bytes.writeInt16LE(Math.round(gain * envelope * Math.sin(2 * Math.PI * 660 * t)), 44 + 2 * i);
  }
  const audio = test.info().outputPath(`${name}.wav`);
  await writeFile(audio, bytes);
  return { name, audio };
}

const player = (where: Locator) => where.locator("audio,video");
const at = (where: Locator) => player(where).evaluate((v: HTMLMediaElement) => v.currentTime);
const play = (where: Locator) => where.getByRole("button", { name: /^Play / }).click();
const wave = (where: Locator) => where.locator(".p-wave path").first();

test("play, pause, click, drag and keyboard seeking leave a selected card in place", async ({ page }) => {
  const agent = await start(page, [await sound("Bell")]);
  const one = card(page, "Bell");
  await one.locator(".p-head").click();
  await settled(page);
  const before = await saved(agent, "Bell"), rect = await box(one);
  const slider = one.getByRole("slider", { name: "Seek Bell" });
  await expect(wave(one)).toHaveAttribute("d", /v.+v/);
  await play(one);
  await expect.poll(() => at(one)).toBeGreaterThan(0.1);
  await page.keyboard.press("Space");
  await expect(player(one)).toHaveJSProperty("paused", true);
  await page.keyboard.press("Enter");
  await expect(player(one)).toHaveJSProperty("paused", false);
  await one.getByRole("button", { name: "Pause Bell" }).click();
  const b = await box(slider);
  const y = b.y + b.height / 2;
  await page.mouse.click(b.x + b.width / 2, y);
  expect(await at(one)).toBeCloseTo(4, 0);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.75, y, { steps: 6 });
  await page.mouse.up();
  const time = await at(one);
  expect(time).toBeCloseTo(6, 0);
  await slider.press("ArrowRight");
  expect(await at(one)).toBeGreaterThan(time);
  await slider.press("ArrowLeft");
  expect(await at(one)).toBeCloseTo(time, 1);
  await expect(page.locator(".p-full")).toHaveCount(0);
  expect(await box(one)).toEqual(rect);
  expect(await saved(agent, "Bell")).toEqual(before);
  await drag(page, "Bell", 72, 32);
  await expect.poll(async () => (await box(one)).x).not.toBe(rect.x);
});

test("a quiet half-second chime has a waveform and replays on the first click", async ({ page }) => {
  await start(page, [await sound("Chime", 0.5)]);
  const one = card(page, "Chime");
  await expect(wave(one)).toHaveAttribute("d", /v9[0-9]/);
  await expect(one).toContainText("0:00.0 / 0:00.5");
  await play(one);
  await expect(player(one)).toHaveJSProperty("ended", true);
  await play(one);
  await expect(player(one)).toHaveJSProperty("paused", false);
  expect(await at(one)).toBeLessThan(0.5);
});

test("a sound stops the last sound or video, and video stops sound", async ({ page }) => {
  await start(page, [await sound("One"), await sound("Two"), { name: "Film", video: clip, w: 340, h: 220 }]);
  const one = card(page, "One"), two = card(page, "Two"), film = card(page, "Film");
  await play(one);
  await expect.poll(() => at(one)).toBeGreaterThan(0);
  for (const [from, to] of [[one, two], [two, film], [film, one]] as const) {
    await play(to);
    await expect(player(to)).toHaveJSProperty("paused", false);
    await expect(player(from)).toHaveJSProperty("paused", true);
  }
});

test("a comment picks a time in the waveform without seeking, and pauses playback", async ({ page }) => {
  const agent = await start(page, [await sound("Bell")]);
  const one = card(page, "Bell");
  await play(one);
  await expect.poll(() => at(one)).toBeGreaterThan(0);
  await page.keyboard.press("c");
  await expect(player(one)).toHaveJSProperty("paused", true);
  await settled(page);
  const time = await at(one);
  const b = await box(one.locator(".p-wave"));
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await add(page, "Sound at 0:04.0", "Softer here");
  expect(await at(one)).toBe(time);
  expect((await agent.say("Change it")).context).toContain("Sound at 0:04.0");
});

test("full view shares playback position and waveform; arrow keys belong to the slider", async ({ page }) => {
  let fetches = 0;
  page.on("request", (r) => { if (r.url().includes("/api/media/") && r.resourceType() === "fetch") fetches++; });
  await start(page, [await sound("Tone"), { name: "Next", text: "Next" }]);
  const one = card(page, "Tone");
  await expect(wave(one)).toHaveAttribute("d", /v.+v/);
  await play(one);
  await expect.poll(() => at(one)).toBeGreaterThan(0.2);
  await one.locator(".p-head").dblclick();
  const full = page.locator(".p-full");
  await expect(full.getByRole("button", { name: "Pause Tone" })).toBeVisible();
  expect(await at(full)).toBeGreaterThan(0.2);
  await full.getByRole("button", { name: "Pause Tone" }).click();
  await expect(wave(full)).toHaveAttribute("d", /v.+v/);
  const slider = full.getByRole("slider");
  await slider.press("Home");
  await slider.press("ArrowRight");
  const time = await at(full);
  expect(time).toBeGreaterThan(0);
  await slider.press("Escape");
  await expect(full).toHaveCount(0);
  expect(await at(one)).toBeCloseTo(time, 2);
  expect(fetches).toBe(1);
});

test("long sounds stream without a waveform and a broken file explains itself", async ({ page }) => {
  const broken = test.info().outputPath("broken.wav");
  await writeFile(broken, "RIFF....WAVEfmt ");
  const fetched: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/media/") && r.resourceType() === "fetch") fetched.push(r.url()); });
  await start(page, [await sound("Long", 100), { name: "Broken", audio: broken }]);
  await expect(card(page, "Broken").getByRole("alert")).toHaveText("This browser cannot play this sound.");
  const one = card(page, "Long");
  await one.getByRole("slider").click();
  expect(await at(one)).toBeCloseTo(50, 0);
  await expect(wave(one)).toHaveAttribute("d", /H/);
  expect(fetched).toEqual([]);
});

test("chat, trash and folder thumbnails never start a second player", async ({ page }) => {
  const agent = await start(page, [await sound("Bell"), await sound("Ping")]);
  await page.goto(`${page.url()}&chat`);
  await expect(page.locator(".p-chat .p-sound-still")).toHaveCount(2);
  await expect(page.locator("audio")).toHaveCount(0);
  await page.goBack();
  await settled(page);
  await makeFolder(page, ["Bell", "Ping"], "Sounds");
  await expect(page.locator(".p-folder .p-sound-still")).toHaveCount(2);
  await expect(page.locator("audio")).toHaveCount(0);
  await page.locator(".p-folder-flap").dblclick();
  await expect(page.locator("audio")).toHaveCount(2);
  await agent.tool("canvas_mode_delete", { ids: [await idOf(page, "Bell")] });
  await page.getByRole("button", { name: /^Trash/ }).click();
  await expect(page.locator(".p-trash .p-sound-still")).toHaveCount(1);
});

for (const theme of ["light", "dark"]) test(`compares sounds on the canvas and in full view (${theme})`, async ({ page }) => {
  const cards = [await sound("Chime", 0.5), await sound("Alert", 6, 3), await sound("Robot", 4, 11)];
  const agent = await start(page, cards);
  await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
  for (const c of cards) await expect(wave(card(page, c.name))).toHaveAttribute("d", /v.+v/);
  await shot(page, `sounds-${theme}`);
  const two = card(page, "Alert");
  await two.getByRole("slider").click();
  await play(two);
  await expect.poll(() => at(two)).toBeGreaterThan(3);
  await page.mouse.move(10, 10);
  await shot(page, `playing-${theme}`);
  await two.locator(".p-head").dblclick();
  const full = page.locator(".p-full");
  await expect(full.getByRole("button", { name: "Pause Alert" })).toBeVisible();
  await full.evaluate(async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)); });
  await shot(page, `full-${theme}`);
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
  const items = await Promise.all(cards.map(async ({ name }, i) => ({ id: await idOf(page, name), x: 0, y: i * 168, w: i === 2 ? 200 : 320 })));
  await agent.tool("canvas_mode_move", { items });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await box(card(page, "Robot"))).width).toBeLessThan(250);
  await page.getByRole("button", { name: "Show whole canvas" }).click();
  await settled(page);
  await expect(two.getByRole("slider")).toBeInViewport();
  await shot(page, `phone-${theme}`);
});
