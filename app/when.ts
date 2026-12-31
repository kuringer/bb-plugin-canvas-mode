const TIME = { hour: "2-digit", minute: "2-digit" } as const;
/** The time, the day when it is not today, and the year instead of the time when it is another one. */
export function when(at: number) {
  const date = new Date(at), now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], TIME);
  return date.toLocaleString([], { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? TIME : { year: "numeric" }) });
}

/** For a list: only as exact as needed to tell the rows apart. */
export function day(at: number) {
  const date = new Date(at), now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], TIME);
  if (date.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
