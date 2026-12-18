# The Yeti 6G local API

Notes on the HTTP API that yeti talks to. Use them when you change
`src/api.ts` or debug a reading that looks wrong.

The API is **undocumented**. We found it by probing a Yeti 4000 Pro on
firmware 1.5.3. Goal Zero can change it in any firmware update.

## Two generations

Two generations of the API are easy to confuse:

| | "Yeti X" (1500X, 3000X) | **"Yeti 6G"** (4000 Pro) |
|---|---|---|
| Endpoint | `GET /state` | `GET /status` |
| Schema | flat (`socPercent`, `wattsIn`) | nested (`batt.soc`, `batt.WNet`) |

yeti targets **6G**. On a 6G unit, `/state` returns `404 Not Found`. Much of
the community material online targets Yeti X and does not work on 6G. This
includes the Home Assistant `goalzero` integration.

## Endpoints

All endpoints are unauthenticated `GET`s, verified on firmware 1.5.3:

| Endpoint | Contents |
|---|---|
| `/status` | live battery, port and inverter state |
| `/sysinfo` | model, firmware, MAC |
| `/device` | serial, label, uptime, Wi-Fi and BLE config |
| `/config` | charge profile, inverter V/Hz, display brightness |
| `/lifetime` | cumulative counters and fault tallies |
| `/ota` | firmware update state per internal node |

`yeti --raw <endpoint>` prints any of them verbatim.

## Key `/status` fields

| Path | Meaning |
|---|---|
| `batt.soc` | state of charge, 0–100 |
| `batt.whRem` | watt-hours remaining |
| `batt.v` | pack voltage |
| `batt.WNet` / `WNetAvg` | net watts. **Negative means discharging.** |
| `batt.aNet` | net amps |
| `batt.mTtef` | minutes to empty (negative) or full (positive) |
| `batt.cyc` | charge cycles |
| `batt.cTmp` | battery temperature, °C |
| `batt.whIn` / `whOut` | lifetime watt-hours in and out |
| `ports.*.s` | port status: `0` is off, non-zero is active |
| `ports.*.w` | watts through that port |
| `wifiRssi` | Wi-Fi signal, dBm |

Ports seen: `acOut`, `usbOut`, `v12Out`, `acIn`, `lvDcIn`, `hvDcIn`, `aux`.
yeti shows `v12Out` as **DC**, so that it pairs with **AC**.

## Switching outputs

To switch an output, send `PATCH /status` with only that output:

```json
{"ports":{"acOut":{"s":1}}}
```

Use `1` for on and `0` for off. The values that `/status` reports back
(such as `4`) are status codes, not commands. Do not send them.

On firmware 1.5.3, `PUT /status` returns HTTP 200 but does not change the
output. Use `PATCH`.

The hardware can take a moment to settle after the write returns. The CLI
and the dashboard read `/status` again after 300, 700 and 1500 ms, and
report failure if the new state never shows. The CLI also reads first and
skips the write if the output is already in the requested state
(`changed: false`).

An output that reports `s: 0` but still shows watts is not treated as
off.

## Gotchas

- **The unit does not answer ping.** ICMP sweeps miss it. Discovery does a
  TCP connect scan of port 80, then confirms each hit with `/sysinfo`.
- **The unit drops probes under load.** When many connections arrive at
  once, it sometimes ignores some. The scan sweeps each local /24 twice. The
  second pass is gentler and only probes hosts that stayed silent.
- **`mTtef` is noisy at low draw.** It reports very large values that are
  not real forecasts. yeti treats values over about 100,000 minutes as idle.
- **Port status codes are not just 0 and 1.** A loaded 12V port reported
  `s: 4`. On read, treat any non-zero value as on.
- **No authentication.** Anyone on your network can read the unit and
  switch its outputs.
- **Fields vary by firmware.** Every field in the types is optional.

## Why not Bluetooth?

The unit advertises BLE (`/device` shows `iot.ble.m: 1`), but its GATT
protocol has no public documentation. Working it out means sniffing HCI logs
from a phone. The HTTP API gives the same data and more, and it is easy to
poll. Use Wi-Fi.
