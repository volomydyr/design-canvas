/**
 * The plain web option check against the page the capture photographs:
 *
 *   2. a refusal names the element it is about, by its tag and first words;
 *   3. a size the product's own script fits to the type (set on one page and not on the other, by when its fonts arrived) is the
 *      product's, and so is an empty style it leaves behind.
 *
 * Opens browsers: run it alone. Needs the skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const { default: plainAdapter } = plain;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "fixtures", "option-bypass", "app");
const JS = readFileSync(path.join(FIXTURE, "app.js"), "utf8");
const HTML = readFileSync(path.join(FIXTURE, "index.html"), "utf8");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function budgetApp(extra = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix2-plain-")));
  made.push(root);
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "home"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain", appUrl: "http://localhost:4782" }));
  for (const [rel, text] of Object.entries(extra)) writeFileSync(path.join(root, rel), text);
  return root;
}
/* A whole-screen option that names no look is refused by itself (case 1 of explorefix-plain); the cases here judge what such an
   option draws, so that one line is left out of what they read. */
const NO_LOOK = /this option covers the whole screen without naming a look/;
async function check(root, question, name, text) {
  const file = path.join(root, "design-canvas", "project", "explore", "home", question.id, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const result = await plainAdapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "home", question, text, words: "", shared: false, inScreen: true });
  return { ...result, problems: result.problems.filter((line) => !NO_LOOK.test(line)) };
}
const BUDGET = { id: "budget", states: [{ id: "default" }], options: 2, device: "phone", viewport: { w: 390, h: 844 }, today: { route: "/", steps: [], fullPage: true }, slot: "index.html:14", at: "css=#main.budget" };
const SUNNY = `export const option = { label: "Sunny", note: "Coin yellow" };
export const replace = "element";
export const states = { default: ({ app }) => { const screen = app.budget(); screen.classList.add("look-sunny"); return screen; } };
`;

test("2. a refusal names the element it is about", { skip: NO_SKILL_DEPS }, async () => {
  const root = budgetApp();
  const result = await check(root, BUDGET, "1-raw.js", `export const option = { label: "Raw", note: "A raw button" };
export const replace = "element";
export const states = { default: () => '<main class="budget"><button type="button">Pay the rent</button><section class="hero"><div class="num">$1,212</div></section></main>' };
`);
  const said = result.problems.join("\n");
  assert.match(said, /a <button> with none of the product's button classes .*; the element: <button> "Pay the rent"/, said);
  assert.match(said, /draws over the whole screen instead of inside it \(2 element\(s\) and words of its own, first <button> "Pay the rent"\)/, said);
});

test("3. a type size the product's script fits, and an empty style it leaves, are the product's", { skip: NO_SKILL_DEPS }, async () => {
  /* The app fits the big amount to its box only on a page drawn after a mark is set, as an app fitting text once its fonts
     arrive would: the option's page has the fitted size, today's page does not. */
  const app = `${JS}
window.__canvasApp.budget = function () {
  var main = document.createElement("main");
  main.className = "budget";
  main.innerHTML = budgetHtml();
  var num = main.querySelector(".num");
  num.style.fontSize = "38px";
  main.querySelector(".hint").setAttribute("style", "");
  return main;
};
`;
  const root = budgetApp({ "app.js": app });
  const result = await check(root, BUDGET, "1-sunny.js", SUNNY);
  assert.deepEqual(result.problems, []);
});
