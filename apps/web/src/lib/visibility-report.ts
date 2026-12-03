import type { WsConnection } from "./ws";

/** The server counts a visible report for 60 s; refreshing at half that survives one missed beat. */
export const VISIBLE_REFRESH_MS = 30_000;

/** Tells the server whether this window is visible: now, on every change, and every 30 s while visible. */
export function reportVisibility(conn: Pick<WsConnection, "send">): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const report = () => {
    const visible = document.visibilityState === "visible";
    conn.send({ type: "visibility", visible });
    clearInterval(timer);
    timer = visible ? setInterval(report, VISIBLE_REFRESH_MS) : undefined;
  };
  report();
  document.addEventListener("visibilitychange", report);
  return () => {
    document.removeEventListener("visibilitychange", report);
    clearInterval(timer);
  };
}
