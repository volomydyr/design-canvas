/**
 * An exploration round on the framework web apps: React, Vue and Svelte on Vite (the fixtures in tool/tests/fixtures) and a
 * Next app (the lab's trip planner). Each copy gets the canvas installed, a slot around a list of its real screen, and options
 * built from the app's own parts: one that draws today's list again, and others with a structure of their own.
 *
 *   CANVAS_WEB_E2E=1 node --test tool/tests/explore-frameworks.e2e.test.mjs   (run alone: dev servers and browsers for minutes)
 *
 * What it proves, per stack: the round says what a direction is from the product's own code; the page each option draws is read
 * on the running app after the capture, and the option that draws today's list again is refused with a line naming its file
 * and the part ("changes almost nothing"); an option with its own structure is not. Every page the round opens holds the app's
 * writes: the app posts to a second local server on every load (and opens a socket to it), and that server gets no write.
 *
 * Needs, like web-frameworks.e2e.test.mjs, each Vite fixture's packages installed in ~/design-canvas-lab/fixtures/<fixture>-modules
 * (the skip reason prints the commands), and for Next an app with its packages installed (CANVAS_NEXT_APP, by default
 * ~/design-canvas-lab/merged-app, read only: its copy is what the round changes). Copies go under CANVAS_WEB_E2E_DIR (by default
 * ~/design-canvas-lab/fixtures), as `<stack>-explore-<n>`, with each round's output beside them.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { withBeside, withGo, withPlans } from "./plan-fixture.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolFile } from "./skill-tools.mjs";

const FIXTURES = path.join(SKILL, "tool", "tests", "fixtures");
const LAB = process.env.CANVAS_WEB_E2E_DIR ? path.resolve(process.env.CANVAS_WEB_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");
const MODULES = path.join(homedir(), "design-canvas-lab", "fixtures");
const NEXT_APP = process.env.CANVAS_NEXT_APP ? path.resolve(process.env.CANVAS_NEXT_APP) : path.join(homedir(), "design-canvas-lab", "merged-app");
const LOCAL = "design-canvas:local";

/* ------------------------------------------------------------------ the options, per stack */

const ROWS = {
  react: (row) => `<Row key={at}${row.slim ? " slim" : ""}>
            <span${row.slim ? ' className="note"' : ""}>{one.what}</span>
            <span className="amount">{money(one.amount)}</span>
          </Row>`,
};

const REACT_NEAR = `import Button from "../../../../../src/components/Button.jsx";
import Pill from "../../../../../src/components/Pill.jsx";
import Row from "../../../../../src/components/Row.jsx";

export const option = { label: "Near", note: "Today's list with the add action below it" };

export const states = {
  default: ({ expenses, money, open }) => (
    <div>
      <div className="filters">
        <Pill pressed>All</Pill>
        <Pill>Food</Pill>
        <Pill>Travel</Pill>
      </div>
      <p className="section">This month</p>
      <div className="list">
        {expenses.map((one, at) => (
          ${ROWS.react({})}
        ))}
      </div>
      <div className="actions">
        <Button variant="primary" onClick={open}>
          Add expense
        </Button>
      </div>
    </div>
  ),
};
`;
const REACT_KINDS = `import Button from "../../../../../src/components/Button.jsx";
import Row from "../../../../../src/components/Row.jsx";

export const option = { label: "Kinds", note: "Spending gathered by kind, each kind with its total first" };

const KINDS = [
  ["food", "Food and drink"],
  ["travel", "Getting around"],
  ["other", "Everything else"],
];

export const states = {
  default: ({ expenses, money, open }) => (
    <div>
      <div className="actions">
        <Button variant="primary" onClick={open}>
          Add expense
        </Button>
      </div>
      {KINDS.map(([id, label]) => {
        const items = expenses.filter((one) => one.kind === id);
        return (
          <div key={id}>
            <p className="section">
              {label}: {money(items.reduce((sum, one) => sum + one.amount, 0))} in {items.length} payment(s)
            </p>
            <div className="list">
              {items.map((one, at) => (
                ${ROWS.react({ slim: true })}
              ))}
            </div>
          </div>
        );
      })}
    </div>
  ),
};
`;

const VUE_HEAD = (label, note) => `<script lang="ts">
export const option = { label: "${label}", note: "${note}" };
export const states = ["default"];
</script>
`;
/* On Vue the slot wraps the list alone (see the stack below): the options draw a list. */
const VUE_NEAR = `${VUE_HEAD("Near", "Today's rows, each with its amount")}
<script setup lang="ts">
import AppRow from "../../../../../src/components/AppRow.vue";
defineProps<{ state: string; props: Record<string, any> }>();
</script>

<template>
  <div class="list">
    <AppRow v-for="(one, at) in props.expenses" :key="at"><span>{{ one.what }}</span><span class="amount">{{ props.money(one.amount) }}</span></AppRow>
  </div>
</template>
`;
const VUE_KINDS = `${VUE_HEAD("Kinds", "One row per kind of spending, its total and what it holds")}
<script setup lang="ts">
import AppRow from "../../../../../src/components/AppRow.vue";
defineProps<{ state: string; props: Record<string, any> }>();
const KINDS = [
  ["food", "Food and drink"],
  ["travel", "Getting around"],
  ["other", "Everything else"],
];
</script>

<template>
  <div class="list">
    <AppRow v-for="[id, label] in KINDS" :key="id">
      <span>{{ label }}<span class="note"> {{ props.expenses.filter((one) => one.kind === id).map((one) => one.what).join(" and ") }}</span></span>
      <span class="amount">{{ props.money(props.expenses.filter((one) => one.kind === id).reduce((sum, one) => sum + one.amount, 0)) }}</span>
    </AppRow>
  </div>
</template>
`;

const SVELTE_HEAD = (label, note) => `<script module lang="ts">
  export const option = { label: "${label}", note: "${note}" };
  export const states = ["default"];
</script>
`;
const SVELTE_NEAR = `${SVELTE_HEAD("Near", "Today's list with the add action below it")}
<script lang="ts">
  import Button from "../../../../../src/components/Button.svelte";
  import Pill from "../../../../../src/components/Pill.svelte";
  import Row from "../../../../../src/components/Row.svelte";
  let { state, props } = $props();
</script>

<div>
  <div class="filters">
    <Pill pressed={true}>All</Pill>
    <Pill>Food</Pill>
    <Pill>Travel</Pill>
  </div>
  <p class="section">This month</p>
  <div class="list">
    {#each props.expenses as one, at (at)}
      <Row><span>{one.what}</span><span class="amount">{props.money(one.amount)}</span></Row>
    {/each}
  </div>
  <div class="actions">
    <Button variant="primary" onclick={props.open}>Add expense</Button>
  </div>
</div>
`;
const SVELTE_KINDS = `${SVELTE_HEAD("Kinds", "Spending gathered by kind, each kind with its total first")}
<script lang="ts">
  import Button from "../../../../../src/components/Button.svelte";
  import Row from "../../../../../src/components/Row.svelte";
  let { state, props } = $props();
  const KINDS = [
    ["food", "Food and drink"],
    ["travel", "Getting around"],
    ["other", "Everything else"],
  ];
</script>

<div>
  <div class="actions">
    <Button variant="primary" onclick={props.open}>Add expense</Button>
  </div>
  {#each KINDS as [id, label] (id)}
    {@const items = props.expenses.filter((one) => one.kind === id)}
    <div>
      <p class="section">{label}: {props.money(items.reduce((sum, one) => sum + one.amount, 0))} in {items.length} payment(s)</p>
      <div class="list">
        {#each items as one, at (at)}
          <Row slim={true}><span class="note">{one.what}</span><span class="amount">{props.money(one.amount)}</span></Row>
        {/each}
      </div>
    </div>
  {/each}
</div>
`;

/* The Next app's trips list: today's grid of trip cards again, and the three other arrangements its own page carries. */
const NEXT_HEAD = (label, note) => `import { TripCard } from "@/components/trip-card";
import type { Trip } from "@/lib/data";

export const option = { label: "${label}", note: "${note}" };
`;
const NEXT_OPTIONS = {
  "1-near": `${NEXT_HEAD("Near", "Today's grid of trip cards")}
export const states = {
  default: ({ trips }: { trips: Trip[] }) => <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{trips.map((trip) => <TripCard key={trip.id} trip={trip} />)}</div>,
};
`,
  "2-months": `${NEXT_HEAD("Months", "Trips on a timeline, each by the day it starts")}
export const states = {
  default: ({ trips }: { trips: Trip[] }) => (
    <div className="space-y-4">
      {trips.map((trip) => (
        <div key={trip.id} className="flex items-baseline gap-4 border-l-4 border-teal-500 bg-white px-4 py-2">
          <span className="w-32 text-xs text-slate-400">{trip.dates.split(" to ")[0]}</span>
          <span className="font-medium">{trip.name}</span>
        </div>
      ))}
    </div>
  ),
};
`,
  "3-board": `${NEXT_HEAD("Board", "Each trip a square tile with its place above its name")}
export const states = {
  default: ({ trips }: { trips: Trip[] }) => (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
      {trips.map((trip) => (
        <div key={trip.id} className="aspect-square rounded-2xl bg-gradient-to-br from-teal-500 to-sky-600 p-3 text-white">
          <div className="text-sm opacity-80">{trip.place}</div>
          <div className="mt-auto text-lg font-bold">{trip.name}</div>
        </div>
      ))}
    </div>
  ),
};
`,
};

/* ------------------------------------------------------------------ the stacks */

/**
 * Each stack: where its copy comes from, the file and element its slot wraps, the slot's lines, the props the options take, the
 * route of the screen, and its options (file name to text).
 */
const STACKS = [
  {
    name: "react",
    fixture: "web-vite-react",
    page: "src/pages/Home.jsx",
    element: (line) => line.trim() === "<div>",
    after: '{tab === "spending" && (',
    open: `<CanvasSlot name="main/spending" props={{ expenses: state.expenses.filter((one) => filter === "all" || one.kind === filter), money, open }}>{/* ${LOCAL} */}`,
    close: `</CanvasSlot> // ${LOCAL}`,
    importLine: `import { CanvasSlot } from "../../design-canvas/project/canvas-slot"; // ${LOCAL}`,
    importAfter: /^import /,
    route: "/",
    kind: "restructure",
    options: { "1-near.tsx": REACT_NEAR, "2-kinds.tsx": REACT_KINDS },
  },
  {
    name: "vue",
    fixture: "web-vue",
    page: "src/pages/HomePage.vue",
    /* The list inside the tab: the tab's own element carries a v-if its v-else-if siblings follow, so it cannot be wrapped. */
    element: (line) => line.trim() === '<div class="list">',
    after: `<div v-if="tab === 'spending'">`,
    open: `<CanvasSlot name="main/spending" :props="{ expenses: shown, money, open }"><!-- ${LOCAL} -->`,
    close: `</CanvasSlot><!-- ${LOCAL} -->`,
    importLine: `import CanvasSlot from "../../design-canvas/project/canvas-slot.vue"; // ${LOCAL}`,
    importAfter: /^import /,
    route: "/",
    kind: "restructure",
    options: { "1-near.vue": VUE_NEAR, "2-kinds.vue": VUE_KINDS },
  },
  {
    name: "svelte",
    fixture: "web-svelte",
    page: "src/App.svelte",
    element: (line) => line.trim() === "<div>",
    after: '{#if tab === "spending"}',
    open: `<CanvasSlot name="main/spending" props={{ expenses: shown, money, open }}><!-- ${LOCAL} -->`,
    close: `</CanvasSlot><!-- ${LOCAL} -->`,
    importLine: `  import CanvasSlot from "../design-canvas/project/canvas-slot.svelte"; // ${LOCAL}`,
    importAfter: /^\s+import /,
    route: "/",
    kind: "restructure",
    options: { "1-near.svelte": SVELTE_NEAR, "2-kinds.svelte": SVELTE_KINDS },
  },
  {
    name: "next",
    app: NEXT_APP,
    page: "app/trips/page.tsx",
    element: (line) => line.trim() === '<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{trips.map((trip) => <TripCard key={trip.id} trip={trip} />)}</div>',
    open: `<CanvasSlot name="main/spending" props={{ trips }}>{/* ${LOCAL} */}`,
    close: `</CanvasSlot> // ${LOCAL}`,
    importLine: `import { CanvasSlot } from "@/design-canvas/project/canvas-slot"; // ${LOCAL}`,
    importAfter: /^import /,
    route: "/trips",
    kind: "new design",
    options: Object.fromEntries(Object.entries(NEXT_OPTIONS).map(([name, text]) => [`${name}.tsx`, text])),
  },
];

/* ------------------------------------------------------------------ the run */

/**
 * A second local server the app writes to on every load: a POST and a socket. Returns `{ port, heard, close }`, `heard` every request
 * and socket upgrade it received.
 */
async function beacon() {
  const heard = [];
  const server = http.createServer((request, response) => {
    heard.push(`${request.method} ${request.url}`);
    response.writeHead(204, { "access-control-allow-origin": "*" });
    response.end();
  });
  server.on("upgrade", (request, socket) => {
    heard.push(`socket ${request.url}`);
    socket.destroy();
  });
  await new Promise((resolve) => server.listen({ port: 0, host: "::", ipv6Only: false }, resolve));
  return { port: server.address().port, heard, close: () => server.close() };
}
const sendsOnLoad = (port) =>
  `addEventListener("load", function () { fetch("http://127.0.0.1:${port}/save", { method: "POST", body: "{}", mode: "no-cors" }).catch(function () {}); try { new WebSocket("ws://127.0.0.1:${port}/live"); } catch (error) {} });`;

/** The app's page writes to the beacon on every load: in its index.html on Vite, in its root layout on Next. */
function layBeacon(root, stack, port) {
  if (stack.app) {
    const file = path.join(root, "app", "layout.tsx");
    const text = readFileSync(file, "utf8");
    assert.match(text, /<body([^>]*)>\{children\}<\/body>/, "the root layout's body is on one line");
    writeFileSync(file, text.replace(/<body([^>]*)>\{children\}<\/body>/, (all, attrs) => `<body${attrs}>{children}<script dangerouslySetInnerHTML={{ __html: ${JSON.stringify(sendsOnLoad(port))} }} /></body>`));
    return;
  }
  const file = path.join(root, "index.html");
  writeFileSync(file, readFileSync(file, "utf8").replace("</body>", `<script>${sendsOnLoad(port)}</script>\n  </body>`));
}

function skipOf(stack) {
  if (process.env.CANVAS_WEB_E2E !== "1") return "set CANVAS_WEB_E2E=1 to run it (dev servers and browsers for minutes; run it alone)";
  if (NO_SKILL_DEPS) return NO_SKILL_DEPS;
  if (stack.app) return existsSync(path.join(stack.app, "node_modules", "next", "package.json")) ? false : `the Next app at ${stack.app} needs its packages (CANVAS_NEXT_APP names another)`;
  const wanted = JSON.parse(readFileSync(path.join(FIXTURES, stack.fixture, "package.json"), "utf8"));
  const missing = Object.keys({ ...wanted.dependencies, ...wanted.devDependencies }).filter((name) => !existsSync(path.join(MODULES, `${stack.fixture}-modules`, "node_modules", name, "package.json")));
  return missing.length ? `${stack.fixture} needs its packages (${missing.join(", ")} missing): see web-frameworks.e2e.test.mjs` : false;
}

function nextCopy(name) {
  mkdirSync(LAB, { recursive: true });
  const pattern = new RegExp(`^${name}-explore-(\\d+)$`);
  const taken = readdirSync(LAB)
    .map((one) => pattern.exec(one)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `${name}-explore-${Math.max(0, ...taken) + 1}`);
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function answers(url, ms = 180_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const response = await fetch(url);
      await response.body?.cancel();
      if (response.ok) return true;
    } catch {
      /* Not listening yet. */
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

const run = (args, { cwd, log }) =>
  new Promise((resolve) => {
    let text = "";
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (text += chunk));
    child.on("close", (status) => {
      writeFileSync(log, `exit ${status}\n${text}`);
      resolve({ status, output: text });
    });
  });

/** The slot's lines around the element, and its import: returns the element's line number after them. */
function laySlot(root, stack) {
  const file = path.join(root, stack.page);
  const lines = readFileSync(file, "utf8").split("\n");
  const from = stack.after ? lines.findIndex((line) => line.trim() === stack.after) : 0;
  const at = lines.findIndex((line, k) => k >= from && stack.element(line));
  assert.ok(at >= 0, `the element to wrap is in ${stack.page}`);
  const indent = lines[at].slice(0, lines[at].length - lines[at].trimStart().length);
  const tag = /^<([\w-]+)/.exec(lines[at].trim())[1];
  /* The element ends on its own line, or on the line its closing tag sits on at the same indent. */
  const end = lines[at].trim().endsWith(`</${tag}>`) ? at : lines.findIndex((line, k) => k > at && line === `${indent}</${tag}>`);
  assert.ok(end >= at, `the element at ${stack.page}:${at + 1} ends`);
  lines.splice(end + 1, 0, `${indent}${stack.close}`);
  lines.splice(at, 0, `${indent}${stack.open}`);
  const lastImport = lines.reduce((last, line, k) => (stack.importAfter.test(line) && k < at ? k : last), -1);
  lines.splice(lastImport + 1, 0, stack.importLine);
  writeFileSync(file, lines.join("\n"));
  return at + 3;
}

const MAP = (stack, slot) => ({
  canvas: "main",
  title: "Pocket",
  note: "Directions for one list",
  round: 1,
  questions: [
    {
      id: "spending",
      surface: "Spending",
      title: "How Does the List Read?",
      note: "The list of this screen",
      asked: "different directions for the list, with every entry and action kept",
      cases: [],
      options: Object.keys(stack.options).length,
      device: "phone",
      viewport: { w: 390, h: 844 },
      today: { route: stack.route },
      slot,
      reuse: [],
      states: [{ id: "default", label: "This Month", source: slot }],
      plan: Object.keys(stack.options).map((name) => ({ answers: `The list as option ${name.replace(/\..*$/, "")}` })),
    },
  ],
});

for (const stack of STACKS) {
  test(`${stack.name}: the round reads each option's page and refuses the one that draws today's list again, naming its file`, { skip: skipOf(stack), timeout: 30 * 60_000 }, async (t) => {
    const root = nextCopy(stack.name);
    t.diagnostic(`the copy: ${root}`);
    if (stack.app) {
      /* The app's own files, without its packages, its repository, its canvas or the pages an older canvas install put in it. */
      cpSync(stack.app, root, { recursive: true, filter: (from) => !/(?:^|\/)(?:node_modules|design-canvas|\.next|\.next-canvas|\.git|\.claude)(?:\/|$)/.test(path.relative(stack.app, from)) });
      const cloned = spawnSync("cp", ["-cR", path.join(stack.app, "node_modules"), path.join(root, "node_modules")], { encoding: "utf8" });
      assert.equal(cloned.status, 0, cloned.stderr);
      /* Tailwind reads the option files for their classes, and nothing else of the canvas's folder, as the install check asks. */
      const tailwind = path.join(root, "tailwind.config.ts");
      if (existsSync(tailwind)) writeFileSync(tailwind, readFileSync(tailwind, "utf8").replace('"./design-canvas/**/*.{ts,tsx}"', '"./design-canvas/project/**/*.{ts,tsx}"'));
    } else {
      cpSync(path.join(FIXTURES, stack.fixture), root, { recursive: true });
      const cloned = spawnSync("cp", ["-cR", path.join(MODULES, `${stack.fixture}-modules`, "node_modules"), path.join(root, "node_modules")], { encoding: "utf8" });
      assert.equal(cloned.status, 0, cloned.stderr);
    }
    const install = () => spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    const first = install();
    writeFileSync(`${root}-install-1.log`, `${first.stdout}\n${first.stderr}`);
    assert.equal(first.status, 0, first.stderr.slice(-2000));

    const slot = `${stack.page}:${laySlot(root, stack)}`;
    const explore = path.join(root, "design-canvas", "project", "explore", "main");
    mkdirSync(path.join(explore, "spending"), { recursive: true });
    writeFileSync(path.join(explore, "map.json"), `${JSON.stringify(withPlans(MAP(stack, slot), root), null, 2)}\n`);
    withGo(root, "main");
    for (const [name, text] of Object.entries(stack.options)) writeFileSync(path.join(explore, "spending", name), text);
    withBeside(root, "main");
    /* With a question map, the installer adds the slot and the option registry the app compiles. */
    const second = install();
    writeFileSync(`${root}-install-2.log`, `${second.stdout}\n${second.stderr}`);
    assert.equal(second.status, 0, second.stderr.slice(-2000));

    const listener = await beacon();
    layBeacon(root, stack, listener.port);
    const port = await freePort();
    const appUrl = `http://127.0.0.1:${port}`;
    const devArgs = stack.app
      ? [path.join("node_modules", "next", "dist", "bin", "next"), "dev", "-p", String(port), "-H", "127.0.0.1"]
      : [path.join("node_modules", "vite", "bin", "vite.js"), "--port", String(port), "--strictPort", "--host", "127.0.0.1"];
    const dev = spawn(process.execPath, devArgs, { cwd: root, stdio: "ignore" });
    try {
      assert.ok(await answers(`${appUrl}${stack.route}`), `the dev server answers at ${appUrl}${stack.route}`);
      const settingsFile = path.join(root, "design-canvas", "settings.json");
      writeFileSync(settingsFile, `${JSON.stringify({ ...JSON.parse(readFileSync(settingsFile, "utf8")), appUrl }, null, 2)}\n`);

      const round = await run([toolFile("explore-round.mjs"), "--canvas", "main", "--project", root], { cwd: root, log: `${root}-round.log` });
      const said = round.output;
      t.diagnostic(`the round exited ${round.status}: ${said.trim().split("\n").at(-1)}`);
      for (const line of said.split("\n").filter((one) => /changes almost nothing|keeps today's visual world|brings the typeface|could not be read|nobody can read|breaks a word/.test(one))) t.diagnostic(line.trim());

      const directions = stack.kind === "restructure" ? /directions: Each direction is a new structure inside the product's own look/ : /directions: Each direction is a completely new design/;
      assert.match(said, directions, said.slice(-4000));
      const near = Object.keys(stack.options)[0];
      const nearFile = `design-canvas/project/explore/main/spending/${near}`.replace(/[./]/g, (c) => `\\${c}`);
      assert.match(said, new RegExp(`${nearFile}: Spending in option 1 \\(Near\\) changes almost nothing: \\d+% of today's part is drawn in it as today`), said.slice(-4000));
      for (const other of Object.keys(stack.options).slice(1)) assert.doesNotMatch(said, new RegExp(`spending/${other.replace(/\./g, "\\.")}: Spending in option \\d+ \\(\\w+\\) changes almost nothing`), said.slice(-4000));
      assert.doesNotMatch(said, /could not be read/, said.slice(-4000));
      assert.match(said.trim().split("\n").at(-1), /^ROUND FAIL/, said.slice(-4000));
      /* Every page the round opened (the capture, the check, the pages read for the options, the sheet) held the app's writes,
         and none left a socket open to the other address. */
      const sockets = listener.heard.filter((one) => one.startsWith("socket"));
      assert.deepEqual(sockets, [], "no socket reached the other address during the round");
      assert.deepEqual(listener.heard.filter((one) => !one.startsWith("socket")), [], "the app's writes never left the round's pages");
      /* The beacon is live: the same app opened outside the round reaches it (the guard is what held it). */
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        await page.goto(`${appUrl}${stack.route}`, { waitUntil: "load" });
        const until = Date.now() + 10_000;
        while (listener.heard.length === 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 200));
      } finally {
        await browser.close();
      }
      assert.ok(listener.heard.some((one) => one.startsWith("POST")), `outside the round the app's POST arrives: ${listener.heard.join(", ")}`);
    } finally {
      listener.close();
      stopCanvasServer(root);
      dev.kill();
    }
  });
}
