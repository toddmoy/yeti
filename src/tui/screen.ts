/** Composes one frame of the TUI. Pure: state in, string out. */
import type { Snapshot } from "../api.ts";
import type { Sample } from "../history.ts";
import { formatDuration } from "../format.ts";
import {
  PALETTE,
  bold,
  clearLine,
  fg,
  gauge,
  padEnd,
  reset,
  socColor,
  sparkline,
  truncate,
  width,
} from "./draw.ts";

export interface ScreenState {
  snapshot?: Snapshot;
  history: Sample[];
  /** Live watt readings since launch, finer-grained than `history`. */
  live: (number | undefined)[];
  cols: number;
  rows: number;
  pollSeconds: number;
  lastError?: string;
  lastOkTs?: number;
  /** Progress text while a network scan is running. */
  scanMessage?: string;
  paused: boolean;
  host: string;
}

const MIN_COLS = 56;

const label = (s: string) => `${fg(PALETTE.muted)}${s}${reset}`;
const value = (s: string) => `${fg(PALETTE.text)}${s}${reset}`;

function rule(cols: number): string {
  return `${fg(PALETTE.faint)}${"─".repeat(cols)}${reset}`;
}

/** A titled divider: ── Title ──────── */
function section(title: string, cols: number): string {
  const text = `${title} `;
  const indent = "  ";
  const tail = Math.max(0, cols - indent.length - width(text) - 1);
  return `${indent}${fg(PALETTE.muted)}${text}${fg(PALETTE.faint)}${"─".repeat(tail)}${reset}`;
}

function wattColor(w: number) {
  return w > 0 ? PALETTE.charge : w < 0 ? PALETTE.draw : PALETTE.muted;
}

function flowLine(s: Snapshot): string {
  const net = s.wattsNet ?? 0;
  if (net > 0) {
    return `${fg(PALETTE.charge)}${bold}▲ charging ${net} W${reset}  ${label("full in")} ${value(formatDuration(s.minutesToEmptyOrFull))}`;
  }
  if (net < 0) {
    return `${fg(PALETTE.draw)}${bold}▼ drawing ${Math.abs(net)} W${reset}  ${label("empty in")} ${value(formatDuration(s.minutesToEmptyOrFull))}`;
  }
  return `${fg(PALETTE.muted)}● idle${reset}`;
}

/**
 * "key value" pairs in columns. Drops to fewer columns on a narrow terminal
 * rather than letting the last cell overflow and wrap.
 */
function statGrid(pairs: [string, string][], cols: number): string[] {
  const avail = cols - 2;
  const perCol = 22;
  const nCols = Math.max(1, Math.min(3, Math.floor(avail / perCol)));
  const lines: string[] = [];
  for (let i = 0; i < pairs.length; i += nCols) {
    const chunk = pairs.slice(i, i + nCols);
    lines.push(
      "  " +
        chunk
          .map(([k, v], j) =>
            // The final cell in a row is not padded, so it cannot overflow.
            j === chunk.length - 1
              ? `${label(k)} ${value(v)}`
              : padEnd(`${label(k)} ${value(v)}`, perCol),
          )
          .join("")
          .trimEnd(),
    );
  }
  return lines;
}

function portsBlock(s: Snapshot, cols: number): string[] {
  const active = s.ports.filter((p) => p.on || (p.watts ?? 0) > 0);
  if (!active.length) return [`  ${fg(PALETTE.muted)}no active ports${reset}`];

  const maxW = Math.max(...active.map((p) => p.watts ?? 0), 1);
  const barCells = Math.max(8, Math.min(28, cols - 34));
  return active.map((p) => {
    const w = p.watts ?? 0;
    const color = p.direction === "in" ? PALETTE.charge : PALETTE.draw;
    const bar = gauge((w / maxW) * 100, barCells, color);
    const dir = p.direction === "in" ? "in " : "out";
    return `  ${padEnd(value(p.label), 14)}${fg(PALETTE.faint)}${dir}${reset} ${bar} ${padEnd(value(`${w} W`), 7)}`;
  });
}

export function renderScreen(st: ScreenState): string {
  const cols = Math.max(MIN_COLS, st.cols);
  const inner = cols - 2;
  const L: string[] = [];
  const s = st.snapshot;

  // ---- header ----
  const title = `${bold}${fg(PALETTE.text)}${s?.model ?? "Yeti"}${reset}`;
  const sub = `${fg(PALETTE.faint)}fw ${s?.firmware ?? "?"} · ${st.host}${reset}`;
  const statusDot = st.scanMessage
    ? `${fg(PALETTE.accent)}● scanning${reset}`
    : st.lastError
      ? `${fg(PALETTE.bad)}● offline${reset}`
      : st.paused
        ? `${fg(PALETTE.warn)}● paused${reset}`
        : `${fg(PALETTE.good)}●${reset} ${fg(PALETTE.muted)}live${reset}`;
  // Truncate the header rather than let it wrap on a narrow terminal.
  const left = truncate(`  ${title}  ${sub}`, Math.max(10, cols - width(statusDot) - 3));
  L.push(padEnd(left, cols - width(statusDot) - 2) + statusDot);
  L.push("");

  if (!s) {
    L.push(`  ${fg(PALETTE.muted)}${st.scanMessage ?? st.lastError ?? "connecting…"}${reset}`);
    return frame(L, st, cols);
  }

  // ---- charge ----
  const soc = s.socPercent;
  const color = socColor(soc);
  const pctText = `${bold}${fg(color)}${String(soc ?? "?").padStart(3)}%${reset}`;
  const gaugeCells = Math.max(10, inner - 34);
  L.push(`  ${pctText}  ${gauge(soc, gaugeCells, color)}`);
  L.push(
    `  ${fg(PALETTE.muted)}${padEnd("", 4)}${reset} ${value(`${s.whRemaining ?? "?"} Wh`)}  ${label("of")} ${value("4000 Wh")}   ${label("·")} ${value(`${s.volts ?? "?"} V`)}`,
  );
  L.push("");
  L.push("  " + flowLine(s));
  L.push("");

  // ---- power graph ----
  const graphCells = Math.max(20, inner - 12);
  L.push(section("power", cols));
  const liveW = st.live;
  const present = liveW.filter((v): v is number => typeof v === "number");
  const peak = present.length ? Math.max(...present.map(Math.abs)) : 0;
  // Symmetric scale around zero so charge and draw are visually comparable.
  L.push(
    `  ${sparkline(liveW, { cells: graphCells, min: -peak, max: peak, color: wattColor })} ${fg(PALETTE.faint)}${peak ? `±${Math.round(peak)}W` : ""}${reset}`,
  );
  const liveSpan = Math.max(0, liveW.length - 1) * st.pollSeconds;
  L.push(
    `  ${fg(PALETTE.faint)}${padEnd(`${describeSpan(liveSpan)} @ ${st.pollSeconds}s`, graphCells)}${reset}`,
  );
  L.push("");

  // ---- charge history ----
  const socs = st.history.map((h) => h.soc);
  if (socs.some((v) => typeof v === "number")) {
    L.push(section("charge history", cols));
    L.push(`  ${sparkline(socs, { cells: graphCells, min: 0, max: 100, color })} ${fg(PALETTE.faint)}0-100%${reset}`);
    const span = st.history.length > 1 ? (st.history.at(-1)!.t - st.history[0]!.t) : 0;
    L.push(`  ${fg(PALETTE.faint)}${padEnd(describeSpan(span), graphCells)}${reset}`);
    L.push("");
  }

  // ---- ports ----
  L.push(section("ports", cols));
  L.push(...portsBlock(s, cols));
  L.push("");

  // ---- stats ----
  L.push(section("system", cols));
  L.push(
    ...statGrid(
      [
        ["battery", `${s.batteryTempC ?? "?"}°C`],
        ["heatsink", `${s.heatsinkTempC ?? "?"}°C`],
        ["humidity", `${s.heatsinkRhPercent ?? "?"}%`],
        ["cycles", `${s.cycles ?? "?"}`],
        ["wifi", `${s.wifiRssi ?? "?"} dBm`],
        ["lifetime", `${fmtKwh(s.whLifetimeOut)} out`],
      ],
      cols,
    ),
  );

  return frame(L, st, cols);
}

function fmtKwh(wh: number | undefined): string {
  if (typeof wh !== "number" || wh < 0) return "?";
  return wh >= 1000 ? `${(wh / 1000).toFixed(1)} kWh` : `${wh} Wh`;
}

function describeSpan(seconds: number): string {
  if (!seconds) return "just started";
  if (seconds < 90) return `${Math.round(seconds)}s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

/**
 * Appends the footer. The footer is pinned to the bottom of the terminal, but
 * only when the content nearly fills it; in a very tall window a huge blank
 * gap looks broken, so the footer instead trails the content.
 */
function frame(lines: string[], st: ScreenState, cols: number): string {
  const footerParts = [
    `${fg(PALETTE.faint)}q${reset} ${fg(PALETTE.muted)}quit${reset}`,
    `${fg(PALETTE.faint)}r${reset} ${fg(PALETTE.muted)}refresh${reset}`,
    `${fg(PALETTE.faint)}space${reset} ${fg(PALETTE.muted)}${st.paused ? "resume" : "pause"}${reset}`,
    `${fg(PALETTE.faint)}d${reset} ${fg(PALETTE.muted)}find${reset}`,
  ];
  // The error already appears in the body, so the footer shows when data was
  // last good — the more useful thing while offline.
  const stamp = st.scanMessage
    ? `${fg(PALETTE.accent)}${truncate(st.scanMessage, 32)}${reset}`
    : st.lastOkTs
    ? `${fg(st.lastError ? PALETTE.warn : PALETTE.faint)}${st.lastError ? "stale since " : "updated "}${new Date(st.lastOkTs * 1000).toLocaleTimeString()}${reset}`
    : st.lastError
      ? `${fg(PALETTE.bad)}no data${reset}`
      : "";

  const body = lines.slice(0, Math.max(1, st.rows - 2));
  const slack = Math.max(0, st.rows - 2 - body.length);
  const MAX_GAP = 4;
  const pad = Math.min(slack, MAX_GAP);
  const footerLeft = "  " + footerParts.join(`${fg(PALETTE.faint)} · ${reset}`);
  // Keep at least two spaces between the keys and the stamp; drop the stamp
  // entirely if the terminal is too narrow to hold both.
  const room = cols - width(footerLeft) - width(stamp) - 2;
  const footer = room >= 0 ? padEnd(footerLeft, cols - width(stamp) - 2) + stamp : footerLeft;

  return (
    body.map((l) => l + clearLine).join("\n") +
    "\n".repeat(pad + 1) +
    footer +
    clearLine
  );
}
