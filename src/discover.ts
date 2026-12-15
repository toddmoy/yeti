/**
 * Finding the Yeti on the LAN.
 *
 * The unit does not answer ICMP, so ping sweeps miss it entirely. We TCP
 * connect-scan port 80 instead and then confirm each hit via /sysinfo.
 */
import { execFile } from "node:child_process";
import { createConnection } from "node:net";
import { promisify } from "node:util";
import { isYeti } from "./api.ts";

const execFileAsync = promisify(execFile);

/** IPv4 /24 prefixes this machine is on, skipping loopback and tunnels. */
export async function localSubnets(): Promise<string[]> {
  let stdout = "";
  try {
    ({ stdout } = await execFileAsync("ifconfig", [], { timeout: 10_000 }));
  } catch {
    return [];
  }
  const prefixes = new Set<string>();
  const re = /inet (\d+\.\d+\.\d+\.\d+) netmask (0x[0-9a-f]+)/g;
  for (const m of stdout.matchAll(re)) {
    const ip = m[1]!;
    const mask = parseInt(m[2]!, 16);
    // Only /24s: keeps the scan to 254 hosts and skips point-to-point tunnels.
    if (ip.startsWith("127.") || mask !== 0xffffff00) continue;
    prefixes.add(ip.split(".").slice(0, 3).join("."));
  }
  return [...prefixes];
}

// A sleepy ESP32 can miss an aggressive probe, so the timeout is generous and
// the sweep is retried once. Scanning 254 hosts stays fast regardless.
export function portOpen(host: string, port = 80, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port });
    const done = (result: boolean) => {
      sock.destroy();
      resolve(result);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

async function pooledFilter<T>(items: T[], limit: number, test: (item: T) => Promise<boolean>): Promise<T[]> {
  const kept: T[] = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++]!;
      if (await test(item)) kept.push(item);
    }
  });
  await Promise.all(workers);
  return kept;
}

export interface DiscoverOptions {
  onProgress?: (message: string) => void;
}

/**
 * Scan local /24s for a device serving the Yeti API. Returns its IP, or null.
 *
 * Two passes: too many simultaneous connections makes the device drop probes,
 * so hosts that stay silent are retried more gently before giving up.
 */
export async function discover({ onProgress }: DiscoverOptions = {}): Promise<string | null> {
  for (const prefix of await localSubnets()) {
    onProgress?.(`scanning ${prefix}.0/24 ...`);
    const hosts = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);

    let open = await pooledFilter(hosts, 64, (h) => portOpen(h));
    let yetis = await pooledFilter(open, 8, (h) => isYeti(h));
    if (yetis[0]) {
      onProgress?.(`  found at ${yetis[0]}`);
      return yetis[0];
    }

    // Second pass over the hosts that did not answer, slower and quieter.
    const silent = hosts.filter((h) => !open.includes(h));
    onProgress?.(`  retrying ${silent.length} quiet host(s)`);
    open = await pooledFilter(silent, 24, (h) => portOpen(h, 80, 2500));
    yetis = await pooledFilter(open, 8, (h) => isYeti(h, 3000));
    if (yetis[0]) {
      onProgress?.(`  found at ${yetis[0]}`);
      return yetis[0];
    }
  }
  return null;
}
