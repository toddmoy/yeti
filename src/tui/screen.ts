/** Composes one frame of the TUI. Pure: state in, string out. */
import type { OutputKey, Snapshot } from "../api.ts";
import type { Sample } from "../history.ts";
import { formatDuration } from "../format.ts";
import {
  PALETTE,
  CSI,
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
  portMessage?: string;
  paused: boolean;
  host: string;
}

const label = (s: string) => `${fg(PALETTE.muted)}${s}${reset}`;
const value = (s: string) => `${fg(PALETTE.text)}${s}${reset}`;

const PANEL_WIDTH = 6; // Two borders and two spaces per side.
const PANEL_HEIGHT = 4; // Two borders and one blank row per side.

function panel(title: string, cols: number, lines: string[], detail = "", height = lines.length) {
  const edge = (s: string) => `${fg(PALETTE.faint)}${s}${reset}`;
  const heading = `${fg(PALETTE.accent)}${bold} ${title} ${reset}`;
  const room = cols - width(heading) - 5;
  const badge = detail && width(detail) + 3 <= room ? ` ${label(detail)} ` : "";
  const inner = cols - PANEL_WIDTH;
  const blank = edge("│" + " ".repeat(cols - 2) + "│");
  return [
    edge("╭─") + heading + edge("─".repeat(room - width(badge))) + badge + edge("──╮"),
    blank,
    ...Array.from({ length: height }, (_, i) =>
      edge("│  ") + padEnd(truncate(lines[i] ?? "", inner), inner) + edge("  │"),
    ),
    blank,
    edge("╰" + "─".repeat(cols - 2) + "╯"),
  ];
}

function wattColor(w: number) {
  return w > 0 ? PALETTE.charge : w < 0 ? PALETTE.draw : PALETTE.muted;
}

function metricCards(s: Snapshot, cols: number): string[] {
  const net = s.wattsNet;
  const direction = Math.sign(net ?? 0);
  const minutes = Math.abs(Math.round(s.minutesToEmptyOrFull ?? NaN));
  const idle = net === 0 || minutes >= 100_000;
  const forecast = net && !idle && Number.isFinite(minutes)
    ? new Date(s.ts * 1000 + minutes * 60_000)
    : undefined;
  const duration = forecast ? formatDuration(minutes) : idle ? "Idle" : "—";
  const arrival = forecast?.toLocaleString(undefined, {
    weekday: "short", hour: "numeric", minute: "2-digit",
  });
  const compact = cols < 62;
  // Split the available cells evenly, distributing leftovers left to right.
  const drawCols = Math.floor((cols - 2) / 3);
  const chargeCols = Math.floor((cols - 1) / 3);
  const timeCols = Math.floor(cols / 3);
  const pct = `${s.socPercent ?? "—"}%`;
  const color = socColor(s.socPercent);
  const cells = chargeCols - PANEL_WIDTH - pct.length - 2;
  const bar = cells >= 4 ? `  ${gauge(s.socPercent, cells, color)}` : "";
  const watts = net === undefined ? "—" : `${Math.abs(net)} W`;
  const avg = s.wattsNetAvg;

  function card(title: string, size: number, reading: string, detail: string, primary = false) {
    const edge = (text: string) => `${fg(primary ? PALETTE.accent : PALETTE.faint)}${text}${reset}`;
    const pad = compact ? " " : "  ";
    const inner = size - 2 - pad.length * 2;
    const row = (text: string) => edge("│") + pad + padEnd(truncate(text, inner), inner) + pad + edge("│");
    const corner = size < title.length + 5 ? "╭" : "╭─";
    const lines = [
      edge(corner) + `${fg(primary ? PALETTE.accent : PALETTE.muted)} ${title} ${reset}` +
        edge("─".repeat(size - title.length - corner.length - 3) + "╮"),
      row(""),
      row(reading),
    ];
    if (!compact) lines.push(row(label(detail)));
    lines.push(row(""), edge("╰" + "─".repeat(size - 2) + "╯"));
    return lines;
  }

  const highlight = timeCols < duration.length + 6 ? duration : ` ${duration} `;
  const time = card(direction > 0 ? "Full in" : direction < 0 ? "Empty in" : "Estimate", timeCols,
    `${bold}${fg(PALETTE.accent)}${CSI}7m${highlight}${reset}`, arrival ?? "", true);
  const capacity = chargeCols < 20 ? `${s.whRemaining ?? "?"} Wh` : `${s.whRemaining ?? "?"} / 4000 Wh`;
  const voltage = ` · ${s.volts ?? "?"} V`;
  const battery = card(compact ? "Batt" : "Battery", chargeCols,
    `${bold}${fg(color)}${pct}${reset}${bar}`,
    capacity + (capacity.length + voltage.length <= chargeCols - PANEL_WIDTH ? voltage : ""));
  const power = card(direction > 0 ? "Input" : direction < 0 ? "Draw" : "Net", drawCols,
    `${bold}${fg(wattColor(net ?? 0))}${watts}${reset}`,
    avg === undefined ? "" : `Avg ${Math.abs(avg)} W`);
  return time.map((line, i) => `${line} ${battery[i]} ${power[i]}`);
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

export interface PortTarget {
  key: OutputKey;
  row: number;
  right: number;
  on: boolean;
}

const outputs = ["v12Out", "acOut"] as const;

function portsBlock(ports: Snapshot["ports"], cols: number): string[] {
  const maxW = Math.max(...ports.map((p) => p.watts ?? 0), 1);
  const name = Math.min(12, Math.max(5, ...ports.map(p => width(p.label))));
  const watts = Math.max(5, width(`${maxW} W`));
  const barCells = Math.max(1, cols - name - watts - 5);
  return ports.map((p) => {
    const w = p.watts ?? 0;
    if (!p.on && !w) {
      return label(`· ${p.label.padEnd(name)} ${"─".repeat(barCells)}  ${(p.unknown ? "—" : "Off").padStart(watts)}`);
    }
    const color = p.direction === "in" ? PALETTE.charge : PALETTE.draw;
    const bar = gauge((w / maxW) * 100, barCells, color);
    const dir = p.direction === "in" ? "▲" : "▼";
    return `${fg(color)}${dir}${reset} ${value(padEnd(truncate(p.label, name), name))} ${bar}  ${value(`${w} W`.padStart(watts))}`;
  });
}

export function renderScreen(st: ScreenState, targets?: PortTarget[]): string {
  // Leave the last column free for clearLine and terminals with autowrap.
  const cols = st.cols - 1;
  if (cols < 36) return truncate("Widen terminal to 37 columns", cols) + clearLine;
  const L: string[] = [];
  const s = st.snapshot;

  // ---- header ----
  const title = `${bold}${fg(PALETTE.text)}${s?.model ?? "Yeti"}${reset}`;
  const sub = `${fg(PALETTE.faint)}fw ${s?.firmware ?? "?"} · ${st.host}${reset}`;
  const statusDot = st.scanMessage
    ? `${fg(PALETTE.accent)}● Scanning${reset}`
    : st.lastError
      ? `${fg(PALETTE.bad)}● Offline${reset}`
      : st.paused
        ? `${fg(PALETTE.warn)}● Paused${reset}`
        : `${fg(PALETTE.good)}●${reset} ${fg(PALETTE.muted)}Live${reset}`;
  // Truncate the header rather than let it wrap on a narrow terminal.
  const room = cols - width(statusDot) - 4;
  const left = width(title) + width(sub) + 2 <= room ? `${title}  ${sub}` : truncate(title, room);
  L.push("  " + padEnd(left, room + 1) + statusDot);
  L.push("");

  if (!s) {
    L.push(...panel("Battery", cols, [label(st.scanMessage ?? st.lastError ?? "Connecting…")]));
    return frame(L, st, cols);
  }

  L.push(...metricCards(s, cols));
  const color = socColor(s.socPercent);

  const split = cols >= 79;
  const systemCols = split ? Math.max(48, Math.floor(cols / 2)) : cols;
  const portCols = split ? cols - systemCols - 1 : cols;
  const active = s.ports.filter(p => p.on || (p.watts ?? 0) > 0);
  const fixed: Snapshot["ports"] = outputs.map(key => s.ports.find(p => p.key === key) ?? {
    key, label: key === "acOut" ? "AC" : "12V", direction: "out" as const, on: false, unknown: true,
  });
  const others = active.filter(p => !outputs.some(key => key === p.key));
  const ports = portsBlock([...fixed, ...others], portCols - PANEL_WIDTH);
  const stats = statGrid([
    ["Battery", fmtFahrenheit(s.batteryTempC)],
    ["Heatsink", fmtFahrenheit(s.heatsinkTempC)],
    ["Humidity", `${s.heatsinkRhPercent ?? "?"}%`],
    ["Cycles", `${s.cycles ?? "?"}`],
    ["Wi-Fi", `${s.wifiRssi ?? "?"} dBm`],
    ["Out total", fmtKwh(s.whLifetimeOut)],
  ], systemCols - PANEL_WIDTH);
  const height = split ? Math.max(ports.length, stats.length) : undefined;
  const portPanel = panel("Ports", portCols, ports, `${active.length} active`, height);
  const systemPanel = panel("System", systemCols, stats, "", height);
  const bottom = split
    ? portPanel.map((line, i) => `${line} ${systemPanel[i]}`)
    : [...portPanel, ...systemPanel];

  // Give readings priority over charts. Only add complete panels.
  const space = st.rows - L.length - bottom.length - 1;
  const minChart = PANEL_HEIGHT + 1;
  // Keep both traces at least three rows tall before stacking them.
  const paired = cols >= 67 && space >= minChart && space < 2 * (PANEL_HEIGHT + 3);
  const historyCols = paired ? Math.floor(cols / 2) : cols;
  const available = paired ? space - PANEL_HEIGHT : Math.max(0, Math.floor(space / 2) - PANEL_HEIGHT);
  const historyWidth = historyCols - PANEL_WIDTH;
  const history = st.history.slice(-chartSamples(historyWidth, available));
  const socs = history.map(h => h.soc).filter((v): v is number => v !== undefined);
  const historyRows = socs.length ? available : 0;
  const sideBySide = paired && historyRows > 0;
  const powerCols = sideBySide ? cols - historyCols - 1 : cols;
  const powerRows = space - PANEL_HEIGHT - (historyRows && !paired ? historyRows + PANEL_HEIGHT : 0);
  if (powerRows > 0) {
    const powerWidth = powerCols - PANEL_WIDTH;
    const live = st.live.slice(-chartSamples(powerWidth, powerRows));
    const watts = live.filter((w): w is number => w !== undefined);
    const low = watts.length ? Math.min(...watts) : 0;
    const high = watts.length ? Math.max(...watts) : 0;
    const peak = Math.max(Math.abs(low), Math.abs(high));
    const padding = Math.max(2, Math.ceil((high - low) / 10));
    const span = describeSpan(Math.max(0, live.length - 1) * st.pollSeconds);
    const graph = chart(live, powerRows, {
      cells: powerWidth,
      min: powerRows === 1 ? -peak : Math.floor(low) - padding,
      max: powerRows === 1 ? peak : Math.ceil(high) + padding,
      color: wattColor,
    });
    const detail = sideBySide ? span : `${span} @ ${st.pollSeconds}s · Peak ${Math.round(peak)} W`;
    const power = panel("Net power", powerCols, graph, detail);
    if (historyRows) {
      const duration = describeSpan(history.at(-1)!.t - history[0]!.t);
      const min = historyRows === 1 ? 0 : Math.min(95, Math.floor(Math.min(...socs)));
      const max = historyRows === 1 ? 100 : Math.max(min + 5, Math.ceil(Math.max(...socs)));
      const trace = chart(history.map(h => h.soc), historyRows, { cells: historyWidth, min, max, color });
      const charge = panel("Charge history", historyCols, trace, sideBySide ? duration : `${duration} · ${min}–${max}%`);
      L.push(...(sideBySide ? power.map((line, i) => `${line} ${charge[i]}`) : [...power, ...charge]));
    } else {
      L.push(...power);
    }
  }
  if (space >= 0) {
    // SGR mouse coordinates are one-based. Skip the panel border and padding.
    outputs.forEach((key, index) => {
      const port = fixed[index]!;
      if (!port.unknown && (port.on || !port.watts)) {
        targets?.push({ key, row: L.length + 3 + index, right: portCols - 1, on: port.on });
      }
    });
    L.push(...bottom);
  }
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
  if (!seconds) return "Just started";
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
  const footerLeft = st.portMessage ? label(st.portMessage) : (compact ? "" : "  ") + [
    key("q", "Quit"),
    key("r", compact ? "Poll" : "Refresh"),
    key("space", st.paused ? "Resume" : "Pause"),
    key("d", "Find"),
  ].join(compact ? " " : label(" · "));
  const stamp = st.scanMessage
    ? `${fg(PALETTE.accent)}${truncate(st.scanMessage, 32)}${reset}`
    : st.lastOkTs
    ? `${fg(st.lastError ? PALETTE.warn : PALETTE.faint)}${st.lastError ? "Stale since " : "Updated "}${new Date(st.lastOkTs * 1000).toLocaleTimeString()}${reset}`
    : st.lastError
      ? `${fg(PALETTE.bad)}No data${reset}`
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
