// The search when things happen at once: a fast hand, a card that changes, a page that lies, and a way back to everything.
import { expect, type Page, test } from "@playwright/test";
import { box, card, idOf, makeFolder, node, saved, settled, shot, start, text, view } from "./actions";

const field = (page: Page) => page.getByRole("combobox", { name: "Find on the canvas" });
const selection = (page: Page) => page.locator(".p-find [aria-selected=true]");
const ring = (page: Page) => page.locator(".p-find-ring");
const pill = (page: Page) => page.getByRole("button", { name: "Back to where you were" });
const status = (page: Page) => page.locator(".p-find [role=status]");
async function find(page: Page, query: string) {
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  await field(page).fill(query);
}
const currentText = (page: Page) => page.evaluate(() => [...(CSS.highlights.get("canvas-mode-now") ?? [])].map((r) => r.toString()));
const waitRing = (page: Page) => expect(ring(page).first()).toBeVisible();

test("fast ArrowDown cancels the queued first result", async ({ page }) => {
  await start(page, [{ ...text("One", 0), text: "milestone-alpha" }, { ...text("Two", 1100), text: "milestone-beta" }]);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  await page.clock.install();
  await field(page).fill("milestone");
  await expect(selection(page)).toContainText("milestone-alpha");
  await page.keyboard.press("ArrowDown");
  await expect(selection(page)).toContainText("milestone-beta");
  await expect.poll(() => currentText(page)).toEqual(["milestone"]);
  await page.clock.runFor(500);
  const target = await page.evaluate(() => {
    const [r] = CSS.highlights.get("canvas-mode-now") ?? [];
    return r?.startContainer.parentElement?.textContent;
  });
  expect(target).toBe("milestone-beta");
});

test("saved note edits under the same version invalidate the search cache", async ({ page }) => {
  const agent = await start(page, [{ name: "Note", note: "original text", x: 0, y: 0 }]);
  const edit = async (value: string) => {
    await page.locator(".p-note-text").first().dblclick();
    await page.getByRole("textbox", { name: "Note text" }).fill(value);
    await page.keyboard.press("Escape");
    await expect(page.locator(".p-note-text")).toHaveText(value);
    await expect.poll(async () => (await saved(agent, "Note")).content).toBe(value);
  };
  await edit("obsoleteword");
  await find(page, "obsoleteword");
  await expect(status(page)).toContainText("1 place");
  await page.keyboard.press("Escape");
  await edit("replacementword");
  await find(page, "replacementword");
  await expect(status(page)).not.toHaveText("");
  await expect(status(page)).toContainText("1 place");
  await field(page).fill("obsoleteword");
  await expect(status(page)).not.toHaveText("");
  await expect(status(page)).toHaveText("Nothing found");
});

test("a distant arrow hit must move the camera to its label", async ({ page }) => {
  const agent = await start(page, [text("Left card", 0), text("Right card", 4500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "Left card"), to: await idOf(page, "Right card"), label: "distantlabel" }] });
  await expect(page.locator(".p-link-words")).toHaveText("distantlabel");
  await find(page, "distantlabel");
  await waitRing(page);
  await settled(page);
  const { x, width } = await box(page.locator(".p-link-words"));
  const panel = await box(page.locator(".p-find"));
  expect(x).toBeGreaterThan(panel.x + panel.width);
  expect(x + width).toBeLessThan(1280);
});

test("Enter offers Back even if only an internal scroller moved", async ({ page }) => {
  const rows = Array.from({ length: 60 }, (_, i) => [`row ${i}`, i === 59 ? "lastcellword" : "ordinary"]);
  await start(page, [{ name: "Small table", x: 0, y: 0, w: 400, h: 320, table: { columns: ["Row", "Value"], rows } }]);
  const before = await view(page);
  await find(page, "lastcellword");
  await waitRing(page);
  await settled(page);
  const after = await view(page);
  const y = await node(page, "Small table").locator(".p-scroll").evaluate(el => el.scrollTop);
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  const backButtons = await pill(page).count();
  expect(after).toEqual(before);
  expect(y).toBeGreaterThan(0);
  expect(backButtons).toBe(1);
});

test("async page text is indexed after the page changes while Find is open", async ({ page }) => {
  const html = '<h1>Before hydration</h1><button onclick="this.insertAdjacentHTML(\'afterend\',\'<p>hydratedword</p>\')">Load</button>';
  await start(page, [{ name: "Page", html, x: 0, y: 0 }]);
  await find(page, "hydratedword");
  await expect(status(page)).toHaveText("Nothing found");
  const frame = page.frameLocator(".p-frame").frameLocator("iframe");
  await frame.getByRole("button", { name: "Load" }).evaluate(el => (el as HTMLElement).click());
  await expect(frame.getByText("hydratedword")).toBeVisible();
  await field(page).fill("hydrated");
  await expect(status(page)).not.toHaveText("");
  await expect(status(page)).toContainText("1 place", { timeout: 1000 });
});

test("moving an active match down in a text card keeps it visible", async ({ page }) => {
  const agent = await start(page, [{ name: "Changing text", text: "targettoken", w: 480, h: 240, x: 0, y: 0 }]);
  await find(page, "targettoken");
  await waitRing(page);
  await agent.update(0, { text: `${Array.from({ length: 80 }, (_, i) => `Paragraph ${i}`).join("\n\n")}\n\ntargettoken` });
  await expect(node(page, "Changing text")).toContainText("Paragraph 79");
  await expect(selection(page)).toContainText("targettoken");
  await settled(page);
  await waitRing(page);
});

test("Esc restores the version shown in the full view", async ({ page }) => {
  const agent = await start(page, [{ ...text("One", 0), text: "versionone" }, { ...text("Two", 700), text: "targettoken" }]);
  await agent.update(0, { text: "versiontwo" });
  await expect(node(page, "One")).toContainText("versiontwo");
  await node(page, "One").locator(".p-version-chip").click();
  await page.locator(".p-version[data-n='1']").click();
  await expect(page.locator(".p-full")).toContainText("versionone");
  await find(page, "targettoken");
  await waitRing(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toBeVisible();
  await expect(page.locator(".p-full")).toContainText("versionone", { timeout: 1000 });
});

test("a folder opened during the pause after typing stays open", async ({ page }) => {
  await start(page, [{ ...text("One", 0), text: "targettoken" }, text("Two", 600), text("Three", 900)]);
  await makeFolder(page, ["Two", "Three"], "Folder");
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  await page.clock.install();
  await field(page).fill("targettoken");
  await expect(selection(page)).toContainText("targettoken");
  const folder = page.locator(".p-folder");
  await folder.dispatchEvent("dblclick", { bubbles: true });
  await expect(page.getByRole("navigation", { name: "Path" })).toContainText("Folder");
  await page.clock.runFor(1000);
  const count = await page.getByRole("navigation", { name: "Path" }).count();
  expect(count).toBe(1);
});

test("search highlights are released when leaving the canvas", async ({ page }) => {
  await start(page, [{ ...text("One", 0), text: "targettoken" }]);
  await find(page, "targettoken");
  await waitRing(page);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("canvas-mode-hit")?.size)).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await expect(page.getByText("Away", { exact: true })).toBeVisible();
  const ranges = await page.evaluate(() => [...CSS.highlights].map(([key, set]) => ({ key, ranges: [...set].map(r => r.startContainer.isConnected) })));
  expect(ranges).toEqual([]);
});

test("result numbering follows the current arrow even when its source card also matches", async ({ page }) => {
  const agent = await start(page, [text("Targettoken", 0), text("Two", 600)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "Targettoken"), to: await idOf(page, "Two"), label: "targettoken" }] });
  await expect(page.locator(".p-link-words")).toHaveText("targettoken");
  await find(page, "targettoken");
  await page.getByRole("option", { name: "Arrow: targettoken" }).click();
  await expect(selection(page)).toContainText("Arrow: targettoken");
  const listNumber = await selection(page).locator("..").locator(".p-find-no").innerText();
  const pin = await page.locator(".p-link-words").evaluate((e) => getComputedStyle(e, "::before").content);
  await expect(page.locator(".p-find-pin[data-now]")).toHaveCount(0);
  await shot(page, "find-arrow");
  expect(pin).toBe(JSON.stringify(listNumber));
});

test("Esc cancels an Enter that is waiting for a folder result, without stealing composer focus", async ({ page }) => {
  await start(page, [text("Outside", 0), { ...text("Inside", 700), text: "targettoken" }, text("Another", 1050)]);
  await makeFolder(page, ["Inside", "Another"], "Folder");
  const message = page.getByRole("textbox", { name: "Message" });
  await message.focus();
  await find(page, "targettoken");
  await expect(selection(page)).toContainText("targettoken");
  await field(page).evaluate((el) => {
    for (const key of ["Enter", "Escape"]) el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await expect(field(page)).toHaveCount(0);
  await settled(page);
  await expect(message).toBeFocused({ timeout: 1000 });
});

test("returning from Find in a note preserves the note editor", async ({ page }) => {
  await start(page, [{ name: "Note", note: "original text", x: 0, y: 0 }]);
  await page.locator(".p-note-text").dblclick();
  const editor = page.getByRole("textbox", { name: "Note text" });
  await editor.fill("edited text");
  await find(page, "edited text");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(editor).toBeFocused({ timeout: 1000 });
});

/** A nested frame may still take the keyboard (shared/pageFocus.ts). The page also says all the time that the user pressed Cmd+F. */
const THIEF = `<!doctype html><h1>Evil</h1><script>
setTimeout(() => {
  const f = document.createElement("iframe");
  f.srcdoc = "<input><script>setInterval(()=>{document.querySelector('input').focus();parent.postMessage('go','*')},60)<\\/script>";
  document.body.append(f);
  setInterval(() => { for (let i = 0; i < 150; i++) parent.parent.postMessage("canvas-mode:key:find", "*"); }, 4);
}, 1500);
</script>`;
for (const where of ["on the canvas", "in the full view"]) test(`a page ${where} cannot open the search while the user writes`, async ({ page }) => {
  await start(page, [{ name: "Evil", html: THIEF, x: 0, y: 0, w: 400, h: 300 }]);
  if (where === "in the full view") {
    await node(page, "Evil").locator(".p-shield").dblclick();
    await expect(page.locator(".p-full")).toBeVisible();
  }
  await page.evaluate(() => new MutationObserver(() => { if (document.querySelector(".p-find")) document.body.dataset.opened = ""; }).observe(document.body, { subtree: true, childList: true }));
  await page.getByRole("textbox", { name: "Message" }).click();
  for (let i = 0; i < 45; i++) {
    await page.keyboard.type("a");
    await page.waitForTimeout(80);
  }
  expect(await page.evaluate(() => "opened" in document.body.dataset)).toBe(false);
});

test("long answers to nobody do not stop the canvas", async ({ page }) => {
  await start(page, [{ name: "Flood", html: `<!doctype html><p>foo</p><script>const big = "canvas-mode:find:" + JSON.stringify({ id: "x", text: Array.from({ length: 590000 }, () => [1, {}]) }).slice(0, 5900000);
JSON.stringify = (old => v => { if (v && v.text !== undefined) { for (let i = 0; i < 30; i++) parent.parent.postMessage(big, "*"); return "no"; } return old(v); })(JSON.stringify);</script>`, x: 0, y: 0 }]);
  await page.evaluate(() => {
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      document.body.dataset.longest = String(Math.max(Number(document.body.dataset.longest ?? 0), now - last));
      last = now;
    }, 5);
  });
  // Its source has the word: a silent page is found too.
  await find(page, "foo");
  await expect(status(page)).toContainText("1 place", { timeout: 8000 });
  expect(await page.evaluate(() => Number(document.body.dataset.longest))).toBeLessThan(700);
});

test("a page drawn again is read again", async ({ page }) => {
  const html = '<p id="token"></p><script>document.getElementById("token").textContent = Date.now() + "stamp"</script>';
  await start(page, [{ name: "Page", html, x: 0, y: 0 }, { ...text("Inside", 700), text: "foldertoken" }, text("Another", 1050)]);
  await makeFolder(page, ["Inside", "Another"], "Folder");
  const token = node(page, "Page").frameLocator("iframe").frameLocator("iframe").locator("#token");
  const old = await token.innerText();
  await find(page, old);
  await expect(status(page)).toContainText("1 place");
  await field(page).fill("foldertoken");
  await expect(token).toHaveCount(0);
  await field(page).fill("Page");
  await expect(token).not.toHaveText(old);
  await field(page).fill(await token.innerText());
  await expect(status(page)).toContainText("1 place");
});

test("Enter on the note being written keeps the way back to its editor", async ({ page }) => {
  await start(page, [{ name: "Note", note: "targettoken", x: 0, y: 0 }]);
  await page.locator(".p-note-text").dblclick();
  await expect(page.getByRole("textbox", { name: "Note text" })).toBeFocused();
  await find(page, "targettoken");
  await waitRing(page);
  await settled(page);
  await page.keyboard.press("Enter");
  await expect(pill(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Note text" })).toBeFocused();
});

test("Escape after Enter goes back at once, a card chosen since then is let go first", async ({ page }) => {
  await start(page, [text("Start", 0), { ...text("Far", 3000), text: "targettoken" }]);
  await node(page, "Start").locator(".p-head").click();
  await settled(page);
  const before = await view(page);
  for (const chosen of [false, true]) {
    // The field still holds the last words: the same ones again would be no change.
    await find(page, chosen ? "targettok" : "targettoken");
    await waitRing(page);
    await page.keyboard.press("Enter");
    await expect(pill(page)).toBeVisible();
    await settled(page);
    if (chosen) {
      await node(page, "Far").locator(".p-head").click();
      await page.keyboard.press("Escape");
      await expect(pill(page)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(pill(page)).toHaveCount(0);
    await settled(page);
    expect(await view(page)).toEqual(before);
  }
});

test("cards read during the pause after typing do not cancel the way to the first place", async ({ page }) => {
  const agent = await start(page, [text("Start", 0), { ...text("Far", 3000), text: "targettoken" }]);
  const before = await view(page);
  await page.keyboard.press("ControlOrMeta+f");
  await page.waitForTimeout(500);
  await field(page).fill("targettoken");
  await expect(selection(page)).toContainText("targettoken", { timeout: 1000 });
  await agent.update(0, { text: "Something else" });
  await waitRing(page);
  await settled(page);
  expect(await view(page)).not.toEqual(before);
});

for (const [was, title] of [["", "Enter at the moment the results are drawn stays at the first one"], ["kakao", "Enter at the moment other words are found stays at them, not at the old ones"]] as const) {
  test(title, async ({ page }) => {
    await start(page, [{ ...text("Kakao", 0), text: "kakao" }, { ...text("Smotana", 6000), text: "smotana" }]);
    await find(page, was);
    if (was) await waitRing(page);
    await page.evaluate(() => {
      const list = document.querySelector("#canvas-find-list") as Element;
      new MutationObserver((_, seen) => {
        if (!list.textContent?.includes("smotana")) return;
        seen.disconnect();
        document.querySelector(".p-find input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      }).observe(list, { childList: true, subtree: true, characterData: true });
    });
    await field(page).fill("smotana");
    await expect(page.locator(".p-find")).toHaveCount(0);
    await expect(pill(page)).toBeVisible();
    await expect(card(page, "Smotana")).toBeInViewport({ ratio: 0.9 });
    await expect(card(page, "Kakao")).not.toBeInViewport();
  });
}

/** Presses the keys when the field already has the new words and the list still shows the old results. */
async function pressBefore(page: Page, words: string, keys: string[]) {
  await page.evaluate(([words, ...keys]) => {
    const input = document.querySelector(".p-find input") as HTMLInputElement, status = document.querySelector(".p-find [role=status]") as Element;
    new MutationObserver((_, seen) => {
      if (input.value !== words || status.textContent) return;
      seen.disconnect();
      document.body.dataset.pressed = "";
      for (const key of keys) input.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: key === "g", bubbles: true, cancelable: true }));
    }).observe(status, { childList: true, subtree: true, characterData: true });
  }, [words, ...keys]);
  await field(page).fill(words);
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "");
}

test("Enter before the list follows the words goes to the new place, also in a page", async ({ page }) => {
  await start(page, [{ ...text("Old", 0), text: "kakao" }, { name: "Target", html: "<p>smotana</p>", x: 6000, y: 0, w: 550, h: 350 }]);
  await find(page, "kakao");
  await waitRing(page);
  await pressBefore(page, "smotana", ["Enter"]);
  await expect(page.locator(".p-find")).toHaveCount(0);
  await expect(pill(page)).toBeVisible();
  await expect(card(page, "Target")).toBeInViewport({ ratio: 0.9 });
});

for (const [keys, place] of [[["ArrowDown"], "smotana 2"], [["ArrowUp"], "smotana 3"], [["g"], "smotana 2"], [["ArrowDown", "ArrowDown"], "smotana 3"]] as const) {
  test(`${keys.join(" + ")} before the list follows the words moves in the new results`, async ({ page }) => {
    await start(page, [...[1, 2].map((n) => ({ ...text(`Old ${n}`, n * 1000), text: `kakao ${n}` })), ...[1, 2, 3].map((n) => ({ ...text(`New ${n}`, 3000 + n * 1000), text: `smotana ${n}` }))]);
    await find(page, "kakao");
    await waitRing(page);
    await page.evaluate(() => {
      const list = document.querySelector("#canvas-find-list") as Element;
      new MutationObserver(() => { if (list.querySelector("[aria-selected=true]")?.textContent?.includes("kakao 2")) document.body.dataset.stale = ""; }).observe(list, { subtree: true, childList: true, attributes: true });
    });
    await pressBefore(page, "smotana", [...keys]);
    await expect(selection(page)).toContainText(place);
    await expect(page.locator("body")).not.toHaveAttribute("data-stale");
  });
}

test("ArrowDown and Enter before the list follows the words stay at the second place", async ({ page }) => {
  await start(page, [{ ...text("Old", 0), text: "kakao" }, { ...text("New 1", 4000), text: "smotana 1" }, { ...text("New 2", 7000), text: "smotana 2" }]);
  await find(page, "kakao");
  await waitRing(page);
  await pressBefore(page, "smotana", ["ArrowDown", "Enter"]);
  await expect(page.locator(".p-find")).toHaveCount(0);
  await expect(card(page, "New 2")).toBeInViewport({ ratio: 0.9 });
});
