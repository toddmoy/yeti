/**
 * The TUI event loop: polls the device, handles keys and resize, and restores
 * the terminal on exit.
 */
import { getSnapshot, YetiError, type Snapshot } from "../api.ts";
import { discover } from "../discover.ts";
import { cacheHost } from "../hostcache.ts";
import { append, load, save, toSample, type Sample } from "../history.ts";
import {
  altScreen,
  clear,
  hideCursor,
  home,
  mainScreen,
  reset,
  showCursor,
} from "./draw.ts";
import { renderScreen, type ScreenState } from "./screen.ts";

export interface TuiOptions {
  host: string;
  /** Seconds between device polls. */
  pollSeconds?: number;
  /** Seconds between persisted history samples. */
  historySeconds?: number;
}

/** Live watt readings kept in memory for the fast graph. */
const MAX_LIVE = 240;

export async function runTui({
  host,
  pollSeconds = 5,
  historySeconds = 60,
}: TuiOptions): Promise<number> {
  const out = process.stdout;
  const st: ScreenState = {
    history: await load(),
    live: [],
    cols: out.columns ?? 80,
    rows: out.rows ?? 24,
    pollSeconds,
    paused: false,
    host,
  };

  let lastHistoryTs = st.history.at(-1)?.t ?? 0;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let pollToken = 0;
  let scanning = false;

  const draw = () => {
    if (stopped) return;
    out.write(home + renderScreen(st));
  };

  const poll = async () => {
    const token = ++pollToken;
    try {
      const snap: Snapshot = await getSnapshot(st.host);
      // A slow response that lands after a newer one must not overwrite it.
      if (token !== pollToken || stopped) return;
      st.snapshot = snap;
      st.lastError = undefined;
      st.lastOkTs = snap.ts;
      st.live = [...st.live, snap.wattsNet].slice(-MAX_LIVE);

      if (snap.ts - lastHistoryTs >= historySeconds) {
        lastHistoryTs = snap.ts;
        st.history = append(st.history, toSample(snap));
        // Persist in the background; a failed write must not kill the UI.
        void save(st.history).catch(() => {});
      }
    } catch (err) {
      if (token !== pollToken || stopped) return;
      st.lastError = err instanceof YetiError ? err.message : String(err);
      // Record the gap so the graph shows missing data instead of a flat line.
      st.live = [...st.live, undefined].slice(-MAX_LIVE);
    }
    draw();
  };

  /**
   * Re-scan the LAN and retarget. The scan takes seconds, so it runs without
   * blocking the UI; polling is suspended meanwhile so a scan and a poll
   * cannot fight over the host.
   */
  const rediscover = async () => {
    if (scanning || stopped) return;
    scanning = true;
    st.scanMessage = "scanning the network…";
    st.lastError = undefined;
    draw();
    try {
      const found = await discover({
        onProgress: (m) => {
          st.scanMessage = m.trim();
          draw();
        },
      });
      if (stopped) return;
      if (found) {
        st.host = found;
        // Invalidate any in-flight poll aimed at the old address.
        pollToken++;
        st.scanMessage = undefined;
        await cacheHost(found);
        await poll();
      } else {
        st.scanMessage = undefined;
        st.lastError = "no Yeti found on the local network";
        draw();
      }
    } catch (err) {
      if (stopped) return;
      st.scanMessage = undefined;
      st.lastError = err instanceof Error ? err.message : String(err);
      draw();
    } finally {
      scanning = false;
    }
  };

  const schedule = () => {
    clearInterval(timer);
    timer = setInterval(() => {
      if (!st.paused && !scanning) void poll();
    }, pollSeconds * 1000);
  };

  // ---- terminal setup ----
  const onResize = () => {
    st.cols = out.columns ?? 80;
    st.rows = out.rows ?? 24;
    out.write(clear);
    draw();
  };

  const teardown = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    out.off("resize", onResize);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
    out.write(showCursor + mainScreen + reset);
  };

  const onKey = (buf: Buffer) => {
    const key = buf.toString("utf8");
    if (key === "q" || key === "\u0003" /* ctrl-c */ || key === "\u0004" /* ctrl-d */) {
      teardown();
      process.exit(0);
    } else if (key === "r") {
      void poll();
    } else if (key === "d") {
      void rediscover();
    } else if (key === " ") {
      st.paused = !st.paused;
      draw();
    }
  };

  out.write(altScreen + hideCursor + clear);
  out.on("resize", onResize);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onKey);
  }
  // Restore the terminal however we exit.
  process.on("exit", teardown);
  process.on("SIGINT", () => {
    teardown();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    teardown();
    process.exit(0);
  });

  draw();
  await poll();
  schedule();

  // Park forever; exit happens via the key handler or a signal.
  await new Promise<void>(() => {});
  return 0;
}
