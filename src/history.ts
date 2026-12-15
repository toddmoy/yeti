/**
 * A rolling on-disk history of readings.
 *
 * At a 60s poll a wide graph needs an hour to fill, so history is persisted:
 * relaunching the TUI shows the recent past instead of an empty chart.
 */
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Snapshot } from "./api.ts";

export const HISTORY_PATH = join(homedir(), ".config", "yeti", "history.json");

/** One reading. Deliberately small — this file is rewritten on every poll. */
export interface Sample {
  /** Unix seconds. */
  t: number;
  /** State of charge %. */
  soc?: number;
  /** Net watts; negative = discharging. */
  w?: number;
  /** Watt-hours remaining. */
  wh?: number;
}

/** Keep a bounded window: 1440 samples is 24h at a 60s poll. */
export const MAX_SAMPLES = 1440;

export function toSample(s: Snapshot): Sample {
  return { t: s.ts, soc: s.socPercent, w: s.wattsNet, wh: s.whRemaining };
}

function isSample(v: unknown): v is Sample {
  return typeof v === "object" && v !== null && typeof (v as Sample).t === "number";
}

export async function load(path = HISTORY_PATH): Promise<Sample[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(parsed)) return [];
    // Tolerate a truncated or hand-edited file rather than crashing the TUI.
    return parsed.filter(isSample).slice(-MAX_SAMPLES);
  } catch {
    return [];
  }
}

export async function save(samples: Sample[], path = HISTORY_PATH): Promise<void> {
  const trimmed = samples.slice(-MAX_SAMPLES);
  await mkdir(dirname(path), { recursive: true });
  // Write-then-rename so a crash mid-write cannot leave a corrupt file.
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(trimmed));
  await rename(tmp, path);
}

/** Append, dropping samples older than `windowSeconds` relative to the newest. */
export function append(samples: Sample[], next: Sample, windowSeconds = 24 * 3600): Sample[] {
  const cutoff = next.t - windowSeconds;
  return [...samples.filter((s) => s.t >= cutoff), next].slice(-MAX_SAMPLES);
}
