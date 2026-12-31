import { afterEach, expect, it, vi } from "vitest";
import { day } from "../app/when";

afterEach(() => vi.useRealTimers());

it("day: the time today, then Yesterday, the day, and the year only of another one", () => {
  vi.useFakeTimers({ now: new Date(2027, 0, 3, 9, 0) });
  const at = (...d: [number, number, number, number?]) => day(new Date(...d).getTime());
  expect(at(2027, 0, 3, 8)).toMatch(/8:00/);
  expect(at(2027, 0, 2, 23)).toBe("Yesterday");
  expect(at(2027, 0, 1)).toBe("1 Jan");
  expect(at(2026, 11, 31)).toBe("31 Dec 2026");
});
