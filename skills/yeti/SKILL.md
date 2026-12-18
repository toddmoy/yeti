---
name: yeti
description: Check a Goal Zero Yeti power station or switch its AC and DC (12V) outputs. Use for Yeti runtime, charge, draw, time to empty or full, active ports, “will the Yeti last overnight?”, or requests to turn a Yeti output on or off.
---

# Yeti

Run `yeti --json` locally for a fresh snapshot. If the command isn't on PATH, use `~/.local/bin/yeti`. The Mac must be on the Yeti's network. If unavailable, say you couldn't get a live reading.

For a general check, lead with estimated runtime, then `socPercent` and net watts. Answer narrower questions directly.

- `wattsNet` negative means drawing power, positive means charging, zero means idle. Use the sign even with AC plugged in.
- Use the magnitude of `minutesToEmptyOrFull` for the estimate. Add it to `ts` (Unix seconds, so multiply minutes by 60) for the local day and time. No forecast if idle, missing data, or magnitude ≥100,000 minutes. Estimates assume the current load continues.
- In `ports`, distinguish `acOut` from `acIn`. Report `on` separately from `watts`: an enabled output can draw zero. Missing or `unknown` means unavailable.

## Switching outputs

Only change power when explicitly asked. A status question or a request for advice is read-only. If the output or desired state is unclear, ask. For an explicit toggle, derive the opposite state from the fresh reading.

Use the `host` from that snapshot and exactly one requested output and state per command. Pass the address as a quoted argument. Examples:

```sh
yeti --host "$host" --ac on --json
yeti --host "$host" --dc off --json
```

Each accepts `on` or `off`. Use only these commands for control. They check before writing and verify afterward. Report the returned `on` state; `changed: false` means it was already set. If the command fails, read the same host once with `yeti --host "$host" --json` and report what you can confirm. Don't repeat the write or switch to another device.
