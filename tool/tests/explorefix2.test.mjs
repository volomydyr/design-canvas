/**
 * The defects a blind exploration run met, each on its own: the explorer's scroll step, look lines that name the product's own
 * icons and pictures, refusals that name their element, a claim whose source writes an escape, and the open note's wording.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/* Read through the modules, so a function a version lacks fails its own test, not the whole file. */
import * as steps from "../steps.mjs";
import * as explore from "../explore-map.mjs";
import * as plain from "../platforms/web-plain.mjs";
import * as preflight from "../preflight-rules.mjs";
import * as live from "../live-pass.mjs";
import { allowReads } from "../network.mjs";
import { fullPlan } from "./plan-fixture.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (files) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix2-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
};

test("1. the explorer's scroll step finds the control the press finds: its role, within and nth", () => {
  assert.deepEqual(steps.scrollStepFor({ click: "Add category", role: "button", within: "#sheet", nth: 2 }), { scroll: "Add category", role: "button", within: "#sheet", nth: 2 });
  assert.deepEqual(steps.scrollStepFor({ click: "Save" }), { scroll: "Save" });
  assert.deepEqual(steps.scrollStepFor({ fill: "Amount", with: "12", within: "#sheet" }), { scroll: "Amount", within: "#sheet" });
  assert.doesNotThrow(() => steps.parseSteps([steps.scrollStepFor({ click: "Add category", role: "button", within: "#sheet", nth: 2 })], "a frame"));
});

test("2. a look may name the product's own icons by their file, and the product's own emoji pictures", () => {
  const root = scratch({ "src/app.html": "<main></main>\n" });
  const question = {
    id: "budget",
    surface: "Budget",
    title: "How Does Budget Read?",
    note: "Today",
    asked: "five directions",
    options: 1,
    today: { route: "/" },
    reuse: [{ what: "The page", file: "src/app.html" }],
    states: [{ id: "default", label: "Default", source: "src/app.html:1" }],
  };
  const plan = fullPlan(question, 0, { answers: "Budget as a ledger" }, root);
  const problems = (look) => explore.planProblems({ title: "Pocket", questions: [{ ...question, plan: [{ ...plan, look: { ...plan.look, ...look } }] }] }, { root }).problems.join("\n");
  const said = problems({ icons: "the product's own line icons (ICONS in src/app.html)", illustrations: "the category emoji each person picked, the product's own" });
  assert.doesNotMatch(said, /names no icon source/, said);
  assert.doesNotMatch(said, /names emoji or a drawing/, said);
  assert.doesNotMatch(said, /names no illustration source/, said);
  assert.match(problems({ icons: "the product's own icons" }), /names no icon source/, "an icon set named by nothing is still refused");
  assert.match(problems({ illustrations: "new emoji, one per category" }), /names emoji or a drawing of the agent's own/);
  assert.doesNotMatch(problems({ illustrations: "the product's own photos" }), /names no illustration source/, "the refusal's own example passes");
});

test("5. a refusal names the element it is about, by its tag and first words", () => {
  const question = { id: "q1", states: [{ id: "default" }], options: 2 };
  const report = (elements) => ({ fields: { label: "Look", note: "A look" }, stateNames: ["default"], replace: "element", page: null, productClasses: ["btn", "row"], states: { default: { elements, texts: ["Groceries"] } } });
  const button = { tag: "button", classes: [], style: null, role: null, type: "button", read: {}, inside: [], label: '<button> "Groceries $129"' };
  const lines = plain.judgeOption(report([button]), { question, file: "x/1-look.js", jobs: { button: ["btn"] }, inScreen: true, region: { at: "css=#main", dom: 0.9 } }).problems.join("\n");
  assert.match(lines, /a <button> with none of the product's button classes .*; the element: <button> "Groceries \$129"/);
  assert.match(lines, /draws over the whole screen instead of inside it \(2 element\(s\) and words of its own, first <button> "Groceries \$129"\)/);
});

test("6. a claim is found in a source that writes its apostrophe as an escape", () => {
  assert.equal(preflight.unescapeSource("'Passwords didn\\u2019t match.' <p>Don&rsquo;t &#8217; &#x2019;</p>"), "'Passwords didn’t match.' <p>Don’t ’ ’</p>");
  const root = scratch({ "src/app.js": "show('Passwords didn\\u2019t match. Try again.');\n" });
  const texts = preflight.loadProjectTexts(root, []);
  const scope = preflight.claimScope({ root, screen: { id: "pw", source: ["src/app.js"] }, texts });
  assert.equal(scope.has("Passwords didn’t match. Try again."), true);
  assert.equal(scope.has("Passwords did match"), false);
});

test("7. the open note says frames whose Open did not change are left alone, photographed again or not", () => {
  const line = live.describeLive({ visit: [], left: 15, eligible: 15, mode: "changed", why: "the frames whose Open changed since their last live visit" });
  assert.match(line, /^0 of 15 live Open destination\(s\) visited: the frames whose Open changed since their last live visit; 15 left alone, because their Open goes to the same address with the same presses as at their last live visit, photographed again or not/);
  const chosen = live.chooseLive({ screens: [{ id: "a", url: "/a" }], unproven: new Set(), address: null });
  assert.equal(chosen.why, "the frames whose Open changed since their last live visit");
});

test("at on a tab of a one-page app: a frame of that tab with more pressed may show the element; a page passed before it may not", () => {
  const map = { questions: [{ id: "history", today: { route: "/", steps: [{ click: "History" }] }, slot: "index.html:14", at: "css=main.history" }] };
  const frames = [
    { id: "history", route: "/", steps: [{ click: "History" }] },
    { id: "history-search", route: "/", steps: [{ click: "History" }, { fill: "Search", with: "a" }] },
    { id: "budget", route: "/", steps: [] },
    { id: "history-1-ledger", route: "/?explore=home/history/1-ledger&state=default", steps: [{ click: "History" }] },
  ];
  const found = { history: { "css=main.history": 1 }, "history-search": { "css=main.history": 1 }, budget: { "css=main.history": 0 }, "history-1-ledger": { "css=main.history": 1 } };
  assert.deepEqual(explore.atProblems({ slug: "home", map, frames, found }), []);
  assert.match(explore.atProblems({ slug: "home", map, frames, found: { ...found, budget: { "css=main.history": 1 } } }).join("\n"), /matches 1 element\(s\) on budget, a frame of another page/);
});

test("4. the check's pages load a page part from another host, as the capture does, and refuse data from it", () => {
  allowReads({ apps: ["http://localhost:4782"], hosts: [] });
  const request = (url, type, method = "GET") => ({ url: () => url, resourceType: () => type, method: () => method });
  const origin = "http://localhost:4782";
  assert.equal(plain.otherHost(request("https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js", "script"), origin), "load");
  assert.equal(plain.otherHost(request("https://fonts.googleapis.com/css2?family=Onest", "stylesheet"), origin), "load");
  assert.equal(plain.otherHost(request("https://fonts.gstatic.com/s/onest.woff2", "font"), origin), "load");
  assert.equal(plain.otherHost(request("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json", "fetch"), origin), "offline");
  assert.equal(plain.otherHost(request("http://localhost:4782/app.js", "script"), origin), null);
});

test("4b. the check's pages never send a write to another host, whatever the host or the kind of request", () => {
  allowReads({ apps: ["http://localhost:4782"], hosts: ["api.example.test"] });
  const request = (url, type, method = "GET", body = null) => ({ url: () => url, resourceType: () => type, method: () => method, postData: () => body });
  const origin = "http://localhost:4782";
  /* A read from a local port or an allowed host still loads. */
  assert.equal(plain.otherHost(request("http://localhost:4000/api/items", "fetch"), origin), "load");
  assert.equal(plain.otherHost(request("https://api.example.test/items", "fetch"), origin), "load");
  /* A write to the same places does not leave the machine: a local API, an allowed host, a form posted as a document, a beacon. */
  assert.equal(plain.otherHost(request("http://localhost:4000/api/items", "fetch", "POST", "{}"), origin), "offline");
  assert.equal(plain.otherHost(request("http://127.0.0.1:4000/api/items/3", "xhr", "DELETE"), origin), "offline");
  assert.equal(plain.otherHost(request("https://api.example.test/items", "fetch", "PUT", "{}"), origin), "offline");
  assert.equal(plain.otherHost(request("https://forms.example.test/submit", "document", "POST", "a=1"), origin), "offline");
  assert.equal(plain.otherHost(request("https://stats.example.test/collect", "ping", "POST", "x"), origin), "offline");
  /* A GraphQL save sent as a read method is a write too. */
  assert.equal(plain.otherHost(request("http://localhost:4000/graphql?query=" + encodeURIComponent("mutation Save { save { id } }"), "fetch"), origin), "offline");
});
