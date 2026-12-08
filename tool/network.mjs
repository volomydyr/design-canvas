/**
 * design-canvas — network control: a screen says what the page's data requests do while the picture is taken, and the capture,
 * the oracle's Open pass and the preflight's live pass do exactly that, through this one module.
 *
 * A list that is still loading, a list that failed, a list with nothing in it and a save the server refused exist only while
 * the data is late, refused or empty, so no URL and no press reaches them. A screen declares the data's behavior
 * (`CanvasScreen.network`) and nothing in the app has to know the canvas exists.
 *
 * The rules, in a list, one key per rule, like `steps`. A rule names a GraphQL operation, or (any value with a `/` in it) a part
 * of a request's address, which is how a REST or any other `fetch`/XHR request is matched:
 *
 *   { hold: "DocumentList" }                           the request is never answered: the page stays in its loading state
 *   { fail: "ContactList" }                            answered with a GraphQL error: the page shows its failed state
 *   { fail: "X", message: "Offline" }                  the same, with the error text the app may print
 *   { answer: "ContactList", data: {...} }             answered by the capture: an empty list, a record, a refusal
 *   { answer: "ArchiveItem", data: null, errors: [{ message: "refused", extensions: { code: 403 } }] }
 *                                                      (a GraphQL answer or failure is JSON, or one event stream event when
 *                                                      the request accepts only `text/event-stream`: `wantsEventStream`)
 *   { hold: "/api/trips" }                             any fetch or XHR whose address contains "/api/trips", never answered
 *   { fail: "/api/trips", message: "Offline" }         answered 500 with `{ "error": "Offline" }`
 *   { answer: "/api/trips", data: [] }                 answered 200 with `data` as the JSON body (`errors` is GraphQL only)
 *   { writes: "abort" }                                canvas level only (`CanvasDeclaration.network`), and the default: every
 *                                                      write is aborted (see below); the rule may be left out
 *   { writes: "allow" }                                canvas level only, and dangerous: saves reach the server. Only for an app
 *                                                      whose data is a throwaway sandbox nobody else uses
 *
 * Writes are blocked by default, by the context-level guard (`guardWrites` in `browser-guards.mjs`, decided by `writeVerdict`
 * below): a GraphQL mutation, an operation whose type cannot be read, an upload, a REST call, a server action, a popup's request.
 * A screen's own rule runs first, so a frame can answer a save (a refusal) and nothing reaches the server either way.
 *
 * Reads from other hosts pass (a GET, HEAD or OPTIONS: a chart's data, an exchange rate), so a frame shows what a person sees.
 * Each is sent once per run and every later identical read is answered from that first answer (`isOutsideRead` below,
 * outside-reads.mjs), so the pictures, the check and its proof of Open show the same numbers and no load waits on the service.
 * A page's own files from another host (a font stylesheet, a font, a CDN script or stylesheet, an image: `isOutsidePart`) are
 * fetched once per run the same way; one that does not answer within a short cutoff is failed for the page and for the rest of
 * the run, so no load waits on it (`servePart` in outside-reads.mjs).
 * Anything else to a host that is not the app's, another app's, this machine's or one listed in `allowReads` (a POST, a beacon, a
 * socket) is refused by the same guard (`readVerdict` below) and fails as offline. A rule on its address answers it first.
 *
 * A GraphQL operation is named the way the app sends it: the `operationName`, or the name after `query` or `mutation` in the
 * document, exact and case sensitive. A screen's own rule that no request matches is a failed claim: a hold that matches
 * nothing would photograph live data under a "Loading" label.
 *
 * Where a rule lives: on the page, never the context, so one frame's held request cannot reach another lane's frame. A held
 * request is never sent to the server, and `dispose` aborts it before its page closes, because a page closed with a request
 * still paused lets the browser send it. A screen's rule for the same operation or address replaces the canvas's.
 *
 * What it does not see: a request the app's server makes (a server component's fetch never passes through the browser), a
 * GraphQL request with no operation name and no named document, a persisted query with no text, and a batch of operations
 * (never answered or held). A service worker answers from the worker: the capture blocks service workers whenever rules exist.
 *
 * The quiet wait lives here too (`trackRequests`): it waits until no fetch or XHR has been in flight for a moment. A held
 * request is not in flight for this purpose.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * The canvas's write policy, as the last canvas-wide list parsed in this process said it: "abort" unless the canvas declared
 * `{ writes: "allow" }`. Every tool parses its canvas's list before it opens a browser, and `openContext` reads this to decide
 * whether to install the context guard, so no tool has to pass the policy along.
 */
let canvasWrites = "abort";
export const writesPolicy = () => canvasWrites;

/**
 * Parts of an address the guard lets through, from `allowWrites` in `design-canvas/settings.json` (set by `loadSettings`): a request
 * an app sends as a POST that only reads, such as a session check on every page. Blocking it logs the capture out.
 */
let allowedWrites = [];
export const allowWrites = (parts) => {
  allowedWrites = [...(parts ?? [])];
};

/** Every rule kind, in the order the docs list them. */
export const NETWORK_KINDS = ["hold", "fail", "answer", "writes"];

/** The keys each kind takes besides its own. Anything else on a rule is a typo the run refuses rather than ignores. */
const EXTRA_KEYS = {
  hold: [],
  fail: ["message"],
  answer: ["data", "errors"],
  writes: [],
};

/** The longest list a screen or a canvas may carry: a longer one is a mock server, and that belongs in the app. */
export const MAX_RULES = 12;

/** A GraphQL operation name (`Name` in the spec). */
const OPERATION_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A rule that names a part of an address rather than an operation: anything with a `/` in it. */
const isAddress = (target) => target.includes("/");

/** What the page reads when a `fail` names no message. */
export const DEFAULT_FAIL_MESSAGE = "The capture made this request fail";

/**
 * The quiet wait's two numbers, shared by the capture, the preflight's live pass and the oracle's Open pass so that all three read
 * a page in the same condition: nothing may have been in flight for this long, and the wait goes on for this long at most.
 */
export const QUIET_MS = 400;
export const QUIET_CAP_MS = 10_000;

/** How the three request-level rules read in a claim: "the page asked for X and the capture held it". */
const VERB = { hold: "held", fail: "failed", answer: "answered" };

/** A request is GraphQL when its path says so. Anything else is not the capture's business and goes through untouched. */
export const isGraphqlUrl = (url) => /graphql/i.test(url.pathname ?? String(url));

/* ------------------------------------------------------------------ the declaration */

/**
 * Validate a list of rules and return it, or throw with the position and the reason. Runs before a browser exists, so a typo in
 * the third rule fails the run in milliseconds. `canvas: true` is the canvas-wide list, the only place `writes` may be.
 */
export function parseNetwork(list, where = "a screen", { canvas = false } = {}) {
  if (list === undefined || list === null) return [];
  const fail = (at, message) => {
    throw new Error(`${where}: network[${at}] ${message}`);
  };
  if (!Array.isArray(list)) throw new Error(`${where}: network must be a list of rules, got ${typeof list}`);
  if (list.length > MAX_RULES)
    throw new Error(`${where}: ${list.length} network rules is a mock server, not a list of rules (at most ${MAX_RULES}); answer the app's data in the app instead`);
  const seen = new Map();
  let writes = 0;
  if (canvas) canvasWrites = "abort";
  list.forEach((rule, at) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) return fail(at, `is not an object like { hold: "OperationName" }`);
    const present = Object.keys(rule).filter((key) => NETWORK_KINDS.includes(key));
    if (present.length === 0) {
      const first = Object.keys(rule)[0] ?? "(empty)";
      return fail(at, `has an unknown rule "${first}". The rules are: ${NETWORK_KINDS.join(", ")}`);
    }
    if (present.length > 1) return fail(at, `names ${present.join(" and ")}: one rule does one thing`);
    const kind = present[0];
    const allowed = new Set([kind, ...EXTRA_KEYS[kind]]);
    for (const key of Object.keys(rule)) if (!allowed.has(key)) return fail(at, `${kind} does not take "${key}". It takes: ${[...allowed].join(", ")}`);
    if (kind === "writes") {
      if (!canvas) return fail(at, `writes is declared once, on the canvas (CanvasDeclaration.network), and never on a screen`);
      if (rule.writes !== "abort" && rule.writes !== "allow")
        return fail(at, `writes takes "abort" (the default, so it may be left out) or "allow" (saves reach the server: only for a throwaway sandbox)`);
      canvasWrites = rule.writes;
      writes += 1;
      if (writes > 1) return fail(at, `writes is declared twice`);
      return;
    }
    const op = rule[kind];
    if (typeof op !== "string" || !(OPERATION_NAME.test(op) || isAddress(op)))
      return fail(at, `${kind} needs the operation's name as the app sends it (letters, digits and underscores), or a part of the request's address with a / in it`);
    if (seen.has(op)) return fail(at, `${kind} names ${op}, which network[${seen.get(op)}] already handles: an operation gets one rule`);
    seen.set(op, at);
    if (kind === "fail" && rule.message !== undefined && !(typeof rule.message === "string" && rule.message.trim().length > 0))
      return fail(at, `message must be the text of the error, as a non-empty string`);
    if (kind === "answer") {
      if (isAddress(op) && "errors" in rule) return fail(at, `errors is for a GraphQL operation; a rule on an address answers its "data" as the response body`);
      if (!("data" in rule) && !("errors" in rule)) return fail(at, `answer needs "data" (what the server returns, or null) or "errors", or both`);
      if (rule.errors !== undefined && !(Array.isArray(rule.errors) && rule.errors.length > 0 && rule.errors.every((one) => one && typeof one === "object" && !Array.isArray(one))))
        return fail(at, `errors must be a non-empty list of error objects like { message: "refused" }`);
    }
  });
  return list;
}

/** One rule in a word or two: `hold DocumentList`. */
export function describeRule(rule) {
  const kind = NETWORK_KINDS.find((one) => rule && Object.prototype.hasOwnProperty.call(rule, one));
  if (!kind) return "unknown rule";
  return kind === "writes" ? `writes ${rule.writes === "allow" ? "allow" : "abort"}` : `${kind} ${rule[kind]}`;
}

/** A list in one line, for a log and for the preflight. */
export function describeNetwork(list) {
  return (list ?? []).map(describeRule).join(", ");
}

/**
 * What makes two frames of one route different pictures, in words: a loading, an empty and a failed list share their route, so
 * the duplicate-picture rule has to count the rules, and its message says which. Sorted, because two screens that hold the same
 * operations in another order are the same picture. `writes` is left out on purpose: it changes no picture.
 */
export function networkSignature(list) {
  return (list ?? [])
    .filter((rule) => !("writes" in rule))
    .map(describeRule)
    .sort()
    .join(", ");
}

/**
 * The same, as an identity: two frames that answer one operation with different data are different pictures (a list with nothing in
 * it and a list with one row), which the words above cannot tell apart, so each rule carries a short digest of what it says.
 * Used as the key of the duplicate-picture rule; `networkSignature` is what its message prints.
 */
export function networkKey(list) {
  return (list ?? [])
    .filter((rule) => !("writes" in rule))
    .map((rule) => {
      const kind = NETWORK_KINDS.find((one) => Object.prototype.hasOwnProperty.call(rule, one));
      const said = createHash("sha256").update(JSON.stringify([rule.data ?? null, rule.errors ?? null, rule.message ?? null])).digest("hex").slice(0, 8);
      return `${kind} ${rule[kind]} ${said}`;
    })
    .sort()
    .join(", ");
}

/**
 * The rules one frame runs under: the canvas-wide list, then the screen's own, a screen's rule replacing the canvas's for the
 * same operation. `required` is true for a screen's own rules only: the frame says what its page asks for, so a rule nothing
 * asked for is a failed claim, while a canvas-wide rule applies to whatever pages happen to ask and proves nothing.
 */
export function mergeNetwork(canvasList, screenList) {
  const byOperation = new Map();
  for (const [scope, list] of [
    ["canvas", canvasList],
    ["screen", screenList],
  ]) {
    for (const entry of list ?? []) {
      const kind = NETWORK_KINDS.find((one) => Object.prototype.hasOwnProperty.call(entry, one));
      if (kind === "writes") continue;
      const op = entry[kind];
      byOperation.set(op, { kind, op, url: isAddress(op), scope, required: scope === "screen", message: entry.message, data: entry.data, errors: entry.errors });
    }
  }
  return { rules: [...byOperation.values()] };
}

/** Does this declaration ask the capture to do anything to the network at all? */
export const hasNetwork = (canvasList, screenList) => (canvasList ?? []).length > 0 || (screenList ?? []).length > 0;

/* ------------------------------------------------------------------ reading a request */

/** Parse JSON, or `undefined` when it is not JSON (an `application/graphql` body is the document itself). */
function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The top-level operations of a GraphQL document, in order: `[{ type: "query" | "mutation" | "subscription", name: string | null }]`.
 * Comments and strings are skipped, a fragment is not an operation, and a document that starts with `{` is the anonymous
 * query shorthand. It reads words at the top level only, so a field called `mutation` inside a selection is never taken for one.
 */
export function listOperations(source) {
  const text = String(source ?? "");
  const found = [];
  let at = 0;
  let braces = 0;
  let parens = 0;
  let pending = null;
  let fragment = false;
  const isStart = (char) => /[A-Za-z_]/.test(char ?? "");
  const isWord = (char) => /[A-Za-z0-9_]/.test(char ?? "");
  while (at < text.length) {
    const char = text[at];
    if (char === "#") {
      while (at < text.length && text[at] !== "\n" && text[at] !== "\r") at += 1;
      continue;
    }
    if (char === '"') {
      if (text.startsWith('"""', at)) {
        const end = text.indexOf('"""', at + 3);
        at = end === -1 ? text.length : end + 3;
      } else {
        at += 1;
        while (at < text.length && text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
        at += 1;
      }
      continue;
    }
    if (char === "(") parens += 1;
    else if (char === ")") parens = Math.max(0, parens - 1);
    else if (char === "{") {
      if (braces === 0 && parens === 0) {
        if (pending) found.push(pending);
        else if (!fragment) found.push({ type: "query", name: null });
        pending = null;
        fragment = false;
      }
      braces += 1;
    } else if (char === "}") braces = Math.max(0, braces - 1);
    else if (braces === 0 && parens === 0 && isStart(char)) {
      let end = at;
      while (isWord(text[end])) end += 1;
      const word = text.slice(at, end);
      if (word === "query" || word === "mutation" || word === "subscription") {
        let next = end;
        while (/[\s,]/.test(text[next] ?? "")) next += 1;
        let name = null;
        if (isStart(text[next])) {
          let stop = next;
          while (isWord(text[stop])) stop += 1;
          name = text.slice(next, stop);
          end = stop;
        }
        pending = { type: word, name };
      } else if (word === "fragment") {
        fragment = true;
        pending = null;
      }
      at = end;
      continue;
    }
    at += 1;
  }
  return found;
}

/** One request payload (`{ query, operationName }`) as the operation it runs. Null when it names none. */
function operationOf(payload) {
  if (!payload || typeof payload !== "object") return null;
  const text = typeof payload.query === "string" ? payload.query : "";
  const wanted = typeof payload.operationName === "string" && payload.operationName.length > 0 ? payload.operationName : null;
  const listed = text ? listOperations(text) : [];
  const chosen = wanted ? listed.find((one) => one.name === wanted) : listed[0];
  if (chosen) return { type: chosen.type, name: chosen.name ?? wanted };
  /* A named operation the document does not define, or no document at all (a persisted query): the name is known, the type is not. */
  return wanted ? { type: "unknown", name: wanted } : null;
}

/**
 * The operations a request carries, as `[{ type, name }]`: one for an ordinary request, several for a batch, none for a
 * request that is not GraphQL at all. A POST body that is JSON is read as the payload (or the list of them); one that is not
 * is the document itself. A GET carries its document in the address (`?query=...&operationName=...`), which is how urql
 * sends a read it wants cached.
 */
export function operationsOf(request) {
  const method = String(request.method?.() ?? "GET").toUpperCase();
  const body = method === "GET" || method === "HEAD" ? null : request.postData?.();
  let payloads = [];
  if (body) {
    const parsed = tryJson(body);
    payloads = parsed === undefined ? [{ query: body }] : Array.isArray(parsed) ? parsed : [parsed];
  } else {
    try {
      const params = new URL(request.url()).searchParams;
      const query = params.get("query");
      const operationName = params.get("operationName");
      if (query || operationName) payloads = [{ query: query ?? "", operationName: operationName ?? undefined }];
    } catch {
      payloads = [];
    }
  }
  return payloads.map(operationOf).filter(Boolean);
}

/* ------------------------------------------------------------------ deciding */

const labelOf = (operation) => operation.name ?? "unnamed";

/** A save, for the policy: a mutation, or an operation whose type cannot be read (a persisted query): it may be one. */
export const isSave = (operation) => operation.type === "mutation" || operation.type === "unknown";

/**
 * What to do with one request, as a pure decision so it is tested without a browser: `{ action: "answer" | "hold" | "fail", rule }`
 * for a fetch or XHR whose address contains a rule's address, or a GraphQL request carrying one operation a rule names, and
 * `{ action: "continue" }` for everything else, which then meets the context's write guard.
 */
export function decide(request, merged) {
  const type = request.resourceType?.();
  if (type === "fetch" || type === "xhr") {
    const rule = merged.rules.find((one) => one.url && String(request.url()).includes(one.op));
    if (rule) return { action: rule.kind, rule };
  }
  let graphql = false;
  try {
    graphql = isGraphqlUrl(new URL(request.url()));
  } catch {
    graphql = false;
  }
  const operations = graphql ? operationsOf(request) : [];
  if (operations.length !== 1 || !operations[0].name) return { action: "continue" };
  const rule = merged.rules.find((one) => !one.url && one.op === operations[0].name);
  return rule ? { action: rule.kind, rule } : { action: "continue" };
}

/* ------------------------------------------------------------------ the write guard's verdict */

/** The methods that read. Anything else is a write wherever it goes, unless it is the canvas's own API. */
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The canvas's own routes in the app (comments, shots): the canvas's tools may write there, nothing else may. */
export const CANVAS_API = "/api/design-canvas/";

/**
 * Is this request a write, for the context-level guard (`guardWrites` in `browser-guards.mjs`): `{ write: false }` or
 * `{ write: true, label }`, a pure decision so it is tested without a browser. A write is:
 *   - a GraphQL request carrying a save (`isSave`: a mutation, or a type that cannot be read), batches included, GET included;
 *   - a GraphQL request that is not a read method and carries no operation this module can read (it cannot be shown to read);
 *   - any other request that is not GET, HEAD or OPTIONS (an upload, a REST call, a server action, an analytics post), except a
 *     same-origin request to the canvas's own API (`CANVAS_API`), which only the canvas's tools send.
 * A request whose address contains a part the project lists in `allowWrites` is never a write (`allowed`, the parts this process
 * read from the settings unless given).
 * `origin` is the origin of the page that sent the request, when known.
 */
export function writeVerdict(request, { origin, allowed = allowedWrites } = {}) {
  const method = String(request.method?.() ?? "GET").toUpperCase();
  let url;
  try {
    url = new URL(request.url());
  } catch {
    return READ_METHODS.has(method) ? { write: false } : { write: true, label: `${method} (unreadable address)` };
  }
  if (allowed.some((part) => url.href.includes(part))) return { write: false };
  if (isGraphqlUrl(url)) {
    const operations = operationsOf(request);
    const saves = operations.filter(isSave);
    if (saves.length > 0) return { write: true, label: saves.map((one) => `${one.type} ${labelOf(one)}`).join(", ") };
    if (operations.length === 0 && !READ_METHODS.has(method)) return { write: true, label: `${method} ${url.host}${url.pathname} (no readable operation)` };
    return { write: false };
  }
  if (READ_METHODS.has(method)) return { write: false };
  if (url.pathname.startsWith(CANVAS_API) && origin && url.origin === origin) return { write: false };
  return { write: true, label: `${method} ${url.host}${url.pathname}` };
}

/* ------------------------------------------------------------------ saves over the app's own socket */

/** What the page is told when a save it sent over a socket was held, in the protocols that have an error reply. */
export const SOCKET_HELD = "The capture held this save";

/**
 * Whether a socket to the app's own host speaks a protocol whose saves the guard can read, by its address: Socket.IO (`EIO=` in
 * the query), Phoenix channels and LiveView, Meteor and SockJS (a path ending in `/websocket`), Blazor (`/_blazor`), Action Cable
 * (`/cable`) and GraphQL over a socket (`graphql`, `gql` or `subscriptions` in the path). A dev server's reload socket matches
 * none of them and is never routed.
 */
export function socketWatched(url) {
  const pathname = String(url?.pathname ?? "");
  return (
    /[?&]EIO=\d/.test(String(url?.search ?? "")) ||
    /\/websocket\/?$/.test(pathname) ||
    /\/_blazor(?:\/|$)/.test(pathname) ||
    /\/cable\/?$/.test(pathname) ||
    /(?:^|\/)(?:graphql|gql|subscriptions)(?:[/._-]|$)/i.test(pathname)
  );
}

/** Phoenix events that join, leave, keep the line open or follow a link: everything else a client sends is handled by the server. */
const PHOENIX_PASS = new Set(["phx_join", "phx_leave", "heartbeat", "live_patch", "cids_will_destroy", "cids_destroyed"]);
/** Blazor's invocations that run the app's handlers: a browser event, a call from script, the data an upload sends. */
const BLAZOR_SAVES = ["DispatchBrowserEvent", "BeginInvokeDotNetFromJS", "ReceiveJSDataChunk", "ReceiveByteArray"];

/** A binary message's bytes as one character each, in Node (a Buffer) and in a page (an ArrayBuffer or a typed array) alike. */
function latin1Of(message) {
  const bytes = message instanceof ArrayBuffer ? new Uint8Array(message) : new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/**
 * Is one message a page sends on a watched socket (`socketWatched`) a save, while writes are refused: `{ write: false }` or
 * `{ write: true, label, reply?, attachments? }`, a pure decision so it is tested without a browser. Held, as the HTTP guard
 * refuses everything that is not a read:
 *   - GraphQL over a socket (graphql-ws `subscribe`, subscriptions-transport-ws `start`) carrying a save by `isSave`; `reply` is the
 *     protocol's error for that id, so the page shows a failure instead of waiting;
 *   - a Phoenix or LiveView message whose event is not a join, a leave, a heartbeat or a link (`PHOENIX_PASS`), in either
 *     serializer; `reply` is the channel's error reply for that ref;
 *   - a Socket.IO event (`42`) or binary event (`45`), whose binary parts that follow are held with it (`attachments`);
 *   - a Blazor invocation that runs the app's handlers (`BLAZOR_SAVES`), in its JSON or its MessagePack form;
 *   - a Meteor method call and an Action Cable `perform`.
 * Everything else passes: a read, a subscription, a handshake, a ping. A socket whose address contains a part listed in
 * `allowWrites` (`allowed`, as in `writeVerdict`) passes whole.
 */
export function socketWriteVerdict(url, message, { allowed = allowedWrites } = {}) {
  if (allowed.some((part) => url.href.includes(part))) return { write: false };
  const where = `socket ${url.host}${url.pathname}`;
  const held = (what, more = {}) => ({ write: true, label: `${what} (${where})`, ...more });
  const blazor = /\/_blazor(?:\/|$)/.test(url.pathname);
  if (typeof message !== "string") {
    if (!blazor) return { write: false };
    const text = latin1Of(message);
    const target = BLAZOR_SAVES.find((name) => text.includes(name));
    return target ? held(target) : { write: false };
  }
  if (/[?&]EIO=\d/.test(url.search)) {
    const event = /^4([25])(?:(\d+)-)?(?:\/[^,[]*,)?\d*(\[[\s\S]*)$/.exec(message);
    if (!event) return { write: false };
    const name = tryJson(event[3])?.[0];
    return held(`emit ${typeof name === "string" ? name : "event"}`, event[1] === "5" ? { attachments: Number(event[2] ?? 0) } : {});
  }
  if (blazor) {
    for (const record of message.split("\u001e")) {
      const parsed = tryJson(record);
      if ((parsed?.type === 1 || parsed?.type === 4) && BLAZOR_SAVES.includes(parsed.target)) return held(parsed.target);
    }
    return { write: false };
  }
  const parsed = tryJson(message);
  if (!parsed || typeof parsed !== "object") return { write: false };
  if (Array.isArray(parsed)) {
    const [joinRef, ref, topic, event, payload] = parsed;
    if (parsed.length !== 5 || typeof topic !== "string" || typeof event !== "string" || PHOENIX_PASS.has(event)) return { write: false };
    const reply = JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "error", response: { reason: SOCKET_HELD } }]);
    return held(`event ${event === "event" && typeof payload?.event === "string" ? payload.event : event}`, { reply });
  }
  if ((parsed.type === "subscribe" || parsed.type === "start") && parsed.payload && typeof parsed.payload === "object") {
    const operation = operationOf(parsed.payload);
    if (!operation || !isSave(operation)) return { write: false };
    const payload = parsed.type === "subscribe" ? [{ message: SOCKET_HELD }] : { message: SOCKET_HELD };
    return held(`${operation.type} ${labelOf(operation)}`, { reply: JSON.stringify({ id: parsed.id, type: "error", payload }) });
  }
  if (typeof parsed.topic === "string" && typeof parsed.event === "string" && "ref" in parsed) {
    if (PHOENIX_PASS.has(parsed.event)) return { write: false };
    const reply = JSON.stringify({ topic: parsed.topic, event: "phx_reply", payload: { status: "error", response: { reason: SOCKET_HELD } }, ref: parsed.ref });
    return held(`event ${parsed.event === "event" && typeof parsed.payload?.event === "string" ? parsed.payload.event : parsed.event}`, { reply });
  }
  if (parsed.msg === "method") return held(`method ${typeof parsed.method === "string" ? parsed.method : "unnamed"}`);
  if (parsed.command === "message") {
    const action = typeof parsed.data === "string" ? tryJson(parsed.data)?.action : null;
    return held(`perform ${typeof action === "string" ? action : "unnamed"}`);
  }
  return { write: false };
}

/**
 * The save verdicts above, as script text a page can run (an expression for `{ writeVerdict, socketWatched, socketWriteVerdict }`):
 * the same functions, so a frame's Open, which replays its presses in a browser no tool drives (open-replay.js), holds exactly what
 * the capture's guard aborts. Each verdict takes `allowed` (the settings' `allowWrites`) from its caller there.
 */
export const PAGE_VERDICTS = `(() => {
  const allowedWrites = [];
  const READ_METHODS = new Set(${JSON.stringify([...READ_METHODS])});
  const CANVAS_API = ${JSON.stringify(CANVAS_API)};
  const SOCKET_HELD = ${JSON.stringify(SOCKET_HELD)};
  const PHOENIX_PASS = new Set(${JSON.stringify([...PHOENIX_PASS])});
  const BLAZOR_SAVES = ${JSON.stringify(BLAZOR_SAVES)};
  const isGraphqlUrl = ${String(isGraphqlUrl)};
  const isSave = ${String(isSave)};
  const labelOf = ${String(labelOf)};
  ${[tryJson, listOperations, operationOf, operationsOf, latin1Of, writeVerdict, socketWatched, socketWriteVerdict].map(String).join("\n  ")}
  return { writeVerdict, socketWatched, socketWriteVerdict };
})()`;

/* ------------------------------------------------------------------ data from other hosts */

/**
 * What the pages may read from hosts other than the app's: from `loadSettings`, the hosts of `appUrl` and of the other `apps`, and
 * the hosts the project lists in `allowReads` (an app whose backend lives elsewhere, such as a staging API). An entry with a port
 * matches that port only; one without matches the host on any port.
 */
let readHosts = { apps: [], allowed: [] };
export const allowReads = ({ apps = [], hosts = [] } = {}) => {
  const hostOf = (address) => {
    try {
      return new URL(address).hostname.toLowerCase();
    } catch {
      return null;
    }
  };
  readHosts = { apps: apps.map(hostOf).filter(Boolean), allowed: hosts.map((one) => String(one).toLowerCase()) };
};

/** The request types that are the page's own parts and load as they always did: they draw the page, they carry no live data. */
const PAGE_PARTS = new Set(["document", "script", "stylesheet", "image", "font", "media"]);
/**
 * The page parts that, from another host, are kept for the run and cut when they do not answer (`isOutsidePart`). A document (a
 * frame from another site) loads as it always did, and media is read in ranges as it plays, which one kept answer cannot serve.
 */
const KEPT_PARTS = new Set(["script", "stylesheet", "image", "font"]);

/** This machine, by name: the app's dev server, the canvas server and another app on a port of their own all live here. */
export const isLoopback = (hostname) =>
  hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "[::1]" || hostname === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);

/**
 * Is this request one the canvas refuses instead of sending to another host: `{ refuse: false }` or `{ refuse: true, host, label }`,
 * a pure decision so it is tested without a browser. A read from another host passes: a GET, HEAD or OPTIONS over http or https
 * (a chart's data, an exchange rate, a feed), so a frame shows the content a person sees. Refused: anything else whose type is not
 * one of the page's own parts (`PAGE_PARTS`: a POST or other write, a beacon, a socket), on the web (http, https, ws, wss), to a
 * host that is not this machine, not the host of an address in `origins` (the pages' own, from `openContext`) or of the
 * settings' `appUrl` and `apps`, and not listed in `allowReads`. Nothing is sent to a third party but a read.
 */
export function readVerdict(request, { origins = [] } = {}) {
  const { outside, outsidePart, ...verdict } = judgeRead(request, { origins });
  return verdict;
}

/**
 * Is this request a plain read the guard lets through to another host (not this machine, not the app's or another app's host,
 * not one in `allowReads`), whose answer is kept for the run (`serveOutside` in outside-reads.mjs)? The page's own parts
 * (pictures, scripts, fonts) are not: they load as they always did.
 */
export const isOutsideRead = (request, { origins = [] } = {}) => judgeRead(request, { origins }).outside === true;

/**
 * Is this request one of the page's own files (a script, a stylesheet, a font, an image: `KEPT_PARTS`) fetched with a GET over
 * http or https from another host (not this machine, not the app's or another app's host, not one in `allowReads`)? Its first
 * fetch of the run is kept and served to every later load, and cut when it does not answer (`servePart` in outside-reads.mjs).
 * The app's own files, wherever its server is, never are.
 */
export const isOutsidePart = (request, { origins = [] } = {}) => judgeRead(request, { origins }).outsidePart === true;

/** Is `url` on another host: not this machine, not the host of an address in `origins` or of an app, not listed in `allowReads`? */
function isOtherHost(url, origins) {
  if (!awayHost(url, origins)) return false;
  return !readHosts.allowed.some((entry) => entryNames(entry, url));
}

/** Is `url` on another host, `allowReads` aside: not this machine, not the host of an address in `origins` or of an app? */
function awayHost(url, origins) {
  const hostname = url.hostname.toLowerCase();
  if (isLoopback(hostname)) return false;
  return ![...origins, ...readHosts.apps].some((one) => {
    try {
      return (String(one).includes("://") ? new URL(one).hostname : String(one)).toLowerCase() === hostname;
    } catch {
      return false;
    }
  });
}

/** Does one `allowReads` entry name this address's host: with a port that port only, without one the host on any port? */
const entryNames = (entry, url) => {
  const name = String(entry).toLowerCase();
  return name.includes(":") ? name === url.host.toLowerCase() : name === url.hostname.toLowerCase();
};

/**
 * The host (with its port) of an address on another host, `allowReads` aside, or null: what the explorer records of the hosts its
 * pages reach (`outsideKinds` in explore.mjs), whether or not the settings let them read now.
 */
export function foreignHost(address, origins = []) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!/^(?:https?|wss?):$/.test(url.protocol)) return null;
  return awayHost(url, origins) ? url.host.toLowerCase() : null;
}

/** The request types that only change how a page looks, never which states or presses it has: a picture and a font. */
export const LOOK_ONLY_KINDS = new Set(["image", "font"]);

/**
 * Do two `allowReads` lists differ only in hosts the pages load nothing but pictures and fonts from? `kinds` is the explorer's record
 * of the other hosts its pages reached, host (with its port) to the request types sent there (`foreignHost`); an entry added or
 * removed that names no recorded host changed nothing a page sent. Returns `{ lookOnly, entries }`: the entries added or removed, and
 * whether every one is such a host. Without a record (`kinds` null) nothing can be told, so `lookOnly` is false.
 */
export function readsChangeLookOnly(before = [], now = [], kinds = null) {
  const norm = (list) => new Set((Array.isArray(list) ? list : []).map((one) => String(one).toLowerCase()));
  const was = norm(before);
  const is = norm(now);
  const entries = [...new Set([...was, ...is])].filter((one) => was.has(one) !== is.has(one)).sort();
  if (!kinds || typeof kinds !== "object") return { lookOnly: false, entries };
  const lookOnly = entries.every((entry) =>
    Object.entries(kinds).every(([host, types]) => {
      let url;
      try {
        url = new URL(`http://${host}`);
      } catch {
        return true;
      }
      return !entryNames(entry, url) || (Array.isArray(types) && types.every((type) => LOOK_ONLY_KINDS.has(type)));
    }),
  );
  return { lookOnly, entries };
}

/**
 * The hosts of `sources` (image addresses) that an entry of `hosts` (`allowReads`) names, sorted and each once: what a picture holding
 * those images was taken under, so a change of the setting for exactly those hosts puts the picture out of date (`changedSince` in
 * capture.mjs).
 */
export function allowedHostsOf(sources = [], hosts = []) {
  const out = new Set();
  for (const source of sources) {
    let url;
    try {
      url = new URL(source);
    } catch {
      continue;
    }
    if ((hosts ?? []).some((entry) => entryNames(entry, url))) out.add(url.host.toLowerCase());
  }
  return [...out].sort();
}

function judgeRead(request, { origins = [] } = {}) {
  const type = request.resourceType?.();
  const part = PAGE_PARTS.has(type);
  let url;
  try {
    url = new URL(request.url());
  } catch {
    return { refuse: false };
  }
  if (part) {
    if (!KEPT_PARTS.has(type) || !/^https?:$/.test(url.protocol) || String(request.method?.() ?? "GET").toUpperCase() !== "GET") return { refuse: false };
    return isOtherHost(url, origins) ? { refuse: false, outsidePart: true } : { refuse: false };
  }
  if (!/^(?:https?|wss?):$/.test(url.protocol)) return { refuse: false };
  if (!isOtherHost(url, origins)) return { refuse: false };
  /* A plain read (GET, HEAD, OPTIONS over http or https) passes, so a chart's data or an exchange rate shows as the person sees
     it. A socket can send as well as read, and a request with no method given is judged as before: both stay refused. */
  const given = request.method?.();
  if (given && READ_METHODS.has(String(given).toUpperCase()) && /^https?:$/.test(url.protocol) && request.resourceType?.() !== "websocket") return { refuse: false, outside: true };
  const method = String(given ?? "GET").toUpperCase();
  return { refuse: true, host: url.host, label: `${method} ${url.host}${url.pathname}` };
}

/* ------------------------------------------------------------------ pictures from other hosts that never draw */

/**
 * Why a picture from another host never draws, from what its request came to, or null when it is a picture: `failed` is the
 * browser's error text when it never got an answer, else `status`, `contentType` and `bytes` (the body's length) of the answer.
 * Returns `{ how, detail }`: "cut" (the read guard stopped waiting for its host, `servePart` in outside-reads.mjs), "failed" (no
 * answer for another reason), "empty" (an answer with no body) or "not-image" (an answer of text, a page or data). An answer with an
 * error status that still carries a picture draws (an icon service's placeholder), so the status alone decides nothing.
 */
export function imageFault({ failed = null, status = null, contentType = "", bytes = null } = {}) {
  if (failed) return /timed ?out|ERR_TIMED_OUT/i.test(String(failed)) ? { how: "cut", detail: "it did not answer in time" } : { how: "failed", detail: String(failed) };
  const type = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  const said = [status, type].filter(Boolean).join(", ");
  if (bytes === 0) return { how: "empty", detail: `an empty answer${said ? ` (${said})` : ""}` };
  if (type && !type.startsWith("image/") && type !== "application/octet-stream" && type !== "binary/octet-stream") return { how: "not-image", detail: `an answer that is not a picture (${said})` };
  return null;
}

/**
 * What an answer the run's store of answers from other hosts kept (outside-reads.mjs: `{ status, headers, body }` with the body in
 * base64, or `{ failed }`) says of a picture: `imageFault` on it.
 */
export const keptImageFault = (answer) =>
  answer?.failed
    ? imageFault({ failed: answer.failed })
    : imageFault({ status: answer?.status ?? null, contentType: answer?.headers?.["content-type"] ?? "", bytes: typeof answer?.body === "string" ? Buffer.from(answer.body, "base64").length : null });

/**
 * The closing lines for pictures from other hosts that never drew, one per host and kind (`records`: `{ url, host, how, detail,
 * routes }`). A picture its host answered with nothing drawable is shown broken by the app itself: `brokenImages` is the fix, and
 * `allowReads` would change nothing. One the read guard cut is let through by listing its host in `allowReads` (`allowed`, the
 * entries now: a host already listed was not cut by the guard). `prefix` starts each line ("explore: ").
 */
export function brokenImageLines(records = [], { allowed = [], prefix = "", earlier = false } = {}) {
  const groups = new Map();
  for (const one of records) {
    let url;
    try {
      url = new URL(one.url);
    } catch {
      continue;
    }
    const how = one.how === "cut" && allowed.some((entry) => entryNames(entry, url)) ? "failed" : one.how;
    const key = `${one.host}|${how}`;
    if (!groups.has(key)) groups.set(key, { host: one.host, hostname: url.hostname, how, detail: one.detail, urls: new Set(), routes: new Set() });
    groups.get(key).urls.add(one.url);
    for (const route of one.routes ?? []) groups.get(key).routes.add(route);
  }
  const listed = (set, cap) => `${[...set].sort().slice(0, cap).join(", ")}${set.size > cap ? `, and ${set.size - cap} more` : ""}`;
  const when = earlier ? "in the last run, " : "";
  return [...groups.values()].map((group) => {
    const what = `${when}${group.urls.size} picture(s) from ${group.host} never drew (${listed(group.urls, 3)}), on ${listed(group.routes, 3)}`;
    if (group.how === "cut")
      return `${prefix}${what}: the read guard stopped waiting for its host. List it in design-canvas/settings.json as "allowReads": ["${group.hostname}"] so they load, or declare brokenImages naming their address if the app really shows them broken`;
    return `${prefix}${what}: its host answered with ${group.how === "failed" ? `no picture (${group.detail})` : group.detail}, so the app shows them broken wherever they appear and "allowReads" would not change that. ${group.how === "failed" ? "Declare brokenImages naming their address on the frames that show them" : "The capture and the check take them as the app shows them and say so once, so no brokenImages is needed"}`;
  });
}

/* ------------------------------------------------------------------ a session refresh */

/**
 * The name of something that refreshes a session, with case, `-`, `_` and `.` taken out: refresh before a token or a session
 * (RefreshToken, refresh_token, RefreshAccessToken, RefreshSession) or after it (TokenRefresh). A data refresh (RefreshProducts)
 * and a token of something else (RefreshStoreToken, a push token) do not match.
 */
const REFRESH_NAME = /^(?:refresh(?:access|auth|id|jwt)?(?:token|tokens|session)|(?:token|session)refresh)$/;
/** The parts an address's `refresh` sits under when it refreshes a session (`/auth/refresh`, `/session/refresh`). */
const SESSION_PARTS = new Set(["auth", "oauth", "oauth2", "token", "tokens", "session", "sessions", "jwt"]);
/** The parts an OAuth token endpoint sits under (`/oauth/token`, `/connect/token`, Supabase's `/auth/v1/token`). */
const TOKEN_PARTS = new Set(["auth", "oauth", "oauth2", "connect"]);
const squash = (word) => word.toLowerCase().replace(/[-_.]/g, "");

/**
 * Is a request the write guard blocked (by its label from `writeVerdict`) the app asking for a new session? A refresh blocked by
 * the guard never succeeds, so the app can never be signed in again in that browser: `guardWrites` stops the run on it. Narrow on
 * purpose, because a false stop costs a whole run:
 *   - a GraphQL mutation (or an operation of unknown type) named as `REFRESH_NAME` says, alone or in a batch;
 *   - an address whose last part is named so (`/api/auth/refresh-token`), whose last part is `refresh` under a session part
 *     (`/auth/refresh`, `/token/refresh`), or whose last part is an OAuth `token` endpoint (`/oauth/token`, `/connect/token`,
 *     `/auth/v1/token`, or `/token` alone, which is where Firebase and bare OAuth servers keep it). A version part (`v1`) is skipped.
 * Not a session refresh: a sign-in (`Token`, `Login`), a sign-out, a data refresh (`/api/inventory/refresh`), a device or push
 * token (`/api/push/token`), `/api/token`, a session check (`/api/auth/session`, `/api/auth/verify`), a read, an unreadable request.
 */
export function isSessionRefresh(label) {
  const text = String(label ?? "");
  const address = /^[A-Z]+ [^/\s]+(\/\S*)$/.exec(text);
  if (address) {
    const parts = address[1]
      .split("/")
      .map(squash)
      .filter((part) => part && !/^v\d+$/.test(part));
    const [last, before] = [parts.at(-1), parts.at(-2)];
    if (!last) return false;
    if (REFRESH_NAME.test(last)) return true;
    if (last === "refresh") return SESSION_PARTS.has(before);
    if (last === "token") return before === undefined || TOKEN_PARTS.has(before);
    return false;
  }
  return text.split(", ").some((one) => {
    const operation = /^(?:mutation|unknown) (\S+)$/.exec(one);
    return Boolean(operation && REFRESH_NAME.test(squash(operation[1])));
  });
}

/** A name that says it checks the session: one of these words inside it, or `me` alone (`/api/users/me`). */
const CHECK_WORD = /verify|validate|session|refresh|whoami/;
/** A name that signs in, signs up or signs out: a write by its name, never offered as a read. */
const SIGN_NAME = /^(?:login|signin|logon|logout|signout|logoff|signoff|signup|register)$/;
const checkWordOf = (name) => {
  const word = squash(String(name ?? "")).replace(/[^a-z0-9]/g, "");
  if (!word || SIGN_NAME.test(word)) return null;
  return word === "me" ? "me" : (CHECK_WORD.exec(word)?.[0] ?? null);
};

/**
 * Does a request the write guard held say, by its own name or its body, that it only checks the session? The word that says so
 * (`verify`, `session`, `me`, `refresh`, `validate`, `whoami`), or null. Read from the address's parts (`/api/auth/verify`,
 * `/api/users/me`), a GraphQL operation's name in the label (`mutation VerifySession`), and the body's own names: a JSON body's
 * keys and its short word values, a form's field names. A request whose address or body names a sign-in, sign-up or sign-out is
 * never one. Nothing of the body is kept or printed: a session check's body is often the token itself.
 */
export function readsByName(label, body = null) {
  const text = String(label ?? "");
  const address = /^[A-Z]+ [^/\s]+(\/\S*)$/.exec(text);
  const names = address
    ? address[1]
        .split("/")
        .filter((part) => part && !/^v\d+$/.test(part))
        .reverse()
    : text.split(", ").map((one) => /^(?:mutation|unknown|query) (\S+)$/.exec(one)?.[1] ?? "");
  if (typeof body === "string" && body.length > 0 && body.length <= 20_000) {
    try {
      const walk = (value, depth) => {
        if (depth > 2 || value === null || typeof value !== "object") return;
        for (const [key, inner] of Object.entries(value)) {
          names.push(key);
          if (typeof inner === "string" && /^[A-Za-z][A-Za-z_-]{1,31}$/.test(inner)) names.push(inner);
          walk(inner, depth + 1);
        }
      };
      walk(JSON.parse(body), 0);
    } catch {
      for (const pair of body.split("&")) if (/^[A-Za-z][\w-]{0,40}=/.test(pair)) names.push(pair.split("=")[0]);
    }
  }
  if (names.some((name) => SIGN_NAME.test(squash(name).replace(/[^a-z0-9]/g, "")))) return null;
  for (const name of names) {
    const word = checkWordOf(name);
    if (word) return word;
  }
  return null;
}

/** What the server would have said, for an `answer` or a `fail`: a GraphQL payload, or for a rule on an address the body itself. */
export function bodyOf(rule) {
  if (rule.url) return rule.kind === "fail" ? { error: rule.message ?? DEFAULT_FAIL_MESSAGE } : rule.data === undefined ? null : rule.data;
  if (rule.kind === "fail") return { data: null, errors: [{ message: rule.message ?? DEFAULT_FAIL_MESSAGE }] };
  const payload = { data: rule.data === undefined ? null : rule.data };
  if (rule.errors) payload.errors = rule.errors;
  return payload;
}

/**
 * A GraphQL client that accepts only an event stream (GraphQL over SSE) reads nothing from a JSON body, so a GraphQL rule's answer
 * goes back in the form the request asked for: one `next` event carrying the payload, then `complete`. A client that also accepts
 * JSON (most send both) gets JSON.
 */
export const wantsEventStream = (accept) => /text\/event-stream/i.test(accept ?? "") && !/json/i.test(accept ?? "");
export const eventStreamOf = (payload) => `event: next\ndata: ${JSON.stringify(payload)}\n\nevent: complete\ndata:\n\n`;

/**
 * The CORS headers a fulfilled answer needs when the app's API is on another origin than the page: the browser refuses an
 * answer the server did not mark as allowed, and a fulfilled one never met the server. A same-origin request has no `Origin`
 * header and gets none.
 */
function corsFor(request) {
  const origin = request.headers?.().origin;
  return origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" } : {};
}

/* ------------------------------------------------------------------ the quiet wait */

/**
 * A request open this long is not the page's data arriving, it is a channel the app keeps open: a GraphQL subscription over
 * HTTP, a stream, a long-poll. The quiet wait stops counting it after this long, so a page that always holds one does not pay
 * the whole cap on every frame. Six seconds, because a slow read must still be waited for (the fixture's `SlowTotal` answers
 * in 4.5 seconds). A read slower than that is still covered by the waits that look at the page (the placeholders, the claims,
 * two identical pictures), and the run names every request it stopped waiting for. See "A frame that waits ten seconds for a
 * request that never ends" in references/traps.md.
 */
export const LONG_LIVED_MS = 6_000;

/**
 * What a request is, across pages: the method, the address without its query string (a long-poll's cursor changes on every
 * call) and the GraphQL operation names it carries. Two frames' copies of the same subscription share it; two different reads
 * to one `/graphql` endpoint do not.
 */
export function requestSignature(request) {
  const method = String(request.method?.() ?? "GET").toUpperCase();
  let where = String(request.url?.() ?? "");
  try {
    const url = new URL(where);
    where = `${url.origin}${url.pathname}`;
  } catch {
    /* Not an absolute address: the whole string is the best name there is. */
  }
  let names = [];
  try {
    names = operationsOf(request).map(labelOf);
  } catch {
    names = [];
  }
  return names.length > 0 ? `${method} ${where} ${names.join(",")}` : `${method} ${where}`;
}

/**
 * Which requests are in flight on a page (`fetch` and `xhr` only: a document, an image or a font has its own wait). Held
 * requests are released from the count by the route handler, because they never finish and the page is meant to be waiting.
 * `release` can arrive before the `request` event does, so a released request is remembered and never counted.
 *
 * Long-lived requests are not waited for (see `LONG_LIVED_MS`): one open longer than that stops counting, and one whose
 * signature is in `longLived` never counts at all. `learn()` adds the signatures of requests that were still open when the
 * page was done with (it runs in the controller's `dispose`), so a run that shares one set pays the threshold once, on the
 * first frames, and not on every frame after. A read that was merely slow finished before its page closed and is never
 * learned, which is why the learning waits for the end of a frame rather than for the threshold.
 */
export function trackRequests(page, { longLived = new Set(), longLivedMs = LONG_LIVED_MS } = {}) {
  /** request -> { at, signature } */
  const inflight = new Map();
  const released = new WeakSet();
  let last = Date.now();
  const counts = (request) => {
    const type = request.resourceType?.();
    return type === "fetch" || type === "xhr";
  };
  /** Is this request still something to wait for, at `now`? */
  const waitingFor = (entry, now) => now - entry.at < longLivedMs && !longLived.has(entry.signature);
  const onRequest = (request) => {
    if (!counts(request) || released.has(request)) return;
    const entry = { at: Date.now(), signature: requestSignature(request) };
    inflight.set(request, entry);
    /* A channel this run already knows is not activity: a long-poll that answers and opens again every few seconds would
       otherwise reset the quiet window on every reconnect. */
    if (!longLived.has(entry.signature)) last = entry.at;
  };
  const onDone = (request) => {
    const entry = inflight.get(request);
    if (!entry) return;
    inflight.delete(request);
    if (waitingFor(entry, Date.now())) last = Date.now();
  };
  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  return {
    release(request) {
      released.add(request);
      inflight.delete(request);
    },
    pending: () => [...inflight.keys()].map((request) => request.url()),
    /** The signatures of what is still open now and has been for `longLivedMs`, added to the shared set. Returns the new ones. */
    learn() {
      const now = Date.now();
      const learned = [];
      for (const entry of inflight.values()) {
        if (now - entry.at < longLivedMs || longLived.has(entry.signature)) continue;
        longLived.add(entry.signature);
        learned.push(entry.signature);
      }
      return learned;
    },
    /**
     * Resolves when nothing that is still worth waiting for has been in flight for `quietMs`, or when `capMs` is up, whichever is
     * first. `quiet: false` says it was the cap, with what was still out: the caller reports it as a note and takes the picture
     * anyway. `ignored` names the long-lived requests the wait did not count, by signature, so the caller can say so.
     */
    async quiet({ quietMs = QUIET_MS, capMs = QUIET_CAP_MS } = {}) {
      const deadline = Date.now() + capMs;
      for (;;) {
        const now = Date.now();
        const entries = [...inflight.entries()];
        const waiting = entries.filter(([, entry]) => waitingFor(entry, now));
        const ignored = [...new Set(entries.filter(([, entry]) => !waitingFor(entry, now)).map(([, entry]) => entry.signature))];
        if (waiting.length === 0 && now - last >= quietMs) return { quiet: true, pending: [], ignored };
        if (now >= deadline) return { quiet: false, pending: waiting.map(([request]) => request.url()), ignored };
        await sleep(50);
      }
    },
  };
}

/* ------------------------------------------------------------------ doing it */

/**
 * Put the rules on a page, before it navigates. Returns a controller:
 *   `hits`      how many requests each rule matched, by operation or address
 *   `unmet()`   the screen's own rules that no request has matched yet (a claim that is not yet proved)
 *   `report()`  what happened, for the manifest: `[{ rule, scope, hits }]`
 *   `tracker`   the in-flight tracker, for the quiet wait
 * `longLived` is a set of request signatures the quiet wait does not count, shared across the pages of one run so a channel the
 * app always holds open is learned once (see `trackRequests`); left out, each page learns on its own.
 * With nothing to do it registers no route at all, so a page with no rules is exactly the page it always was.
 */
export async function applyNetwork(page, merged, { longLived } = {}) {
  const tracker = trackRequests(page, { longLived });
  const hits = new Map(merged.rules.map((rule) => [rule.op, 0]));
  /** The routes of held requests, still waiting: `dispose` aborts them before the page closes. */
  const held = [];
  const control = {
    hits,
    tracker,
    unmet: () => merged.rules.filter((rule) => rule.required && hits.get(rule.op) === 0),
    /** Is this page holding a request back right now? A hold rule that has been hit: the page is a loading frame by declaration. */
    holding: () => merged.rules.some((rule) => rule.kind === "hold" && (hits.get(rule.op) ?? 0) > 0),
    report: () => merged.rules.map((rule) => ({ rule: describeRule({ [rule.kind]: rule.op }), scope: rule.scope, hits: hits.get(rule.op) ?? 0 })),
    /**
     * Abort every held request before the page is closed: closing a page with a request still paused lets the browser send it,
     * and for a held mutation that is a save. Whoever opened the page calls this in its `finally`, ahead of `page.close()`. Safe
     * to call twice, and on a page that is already gone.
     */
    async dispose() {
      /* What is still open at the end of the frame, and has been for a while, is a channel: the run stops waiting for it. */
      tracker.learn();
      await Promise.allSettled(held.splice(0).map((route) => route.abort("aborted")));
    },
  };
  if (merged.rules.length === 0) return control;
  const addresses = merged.rules.filter((rule) => rule.url).map((rule) => rule.op);
  await page.route((url) => isGraphqlUrl(url) || addresses.some((part) => url.href.includes(part)), async (route) => {
    const request = route.request();
    try {
      /* Fallback, never continue: what this page lets through still passes the context's write guard (`guardWrites`), which
         a `route.continue()` here would skip. */
      if (String(request.method()).toUpperCase() === "OPTIONS") {
        await route.fallback();
        return;
      }
      const verdict = decide(request, merged);
      if (verdict.action === "continue") {
        await route.fallback();
        return;
      }
      hits.set(verdict.rule.op, (hits.get(verdict.rule.op) ?? 0) + 1);
      if (verdict.action === "hold") {
        tracker.release(request);
        held.push(route);
        return;
      }
      const status = verdict.rule.url && verdict.action === "fail" ? 500 : 200;
      const stream = !verdict.rule.url && wantsEventStream(request.headers?.().accept);
      await route.fulfill({
        status,
        contentType: stream ? "text/event-stream" : "application/json",
        headers: corsFor(request),
        body: stream ? eventStreamOf(bodyOf(verdict.rule)) : JSON.stringify(bodyOf(verdict.rule)),
      });
    } catch {
      /* The page went away under the handler (a request can arrive after its page was closed): there is nobody to answer. The
         request falls to the context's write guard, so an error here can never be the way a save gets out. */
      try {
        await route.fallback();
      } catch {
        /* Already handled, or closed with the page. */
      }
    }
  });
  return control;
}

/** A rule nobody asked for, as the claim the manifest records: "the page asked for X and the capture held it". */
export const unmetClaim = (rule) => `the page asked for ${rule.op} and the capture ${VERB[rule.kind]} it`;

/**
 * The rules that matched no request in a whole run, one line each, for the end of a capture. `rules` is `[{ kind, op, scope, frames }]`
 * (`frames`: the frames a screen's own rule belongs to), `addresses` the requests the run's pages sent, as `METHOD /path`. A value
 * with no "/" is an operation name, matched only against a GraphQL request naming it (`decide`), so a part of a REST address written
 * without its "/" never matches: the line says so, and names the request it was probably meant for when the run sent one.
 */
export function unmatchedRuleLines(rules, { addresses = [] } = {}) {
  return (rules ?? []).map(({ kind, op, scope, frames = [] }) => {
    const shown = frames.length > 3 ? `${frames.slice(0, 3).join(", ")} and ${frames.length - 3} more` : frames.join(", ");
    const head = scope === "canvas" ? `the canvas's rule { ${kind}: "${op}" } matched no request in this run` : `${shown}: the rule { ${kind}: "${op}" } matched no request in this run`;
    if (isAddress(op)) return `${head}: no fetch or XHR address contained "${op}"`;
    const sent = addresses.find((one) => one.toLowerCase().includes(op.toLowerCase()));
    const segment = sent ? sent.split(" ").pop().split("/").find((part) => part.toLowerCase().includes(op.toLowerCase())) : null;
    return (
      `${head}: a value without "/" is read as a GraphQL operation name and matches only a GraphQL request that names it` +
      (sent ? `. The pages sent ${sent}: to match that address, write the rule with a "/", as { ${kind}: "/${segment ?? op}" }` : `; to match part of an address instead, write it with a "/", as { ${kind}: "/${op}" }`)
    );
  });
}

/** The hits in one short line for the capture's result row: `hold DocumentList x1`. */
export function describeHits(control) {
  return control
    .report()
    .map((one) => `${one.rule} x${one.hits}`)
    .join(", ");
}
