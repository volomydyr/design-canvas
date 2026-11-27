/**
 * Tests for `capture-breaker.mjs` (the capture's early stop on one cause) and `unmatchedRuleLines` in `network.mjs` (a rule that
 * matched nothing in a whole run). Pure, no browser:
 *
 *   node --test tool/tests/capture-breaker.test.mjs
 *
 * The same rules on real pages, through the capture itself, are `capture-same-cause.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CAUSE_PREFIX, DEV_ONLY_PREFIX, ONE_CAUSE_EXIT, STEPS_NO_CHANGE, causeLine, createBreaker, devOnlyLine, meetsCause, oneCauseOf, otherServer } from "../capture-breaker.mjs";
import { unmatchedRuleLines } from "../network.mjs";

const READY = [{ waitFor: "css=[data-testid=shutter]", seconds: 120 }];
const steps = (...more) => [...READY, ...more];
const fail = (id, extra = {}) => ({ id, step: 1, kind: "missing", label: 'step 1 (waitFor "css=[data-testid=shutter]" for up to 120s)', message: 'step 1 (waitFor "css=[data-testid=shutter]" for up to 120s): no visible control within 120s', picture: `/p/rounds/c/failed/${id}.webp`, ...extra });

test("the exit code is the agreed one", () => {
  assert.equal(ONE_CAUSE_EXIT, 5);
  assert.equal(STEPS_NO_CHANGE, "steps-no-change");
});

test("three final failures of one page at the same step trip it, and its other frames at that step are blocked", () => {
  const breaker = createBreaker();
  assert.deepEqual(breaker.fail("/camera", steps({ click: "Take" }), fail("a")), { tripped: null, suspended: null });
  assert.deepEqual(breaker.fail("/camera", steps({ click: "Retake" }), fail("b")), { tripped: null, suspended: null });
  const third = breaker.fail("/camera", steps(), fail("c"));
  assert.equal(third.tripped?.page, "/camera");
  assert.equal(breaker.tripped().length, 1);
  /* Any frame of that page whose steps reach the same first step is blocked; one with other steps, or on another page, is not. */
  assert.ok(breaker.blocking("/camera", steps({ click: "Zoom" })));
  assert.equal(breaker.blocking("/camera", [{ click: "Open" }]), null);
  assert.equal(breaker.blocking("/camera", []), null);
  assert.equal(breaker.blocking("/gallery", steps()), null);
});

test("a frame of the page that got past the step clears the cause for good", () => {
  const breaker = createBreaker();
  breaker.pass("/camera", steps({ click: "Take" }));
  for (const id of ["a", "b", "c", "d"]) assert.deepEqual(breaker.fail("/camera", steps(), fail(id)), { tripped: null, suspended: null });
  assert.equal(breaker.tripped().length, 0);
  /* Got through step 1 and failed at step 2: step 1 is passed, so failures at step 1 never trip. */
  const later = createBreaker();
  later.pass("/camera", steps({ click: "Take" }), 1);
  for (const id of ["a", "b", "c"]) later.fail("/camera", steps(), fail(id));
  assert.equal(later.tripped().length, 0);
});

test("failures of another kind, or at another step, are other causes", () => {
  const breaker = createBreaker();
  breaker.fail("/camera", steps(), fail("a"));
  breaker.fail("/camera", steps(), fail("b", { kind: "ambiguous" }));
  breaker.fail("/camera", [{ click: "Other" }], fail("c"));
  assert.equal(breaker.tripped().length, 0);
});

test("failures that are not final hold the page back for the second pass, where one final failure trips it", () => {
  const breaker = createBreaker();
  breaker.fail("/camera", steps(), fail("a", { final: false }));
  breaker.fail("/camera", steps(), fail("b", { final: false }));
  const third = breaker.fail("/camera", steps(), fail("c", { final: false }));
  assert.equal(third.tripped, null);
  assert.equal(third.suspended?.page, "/camera");
  /* Held back in the first pass, taken in the second, where the cause is settled. */
  assert.ok(breaker.blocking("/camera", steps(), { secondPass: false }));
  assert.equal(breaker.blocking("/camera", steps(), { secondPass: true }), null);
  /* The first frame failing again alone is final: the cause trips, keeping one entry for that frame. */
  const again = breaker.fail("/camera", steps(), fail("a", { final: true }));
  assert.equal(again.tripped?.page, "/camera");
  assert.equal(again.tripped.failed.size, 3);
  assert.ok(breaker.blocking("/camera", steps(), { secondPass: true }));
});

test("a held-back page whose frame passes alone is cleared, and its frames are taken", () => {
  const breaker = createBreaker();
  for (const id of ["a", "b", "c"]) breaker.fail("/camera", steps(), fail(id, { final: false }));
  breaker.pass("/camera", steps());
  assert.equal(breaker.blocking("/camera", steps()), null);
  assert.deepEqual(breaker.fail("/camera", steps(), fail("d")), { tripped: null, suspended: null });
  assert.equal(breaker.tripped().length, 0);
});

test("a frame whose steps changed nothing meets the cause only with exactly those steps", () => {
  const cause = { step: 2, kind: STEPS_NO_CHANGE, prefix: JSON.stringify([{ click: "A" }, { click: "B" }]) };
  assert.equal(meetsCause(cause, [{ click: "A" }, { click: "B" }]), true);
  assert.equal(meetsCause(cause, [{ click: "A" }, { click: "B" }, { click: "C" }]), false);
  const missing = { step: 1, kind: "missing", prefix: JSON.stringify([{ click: "A" }]) };
  assert.equal(meetsCause(missing, [{ click: "A" }, { click: "C" }]), true);
});

test("the cause line names the page, the step, the cause once, the failed picture and what was skipped", () => {
  const breaker = createBreaker();
  for (const id of ["a", "b", "c"]) breaker.fail("http://localhost:3055/camera", steps(), fail(id));
  const [cause] = breaker.tripped();
  cause.skipped.push("d", "e");
  const line = causeLine(cause, { route: "/camera", relative: (file) => file.replace("/p/", "") });
  assert.ok(line.startsWith(CAUSE_PREFIX), line);
  assert.match(line, /3 frame\(s\) of \/camera failed at step 1 \(waitFor/);
  assert.match(line, /: no visible control within 120s\. What the page showed is in rounds\/c\/failed\/a\.webp\./);
  assert.equal(line.split("step 1 (").length, 2, "the step label is said once");
  assert.match(line, /2 more frame\(s\) of that page were not taken and are not recorded as failed \(d, e\)/);
  assert.doesNotMatch(line, /\n|—|–/);
});

test("the dev-only line and the cause are read back from the capture's output", () => {
  const dev = devOnlyLine({ route: "/camera", label: "step 1 (waitFor x)", appUrl: "http://localhost:3000", base: "http://localhost:3055" });
  assert.ok(dev.startsWith(DEV_ONLY_PREFIX));
  assert.match(dev, /"captureFrom": "dev"/);
  const output = `ok  a\n\n${CAUSE_PREFIX}3 frame(s) of /camera failed\n  ${dev}\n`;
  assert.deepEqual(oneCauseOf(output), { cause: `${CAUSE_PREFIX}3 frame(s) of /camera failed`, devOnly: dev });
  assert.deepEqual(oneCauseOf("ok  a\n"), { cause: null, devOnly: null });
});

test("another server is another port, or another host that is not this machine", () => {
  assert.equal(otherServer("http://localhost:3055", "http://localhost:3000"), true);
  assert.equal(otherServer("http://127.0.0.1:3000", "http://localhost:3000/"), false);
  assert.equal(otherServer("http://localhost:3000", "http://localhost:3000"), false);
  assert.equal(otherServer("https://staging.example.test", "https://app.example.test"), true);
  assert.equal(otherServer("not a url", "http://localhost:3000"), false);
});

test("a rule that matched nothing says why a name without a slash missed an address, and how to write it", () => {
  const [canvasLine, screenLine, addressLine] = unmatchedRuleLines(
    [
      { kind: "answer", op: "chunks_upload", scope: "canvas" },
      { kind: "hold", op: "TaskList", scope: "screen", frames: ["a", "b", "c", "d"] },
      { kind: "fail", op: "/api/trips", scope: "canvas" },
    ],
    { addresses: ["GET /index", "POST /api/chunks_upload"] },
  );
  assert.match(canvasLine, /^the canvas's rule \{ answer: "chunks_upload" \} matched no request in this run: a value without "\/" is read as a GraphQL operation name/);
  assert.match(canvasLine, /The pages sent POST \/api\/chunks_upload: to match that address, write the rule with a "\/", as \{ answer: "\/chunks_upload" \}/);
  assert.match(screenLine, /^a, b, c and 1 more: the rule \{ hold: "TaskList" \} matched no request/);
  assert.match(screenLine, /write it with a "\/", as \{ hold: "\/TaskList" \}/);
  assert.match(addressLine, /no fetch or XHR address contained "\/api\/trips"/);
});
