/**
 * design-canvas — the fake app driver: a scripted app made of trees, for the tests of everything that runs over a driver (the
 * device steps, capture, explorer and Open). No device, no app; every call is kept in `calls`.
 *
 *   const driver = createFakeDriver({
 *     states: { orders: tree, filter: tree },                    named trees, each one state of the app
 *     routes: { "/orders": "orders" },                            an opened address goes to a state (its route, canvas params out)
 *     on: [{ in: "orders", node: "tag=new-order", action: "tap", go: "filter" }],   a node by tag=, id= or label, acted on;
 *                                                                 with no node, a key on no node ({ action: "key", text: "Back" })
 *     later: { loading: { reads: 2, go: "orders" } },             a state that turns into another after that many reads
 *     clock: fakeClock(),                                         time that moves only when something sleeps
 *     quiet: true,                                                `idle` says the app is quiet (`idle: true`), as the RN probe does
 *   });
 *
 * A transition may carry `handOver: "a share sheet"`: the trees read after it say the app handed over (`handedOver`), and, when the
 * act asked to `hold` it, that the hand-over was held in the app (`handOverHeld`), until the next act.
 *
 * Every `open` is a fresh app: the trees are copied again, so text typed before is gone. `setText` keeps the text in the node it
 * was typed into; `focus` moves the focus; `scroll` with no direction brings any node into view, with a direction only a node
 * that offers `scroll`. `goTo(state)` jumps to a state, `refuse(action, why)` makes every later act of that kind fail.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { parseCanvasAddress } from "./contract.mjs";
import { describeNode } from "./tree.mjs";

/** A clock for tests: `now()` and `sleep(ms)`, which moves the time on at once instead of waiting. */
export function fakeClock(start = 0) {
  let time = start;
  return {
    now: () => time,
    sleep: async (ms) => {
      time += Math.max(0, ms);
    },
  };
}

const copy = (value) => JSON.parse(JSON.stringify(value));

/** Whether a node is the one a transition names: `tag=<id>`, `id=<id>`, or its label. */
const names = (node, spec) => (spec.startsWith("tag=") ? node.tag === spec.slice(4) : spec.startsWith("id=") ? node.id === spec.slice(3) : node.label === spec);

/** The driver interface's `createDriver`, so the loader can open the fake by name like any other driver. */
export const createDriver = (ctx) => createFakeDriver(ctx);

export function createFakeDriver({ states = {}, routes = {}, on = [], later = {}, clock = fakeClock(), start = null, quiet = false } = {}) {
  const calls = [];
  const refusals = new Map();
  let trees = copy(states);
  let current = start;
  let reads = 0;
  let handedOver = null;

  const enter = (name) => {
    current = name;
    reads = 0;
  };
  const treeNow = () => (current === null ? null : trees[current]);

  return {
    name: "fake",
    calls,
    clock,
    async prepare() {
      calls.push({ op: "prepare" });
      return { rebuilt: false, why: "the fake app needs no build" };
    },
    async open({ address, network, press, fresh, person = false } = {}) {
      let parsed = null;
      try {
        parsed = parseCanvasAddress(address);
      } catch (error) {
        calls.push({ op: "open", address, network, press, fresh, person, parsed });
        return { ok: false, why: error.message };
      }
      calls.push({ op: "open", address, network, press, fresh, person, parsed });
      const state = routes[address] ?? routes[parsed.route] ?? routes[parsed.path];
      if (!state || !(state in states)) return { ok: false, why: `the fake app has no screen at ${parsed.route}` };
      trees = copy(states);
      enter(state);
      return { ok: true };
    },
    async tree() {
      calls.push({ op: "tree", state: current });
      if (current === null) return null;
      reads += 1;
      const turn = later[current];
      if (turn && reads > turn.reads) enter(turn.go);
      return handedOver ? { ...copy(treeNow()), ...handedOver } : copy(treeNow());
    },
    async act({ node, action, text, hold = false } = {}) {
      calls.push({ op: "act", node, action, text, state: current, ...(hold ? { hold } : {}) });
      handedOver = null;
      if (refusals.has(action)) return { ok: false, why: refusals.get(action) };
      const tree = treeNow();
      if (!tree) return { ok: false, why: "the fake app is not open" };
      const live = node ? tree.nodes.find((one) => one.id === node.id) : null;
      if (node && !live) return { ok: false, why: `${describeNode(node)} is not on the screen any more` };
      const anyNode = action === "key" || (action === "scroll" && text === undefined);
      if (live && !anyNode && !(live.actions ?? []).includes(action)) return { ok: false, why: `${describeNode(live)} offers no ${action}` };
      if (action === "setText" && live) live.value = String(text ?? "");
      if (action === "focus" && live) for (const one of tree.nodes) one.focused = one === live;
      /* A transition with no node is a key pressed on no node (`{ action: "key", text: "Back" }`): the app's own back. */
      const turn = on.find((one) => one.in === current && one.action === action && (one.node == null ? !node && (one.text === undefined || one.text === text) : live && names(live, one.node)));
      if (turn) enter(turn.go);
      if (turn?.handOver) handedOver = { handedOver: turn.handOver, ...(hold ? { handOverHeld: true } : {}) };
      return { ok: true };
    },
    async idle({ ms } = {}) {
      calls.push({ op: "idle", ms });
      return quiet ? { ok: true, idle: true } : { ok: true };
    },
    /** The app's save guard released after an Open's presses (`press`, the Open's own). */
    async release({ press } = {}) {
      calls.push({ op: "release", press });
      return { ok: true };
    },
    async close() {
      calls.push({ op: "close" });
    },
    /** Jump to a state, as if the app had got there by itself. */
    goTo(state) {
      enter(state);
    },
    /** Make every later act of this kind fail with this reason. */
    refuse(action, why) {
      refusals.set(action, why);
    },
  };
}
