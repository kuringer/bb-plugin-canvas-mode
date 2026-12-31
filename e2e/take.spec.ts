// Copy and Download of a card.
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { card, start } from "./actions";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const TABLE = { columns: ["Name", "Price"], rows: [["Káva", 3], ["Čaj, zelený", 2]] };
const CHART = { type: "bar", labels: ["A", "B"], series: [{ name: "x", values: [1, 2] }] };
const menu = async (page: Page, name: string, item: string | RegExp) => {
  await card(page, name).locator(".p-head").click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
};
const saved = async (page: Page, act: () => Promise<void>) => {
  const [file] = await Promise.all([page.waitForEvent("download"), act()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
};
/** Text of each type, for a picture its size in pixels. */
const clipboard = (page: Page) => page.evaluate(async () => {
  const [item] = await navigator.clipboard.read();
  const out: Record<string, string> = {};
  for (const type of item?.types ?? []) {
    const blob = await (item as ClipboardItem).getType(type);
    if (type === "image/png") {
      const { width, height } = await createImageBitmap(blob);
      out[type] = `${width}x${height}`;
    } else out[type] = await blob.text();
  }
  return out;
});
const said = (page: Page, text: string) => expect(page.getByText(text)).toBeVisible();

test("a table: into a sheet, a document and a file", async ({ page }) => {
  await start(page, [{ name: "Prices", table: TABLE }]);
  await menu(page, "Prices", "Copy table");
  await said(page, "Copied: Prices");
  const got = await clipboard(page);
  expect(got["text/plain"]).toBe("Name\tPrice\nKáva\t3\nČaj, zelený\t2");
  expect(got["text/html"]).toContain("<td>Káva</td>");
  const file = await saved(page, () => menu(page, "Prices", "Download .csv"));
  expect(file.name).toBe("Prices.csv");
  expect(file.bytes.toString()).toBe('\uFEFFName,Price\r\nKáva,3\r\n"Čaj, zelený",2');
});

test("a chart and a picture are copied as a picture", async ({ page }) => {
  await start(page, [{ name: "Sales", chart: CHART, w: 480, h: 340 }, { name: "Dot", image: "/tmp/test.png" }]);
  await menu(page, "Sales", "Copy picture");
  await said(page, "Copied: Sales");
  const [w, h] = (await clipboard(page))["image/png"]?.split("x").map(Number) ?? [];
  expect(w).toBeGreaterThan(900);
  expect(h).toBeGreaterThan(550);
  const chart = await saved(page, () => menu(page, "Sales", "Download .png"));
  expect(chart.name).toBe("Sales.png");
  // The bars have the color they have on the screen, not the black of a drawing without its styles.
  const colors = await page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const on = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d") as CanvasRenderingContext2D;
    on.drawImage(img, 0, 0);
    const all = on.getImageData(0, 0, img.width, img.height).data, count: Record<string, number> = {};
    for (let i = 0; i < all.length; i += 4) { const c = `${all[i]},${all[i + 1]},${all[i + 2]}`; count[c] = (count[c] ?? 0) + 1; }
    return count;
  }, chart.bytes.toString("base64"));
  expect(colors["47,95,179"]).toBeGreaterThan(5000);
  expect(colors["0,0,0"] ?? 0).toBeLessThan(100);
  await menu(page, "Dot", "Copy picture");
  await said(page, "Copied: Dot");
  expect((await clipboard(page))["image/png"]).toBe("1x1");
  expect((await saved(page, () => menu(page, "Dot", "Download .png"))).bytes.subarray(1, 4).toString()).toBe("PNG");
});

test("Cmd+C copies the marked card, words marked in the message stay the browser's", async ({ page }) => {
  await start(page, [{ name: "Plan", text: "# Plan\n\nFirst **step**" }, { name: "Page", html: "<h1>Žltý</h1>" }]);
  await card(page, "Plan").locator(".p-head").click();
  await page.keyboard.press(`${MOD}+c`);
  await said(page, "Copied: Plan");
  expect(await clipboard(page)).toEqual({ "text/plain": "# Plan\n\nFirst **step**" });
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("my own words");
  await message.selectText();
  await page.keyboard.press(`${MOD}+c`);
  await expect.poll(() => clipboard(page)).toMatchObject({ "text/plain": "my own words" });
  // The letter alone is still the comment mode, and Cmd+C is not.
  await card(page, "Page").locator(".p-head").click();
  await page.keyboard.press(`${MOD}+c`);
  await said(page, "Copied: Page");
  expect(await clipboard(page)).toEqual({ "text/plain": "<h1>Žltý</h1>" });
  await expect(page.locator("[data-commenting]")).toHaveCount(0);
});

test("the full view gives the version the user looks at", async ({ page }) => {
  const agent = await start(page, [{ name: "Plan", text: "old words" }]);
  await agent.update(0, { text: "new words" });
  await card(page, "Plan").locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toContainText("new words");
  await page.getByRole("button", { name: "Copy text" }).click();
  await said(page, "Copied: Plan");
  expect(await clipboard(page)).toEqual({ "text/plain": "new words" });
  await page.getByRole("button", { name: /^Versions/ }).click();
  await expect(page.getByRole("listbox", { name: "Versions" }).getByRole("option")).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".p-full")).toContainText("old words");
  const file = await saved(page, () => page.getByRole("button", { name: "Download .md" }).click());
  expect(file).toEqual({ name: "Plan.md", bytes: Buffer.from("old words") });
  await page.keyboard.press(`${MOD}+c`);
  // A read in the middle of the copying throws.
  await expect(async () => expect(await clipboard(page)).toEqual({ "text/plain": "old words" })).toPass({ timeout: 5000 });
});

test("a note is copied with the words still being written", async ({ page }) => {
  await start(page, [{ name: "n", note: "milk" }]);
  await page.locator(".react-flow__node").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Full view" }).click();
  await page.locator(".p-full .p-note").dblclick();
  await page.locator(".p-full textarea").fill("milk and bread");
  await page.getByRole("button", { name: "Copy text" }).click();
  await said(page, "Copied: the note");
  expect(await clipboard(page)).toEqual({ "text/plain": "milk and bread" });
});

test("more cards at once: a file for each, nothing for a folder", async ({ page }) => {
  await start(page, [{ name: "One", text: "1" }, { name: "Two", table: TABLE }, { name: "Three", html: "<p>3</p>" }, { name: "Box", folder: true }]);
  await page.locator(".p-canvas").focus();
  await page.keyboard.press(`${MOD}+a`);
  const names: string[] = [];
  page.on("download", (d) => names.push(d.suggestedFilename()));
  await card(page, "One").locator(".p-head").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /^Copy/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Download (3)" }).click();
  await expect.poll(() => names.sort()).toEqual(["One.md", "Three.html", "Two.csv"]);
});

test("a chart keeps its picture when the user opens another chart before it is saved", async ({ page }) => {
  await start(page, [...["1", "2", "3", "4"].map((name) => ({ name, text: name })), { name: "Small", chart: CHART, w: 300, h: 240 }, { name: "Other", chart: CHART, w: 480, h: 340 }]);
  const width = await card(page, "Small").locator(".p-chart").getAttribute("width");
  await page.locator(".p-canvas").focus();
  await page.keyboard.press(`${MOD}+a`);
  await card(page, "Other").locator(".p-head").click({ button: "right" });
  const small = page.waitForEvent("download", (d) => d.suggestedFilename() === "Small.png");
  await page.getByRole("menuitem", { name: "Download (6)" }).click();
  await card(page, "Other").locator(".p-head").dispatchEvent("dblclick");
  await expect(page.locator(".p-full .p-chart")).toBeVisible();
  const png = await readFile(await (await small).path());
  expect(png.readUInt32BE(16)).toBe(Number(width) * 2);
});

test("a browser without the clipboard says so", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await start(page, [{ name: "Plan", text: "words" }]);
  await menu(page, "Plan", "Copy text");
  await said(page, "Not copied: the browser allows it only over https. Download works.");
});
