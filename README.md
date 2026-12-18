# yeti

Check and control a **Goal Zero Yeti** power station from your terminal: see
charge, draw and time to empty, and switch the AC and DC outputs.

![The yeti dashboard showing 96% charge, a 38 W draw, and net power and charge history](yeti-dashboard.png)

## Before you start

You need:

- **A Yeti 6G unit.** yeti has been tested on a Yeti 4000 Pro with firmware
  1.5.3. Older "Yeti X" units (1500X, 3000X) use a different API and do not
  work.
- **The Yeti on your Wi-Fi.** In the Goal Zero app, set up Anywhere Connect
  (also called cloud connect), not Direct Connect.
- **A computer on the same network.**
- **Node.js 22.6 or later.** Run `node --version` to check.

## Install

```sh
git clone https://github.com/toddmoy/yeti.git
cd yeti
ln -sf "$PWD/src/cli.ts" ~/.local/bin/yeti
```

The last line puts `yeti` on your `PATH`. If `~/.local/bin` is not on your
`PATH`, link into a folder that is. There is nothing to build: after
`git pull`, the new version runs at once.

To try it without installing, run `node src/cli.ts` from the repo folder.

## Check your Yeti

```sh
yeti
```

```
Yeti 4000 Pro  fw 1.5.3  @ 192.168.1.175

  [######################--] 91%   3634 Wh   53 V

  drawing 45 W  ·  empty in 3d 8h

  Out:  DC 45W
  In:   DC in (high) 0W

  battery 9°C   cycles 38   wifi -18 dBm
```

The first time, yeti scans your network for the Yeti and saves its address
in `~/.config/yeti/host`. Later runs use the saved address and scan again
only if the Yeti has moved.

## Open the live dashboard

```sh
yeti --tui
```

The dashboard updates every 5 seconds. It shows charge, draw, time to empty,
a power graph, a charge history graph, each port, and the unit's
temperatures. The charge history is saved, so it is still there next time
you open the dashboard. It keeps the last 24 hours.

| Key | Action |
|---|---|
| `q` | quit |
| `r` | refresh now |
| `space` | pause or resume updates |
| `d` | find the Yeti again, for example after it gets a new address |

**Click the AC or DC row** to switch that output on or off. Clicking does
nothing while the dashboard is paused, offline or scanning.

The layout fits the terminal. In a small window, the graphs shrink to
sparklines.

## Switch outputs from the command line

```sh
yeti --ac on
yeti --dc off
```

yeti checks the output first and does nothing if it is already in the
requested state. After a change, it reads the Yeti again to confirm it. If
it cannot confirm the change, it exits with code `1`.

> [!WARNING]
> Turning an output off cuts power to everything plugged into it.

## Use it from scripts

`yeti --json` prints one reading as JSON:

```json
{
  "host": "192.168.1.175",
  "model": "Yeti 4000 Pro",
  "socPercent": 91,
  "whRemaining": 3634,
  "wattsNet": -45,
  "minutesToEmptyOrFull": -4820,
  "ports": [
    { "key": "acOut", "label": "AC", "direction": "out", "on": false, "watts": 0 },
    { "key": "v12Out", "label": "DC", "direction": "out", "on": true, "watts": 45 }
  ],
  "ts": 1797606288
}
```

This is a shortened example. The full output also has volts, cycles,
temperatures, lifetime totals and every port.

- `wattsNet` is negative when the Yeti is powering devices and positive when
  it is charging.
- `minutesToEmptyOrFull` is negative for time to empty and positive for time
  to full.
- `ts` is the time of the reading, in Unix seconds.

Add `--json` to a switch command to get the result as JSON:

```sh
yeti --ac on --json
# {"host":"192.168.1.175","key":"acOut","on":true,"changed":true}
```

`changed` is `false` if the output was already in that state.

## Let an agent use it

The repo includes an agent skill, `skills/yeti/SKILL.md`. With it, an agent
such as Claude Code can answer questions like "Will the Yeti last
overnight?" and switch outputs when you ask it to.

To install the skill for Claude Code:

```sh
ln -sf "$PWD/skills/yeti" ~/.claude/skills/yeti
```

The skill only switches power when you ask for it. Questions about the Yeti
never change anything.

## All options

| Command | What it does |
|---|---|
| `yeti` | print a summary |
| `yeti --tui` | open the live dashboard |
| `yeti --ac on\|off` | switch the AC output |
| `yeti --dc on\|off` | switch the DC (12V) output |
| `yeti --json` | print a reading as JSON |
| `yeti --watch [secs]` | print a summary every few seconds (default 10) |
| `yeti --discover` | scan for the Yeti and save its address |
| `yeti --host <ip>` | use this address |
| `yeti --interval <secs>` | dashboard update interval (default 5) |
| `yeti --raw <endpoint>` | print one raw API response: `status`, `sysinfo`, `device`, `config`, `lifetime` or `ota` |

You can also set the address with the `YETI_HOST` environment variable.
`--host` takes priority over `YETI_HOST`, which takes priority over the
saved address.

Exit codes: `0` success, `1` the Yeti could not be reached or a switch
could not be confirmed, `2` bad arguments.

## Troubleshooting

**yeti can't find the Yeti.** Make sure the Yeti is on Wi-Fi (Anywhere
Connect) and your computer is on the same network. Then run
`yeti --discover`. If you know its address, from your router or the Goal
Zero app, use `yeti --host <ip>`. The Yeti does not answer `ping`, so a
failed ping does not mean it is offline.

**The time to empty looks wrong.** At very low draw, the Yeti reports huge
estimates. When that happens, yeti shows "effectively idle" instead.

**Anyone on my network can do this?** Yes. The Yeti's local API has no
password, so any device on your network can read it and switch its outputs.

## How it works

yeti uses the Yeti's local HTTP API. Goal Zero does not document this API,
so a firmware update could change it. For the endpoints, fields and quirks,
see [ctx/api.md](ctx/api.md). For design decisions, see
[ctx/design.md](ctx/design.md).

## License

MIT
