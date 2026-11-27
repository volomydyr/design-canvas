<script setup lang="ts">
/**
 * design-canvas adapter: the Design System specimen of a Vue app, drawn in the page slot (`<CanvasSlot name="*page">` around
 * `<RouterView />`), so every part renders inside the app's own providers and CSS. Nobody reviews it: `system-capture.mjs`
 * photographs each cell. It keeps the contract of the Next specimen page (core/system-specimen.tsx) mark for mark:
 *
 *   - the declaration, without its render functions, as JSON in `<script id="canvas-system" type="application/json">`;
 *   - `data-system-ready` once the page has read which cell it is for (`?cell=<block>/<row>/<column>`);
 *   - `data-system-set` per set, `data-system-cell` and `data-system-force` per cell, `data-system-target` around the part,
 *     `data-system-failed` for a cell whose part could not render, `data-system-showing` for an overlay opened in place by a
 *     `canvas-system-cell` event.
 *
 * A Vue set's `render(row, column)` returns a VNode (`h(Part, props, () => "Save Changes")`), or null where the combination does
 * not exist.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */
import { computed, defineComponent, h, onBeforeUnmount, onErrorCaptured, onMounted, ref, shallowRef, type PropType, type VNode } from "vue";

import { systemCellKey, systemProblems, type SystemDeclaration } from "../core/system";

const own = defineProps<{ system: SystemDeclaration; ids: string[] }>();

/* The two grounds a part is photographed on, and the room around it, as the Next specimen. */
const GROUND = { light: "#ffffff", dark: "#0f1b24" };
const CELL_PAD = 20;

const failure = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200);

/** One cell whose part throws while it renders is that cell's failure, never the page's. */
const CellBoundary = defineComponent({
  setup(_, { slots }) {
    const failed = ref<string | null>(null);
    onErrorCaptured((error) => {
      failed.value = failure(error);
      return false;
    });
    return () => (failed.value !== null ? h("span", { "data-system-failed": failed.value }) : slots.default?.());
  },
});
/** A VNode drawn as it is. */
const Part = defineComponent({ props: { node: { type: Object as PropType<VNode>, required: true } }, setup: (props) => () => props.node });

const only = ref<string | null | undefined>(undefined);
const showing = shallowRef<{ set: string; cell: string } | null>(null);
const main = ref<HTMLElement | null>(null);
const listen = (event: Event) => {
  const asked = (event as CustomEvent<{ set?: string; cell?: string } | null>).detail;
  showing.value = asked?.set && asked.cell ? { set: asked.set, cell: asked.cell } : null;
};

const problems = computed(() => systemProblems(own.system));
const described = computed(() => ({
  problems: problems.value,
  sets: own.system.sets.map((one) => ({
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
        own.ids.includes(one.id) ? block.rows.flatMap((row) => block.columns.map((column) => [systemCellKey(block.id, row.id, column.id), column.force ?? null])) : [],
      ),
    })),
  })),
}));

/* Each shown set's cells, rendered once per change of what is asked: a cell whose render throws is that cell's failure. */
const sets = computed(() =>
  own.system.sets
    .filter((one) => own.ids.includes(one.id))
    .map((set) => ({
      id: set.id,
      blocks: set.blocks.map((block) => ({
        id: block.id,
        cells: block.rows.flatMap((row) =>
          block.columns.flatMap((column) => {
            const key = systemCellKey(block.id, row.id, column.id);
            /* An overlay renders only when its own cell is asked for: two open dialogs on one page would cover each other. */
            if (block.overlay && only.value !== key && !(showing.value?.set === set.id && showing.value.cell === key)) return [];
            if (!block.overlay && only.value) return [];
            let part: VNode | null = null;
            let failed: string | null = null;
            try {
              part = (block.render(row.id, column.id) as unknown as VNode | null | undefined) ?? null;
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

onMounted(() => {
  /* JSON inside a script tag: `<` is escaped so no string in a label can close the tag. A template may not hold a script or a
     style, so both are put in here. */
  const script = document.createElement("script");
  script.id = "canvas-system";
  script.type = "application/json";
  script.textContent = JSON.stringify(described.value).replace(/</g, "\\u003c");
  const still = document.createElement("style");
  still.textContent = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}";
  main.value?.prepend(still, script);
  window.addEventListener("canvas-system-cell", listen);
  only.value = new URLSearchParams(window.location.search).get("cell");
});
onBeforeUnmount(() => window.removeEventListener("canvas-system-cell", listen));
</script>

<template>
  <main
    ref="main"
    :data-system-ready="only === undefined ? undefined : ''"
    :data-system-showing="showing ? `${showing.set}:${showing.cell}` : undefined"
    :style="{ background: only || showing ? GROUND.light : '#e9ecef', minHeight: '100vh', padding: only ? '160px' : '24px' }"
  >
    <template v-if="problems.length === 0 && only !== undefined">
      <div v-for="set in sets" :key="set.id" :data-system-set="set.id">
        <section v-for="block in set.blocks" :key="block.id" style="display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 32px">
          <div
            v-for="cell in block.cells"
            :key="cell.key"
            :data-system-cell="cell.key"
            :data-system-force="cell.force"
            :style="{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: `${CELL_PAD}px`, background: cell.dark ? GROUND.dark : GROUND.light }"
          >
            <div data-system-target="" style="display: inline-flex">
              <span v-if="cell.failed !== null" :data-system-failed="cell.failed" />
              <CellBoundary v-else><Part :node="cell.part!" /></CellBoundary>
            </div>
          </div>
        </section>
      </div>
    </template>
  </main>
</template>
