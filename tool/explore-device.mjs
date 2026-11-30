#!/usr/bin/env node
/**
 * design-canvas — the explorer for an app on a phone or tablet: the canvas found from the running app, through its driver
 * (`tool/drivers/`), the way `explore.mjs` finds a web app's canvas through a browser. The web explorer is not touched by this file.
 *
 *   node <skill>/tool/explore-device.mjs --canvas shop                         every page it can find, every state it can press to
 *   node <skill>/tool/explore-device.mjs --canvas shop --routes /,/settings --depth 2
 *   node <skill>/tool/explore-device.mjs --canvas settings --routes /settings --skip "Sign out,Delete account"
 *   node <skill>/tool/explore-device.mjs --canvas editor --routes /documents --ready 'tag=editor' --start '[{"click":"Edit"}]'
 *
 * The caps are the web explorer's, each a flag: `--depth` (presses deep from a page, 2), `--presses` (controls tried per state, 30),
 * `--per-page` (states kept per page, 100: every door of a full product page and what it opens), `--pages` (pages, 60).
 *
 * Pages: `/` (the app as it opens), the platform adapter's route files (`adapter.routeFiles`, static ones; a dynamic one is
 * explored from a record met while pressing, once per template, or when `--routes` names it), and every page found by pressing.
 * A page is reached by its address, so its frame is the address alone. A press that leaves the page is a page found, never a
 * state: a tab of the tab bar, a push. A route the app presents over the page (a sheet or modal screen, the page still under it)
 * does not leave it: it is a state of the page, as a sheet is. With --routes, a page pushed from a named page (a scanner, an
 * editor; the app's navigation is deeper after the press, `stack` on the tree) is a state of that page too, explored with it;
 * a page that replaced it and other pages found are not explored, and are listed in the output
 * (`notExplored`) and the closing lines. When the driver knows the app's route, leaving is a new route; when it does not (`route`
 * null), a press is a page found when the screen's heading changes and it was a tab, or a back control appeared (a push), and that
 * page is reached by its address plus the presses that lead there.
 *
 * States: on each page, every control the open surface offers is pressed in turn, while the app shows that state. A press that
 * opens a new state is followed at once, from where it left the app: the new state's controls are pressed the same way before the
 * walk goes on (`visit`). The way back to a state is the way a person goes back (`backTo`): Back leaves a surface the state does
 * not have, and when the screen reads as one of the states on the way to it, the presses from there are pressed again on the live
 * app; each step is confirmed by the tree. Only when that fails is the state reached the capture's way, from a fresh navigation
 * stack and its presses (`open`), reloading the app when even that does not show it. At the end, the page's deepest states are
 * reached again from the page's start, to prove their steps replay; one that does not show again is not kept. A page's first open
 * reloads the app. The walk presses by each control's own handler and leaves the page's scroll where it is.
 * A press is read once the app has answered (`settleTree`): the screen held still for `HOLD_MS`, or for one beat once the app says
 * it is quiet; a press that has changed nothing yet is watched for `LATE_CHANGE_MS`, and one that only went back to a state above
 * for `PAST_MS`, since a sheet that leaves first or a deferred navigation lands well after the press. A node wholly beside the
 * screen (another page of a pager) is not shown (`inView`).
 * A press that opens a surface outside the app (the system photo picker, a share sheet, a permission alert) leaves the app's tree
 * as it was: such a press is checked against the phone's own picture (`coveredBy` in device/screen-words.mjs), compared with the
 * state's picture taken once before its first press, never kept, listed under `outside`, and the app is started again. A field
 * that takes the focus brings up the keyboard, which is the app's doing, not a surface outside it. A press after which the app
 * stops answering (it opened another app) is listed the same way.
 * Every state carries the device it was found on (`device`: phone or tablet), and a page is named by its heading, its selected tab
 * or its address in words, never the bare address. A state is what it shows: its open surfaces, its words and the controls turned
 * on (`lookOf`), so a sheet reached two ways is one frame. A sheet, alert, dialog or menu that opens is a state of its page
 * (`stateKind` "dialog" or "menu", `surface` its title), and so is a switch turned, a box ticked, a segment chosen, a search
 * typed, or a choice that closes its sheet and shows on the state below. The same surface opened from another row of one list
 * (`Edit` on order 1041 after order 1040) is the same state with other data, kept once; two controls that only share a name (an
 * Edit in each of two sections) are two doors when they open different surfaces (`whatOpened` in explore-doors.mjs). Sign-out
 * controls, the `--skip` names and back controls on the page itself are never pressed; a back control inside an open surface is
 * (it may lead to the upper level of a list). A press the app refuses is tried once more from the state reached again, and said
 * when it still fails. Each of the page's own controls not pressed yet keeps a place in the page's budget of states, so a door met
 * late on the page is never left out because the doors before it led deep.
 * A control with neither a name nor a test id is pressed by where it sits (`after=<name>` or `before=<name>`, `nearStepFor`), so
 * the capture can press it again; a run of such controls after one neighbor (a row of photos) is a list, two of them pressed. A
 * plain text field on a surface that lists rows is typed into as a search, and kept when the typing changed what the surface
 * shows besides the field. A choice that hands back a value and closes its surface is kept when anything on the state below
 * changed, numbers included. Depth counts what opens: a change inside one surface that brings only a control or two (a Save
 * after a pick) is followed past the depth, within a frame's twelve steps. A press after which the app's canvas part saw it hand
 * over to the system (a share sheet, an alert, a link) is listed under `outside` with no picture read (`handedOver`).
 *
 * Saves: where the app's canvas part aborts writes (`capabilities.abortsWrites`, true for the platforms whose in-app part has a
 * network hook), the explorer presses anything; elsewhere it runs only once the project states, in design-canvas/settings.json,
 * `"backendSafe": true`, that the app talks to a test or local backend.
 *
 * It writes design-canvas/generated/<slug>.json in the web explorer's shape, `{ generatedAt, appUrl, pages, kinds, flows }`: one
 * flow per page, each state with the presses that reach it (`steps`, by the control's name, or `tag=` when the name is empty or
 * repeated), the control pressed (an edge's `origin`), and the words that prove it (`expect`), so page canvases, snap and the
 * declaration take it unchanged. `appUrl` is null: a device frame is reached by its address through the driver.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runDeviceSteps } from "./device-steps.mjs";
import { AFTER, BEFORE, describeNode, findTarget, isShowing, oneLine, openSurface, showingMatches, stateSignature, surfaceWords, TEXT, treeOrigins } from "./drivers/tree.mjs";
import { datedText, routeFiles, routeTable, sourceOf, templateOf } from "./explore-pages.mjs";
import { writeExplored } from "./explorer-removals.mjs";
import { whatOpened } from "./explore-doors.mjs";
import { CLICK_ROLES, describeSteps, MAX_STEPS, parseSteps } from "./steps.mjs";

/** Controls that end the session or remove the account: never pressed. */
const SIGN_OUT = /\b(log ?out|sign ?out|log off|sign off|disconnect account|delete (my )?account)\b/i;
const SIGN_OUT_ROUTE = /(^|\/)(log-?out|sign-?out|log-?off|sign-?off)(\/|$)/i;
/** A back control: the explorer goes back by a fresh open, so pressing one would only find the page it came from. */
const BACK_LABEL = /^(back|go back|navigate up)$/i;
const BACK_TAG = /^(BackButton|back|navigate-up)$/i;
/** A control that only puts its surface away: going back with nothing chosen is what it is for, so it is never listed as tried. */
const DISMISS_LABEL = /^(close|cancel|back|go back|dismiss|not now|no thanks|x)\b/i;
/** A control that ends what its surface is for, a confirmation among them (Done, OK): pressed after the surface's other controls. */
const ENDS_LABEL = /^(close|cancel|back|go back|dismiss|done|ok|okay|not now|no thanks|got it|skip|x)\b/i;
/** What can be pressed besides the click roles: a list row. A search field is typed into, as the web explorer does. */
const PRESSED_ROLES = new Set([...CLICK_ROLES, "cell"]);
const SEARCH_ROLES = new Set(["searchbox"]);
/** Controls whose press makes a choice, so the state is a selection on the page. */
const SELECTION = new Set(["checkbox", "switch", "radio", "option"]);
/** Surface roles that read as a menu or list on the canvas; any other open surface (sheet, alert, dialog) is a dialog. */
const MENU_SURFACES = new Set(["menu", "popover", "list", "listbox", "actionsheet", "confirmationdialog"]);
/** How long one read waits for the app to settle (the tree read twice alike), and how long a page may take to say anything. */
const SETTLE_MS = 150;
const FIRST_WORDS_TRIES = 20;
/** How long every open waits for the --ready target. */
const READY_SECONDS = 120;
/**
 * A screen counts as settled once its tree has read alike for `HOLD_MS`: an app often answers a press in steps (a sheet leaves,
 * then after its exit motion the next surface comes up), with a still gap of a few hundred milliseconds between them.
 */
export const HOLD_MS = 400;
/**
 * How long a press that has changed nothing yet is watched before it counts as changing nothing: a surface opened after a motion
 * or a deferred navigation lands well after the press, later still on a busy machine.
 */
export const LATE_CHANGE_MS = 1500;
/** How long a press that only went back to a state above is watched for a surface opened after the motion that closed it. */
export const PAST_MS = 600;
/**
 * How long a press that changed nothing is watched when the driver says the app is quiet: nothing committed since the press, no
 * request in flight, no short timer it set pending. What is left to come is what the app's code cannot be seen waiting on (a
 * native motion's end), so a shorter watch than `LATE_CHANGE_MS` suffices.
 */
export const STILL_MS = 500;
/** How long after a press that changed nothing a surface the system draws (a picker, a prompt) is watched for in the picture. */
export const SURFACE_LATE_MS = 1500;
/** How long a state reached by its presses is given to show before the app is reloaded for it. */
const SLOW_MS = 4000;
/** How long a Back is given to show the state it should lead to. */
const BACK_MS = 1000;
/** The longest one wait on the app's own quiet signal, before the tree is read again. */
const QUIET_WAIT_MS = 1000;
/** The most one settle waits, whatever keeps moving (a spinner, a clock). */
export const SETTLE_MOST_MS = 6000;
/** More controls than this with one role and name are one list's rows: two of them are pressed. */
const LIST_ROWS = 8;
/** This many boxes or options to tick in one surface are one list's rows: two of them are pressed. */
const TICK_ROWS = 4;
/**
 * States kept per page. The walk goes back by Back and presses again on the live app instead of starting over for each door, so
 * a page's every door and what each opens fit in the time a first canvas allows.
 */
export const PER_PAGE = 100;
/** The most controls a change inside one surface may bring and still be followed past the depth (a Save, a Save and a Cancel). */
const FINISHING = 2;
/** How many of a page's deepest states are reached again from the page's start at the end, to prove their steps replay. */
const REPLAYED = 3;
/**
 * The places in a page's budget kept for each of the page's own controls not pressed yet: one, so every door on the page gets
 * its state whatever the doors before it led to. More would starve the first doors on a page with many controls, most of which
 * open nothing.
 */
const KEPT_PER_DOOR = 1;

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

/* ------------------------------------------------------------------ pure helpers */

/* The one-line form `readTreeClaims` compares in, so an expect line written here is always met by the label it came from. */
const titled = oneLine;
const idPart = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "item";
/** A line as it reads with its numbers taken out: a different count is the same copy (the web explorer's `wordsOf`). */
const masked = (line) => String(line ?? "").replace(/\d+([.,:]\d+)*/g, "#");
const pathOf = (route) => String(route ?? "/").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
/** A state's signature with its numbers masked: a counter or a clock in a line does not make another state. */
const steadyOf = (sig) => masked(sig);

/** The short lines a state shows, as the web explorer's `linesOf` keeps them. */
const linesOf = (tree) =>
  new Set(
    surfaceWords(tree)
      .map((line) => titled(line))
      .filter((line) => line.length > 0 && line.length <= 120),
  );

/**
 * The screen's own title, as the app names the page: the title the driver reads for the top screen (`tree.title`, its navigation
 * bar's), else the first heading on the screen itself (under any open surface) that sits outside the scrolled content. A heading
 * inside a scroll view is a section of the page ("Price and Stock"), never its name. Null when there is none.
 */
function headingOf(tree) {
  if (typeof tree?.title === "string" && titled(tree.title)) return titled(tree.title);
  const scrollers = (tree?.nodes ?? []).filter((one) => (one.actions ?? []).includes("scroll") && one.box?.w > 0 && one.box?.h > 0 && (one.surface === null || one.surface === undefined));
  const inside = (node) => {
    const x = node.box.x + node.box.w / 2;
    const y = node.box.y + node.box.h / 2;
    return scrollers.some((one) => one !== node && x >= one.box.x && x <= one.box.x + one.box.w && y >= one.box.y && y <= one.box.y + one.box.h);
  };
  const node = (tree?.nodes ?? []).find((one) => one.role === "heading" && (one.surface === null || one.surface === undefined) && titled(one.label) && one.box?.w > 0 && one.box?.h > 0 && !inside(one));
  return node ? titled(node.label) : null;
}
/**
 * A page's name for its section and frame, read in this order: the screen's title (`headingOf`: the title the driver reads, else a
 * heading outside the scrolled content), else the tab the tab bar shows selected, else its address's last part in words ("Home"
 * for "/"), never the bare address and never a section heading inside the page's scrolled content.
 */
export function pageNameOf(tree, route) {
  const heading = headingOf(tree);
  if (heading) return heading;
  const tab = (tree?.nodes ?? []).find((one) => one.role === "tab" && one.selected && titled(one.label) && one.box?.w > 0 && one.box?.h > 0);
  if (tab) return titled(tab.label);
  const last = pathOf(route)
    .split("/")
    .filter((part) => part && !/^\(.*\)$/.test(part) && !/^\[.*\]$/.test(part) && !/^\d+$/.test(part))
    .pop();
  if (!last) return "Home";
  const words = last.replace(/[-_]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const isBack = (node) => BACK_LABEL.test(titled(node.label)) || BACK_TAG.test(String(node.tag ?? ""));
const hasBack = (tree) => (tree?.nodes ?? []).some((node) => isShowing(tree, node) && isBack(node));
/** A control's identity across reads of one state: its role, test id and name (a driver's node ids are only stable per tree). */
const identity = (node) => `${node.role}|${node.tag ?? ""}|${titled(node.label)}`;

/**
 * The tree as a person sees it: a node wholly beside the screen (the other pages of a pager, a drawer pushed off its edge) is
 * not shown, though the app keeps it in its tree. One below or above the screen is: a scroll brings it in. `screen` is
 * `{ w, h }`, or null to keep the tree as read.
 */
export function inView(tree, screen) {
  if (!tree || !(screen?.w > 0) || !Array.isArray(tree.nodes)) return tree;
  const beside = (node) => node?.box && node.box.w > 0 && (node.box.x >= screen.w - 1 || node.box.x + node.box.w <= 1);
  return tree.nodes.some(beside) ? { ...tree, nodes: tree.nodes.filter((node) => !beside(node)) } : tree;
}

/**
 * A state's identity for the walk: its words (`stateSignature`), and which of its controls are turned on (a box ticked, a switch
 * on, a tab chosen), so a choice that changes no words is a state too.
 */
export function lookOf(tree) {
  const on = (tree?.nodes ?? []).filter((node) => node.selected && isShowing(tree, node) && SELECTION.has(node.role)).map(identity).sort();
  return on.length > 0 ? `${stateSignature(tree)}|on:${on.join(",")}` : stateSignature(tree);
}

/**
 * A field typed into as a search: a search box, or a plain text field on a surface that lists rows (three or more controls of one
 * role), as a filter over a list is drawn. Whether typing really narrows the list is told after the typing (`visit`).
 */
export function typedField(tree, node) {
  if (!(node.actions ?? []).includes("setText")) return false;
  if (SEARCH_ROLES.has(node.role)) return true;
  if (node.role !== "textbox") return false;
  const rows = new Map();
  for (const one of tree?.nodes ?? [])
    if (one.surface === node.surface && isShowing(tree, one) && PRESSED_ROLES.has(one.role) && (one.actions ?? []).includes("tap")) rows.set(one.role, (rows.get(one.role) ?? 0) + 1);
  return [...rows.values()].some((count) => count >= 3);
}

/** What can be pressed on the open surface now, in tree order. */
export function controlsOf(tree) {
  return (tree?.nodes ?? []).filter((node) => {
    if (!isShowing(tree, node) || node.enabled === false) return false;
    const actions = node.actions ?? [];
    if (SEARCH_ROLES.has(node.role) || node.role === "textbox") return typedField(tree, node);
    return PRESSED_ROLES.has(node.role) && actions.includes("tap");
  });
}

/** An arrow's words, as the web explorer writes them: a verb, then the control's own name (its role when it has none). */
export function edgeLabel(node) {
  const verb = SEARCH_ROLES.has(node.role) || node.role === "textbox" ? "Searches" : node.role === "tab" ? "Opens" : "Presses";
  const role = { tab: "Tab", link: "Link", checkbox: "Box", switch: "Switch", radio: "Option", cell: "Row" }[node.role] ?? "Button";
  return `${verb} ${titled(node.label) || role}`;
}

/** A name that holds live data: any digit, except a name of one or two digits alone (a keypad key, a page number), as on the web. */
export const holdsLiveData = (name) => /\d/.test(name) && !/^\d{1,2}$/.test(name.trim());
/** A test id with no data in it: no run of three or more digits, as the web explorer refuses one. */
const steadyTag = (tag) => typeof tag === "string" && tag.trim() !== "" && !/\d{3,}/.test(tag);

/**
 * A control's name read as the lines it is made of: the texts drawn inside it whose words, in reading order, make its whole name
 * (a row's title, then its subtitle or status). Null when the name is not made that way.
 */
export function nameLines(tree, node) {
  const name = titled(node.label);
  if (!name || !node.box) return null;
  const within = (box) => box && box.x >= node.box.x - 1 && box.y >= node.box.y - 1 && box.x + box.w <= node.box.x + node.box.w + 1 && box.y + box.h <= node.box.y + node.box.h + 1;
  const lines = (tree?.nodes ?? [])
    .filter((one) => one !== node && one.id !== node.id && titled(one.label) && within(one.box) && isShowing(tree, one) && !PRESSED_ROLES.has(one.role))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    .map((one) => titled(one.label));
  const unique = lines.filter((line, at) => lines.indexOf(line) === at);
  return unique.length >= 2 && unique.join(" ") === name ? unique : null;
}

/** The runs of words with no digit in them, in reading order. */
const wordRuns = (text) => {
  const runs = [];
  let run = [];
  for (const word of titled(text).split(" ")) {
    if (/\d/.test(word)) {
      if (run.length) runs.push(run.join(" "));
      run = [];
    } else if (word) run.push(word);
  }
  if (run.length) runs.push(run.join(" "));
  return runs;
};

/**
 * The steady parts of a control's name, the ones a step may name it by, in the order tried. A name made of lines (a title, then
 * its subtitle or status): its title when the title holds no live data, else the title's runs of words with no digit. Any other
 * name: its runs of words with no digit, at most three, in reading order. A status or a number changes between loads; these do not.
 */
export function steadyParts(tree, node) {
  const name = titled(node.label);
  const lines = nameLines(tree, node);
  const parts = lines ? (holdsLiveData(lines[0]) ? wordRuns(lines[0]) : [lines[0]]) : wordRuns(name).slice(0, 3);
  return parts.filter((one, at) => one && one !== name && parts.indexOf(one) === at);
}

/**
 * The step that presses a node again on a fresh app. A name that is steady (no live data, not made of a title and its status):
 * by its name and role when that finds exactly it, else by its test id when that is unique, else by its name with `nth`. A name
 * that changes between loads (a number in it, a status beside the title): by its test id, else by its steady part (`text=`,
 * the control whose name holds those words), else with `nth` among those; each tried step is proven to find this node on the tree
 * it was recorded on. Nothing steady found, it is the name as before. Null when nothing names it.
 */
export function stepFor(tree, node) {
  const search = SEARCH_ROLES.has(node.role) || node.role === "textbox";
  const name = titled(node.label);
  const finds = (spec) => findTarget(tree, spec).node?.id === node.id;
  const kind = search ? "field" : "control";
  const write = (target, extra = {}) => (search ? { fill: target, with: "a", ...extra } : { click: target, ...extra });
  if (name && (holdsLiveData(name) || nameLines(tree, node))) {
    if (steadyTag(node.tag) && finds({ name: `tag=${node.tag}`, kind })) return write(`tag=${node.tag}`);
    const parts = steadyParts(tree, node).map((part) => `${TEXT}${part}`);
    for (const part of parts) if (finds({ name: part, kind, roles: [node.role] })) return write(part, { role: node.role });
    if (!search)
      for (const part of parts) {
        const at = showingMatches(tree, { name: part, kind, roles: [node.role] }).findIndex((one) => one.id === node.id);
        if (at !== -1) return write(part, { role: node.role, nth: at });
      }
  }
  if (name && finds({ name, kind, roles: [node.role] })) return write(name, { role: node.role });
  if (node.tag && finds({ name: `tag=${node.tag}`, kind })) return write(`tag=${node.tag}`);
  if (name && !search) {
    const at = showingMatches(tree, { name, kind, roles: [node.role] }).findIndex((one) => one.id === node.id);
    if (at !== -1) return write(name, { role: node.role, nth: at });
  }
  /* A field with no name is found by its placeholder, as the steps' `fill` looks one up. */
  if (search && !name && typeof node.hint === "string" && node.hint.trim() && finds({ name: node.hint.trim(), kind })) return write(node.hint.trim());
  if (!name && !node.tag && !search) return nearStepFor(tree, node, write);
  return null;
}

/**
 * The step for a control with neither a name nor a test id: by where it sits (`after=` or `before=` in drivers/tree.mjs), next to
 * the nearest node with a steady name on its surface, first the one before it in the tree, else the one after it. Proven to find
 * this node on the tree it was recorded on; null when no steady neighbor leads to it.
 */
export function nearStepFor(tree, node, write = (target, extra = {}) => ({ click: target, ...extra })) {
  const nodes = tree?.nodes ?? [];
  const at = nodes.findIndex((one) => one.id === node.id);
  if (at === -1) return null;
  for (const [prefix, way] of [
    [AFTER, -1],
    [BEFORE, 1],
  ]) {
    for (let i = at + way; i >= 0 && i < nodes.length; i += way) {
      const one = nodes[i];
      if (!isShowing(tree, one) || one.surface !== node.surface) continue;
      const label = titled(one.label);
      if (!label) continue;
      if (holdsLiveData(label) || nameLines(tree, one)) break;
      const target = `${prefix}${label}`;
      const nth = showingMatches(tree, { name: target, kind: "control", roles: [node.role] }).findIndex((other) => other.id === node.id);
      if (nth !== -1) return write(target, { role: node.role, nth });
      break;
    }
  }
  return null;
}

/**
 * Where an arrow starts: the node's name when it names one place on the screen, else its test id when unique, else none. A name
 * that changes between loads (`stepFor`'s rule) is never an origin: its test id, else none, so a retake's origin claim holds.
 */
export function originFor(tree, node) {
  const frame = { w: Number.MAX_SAFE_INTEGER, h: Number.MAX_SAFE_INTEGER };
  const at = (spec) => treeOrigins(tree, [{ to: "-", origin: spec }], { frame }).origins[0];
  const same = (found) => found && found.x === Math.round(node.box.x) && found.y === Math.round(node.box.y) && found.w === Math.round(node.box.w) && found.h === Math.round(node.box.h);
  const name = titled(node.label);
  const changing = name && (holdsLiveData(name) || nameLines(tree, node));
  if (name && !changing && same(at(name))) return name;
  if (node.tag && same(at(`tag=${node.tag}`))) return `tag=${node.tag}`;
  return null;
}

/**
 * Whether a press left the page, and how the page found is reached: `{ route }` when the driver knows the app's route and it
 * changed, `{ steps: true }` when it does not and the heading changed by a tab or a push (a back control appeared), else null.
 */
export function leftPage(before, after, node) {
  if (before?.route != null && after?.route != null) {
    if (pathOf(after.route) === pathOf(before.route)) return null;
    /* A route the app presents over the page (a sheet or a modal screen with the page still under it) is a state of the page, as a
       sheet is on the web; a route that replaces the page is a page found. */
    if ((after.surfaces ?? []).length > (before.surfaces ?? []).length) return null;
    return { route: pathOf(after.route) };
  }
  if ((after?.surfaces ?? []).length !== (before?.surfaces ?? []).length) return null;
  const heading = headingOf(after);
  if (!heading || heading === headingOf(before)) return null;
  return node.role === "tab" || (hasBack(after) && !hasBack(before)) ? { steps: true } : null;
}

/**
 * Saves: an app whose writes its canvas part cannot abort is explored only after the project says, once, that it talks to a test or
 * local backend. Whether they are aborted is the platform's word (`capabilities.abortsWrites`), or, where it depends on the app,
 * the adapter's answer for this project (`abortsWritesFor(root)`: Android's, true once the app's client carries the canvas's
 * interceptor). Throws the reason and the fix; returns quietly otherwise.
 */
export function writesGate({ capabilities = {}, settings = {}, root = null, adapter = null } = {}) {
  if (capabilities.abortsWrites || settings?.backendSafe === true) return;
  if (root && typeof adapter?.abortsWritesFor === "function" && adapter.abortsWritesFor(root) === true) return;
  throw new Error(
    `the explorer presses every control it finds, Save and Delete included, and this app's saves cannot be stopped on the device. ` +
      `Once the app points at a test or local backend, write "backendSafe": true in design-canvas/settings.json and run it again`,
  );
}

/**
 * The tree once the app has answered, read through `read` with `idle` between reads. `from` is the signature the screen had
 * before a press: while the tree still reads as that, the press is given `lateMs` to change it before it counts as changing
 * nothing. `want` is the signature a replay should reach: met (numbers masked), the tree is taken as soon as it holds for one
 * beat. Otherwise the tree is taken once it has read alike for `holdMs`, or sooner, across a wait after which the driver says the
 * app has stopped drawing and waits on nothing (`idle: true`). Never longer than `mostMs`. Pure apart from its readers, for the tests.
 */
export async function settleTree({ read, idle, clock = realClock, from = null, want = null, wantAny = null, past = null, holdMs = HOLD_MS, lateMs = LATE_CHANGE_MS, pastMs = PAST_MS, stillMs = STILL_MS, mostMs = SETTLE_MOST_MS, beatMs = SETTLE_MS, timing = null, signOf = stateSignature, driverSays = null }) {
  const start = clock.now();
  /* After a press, with a driver whose wait is the app's own, the tree is first read once the app is quiet: a read before that
     would only be read again. */
  const skipFirst = driverSays?.quiet === true && from !== null && want === null && !(wantAny?.size > 0);
  let tree = skipFirst ? null : await read();
  let sig = tree ? signOf(tree) : from;
  let since = clock.now();
  let reads = tree ? 1 : 0;
  if (tree && timing && from !== null && steadyOf(sig) !== steadyOf(from)) timing.answered = clock.now() - start;
  /* Whether the driver says when the app is quiet (`idle` true or false in its answer): then the wait is the app's own, one call
     that returns as soon as the app has stopped drawing and waits on nothing, instead of reads a beat apart and a fixed hold. */
  /* Remembered across calls (`driverSays`): a driver that said it once says it on every wait, so the first wait is the app's own. */
  let quietKnown = driverSays?.quiet === true;
  for (;;) {
    const beatAt = clock.now();
    /* The app is waited on to be quiet, which it is once it has answered the press and has nothing more on its way. On the way to
       a known state (`want`, `wantAny`) the tree is looked at every beat instead: it is taken as soon as it reads as that state,
       whatever the app still has on its way (a closed sheet's own timers). */
    const looking = want !== null || (wantAny?.size ?? 0) > 0;
    const answer = await idle({ ms: quietKnown && !looking ? Math.max(beatMs, Math.min(QUIET_WAIT_MS, mostMs - (clock.now() - start))) : beatMs });
    if (typeof answer?.idle === "boolean") {
      quietKnown = true;
      if (driverSays) driverSays.quiet = true;
    }
    /* A driver that answers at once still gives the app its beat, so the waits are measured in the app's time. */
    if (clock.now() - beatAt < beatMs) await clock.sleep(beatMs - (clock.now() - beatAt));
    const now = await read();
    reads += 1;
    const nowSig = signOf(now);
    /* The app says it has stopped drawing and waits on nothing: the tree read right after that is settled, no hold needed. */
    const quiet = answer?.idle === true;
    if (nowSig !== sig) {
      since = clock.now();
      /* For measuring a run: when the app's answer first showed, and when it was taken. */
      if (timing && timing.answered === undefined && from !== null && steadyOf(nowSig) !== steadyOf(from)) timing.answered = clock.now() - start;
    }
    tree = now;
    sig = nowSig;
    const elapsed = clock.now() - start;
    if (elapsed >= mostMs) return tree;
    const held = clock.now() - since;
    if (want !== null && steadyOf(sig) === steadyOf(want) && reads >= 2) return tree;
    if ((wantAny?.has(sig) || wantAny?.has(steadyOf(sig))) && reads >= 2) return tree;
    /* On the way to a known state: its surface may come up late, as it did when it was found; once the app is quiet with
       nothing on its way, only for `stillMs`. */
    if (want !== null && elapsed < (quiet ? Math.min(stillMs, lateMs) : lateMs)) continue;
    if (from !== null && steadyOf(sig) === steadyOf(from)) {
      /* Quiet with nothing on its way: only what the app cannot be seen waiting on is left to come, watched for `stillMs`. */
      if (elapsed >= (quiet ? Math.min(stillMs, lateMs) : lateMs) && held >= beatMs) return tree;
      continue;
    }
    /* Back on a state above (a sheet closed): the app may be on its way to what the press opens next, after the sheet's motion. */
    if (past?.has(steadyOf(sig)) && elapsed < pastMs) continue;
    /* A press that opened something while the app still draws or waits on a request (a list that loads after its sheet is up):
       held up to the late wait, so the state is taken with what it shows once loaded. */
    const busy = from !== null && answer?.idle === false;
    if (quiet || (held >= (want !== null || from !== null ? holdMs : Math.min(holdMs, beatMs)) && (!busy || held >= lateMs))) return tree;
  }
}

/* ------------------------------------------------------------------ the explorer */

/**
 * Explore the app the driver steers (see the header). `adapter` is the project's platform adapter (`adapterFor`): its
 * `capabilities`, `routeFiles` and `appDir`. `routes` are the pages named on the command line (only those are explored); the caps
 * as in the header; `ready` and `start` as the web explorer's `--ready` and `--start`; `dismissals` what `loadDismissals` read.
 * Returns the output object, ready to write.
 */
export async function exploreDevice({
  driver,
  root,
  adapter = null,
  settings = {},
  routes = [],
  depth = 2,
  presses = 30,
  perPage = PER_PAGE,
  maxPages = 60,
  skip = [],
  ready = null,
  start = [],
  dismissals,
  clock = realClock,
  log = (line) => console.log(line),
  device = null,
  covered = null,
  appId = null,
  deviceKind = null,
  /* Optional, for measuring a run: told each way back the walk takes (`{ to, by, from }`) and each press's timing (`{ pressed,
     answered, settled }`: when the app's answer first showed, and when it was taken, in ms after the press). */
  trace = null,
} = {}) {
  writesGate({ capabilities: adapter?.capabilities ?? {}, settings, root, adapter });
  parseSteps(start, { backend: "device", where: "--start" });
  const readySteps = [...(ready ? [{ waitFor: ready, seconds: READY_SECONDS }] : []), ...start];
  /* Whether the --ready target is still unproved: only the first open falls back from it (`reach`). */
  let readyPending = Boolean(ready);
  parseSteps(readySteps, { backend: "device", where: "--ready and --start" });
  const skipWords = skip.map((one) => String(one).trim().toLowerCase()).filter(Boolean);
  const skipped = (name) => skipWords.some((one) => titled(name).toLowerCase().startsWith(one));

  /* The route files are the app folder's (a monorepo's app is one folder down); a screen's source is named from the project. */
  const appDir = adapter?.appDir && adapter.appDir !== "." ? adapter.appDir : "";
  const appRoot = path.resolve(root ?? ".", appDir || ".");
  const ownRoutes = typeof adapter?.routeFiles === "function";
  const table = ownRoutes ? routeTable(appRoot, { adapter }) : [];

  /* ---- the driver, read and steered */
  const read = async () => {
    const tree = await driver.tree();
    if (!tree)
      throw Object.assign(
        new Error(`the ${driver.name ?? "app"} driver reads no tree from the app, so the explorer cannot see or press anything: explore with a driver that reads one (simulator.driver or emulator.driver in design-canvas/settings.json)`),
        { fatal: true },
      );
    return inView(tree, await screenSize());
  };
  /* The screen's size, asked of the driver once; null when it cannot say. */
  let screenAsked = null;
  const screenSize = () => (screenAsked ??= typeof driver.screen === "function" ? driver.screen().catch(() => null) : Promise.resolve(null));
  /* Settled as `settleTree` says: after a press (`from`, the screen before it), on the way to a known state (`want`), or plain. */
  const driverSays = { quiet: false };
  const settle = ({ from = null, want = null, wantAny = null, past = null, lateMs = LATE_CHANGE_MS, timing = null } = {}) =>
    settleTree({ read, idle: (args) => driver.idle(args), clock, from, want, wantAny, past, lateMs, timing, signOf: lookOf, driverSays });
  /* The way back to a state, as the capture reaches a frame: a fresh navigation stack at the address, then the presses. When the
     state reached is not the one expected (`sig`), or nothing is known of it yet (a page's first open), the app is reloaded first,
     so no try depends on what the one before left behind. */
  const reach = async (route, steps, fresh, want = null) => {
    const opened = await driver.open({ address: route, fresh });
    if (!opened?.ok) throw new Error(opened?.why ?? `the app did not open ${route}`);
    const all = [...readySteps, ...steps];
    try {
      if (all.length > 0) await runDeviceSteps(driver, all, { dismissals, clock });
    } catch (error) {
      if (!(readyPending && error?.step === 1 && error?.kind === "missing")) throw error;
      /* A --ready target that never shows on the first open: the run starts from the screen the app shows, said in one line,
         rather than exploring nothing; no frame then carries a wait that never ends. */
      readyPending = false;
      readySteps.splice(0, 1);
      const shows = surfaceWords(await read()).map(oneLine).filter(Boolean).slice(0, 3);
      log(`ready: ${READY_SECONDS}s and --ready ${JSON.stringify(ready)} never showed, so the explorer starts from the screen the app shows (${shows.length > 0 ? shows.map((one) => JSON.stringify(one)).join(", ") : "no words on it"}): ${String(error.message).replace(/^step 1 \([^)]*\): /, "")}`);
      const rest = [...readySteps, ...steps];
      if (rest.length > 0) await runDeviceSteps(driver, rest, { dismissals, clock });
    }
    /* The ready target met once, it stays a step of every frame and is never fallen back from. */
    readyPending = false;
    return settle({ want });
  };
  /* States a reload did not bring back (the app keeps its data across a reload): never reloaded for again. */
  const reloadFailed = new Set();
  /* How often only a reload brought a state back, by its signature: a state brought back that way twice changes the app's data
     each time it is reached (`backTo` then reloads for it at once). */
  const reloadedFor = new Map();
  const open = async (route, steps, sig = null, { reloadFirst = false } = {}) => {
    /* A line that counts ("Synced 12 seconds ago") moves while the state stays: the state is the same with its numbers masked. */
    const shows = (tree) => lookOf(tree) === sig || steadyOf(lookOf(tree)) === steadyOf(sig);
    if (sig && !reloadFirst) {
      const quick = await reach(route, steps, false, sig);
      /* A surface outside the app is caught by the press that raised it, and the app is started again then: reached as known,
         the state needs no picture of its own. */
      if (shows(quick) && !(afterRestart ? await outside(quick) : typeof quick?.outside === "string" && quick.outside)) {
        afterRestart = false;
        return quick;
      }
      if (!afterRestart && reloadFailed.has(steadyOf(sig))) return quick;
      /* A slow app (a busy machine) shows the state later than the wait allowed: a longer look costs far less than a reload. An
         app that says it is quiet with nothing on its way shows what it will show: the reload is all that is left. */
      if (!afterRestart && !shows(quick) && !driverSays.quiet) {
        const later = await settle({ want: sig, lateMs: SLOW_MS });
        if (shows(later) && !(typeof later?.outside === "string" && later.outside)) return later;
      }
    }
    const reached = await reach(route, steps, true, sig);
    /* The picture is read after a reload only where a surface outside the app may have outlived the app: the run's first open,
       and after the app was stopped for one. A reload for app data a press changed needs none. */
    const over = !sig || afterRestart ? await outside(reached) : null;
    if (!over) {
      afterRestart = false;
      if (sig && !shows(reached)) reloadFailed.add(steadyOf(sig));
      else if (sig) reloadedFor.set(steadyOf(sig), (reloadedFor.get(steadyOf(sig)) ?? 0) + 1);
      return reached;
    }
    /* A reload does not take away a surface iOS drew over the app (a picker, a share sheet, an alert): the app is stopped and
       started again, and the picture must show the app alone after it. */
    await restart();
    const again = await reach(route, steps, true, sig);
    const still = await outside(again);
    /* A surface that outlives the app (iOS keeps a permission prompt up after the app stops) is never pressed through: the run
       stops here, keeps what it found, and names the press that raised it. */
    if (still) {
      const raisedBy = lastOutside ? `pressing ${lastOutside.label} on ${lastOutside.route} raised it` : "it was there before the explorer pressed anything";
      throw Object.assign(
        new Error(
          `a surface outside the app stays over it after the app was started again (${still.why}); ${raisedBy}. Nothing on it is pressed: answer it on the phone yourself${lastOutside ? `, add "${lastOutside.label}" to --skip` : ""}, then run again`,
        ),
        { fatal: true, stuck: true },
      );
    }
    return again;
  };
  /* What iOS draws over the app is in no tree the app reads: the picture says, against the tree (screen-words.mjs); on Android,
     the window in front says. `late` is for a press that changed nothing in the tree: a surface drawn by the system can take a
     moment to come up, so the check watches the picture for a change until `lateMs` (what is left of `SURFACE_LATE_MS` after the
     press). It is compared with the state's picture read at an earlier press, else with the words of every picture read clear on
     the run so far (the app's chrome the tree may not hold, a native header), with no picture taken ahead of a press. The check's
     answer is `{ why }` when covered, else nothing or `{ words, bytes }`, the screen as it was read, kept for the next press. */
  let lastPicture = null;
  /* The phone's picture of each state, by its signature, read at its first press that changed nothing. */
  const pictures = new Map();
  /* The words of every picture read clear, by their text. */
  const clearWords = new Map();
  const outside = async (tree, { late = false, sig = null, lateMs } = {}) => {
    /* A driver that knows the app is not in front, or that a system alert is over it, says so on the tree. */
    if (typeof tree?.outside === "string" && tree.outside) return { why: tree.outside, hidden: [], prompt: null };
    if (!covered) return null;
    const before = late ? ((sig !== null ? pictures.get(sig) : null) ?? (clearWords.size > 0 ? { words: [...clearWords.values()] } : null)) : null;
    const answer = await covered(tree, { ...(before ? { before } : {}), ...(lateMs !== undefined ? { lateMs } : {}), ...(late ? { still: true } : {}) });
    if (answer?.why) return answer;
    lastPicture = answer?.words || answer?.bytes ? answer : null;
    for (const one of answer?.words ?? []) if (typeof one?.text === "string") clearWords.set(one.text.trim(), one);
    if (lastPicture?.bytes && sig !== null && !pictures.get(sig)?.bytes) pictures.set(sig, lastPicture);
    return null;
  };
  /* Set when the app was stopped for a surface outside it: the next open checks the picture, since a permission prompt can
     outlive the app. */
  let afterRestart = false;
  const restart = async () => {
    lastPicture = null;
    afterRestart = true;
    if (device && appId && typeof device.terminate === "function") await device.terminate(appId);
  };

  /* ---- what the run has seen, across pages */
  const pageIds = new Map();
  const pageIdOf = (job) => {
    if (pageIds.has(job.key)) return pageIds.get(job.key);
    const words =
      job.route === "/" ? "home" : job.route.split("/").filter(Boolean).map((part) => (/^[0-9a-f-]{12,}$|^\d{4,}$|^[A-Za-z0-9_-]{20,}$/i.test(part) ? part.replace(/-/g, "").slice(0, 6) : part)).join("-");
    const base = (idPart(job.steps.length > 0 ? `${words} ${job.name ?? "page"}` : words).slice(0, 40).replace(/-+$/, "") || "page");
    let id = base;
    for (let n = 2; [...pageIds.values()].includes(id); n += 1) id = `${base}-${n}`;
    pageIds.set(job.key, id);
    return id;
  };
  /** Pages already explored, by what they first show; open surfaces already kept, by what they show; each with its page. */
  const pagesSeen = new Map();
  const surfacesSeen = new Map();

  /* ---- one page */
  const explorePage = async (job) => {
    const screens = [];
    const edges = [];
    const links = new Map();
    const found = [];
    let first;
    try {
      first = await open(job.route, job.steps);
    } catch (error) {
      if (error?.fatal) throw error;
      return { ...job, screens, edges, links: [], found, error: String(error?.message ?? error).split("\n")[0] };
    }
    /* The page's own words, taken once it shows them: a page name is read from it below. */
    /* An address that sends the app on is not a page: where it lands is, under its own address. */
    if (job.steps.length === 0 && first.route != null && pathOf(first.route) !== pathOf(job.route)) return { ...job, screens, edges, links: [], found, redirect: pathOf(first.route) };
    for (let tries = 0; tries < FIRST_WORDS_TRIES && linesOf(first).size === 0; tries += 1) {
      await driver.idle({ ms: 250 });
      first = await read();
    }
    if (linesOf(first).size === 0) return { ...job, screens, edges, links: [], found, notPage: "shows nothing" };
    const firstSig = lookOf(first);
    if (pagesSeen.has(firstSig) && pagesSeen.get(firstSig) !== job.key) return { ...job, screens, edges, links: [], found, alias: pagesSeen.get(firstSig) };
    pagesSeen.set(firstSig, job.key);

    const name = titled(headingOf(first) ?? job.name ?? pageNameOf(first, job.route)) || pageNameOf(first, job.route);
    const pageId = pageIdOf({ ...job, name });
    const rootId = pageId;
    const seen = new Map([[firstSig, rootId]]);
    const depthOf = new Map([[rootId, 0]]);
    /* Every line a kept state shows, numbers masked: a press past the first is new only when it adds a line. */
    const shownWords = new Set();
    const show = (lines) => {
      for (const line of lines) shownWords.add(masked(line));
    };
    const firstLines = linesOf(first);
    show(firstLines);
    /* The surfaces already opened from one list's rows: the same sheet from the next row is the same state with other data. */
    const listOpened = new Set();
    const turnedSeen = new Set();
    const seenSig = (id) => [...seen].find(([, one]) => one === id)?.[0] ?? null;
    /* The states whose controls were pressed (or are being pressed). */
    const visited = new Set();
    screens.push({
      id: rootId,
      label: name,
      note: job.steps.length > 0 ? `The ${name} page, reached from ${job.route} by ${describeSteps(job.steps)}` : `The page at ${job.route}`,
      route: job.route,
      kind: name,
      stateKind: "page",
      expect: [...firstLines].filter((line) => line.length <= 60 && !datedText(line)).slice(0, 2),
      steps: [...job.steps],
    });
    const root = { id: rootId, steps: [...job.steps], chain: [{ sig: firstSig, steps: [...job.steps], surfaces: first.surfaces.length, route: first.route ?? null, stack: first.stack ?? null }], lines: firstLines, sig: firstSig, depth: 0, surfaces: first.surfaces.length, route: first.route ?? null, stateKind: "page", surfaceTitle: openSurface(first).top?.title ?? null, parentControls: null, parentSurfaces: 0, path: [] };
    /* The root's controls not yet pressed: each keeps a place in the page's budget, so a door met late on the page is never left
       out because the doors before it led deep. */
    let rootLeft = 0;
    const roomFor = (state) => screens.length < perPage - (state.depth > 0 ? rootLeft * KEPT_PER_DOOR : 0);

    /* The way back to `state` from the screen `tree` shows, the way a person goes back: when the screen reads as one of the
       states on the way to it (`chain`, the page first), the presses from there on are pressed again on the live app; else Back
       leaves the surface on top, as a swipe or the system back does, until the screen reads as one of them. Each step is
       confirmed by the tree. When none of that leads there, the state is reached from the page's start by its presses (`open`). */
    const backTo = async (state, tree) => {
      const chain = state.chain ?? [{ sig: state.sig, steps: state.steps, surfaces: state.surfaces }];
      /* A state only a reload brought back last time is not looked for on the live app again. */
      if (state.depth > 0 && (reloadedFor.get(steadyOf(state.sig)) ?? 0) >= 2) {
        trace?.({ to: state.id, by: "open", from: "it changes the app's data each time it is reached" });
        return open(job.route, state.steps, state.sig, { reloadFirst: true });
      }
      const at = (here) => (here ? chain.map((one) => steadyOf(one.sig)).lastIndexOf(steadyOf(lookOf(here))) : -1);
      let here = tree && !(typeof tree.outside === "string" && tree.outside) ? tree : null;
      /* A page pushed over the page's start (its navigation deeper than the start's, `stack`) is left by Back too. */
      const pushedBy = (one) => (Number.isFinite(one?.stack) && Number.isFinite(chain[0].stack) ? Math.max(0, one.stack - chain[0].stack) : 0);
      const most = (here?.surfaces.length ?? 0) + pushedBy(here);
      for (let backs = 0; here && backs <= most; backs += 1) {
        const from = at(here);
        if (from === chain.length - 1) {
          trace?.({ to: state.id, by: backs > 0 ? "back" : "already" });
          return here;
        }
        if (from !== -1) {
          let ok = true;
          for (let next = from + 1; next < chain.length && ok; next += 1) {
            const step = chain[next].steps.at(-1);
            try {
              /* A press on the screen as read: found on the tree in hand and pressed at once, with no beat after it, since the
                 settle that follows waits for the state it should show. Any other step runs as the capture runs it. */
              const target = "click" in step ? findTarget(here, { name: step.click, kind: "control", roles: step.role ? [step.role] : CLICK_ROLES, within: step.within, nth: step.nth }).node : null;
              const pressed = target ? await driver.act({ node: target, action: "tap", keepScroll: true }) : null;
              if (!pressed?.ok) await runDeviceSteps(driver, [step], { dismissals, clock });
              here = await settle({ want: chain[next].sig });
              ok = steadyOf(lookOf(here)) === steadyOf(chain[next].sig);
            } catch (error) {
              if (error?.fatal) throw error;
              ok = false;
            }
          }
          if (ok) {
            trace?.({ to: state.id, by: `${backs > 0 ? "back, then " : ""}${chain.length - 1 - from} press(es) again` });
            return here;
          }
          break;
        }
        /* Back leaves a surface on top, or a page pushed over the one wanted (another address). */
        const wanted = chain[chain.length - 1].route;
        if (here.surfaces.length === 0 && !(here.route && wanted && pathOf(here.route) !== pathOf(wanted)) && pushedBy(here) === 0) break;
        const went = await driver.act({ action: "key", text: "Back" }).catch(() => null);
        if (!went?.ok) break;
        /* Taken as soon as it reads as one of the states on the way. */
        here = await settle({ from: lookOf(here), lateMs: BACK_MS, wantAny: new Set(chain.map((one) => steadyOf(one.sig))) }).catch(() => null);
      }
      /* The page's start with all it showed and more (a row a press added, such as a second stone) is the page with the app's data
         grown: it is taken as it reads now, since a reload would take back the data the doors behind it depend on (a picker that
         shows only once the product has a second stone). A line changed or gone (a value picked, a row removed) still reloads. */
      if (state.depth === 0 && here && !(typeof here.outside === "string" && here.outside) && here.surfaces.length === state.surfaces && pushedBy(here) === 0 && pathOf(here.route ?? "") === pathOf(state.route ?? here.route ?? "")) {
        const nowLines = linesOf(here);
        const nowControls = new Set(controlsOf(here).map(identity));
        if (nowLines.size > state.lines.size && [...state.lines].every((line) => nowLines.has(line)) && [...(state.controls ?? [])].every((one) => nowControls.has(one))) {
          trace?.({ to: state.id, by: "as it reads now (a press added to the page)" });
          return here;
        }
      }
      trace?.({ to: state.id, by: "open", from: tree ? `${tree.surfaces.length} surfaces, ${state.surfaces} wanted` : "nothing" });
      return open(job.route, state.steps, state.sig);
    };

    /*
     * One state's controls, pressed in turn while the app shows the state (`tree`). A press that opens a new state that may hold
     * more is followed at once, from where the press left the app, and its controls pressed the same way; then the app is brought
     * back to this state (`backTo`). Returns the tree the app shows when done.
     */
    const visit = async (state, tree) => {
      visited.add(state.id);
      let now = tree;
      const all = controlsOf(now);
      state.controls = new Set(all.map(identity));
      /* A state on the same surface as the one before it offers only the controls it brought; a surface it opened offers all. */
      const offered = state.parentControls && state.surfaces <= state.parentSurfaces ? all.filter((one) => !state.parentControls.has(identity(one))) : all;
      /* A long list of rows alike (one role, one name with its numbers masked): two of them show what a row does. Nameless
         controls in one run after the same neighbor (a row of photos) are such a list whatever its length, since how many there
         are is the app's data: two of them. */
      /* Boxes or options to tick in one surface (a list of collections) are such a list too, whatever its length: each row is the
         same choice on other data. Rows whose names differ only in their numbers are not sampled below `LIST_ROWS`: one photo of
         a few may offer what the others do not (a video's own tools). */
      const nameless = (one) => !titled(one.label) && !one.tag;
      const ticks = (one) => SELECTION.has(one.role) && one.role !== "switch";
      const rowKey = (one) => (nameless(one) ? `near|${nearStepFor(now, one)?.click ?? one.role}` : ticks(one) ? `tick|${one.role}|${one.surface ?? ""}` : `${one.role}|${masked(titled(one.label))}`);
      const count = new Map();
      for (const one of offered) count.set(rowKey(one), (count.get(rowKey(one)) ?? 0) + 1);
      const listOf = (one) => {
        const n = count.get(rowKey(one)) ?? 0;
        if (nameless(one)) return n > 2;
        if (ticks(one)) return n >= TICK_ROWS;
        return n > LIST_ROWS;
      };
      const taken = new Map();
      const sampled = offered.filter((one) => {
        if (!listOf(one)) return true;
        taken.set(rowKey(one), (taken.get(rowKey(one)) ?? 0) + 1);
        return taken.get(rowKey(one)) <= 2;
      });
      /* Which of the controls alike each one is, so it is found again on a fresh read. A control that puts the surface away
         (Close, Cancel, Done, a Back inside it) is pressed last: what it leads to is the state below, where the walk goes next
         anyway, so no way back to this surface is paid for it. */
      const putsAway = (one) => state.surfaces > 0 && (ENDS_LABEL.test(titled(one.label)) || isBack(one));
      const ordered = [...sampled.filter((one) => !putsAway(one)), ...sampled.filter(putsAway)];
      const tries = ordered.slice(0, presses).map((control) => {
        const at = all.filter((one) => identity(one) === identity(control)).indexOf(control);
        return { control, at };
      });
      if (state.depth === 0) rootLeft = tries.length;
      /* The states above this one, page first: a press that only goes back to one of them may still be on its way elsewhere. */
      const above = new Set((state.path ?? []).map((one) => steadyOf(one)));
      let atState = true;
      for (const { control, at } of tries) {
        if (state.depth === 0) rootLeft -= 1;
        if (!roomFor(state)) break;
        const label = titled(control.label);
        /* A back control on the page leaves it; inside an open surface it may lead to another view of that surface (a list's
           upper level), so there it is pressed like any other. */
        if (skipped(label) && !skippedPresses.some((one) => one.label === label && one.from === state.id))
          skippedPresses.push({ route: job.route, steps: [...state.steps], label, from: state.id });
        if (SIGN_OUT.test(label) || skipped(label) || (isBack(control) && state.surfaces === 0)) continue;
        if (!atState) {
          try {
            now = await backTo(state, now);
          } catch (error) {
            if (error?.fatal) throw error;
            break;
          }
          atState = true;
          /* The state could not be shown as it was: a press changed the app's data for good (a reload keeps it). When the screen is
             still that state's surface with this control on it, the state is taken as it now reads, so the way back to it is the
             live app's again and not a reload per control. */
          const nowSig = lookOf(now);
          const sameSurface = now?.surfaces?.length === state.surfaces && (state.surfaces === 0 || titled(openSurface(now).top?.title) === titled(state.surfaceTitle)) && pathOf(now?.route ?? "") === pathOf(state.route ?? now?.route ?? "");
          if (steadyOf(nowSig) !== steadyOf(state.sig) && sameSurface && controlsOf(now).some((one) => identity(one) === identity(control))) {
            log(`note ${state.id}: it shows other data than when it was found, after a press changed the app's data; taken as it reads now`);
            const last = state.chain[state.chain.length - 1];
            state.chain[state.chain.length - 1] = { ...last, sig: nowSig };
            state.sig = nowSig;
            if (!seen.has(nowSig)) seen.set(nowSig, state.id);
          }
        }
        let live = controlsOf(now).filter((one) => identity(one) === identity(control))[at];
        if (!live) continue;
        const step = stepFor(now, live);
        if (!step) continue;
        const origin = originFor(now, live);
        const typing = SEARCH_ROLES.has(live.role) || live.role === "textbox";
        /* `hold`: a hand-over the press makes (a share sheet, an alert, a link out) is said by the app's canvas part and never
           shown, so the app stays in front and needs no new start (drivers that cannot hold one ignore it). */
        const press = (node) => driver.act(typing ? { node, action: "setText", text: "a", hold: true } : { node, action: "tap", keepScroll: true, hold: true });
        let acted = await press(live);
        if (!acted?.ok) {
          /* A press the app refused, most often because the screen moved on after it was read: the state is reached again and the
             same control pressed once more, so a door is never lost to a stale read. */
          try {
            now = await open(job.route, state.steps, state.sig);
          } catch (error) {
            if (error?.fatal) throw error;
            break;
          }
          live = controlsOf(now).filter((one) => identity(one) === identity(control))[at];
          acted = live ? await press(live) : { ok: false, why: "it is not on the screen once the state is opened again" };
          if (!acted?.ok) {
            log(`note ${label || describeNode(control)}: not pressed (${acted?.why ?? "no answer"})`);
            atState = false;
            continue;
          }
        }
        const pressedOn = now;
        const before = lookOf(now);
        let after;
        let over = null;
        try {
          const timing = {};
          const pressedAt = clock.now();
          after = await settle({ from: before, past: above, timing });
          trace?.({ pressed: label || describeNode(live), answered: timing.answered ?? null, settled: clock.now() - pressedAt });
          /* A surface outside the app (the system photo picker, a share sheet, a permission alert) leaves the app's tree as it
             was: only a press that changed nothing in the tree is checked against the phone's picture, and that picture is
             compared with the one this state showed before, taken once per state. A field that took the focus brings up the
             system keyboard, which is the app's own doing. */
          const focused = typing || after.keyboard === true || ((after.nodes ?? []).some((one) => one.focused) && !(now.nodes ?? []).some((one) => one.focused));
          /* The app said it asked the system for a surface (its canvas part sees the call): no picture needed. */
          if (typeof after?.handedOver === "string" && after.handedOver) over = { why: `the app handed over to ${after.handedOver}`, hidden: [], prompt: null };
          const still = lookOf(after) === before && !focused;
          /* A change too small to be the app's answer (a busy word, no surface, no control, the same address) is what the app
             shows while the system draws over it: checked the same way. */
          const slight =
            !still && !focused && after.surfaces.length === now.surfaces.length && pathOf(after.route ?? "") === pathOf(now.route ?? "") &&
            controlsOf(after).every((one) => state.controls.has(identity(one))) &&
            /* A word or two more on the screen; a box ticked or a switch turned with no new words is the app's own answer. */
            ((added) => added >= 1 && added <= 2)([...linesOf(after)].filter((line) => !linesOf(now).has(line)).length);
          if (!over && (still || slight || covered?.cheap)) {
            /* With the app's own quiet signal (nothing on its way since the press) and its canvas part saying hand-overs and the
               app losing the front, the picture is the last net, watched to `SURFACE_LATE_MS` after the press; without them, for
               what is left of `LATE_MS` after the tree's own late watch. */
            const pictureMs = driverSays.quiet ? Math.max(0, SURFACE_LATE_MS - (clock.now() - pressedAt)) : Math.max(0, LATE_MS - LATE_CHANGE_MS);
            over = await outside(after, { late: still, sig: before, lateMs: still ? pictureMs : 0 });
            /* The picture moved before the tree did (a slow app pushing its own screen): when the tree has changed since, the app
               drew it, not the system. */
            if (over && still && !over.prompt) {
              /* Given as long as a slow app gets on the way to a known state: a sheet of its own may be on its way still. */
              const later = await settle({ from: before, lateMs: SLOW_MS });
              if (lookOf(later) !== before) {
                after = later;
                over = null;
              }
            }
          } else if (typeof after?.outside === "string" && after.outside) over = { why: after.outside };
        } catch (error) {
          if (error?.fatal) throw error;
          /* The app stopped answering after the press: it sent the person to another app (a browser, a mail app), which leaves it
             in the background. Said and not followed, as any surface outside the app. */
          over = { why: `the app stopped answering after the press (${String(error?.message ?? error).split("\n")[0]}), as when it opens another app` };
        }
        if (over) {
          log(`skip ${label || describeNode(live)}: it opens a surface outside the app (${over.why})`);
          lastOutside = { route: job.route, steps: [...state.steps, step], label: label || describeNode(live) };
          outsidePresses.push(lastOutside);
          /* A hand-over the app's canvas part held never reached the system: the app is still in front, as the press left it. */
          if (after?.handOverHeld === true) {
            now = after;
            atState = lookOf(after) === state.sig;
            continue;
          }
          await restart();
          now = null;
          atState = false;
          continue;
        }
        /* Typing that changed nothing but the field itself: a form's field, not a search over a list. What was typed is taken
           back, so no later press works on data the explorer made up (a report number of "a"). */
        if (typing) {
          const typed = (tree) => [...linesOf(tree)].filter((line) => line !== "a").sort().join("\n");
          if (typed(after) === typed(pressedOn)) {
            const atField = (pressedOn.nodes ?? []).filter((one) => identity(one) === identity(live)).indexOf(live);
            const field = (after.nodes ?? []).filter((one) => identity(one) === identity(live))[atField];
            const put = field ? await driver.act({ node: field, action: "setText", text: typeof live.value === "string" ? live.value : "" }).catch(() => null) : null;
            now = put?.ok ? await settle() : after;
            atState = lookOf(now) === state.sig;
            continue;
          }
        }
        const sig = lookOf(after);
        /* What a press tried that showed nothing new, said in the closing lines so a reviewer sees it was pressed. */
        const triedOnly = (why) => {
          if (DISMISS_LABEL.test(label) || nothingNew.some((one) => one.label === (label || describeNode(live)) && one.from === state.id && one.why === why)) return;
          nothingNew.push({ route: job.route, steps: [...state.steps, step], label: label || describeNode(live), why, from: state.id });
        };
        if (sig === state.sig) {
          /* Nothing changed: the app still shows the state, so the next press needs no way back. */
          triedOnly("nothing on the screen changed");
          now = after;
          continue;
        }
        now = after;
        atState = false;
        const steps = [...state.steps, step];
        /* Back on the page's own address (a sheet route closed) is going back, never a page found. */
        const left = after.route != null && pathOf(after.route) === pathOf(job.route) ? null : leftPage(pressedOn, after, live);
        /* With pages named (--routes), a page pushed from this one (the app's navigation is deeper after the press, `stack`, so Back
           returns) is a state of this page, as a sheet presented as a route is, so the doors behind it are found too. A page that
           replaced this one, or a sign-out page, stays a page found. */
        const pushed =
          Boolean(left?.route) && namedSet.size > 0 && !SIGN_OUT_ROUTE.test(left.route) && Number.isFinite(after.stack) && Number.isFinite(pressedOn.stack) && after.stack > pressedOn.stack;
        if (left && !pushed) {
          if (left.route) {
            if (!SIGN_OUT_ROUTE.test(left.route) && !links.has(left.route)) links.set(left.route, label || describeNode(live));
          } else found.push({ route: job.route, steps, name: headingOf(after) ?? label });
          continue;
        }
        const surfaces = after.surfaces.length;
        /* A surface another page already kept (an account menu the whole app shares) is that page's. */
        if (surfaces > 0 && surfacesSeen.has(sig) && surfacesSeen.get(sig) !== job.key) continue;
        if (surfaces > 0 && !surfacesSeen.has(sig)) surfacesSeen.set(sig, job.key);
        const lines = linesOf(after);
        let to = seen.get(sig);
        /* Back on a state above this one, numbers aside (a sheet closed, a count moved): nothing new. */
        /* A choice that closes its surface and shows on the state below (a value picked from a sheet, handed back): the state below
           with the choice made is a state of its own, once per surface, when anything it shows changed, numbers included, since
           the value handed back is often one. Back on the state below exactly as it was: nothing new. */
        const below = !to && surfaces < state.surfaces ? [...(state.chain ?? [])].reverse().find((one) => one.surfaces === surfaces && one.sig !== state.sig) : null;
        const chose = Boolean(below) && below.sig !== sig && !listOpened.has(`chose|${state.id}`);
        if (!chose && above.has(steadyOf(sig))) {
          if (surfaces < state.surfaces) triedOnly("it closed its surface and the screen below shows nothing new");
          if (!to) continue;
        }
        /* Controls turned on that no kept state had turned on (a box ticked): new, though no word changed. */
        const turned = sig.split("|on:")[1] ?? "";
        /* A control that was not there before (a Save once a photo is picked) is new, whatever its words repeat elsewhere. */
        const broughtControl = controlsOf(after).some((one) => !state.controls.has(identity(one)));
        const adds = chose || broughtControl || (turned !== "" && !turnedSeen.has(turned)) || surfaces > state.surfaces || [...lines].some((line) => !shownWords.has(masked(line)));
        if (!to && !adds) continue;
        const short = [...lines].filter((line) => line.length <= 60);
        if (!to && short.length === 0) continue;
        let child = null;
        if (!to) {
          const top = openSurface(after).top;
          const surfaceTitle = surfaces > 0 && top?.title && top.title !== state.surfaceTitle ? titled(top.title) : null;
          const added = [...lines].find((line) => !state.lines.has(line) && line.length <= 40 && !datedText(line));
          const roleWord = { tab: "Tab", checkbox: "Option", switch: "Switch", link: "Link", cell: "Row" }[live.role] ?? "Control";
          const stateLabel = titled(surfaceTitle || (label && !datedText(label) ? label : added) || `${name} ${roleWord}`).split(" ").slice(0, 6).join(" ");
          /* Rows of one list open one surface with other data; controls that only share a name open different ones. A surface
             with no title of its own is told by what the press opened (`whatOpened`). */
          const listKey = chose ? `chose|${state.id}` : `${live.role}|${masked(label)}|${surfaceTitle ? masked(stateLabel) : whatOpened(state.lines, lines)}`;
          if (listOpened.has(listKey)) {
            triedOnly(chose ? "a choice from the same surface was kept already" : "it shows the same view as a control alike, with other data");
            continue;
          }
          listOpened.add(listKey);
          show(lines);
          if (turned) turnedSeen.add(turned);
          to = `${pageId}-${idPart(stateLabel)}`;
          for (let n = 2; screens.some((one) => one.id === to); n += 1) to = `${pageId}-${idPart(stateLabel)}-${n}`;
          seen.set(sig, to);
          let stateKind;
          if (surfaces > state.surfaces) stateKind = MENU_SURFACES.has(String(top?.role ?? "").toLowerCase()) ? "menu" : "dialog";
          else if (state.surfaces > 0 && surfaces >= state.surfaces) stateKind = state.stateKind === "page" ? "dialog" : state.stateKind;
          else if (typing) stateKind = "search";
          else if (live.role === "tab") stateKind = "tab";
          else if (SELECTION.has(live.role)) stateKind = "selection";
          else stateKind = "page";
          const surface = stateKind === "dialog" || stateKind === "menu" ? titled(top?.title) : "";
          const fresh = [...lines].filter((line) => !state.lines.has(line) && line.length <= 60 && !datedText(line));
          screens.push({
            id: to,
            label: stateLabel.slice(0, 48),
            note: `${typing ? "After searching in" : "After pressing"} ${label.split(/[.!?]\s/)[0].replace(/[.!?]$/, "") || describeNode(live)}`,
            route: job.route,
            kind: name,
            stateKind,
            ...(surface ? { surface } : {}),
            steps,
            expect: (fresh.length > 0 ? fresh : short.filter((line) => !datedText(line))).slice(0, 2),
          });
          depthOf.set(to, state.depth + 1);
          /* A choice made is a leaf: what it shows is the state below, already walked. Depth counts what opens: a change inside
             the same surface that brings only a control or two (a Save that appears once a photo is picked) is followed past the
             depth too, as a person finishes what they started there, while the presses stay within a frame's twelve steps. */
          const brought = controlsOf(after).filter((one) => !state.controls.has(identity(one))).length;
          const finishing = surfaces === state.surfaces && pathOf(after.route ?? "") === pathOf(pressedOn.route ?? "") && brought >= 1 && brought <= FINISHING && steps.length < MAX_STEPS;
          if ((state.depth + 1 < depth || finishing) && !chose)
            child = { id: to, steps, chain: [...state.chain, { sig, steps, surfaces, route: after.route ?? null, stack: after.stack ?? null }], lines, sig, depth: state.depth + 1, surfaces, route: after.route ?? null, stateKind, surfaceTitle: top?.title ?? state.surfaceTitle, parentControls: state.controls, parentSurfaces: state.surfaces, path: [...(state.path ?? []), state.sig] };
        } else {
          /* A state reached again by fewer presses keeps the shorter way, and its arrow comes from the nearer state. */
          const reached = screens.find((one) => one.id === to);
          if (reached && reached.id !== rootId && reached.steps.length > steps.length) {
            reached.steps = steps;
            depthOf.set(to, state.depth + 1);
            for (let i = edges.length - 1; i >= 0; i -= 1) if (edges[i].to === to && (depthOf.get(edges[i].from) ?? 0) > state.depth) edges.splice(i, 1);
          }
          /* A state first met where the depth ended (its controls never pressed) and met again nearer the page's start is walked
             now, so what it holds is found whichever way led there first. */
          if (reached && to !== state.id && !visited.has(to) && state.depth + 1 < depth && !chose)
            child = { id: to, steps: reached.steps, chain: [...state.chain, { sig, steps: reached.steps, surfaces, route: after.route ?? null, stack: after.stack ?? null }], lines, sig, depth: state.depth + 1, surfaces, route: after.route ?? null, stateKind: reached.stateKind, surfaceTitle: openSurface(after).top?.title ?? state.surfaceTitle, parentControls: state.controls, parentSurfaces: state.surfaces, path: [...(state.path ?? []), state.sig] };
        }
        if (to !== state.id && (depthOf.get(to) ?? 0) > state.depth && !edges.some((one) => one.from === state.id && one.to === to))
          edges.push({ from: state.id, to, label: edgeLabel(live), ...(origin ? { origin } : {}) });
        /* The new state is on the screen now: its controls are pressed before anything else, with no way back to pay for. */
        if (child && roomFor(child)) now = await visit(child, after);
      }
      return now;
    };
    await visit(root, first);
    /* The walk reached each state by its presses from the page's start, going back by Back where the tree confirmed it. A sample
       of the deepest states is reached again the capture's way, from a fresh navigation stack, to prove their steps replay; one
       that does not show again is not kept. */
    const sample = screens.filter((one) => one.id !== rootId && seenSig(one.id)).sort((a, b) => b.steps.length - a.steps.length || screens.indexOf(a) - screens.indexOf(b)).slice(0, REPLAYED);
    for (const one of sample) {
      const want = seenSig(one.id);
      let ok = false;
      try {
        const got = await reach(job.route, one.steps, false, want);
        ok = steadyOf(lookOf(got)) === steadyOf(want);
      } catch (error) {
        if (error?.fatal) throw error;
      }
      if (ok) continue;
      log(`note ${one.label}: its presses do not show it again from the page's start, so it is not kept`);
      screens.splice(screens.indexOf(one), 1);
      for (let i = edges.length - 1; i >= 0; i -= 1) if (edges[i].to === one.id || edges[i].from === one.id) edges.splice(i, 1);
    }
    return { ...job, name, pageId, screens, edges, links: [...links.keys()], linkLabels: Object.fromEntries(links), found };
  };

  /* ---- the run */
  /** Presses that opened a surface outside the app: said in the output, never replayed. The last one, for a surface that stays. */
  const outsidePresses = [];
  /** Presses that showed nothing new (a choice that closed its sheet with nothing changed below): said, so they read as tried. */
  const nothingNew = [];
  /** Controls named in --skip that the walk met: never pressed, said in the closing lines. */
  const skippedPresses = [];
  let lastOutside = null;
  /** Under --routes, the pages a press opened that were not among those named: in the output and the closing lines. */
  const notExplored = [];
  const named = routes.map((one) => String(one).trim()).filter(Boolean);
  const namedSet = new Set(named);
  const firstRoutes = named.length > 0 ? named : ["/", ...(ownRoutes ? routeFiles(appRoot, { adapter }) : [])];
  const pending = [];
  const queued = new Set();
  const enqueue = (job) => {
    const key = job.steps.length > 0 ? `${job.route} ${JSON.stringify(job.steps)}` : job.route;
    if (queued.has(key)) return;
    queued.add(key);
    pending.push({ ...job, key });
  };
  for (const route of firstRoutes) if (!SIGN_OUT_ROUTE.test(route)) enqueue({ route, steps: [] });
  const results = [];
  const templates = new Set();
  while (pending.length > 0) {
    const job = pending.shift();
    /* A record of a template already explored stands for every one; a page the person named is explored whatever its template. */
    const template = job.steps.length > 0 ? job.key : templateOf(job.route);
    if (!namedSet.has(job.route) && templates.has(template)) continue;
    if (results.length >= maxPages) break;
    templates.add(template);
    let result;
    try {
      result = await explorePage(job);
    } catch (error) {
      /* A surface that outlives the app ends the run with what it found so far, written as usual, and the reason. */
      if (!error?.stuck) throw error;
      log(`stop ${job.route}: ${error.message}`);
      return { ...outputOf(results, { table, appDir, readySteps, deviceKind, outsidePresses, notExplored, nothingNew, skippedPresses }), stopped: error.message };
    }
    results.push(result);
    const shown = `${job.route}${job.steps.length > 0 ? ` (${describeSteps(job.steps)})` : ""}`.padEnd(28);
    if (result.redirect || result.alias) {
      log(`same ${shown} ${result.redirect ? `sends the app on to ${result.redirect}` : `shows what ${result.alias} shows`}`);
      if (result.redirect) enqueue({ route: result.redirect, steps: [] });
      continue;
    }
    if (result.notPage) {
      log(`off  ${shown} ${result.notPage}`);
      continue;
    }
    log(`${result.error ? "FAIL" : "ok  "} ${shown} ${result.screens.length} state(s), ${result.edges.length} press(es)${result.error ? `: ${result.error}` : ""}`);
    if (named.length === 0) {
      for (const link of result.links) enqueue({ route: link, steps: [] });
      for (const page of result.found) enqueue(page);
    } else
      /* Pages a press opens outside the pages named: not explored (naming pages narrows the run to them, as on the web), said. */
      for (const link of result.links)
        if (!namedSet.has(link) && !notExplored.some((one) => one.route === link)) notExplored.push({ route: link, from: job.route, label: result.linkLabels?.[link] ?? link });
  }
  return outputOf(results, { table, appDir, readySteps, deviceKind, outsidePresses, notExplored, nothingNew, skippedPresses });
}

/**
 * The explored pages as the web explorer writes them: one flow per page, a page of one screen with the others of its kind under
 * "Pages", an id met twice renamed, each address page's screens naming the file that draws it (`source`).
 */
function outputOf(results, { table, appDir, readySteps, deviceKind = null, outsidePresses = [], notExplored = [], nothingNew = [], skippedPresses = [] }) {
  const ids = new Set();
  const flows = [];
  const singles = [];
  const pages = [];
  for (const result of results.filter((one) => one.screens.length > 0)) {
    if (!pages.includes(result.route)) pages.push(result.route);
    const renamed = new Map();
    for (const one of result.screens) {
      if (!ids.has(one.id)) {
        ids.add(one.id);
        continue;
      }
      let id = `${one.id}-2`;
      for (let n = 3; ids.has(id); n += 1) id = `${one.id}-${n}`;
      renamed.set(one.id, id);
      ids.add(id);
      one.id = id;
    }
    const edges = result.edges.map((one) => ({ ...one, from: renamed.get(one.from) ?? one.from, to: renamed.get(one.to) ?? one.to }));
    /* A page reached by presses is drawn by another file than its address's, which nothing here can name. */
    const file = result.steps.length === 0 ? sourceOf(table, result.route) : null;
    for (const one of result.screens) {
      /* Every state is a frame of the phone or tablet it was found on, so the canvas files it under that device's tab. */
      if (deviceKind) one.device = deviceKind;
      if (file) one.source = [appDir ? path.join(appDir, file) : file];
      if (readySteps.length > 0) one.steps = [...readySteps, ...one.steps];
    }
    if (result.screens.length <= 1) {
      singles.push(...result.screens);
      continue;
    }
    const pressed = edges.some((one) => !String(one.label).startsWith("When"));
    flows.push({
      id: `page-${result.pageId}`,
      title: result.name || result.route,
      note: result.steps.length > 0 ? `What the ${result.name} page shows and what pressing its controls opens` : `What ${result.route} shows and what pressing its controls opens`,
      screens: result.screens,
      ...(pressed ? { edges } : { edges: [], groupedOnly: true }),
    });
  }
  if (singles.length > 0) {
    for (const one of singles) one.kind = "Pages";
    flows.push({ id: "pages", title: "Pages", note: "Pages with one state, side by side", screens: singles, edges: [], groupedOnly: true });
    if (singles.length === 1) singles[0].soloKind = true;
  }
  const kinds = [...new Set(flows.flatMap((flow) => flow.screens.map((one) => one.kind)))].map((id) => ({ id, whatBelongs: id === "Pages" ? "Pages with one state" : `The states of ${id}` }));
  const output = {
    generatedAt: new Date().toISOString(),
    appUrl: null,
    pages,
    kinds,
    flows,
    ...(outsidePresses.length > 0 ? { outside: outsidePresses } : {}),
    ...(notExplored.length > 0 ? { notExplored } : {}),
  };
  /* For the run's closing lines only: not written with the canvas, whose file keeps the web explorer's shape. */
  Object.defineProperty(output, "nothingNew", { value: nothingNew, enumerable: false });
  Object.defineProperty(output, "skipped", { value: skippedPresses, enumerable: false });
  return output;
}

/* ------------------------------------------------------------------ the command */

const USAGE =
  "Usage:\n" +
  "  node <skill>/tool/explore-device.mjs --canvas <slug>                 every page it can find, written to generated/<slug>.json\n" +
  "  node <skill>/tool/explore-device.mjs --canvas <slug> --routes /a,/b  only those pages\n" +
  "  options: --depth 2 --presses 30 --per-page 100 --pages 60 --skip \"Sign out\" --ready <target> --start '<steps JSON>'";

async function main(argv) {
  const say = (message) => {
    console.error(`explore-device: ${message}`);
    process.exit(2);
  };
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`explore-device: finds a phone or tablet app's canvas from the running app. ${USAGE}`);
    process.exit(0);
  }
  if (!argv.includes("--canvas") && !argv.includes("--routes")) say(`name the canvas to write (--canvas <slug>) or the pages to explore (--routes /a,/b). ${USAGE}`);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const numberOf = (name, fallback) => {
    const value = Number(argOf(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const slug = argOf("canvas") ?? "product";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) say(`refusing --canvas "${slug}": a canvas slug is lowercase letters, digits and dashes`);
  let start = [];
  try {
    start = JSON.parse(argOf("start") ?? "[]");
  } catch {
    say(`--start takes the steps as JSON, like '[{"click": "Edit"}]'`);
  }

  const { projectFrom } = await import("./project-root.mjs");
  const { loadSettings } = await import("./project-settings.mjs");
  const { adapterFor } = await import("./platforms/index.mjs");
  const { root, canvasDir } = projectFrom({ argv });
  const settings = loadSettings(canvasDir, "explore-device");
  const adapter = await adapterFor(root, { settings });
  if (!adapter) say(`${root} is no project this skill knows: no package.json, Xcode project, Gradle app, pubspec.yaml or index.html`);
  if (adapter.platform === "web") say(`this is a web app (${adapter.why}): it is explored in the browser, node <skill>/tool/explore.mjs --canvas ${slug}`);
  try {
    writesGate({ capabilities: adapter.capabilities, settings, root, adapter });
  } catch (error) {
    say(error.message);
  }

  const { loadDismissals } = await import("./browser-guards.mjs");
  const { deviceFor } = await import("./device/index.mjs");
  const { openDriver } = await import("./drivers/index.mjs");
  const device = deviceFor(settings, adapter.platform);
  const ready = await device.ready();
  if (!ready?.ok) say(`${ready?.why ?? "the device is not ready"}${ready?.fix ? `: ${ready.fix}` : ""}`);
  const ctx = { platform: adapter.platform, root, settings, device };
  const driver = typeof adapter.openDriver === "function" ? await adapter.openDriver(ctx) : await openDriver(ctx);
  const started = Date.now();
  const appId = driver.runtime?.appId ?? settings.simulator?.bundleId ?? settings.simulator?.app ?? settings.emulator?.app ?? null;
  let explored;
  let failed = null;
  /* The status bar held still for the run, so two pictures of a still screen are the same and a press's picture is compared
     with the one before it by its bytes. */
  const quieted = device.platform === "ios" && typeof device.quietStatusBar === "function" ? await device.quietStatusBar() : { ok: false };
  /* No first-use tip and no permission prompt over a press: the tips marked seen and the app's declared permissions granted. */
  const { readyForRun } = await import("./device/index.mjs");
  const permissions = await readyForRun(device, appId);
  if (permissions) console.log(permissions);
  try {
    await driver.prepare();
    explored = await exploreDevice({
      driver,
      root,
      adapter,
      settings,
      routes: (argOf("routes") ?? "").split(","),
      depth: numberOf("depth", 2),
      presses: numberOf("presses", 30),
      perPage: numberOf("per-page", PER_PAGE),
      maxPages: numberOf("pages", 60),
      skip: (argOf("skip") ?? "").split(","),
      ready: argOf("ready"),
      start,
      dismissals: loadDismissals(canvasDir, slug, "explore-device"),
      device,
      appId,
      deviceKind: ready?.device?.kind ?? null,
      covered:
        device.platform === "ios" ? pictureCheck(device, path.join(canvasDir, "rounds", slug)) : device.platform === "android" && appId ? windowCheck(device, appId) : null,
    });
  } catch (error) {
    failed = String(error?.message ?? error).split("\n")[0];
  } finally {
    await driver.close();
    if (quieted.ok) await device.restoreStatusBar();
  }
  if (failed) say(failed);
  /* States removed on a reviewer's word stay out (explorer-removals.mjs). */
  const file = writeExplored(canvasDir, slug, explored);
  for (const line of closingLines(explored, { file: path.relative(root, file), seconds: (Date.now() - started) / 1000 })) console.log(line);
  if (explored.stopped) process.exit(1);
}

/**
 * The run's closing lines: what was found, where it was written, every press that opened a surface outside the app (never
 * followed, so a person knows those controls were not explored), and, for a run that had to stop, why. Pure, for the tests and for
 * a caller that prints them itself.
 */
export function closingLines(explored, { file, seconds = null } = {}) {
  const states = explored.flows.reduce((sum, one) => sum + one.screens.length, 0);
  const pressed = explored.flows.reduce((sum, one) => sum + one.edges.length, 0);
  const lines = [`\nexplored ${explored.pages.length} page(s): ${states} state(s), ${pressed} press(es)${seconds === null ? "" : ` in ${seconds.toFixed(0)}s`}`, `wrote ${file}`];
  const outside = explored.outside ?? [];
  if (outside.length > 0) {
    lines.push(`not followed: ${outside.length} control(s) open a surface outside the app (a system picker, sheet, alert or another app), so what they lead to is not on the canvas:`);
    for (const one of outside) lines.push(`  ${one.label} on ${one.route}${one.steps.length > 1 ? ` (after ${describeSteps(one.steps.slice(0, -1))})` : ""}`);
  }
  const unexplored = explored.notExplored ?? [];
  if (unexplored.length > 0) {
    lines.push(`not explored: ${unexplored.length} page(s) a press opens are outside the pages named in --routes (add them to --routes to explore them):`);
    for (const one of unexplored) lines.push(`  ${one.route}, from ${one.label} on ${one.from}`);
  }
  const skippedOnes = explored.skipped ?? [];
  if (skippedOnes.length > 0) {
    lines.push(`not followed: ${skippedOnes.length} control(s) named in --skip were not pressed, so what they lead to is not on the canvas:`);
    for (const one of skippedOnes) lines.push(`  ${one.label} on ${one.route}${one.steps.length > 0 ? ` (after ${describeSteps(one.steps)})` : ""}`);
  }
  const tried = explored.nothingNew ?? [];
  if (tried.length > 0) {
    lines.push(`pressed, nothing new: ${tried.length} control(s) were pressed and showed no state of their own, so they have no frame:`);
    for (const one of tried) lines.push(`  ${one.label} on ${one.route}${one.steps.length > 1 ? ` (after ${describeSteps(one.steps.slice(0, -1))})` : ""}: ${one.why}`);
  }
  if (explored.stopped) lines.push(`stopped early: ${explored.stopped}`);
  return lines;
}

/** How long a press that changed nothing in the tree is watched for a surface the system draws late, and how often. */
export const LATE_MS = 4000;
const LATE_GAP_MS = 400;

/**
 * The check that a press left the app on the screen, from the phone's own picture: the screen's words against the tree
 * (`coveredBy` in device/screen-words.mjs). A reader that cannot be built or run says so once and the run goes on unchecked.
 *
 * Given `before` (the screen read before a press that changed nothing in the tree), the phone is photographed until its picture
 * differs from that one or `lateMs` pass: a system picker or permission prompt can take seconds to come up, and an unchanged
 * picture needs no reading at all. A changed one is photographed until it holds still, then read, with the words from before,
 * so new lines the tree does not hold count (`coveredBy`'s `before`). Answers `{ why, ... }` when covered, else `{ words, bytes }`.
 */
export function pictureCheck(device, scratch, { reader = null, clock = realClock, lateMs = LATE_MS } = {}) {
  let said = false;
  let scale;
  let shots = 0;
  let kept = 0;
  /* `still`: the press changed nothing in the tree, so lines the picture prints that the tree does not hold (outside the app's own
     pictures) are a surface over it even with no picture from before; with no picture from before, the first one taken is the one
     a later change is told from, for `lateMs` when given. */
  const check = async (tree, { before = null, lateMs: waitMs, still = false } = {}) => {
    const watching = waitMs !== undefined;
    waitMs ??= lateMs;
    scale ??= typeof device.scale === "function" ? ((await device.scale().catch(() => null))?.scale ?? null) : null;
    const { coveredBy, screenWords } = await import("./device/screen-words.mjs");
    const read = reader ?? screenWords;
    mkdirSync(scratch, { recursive: true });
    const take = async () => {
      shots += 1;
      const file = path.join(scratch, `explore-check-${shots % 2}.png`);
      const shot = await device.screenshot(file);
      return shot?.ok && existsSync(file) ? { ...shot, file, bytes: readFileSync(file) } : null;
    };
    let shot = await take();
    if (!shot) return null;
    const from = before?.bytes ?? (watching && waitMs > 0 ? shot.bytes : null);
    if (from) {
      const until = clock.now() + waitMs;
      while (Buffer.compare(shot.bytes, from) === 0 && clock.now() < until) {
        await clock.sleep(LATE_GAP_MS);
        shot = (await take()) ?? shot;
      }
      if (before?.bytes && Buffer.compare(shot.bytes, before.bytes) === 0) return { words: before.words, bytes: before.bytes };
      /* Something moved: photographed until it holds still, so a sheet is read once it is up, not halfway in. */
      for (let tries = 0; tries < 5 && Buffer.compare(shot.bytes, from) !== 0; tries += 1) {
        await clock.sleep(LATE_GAP_MS);
        const next = await take();
        if (!next) break;
        const held = Buffer.compare(next.bytes, shot.bytes) === 0;
        shot = next;
        if (held) break;
      }
    }
    /* A picture kept before the press (`baseline`) is read only now, when it is needed, in the same call as the new one. */
    const lazy = before?.file && !before.words && existsSync(before.file);
    const answer = await read(lazy ? [before.file, shot.file] : [shot.file]);
    const picture = answer.ok ? answer.pictures.get(shot.file) : null;
    if (!picture || picture.error) {
      if (!said) console.log(`note: the phone's picture could not be read (${answer.why ?? picture?.error ?? "no answer"}), so presses that open a surface outside the app are not caught`);
      said = true;
      return null;
    }
    if (lazy) before.words = answer.pictures.get(before.file)?.words ?? null;
    const over = coveredBy({
      words: picture.words,
      tree,
      ...(scale > 0 ? { screen: { w: shot.w / scale, h: shot.h / scale }, scale } : {}),
      ...(before?.words ? { before: before.words } : {}),
      ...(still ? { still: true } : {}),
    });
    return over ?? { words: picture.words, bytes: shot.bytes };
  };
  /* The screen as it is now, kept unread (`{ bytes, file }`): the picture a later press is compared with. */
  check.baseline = async () => {
    mkdirSync(scratch, { recursive: true });
    kept += 1;
    const file = path.join(scratch, `explore-state-${kept}.png`);
    const shot = await device.screenshot(file).catch(() => null);
    return shot?.ok && existsSync(file) ? { file, bytes: readFileSync(file) } : null;
  };
  return check;
}

/**
 * Android's check that a press left the app: the window in front belongs to another app (the system's share sheet, photo picker
 * or permission dialog, a browser). Read from the window manager, so it costs no picture.
 */
export function windowCheck(device, appId) {
  const check = async () => {
    if (typeof device.focused !== "function") return null;
    const { windowOutside } = await import("./device/android-emulator.mjs");
    const why = windowOutside(await device.focused(), appId);
    return why ? { why, hidden: [], prompt: null } : null;
  };
  /* Read from the window manager, it costs no picture: every press is checked, whatever its tree did. */
  check.cheap = true;
  return check;
}

const realOf = (file) => {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};
if (process.argv[1] && realOf(process.argv[1]) === realOf(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
