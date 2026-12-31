const TIME = { hour: "2-digit", minute: "2-digit" } as const;
/** The time, the day when it is not today, and the year instead of the time when it is another one. */
export function when(at: number) {
  const date = new Date(at), now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], TIME);
  return date.toLocaleString([], { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? TIME : { year: "numeric" }) });
}
