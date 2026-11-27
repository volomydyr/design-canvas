/**
 * A stand-in for xcrun, adb, emulator, open, pgrep, ps and plutil in the device tests. A tiny shell wrapper per name runs it
 * as `node fake-bin.cjs <name> <args...>`. It appends each call (its name, its argument list and any SIMCTL_CHILD_ variables)
 * to calls.jsonl in FAKE_DEVICE_DIR and answers from scenario.json there: the first rule whose name and arguments match, with
 * "*" matching any one argument and `prefix: true` matching the leading arguments only. A rule with `times` answers that many
 * calls, then the next matching rule answers. No rule: exit 0 and print nothing.
 *
 * Rule: { bin, args, prefix?, times?, stdout?, stdoutFile?, stderr?, code?, copy?: { from, toArg }, delayMs? }
 *   copy writes the file `from` to the path in argument `toArg` (a negative index counts from the end), as a screenshot would.
 */
const fs = require("node:fs");
const path = require("node:path");

const [, , name, ...args] = process.argv;
const dir = process.env.FAKE_DEVICE_DIR;
const scenario = JSON.parse(fs.readFileSync(path.join(dir, "scenario.json"), "utf8"));
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("SIMCTL_CHILD_")));
fs.appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify({ bin: name, args, ...(Object.keys(childEnv).length ? { env: childEnv } : {}) })}\n`);

const countsFile = path.join(dir, "counts.json");
const counts = fs.existsSync(countsFile) ? JSON.parse(fs.readFileSync(countsFile, "utf8")) : {};
const matches = (rule) =>
  rule.bin === name &&
  (rule.prefix ? rule.args.length <= args.length : rule.args.length === args.length) &&
  rule.args.every((one, at) => one === "*" || one === args[at]);
let chosen = null;
(scenario.rules ?? []).forEach((rule, at) => {
  if (chosen || !matches(rule)) return;
  const used = counts[at] ?? 0;
  if (rule.times !== undefined && used >= rule.times) return;
  counts[at] = used + 1;
  chosen = rule;
});
fs.writeFileSync(countsFile, JSON.stringify(counts));
if (!chosen) process.exit(0);
/* A slow answer: the command waits before it prints, as a loaded emulator does. */
if (chosen.delayMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, chosen.delayMs);
if (chosen.copy) fs.copyFileSync(chosen.copy.from, args.at(chosen.copy.toArg));
if (chosen.stdoutFile) process.stdout.write(fs.readFileSync(chosen.stdoutFile));
else if (chosen.stdout !== undefined) process.stdout.write(chosen.stdout);
if (chosen.stderr) process.stderr.write(chosen.stderr);
process.exitCode = chosen.code ?? 0;
