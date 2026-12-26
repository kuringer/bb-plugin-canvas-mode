// What the agent made or changed since the user last saw it. The server keeps it, so it holds over a reload and on every device.
import { useCallback, useEffect, useRef, useState } from "react";
import type { News } from "../shared/model";
import type { Client } from "./host";

type All = Readonly<Record<string, News>>;
const NOTHING: All = {};

/** `version` = of the canvas, undefined while it loads. */
export function useNews({ client, threadId, on, version }: { client: Client; threadId: string; on: boolean; version: number | undefined }) {
  const [news, setNews] = useState(NOTHING);
  const latest = useRef(news);
  latest.current = news;
  const asked = useRef(0);
  // Without an answer the marks stay as they are, the next change of the canvas asks again.
  const read = useCallback((seen?: { id: string; at: number }[]) => {
    const n = ++asked.current;
    client.call("news", { threadId, ...(seen && { seen }) }).then((got) => {
      if (n === asked.current && JSON.stringify(got) !== JSON.stringify(latest.current)) setNews(got);
    }, () => {});
  }, [client, threadId]);
  useEffect(() => { if (on && version !== undefined) read(); }, [on, version, read]);
  const see = useCallback((ids: readonly string[]) => {
    const seen = ids.flatMap((id) => {
      const n = latest.current[id];
      return n && n.state !== "seen" ? [{ id, at: n.at }] : [];
    });
    if (!seen.length) return;
    latest.current = { ...latest.current, ...Object.fromEntries(seen.map(({ id, at }) => [id, { at, state: "seen" as const }])) };
    setNews(latest.current);
    read(seen);
  }, [read]);
  return { news: on ? news : NOTHING, see };
}
