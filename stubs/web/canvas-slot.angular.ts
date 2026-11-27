/**
 * design-canvas adapter: an exploration option drawn inside the real screen of an Angular app, and the page slot.
 *
 * A question about a screen that exists names its `slot` in the question map: the element of that screen the options redesign.
 * Two local lines wrap that element in the component's template, the screen's line itself untouched between them, and the
 * component's file imports the slot, each a marked line:
 *
 *   import { CanvasSlot } from "<path to>/design-canvas/project/canvas-slot.angular"; // design-canvas:local
 *   imports: [
 *     CanvasSlot, // design-canvas:local
 *
 *   <canvas-slot name="<slug>/<question>" [props]="{ trips: trips, create: create }"><!-- design-canvas:local -->
 *     <app-trips-header [trips]="trips" (create)="create()" />
 *   </canvas-slot><!-- design-canvas:local -->
 *
 * On a canvas frame whose address names one of the slot's options (`?explore=<slug>/<question>/<option>&state=<state>`), that
 * option's component (the default export of its file) is drawn here with the inputs `state` and `props`, everything else on the
 * screen as it is.
 *
 * Named `*page` and placed once around `<router-outlet />`, it is the page slot: a whole-page option (today's option address
 * `/design-canvas/explore/<slug>/<question>/<option>?state=<state>`, or the option's own page with `?explore=`) and the Design
 * System specimen (`/design-canvas/system/<ids>`, or `?design-canvas-system=<ids>`) render inside the app's layout and CSS.
 *
 * For every real user, and whenever the address names nothing for this slot, the real element renders and nothing else changes.
 * Only a development build draws an option (`isDevMode()`, which the canvas's own `--configuration development` build keeps).
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */
import { NgComponentOutlet } from "@angular/common";
import { Component, Input, OnInit, isDevMode } from "@angular/core";

import { OPTIONS, type CanvasOption } from "../generated/explore.angular";
import { SystemSpecimen } from "./system-specimen.angular";
import { SYSTEM } from "./system.angular";

/* The query parameters and addresses a canvas frame names an option or the specimen with. */
const OPTION_PARAM = "explore";
const STATE_PARAM = "state";
const SYSTEM_PARAM = "design-canvas-system";
const PAGE = "*page";
const OPTION_PATH = /\/design-canvas\/explore\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/?$/;
const SYSTEM_PATH = /\/design-canvas\/system\/([^/?#]+)\/?$/;

type Option = { key: string; state: string; alone: boolean };

/** What the address asks the slot `name` to draw, or null. A hash router's address keeps its path and query after `#`. */
function askedOf(name: string, location: Location): { system: string[] } | Option | null {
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

@Component({
  selector: "canvas-slot",
  standalone: true,
  imports: [NgComponentOutlet, SystemSpecimen],
  /* The slot draws no box of its own: the element it wraps lays out as it did. */
  host: { style: "display: contents" },
  template: `
    @if (system) {
      <canvas-system-specimen [system]="declaration" [ids]="system" />
    } @else if (option && drawn) {
      <div [attr.data-explore-state]="option.key + ':' + option.state" [style]="option.alone && !drawn.page ? 'padding: 32px' : 'display: contents'">
        <ng-container *ngComponentOutlet="drawn.component; inputs: { state: option.state, props: props }" />
      </div>
    } @else if (option?.alone) {
      <p [attr.data-explore-missing]="option!.key + ':' + option!.state">No option {{ option!.key }} in state {{ option!.state || "(none)" }}</p>
    } @else {
      <ng-content />
    }
  `,
})
export class CanvasSlot implements OnInit {
  @Input() name = "";
  @Input() props: Record<string, unknown> = {};
  readonly declaration = SYSTEM;
  system: string[] | null = null;
  option: Option | null = null;
  drawn: CanvasOption | null = null;

  ngOnInit(): void {
    if (!isDevMode() || typeof window === "undefined") return;
    const asked = askedOf(this.name, window.location);
    if (asked && "system" in asked) {
      this.system = asked.system;
      return;
    }
    this.option = asked;
    const one = asked ? OPTIONS[asked.key] : undefined;
    this.drawn = one && asked && one.states.includes(asked.state) ? one : null;
  }
}
