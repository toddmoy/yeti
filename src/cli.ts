#!/usr/bin/env node
/**
 * yeti — battery stats from a Goal Zero Yeti 6G over the local network.
 */
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { getRaw, getSnapshot, getStatus, isYeti, setOutput, YetiError, RAW_ENDPOINTS, type OutputKey } from "./api.ts";
import { discover } from "./discover.ts";
import { render } from "./format.ts";
import { runTui } from "./tui/app.ts";
import { HOST_PATH as CONFIG, cacheHost, readCachedHost } from "./hostcache.ts";

const USAGE = `yeti — Goal Zero Yeti 6G battery stats

Usage
  yeti                     human-readable summary
  yeti --json              JSON (for scripting or a menu bar app)
  yeti --tui               full-screen live dashboard
  yeti --ac on|off         set AC output and verify
  yeti --12v on|off        set 12V output and verify
  yeti --watch [secs]      plain-text refresh loop (default 10)
  yeti --raw <endpoint>    dump one endpoint: ${RAW_ENDPOINTS.join(" | ")}
  yeti --discover          scan the LAN for a Yeti and remember it
  yeti --host <ip>         target a specific address
  yeti --interval <secs>   poll interval for --tui (default 5)

Host resolution: --host, then $YETI_HOST, then ~/.config/yeti/host,
then an automatic scan (the result is cached there).`;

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

async function control(host: string, key: OutputKey, on: boolean, json: boolean) {
  const label = key === "acOut" ? "AC" : "12V";
  const read = async () => {
    const port = (await getStatus(host)).ports?.[key];
    const code = port?.s;
    if (code === 0 && !port?.w) return false;
    if (code === 1 || code === 2 || (key === "v12Out" && code === 4)) return true;
    throw new Error(`${label} status unavailable or unexpected (${code})`);
  };
  try {
    const changed = (await read()) !== on;
    if (changed) {
      await setOutput(host, key, on);
      let confirmed = false;
      for (const wait of [300, 700, 1500]) {
        await delay(wait);
        if ((await read()) === on) {
          confirmed = true;
          break;
        }
      }
      if (!confirmed) throw new Error(`${label} change not confirmed`);
    }
    console.log(json ? JSON.stringify({ host, key, on, changed }) :
      `${label} ${changed ? "is" : "already"} ${on ? "on" : "off"}`);
    return 0;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        host: { type: "string" },
        ac: { type: "string", multiple: true },
        "12v": { type: "string", multiple: true },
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

  const commands = [...(values.ac ?? []), ...(values["12v"] ?? [])];
  if (commands.length && (commands.length !== 1 || !["on", "off"].includes(commands[0]!) ||
      values.discover || values.raw !== undefined || values.watch !== undefined || values.tui || values.interval !== undefined)) {
    console.error("Use exactly one of --ac on|off or --12v on|off, optionally with --host and --json.");
    return 2;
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

  if (commands.length) {
    return control(host, values.ac ? "acOut" : "v12Out", commands[0] === "on", values.json);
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
