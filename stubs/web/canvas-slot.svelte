<script lang="ts">
  /**
   * design-canvas adapter: an exploration option drawn inside the real screen of a Svelte 5 app, and the page slot.
   *
   * A question about a screen that exists names its `slot` in the question map: the element of that screen the options redesign.
   * Two local lines wrap that element in the app's own file, the screen's line itself untouched between them, and the import goes
   * into the component's `<script>`, marked the same way:
   *
   *   import CanvasSlot from "<path to>/design-canvas/project/canvas-slot.svelte"; // design-canvas:local
   *
   *   <CanvasSlot name="<slug>/<question>" props={{ trips, onCreate }}><!-- design-canvas:local -->
   *     <TripsHeader {trips} {onCreate} />
   *   </CanvasSlot><!-- design-canvas:local -->
   *
   * On a canvas frame whose address names one of the slot's options (`?explore=<slug>/<question>/<option>&state=<state>`), that
   * option's component is drawn here with `state` and the screen's real `props`, everything else on the screen as it is.
   *
   * Named `*page` and placed once around the root layout's `{@render children()}` (or the router's `<Router />`), it is the page
   * slot: a whole-page option (today's option address `/design-canvas/explore/<slug>/<question>/<option>?state=<state>`, or the
   * option's own page with `?explore=`) and the Design System specimen (`/design-canvas/system/<ids>`, or
   * `?design-canvas-system=<ids>`) render inside the app's layout and CSS.
   *
   * For every real user, and whenever the address names nothing for this slot, the real element renders and nothing else changes.
   * Only a development server or the canvas's own development-mode build draws an option (`pinsAllowed`).
   *
   * DELETE THIS FILE WITH: the design-canvas/ folder.
   */
  import { onMount, type Snippet } from "svelte";

  import { OPTIONS } from "../generated/explore.svelte.ts";
  import { SYSTEM } from "./system";
  import SystemSpecimen from "./system-specimen.svelte";

  let { name, props = {}, children }: { name: string; props?: Record<string, unknown>; children?: Snippet } = $props();

  /* The query parameters and addresses a canvas frame names an option or the specimen with. */
  const OPTION_PARAM = "explore";
  const STATE_PARAM = "state";
  const SYSTEM_PARAM = "design-canvas-system";
  const PAGE = "*page";
  const OPTION_PATH = /\/design-canvas\/explore\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/?$/;
  const SYSTEM_PATH = /\/design-canvas\/system\/([^/?#]+)\/?$/;

  type Option = { key: string; state: string; alone: boolean };

  /** A development server, or the canvas's own development-mode build (`vite build --mode development`), or a build opted in. */
  function pinsAllowed(): boolean {
    const env = (import.meta as unknown as { env?: { DEV?: boolean; MODE?: string; VITE_CANVAS_PINS?: string } }).env ?? {};
    return Boolean(env.DEV) || env.MODE === "development" || env.VITE_CANVAS_PINS === "1";
  }

  /** What the address asks this slot to draw, or null. A hash router's address keeps its path and query after `#`. */
  function askedOf(location: Location): { system: string[] } | Option | null {
    const hash = location.hash.startsWith("#/") ? location.hash.slice(1) : "";
    const query = location.search || (hash.includes("?") ? hash.slice(hash.indexOf("?")) : "");
    const params = new URLSearchParams(query);
    const where = (pattern: RegExp) => pattern.exec(location.pathname) ?? pattern.exec(hash.split("?")[0]);
    if (name === PAGE) {
      const system = params.get(SYSTEM_PARAM) ?? where(SYSTEM_PATH)?.[1] ?? null;
      if (system !== null) return { system: decodeURIComponent(system).split(",").filter(Boolean) };
    }
    const state = params.get(STATE_PARAM) ?? "";
    const path = where(OPTION_PATH);
    if (path) return name === PAGE ? { key: `${path[1]}/${path[2]}/${path[3]}`, state, alone: true } : null;
    const key = params.get(OPTION_PARAM);
    if (!key) return null;
    if (name === PAGE) return OPTIONS[key]?.page ? { key, state, alone: true } : null;
    return key.startsWith(`${name}/`) ? { key, state, alone: false } : null;
  }

  let system: string[] | null = $state(null);
  let option: Option | null = $state(null);
  /* Read after mount, so the server and the first client render are the real screen and nothing mismatches on hydration. */
  onMount(() => {
    if (!pinsAllowed()) return;
    const asked = askedOf(window.location);
    if (asked && "system" in asked) system = asked.system;
    else option = asked;
  });
  const drawn = $derived(option && OPTIONS[option.key]?.states.includes(option.state) ? OPTIONS[option.key] : null);
</script>

{#if system}
  <SystemSpecimen system={SYSTEM} ids={system} />
{:else if option && drawn}
  {@const Drawn = drawn.component}
  {#key `${option.key}:${option.state}`}
    <div data-explore-state="{option.key}:{option.state}" style={option.alone && !drawn.page ? "padding: 32px" : "display: contents"}>
      <Drawn state={option.state} {props} />
    </div>
  {/key}
{:else if option && option.alone}
  <p data-explore-missing="{option.key}:{option.state}">No option {option.key} in state {option.state || "(none)"}</p>
{:else}
  {@render children?.()}
{/if}
