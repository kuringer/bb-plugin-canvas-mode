import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { add, box, card, field, saved, settled, start, text } from "./actions";

// The harness Markdown renderer omits tables. Supply the host's native markup at that boundary.
async function tables(page: Page) {
  await page.locator(".p-text").evaluate((root) => {
    root.replaceChildren();
    for (const name of ["Origin", "City"]) {
      const table = document.createElement("table");
      const th = document.createElement("th");
      th.textContent = name;
      table.createTHead().insertRow().append(th);
      table.createTBody().insertRow().insertCell().textContent = "York";
      root.append(table);
    }
  });
}

test("a Markdown cell keeps its own table's heading and position even with duplicate values", async ({ page }) => {
  await start(page, [{ ...text("Cities", 0), h: 300 }]);
  await tables(page);
  await page.locator(".p-comment-mode").click();
  const city = page.getByRole("cell").last();
  await city.click();
  await add(page, "Column City", "Check destination");
  await expect(page.locator(".p-pin")).toHaveAttribute("title", "Check destination");
  expect((await box(page.locator("[data-mark]"))).y).toBeCloseTo((await box(city)).y - 4, 0);
  await page.getByRole("cell").first().click();
  await expect(field(page)).toHaveValue("");
});

test("old Markdown cell addresses require an unambiguous quote", async ({ page }) => {
  const a = await start(page, [{ ...text("Cities", 0), h: 300 }]);
  await tables(page);
  const { artifacts } = await a.post<Snapshot>("rpc/canvas");
  for (const [key, quote] of [["0:0", "City"], ["1:0", "York"]]) {
    const anchor = { kind: "cell", key, quote, rev: 1, x: 0, y: 0, label: "Column 1" };
    await a.post("rpc/putComment", { draft: { artifactId: artifacts[0]?.id, text: quote, anchor } });
  }
  await expect(page.locator(".p-pin[title='City']")).toBeVisible();
  await expect(page.locator(".p-pin[title='the part changed: York']")).toBeVisible();
});

test("a saved pin moves to the letterboxed picture when the video's metadata arrives", async ({ page }) => {
  const clip = fileURLToPath(new URL("./fixtures/clip.webm", import.meta.url));
  await start(page, [{ name: "Clip", video: clip, w: 400, h: 437 }]);
  const width = () => page.locator(".p-body video").evaluate((v: HTMLVideoElement) => v.videoWidth);
  await expect.poll(width).toBe(320);
  await page.locator(".p-comment-mode").click();
  await page.locator(".p-shield").click({ position: { x: 200, y: 50 } });
  await add(page, "Point", "Change the top");
  const pin = page.locator(".p-pin");
  const top = () => pin.evaluate((p: HTMLElement) => parseFloat(p.style.top));
  await expect(pin).toHaveAttribute("title", "Change the top");
  const reference = await top();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/media/**", async (r) => { await held; await r.continue(); });
  try {
    await page.reload();
    await settled(page);
    await expect(pin).toBeVisible();
    expect(await width()).toBe(0);
  } finally { release(); }
  await expect.poll(width).toBe(320);
  await expect.poll(top).toBeCloseTo(reference, 0);
});

async function editing(page: Page) {
  const a = await start(page, [{ name: "Drafts", text: "First\n\nSecond" }]);
  await page.locator(".p-comment-mode").click();
  for (const [i, word] of ["Keep me", "Remove me"].entries()) {
    await page.locator(".p-text p").nth(i).click();
    await add(page, "Paragraph", word);
  }
  await page.locator(".p-chip-go").first().click();
  await field(page).fill("Keep the edit");
  return { a, remove: page.getByRole("button", { name: /^Remove:.*Remove me$/ }) };
}

test("Remove waits for a slow edit on another draft and then drops the chosen draft", async ({ page }) => {
  const { a, remove } = await editing(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/rpc/putComment", async (r) => { await held; await r.continue(); });
  const saving = page.waitForRequest("**/api/rpc/putComment");
  try {
    await remove.click({ delay: 100 });
    await saving;
  } finally { release(); }
  await expect(page.locator(".p-chip")).toHaveCount(1);
  expect((await a.post<Snapshot>("rpc/canvas")).comments.map((c) => c.text)).toEqual(["Keep the edit"]);
});

test("a failed edit prevents removal of another draft but not deletion of the open draft", async ({ page }) => {
  const { remove } = await editing(page);
  await page.route("**/api/rpc/putComment", (r) => r.abort());
  await remove.click();
  await expect(page.getByRole("alert")).toContainText("The comment was not saved");
  await expect(field(page)).toHaveValue("Keep the edit");
  await expect(page.locator(".p-chip")).toHaveCount(2);
  await page.getByRole("button", { name: /^Remove:.*Keep me$/ }).click();
  await expect(page.locator(".p-chip")).toHaveText([/Remove me/]);
});

test("another draft can go while the open one is on a deleted card", async ({ page }) => {
  const a = await start(page, [{ ...text("Keep", 0), text: "First" }, { ...text("Other", 350), text: "Second" }]);
  await page.locator(".p-comment-mode").click();
  for (const name of ["Keep", "Other"]) {
    await card(page, name).locator(".p-text p").click();
    await add(page, "Paragraph", `About ${name}`);
  }
  await page.locator(".p-chip-go").first().click();
  await field(page).fill("Not saved yet");
  await a.tool("canvas_mode_delete", { ids: [(await saved(a, "Keep")).id] });
  await expect(page.getByRole("status").filter({ hasText: "The card was deleted" })).toBeVisible();
  await page.getByRole("button", { name: /^Remove:.*About Other$/ }).click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  await expect(field(page)).toHaveValue("Not saved yet");
});
