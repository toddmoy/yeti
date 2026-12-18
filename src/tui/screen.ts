/** Composes one frame of the TUI. Pure: state in, string out. */
import type { Snapshot } from "../api.ts";
import type { Sample } from "../history.ts";
import { formatDuration } from "../format.ts";
import {
  PALETTE,
  bold,
  chart,
  chartSamples,
  clearBelow,
  clearLine,
  fg,
  gauge,
  padEnd,
  reset,
  socColor,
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

const label = (s: string) => `${fg(PALETTE.muted)}${s}${reset}`;
const value = (s: string) => `${fg(PALETTE.text)}${s}${reset}`;

// Each panel reserves one border and one space on either side of its content.
function panel(title: string, cols: number, lines: string[], detail = "", height = lines.length) {
  const edge = (s: string) => `${fg(PALETTE.faint)}${s}${reset}`;
  const heading = `${fg(PALETTE.accent)}${bold} ${title} ${reset}`;
  const room = cols - width(heading) - 4;
  const badge = detail && width(detail) + 3 <= room ? ` ${label(detail)} ` : "";
  return [
    edge("╭") + heading + edge("─".repeat(room + 1 - width(badge))) + badge + edge("─╮"),
    ...Array.from({ length: height }, (_, i) =>
      edge("│ ") + padEnd(truncate(lines[i] ?? "", cols - 4), cols - 4) + edge(" │"),
    ),
    edge("╰" + "─".repeat(cols - 2) + "╯"),
  ];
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

function statGrid(pairs: [string, string][], cols: number): string[] {
  const nCols = cols >= 72 ? 3 : cols >= 42 ? 2 : 1;
  const cell = Math.floor((cols + 3) / nCols) - 3;
  const lines: string[] = [];
  for (let i = 0; i < pairs.length; i += nCols) {
    lines.push(pairs.slice(i, i + nCols).map(([k, v]) =>
      padEnd(label(truncate(k, cell - width(v) - 1)), cell - width(v)) + value(v),
    ).join("   "));
  }
  return lines;
}

function portsBlock(active: Snapshot["ports"], cols: number): string[] {
  if (!active.length) return [label("no active ports")];

  const maxW = Math.max(...active.map((p) => p.watts ?? 0), 1);
  const name = Math.min(12, Math.max(5, ...active.map(p => width(p.label))));
  const watts = Math.max(5, width(`${maxW} W`));
  const barCells = Math.max(1, cols - name - watts - 5);
  return active.map((p) => {
    const w = p.watts ?? 0;
    const color = p.direction === "in" ? PALETTE.charge : PALETTE.draw;
    const bar = gauge((w / maxW) * 100, barCells, color);
    const dir = p.direction === "in" ? "▲" : "▼";
    return `${fg(color)}${dir}${reset} ${value(padEnd(truncate(p.label, name), name))} ${bar}  ${value(`${w} W`.padStart(watts))}`;
  });
}

export function renderScreen(st: ScreenState): string {
  // Leave the last column free for clearLine and terminals with autowrap.
  const cols = st.cols - 1;
  if (cols < 36) return truncate("Widen terminal to 37 columns", cols) + clearLine;
  const inner = cols - 4;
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
  const room = cols - width(statusDot) - 4;
  const left = width(title) + width(sub) + 2 <= room ? `${title}  ${sub}` : truncate(title, room);
  L.push("  " + padEnd(left, room + 1) + statusDot);

  if (!s) {
    L.push(...panel("battery", cols, [label(st.scanMessage ?? st.lastError ?? "connecting…")]));
    return frame(L, st, cols);
  }

  // ---- charge ----
  const soc = s.socPercent;
  const color = socColor(soc);
  const pctText = `${bold}${fg(color)}${`${soc ?? "?"}%`.padEnd(4)}${reset}`;
  const capacity = `${s.whRemaining ?? "?"} / 4000 Wh · ${s.volts ?? "?"} V`;
  const battery = [
    `${pctText}  ${gauge(soc, inner - width(pctText) - 2, color)}`,
    flowLine(s),
  ];
  const inline = cols >= width(capacity) + 16;
  if (!inline) battery.push(label(capacity));
  L.push(...panel("battery", cols, battery, inline ? capacity : ""));

  const split = cols >= 79;
  const systemCols = split ? Math.max(46, Math.floor(cols / 2)) : cols;
  const portCols = split ? cols - systemCols - 1 : cols;
  const active = s.ports.filter(p => p.on || (p.watts ?? 0) > 0);
  const ports = portsBlock(active, portCols - 4);
  const stats = statGrid([
    ["battery", fmtFahrenheit(s.batteryTempC)],
    ["heatsink", fmtFahrenheit(s.heatsinkTempC)],
    ["humidity", `${s.heatsinkRhPercent ?? "?"}%`],
    ["cycles", `${s.cycles ?? "?"}`],
    ["wifi", `${s.wifiRssi ?? "?"} dBm`],
    ["out total", fmtKwh(s.whLifetimeOut)],
  ], systemCols - 4);
  const height = split ? Math.max(ports.length, stats.length) : undefined;
  const portPanel = panel("ports", portCols, ports, `${active.length} active`, height);
  const systemPanel = panel("system", systemCols, stats, "", height);
  const bottom = split
    ? portPanel.map((line, i) => `${line} ${systemPanel[i]}`)
    : [...portPanel, ...systemPanel];

  // Give readings priority over charts. Only add complete panels.
  const space = st.rows - L.length - bottom.length - 1;
  const available = space >= 6 ? Math.floor((space - 4) / 2) : 0;
  const history = st.history.slice(-chartSamples(inner, available));
  const socs = history.map(h => h.soc).filter((v): v is number => v !== undefined);
  // Each chart costs two border rows. Give power the odd row on resize.
  const historyRows = socs.length ? available : 0;
  const powerRows = space - 2 - (historyRows ? historyRows + 2 : 0);
  if (space >= 3) {
    const live = st.live.slice(-chartSamples(inner, powerRows));
    const watts = live.filter((w): w is number => w !== undefined);
    const low = watts.length ? Math.min(...watts) : 0;
    const high = watts.length ? Math.max(...watts) : 0;
    const peak = Math.max(Math.abs(low), Math.abs(high));
    const padding = Math.max(2, Math.ceil((high - low) / 10));
    const span = describeSpan(Math.max(0, live.length - 1) * st.pollSeconds);
    const graph = chart(live, powerRows, {
      cells: inner,
      min: powerRows === 1 ? -peak : Math.floor(low) - padding,
      max: powerRows === 1 ? peak : Math.ceil(high) + padding,
      color: w => w > 0 ? PALETTE.charge : w < 0 ? PALETTE.draw : PALETTE.muted,
    });
    L.push(...panel("power", cols, graph, `${span} @ ${st.pollSeconds}s · peak ${Math.round(peak)} W`));
  }
  if (historyRows) {
    const span = describeSpan(history.at(-1)!.t - history[0]!.t);
    const min = historyRows === 1 ? 0 : Math.min(95, Math.floor(Math.min(...socs)));
    const max = historyRows === 1 ? 100 : Math.max(min + 5, Math.ceil(Math.max(...socs)));
    const graph = chart(history.map(h => h.soc), historyRows, { cells: inner, min, max, color });
    L.push(...panel("charge history", cols, graph, `${span} · ${min}–${max}%`));
  }
  if (space >= 0) L.push(...bottom);
  else L.push(label(`  Ports + system need ${st.rows - space} rows`));

  return frame(L, st, cols);
}

function fmtFahrenheit(celsius: number | undefined): string {
  return typeof celsius === "number" ? `${Math.round(celsius * 9 / 5 + 32)}°F` : "?°F";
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

function frame(lines: string[], st: ScreenState, cols: number): string {
  const key = (k: string, action: string) => `${fg(PALETTE.accent)}${k}${reset} ${label(action)}`;
  const compact = cols < 46;
  const footerLeft = (compact ? "" : "  ") + [
    key("q", "quit"),
    key("r", compact ? "poll" : "refresh"),
    key("space", st.paused ? "resume" : "pause"),
    key("d", "find"),
  ].join(compact ? " " : label(" · "));
  const stamp = st.scanMessage
    ? `${fg(PALETTE.accent)}${truncate(st.scanMessage, 32)}${reset}`
    : st.lastOkTs
    ? `${fg(st.lastError ? PALETTE.warn : PALETTE.faint)}${st.lastError ? "stale since " : "updated "}${new Date(st.lastOkTs * 1000).toLocaleTimeString()}${reset}`
    : st.lastError
      ? `${fg(PALETTE.bad)}no data${reset}`
      : "";

  const body = lines.length < st.rows ? lines : [label("  Increase terminal height")].slice(0, st.rows - 1);
  while (body.length < st.rows - 1) body.push("");
  // Keep at least two spaces between the keys and the stamp; drop the stamp
  // entirely if the terminal is too narrow to hold both.
  const room = cols - width(footerLeft) - width(stamp) - 2;
  const footer = room >= 2 ? padEnd(footerLeft, cols - width(stamp) - 2) + stamp : footerLeft;

  // Clear any leftover rows when a panel shrinks or disappears.
  return [...body, footer].map(l => truncate(l, cols) + clearLine).join("\n") + clearBelow;
}
