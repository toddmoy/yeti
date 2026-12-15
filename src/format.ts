/** Human-readable rendering of a Snapshot. */
import type { Snapshot } from "./api.ts";

/** mTtef is minutes; the sign carries direction, so callers pass the magnitude. */
export function formatDuration(minutes: number | undefined): string {
  if (typeof minutes !== "number") return "unknown";
  const m = Math.abs(Math.round(minutes));
  // The firmware reports huge magnitudes when draw is negligible; that is not
  // a real forecast, so don't dress it up as one.
  if (m >= 100_000) return "effectively idle";
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function bar(pct: number | undefined, width = 24): string {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  const filled = Math.round((p / 100) * width);
  return `[${"#".repeat(filled)}${"-".repeat(width - filled)}]`;
}

export function render(s: Snapshot): string {
  const net = s.wattsNet ?? 0;
  const lines: string[] = [];

  lines.push(`${s.model ?? "Yeti"}  fw ${s.firmware ?? "?"}  @ ${s.host}`);
  lines.push("");
  lines.push(
    `  ${bar(s.socPercent)} ${s.socPercent ?? "?"}%   ${s.whRemaining ?? "?"} Wh   ${s.volts ?? "?"} V`,
  );
  lines.push("");

  if (net > 0) {
    lines.push(`  charging at ${net} W  ·  full in ${formatDuration(s.minutesToEmptyOrFull)}`);
  } else if (net < 0) {
    lines.push(`  drawing ${Math.abs(net)} W  ·  empty in ${formatDuration(s.minutesToEmptyOrFull)}`);
  } else {
    lines.push("  idle  ·  —");
  }
  lines.push("");

  const active = s.ports.filter((p) => p.on || p.watts);
  const outs = active.filter((p) => p.direction === "out");
  const ins = active.filter((p) => p.direction === "in");
  const summarize = (ps: typeof active) => ps.map((p) => `${p.label} ${p.watts ?? 0}W`).join("   ");
  if (outs.length) lines.push(`  Out:  ${summarize(outs)}`);
  if (ins.length) lines.push(`  In:   ${summarize(ins)}`);
  if (!outs.length && !ins.length) lines.push("  No active ports");

  lines.push("");
  lines.push(
    `  battery ${s.batteryTempC ?? "?"}°C   cycles ${s.cycles ?? "?"}   wifi ${s.wifiRssi ?? "?"} dBm`,
  );
  return lines.join("\n");
}
