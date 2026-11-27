<script lang="ts">
  /**
   * design-canvas adapter: the Design System specimen of a Svelte 5 app, drawn in the page slot (`<CanvasSlot name="*page">`
   * around the root layout's children), so every part renders inside the app's own CSS. Nobody reviews it: `system-capture.mjs`
   * photographs each cell. It keeps the contract of the Next specimen page (core/system-specimen.tsx) mark for mark:
   *
   *   - the declaration, without its render functions, as JSON in `<script id="canvas-system" type="application/json">`;
   *   - `data-system-ready` once the page has read which cell it is for (`?cell=<block>/<row>/<column>`);
   *   - `data-system-set` per set, `data-system-cell` and `data-system-force` per cell, `data-system-target` around the part,
   *     `data-system-failed` for a cell whose part could not render, `data-system-showing` for an overlay opened in place by a
   *     `canvas-system-cell` event.
   *
   * A Svelte set's `render(row, column)` returns `{ component, props }` (text content as a `children` snippet among the props), or
   * null where the combination does not exist. Svelte hands no props over from a page, so most of a Svelte app's variants are cut
   * from its screens instead, and this page draws only the sets a project declares by hand.
   *
   * DELETE THIS FILE WITH: the design-canvas/ folder.
   */
  import { onMount, type Component } from "svelte";

  import { systemCellKey, systemProblems, type SystemDeclaration } from "../core/system";

  let { system, ids }: { system: SystemDeclaration; ids: string[] } = $props();

  type Cell = { component: Component<any>; props?: Record<string, unknown> };

  /* The two grounds a part is photographed on, and the room around it, as the Next specimen. */
  const GROUND = { light: "#ffffff", dark: "#0f1b24" };
  const CELL_PAD = 20;
  const failure = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200);

  let only: string | null | undefined = $state(undefined);
  let showing: { set: string; cell: string } | null = $state(null);
  let main: HTMLElement | undefined = $state(undefined);

  const problems = $derived(systemProblems(system));
  const described = $derived({
    problems,
    sets: system.sets.map((one) => ({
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
          ids.includes(one.id) ? block.rows.flatMap((row) => block.columns.map((column) => [systemCellKey(block.id, row.id, column.id), column.force ?? null])) : [],
        ),
      })),
    })),
  });

  /* Each shown set's cells: a cell whose render throws is that cell's failure, never the page's. */
  const sets = $derived(
    system.sets
      .filter((one) => ids.includes(one.id))
      .map((set) => ({
        id: set.id,
        blocks: set.blocks.map((block) => ({
          id: block.id,
          cells: block.rows.flatMap((row) =>
            block.columns.flatMap((column) => {
              const key = systemCellKey(block.id, row.id, column.id);
              /* An overlay renders only when its own cell is asked for: two open dialogs on one page would cover each other. */
              if (block.overlay && only !== key && !(showing?.set === set.id && showing.cell === key)) return [];
              if (!block.overlay && only) return [];
              let part: Cell | null = null;
              let failed: string | null = null;
              try {
                part = (block.render(row.id, column.id) as unknown as Cell | null | undefined) ?? null;
              } catch (error) {
                failed = failure(error);
              }
              if (part === null && failed === null) return [];
              return [{ key, force: column.force ?? "", dark: Boolean(row.dark), part, failed }];
            }),
          ),
        })),
      })),
  );

  onMount(() => {
    /* JSON inside a script tag: `<` is escaped so no string in a label can close the tag. Markup may not hold a script or a style,
       so both are put in here. */
    const script = document.createElement("script");
    script.id = "canvas-system";
    script.type = "application/json";
    script.textContent = JSON.stringify(described).replace(/</g, "\\u003c");
    const still = document.createElement("style");
    still.textContent = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}";
    main?.prepend(still, script);
    const listen = (event: Event) => {
      const asked = (event as CustomEvent<{ set?: string; cell?: string } | null>).detail;
      showing = asked?.set && asked.cell ? { set: asked.set, cell: asked.cell } : null;
    };
    window.addEventListener("canvas-system-cell", listen);
    only = new URLSearchParams(window.location.search).get("cell");
    return () => window.removeEventListener("canvas-system-cell", listen);
  });
</script>

<main
  bind:this={main}
  data-system-ready={only === undefined ? undefined : ""}
  data-system-showing={showing ? `${showing.set}:${showing.cell}` : undefined}
  style="background: {only || showing ? GROUND.light : '#e9ecef'}; min-height: 100vh; padding: {only ? 160 : 24}px"
>
  {#if problems.length === 0 && only !== undefined}
    {#each sets as set (set.id)}
      <div data-system-set={set.id}>
        {#each set.blocks as block (block.id)}
          <section style="display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 32px">
            {#each block.cells as cell (cell.key)}
              <div
                data-system-cell={cell.key}
                data-system-force={cell.force}
                style="display: inline-flex; align-items: center; justify-content: center; padding: {CELL_PAD}px; background: {cell.dark ? GROUND.dark : GROUND.light}"
              >
                <div data-system-target="" style="display: inline-flex">
                  {#if cell.failed !== null || !cell.part}
                    <span data-system-failed={cell.failed}></span>
                  {:else}
                    {@const Part = cell.part.component}
                    <svelte:boundary>
                      <Part {...cell.part.props ?? {}} />
                      {#snippet failed(error)}
                        <span data-system-failed={failure(error)}></span>
                      {/snippet}
                    </svelte:boundary>
                  {/if}
                </div>
              </div>
            {/each}
          </section>
        {/each}
      </div>
    {/each}
  {/if}
</main>
