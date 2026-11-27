/**
 * The check's closing note for a "scrolled" frame that came out the same picture as the unscrolled frame of its page: it names the
 * frame with the extra steps and the remedy, beside the "look the same" failure the check already prints for any two such frames.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fewerStepTwins } from "../check-canvas.mjs";

test("a frame with more steps and the same picture as its page's frame is named, with what to point its steps at", () => {
  const screens = [
    { id: "profile", route: "/profile", device: "iphone-17-pro" },
    { id: "profile-scrolled", route: "/profile", device: "iphone-17-pro", steps: [{ scroll: "Save changes" }] },
    { id: "profile-tablet", route: "/profile", device: "ipad", steps: [{ scroll: "Save changes" }] },
  ];
  const notes = fewerStepTwins([["profile", "profile-scrolled"], ["profile-tablet", "profile"]], screens);
  assert.deepEqual(notes.length, 1);
  assert.match(notes[0], /^profile-scrolled shows the same picture as profile, the same page with fewer steps: .*a scroll at something below the first screen/);
});

test("a frame that repeats another on purpose, or one of another route, gets no note", () => {
  const screens = [
    { id: "home", route: "/home" },
    { id: "home-again", route: "/home", steps: [{ waitFor: "Home" }], repeats: "home" },
    { id: "about", route: "/about", steps: [{ scroll: "Team" }] },
  ];
  assert.deepEqual(fewerStepTwins([["home", "home-again"], ["home", "about"]], screens), []);
});
