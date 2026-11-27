/**
 * Tests for the start-of-run checks a snap makes before it builds or opens anything:
 *   - `graphql-fields.mjs` reads which fields an operation asks for, from GraphQL text (a `.graphql` file, a template in a script
 *     with its fragments elsewhere) and from a document stored as a JSON syntax tree, and gives no verdict where it cannot read.
 *   - `answerFieldProblems` (preflight-rules.mjs) names each hand-written `answer` that lacks a field its operation asks for, with
 *     the frame, the operation and the field; `addressHints` notes a rule whose name has no "/" and is no operation in the source.
 *   - `startChecks` (snap-preflight.mjs) returns every blocker it can know together: the memory verdict, each next config line the
 *     install cannot add (the kept names line as a note), and each answer missing a field, in one call, with no build and no browser.
 *
 *   node --test tool/tests/answer-fields.test.mjs
 *
 * Every project is a throwaway folder with made-up operations and fields.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { answerMissing, findOperations, forgetDocuments, missingFields, operationAt, operationNamed } from "../graphql-fields.mjs";
import { addressHints, answerFieldProblems, lintAll } from "../preflight-rules.mjs";
import { startChecks } from "../snap-preflight.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "answer-fields-")));
  made.push(dir);
  return dir;
};
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const gitInit = (root) => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  execFileSync("git", ["init", "-q"], { cwd: root, env });
};

const PLOT_LIST = `query PlotList($first: Int = 10) {
  # every plot of the garden
  plots(first: $first) {
    id
    name
    sunHours
    owner: keeper { id handle }
    notes @client
    rare @include(if: $withRare)
    always @include(if: true)
    __typename
  }
  plotCount
}
`;

/* ------------------------------------------------------------------ the selection reader */

test("an operation's selection is read with aliases, arguments, directives and comments", () => {
  const operation = operationAt(PLOT_LIST, 0);
  assert.equal(operation.type, "query");
  assert.equal(operation.name, "PlotList");
  const plots = operation.set.find((item) => item.key === "plots");
  assert.deepEqual(
    plots.set.map((item) => item.key),
    ["id", "name", "sunHours", "owner", "notes", "rare", "always", "__typename"],
  );
  assert.equal(plots.set.find((item) => item.key === "owner").name, "keeper", "an alias keeps the field's name beside its response key");
  assert.equal(plots.set.find((item) => item.key === "notes").client, true);
  assert.equal(plots.set.find((item) => item.key === "rare").conditional, true);
  assert.equal(plots.set.find((item) => item.key === "always").conditional, false, "@include(if: true) is always there");
  assert.equal(operationAt("the query PlotList returns plots", 4), null, "prose is no operation");
});

test("an answer missing a field is named by its path; null, a client field, a conditional one and __typename are not missing", () => {
  const { set } = operationAt(PLOT_LIST, 0);
  const full = { plots: [{ id: "1", name: "North", sunHours: 6, owner: { id: "k", handle: "kim" }, always: true }], plotCount: 1 };
  assert.deepEqual(missingFields(set, full), []);
  assert.deepEqual(missingFields(set, { ...full, plots: [{ id: "1", name: "North", owner: null }] }), ["plots[].sunHours", "plots[].always"]);
  assert.deepEqual(missingFields(set, { plots: [{ id: "1", name: "North", sunHours: 2, owner: { id: "k" } }] }), ["plots[].owner.handle", "plots[].always", "plotCount"]);
  assert.deepEqual(missingFields(set, { plots: null, plotCount: 0 }), [], "a null list is an answer");
  assert.deepEqual(missingFields(set, { plots: [], plotCount: 0 }), [], "an empty list has no row to lack a field");
});

test("typed fragments count only where the answer can be matched to them", () => {
  const text = `query Feed {
  entries {
    id
    ... on Photo { width }
    ... on Note { body }
  }
  owner { ...OwnerParts }
  mixed { ...PhotoParts ...NoteParts }
}
fragment OwnerParts on Person { handle }
fragment PhotoParts on Photo { width }
fragment NoteParts on Note { body }
`;
  const { set } = operationAt(text, 0);
  const fragments = new Map([
    ["OwnerParts", { type: "Person", set: operationAt("query X { handle }", 0).set }],
    ["PhotoParts", { type: "Photo", set: operationAt("query X { width }", 0).set }],
    ["NoteParts", { type: "Note", set: operationAt("query X { body }", 0).set }],
  ]);
  /* No __typename: the inline fragments and the two fragments on different types give no verdict; the one fragment on one type does. */
  assert.deepEqual(missingFields(set, { entries: [{ id: "1" }], owner: {}, mixed: {} }, fragments), ["owner.handle"]);
  /* With __typename, the fragment of that type counts. */
  assert.deepEqual(missingFields(set, { entries: [{ id: "1", __typename: "Photo" }], owner: { handle: "h" }, mixed: { __typename: "Note" } }, fragments), ["entries[].width", "mixed.body"]);
  /* A fragment that is not found adds nothing. */
  assert.deepEqual(missingFields(set, { entries: [], owner: {}, mixed: {} }), []);
});

/* ------------------------------------------------------------------ finding documents in a project */

test("documents are found in .graphql files, in script templates with their fragments elsewhere, and in JSON syntax trees, with and without git", () => {
  for (const asGit of [true, false]) {
    forgetDocuments();
    const root = scratch();
    if (asGit) gitInit(root);
    write(root, "src/queries/plots.graphql", PLOT_LIST);
    write(
      root,
      "src/seed/seed-query.ts",
      'import { gql } from "@apollo/client";\nimport { SEED_PARTS } from "./parts";\n\nexport const SEED = gql`\n  query SeedLookup($code: String!) {\n    seed(code: $code) {\n      ...SeedParts\n      stock\n    }\n  }\n  ${SEED_PARTS}\n`;\n',
    );
    write(root, "src/seed/parts.ts", 'export const SEED_PARTS = gql`\n  fragment SeedParts on Seed {\n    id\n    variety\n  }\n`;\n');
    /* A codegen document stored as a JSON syntax tree. */
    const ast = {
      kind: "Document",
      definitions: [
        {
          kind: "OperationDefinition",
          operation: "mutation",
          name: { kind: "Name", value: "WaterPlot" },
          selectionSet: { kind: "SelectionSet", selections: [{ kind: "Field", name: { kind: "Name", value: "waterPlot" }, selectionSet: { kind: "SelectionSet", selections: [{ kind: "Field", name: { kind: "Name", value: "wateredAt" } }] } }] },
        },
      ],
    };
    write(root, "src/generated/graphql.ts", `export const WaterPlotDocument = ${JSON.stringify(ast)} as unknown as DocumentNode;\n`);
    /* The canvas's folder and dependencies are never read. */
    write(root, "node_modules/pkg/index.js", "const q = `query Hidden { secret }`;\n");

    const { operations, fragments } = findOperations(root, ["PlotList", "SeedLookup", "WaterPlot", "Hidden", "Absent"]);
    assert.equal(operations.get("PlotList").copies.length, 1, `git: ${asGit}`);
    assert.equal(operations.get("SeedLookup").copies.length, 1);
    assert.equal(operations.get("WaterPlot").copies[0].type, "mutation");
    assert.equal(operations.get("Hidden").copies.length, 0, "node_modules is not the app's source");
    assert.equal(operations.get("Absent").copies.length, 0);
    assert.ok(fragments.has("SeedParts"), "a fragment in another file is found");

    assert.deepEqual(answerMissing(root, "SeedLookup", { seed: { id: "s1", stock: 3 } }).missing, ["seed.variety"], "the fragment's field counts");
    assert.deepEqual(answerMissing(root, "WaterPlot", { waterPlot: {} }).missing, ["waterPlot.wateredAt"]);
    assert.deepEqual(answerMissing(root, "PlotList", { plots: [], plotCount: 0 }).missing, []);
    assert.equal(answerMissing(root, "Absent", { x: 1 }), null, "no document: no verdict");
  }
});

test("no verdict where a document cannot be read, and only the fields every copy asks for when copies differ", () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  /* A JSON tree that is not valid JSON on its own (a spread of another constant) names the operation: no verdict. */
  write(root, "src/generated/a.ts", 'export const BedListDocument = {"kind":"Document","definitions":[{"kind":"OperationDefinition","operation":"query","name":{"kind":"Name","value":"BedList"}}, ...BedPartsDoc.definitions]};\n');
  write(root, "src/beds.graphql", "query BedList { beds { id size } }\n");
  assert.equal(answerMissing(root, "BedList", { beds: [{ id: "1" }] }), null);
  /* Two readable copies that ask for different fields: only what both ask for is missing. */
  write(root, "src/tools/one.graphql", "query ToolList { tools { id label weight } }\n");
  write(root, "src/tools/two.ts", "export const Q = gql`query ToolList { tools { id label color } }`;\n");
  forgetDocuments();
  assert.deepEqual(answerMissing(root, "ToolList", { tools: [{ id: "1" }] }).missing, ["tools[].label"]);
});

test("a name is an operation, is none, or cannot be told", () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  write(root, "src/plots.graphql", PLOT_LIST);
  write(root, "src/api.ts", 'export const upload = (body) => fetch("/files/chunk_upload", { method: "POST", body });\nexport const ping = () => client.request({ operationName: "HealthPing", query: DOC });\n');
  assert.equal(operationNamed(root, "PlotList"), true);
  assert.equal(operationNamed(root, "chunk_upload"), false, "an address part with no / is no operation");
  assert.equal(operationNamed(root, "HealthPing"), null, "sent as an operationName: cannot be told");
});

/* ------------------------------------------------------------------ the rules over a declaration */

const screensWith = (network) => [{ id: "plots-loaded", url: "/plots", network }];

test("answerFieldProblems names the frame, the operation and each missing field, and skips refusals and addresses", () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  write(root, "src/plots.graphql", PLOT_LIST);
  const problems = answerFieldProblems(screensWith([{ answer: "PlotList", data: { plots: [{ id: "1", name: "North" }] } }]), [], { root });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^plots-loaded: its answer to PlotList lacks `plots\[\]\.sunHours`, `plots\[\]\.owner`, `plots\[\]\.always` and `plotCount`, which the operation asks for \(src\/plots\.graphql\)/);
  assert.match(problems[0], /add each to data, as null where the page should show nothing$/);
  assert.deepEqual(answerFieldProblems(screensWith([{ answer: "PlotList", data: null, errors: [{ message: "refused" }] }]), [], { root }), [], "a refusal");
  assert.deepEqual(answerFieldProblems(screensWith([{ answer: "/api/plots", data: [] }]), [], { root }), [], "an address");
  assert.deepEqual(answerFieldProblems(screensWith([{ answer: "Unknown", data: {} }]), [], { root }), [], "no document, no verdict");
  const canvas = answerFieldProblems([], [{ answer: "PlotList", data: { plots: [] } }], { root });
  assert.match(canvas[0], /^the canvas: its answer to PlotList lacks `plotCount`/);
});

test("addressHints notes a rule whose name has no / and is no operation, and nothing else", () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  write(root, "src/plots.graphql", PLOT_LIST);
  const notes = addressHints(screensWith([{ answer: "chunk_upload", data: {} }, { hold: "PlotList" }, { fail: "/files/x" }]), [{ hold: "media_sync" }], { root });
  assert.equal(notes.length, 2);
  assert.match(notes[0], /^the canvas: the rule hold "media_sync" names no GraphQL operation in this project's source, and a rule matches a part of a request's address only when it holds a "\/", so it matches no request: write "\/media_sync"/);
  assert.match(notes[1], /^plots-loaded: the rule answer "chunk_upload" names no GraphQL operation/);
  /* Through lintAll, given the project: a note, never a problem. */
  const lint = lintAll({ screens: screensWith([{ answer: "chunk_upload", data: {} }]), network: [] }, { root });
  assert.equal(lint.network.length, 0);
  assert.equal(lint.notes.length, 1);
});

test("lintAll, given the project, holds an answer to its operation's fields (a network problem) once every rule parses", () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  write(root, "src/plots.graphql", PLOT_LIST);
  const decl = (network) => ({ screens: screensWith(network), network: [], groups: [], explorations: [] });
  assert.match(lintAll(decl([{ answer: "PlotList", data: { plots: [], plotCount: 0 } }]), { root }).network.join("\n"), /^$/);
  assert.match(lintAll(decl([{ answer: "PlotList", data: { plots: [] } }]), { root }).network.join("\n"), /^plots-loaded: its answer to PlotList lacks `plotCount`/);
  assert.equal(lintAll(decl([{ answer: "PlotList", data: { plots: [] } }])).network.length, 0, "without the project, no verdict");
  /* A rule that does not parse is named as before, and nothing more is asked of the list. */
  const broken = lintAll(decl([{ answer: "PlotList", data: { plots: [] }, extra: 1 }]), { root }).network;
  assert.equal(broken.length, 1);
  assert.match(broken[0], /answer does not take "extra"/);
});

/* ------------------------------------------------------------------ startChecks: everything together */

const FLOWS = (network) =>
  `export const CANVASES = { garden: { title: "Garden", viewport: { w: 1280, h: 800 }, flows: [{ id: "plots", title: "Plots", edges: [], screens: [
  { id: "plots-loaded", label: "Plots", route: "/plots", network: ${JSON.stringify(network)} },
] }] } };\n`;

test("startChecks lists every blocker it can know together, in one call, before anything is built or opened", async () => {
  forgetDocuments();
  const root = scratch();
  gitInit(root);
  write(root, "package.json", "{}\n");
  write(root, "node_modules/next/package.json", '{ "name": "next", "version": "14.2.3" }\n');
  /* A config the install cannot add either line to: it sets both keys already. */
  write(root, "next.config.mjs", 'const nextConfig = {\n  distDir: "build",\n  swcMinify: true,\n};\nexport default nextConfig;\n');
  write(root, "src/plots.graphql", PLOT_LIST);
  write(root, "design-canvas/project/flows.ts", FLOWS([{ answer: "PlotList", data: { plots: [] } }, { answer: "chunk_upload", data: {} }]));
  const started = Date.now();
  const { problems, notes } = await startChecks({
    root,
    canvasDir: path.join(root, "design-canvas"),
    settings: { appUrl: "http://localhost:3999" },
    plan: { kind: "web" },
    slugs: ["garden"],
    serverMode: async () => "dev",
    checkMemory: async () => ({ problem: "http://localhost:3999 is served by pid 1 (`next-server`), which holds 9.0 GB of memory, over the 6 GB limit", line: null }),
  });
  assert.ok(Date.now() - started < 30_000);
  assert.equal(problems.length, 3, problems.join("\n"));
  assert.match(problems[0], /over the 6 GB limit/);
  assert.match(problems.find((one) => /distDir/.test(one)), /^next\.config\.mjs does not read CANVAS_BUILD_DIR, and the install cannot add the line there \(it sets distDir already\)/);
  /* The kept names line: a note, as check-install --working says it, since the frames are still photographed. */
  assert.match(notes.find((one) => /swcMinify/.test(one)), /^next\.config\.mjs does not keep component names in the canvas's own build, and the install cannot add the line there \(it sets swcMinify already\)/);
  assert.match(problems.find((one) => /PlotList/.test(one)), /^plots-loaded: its answer to PlotList lacks `plotCount`/);
  assert.ok(notes.some((one) => /the rule answer "chunk_upload" names no GraphQL operation/.test(one)), notes.join("\n"));
});

test("startChecks: a production build at appUrl, and lines the install will add are a note, not a problem", async () => {
  forgetDocuments();
  const root = scratch();
  write(root, "package.json", "{}\n");
  write(root, "node_modules/next/package.json", '{ "name": "next", "version": "14.2.3" }\n');
  write(root, "next.config.mjs", "const nextConfig = {\n  reactStrictMode: true,\n};\nexport default nextConfig;\n");
  write(root, "design-canvas/project/flows.ts", FLOWS([]));
  const { problems, notes } = await startChecks({
    root,
    canvasDir: path.join(root, "design-canvas"),
    settings: { appUrl: "http://localhost:3999" },
    plan: { kind: "web" },
    slugs: ["garden"],
    serverMode: async () => "production",
    checkMemory: async () => ({ problem: null, line: "memory: the server at :3999 holds 1.2 GB (limit 6 GB)" }),
  });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /is a production build \(next start\)/);
  assert.ok(notes.includes("memory: the server at :3999 holds 1.2 GB (limit 6 GB)"));
  assert.ok(notes.some((one) => /^the install step adds the canvas's missing lines: the build folder line \(distDir\) and the kept names line \(swcMinify\) in next\.config\.mjs$/.test(one)), notes.join("\n"));
});

test("startChecks on a project with no declaration yet and no Next: nothing to say, no error", async () => {
  const root = scratch();
  write(root, "package.json", "{}\n");
  const { problems, notes } = await startChecks({ root, canvasDir: path.join(root, "design-canvas"), settings: {}, plan: { kind: "web" }, slugs: ["fresh"], checkMemory: async () => ({ problem: null, line: null }) });
  assert.deepEqual(problems, []);
  assert.deepEqual(notes, []);
});
