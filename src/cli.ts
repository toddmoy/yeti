#!/usr/bin/env node
/**
 * yeti — battery stats from a Goal Zero Yeti 6G over the local network.
 */
import { parseArgs } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getRaw, getSnapshot, isYeti, YetiError, RAW_ENDPOINTS } from "./api.ts";
import { discover } from "./discover.ts";
import { render } from "./format.ts";
import { runTui } from "./tui/app.ts";

const CONFIG = join(homedir(), ".config", "yeti", "host");

const USAGE = `yeti — Goal Zero Yeti 6G battery stats

Usage
  yeti                     human-readable summary
  yeti --json              JSON (for scripting or a menu bar app)
  yeti --tui               full-screen live dashboard
  yeti --watch [secs]      plain-text refresh loop (default 10)
  yeti --raw <endpoint>    dump one endpoint: ${RAW_ENDPOINTS.join(" | ")}
  yeti --discover          scan the LAN for a Yeti and remember it
  yeti --host <ip>         target a specific address
  yeti --interval <secs>   poll interval for --tui (default 5)

Host resolution: --host, then $YETI_HOST, then ~/.config/yeti/host,
then an automatic scan (the result is cached there).`;

async function readCachedHost(): Promise<string | null> {
  try {
    const cached = (await readFile(CONFIG, "utf8")).trim();
    return cached || null;
  } catch {
    return null;
  }
}

async function cacheHost(host: string): Promise<void> {
  await mkdir(dirname(CONFIG), { recursive: true });
  await writeFile(CONFIG, host + "\n");
}

async function resolveHost(explicit?: string): Promise<string | null> {
  if (explicit) return explicit;
  if (process.env.YETI_HOST) return process.env.YETI_HOST;

  const cached = await readCachedHost();
  // Confirm the cache before trusting it; DHCP moves devices around.
  if (cached && (await isYeti(cached))) return cached;

  console.error("Looking for a Yeti on the local network...");
  const found = await discover({ onProgress: (m) => console.error(m) });
  if (found) {
    await cacheHost(found);
    console.error(`Found at ${found} (saved to ${CONFIG})`);
  }
  return found;
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        host: { type: "string" },
        json: { type: "boolean", default: false },
        watch: { type: "string" },
        tui: { type: "boolean", default: false },
        interval: { type: "string" },
        raw: { type: "string" },
        discover: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: false,
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error("\n" + USAGE);
    return 2;
  }
  const { values } = parsed;

  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  if (values.discover) {
    const found = await discover({ onProgress: (m) => console.error(m) });
    if (!found) {
      console.error("No Yeti found on the local network.");
      return 1;
    }
    await cacheHost(found);
    console.log(found);
    return 0;
  }

  const host = await resolveHost(values.host);
  if (!host) {
    console.error("No Yeti found. Pass --host <ip>, set YETI_HOST, or run: yeti --discover");
    return 1;
  }

  try {
    if (values.raw !== undefined) {
      console.log(JSON.stringify(await getRaw(host, values.raw), null, 2));
      return 0;
    }

    if (values.tui) {
      const interval = values.interval === undefined ? 5 : Number(values.interval);
      if (!Number.isFinite(interval) || interval <= 0) {
        console.error(`--interval needs a positive number of seconds, got "${values.interval}"`);
        return 2;
      }
      return await runTui({ host, pollSeconds: interval });
    }

    if (values.watch !== undefined) {
      // --watch with no value yields "", so fall back to the default.
      const secs = values.watch === "" ? 10 : Number(values.watch);
      if (!Number.isFinite(secs) || secs <= 0) {
        console.error(`--watch needs a positive number of seconds, got "${values.watch}"`);
        return 2;
      }
      let stop = false;
      process.on("SIGINT", () => {
        stop = true;
        process.stdout.write("\n");
        process.exit(0);
      });
      while (!stop) {
        const snap = await getSnapshot(host);
        process.stdout.write("\x1b[2J\x1b[H");
        console.log(render(snap));
        console.log(`\n  refreshing every ${secs}s — ctrl-c to stop`);
        await new Promise((r) => setTimeout(r, secs * 1000));
      }
      return 0;
    }

    const snap = await getSnapshot(host);
    console.log(values.json ? JSON.stringify(snap, null, 2) : render(snap));
    return 0;
  } catch (err) {
    if (err instanceof YetiError) {
      console.error(err.message);
      console.error("It may be asleep or off the network. Try: yeti --discover");
      return 1;
    }
    throw err;
  }
}

main().then((code) => process.exit(code));
