# yeti

Read battery stats from a **Goal Zero Yeti 6G** power station over its local
network API. No cloud, no account, no dependencies.

```
$ yeti
Yeti 4000 Pro  fw 1.5.3  @ 192.168.1.175

  [#######################-] 95%   3793 Wh   52.7 V

  drawing 111 W  ·  empty in 1d 9h

  Out:  12V 111W

  battery 1°C   cycles 37   wifi -23 dBm
```

## Requirements

Node 22.6+ (uses native TypeScript type-stripping, so there is no build step).
The Yeti must be joined to your WiFi — in the Goal Zero app this is "cloud
connect" / Anywhere Connect, as opposed to Direct Connect.

## Install

Put it on your `PATH` as `yeti`:

```sh
ln -sf "$PWD/src/cli.ts" ~/.local/bin/yeti
```

Node runs the `.ts` file directly via its shebang, and the symlink points at the
working tree — so `git pull` or an edit takes effect immediately, with nothing to
rebuild or reinstall. Adjust the target if `~/.local/bin` is not on your `PATH`.

Without installing, run it in place with `node src/cli.ts` (or `npm start`).

## Usage

```
yeti                     human-readable summary
yeti --tui               full-screen live dashboard
yeti --ac on|off         set AC output and verify
yeti --12v on|off        set 12V output and verify
yeti --json              JSON, for scripting or a menu bar app
yeti --watch [secs]      plain-text refresh loop (default 10)
yeti --raw <endpoint>    dump one endpoint verbatim
yeti --discover          scan the LAN for a Yeti and remember it
yeti --host <ip>         target a specific address
yeti --interval <secs>   poll interval for --tui (default 5)
```

### The dashboard

`yeti --tui` opens a live, full-screen view: charge gauge, a power graph,
a charge-history graph, per-port bars and system stats.

![Yeti 4000 Pro dashboard showing 96% charge, a 38 W draw, and net power and charge history](yeti-dashboard.png)

In a shorter terminal, the graphs shrink to sparklines:

```
  Yeti 4000 Pro  fw 1.5.3 · 192.168.1.175                               ● live
╭ battery ────────────────────────────────────────── 3753 / 4000 Wh · 52.8 V ─╮
│ 94%   ████████████████████████████████████████████████████████████████▉──── │
│ ▼ drawing 68 W  empty in 2d 5h                                              │
╰─────────────────────────────────────────────────────────────────────────────╯
╭ power ─────────────────────────────────────────────── 40s @ 5s · peak 68 W ─╮
│ ··································································▂▃▅▆▇█▅▂▁ │
╰─────────────────────────────────────────────────────────────────────────────╯
╭ charge history ────────────────────────────────────────────── 23m · 0–100% ─╮
│ ···················································▆▆▆▆▆▆▆▆▆▇▇▇▇▇▇▇▇▇▇▇▇▇▇█ │
╰─────────────────────────────────────────────────────────────────────────────╯
╭ ports ──────────── 1 active ─╮ ╭ system ────────────────────────────────────╮
│ ▼ 12V   █████████████   68 W │ │ battery        34°F   heatsink       36°F  │
│ · AC    ─────────────    Off │ │ humidity        54%   cycles           37  │
│                              │ │ wifi        -24 dBm   out total  33.6 kWh  │
╰──────────────────────────────╯ ╰────────────────────────────────────────────╯

  q quit · r refresh · space pause · d find                updated 6:25:06 PM
```

If space gets tighter, the sparklines disappear to keep current readings
visible. Below 80 columns, ports and system stack.

Click the **12V** or **AC** row to switch that output on or off. Off rows
stay visible and dim. Switching off cuts power to connected devices.
Controls are disabled while paused, offline or scanning.

Keys: `q` quit, `r` refresh now, `space` pause polling, `d` find the Yeti
again. Press `d` if the unit moves to a new address or drops off the network:
it re-scans, retargets without a restart, and remembers the new address.

It polls every 5 seconds, because watts genuinely move that fast; state of
charge moves far more slowly. A separate history sample is written once a
minute to `~/.config/yeti/history.json`, so the charge graph spans hours
instead of minutes and survives a restart. Up to 24 hours is kept.

Two honest limits: a fresh history graph starts empty and fills in over time,
and gaps in polling render as faint dots rather than being interpolated, so a
flat line always means real data.

The layout adapts down to about 56 columns. If the device goes away the view
stays up, marks itself offline, and reports when the data went stale.

Host resolution order: `--host`, then `$YETI_HOST`, then `~/.config/yeti/host`,
then an automatic scan whose result is cached there. The cached address is
re-validated on each run, so it self-heals when DHCP moves the unit. In the
dashboard, `d` triggers the same scan without restarting.

The scan sweeps each local /24 twice: the unit sometimes drops a probe when
many connections arrive at once, so hosts that stay silent get a second,
gentler pass before being ruled out.

Exit codes: `0` success, `1` could not reach the device, `2` bad arguments.

## Agent skill

`skills/yeti/SKILL.md` lets an agent such as Claude Code check the Yeti and
switch its outputs. It runs `yeti --json` for readings and `yeti --ac` or
`yeti --12v` for control, and only switches power when asked. To install it
for Claude Code:

```sh
ln -sf "$PWD/skills/yeti" ~/.claude/skills/yeti
```

## The API

This is **undocumented**, reverse-engineered by probing the device. Goal Zero
could change it in a firmware update.

Two generations are easy to confuse:

| | "Yeti X" (1500X, 3000X) | **"Yeti 6G"** (4000 Pro) |
|---|---|---|
| Endpoint | `GET /state` | `GET /status` |
| Schema | flat (`socPercent`, `wattsIn`) | nested (`batt.soc`, `batt.WNet`) |

This tool targets **6G**. On a 6G unit `/state` returns `404 Not Found`. Much of
the community material online (including the Home Assistant `goalzero`
integration) targets Yeti X and will not work here.

Verified endpoints on firmware 1.5.3, all unauthenticated `GET`s:

| Endpoint | Contents |
|---|---|
| `/status` | live battery, port and inverter state |
| `/sysinfo` | model, firmware, MAC |
| `/device` | serial, label, uptime, WiFi/BLE config |
| `/config` | charge profile, inverter V/Hz, display brightness |
| `/lifetime` | cumulative counters and fault tallies |
| `/ota` | firmware update state per internal node |

### Key `/status` fields

| Path | Meaning |
|---|---|
| `batt.soc` | state of charge, 0–100 |
| `batt.whRem` | watt-hours remaining |
| `batt.v` | pack voltage |
| `batt.WNet` / `WNetAvg` | net watts — **negative = discharging** |
| `batt.aNet` | net amps |
| `batt.mTtef` | minutes to empty (negative) or full (positive) |
| `batt.cyc` | charge cycles |
| `batt.cTmp` | battery temperature, °C |
| `batt.whIn` / `whOut` | lifetime watt-hours in / out |
| `ports.*.s` | port status: `0` off, non-zero active |
| `ports.*.w` | watts through that port |
| `wifiRssi` | WiFi signal, dBm |

Ports seen: `acOut`, `usbOut`, `v12Out`, `acIn`, `lvDcIn`, `hvDcIn`, `aux`.

### Gotchas

- **The unit does not answer ping.** ICMP sweeps miss it completely; discovery
  TCP connect-scans port 80 instead and confirms hits via `/sysinfo`.
- **`mTtef` is noisy at low draw**, reporting very large magnitudes that are not
  real forecasts. Values past ~100,000 minutes render as "effectively idle".
- **Port status codes are not just 0/1.** A 12V port under load reported `s: 4`.
  Treat any non-zero as on rather than ascribing meaning to the number.
- **No authentication.** Anyone on your LAN can read this, and the write
  endpoints are equally open.
- Every field is typed optional, because firmware versions differ in what they
  return.

### Output control

The dashboard and CLI send `PATCH /status` with just the selected output, e.g.
`{"ports":{"acOut":{"s":1}}}`. Commands use `1` for on and `0` for off.
Both read `/status` again to check the result. For scripts and agents, use
`yeti --json` for a snapshot and `yeti --host <ip> --ac on --json` to set
one output. The command skips a redundant write (`changed: false`) and exits
nonzero if it cannot confirm the requested state.

On firmware 1.5.3, `PUT /status` returns HTTP 200
but leaves the output unchanged.

## Why not Bluetooth?

The unit does advertise BLE (`/device` shows `iot.ble.m: 1`), but there is no
public documentation of its GATT protocol — working it out means sniffing HCI
logs off a phone. The HTTP API gives the same data and more, over a transport
that is trivial to poll. Use WiFi.

## Where this is headed

`--json` is the integration point for a macOS menu bar app. `src/api.ts` has no
CLI or terminal dependencies, so it can be imported directly by any wrapper.
