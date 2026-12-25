import { Readable } from "node:stream";
import { expect, test } from "@playwright/test";
import { readBody } from "./vite.config";

test("the harness preserves a character split across request chunks", async () => {
  const call = { threadId: "thr_test", request: { text: "č" } };
  const bytes = Buffer.from(JSON.stringify(call));
  const split = bytes.indexOf("č") + 1;
  expect(await readBody(Readable.from([bytes.subarray(0, split), bytes.subarray(split)]))).toEqual(call);
  expect(await readBody(Readable.from([]))).toEqual({});
});
