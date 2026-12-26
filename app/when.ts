const TIME = { hour: "2-digit", minute: "2-digit" } as const;
/** The time, and the day when it is not today. */
export function when(at: number) {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString([], TIME) : date.toLocaleString([], { day: "numeric", month: "short", ...TIME });
}
