/**
 * A question may belong to a device: every frame it makes lands on that device's tab, at that device's size.
 *
 *   node --test tool/tests/question-device.test.mjs
 *
 * What these tests prove:
 *   - A question with `device: "phone"` (or "tablet") gives that device to every frame it makes: its options and their states,
 *     its context screens and its Today frame. Without a `viewport` it takes the device's size: the canvas's declared one, else
 *     the size the explorer uses. A `viewport` it names wins.
 *   - The viewer files those frames under that device and nowhere else, so one question never makes a section of two devices.
 *   - A phone question's Today frame is its own, apart from a desktop question's on the same route.
 *   - The map check refuses an unknown device, and a viewport that is a tablet's or a phone's size on a question naming no
 *     device (it would be filed under Desktop), with the fix; an explicit "desktop" keeps such a size on the desktop.
 *   - A React Native project is unchanged: every frame is a phone frame at the canvas's size, and a tablet question is refused.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { DEFAULT_DEVICE, devicesOf } from "../../core/types.ts";
import { DEVICE_VIEWPORTS } from "../explore-pages.mjs";
import { mapProblems, mapText, roundFrames } from "../explore-map.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
function projectOf(dependencies) {
  const root = mkdtempSync(path.join(tmpdir(), "question-device-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "settings", private: true, dependencies }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://localhost:3100" }));
  return root;
}
const web = () => projectOf({ next: "15.0.0" });
const native = () => projectOf({ "react-native": "0.76.0", "expo-router": "4.0.0" });

const question = (extra = {}) => ({
  id: "notify",
  surface: "The Notification Settings",
  title: "How Are Alerts Chosen?",
  note: "Today every alert is one long list of switches",
  asked: "group the alerts so the list reads quickly",
  options: 2,
  plan: [{ answers: "Alerts grouped by what they are about" }, { answers: "One switch per channel, alerts inside" }],
  compare: true,
  standalone: true,
  today: { route: "/settings/notifications", expect: ["Notifications"] },
  context: [{ id: "settings-home", label: "Settings", route: "/settings", expect: ["Settings"], after: "start" }],
  reuse: [],
  allStates: true,
  states: [
    { id: "default", label: "Alerts Listed", new: true },
    { id: "muted", label: "All Muted", new: true },
  ],
  cases: [],
  ...extra,
});
const map = (...questions) => ({ canvas: "settings", title: "Settings", note: "How alerts are chosen", questions });
const options = (questionId) => [
  { question: questionId, id: "1-grouped", file: `design-canvas/project/explore/settings/${questionId}/1-grouped.tsx`, states: ["default", "muted"], fields: { label: "Grouped", note: "By topic" } },
  { question: questionId, id: "2-channels", file: `design-canvas/project/explore/settings/${questionId}/2-channels.tsx`, states: ["default", "muted"], fields: { label: "Channels", note: "By channel" } },
];
const framesOf = ({ explorations, reference }) => [...explorations.flatMap((one) => one.screens), ...reference.screens];

test("a phone question's frames all carry the phone, at the size the explorer uses when nothing else names one", () => {
  const one = map(question({ device: "phone" }));
  const round = roundFrames({ slug: "settings", map: one, built: one.questions, options: options("notify") });
  const frames = framesOf(round);
  assert.deepEqual(
    frames.map((frame) => frame.id),
    ["notify-settings-home", "notify-1-grouped", "notify-1-grouped-muted", "notify-2-channels", "notify-2-channels-muted", "notify-today"],
    "the context screen, every option and state, and the Today frame",
  );
  for (const frame of frames) {
    assert.equal(frame.device, "phone", `${frame.id} is a phone frame`);
    assert.deepEqual(frame.viewport, DEVICE_VIEWPORTS.phone, `${frame.id} at the phone's size`);
  }
});

test("a device question takes the canvas's declared size, and a viewport it names wins", () => {
  const declared = { phone: { w: 402, h: 874 }, tablet: { w: 768, h: 1024 } };
  const phone = map(question({ device: "phone" }));
  for (const frame of framesOf(roundFrames({ slug: "settings", map: phone, built: phone.questions, options: options("notify"), devices: declared })))
    assert.deepEqual(frame.viewport, declared.phone, `${frame.id} at the declared phone size`);
  const tablet = map(question({ device: "tablet" }));
  for (const frame of framesOf(roundFrames({ slug: "settings", map: tablet, built: tablet.questions, options: options("notify") }))) {
    assert.equal(frame.device, "tablet");
    assert.deepEqual(frame.viewport, DEVICE_VIEWPORTS.tablet, `${frame.id} at the tablet's size`);
  }
  const own = map(question({ device: "phone", viewport: { w: 430, h: 932 } }));
  for (const frame of framesOf(roundFrames({ slug: "settings", map: own, built: own.questions, options: options("notify"), devices: declared })))
    assert.deepEqual(frame.viewport, { w: 430, h: 932 }, `${frame.id} at the question's own size`);
});

test("the viewer files a phone question's frames on the Phone tab only, and a desktop question's on Desktop", () => {
  const both = map(question(), question({ id: "notify-phone", surface: "The Notification Settings on a Phone", device: "phone" }));
  const { explorations, reference } = roundFrames({ slug: "settings", map: both, built: both.questions, options: [...options("notify"), ...options("notify-phone")] });
  const declaration = { title: "Settings", viewport: { w: 1440, h: 900 }, flows: [reference], explorations };
  assert.deepEqual(devicesOf(declaration), ["desktop", "phone"]);
  /* The viewer's device filter (onDevice in core/canvas-view.tsx): a frame is shown on its own device. */
  const on = (device) => explorations.map((one) => ({ id: one.id, screens: one.screens.filter((screen) => (screen.device ?? DEFAULT_DEVICE) === device) })).filter((one) => one.screens.length > 0);
  assert.deepEqual(on("phone").map((one) => one.id), ["notify-phone"]);
  assert.deepEqual(on("desktop").map((one) => one.id), ["notify"]);
  for (const one of explorations) assert.equal(new Set(one.screens.map((screen) => screen.device ?? DEFAULT_DEVICE)).size, 1, `${one.id} holds one device`);
  /* Each question's switch shows its own Today, on its own device. */
  assert.deepEqual(explorations.map((one) => one.original), ["notify-today", "notify-phone-today"]);
  assert.deepEqual(
    reference.screens.map((screen) => [screen.id, screen.device ?? DEFAULT_DEVICE, screen.viewport ?? null]),
    [
      ["notify-today", "desktop", null],
      ["notify-phone-today", "phone", DEVICE_VIEWPORTS.phone],
    ],
  );
});

test("the map check refuses an unknown device and a device's size on a question naming no device", () => {
  const root = web();
  const check = (extra, more = {}) => mapProblems(map(question(extra)), { root, slug: "settings", ...more }).join("\n");
  assert.equal(check({ device: "phone" }), "");
  assert.equal(check({ device: "tablet", viewport: { w: 768, h: 1024 } }), "");
  assert.match(check({ device: "watch" }), /"device" is "tablet" or "phone", the tab the question's frames are filed under \(a question with no device is a desktop question\)/);
  assert.match(check({ viewport: { w: 402, h: 874 } }), /"viewport" 402 by 874 is a phone's size, but the question names no device, so its frames would be filed under Desktop: add "device": "phone"/);
  assert.match(check({ viewport: { w: 390, h: 844 } }), /add "device": "phone"/);
  assert.match(check({ viewport: { w: 1024, h: 768 } }), /is a tablet's size.*add "device": "tablet"/);
  /* A size this project's canvases declare for a device counts too. */
  assert.match(check({ viewport: { w: 375, h: 812 } }, { devices: { phone: { w: 375, h: 812 } } }), /add "device": "phone"/);
  assert.equal(check({ viewport: { w: 375, h: 812 } }), "", "not a device's size here");
  assert.equal(check({ viewport: { w: 480, h: 600 } }), "", "a desktop surface's own size");
  assert.equal(check({ device: "desktop", viewport: { w: 390, h: 844 } }), "", "an explicit desktop keeps it on the desktop");
});

test("the plan in chat says which device a question is drawn on", () => {
  assert.match(mapText(map(question({ device: "phone" }))), /On the phone, at 390 by 844/);
  assert.doesNotMatch(mapText(map(question())), /On the /);
});

test("a React Native project is unchanged: every frame a phone frame at the canvas's size; a tablet question is refused", () => {
  const root = native();
  const plain = map(question());
  const frames = framesOf(roundFrames({ slug: "settings", map: plain, built: plain.questions, options: options("notify"), native: true }));
  for (const frame of frames) {
    assert.equal(frame.device, "phone", `${frame.id} is a phone frame`);
    assert.equal(frame.viewport, undefined, `${frame.id} takes the canvas's size`);
  }
  const named = map(question({ device: "phone" }));
  assert.deepEqual(framesOf(roundFrames({ slug: "settings", map: named, built: named.questions, options: options("notify"), native: true })), frames, "naming the phone changes nothing");
  assert.deepEqual(mapProblems(plain, { root, slug: "settings" }), []);
  assert.deepEqual(mapProblems(map(question({ viewport: { w: 402, h: 874 } })), { root, slug: "settings" }), [], "every frame is a phone's already");
  assert.match(mapProblems(map(question({ device: "tablet" })), { root, slug: "settings" }).join("\n"), /a React Native app is photographed in the iPhone simulator, so its questions are phone questions: take "device" out/);
});
