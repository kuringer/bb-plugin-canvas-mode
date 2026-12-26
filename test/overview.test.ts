import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The marketplace drops a longer overview from the listing, without an error.
it("keeps the overview within the marketplace limit", () => {
  expect(readFileSync("PLUGIN_OVERVIEW.md", "utf8").length).toBeLessThanOrEqual(4000);
});
