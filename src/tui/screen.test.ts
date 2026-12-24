import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import { test } from "node:test";
import { CSI, PALETTE, fg } from "./draw.ts";
import { renderScreen, type ScreenState } from "./screen.ts";

function state(cols: number, wattsNet = -45): ScreenState {
  return {
    cols, rows: 32, host: "fixture", pollSeconds: 5, paused: false,
    history: [], live: [],
    snapshot: {
      host: "fixture", ts: 1_798_000_000, socPercent: 91,
      whRemaining: 3640, volts: 53, wattsNet, wattsNetAvg: wattsNet,
      minutesToEmptyOrFull: wattsNet > 0 ? 120 : -4820,
      charging: wattsNet > 0, ports: [],
    },
  };
}

// Cover compact/full cards and each remainder in the three-way width split.
for (const cols of [56, 57, 58, 62, 63, 64, 80, 81, 82, 120]) {
  for (const [watts, estimate, power] of [
    [-45, "Empty in", "Draw"], [45, "Full in", "Input"], [0, "Estimate", "Net"],
  ] as const) {
    test(`${cols} columns, ${estimate}: battery first; emphasis stays with estimate`, () => {
      const lines = renderScreen(state(cols, watts)).split("\n");
      const header = stripVTControlCharacters(lines[2]!);
      const titles = [...header.matchAll(/╭─? ([^─]+) ─/g)].map(m => m[1]);
      assert.deepEqual(titles, [cols - 1 < 62 ? "Batt" : "Battery", estimate, power]);

      const sizes = [Math.floor((cols - 2) / 3), Math.floor((cols - 1) / 3), Math.floor((cols - 3) / 3)];
      const starts = [...header.matchAll(/╭/g)].map(m => m.index);
      assert.deepEqual(starts, [0, sizes[0]! + 1, sizes[0]! + sizes[1]! + 2]);
      assert.equal(header.length, cols - 1);

      // Only the estimate's heading and reading are accented; borders stay faint.
      assert.equal(lines[2]!.split(`${fg(PALETTE.faint)}╭`).length - 1, 3);
      assert.ok(lines[2]!.includes(`${fg(PALETTE.accent)} ${estimate} `));
      const reading = lines[4]!;
      const accent = fg(PALETTE.accent);
      assert.ok(reading.indexOf("91%") < reading.indexOf(accent));
      assert.ok(reading.indexOf(accent) < reading.indexOf(`${Math.abs(watts)} W`));
      assert.equal(reading.split(accent).length - 1, 1);
      assert.ok(!reading.includes(`${CSI}7m`));
    });
  }
}
