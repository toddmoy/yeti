/** Where the last-known device address is remembered between runs. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HOST_PATH = join(homedir(), ".config", "yeti", "host");

export async function readCachedHost(path = HOST_PATH): Promise<string | null> {
  try {
    const cached = (await readFile(path, "utf8")).trim();
    return cached || null;
  } catch {
    return null;
  }
}

export async function cacheHost(host: string, path = HOST_PATH): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, host + "\n");
}
