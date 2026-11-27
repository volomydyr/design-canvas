/**
 * design-canvas adapter: the Design System specimen of an Angular app, drawn in the page slot (`<canvas-slot name="*page">` around
 * `<router-outlet />`), so every part renders inside the app's own providers and CSS. Nobody reviews it: `system-capture.mjs`
 * photographs each cell. It keeps the contract of the Next specimen page (core/system-specimen.tsx) mark for mark:
 *
 *   - the declaration, without its render functions, as JSON in `<script id="canvas-system" type="application/json">`;
 *   - `data-system-ready` once the page has read which cell it is for (`?cell=<block>/<row>/<column>`);
 *   - `data-system-set` per set, `data-system-cell` and `data-system-force` per cell, `data-system-target` around the part,
 *     `data-system-failed` for a cell whose part could not render, `data-system-showing` for an overlay opened in place by a
 *     `canvas-system-cell` event.
 *
 * An Angular set's `render(row, column)` returns `{ component, inputs, text }` (`text` projected as the part's content), or null
 * where the combination does not exist. The declaration's types and checks are here rather than in core/system.ts, which an
 * Angular build would type-check and which names React's types; they follow that file's rules.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */
import { NgComponentOutlet } from "@angular/common";
import { Component, ElementRef, Input, OnDestroy, OnInit, inject, type Type } from "@angular/core";

/** One cell's part: the component, its inputs, and the words it holds. */
export type AngularCell = { component: Type<unknown>; inputs?: Record<string, unknown>; text?: string };
export type SystemRow = { id: string; label: string; screens?: number; dark?: boolean };
export type SystemColumn = { id: string; label: string; force?: "hover" | "focus" | "active" };
export type SystemBlock = {
  id: string;
  title: string;
  rows: SystemRow[];
  columns: SystemColumn[];
  render: (row: string, column: string) => AngularCell | null;
  overlay?: { shoot: string };
};
export type SystemSet = { id: string; name: string; group: string; source: string; blocks: SystemBlock[] };
export type SystemDeclaration = { sets: SystemSet[] };

const SYSTEM_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const cellKey = (block: string, row: string, column: string) => `${block}/${row}/${column}`;

/** Every problem with a declaration, in words, by the rules of core/system.ts `systemProblems`. */
function problemsOf(declaration: SystemDeclaration): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const set of declaration.sets) {
    if (!SYSTEM_ID.test(set.id)) problems.push(`set "${set.id}": an id is lowercase letters, digits and dashes`);
    if (seen.has(set.id)) problems.push(`set "${set.id}" is declared twice`);
    seen.add(set.id);
    if (!set.group?.trim()) problems.push(`set "${set.id}": name the section it belongs in (group)`);
    const blocks = new Set<string>();
    for (const block of set.blocks) {
      if (!SYSTEM_ID.test(block.id)) problems.push(`${set.id}/${block.id}: a block id is a slug`);
      if (blocks.has(block.id)) problems.push(`${set.id}/${block.id} is declared twice`);
      blocks.add(block.id);
      for (const axis of [block.rows, block.columns]) {
        const ids = new Set<string>();
        for (const one of axis) {
          if (!SYSTEM_ID.test(one.id)) problems.push(`${set.id}/${block.id}: "${one.id}" is not a slug`);
          if (ids.has(one.id)) problems.push(`${set.id}/${block.id}: "${one.id}" is declared twice`);
          ids.add(one.id);
        }
      }
    }
  }
  return problems;
}

/* The two grounds a part is photographed on, and the room around it, as the Next specimen. */
const GROUND = { light: "#ffffff", dark: "#0f1b24" };
const CELL_PAD = 20;
const failure = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200);

type Drawn = { key: string; force: string; style: string; part: AngularCell | null; content: Node[][]; failed: string | null };

@Component({
  selector: "canvas-system-specimen",
  standalone: true,
  imports: [NgComponentOutlet],
  template: `
    <main
      [attr.data-system-ready]="only === undefined ? null : ''"
      [attr.data-system-showing]="showing ? showing.set + ':' + showing.cell : null"
      [style]="'background: ' + (only || showing ? ground.light : '#e9ecef') + '; min-height: 100vh; padding: ' + (only ? 160 : 24) + 'px'"
    >
      @if (problems.length === 0 && only !== undefined) {
        @for (set of sets; track set.id) {
          <div [attr.data-system-set]="set.id">
            @for (block of set.blocks; track block.id) {
              <section style="display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 32px">
                @for (cell of block.cells; track cell.key) {
                  <div [attr.data-system-cell]="cell.key" [attr.data-system-force]="cell.force" [style]="cell.style">
                    <div data-system-target="" style="display: inline-flex">
                      @if (cell.failed !== null || !cell.part) {
                        <span [attr.data-system-failed]="cell.failed"></span>
                      } @else {
                        <ng-container *ngComponentOutlet="cell.part.component; inputs: cell.part.inputs ?? {}; content: cell.content" />
                      }
                    </div>
                  </div>
                }
              </section>
            }
          </div>
        }
      }
    </main>
  `,
})
export class SystemSpecimen implements OnInit, OnDestroy {
  @Input({ required: true }) system!: SystemDeclaration;
  @Input() ids: string[] = [];
  readonly ground = GROUND;
  only: string | null | undefined = undefined;
  showing: { set: string; cell: string } | null = null;
  problems: string[] = [];
  sets: { id: string; blocks: { id: string; cells: Drawn[] }[] }[] = [];
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly listen = (event: Event) => {
    const asked = (event as CustomEvent<{ set?: string; cell?: string } | null>).detail;
    this.showing = asked?.set && asked.cell ? { set: asked.set, cell: asked.cell } : null;
    this.draw();
  };

  ngOnInit(): void {
    this.problems = problemsOf(this.system);
    const described = {
      problems: this.problems,
      sets: this.system.sets.map((one) => ({
        id: one.id,
        name: one.name,
        group: one.group,
        source: one.source,
        blocks: one.blocks.map((block) => ({
          id: block.id,
          title: block.title,
          overlay: block.overlay,
          rows: block.rows,
          columns: block.columns,
          cells: Object.fromEntries(
            this.ids.includes(one.id) ? block.rows.flatMap((row) => block.columns.map((column) => [cellKey(block.id, row.id, column.id), column.force ?? null])) : [],
          ),
        })),
      })),
    };
    /* JSON inside a script tag: `<` is escaped so no string in a label can close the tag. A template may not hold a script or a
       style, so both are put in here. */
    const script = document.createElement("script");
    script.id = "canvas-system";
    script.type = "application/json";
    script.textContent = JSON.stringify(described).replace(/</g, "\\u003c");
    const still = document.createElement("style");
    still.textContent = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}";
    (this.host.nativeElement as HTMLElement).prepend(still, script);
    window.addEventListener("canvas-system-cell", this.listen);
    this.only = new URLSearchParams(window.location.search).get("cell");
    this.draw();
  }

  ngOnDestroy(): void {
    window.removeEventListener("canvas-system-cell", this.listen);
  }

  /** Each shown set's cells: a cell whose render throws is that cell's failure, never the page's. */
  private draw(): void {
    this.sets = this.system.sets
      .filter((one) => this.ids.includes(one.id))
      .map((set) => ({
        id: set.id,
        blocks: set.blocks.map((block) => ({
          id: block.id,
          cells: block.rows.flatMap((row) =>
            block.columns.flatMap((column): Drawn[] => {
              const key = cellKey(block.id, row.id, column.id);
              /* An overlay renders only when its own cell is asked for: two open dialogs on one page would cover each other. */
              if (block.overlay && this.only !== key && !(this.showing?.set === set.id && this.showing.cell === key)) return [];
              if (!block.overlay && this.only) return [];
              let part: AngularCell | null = null;
              let failed: string | null = null;
              try {
                part = block.render(row.id, column.id) ?? null;
              } catch (error) {
                failed = failure(error);
              }
              if (part === null && failed === null) return [];
              const style = `display: inline-flex; align-items: center; justify-content: center; padding: ${CELL_PAD}px; background: ${row.dark ? GROUND.dark : GROUND.light}`;
              return [{ key, force: column.force ?? "", style, part, content: part?.text ? [[document.createTextNode(part.text)]] : [], failed }];
            }),
          ),
        })),
      }));
  }
}
