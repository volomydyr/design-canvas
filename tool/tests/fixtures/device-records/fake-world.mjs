/**
 * A scratch folder with stand-ins for every command the device layer runs (fake-bin.cjs), and a PATH that holds only them,
 * so a test never reaches a real simulator, emulator or window, and an unexpected command fails instead of running.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RECORDS = path.dirname(fileURLToPath(import.meta.url));
export const record = (name) => path.join(RECORDS, name);
const FAKE = path.join(RECORDS, "fake-bin.cjs");
const NAMES = ["xcrun", "adb", "emulator", "open", "pgrep", "ps", "plutil"];

export function fakeWorld() {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-device-"));
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  for (const name of NAMES) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "${name}" "$@"\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const env = { HOME: dir, PATH: bin, FAKE_DEVICE_DIR: dir };
  const world = {
    dir,
    bin,
    env,
    /** Replaces the answers; the call log and the counters start again. */
    script(rules) {
      writeFileSync(path.join(dir, "scenario.json"), JSON.stringify({ rules }));
      rmSync(path.join(dir, "calls.jsonl"), { force: true });
      rmSync(path.join(dir, "counts.json"), { force: true });
      return world;
    },
    /** Every call so far: `{ bin, args, env? }`. */
    calls() {
      const file = path.join(dir, "calls.jsonl");
      return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    },
    /** Every call as one line, `bin arg arg`, for compact comparisons. */
    lines() {
      return world.calls().map((one) => [one.bin, ...one.args].join(" "));
    },
    done() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return world.script([]);
}

/** The recorded `simctl list devices available --json`, with the named UDIDs set to Booted. */
export function simList(...booted) {
  const list = JSON.parse(readFileSync(record("simctl-list-devices.json"), "utf8"));
  for (const devices of Object.values(list.devices)) for (const one of devices) if (booted.includes(one.udid)) one.state = "Booted";
  return JSON.stringify(list);
}
