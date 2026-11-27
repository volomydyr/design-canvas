/**
 * Words under a decorative scroll edge are seen, words under an opaque bar are not: a scrolled phone page whose rows pass under a
 * floating top bar's soft edge (a backdrop blur with a tint that fades out, behind a floating Back button) shows those rows to a
 * person, softened, and the claims reader (`readClaims` in steps.mjs, shared by the capture, the preflight and the check) reads them
 * as seen. An opaque bar, a frosted bar that holds its own content, and the nearly opaque top of a fade still cover.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { readClaims } from "../steps.mjs";
import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const launch = async () => createRequire(path.join(SKILL, "package.json"))("playwright").chromium.launch();
const rows = (top) =>
  ["Account details", "Notifications", "Privacy and security"].map((row, at) => `<p style="position:absolute;top:${top + at * 30}px;left:24px;margin:0;font:17px sans-serif">${row}</p>`).join("");
const page = async (browser, body) => {
  const one = await browser.newPage({ viewport: { width: 402, height: 874 } });
  await one.setContent(`<!doctype html><body style="margin:0;background:#f2f2f2">${body}</body>`);
  return one;
};

test("rows under a soft scroll edge (a blur with a fading tint, nothing of its own) are seen; the edge's opaque top still covers", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const p = await page(
      browser,
      `<p style="position:absolute;top:8px;left:24px;margin:0">Under the top</p>${rows(75)}
<div style="position:fixed;top:0;left:0;right:0;height:140px;z-index:5;pointer-events:none;backdrop-filter:blur(6px);background:linear-gradient(to bottom, rgba(242,242,242,0.95), rgba(242,242,242,0))"></div>
<button style="position:fixed;top:60px;left:300px;z-index:6">Back</button>`,
    );
    const read = await readClaims(p, { claims: ["Account details", "Notifications", "Privacy and security", "Under the top"] });
    assert.deepEqual([...read.seen].sort(), ["Account details", "Notifications", "Privacy and security"]);
    assert.deepEqual([...read.covered], ["Under the top"], "where the tint is nearly opaque the words are hidden from a person too");
  } finally {
    await browser.close();
  }
});

test("rows under an opaque bar, or under a frosted bar that holds content of its own, are covered", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const browser = await launch();
  try {
    const opaque = await page(browser, `${rows(50)}<div style="position:fixed;top:0;left:0;right:0;height:140px;z-index:5;background:#fff"></div>`);
    assert.equal((await readClaims(opaque, { claims: ["Account details", "Notifications"] })).covered.size, 2);
    const frosted = await page(
      browser,
      `${rows(50)}<header style="position:fixed;top:0;left:0;right:0;height:140px;z-index:5;backdrop-filter:blur(20px);background:rgba(255,255,255,0.3)"><nav><a href="#">Settings</a></nav></header>`,
    );
    assert.equal((await readClaims(frosted, { claims: ["Account details", "Notifications"] })).covered.size, 2, "a bar that holds a link is a bar, not an edge");
  } finally {
    await browser.close();
  }
});

/* ------------------------------------------------------------------ a scroll step that moves nothing */

test("a scroll to a target already on the screen, or in a bar that never scrolls, fails: the frame would be the page as it opens", { skip: NO_SKILL_DEPS, timeout: 30_000 }, async () => {
  const { runSteps } = await import("../steps.mjs");
  const browser = await launch();
  try {
    const long = `<p>Top of the list</p><button>Edit profile</button><div style="height:2000px"></div><button>Delete account data</button><nav style="position:fixed;bottom:0;left:0;right:0;height:60px;background:#fff"><button>Save changes</button></nav>`;
    const p = await page(browser, long);
    await assert.rejects(() => runSteps(p, [{ scroll: "Edit profile" }]), /the scroll moved nothing: "Edit profile" was already on the screen.*Point the scroll at something below the first screen/);
    await assert.rejects(() => runSteps(p, [{ scroll: "Save changes" }]), /the scroll moved nothing: "Save changes"/);
    await runSteps(p, [{ scroll: "Delete account data" }]);
    assert.ok((await p.evaluate(() => window.scrollY)) > 1000, "a target below the first screen scrolls the page");
  } finally {
    await browser.close();
  }
});
