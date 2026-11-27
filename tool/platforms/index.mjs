/**
 * design-canvas — the platform adapter registry.
 *
 *   adapterFor(root, { settings, dir }) -> adapter | null
 *
 * The adapter of a project is the file `tool/platforms/<id>.mjs`, where `id` is `web-<kind>` for a web stack (`web-vue`,
 * `web-plain`, ...) or the native platform (`react-native`, `ios`, `android`, `flutter`), merged over the platform's defaults.
 * No adapter file means today's code path: Next never has one (a `web-next.mjs` is never loaded), and React Native keeps today's
 * Expo behavior until its file exists. Null when `platformOf` finds no project.
 *
 * An adapter file's default export (or, without one, its named exports) may give any of these; each is optional:
 *
 *   appliesTo(root, found, settings) -> boolean   whether the file covers this project at all; false keeps today's code path
 *                 (`found` is the detection record, `settings` as given to `adapterFor`: undefined reads the project's file)
 *   capabilities  { capture: "browser"|"device", explorer: "browser"|"device", slot, page, specimen, system,
 *                   openProof: "browser"|"device"|"later", network: "browser"|"runtime"|"none", abortsWrites,
 *                   address: "route"|"query", phoneOnly }
 *                 `slot` may be a function of `{ root, found, settings }`: `adapterFor` asks it once and keeps its answer as a boolean
 *   option        { ext, file(n, name), pattern, idOf(file), registry(options, ctx) -> { file, text } | null }
 *   lintOption(file, ctx) -> problems[]
 *   routeFiles(root) -> [{ route, file, dynamic }]
 *   sourceIndex(root) -> { components, raw }
 *   rawControls   { button: [...], field: [...], toggle: [...], dialog: [...] }
 *   installPlan(ctx) -> { files, localLines, todo, settings, kit }
 *   prepare(ctx) -> { rebuilt, why }
 *   openDriver(ctx) -> driver
 *   specimenSource(sets, ctx) -> { file, text }
 *
 * `capabilities` and `option` merge field by field over the defaults; every other key replaces its default. The returned adapter
 * also carries the detection record: `id`, `file` (the adapter file, or null), `platform`, `stack`, `expoRouter`, `appDir`, `why`.
 *
 * Two capabilities have no default, so a project with no adapter file reads exactly as before:
 *
 *   address    how a whole-page option and the Design System specimen are reached. "route" is today's: their own routes in the app
 *              (`/design-canvas/explore/<slug>/<question>/<option>?state=<state>`, `/design-canvas/system/<ids>`), which Next and the
 *              Expo app have. "query" is the page slot's: the page the option stands for, or the app's first page, with the option or
 *              the sets named in its query (`<page>?explore=<slug>/<question>/<option>&state=<state>`, `/?design-canvas-system=<ids>`).
 *              A web stack's adapter file is "query" unless it says otherwise, since no stack but Next has the canvas's own routes.
 *              `pageAddressOf` reads it.
 *   phoneOnly  the app is made for phones only, so a web explorer takes phone frames alone: `true`/`false`, or a function of
 *              `{ root, settings, stack }` that answers it. The settings' `devices.phone.only` says the same for one canvas and wins
 *              (a new canvas has it written when the install plan says `phoneOnly`).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { platformOf } from "../stack.mjs";

/** The folder the adapter files are in. */
export const PLATFORMS_DIR = path.dirname(fileURLToPath(import.meta.url));

/* Today's option files: `<n>-<name>.tsx` in a question's folder (explore-map.mjs `optionFiles`). Shared, so two defaults compare equal. */
const OPTION_PATTERN = /^\d+-[a-z0-9-]+\.tsx$/;
const optionFile = (n, name) => `${n}-${name}.tsx`;
const optionId = (file) => path.basename(file, ".tsx");

/** What a web project does today: everything in the browser, every exploration and Design System feature on. */
const WEB_TODAY = { capture: "browser", explorer: "browser", slot: true, page: true, specimen: true, system: true, openProof: "browser", network: "browser", abortsWrites: true };
/**
 * What a phone project does today (the React Native path): pictures from the simulator, options only on a page of their own, no
 * Design System, Open proved later by hand, no network rules.
 */
const NATIVE_TODAY = { capture: "device", explorer: "browser", slot: false, page: true, specimen: false, system: false, openProof: "later", network: "none", abortsWrites: false };

/** The adapter id of a detection record: `web-<kind>` or the native platform. */
export const adapterId = (found) => (found.platform === "web" ? `web-${found.stack.kind}` : found.platform);

/** The defaults an adapter file is merged over: today's behavior for the platform, and no hook. */
export function defaultsFor(platform) {
  return {
    capabilities: { ...(platform === "web" ? WEB_TODAY : NATIVE_TODAY) },
    option: { ext: ".tsx", file: optionFile, pattern: OPTION_PATTERN, idOf: optionId, registry: null },
    lintOption: null,
    routeFiles: null,
    sourceIndex: null,
    rawControls: null,
    installPlan: null,
    prepare: null,
    openDriver: null,
    specimenSource: null,
  };
}

/** The project's adapter (see the header). `dir` is where adapter files are looked for, the platforms folder by default. */
export async function adapterFor(root, { settings, dir = PLATFORMS_DIR } = {}) {
  const found = platformOf(root, { settings });
  if (!found) return null;
  const id = adapterId(found);
  const defaults = defaultsFor(found.platform);
  const candidate = path.join(dir, `${id}.mjs`);
  let file = id !== "web-next" && existsSync(candidate) ? candidate : null;
  let own = {};
  if (file) {
    const loaded = await import(pathToFileURL(file).href);
    own = loaded.default ?? Object.fromEntries(Object.entries(loaded).filter(([key]) => key !== "default"));
    /* A file that does not cover this project (the plain adapter and a package.json that names no UI framework) is not loaded. */
    if (typeof own.appliesTo === "function" && !own.appliesTo(root, found, settings)) [file, own] = [null, {}];
  }
  const merged = { ...defaults, ...own };
  merged.capabilities = { ...defaults.capabilities, ...(file && found.platform === "web" ? { address: "query" } : {}), ...own.capabilities };
  /* A slot that depends on the project is answered here, once, so every caller reads a plain boolean. */
  if (typeof merged.capabilities.slot === "function") merged.capabilities.slot = Boolean(merged.capabilities.slot({ root, found, settings }));
  merged.option = { ...defaults.option, ...own.option };
  return { id, file, ...found, ...merged };
}

/** How an adapter's whole-page options and specimen are reached (the `address` capability): "query" or today's "route". */
export const pageAddressOf = (adapter) => ((adapter?.capabilities ?? adapter)?.address === "query" ? "query" : "route");

/**
 * The address of the Design System specimen page for `ids` (set ids joined by commas), and of one `cell` alone on it, by the
 * adapter's `address` (`pageAddressOf`; `adapter` may be its capabilities, or null for today's route).
 */
export function specimenAddress(adapter, ids, { cell } = {}) {
  const sets = encodeURIComponent(ids);
  const alone = cell ? `cell=${encodeURIComponent(cell)}` : null;
  if (pageAddressOf(adapter) === "query") return `/?design-canvas-system=${sets}${alone ? `&${alone}` : ""}`;
  return `/design-canvas/system/${sets}${alone ? `?${alone}` : ""}`;
}

/**
 * Whether the app is made for phones only (the `phoneOnly` capability, see the header), with the settings' `devices.phone.only`
 * winning when it is given. A function capability is asked with `{ root, settings, stack }`.
 */
export function phoneOnlyOf(adapter, { root, settings } = {}) {
  const said = settings?.devices?.phone?.only;
  if (typeof said === "boolean") return said;
  const given = adapter?.capabilities?.phoneOnly;
  if (typeof given === "function") return Boolean(given({ root, settings: settings ?? null, stack: adapter?.stack ?? null }));
  return given === true;
}
