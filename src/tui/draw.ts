/**
 * Terminal drawing primitives: truecolor, gauges and sparkline graphs.
 * No dependencies — just ANSI escapes and Unicode block characters.
 */

export const ESC = "\x1b";
export const CSI = `${ESC}[`;

export const hideCursor = `${CSI}?25l`;
export const showCursor = `${CSI}?25h`;
export const altScreen = `${CSI}?1049h`;
export const mainScreen = `${CSI}?1049l`;
export const clear = `${CSI}2J${CSI}H`;
export const home = `${CSI}H`;
/** Clear from cursor to end of line — avoids ghosting when a line shortens. */
export const clearLine = `${CSI}K`;
export const reset = `${CSI}0m`;
export const bold = `${CSI}1m`;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const fg = ({ r, g, b }: Rgb) => `${CSI}38;2;${r};${g};${b}m`;

const ANSI_RE = /\x1b\[[0-9;]*m/g;

/** Visible width, ignoring ANSI escapes. Assumes no wide/CJK glyphs. */
export function width(s: string): number {
  return s.replace(ANSI_RE, "").length;
}

export function padEnd(s: string, n: number): string {
  const w = width(s);
  return w >= n ? s : s + " ".repeat(n - w);
}

export function truncate(s: string, n: number): string {
  if (width(s) <= n) return s;
  // Strip color rather than risk slicing mid-escape.
  const plain = s.replace(ANSI_RE, "");
  return plain.slice(0, Math.max(0, n - 1)) + "…";
}

// ---------- palette ----------

export const PALETTE = {
  text: { r: 220, g: 223, b: 228 },
  muted: { r: 118, g: 126, b: 140 },
  faint: { r: 72, g: 78, b: 90 },
  accent: { r: 122, g: 162, b: 247 },
  good: { r: 126, g: 200, b: 140 },
  warn: { r: 224, g: 175, b: 104 },
  bad: { r: 229, g: 115, b: 115 },
  charge: { r: 126, g: 200, b: 140 },
  draw: { r: 224, g: 160, b: 100 },
} as const satisfies Record<string, Rgb>;

/** Green above 50%, amber 20-50%, red below. */
export function socColor(pct: number | undefined): Rgb {
  if (typeof pct !== "number") return PALETTE.muted;
  if (pct >= 50) return PALETTE.good;
  if (pct >= 20) return PALETTE.warn;
  return PALETTE.bad;
}

// ---------- gauge ----------

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

/** A horizontal bar with sub-cell resolution, so small changes still show. */
export function gauge(pct: number | undefined, cells: number, color: Rgb): string {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  const exact = (p / 100) * cells;
  const full = Math.floor(exact);
  const remainder = Math.round((exact - full) * 8);
  const head = "█".repeat(Math.min(full, cells));
  const partial = full < cells ? (EIGHTHS[remainder] ?? "") : "";
  const used = full + (partial ? 1 : 0);
  const rest = "─".repeat(Math.max(0, cells - used));
  return `${fg(color)}${head}${partial}${fg(PALETTE.faint)}${rest}${reset}`;
}

// ---------- sparkline ----------

const BLOCKS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

export interface SparkOptions {
  cells: number;
  /** Fix the scale; otherwise it is derived from the data. */
  min?: number;
  max?: number;
  color?: Rgb | ((value: number) => Rgb);
}

/**
 * One row of block characters. Missing values render as a faint dot so gaps in
 * polling stay visible rather than being silently interpolated.
 */
export function sparkline(values: (number | undefined)[], opts: SparkOptions): string {
  const { cells } = opts;
  const recent = values.slice(-cells);
  const padded: (number | undefined)[] = [
    ...Array<undefined>(Math.max(0, cells - recent.length)).fill(undefined),
    ...recent,
  ];

  const present = padded.filter((v): v is number => typeof v === "number");
  if (!present.length) {
    return `${fg(PALETTE.faint)}${"·".repeat(cells)}${reset}`;
  }

  const lo = opts.min ?? Math.min(...present);
  const hi = opts.max ?? Math.max(...present);
  const span = hi - lo || 1;

  let out = "";
  let lastCode = "";
  for (const v of padded) {
    if (typeof v !== "number") {
      const code = fg(PALETTE.faint);
      if (code !== lastCode) {
        out += code;
        lastCode = code;
      }
      out += "·";
      continue;
    }
    const norm = Math.max(0, Math.min(1, (v - lo) / span));
    const idx = Math.min(BLOCKS.length - 1, Math.round(norm * (BLOCKS.length - 1)));
    const color =
      typeof opts.color === "function" ? opts.color(v) : (opts.color ?? PALETTE.accent);
    const code = fg(color);
    if (code !== lastCode) {
      out += code;
      lastCode = code;
    }
    out += BLOCKS[idx];
  }
  return out + reset;
}
