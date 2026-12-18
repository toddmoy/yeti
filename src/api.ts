/**
 * Client for the Goal Zero Yeti 6G local HTTP API.
 *
 * This API is undocumented. The shapes below were captured from a Yeti 4000 Pro
 * (hardware "Yeti 6G", firmware 1.5.3) and may differ on other models or
 * firmware, so every field is optional and nothing is assumed present.
 *
 * Note: older "Yeti X" units (3000X, 1500X) serve a flat schema at /state.
 * The 6G units serve this nested schema at /status and return 404 for /state.
 */

export const DEFAULT_TIMEOUT_MS = 5000;

/** Raw GET /status. Values are live; they update every few seconds. */
export interface YetiStatus {
  _version?: number;
  /** WiFi signal in dBm, e.g. -22. */
  wifiRssi?: number;
  /** 1 while the mobile app is actively talking to the unit. */
  appOn?: number;
  batt?: {
    /** Charge cycles since new. */
    cyc?: number;
    /** State of charge, 0-100. */
    soc?: number;
    /** Watt-hours remaining. */
    whRem?: number;
    /** Pack voltage (~52V on a 4000 Pro). */
    v?: number;
    /** Net amps; negative = discharging. */
    aNet?: number;
    aNetAvg?: number;
    /** Net watts; negative = discharging, positive = charging. */
    WNet?: number;
    WNetAvg?: number;
    /** Battery temperature in Celsius. */
    cTmp?: number;
    /**
     * Minutes to empty (negative) or to full (positive).
     * Large magnitudes mean "effectively idle" rather than a real estimate.
     */
    mTtef?: number;
    /** Heatsink relative humidity %. */
    pctHtsRh?: number;
    /** Heatsink temperature in Celsius. */
    cHtsTmp?: number;
    /** Lifetime watt-hours in/out. */
    whIn?: number;
    whOut?: number;
  };
  inv?: { cTmp?: number };
  ports?: Record<string, YetiPort>;
  btn?: { pwr?: number };
  /** Connected expansion nodes (e.g. Home Integration Kit), keyed by hardware id. */
  xNodes?: Record<string, unknown>;
}

/**
 * A port. `s` is a status code: 0 is off, non-zero is active. The specific
 * non-zero codes vary by port and firmware, so treat any non-zero as "on"
 * rather than ascribing meaning to the number.
 */
export interface YetiPort {
  s?: number;
  w?: number;
  v?: number;
  a?: number;
  hLmt?: number;
}

/** Raw GET /sysinfo. */
export interface YetiSysInfo {
  name?: string;
  model?: string;
  firmwareVersion?: string;
  macAddress?: string;
  platform?: string;
}

export class YetiError extends Error {
  // Assigned explicitly rather than via a parameter property: Node's
  // type-stripping runs TypeScript without emitting runtime code.
  readonly reason: unknown;
  constructor(message: string, reason?: unknown) {
    super(message);
    this.name = "YetiError";
    this.reason = reason;
  }
}

async function getJson<T>(host: string, endpoint: string, timeoutMs: number): Promise<T> {
  const url = `http://${host}/${endpoint.replace(/^\//, "")}`;
  const signal = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" }, signal });
  } catch (err) {
    const reason = err instanceof Error && err.name === "TimeoutError"
      ? `timed out after ${timeoutMs}ms`
      : String(err instanceof Error ? err.message : err);
    throw new YetiError(`Could not reach the Yeti at ${host}: ${reason}`, err);
  }
  if (!res.ok) {
    throw new YetiError(`${url} returned HTTP ${res.status}`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new YetiError(`${host} responded, but not with JSON — is that really the Yeti?`, err);
  }
}

export const getStatus = (host: string, timeoutMs = DEFAULT_TIMEOUT_MS) =>
  getJson<YetiStatus>(host, "status", timeoutMs);

export type OutputKey = "v12Out" | "acOut";

/** Write only the selected output. Readback codes like 4 are not commands. */
export async function setOutput(host: string, key: OutputKey, on: boolean): Promise<void> {
  const res = await fetch(`http://${host}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ports: { [key]: { s: on ? 1 : 0 } } }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    redirect: "error",
  });
  await res.body?.cancel();
  if (!res.ok) throw new YetiError(`HTTP ${res.status}`);
}

export const getSysInfo = (host: string, timeoutMs = DEFAULT_TIMEOUT_MS) =>
  getJson<YetiSysInfo>(host, "sysinfo", timeoutMs);

/** Endpoints known to exist on 6G firmware. `/state` is Yeti X only and 404s here. */
export const RAW_ENDPOINTS = ["status", "sysinfo", "device", "config", "lifetime", "ota"] as const;
export type RawEndpoint = (typeof RAW_ENDPOINTS)[number];

export const getRaw = (host: string, endpoint: string, timeoutMs = DEFAULT_TIMEOUT_MS) =>
  getJson<unknown>(host, endpoint, timeoutMs);

/** True if the host serves a Goal Zero sysinfo document. */
export async function isYeti(host: string, timeoutMs = 2000): Promise<boolean> {
  try {
    const info = await getSysInfo(host, timeoutMs);
    return typeof info.model === "string" && info.model.includes("Yeti");
  } catch {
    return false;
  }
}

/** A normalized, unit-bearing view of the device, merged from /status + /sysinfo. */
export interface Snapshot {
  host: string;
  model?: string;
  firmware?: string;
  name?: string;
  socPercent?: number;
  whRemaining?: number;
  volts?: number;
  /** Negative = discharging, positive = charging. */
  wattsNet?: number;
  wattsNetAvg?: number;
  ampsNet?: number;
  charging: boolean;
  minutesToEmptyOrFull?: number;
  cycles?: number;
  batteryTempC?: number;
  heatsinkTempC?: number;
  heatsinkRhPercent?: number;
  whLifetimeIn?: number;
  whLifetimeOut?: number;
  wifiRssi?: number;
  ports: PortSummary[];
  /** Unix seconds when this snapshot was taken locally. */
  ts: number;
}

export interface PortSummary {
  key: string;
  label: string;
  direction: "in" | "out";
  on: boolean;
  unknown?: boolean;
  watts?: number;
}

const PORT_META: Record<string, { label: string; direction: "in" | "out" }> = {
  acOut: { label: "AC", direction: "out" },
  usbOut: { label: "USB", direction: "out" },
  v12Out: { label: "12V", direction: "out" },
  acIn: { label: "AC in", direction: "in" },
  lvDcIn: { label: "DC in (low)", direction: "in" },
  hvDcIn: { label: "DC in (high)", direction: "in" },
  aux: { label: "Aux", direction: "out" },
};

export async function getSnapshot(host: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Snapshot> {
  // sysinfo is cosmetic, so never let it fail the whole read.
  const [status, info] = await Promise.all([
    getStatus(host, timeoutMs),
    getSysInfo(host, timeoutMs).catch((): YetiSysInfo => ({})),
  ]);

  const batt = status.batt ?? {};
  const wattsNet = batt.WNet;

  const ports: PortSummary[] = Object.entries(status.ports ?? {}).map(([key, p]) => {
    const meta = PORT_META[key] ?? {
      label: key,
      direction: /In$/.test(key) ? ("in" as const) : ("out" as const),
    };
    return {
      key, label: meta.label, direction: meta.direction, on: Boolean(p?.s), watts: p?.w,
      unknown: typeof p?.s !== "number" ? true : undefined,
    };
  });

  return {
    host,
    model: info.model,
    firmware: info.firmwareVersion,
    name: info.name,
    socPercent: batt.soc,
    whRemaining: batt.whRem,
    volts: batt.v,
    wattsNet,
    wattsNetAvg: batt.WNetAvg,
    ampsNet: batt.aNet,
    charging: typeof wattsNet === "number" && wattsNet > 0,
    minutesToEmptyOrFull: batt.mTtef,
    cycles: batt.cyc,
    batteryTempC: batt.cTmp,
    heatsinkTempC: batt.cHtsTmp,
    heatsinkRhPercent: batt.pctHtsRh,
    whLifetimeIn: batt.whIn,
    whLifetimeOut: batt.whOut,
    wifiRssi: status.wifiRssi,
    ports,
    ts: Math.floor(Date.now() / 1000),
  };
}
