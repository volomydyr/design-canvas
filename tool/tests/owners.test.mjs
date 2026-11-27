/**
 * Tests for the owner readers of the web stacks other than React (tool/owners/{vue,svelte,angular,dom}.js). Each fixture is a
 * static page that fakes the fields its framework's development build keeps on elements (Vue 3.5 `__vnode` and
 * `__vueParentComponent`, Svelte 5 `__svelte_meta`, Angular's `window.ng` debug calls, or, for Angular production, the
 * `_nghost`/`_ngcontent` attributes); the plain page has only class names and a stylesheet. Each reader's five answers are read
 * in the page, then drawnParts measures the page through the stack's reader.
 *
 *   node --test tool/tests/owners.test.mjs
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { drawnPartNames, drawnParts } from "../drawn-parts.mjs";
import { ownerReader } from "../owners/index.mjs";

const SITE = "http://owners.test";
const PAGE_STYLE = "<style>body{margin:0;font:14px sans-serif} button,a,span,p,h1,header{display:block;height:30px;margin:6px 8px;width:160px}</style>";

/* ---------------------------------------------------------------- fixture pages */

const VUE = `<!doctype html><html><head>${PAGE_STYLE}</head><body>
<div id="app" data-v-app>
  <main id="screen">
    <h1 id="title">Orders</h1>
    <button id="save">Save</button>
    <button id="delete">Delete</button>
    <button id="hand">By hand</button>
    <section id="card"><button id="slotted">In the card</button><p id="hoisted">Static</p></section>
    <span id="pill">Paid</span>
  </main>
  <div id="legacy"><button id="legacy-button">Old</button></div>
</div>
<p id="outside">Not Vue</p>
<script>
  /* Vue keeps both fields on every element it mounts, not enumerable (shared.def). */
  const def = (el, key, value) => Object.defineProperty(el, key, { configurable: true, enumerable: false, writable: true, value });
  const $ = (id) => document.getElementById(id);
  const TEXT = Symbol.for("v-txt"), FRAGMENT = Symbol.for("v-fgt"), COMMENT = Symbol.for("v-cmt");
  const slot = (...children) => ({ type: FRAGMENT, key: "_default", children });
  const text = (words) => ({ type: TEXT, children: words });
  const app = { uid: 0, type: { name: "App", __file: "/src/App.vue" }, parent: null, vnode: { ctx: null, props: null } };
  const router = { uid: 1, type: { name: "RouterView" }, parent: app, vnode: { ctx: app, props: null } };
  const screen = { uid: 2, type: { __name: "OrdersScreen", __file: "/src/screens/OrdersScreen.vue" }, parent: router, vnode: { ctx: router, props: { title: "Orders" } } };
  const AppButton = { __name: "AppButton", __file: "/src/components/AppButton.vue" };
  const TrashIcon = { __name: "TrashIcon", render() {} };
  window.clicked = false;
  const save = { uid: 3, type: AppButton, parent: screen,
    vnode: { ctx: screen, props: { variant: "primary", class: "wide", style: "color: red", onClick() { window.clicked = true; }, "aria-label": "Save order", ref_key: "saveButton" } },
    subTree: { type: "button", children: [slot(text("Save"))] } };
  const del = { uid: 4, type: AppButton, parent: screen,
    vnode: { ctx: screen, props: { variant: "danger", size: "sm", icon: TrashIcon, disabled: true } },
    subTree: { type: "button", children: [{ type: COMMENT, children: "v-if" }, slot({ type: TrashIcon, props: { class: "size-4" }, children: null }, { type: "span", children: [text("Delete")] })] } };
  const card = { uid: 5, type: { name: "BaseCard", __file: "/src/components/BaseCard.vue" }, parent: screen, vnode: { ctx: screen, props: {} },
    subTree: { type: "section", children: [slot({ type: "button", children: "In the card" })] } };
  const pill = { uid: 6, type: { __file: "/src/components/status-pill.vue" }, parent: screen, vnode: { ctx: screen, props: { tone: "good" } }, subTree: { type: "span", children: "Paid" } };
  /* An element's creator is the instance whose render wrote it (__vnode.ctx); __vueParentComponent is the one it is mounted in. */
  const own = (el, mounted, creator = mounted) => { def(el, "__vueParentComponent", mounted); def(el, "__vnode", { type: el.localName, ctx: creator }); };
  own($("screen"), screen); own($("title"), screen); own($("save"), save); own($("delete"), del); own($("hand"), screen);
  own($("card"), card); own($("slotted"), card, screen); own($("pill"), pill);
  /* A node built once outside any render keeps no creator. */
  def($("hoisted"), "__vueParentComponent", card); def($("hoisted"), "__vnode", { type: "p", ctx: null });
  /* Vue 2 keeps only the instance, on its root element. */
  const page = { $options: { name: "LegacyPage", __file: "src/LegacyPage.vue" }, $parent: null };
  $("legacy").__vue__ = { $options: { _componentTag: "legacy-panel", __file: "src/LegacyPanel.vue", propsData: { tone: "quiet", onClose() {} } }, $parent: page, $vnode: { context: page } };
</script></body></html>`;

const SVELTE = `<!doctype html><html><head>${PAGE_STYLE}</head><body>
<div id="root">
  <header id="top">Shop</header>
  <main id="screen">
    <button id="save">Save</button>
    <button id="delete">Delete</button>
    <button id="hand">By hand</button>
    <section id="card"><button id="snippet">From the screen</button></section>
    <button id="alias">Aliased</button>
    <a id="nested" href="#">Ui link</a>
  </main>
</div>
<p id="outside">Not Svelte</p>
<script>
  const $ = (id) => document.getElementById(id);
  /* dev_stack entries (add_svelte_meta): a component entry is written in the file that wrote the tag, and names the tag. */
  const entry = (type, file, parent, extra = {}) => ({ type, file, line: 1, column: 0, parent, ...extra });
  const meta = (el, file, parent) => { el.__svelte_meta = { parent, loc: { file, line: 2, column: 4 } }; };
  const APP = "src/App.svelte", SCREEN = "src/routes/Screen.svelte", BUTTON = "src/lib/Button.svelte", CARD = "src/lib/Card.svelte", LINK = "src/lib/ui/Link.svelte";
  const eScreen = entry("component", APP, null, { componentTag: "Screen" });
  const eSave = entry("component", SCREEN, eScreen, { componentTag: "Button" });
  const eDelete = entry("component", SCREEN, entry("each", SCREEN, eScreen), { componentTag: "Button" });
  const eCard = entry("component", SCREEN, eScreen, { componentTag: "Card" });
  const eAlias = entry("component", SCREEN, eScreen, { componentTag: "PrimaryButton" });
  const eLink = entry("component", SCREEN, eScreen, { componentTag: "Ui.Link" });
  meta($("top"), APP, null);
  meta($("screen"), SCREEN, eScreen);
  meta($("save"), BUTTON, eSave);
  meta($("delete"), BUTTON, entry("if", BUTTON, eDelete));
  meta($("hand"), SCREEN, entry("if", SCREEN, eScreen));
  meta($("card"), CARD, eCard);
  /* A snippet the screen wrote, rendered by the card: written in the screen's file, inside the card's render entry. */
  meta($("snippet"), SCREEN, entry("render", CARD, eCard));
  meta($("alias"), BUTTON, eAlias);
  meta($("nested"), LINK, eLink);
</script></body></html>`;

const ANGULAR = `<!doctype html><html><head>${PAGE_STYLE}</head><body>
<app-root id="root" ng-version="19.2.0">
  <app-orders-page id="page">
    <h1 id="title">Orders</h1>
    <app-button id="save-host"><button id="save">Save</button></app-button>
    <app-button id="delete-host"><button id="delete">Delete</button></app-button>
    <button id="hand">By hand</button>
    <app-card id="card"><div id="card-frame"><p id="projected">Projected</p></div></app-card>
    <button id="library" mat-button>Library</button>
    <app-status-pill id="pill"><span id="pill-text">Paid</span></app-status-pill>
  </app-orders-page>
</app-root>
<p id="outside">Not Angular</p>
<script>
  const $ = (id) => document.getElementById(id);
  /* esbuild names a class with static fields "_Name"; a minified one has a letter. */
  class _AppComponent {}
  class OrdersPageComponent { constructor() { this.title = "Orders"; } }
  const SIGNAL = Symbol("SIGNAL");
  const signal = (value) => { const read = () => value; read[SIGNAL] = { value }; return read; };
  window.called = false;
  class _ButtonComponent { constructor(variant, label, disabled) { this.variant = variant; this.label = signal(label); this.disabled = disabled; this.onSave = () => { window.called = true; }; this.ariaLabel = "x"; } }
  class CardComponent {}
  class MatButton {}
  class e {}
  const root = new _AppComponent(), page = new OrdersPageComponent(), save = new _ButtonComponent("primary", "Save", false), del = new _ButtonComponent("danger", "Delete", true);
  const card = new CardComponent(), mat = new MatButton(), pill = new e();
  const hostOf = new Map([[root, $("root")], [page, $("page")], [save, $("save-host")], [del, $("delete-host")], [card, $("card")], [mat, $("library")], [pill, $("pill")]]);
  const componentAt = new Map([...hostOf].map(([cmp, el]) => [el, cmp]));
  /* The component whose template wrote each element; a host is written by its parent's template. */
  const owner = new Map([
    [$("page"), root], [$("title"), page], [$("save-host"), page], [$("delete-host"), page], [$("hand"), page], [$("card"), page],
    [$("projected"), page], [$("library"), page], [$("pill"), page], [$("save"), save], [$("delete"), del], [$("card-frame"), card],
    [$("pill-text"), pill],
  ]);
  const inputs = { variant: ["variant", 0], label: ["label", 0], disabled: ["disabled", 0], save: ["onSave", 0], "aria-label": ["ariaLabel", 0] };
  window.ng = {
    getComponent: (el) => componentAt.get(el) ?? null,
    getOwningComponent: (el) => owner.get(el) ?? null,
    getHostElement: (cmp) => hostOf.get(cmp),
    getDirectiveMetadata: (cmp) => (cmp instanceof _ButtonComponent ? { inputs: Object.fromEntries(Object.entries(inputs).map(([name, [prop]]) => [name, prop])), outputs: {} } : { inputs: {}, outputs: {} }),
  };
</script></body></html>`;

/* Angular production keeps no debug calls; emulated style encapsulation still marks each host and what each template wrote. */
const ANGULAR_PROD = `<!doctype html><html><head>${PAGE_STYLE}</head><body>
<app-root id="root" ng-version="19.2.0" _nghost-ng-c0>
  <app-orders-page id="page" _ngcontent-ng-c0 _nghost-ng-c1>
    <button id="hand" _ngcontent-ng-c1>By hand</button>
    <app-button id="save-host" _ngcontent-ng-c1 _nghost-ng-c2><button id="save" _ngcontent-ng-c2>Save</button></app-button>
    <app-card id="card" _ngcontent-ng-c1 _nghost-ng-c3><div id="frame" _ngcontent-ng-c3><p id="projected" _ngcontent-ng-c1>Projected</p></div></app-card>
    <span id="plain">No marks</span>
  </app-orders-page>
</app-root>
<p id="outside">Not Angular</p>
</body></html>`;

const DOM_CSS = `
.btn { background: #0a7f6f; color: white; border-radius: 6px }
.btn.primary { background: #064d43 }
.btn.ghost:hover { background: #eee }
.row { border-bottom: 1px solid #ddd }
.row.slim { padding: 2px }
.layout { display: block }
.chip { background: #eee; border-radius: 99px }
.pill { background: #eee; border-radius: 99px }
.sheet { background: white; box-shadow: 0 0 10px #0003 }
.card { background: #fafafa }
.card--featured { border: 2px solid gold }
@media (min-width: 1px) { .panel { border: 1px solid #ccc } }
`;

const DOM = `<!doctype html><html><head>${PAGE_STYLE}<link rel="stylesheet" href="/styles/app.css"><style>.tag { background: #ddd }</style></head><body>
<div class="layout" id="layout">
  <div class="row slim" id="row1"><span id="ring">Ring</span><button class="btn primary" id="sell" disabled>Sell</button></div>
  <div class="row" id="row2"><span class="tag chip" id="chip">New</span><button class="pill" id="pill" aria-pressed="true">Filter</button></div>
  <div class="sheet" id="sheet"><button id="hand">By hand</button><button class="btn ghost js-open" id="ghost"><svg width="10" height="10"></svg></button></div>
  <x-card id="xcard"><p id="custom">Custom</p></x-card>
  <div class="card card--featured" id="featured">Featured</div>
  <div class="panel" id="panel">Panel</div>
  <p id="loose">Loose</p>
</div>
</body></html>`;

const PAGES = { "vue.html": VUE, "svelte.html": SVELTE, "angular.html": ANGULAR, "angular-prod.html": ANGULAR_PROD, "dom.html": DOM, "styles/app.css": DOM_CSS };

let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 900 } });
  await page.route(`${SITE}/**`, (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    const body = PAGES[file];
    if (body === undefined) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: file.endsWith(".css") ? "text/css" : "text/html", body });
  });
});
after(async () => browser?.close());

const open = (file) => page.goto(`${SITE}/${file}`);

/* Each element's owner chain as the reader answers it: [{ name, own, id, source, handed }], nearest first; null with no record. */
async function chains(name, ids, project) {
  const reader = await ownerReader(name);
  return page.evaluate(
    `((ownersOf, project, ids) => {
      const set = new Set(project);
      const builtName = (one) => (one && !set.has(one) && /\\d+$/.test(one) && set.has(one.replace(/\\d+$/, "")) ? one.replace(/\\d+$/, "") : one);
      const reader = ownersOf({ project: set, builtName });
      const out = {};
      for (const id of ids) {
        const record = reader.recordOf(document.getElementById(id));
        out[id] = record ? reader.owners(record).map((one) => ({ name: one.name, own: one.own, id: reader.idOf(one.node), source: reader.sourceOf(one.node), handed: reader.handed(one.node) })) : null;
      }
      return out;
    })(${reader}, ${JSON.stringify(project)}, ${JSON.stringify(ids)})`,
  );
}

const names = (chain) => chain?.map((one) => one.name) ?? null;

test("every stack's reader is its own file, named for its stack", async () => {
  const react = await ownerReader("react");
  const loaded = {};
  for (const name of ["vue", "svelte", "angular", "dom"]) {
    loaded[name] = await ownerReader(name);
    assert.notEqual(loaded[name], react, `${name} reads with its own reader`);
    assert.equal(loaded[name].name, `${name}Owners`);
  }
});

/* ---------------------------------------------------------------- vue */

test("vue: the creator chain from __vnode.ctx, names from __name, name or file, and the source file", async () => {
  await open("vue.html");
  const project = ["App", "OrdersScreen", "AppButton", "BaseCard", "StatusPill"];
  const got = await chains("vue", ["save", "delete", "hand", "slotted", "hoisted", "pill", "outside", "legacy-button"], project);
  assert.deepEqual(names(got.save), ["AppButton", "OrdersScreen", "RouterView", "App"]);
  assert.deepEqual(got.save.map((one) => one.own), [true, true, false, true], "a library component (RouterView) is not the project's");
  assert.equal(got.save[0].source, "/src/components/AppButton.vue");
  assert.equal(got.save[2].source, null);
  /* Two instances of one component have two ids; the screen around both has one. */
  assert.notEqual(got.save[0].id, got.delete[0].id);
  assert.equal(got.save[1].id, got.delete[1].id);
  assert.deepEqual(names(got.hand), ["OrdersScreen", "RouterView", "App"]);
  /* Slot content is the screen's, which wrote it, not the card it is mounted in. */
  assert.deepEqual(names(got.slotted), ["OrdersScreen", "RouterView", "App"]);
  assert.equal(got.slotted[0].id, got.hand[0].id);
  /* A node with no creator falls back to the component it is mounted in. */
  assert.deepEqual(names(got.hoisted), ["BaseCard", "OrdersScreen", "RouterView", "App"]);
  /* A component with neither __name nor name is named from its file, as Vue names it. */
  assert.equal(got.pill[0].name, "StatusPill");
  assert.equal(got.pill[0].own, true);
  assert.equal(got.outside, null, "an element Vue did not mount has no record");
  /* Vue 2: the instance on the nearest root element. */
  assert.deepEqual(names(got["legacy-button"]), ["LegacyPanel", "LegacyPage"]);
  assert.deepEqual(got["legacy-button"][0].handed, { p: { tone: "quiet" }, c: [] });
});

test("vue: what the caller handed, from vnode.props and the default slot, never classes, handlers or labels", async () => {
  await open("vue.html");
  const got = await chains("vue", ["save", "delete", "pill"], ["AppButton", "OrdersScreen", "StatusPill"]);
  assert.deepEqual(got.save[0].handed, { p: { variant: "primary" }, c: ["Save"] });
  assert.deepEqual(got.delete[0].handed, { p: { variant: "danger", size: "sm", icon: { $c: "TrashIcon" }, disabled: true }, c: [{ i: "TrashIcon", k: "size-4" }, "Delete"] });
  assert.deepEqual(got.pill[0].handed, { p: { tone: "good" }, c: [] });
  assert.equal(await page.evaluate(() => window.clicked), false, "no handler ran");
});

test("vue: drawnParts measures through the vue reader", async () => {
  await open("vue.html");
  const index = { components: { "src/components/AppButton.vue": { exports: ["AppButton"] }, "src/screens/OrdersScreen.vue": { exports: ["OrdersScreen"] }, "src/components/BaseCard.vue": { exports: ["BaseCard"] } } };
  const measured = await drawnParts(page, drawnPartNames(index, { sets: [{ id: "button", name: "AppButton", source: "src/components/AppButton.vue" }] }), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 900 }, stack: { kind: "vue", ownerReader: "vue" } });
  assert.ok(measured, "the vue records are read");
  assert.equal(measured.drew.AppButton.file, "src/components/AppButton.vue");
  assert.equal(measured.drew.AppButton.boxes.length, 2);
  assert.deepEqual(measured.drew.AppButton.v.map((one) => one.p.variant), ["primary", "danger"]);
  assert.equal(measured.parts.button.length, 2);
  assert.deepEqual(measured.copies.button.map((one) => one.by), ["OrdersScreen", "OrdersScreen"], "the hand-drawn button and the slotted one, both the screen's");
  assert.equal(await drawnParts(page, drawnPartNames(index, null), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 900 }, stack: { kind: "next", ownerReader: "react" } }), null, "the react reader finds no records on a vue page");
});

/* ---------------------------------------------------------------- svelte */

test("svelte: the writer from loc.file, each instance from the dev stack, snippets credited to their author", async () => {
  await open("svelte.html");
  const got = await chains("svelte", ["top", "screen", "save", "delete", "hand", "card", "snippet", "alias", "nested", "outside"], ["App", "Screen", "Button", "Card", "Link"]);
  assert.deepEqual(names(got.top), ["App"]);
  assert.equal(got.top[0].source, "src/App.svelte");
  assert.deepEqual(names(got.screen), ["Screen", "App"]);
  assert.deepEqual(names(got.save), ["Button", "Screen", "App"]);
  assert.equal(got.save[0].source, "src/lib/Button.svelte");
  assert.equal(got.save[1].source, "src/routes/Screen.svelte");
  assert.deepEqual(got.save.map((one) => one.own), [true, true, true]);
  assert.deepEqual(names(got.delete), ["Button", "Screen", "App"]);
  assert.notEqual(got.save[0].id, got.delete[0].id, "two Button instances");
  assert.equal(got.save[1].id, got.delete[1].id, "one screen");
  assert.equal(got.save[2].id, got.top[0].id, "one app");
  assert.deepEqual(names(got.hand), ["Screen", "App"]);
  assert.equal(got.hand[0].id, got.save[1].id);
  assert.deepEqual(names(got.card), ["Card", "Screen", "App"]);
  assert.deepEqual(names(got.snippet), ["Screen", "App"], "the screen wrote the snippet the card renders");
  assert.equal(got.snippet[0].id, got.hand[0].id);
  assert.deepEqual(names(got.alias), ["Button", "Screen", "App"], "imported under another name");
  assert.notEqual(got.alias[0].id, got.save[0].id);
  assert.deepEqual(names(got.nested), ["Link", "Screen", "App"]);
  assert.equal(got.save[0].handed, null, "Svelte keeps no props to read");
  assert.equal(got.outside, null);
});

test("svelte: drawnParts measures through the svelte reader", async () => {
  await open("svelte.html");
  const index = { components: { "src/lib/Button.svelte": { exports: ["Button"] }, "src/routes/Screen.svelte": { exports: ["Screen"] }, "src/lib/Card.svelte": { exports: ["Card"] }, "src/App.svelte": { exports: ["App"] } } };
  const measured = await drawnParts(page, drawnPartNames(index, { sets: [{ id: "button", name: "Button", source: "src/lib/Button.svelte" }] }), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 900 }, stack: { kind: "svelte", ownerReader: "svelte" } });
  assert.ok(measured);
  assert.equal(measured.drew.Button.boxes.length, 3);
  assert.equal(measured.parts.button.length, 3);
  assert.deepEqual(measured.copies.button.map((one) => one.by), ["Screen", "Screen"]);
});

/* ---------------------------------------------------------------- angular */

test("angular: the owning component chain from ng, a host drawn by its own component, names from the class or the tag", async () => {
  await open("angular.html");
  const project = ["AppComponent", "OrdersPageComponent", "ButtonComponent", "CardComponent", "app-status-pill"];
  const got = await chains("angular", ["save", "save-host", "delete", "hand", "projected", "card-frame", "library", "pill-text", "root", "outside"], project);
  assert.deepEqual(names(got.save), ["ButtonComponent", "OrdersPageComponent", "AppComponent"]);
  assert.deepEqual(got.save.map((one) => one.own), [true, true, true]);
  assert.deepEqual(names(got["save-host"]), ["ButtonComponent", "OrdersPageComponent", "AppComponent"]);
  assert.equal(got["save-host"][0].id, got.save[0].id);
  assert.notEqual(got.delete[0].id, got.save[0].id);
  assert.deepEqual(names(got.hand), ["OrdersPageComponent", "AppComponent"]);
  assert.deepEqual(names(got.projected), ["OrdersPageComponent", "AppComponent"], "projected content is its author's");
  assert.deepEqual(names(got["card-frame"]), ["CardComponent", "OrdersPageComponent", "AppComponent"]);
  assert.deepEqual(names(got.library), ["MatButton", "OrdersPageComponent", "AppComponent"]);
  assert.equal(got.library[0].own, false);
  assert.equal(got["pill-text"][0].name, "app-status-pill", "a minified class is named by its tag");
  assert.deepEqual(names(got.root), ["AppComponent"]);
  assert.equal(got.save[0].source, null);
  assert.equal(got.outside, null);
});

test("angular: inputs read off the instance, a signal read, a handler never called", async () => {
  await open("angular.html");
  const got = await chains("angular", ["save", "delete", "hand"], ["ButtonComponent", "OrdersPageComponent"]);
  assert.deepEqual(got.save[0].handed, { p: { variant: "primary", label: "Save", disabled: false }, c: [] });
  assert.deepEqual(got.delete[0].handed, { p: { variant: "danger", label: "Delete", disabled: true }, c: [] });
  assert.equal(got.hand[0].handed, null, "a component with no inputs handed nothing");
  assert.equal(await page.evaluate(() => window.called), false);
});

test("angular production: owners from the _nghost and _ngcontent marks, named by the host tag", async () => {
  await open("angular-prod.html");
  const got = await chains("angular", ["save", "save-host", "hand", "projected", "frame", "plain", "outside"], ["app-button", "app-orders-page"]);
  assert.deepEqual(names(got.save), ["app-button", "app-orders-page", "app-root"]);
  assert.deepEqual(got.save.map((one) => one.own), [true, true, false]);
  assert.deepEqual(names(got["save-host"]), ["app-button", "app-orders-page", "app-root"]);
  assert.equal(got["save-host"][0].id, got.save[0].id);
  assert.deepEqual(names(got.hand), ["app-orders-page", "app-root"]);
  assert.deepEqual(names(got.projected), ["app-orders-page", "app-root"], "projected content is its author's");
  assert.deepEqual(names(got.frame), ["app-card", "app-orders-page", "app-root"]);
  assert.deepEqual(got.plain, [], "inside the app, written by no marked template");
  assert.equal(got.save[0].handed, null);
  assert.equal(got.outside, null);
});

test("angular: drawnParts measures through the angular reader", async () => {
  await open("angular.html");
  const index = { components: { "src/app/button.component.ts": { exports: ["ButtonComponent"] }, "src/app/orders-page.component.ts": { exports: ["OrdersPageComponent"] }, "src/app/card.component.ts": { exports: ["CardComponent"] } } };
  const measured = await drawnParts(page, drawnPartNames(index, { sets: [{ id: "button", name: "Button", source: "src/app/button.component.ts" }] }), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 900 }, stack: { kind: "angular", ownerReader: "angular" } });
  assert.ok(measured);
  assert.equal(measured.drew.ButtonComponent.boxes.length, 2);
  assert.deepEqual(measured.drew.ButtonComponent.v.map((one) => one.p.variant), ["primary", "danger"]);
  assert.equal(measured.parts.button.length, 2);
  assert.deepEqual(measured.copies.button.map((one) => one.by), ["OrdersPageComponent"], "the library's button is its part at work, not a copy");
});

/* ---------------------------------------------------------------- dom */

test("dom: the nearest class identity with paint rules of its own, custom-element tags, the stylesheet file", async () => {
  await open("dom.html");
  const got = await chains("dom", ["sell", "ring", "row1", "chip", "pill", "hand", "ghost", "custom", "featured", "panel", "loose", "layout"], [".btn", ".row", ".chip", ".sheet", ".card", "x-card"]);
  assert.deepEqual(names(got.sell), [".btn", ".row"], "a class with no paint (.layout) is no part");
  assert.deepEqual(got.sell.map((one) => one.own), [true, true]);
  assert.equal(got.sell[0].source, "styles/app.css");
  assert.deepEqual(names(got.ring), [".row"]);
  assert.equal(got.ring[0].id, got.row1[0].id);
  assert.equal(got.chip[0].name, ".chip", "the project's own class first (.tag paints too, but is not the project's)");
  assert.deepEqual(names(got.pill), [".pill", ".row"]);
  assert.equal(got.pill[0].own, false);
  assert.deepEqual(names(got.hand), [".sheet"]);
  assert.deepEqual(names(got.ghost), [".btn", ".sheet"]);
  assert.deepEqual(names(got.custom), ["x-card"]);
  assert.equal(got.custom[0].source, null);
  assert.deepEqual(names(got.featured), [".card"]);
  assert.deepEqual(names(got.panel), [".panel"], "a rule inside @media counts");
  assert.deepEqual(got.loose, [], "every element has a record; one inside no part has no owners");
  assert.deepEqual(got.layout, []);
});

test("dom: modifier classes, pressed and disabled, and the words are what was handed", async () => {
  await open("dom.html");
  const got = await chains("dom", ["sell", "row1", "pill", "ghost", "featured"], [".btn", ".row", ".card"]);
  assert.deepEqual(got.sell[0].handed, { p: { primary: true, disabled: true }, c: ["Sell"] });
  assert.deepEqual(got.row1[0].handed, { p: { slim: true }, c: ["RingSell"] });
  assert.deepEqual(got.pill[0].handed, { p: { pressed: true }, c: ["Filter"] });
  assert.deepEqual(got.ghost[0].handed, { p: { ghost: true }, c: [{ i: "svg" }] }, "a class with no rule (js-open) is not a modifier");
  assert.deepEqual(got.featured[0].handed, { p: { featured: true }, c: ["Featured"] });
});

test("dom: drawnParts measures a plain page through the dom reader", async () => {
  await open("dom.html");
  const index = { components: { "styles/button.css": { exports: [".btn"] }, "styles/app.css": { exports: [".row", ".sheet", ".chip"] } } };
  const measured = await drawnParts(page, drawnPartNames(index, { sets: [{ id: "button", name: "Button", source: "styles/button.css" }] }), { origin: { x: 0, y: 0 }, picture: { w: 800, h: 900 }, stack: { kind: "plain", ownerReader: "dom" } });
  assert.ok(measured, "a plain page is read");
  assert.equal(measured.drew[".btn"].file, "styles/button.css");
  assert.equal(measured.drew[".btn"].boxes.length, 2);
  assert.deepEqual(measured.drew[".btn"].v.map((one) => one.p), [{ primary: true, disabled: true }, { ghost: true }]);
  assert.equal(measured.parts.button.length, 2);
  assert.deepEqual(measured.copies.button.map((one) => one.by), [".sheet"], "the hand-drawn button in the sheet");
});
