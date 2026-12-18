# Design notes

Why yeti works the way it does. Read this before you change polling,
history, discovery or the dashboard layout.

## Runtime

- **Node 22.6+, no build step.** Node strips the TypeScript types when it
  runs, so `src/cli.ts` runs directly through its shebang. A symlink on
  `PATH` points at the working tree, so `git pull` or an edit takes effect
  at once.
- **No runtime dependencies.** The only dev dependencies are TypeScript and
  the Node types, for `npm run typecheck`.
- **`src/api.ts` has no CLI or terminal code.** Other tools, such as a menu
  bar app, can import it directly. `--json` is the other integration point.

## Finding the device

The host comes from, in order:

1. `--host`
2. `$YETI_HOST`
3. `~/.config/yeti/host`
4. a network scan, whose result is saved to `~/.config/yeti/host`

yeti checks the saved address on each run. If DHCP moved the unit, the check
fails and yeti scans again, so the cache fixes itself. In the dashboard, `d`
runs the same scan without a restart. It is ignored while an output is being
switched.

See [api.md](api.md) for why the scan uses TCP, not ping, and why it sweeps
twice.

## Polling and history

- **The dashboard polls every 5 seconds.** Watts change that fast. Charge
  changes much more slowly.
- **History is sampled once a minute** and saved to
  `~/.config/yeti/history.json`. So the charge graph covers hours, not
  minutes, and survives a restart. yeti keeps up to 24 hours.
- **A late response never overwrites a newer one.** Each poll has a token,
  and a reply that comes back after a newer poll started is dropped.
- **Gaps show as faint dots.** yeti does not interpolate across missing
  data, so a flat line always means real readings. A new history graph
  starts empty and fills in over time.

## Dashboard layout

- Graphs grow to fill the space above the footer.
- In a shorter terminal, the graphs become one-line sparklines. If space is
  tighter still, the sparklines disappear so the current readings stay
  visible.
- Below 80 columns, the ports and system panels stack. The layout works down
  to about 56 columns.
- If the device goes away, the view stays up, marks itself offline, and says
  how old the data is.
- Temperatures show in Fahrenheit.

## Output control

The project started read-only. Switching was added later, with these rules:

- **Only AC and DC can be switched.** These are the outputs people turn on
  and off. Other ports and destructive routes (factory reset, reboot) stay
  out of reach.
- **Clicks need a full press and release on the same row.** A stray click,
  or a press that drifts to another row, does nothing.
- **Controls are disabled while paused, offline or scanning,** and while
  another switch is in progress. Polling pauses during a switch so a stale
  reading cannot overwrite the result.
- **Off rows stay visible and dim** so that you can turn them back on.
- **Every switch is verified.** See [api.md](api.md#switching-outputs).
- **The labels are AC and DC.** The device calls the DC port `v12Out`. yeti
  says DC so that it pairs with AC (`--ac`, `--dc`).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | success |
| `1` | could not reach the device, or could not confirm a switch |
| `2` | bad arguments |

## Where this is headed

A macOS menu bar app that reads `yeti --json` or imports `src/api.ts`.
