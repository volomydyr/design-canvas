/**
 * The paths a person takes through the comments, on the navigation lab (nav-lab.mjs), every rule of nav-harness.mjs checked after
 * every action: opening, walking forward to the end and back, approving some and taking one back, Dismiss with new words,
 * answering a question, switching tab and device mid-walk, a refresh mid-walk, pins pressed by hand between the bar's steps,
 * Escape, the X, Comment mode on and off, a new comment drawn while a box is open with another comment read beside it and copied
 * from; the Design System canvas with its Cleanup tab; and the bar following a comment opened by hand, by its pin or its area.
 *
 *   NAV_OUT       a folder for each path's record (person-<name>.json); none when unset
 *   NAV_PICTURES  a folder for the pictures of what the paths show; none when unset
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/nav-person.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { browserSkip } from "./browser-port.mjs";
import { pressablePins, until, withNavLab, withPerson } from "./nav-harness.mjs";

const out = process.env.NAV_OUT ? path.resolve(process.env.NAV_OUT) : null;
const pictures = process.env.NAV_PICTURES ? path.resolve(process.env.NAV_PICTURES) : null;
const keep = (name, person, extra = {}) => {
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `person-${name}.json`), `${JSON.stringify({ actions: person.actions, violations: person.violations, findings: person.findings, ...extra }, null, 1)}\n`);
};
const picture = async (person, name) => {
  if (!pictures) return;
  mkdirSync(pictures, { recursive: true });
  await person.page.screenshot({ path: path.join(pictures, `${name}.png`) });
};
const report = (person) => person.violations.map((one) => `  step ${one.step} (${one.action.type}): rule ${one.rule}, ${one.words}`).join("\n");
const comments = (snap) => snap.row?.kind === "comments";

test("the obvious paths on the sample canvas keep every rule", { skip: browserSkip, timeout: 30 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* Open the first one, walk forward through every comment into the changed screens, then back to 1 and once more. */
      await p.act({ type: "label" });
      assert.ok(await until(p, { type: "next" }, (s) => !comments(s), 60), "Next leaves the comments after the last one");
      assert.ok(await until(p, { type: "prev" }, (s) => comments(s) && s.row.k === 1, 60), "Previous comes back to 1");
      await p.act({ type: "prev" });
      /* Approve some: back to the comments, Approve & Next three times, a plain Approve, then the arrow back and Undo Approve. */
      await p.act({ type: "switchKind", kind: "comments" });
      for (let i = 0; i < 3; i += 1) if (p.last.buttons.includes("Approve & Next")) await p.act({ type: "approveNext" });
      await p.act({ type: "next" });
      if (p.last.buttons.includes("Approve")) await p.act({ type: "approve" });
      await p.act({ type: "label" });
      if (p.last.buttons.includes("Undo Approve")) await p.act({ type: "undoApprove" });
      /* Dismiss with words, then answer a question. */
      if (await until(p, { type: "next" }, (s) => comments(s) && s.buttons.includes("Dismiss"), 40)) {
        await p.act({ type: "dismiss", words: "Still too tight on the left" });
        await p.act({ type: "sendWords", words: "Still too tight on the left" });
      }
      if (await until(p, { type: "next" }, (s) => comments(s) && s.reply, 40)) await p.act({ type: "answer", words: "Use the shorter one", option: p.last.options > 0 ? 1 : null });
      /* Tabs and devices mid-walk. */
      await p.act({ type: "next" });
      await p.act({ type: "tab", name: "User Flows" });
      await p.act({ type: "next" });
      await p.act({ type: "device", name: "phone" });
      await p.act({ type: "next" });
      await p.act({ type: "device", name: "desktop" });
      await p.act({ type: "tab", name: "Exploration" });
      await p.act({ type: "next" });
      /* A refresh mid-walk. */
      await p.act({ type: "next" });
      await p.act({ type: "refresh" });
      await p.act({ type: "label" });
      await p.act({ type: "next" });
      /* Pins by hand between the bar's steps. */
      for (let i = 0; i < 3; i += 1) {
        const pin = pressablePins(p).find((one) => one.id !== p.last.open);
        if (pin) await p.act({ type: "pin", id: pin.id });
        await p.act({ type: i % 2 ? "prev" : "next" });
      }
      /* Escape, then the X. */
      await p.act({ type: "label" });
      await p.act({ type: "escape" });
      await p.act({ type: "label" });
      await p.act({ type: "closeX" });
      /* Comment mode on and off, then a new comment drawn while a box is open. */
      await p.act({ type: "commentMode" });
      await p.act({ type: "commentMode" });
      await p.act({ type: "label" });
      await p.act({ type: "commentMode" });
      for (const fx of [0.3, 0.5, 0.2, 0.6]) if (await p.act({ type: "draw", fx, fy: 0.4 })) break;
      if (p.last.drafts) {
        await picture(p, "new-note-while-box-open");
        /* Another comment read beside the draft, copied from, closed by Escape, then another, kept through Save. */
        const others = pressablePins(p);
        if (others[0]) {
          await p.act({ type: "pin", id: others[0].id });
          await p.act({ type: "copy" });
          await p.act({ type: "escape" });
        }
        const area = p.last.pins.find((one) => one.shown && !one.leaving && one.area && one.top);
        if (area) await p.act({ type: "area", id: area.id });
        await p.act({ type: "saveDraft", words: "Make this label shorter" });
        await picture(p, "new-note-saved");
      }
      await p.act({ type: "commentMode" });
      await p.act({ type: "next" });
    });
    keep("sample", person);
    assert.equal(person.violations.length, 0, `rules broken:\n${report(person)}`);
  });
});

test("the Design System canvas, its Cleanup tab and every device keep every rule", { skip: browserSkip, timeout: 20 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const person = await withPerson({ browser, fresh, slug: "design-system", viewport: { width: 1280, height: 720 } }, async (p) => {
      await p.act({ type: "label" });
      for (let i = 0; i < 4; i += 1) await p.act({ type: "next" });
      await p.act({ type: "tab", name: "Cleanup" });
      await p.act({ type: "next" });
      await p.act({ type: "device", name: "tablet" });
      await p.act({ type: "next" });
      await p.act({ type: "device", name: "phone" });
      await p.act({ type: "prev" });
      await p.act({ type: "device", name: "desktop" });
      for (let i = 0; i < 3; i += 1) if (p.last.buttons.includes("Approve & Next")) await p.act({ type: "approveNext" });
      await until(p, { type: "next" }, (s) => comments(s) && s.row.k === s.row.n, 20);
      if (p.last.buttons.includes("Approve & Next")) await p.act({ type: "approveNext" });
      await p.act({ type: "refresh" });
      await p.act({ type: "label" });
      const pin = pressablePins(p).find((one) => one.id !== p.last.open);
      if (pin) await p.act({ type: "pin", id: pin.id });
      await p.act({ type: "next" });
    });
    keep("design-system", person);
    assert.equal(person.violations.length, 0, `rules broken:\n${report(person)}`);
  });
});

test("the bar follows a comment opened by hand, by its pin or its area: Next, Previous and Approve & Next go on from it", { skip: browserSkip, timeout: 20 * 60_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    const seen = {};
    const person = await withPerson({ browser, fresh }, async (p) => {
      /* A worked comment with nothing to answer, so its box offers Approve & Next, in view beside the open one. */
      let barBefore = null;
      const byHand = async (how = "pin", tone = "plain") => {
        await p.act({ type: "label" });
        /* An area is pressable only while no box is open on its screen (the open box's neighbors keep their pins only): the box
           the label opened is closed first, which leaves the bar where it is. */
        if (how === "area" && p.last.open) await p.act({ type: "escape" });
        barBefore = p.last.row?.words ?? null;
        const notes = p.file();
        const fits = new Set(
          notes
            .filter((one) => (tone === "red" ? !one.consumedAt && !one.question && !one.walkKeptAt : one.consumedAt && !one.approvedAt && !one.answer?.options?.length && !one.question))
            .map((one) => one.id),
        );
        /* From the records: a comment of this tone that the canvas draws on the view in view, numbered inside the list (any but
           its first and last) for a plain one, after it for a red one. Pressable once no bar or box covers its middle. */
        /* For a press on an area: one no other comment's area or pin overlaps, so the point pressed is this comment's alone (where
           areas overlap, the topmost drawn one opens). */
        const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        const alone = (one) =>
          p.last.pins.every((other) => other.id === one.id || !other.shown || other.leaving || ((!other.area || !meets(one.area, other.area)) && (!other.rect || !meets(one.area, other.rect))));
        const wanted = (one) =>
          one.id !== p.last.open && fits.has(one.id) && (tone === "red" ? one.n > p.last.row.n : one.n > 1 && one.n < p.last.row.n) && (how === "pin" || (one.area && alone(one)));
        const drawn = () => p.last.pins.filter((one) => one.shown && !one.leaving && one.rect && wanted(one)).sort((a, b) => b.n - a.n);
        const candidate = () => pressablePins(p).filter(wanted).sort((a, b) => b.n - a.n)[0];
        /* Zoomed out until one is in view, as a person would look around. */
        for (let i = 0; i < 4 && !candidate(); i += 1) await p.act({ type: "zoomOut" });
        /* Drawn but under a bar or the open box: the canvas moved to bring it to the middle, as a person would drag it there. */
        for (let i = 0; i < 2 && !candidate() && drawn().length > 0; i += 1) {
          const { rect } = drawn()[0];
          await p.act({ type: "pan", dx: Math.round(rect.x + rect.w / 2 - p.last.window.w / 2), dy: Math.round(rect.y + rect.h / 2 - p.last.window.h / 2) });
        }
        /* None on this view (Exploration holds only the list's last plain one): another view, as a person would switch to it. */
        for (const name of ["Grouped Screens", "User Flows", "Exploration"]) {
          if (candidate()) break;
          await p.act({ type: "tab", name });
          for (let i = 0; i < 4 && !candidate(); i += 1) await p.act({ type: "zoomOut" });
        }
        const pin = candidate();
        if (!pin) {
          /* What the view holds, to settle from the records which comment could have been pressed. */
          const byId = new Map(notes.map((one) => [one.id, one]));
          const state = (one) => {
            const note = byId.get(one.id);
            if (!note) return "unknown";
            return note.approvedAt ? "approved" : note.question ? "question" : note.answer?.options?.length ? "options" : note.consumedAt ? "worked" : note.walkKeptAt ? "kept" : "with the agent";
          };
          const pins = p.last.pins.map((one) => `${one.id} n${one.n} ${state(one)}${one.shown ? "" : " hidden"}${one.top ? "" : " covered"}${one.rect && p.clear(one.rect, p.last) ? "" : " under a bar or box"}${one.area ? " area" : ""}`);
          assert.fail(`no ${tone} comment's ${how} to press on ${p.last.tab} / ${p.last.device} (bar ${p.last.row?.words}, list of ${p.last.row?.n} comments, open ${p.last.open}); pins: ${pins.join("; ")}`);
        }
        await p.act({ type: how, id: pin.id });
        return pin;
      };
      const pin = await byHand();
      seen.pressed = { id: pin.id, number: pin.n, bar: p.last.row.words, open: p.last.open, grey: p.last.barColor === "rgb(92, 95, 95)" };
      assert.equal(p.last.open, pin.id, "the pressed comment is open");
      assert.equal(p.last.row.k, pin.n, "the bar stands on it");
      await picture(p, "bar-follows-pin-green");
      await p.act({ type: "next" });
      seen.next = { bar: p.last.row.words, open: p.last.open };
      const second = await byHand("area");
      /* Judged on the comment that actually opened, with its own number. */
      const openedPin = p.last.pins.find((one) => one.id === p.last.open);
      const secondNote = p.file().find((one) => one.id === p.last.open);
      seen.area = {
        id: p.last.open,
        pressed: second.id,
        number: openedPin?.n ?? second.n,
        state: secondNote?.approvedAt ? "approved" : secondNote?.question ? "question" : secondNote?.consumedAt ? "worked" : "not in the list",
        before: barBefore,
        bar: p.last.row.words,
        open: p.last.open,
      };
      await p.act({ type: "prev" });
      seen.prev = { bar: p.last.row?.words ?? null, open: p.last.open };
      const third = await byHand();
      await p.act({ type: "approve" });
      seen.approved = { id: third.id, bar: p.last.row.words, grey: p.last.barColor === "rgb(92, 95, 95)" };
      await p.act({ type: "label" });
      await picture(p, "bar-on-approved-grey");
      await p.act({ type: "undoApprove" });
      await p.act({ type: "approveNext" });
      seen.approveNext = { from: third.n, bar: p.last.row.words, open: p.last.open };
      const red = await byHand("pin", "red").catch(() => null);
      if (red) seen.red = { id: red.id, number: red.n, before: barBefore, bar: p.last.row.words, open: p.last.open };
    });
    keep("bar-follows", person, { seen });
    assert.equal(person.violations.length, 0, `rules broken:\n${report(person)}`);
    assert.equal(seen.pressed.grey, false, "the bar is green on a waiting comment");
    assert.match(seen.next.bar, new RegExp(`^${seen.pressed.number + 1} of `), "Next goes on from the comment opened by hand");
    assert.match(
      seen.area.bar,
      new RegExp(`^${seen.area.number} of `),
      `a click on an area moves the bar too: pressed ${seen.area.pressed}, opened ${seen.area.id} (${seen.area.state}, number ${seen.area.number}), bar ${seen.area.before} before and ${seen.area.bar} after`,
    );
    assert.match(seen.prev.bar, new RegExp(`^${seen.area.number - 1} of `), "Previous goes back from the comment opened by hand");
    assert.equal(seen.approved.grey, true, "the bar is grey on an approved comment");
    assert.match(seen.approveNext.bar, new RegExp(`^${seen.approveNext.from + 1} of `), "Approve & Next goes on from the approved comment");
    if (seen.red) assert.equal(seen.red.bar, seen.red.before, "a comment that is not the bar's leaves the bar where it was");
  });
});
