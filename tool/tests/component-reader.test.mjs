/**
 * Tests for how a file is read as drawing JSX (`hasJsx` in `component-exports.mjs`), and for the index keeping a file whose only
 * JSX is one self-closing tag whose attributes hold arrows, type arguments, template literals or multi-line expressions.
 *
 *   node --test tool/tests/component-reader.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { hasJsx } from "../component-exports.mjs";
import { buildIndex } from "../components.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* A library button: a forwardRef whose one tag is self-closing, its handlers typed with type arguments. */
const BUTTON = `import * as React from "react";
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(base({ className }))}
        ref={ref}
        {...props}
        onFocus={(event: React.FocusEvent<HTMLButtonElement>) => {
          props.onFocus?.(event);
        }}
        onBlur={(event: React.FocusEvent<HTMLButtonElement>) => {
          props.onBlur?.(event);
        }}
      />
    );
  },
);
Button.displayName = "Button";
export { Button };
`;

/* A host that hands its state to one dialog, with arrow handlers spanning several lines. */
const HOST = `export function PanelHost() {
  const { open, close } = usePanel();
  return (
    <PanelDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onSaved={(saved) => {
        refresh(saved);
      }}
    />
  );
}
`;

/* A page whose handler returns a template literal holding a \`\${...}\` part. */
const PAGE = `"use client";
export default function RecordPage({ id }) {
  const router = useRouter();
  return (
    <RecordView
      variant="page"
      recordId={id}
      onNavigate={(nextId) =>
        router.push(\`/record/\${nextId}\`)
      }
    />
  );
}
`;

/* A field: a spread, a value spanning lines with a comparison and a ternary, and a comment inside a handler. */
const FIELD = `export function AmountField({ value, onChange, ...props }) {
  return (
    <Input
      {...props}
      inputMode="decimal"
      value={
        value == null
          ? ""
          : format(value)
      }
      onChange={(event) => {
        // a > b and a < b in a comment are not tags
        onChange(event.target.value.length > 0 ? event.target.value : null);
      }}
    />
  );
}
`;

/* One line, a generic element: the tag's own type argument comes before its attributes. */
const GENERIC = `export const Picker = (props) => <List<Row> items={props.items} render={(row: Row) => row.label} />;\n`;

test("a file whose only JSX is one self-closing tag with arrows or type arguments in its attributes draws JSX", () => {
  assert.equal(hasJsx(BUTTON), true);
  assert.equal(hasJsx(HOST), true);
  assert.equal(hasJsx(PAGE), true);
  assert.equal(hasJsx(FIELD), true);
  assert.equal(hasJsx(GENERIC), true);
  assert.equal(hasJsx(`export const Mark = () => <img alt='a > b' src="x" />;\n`), true);
  assert.equal(hasJsx(`export const Line = () => <hr/>;\n`), true);
  assert.equal(hasJsx(`export const Wrap = () => <><span /></>;\n`), true);
});

test("type arguments, comparisons and generic calls are never read as JSX", () => {
  assert.equal(hasJsx(`export const list: Array<string> = [];\nexport type Pair = Map<string, Array<number>>;\n`), false);
  assert.equal(hasJsx(`export function clamp(a, b) {\n  return a < b ? a : b > 0 ? b : 0;\n}\n`), false);
  assert.equal(hasJsx(`const [row, setRow] = useState<Row | null>(null);\nconst ref = useRef<HTMLDivElement>(null);\n`), false);
  assert.equal(hasJsx(`for (let i = 0; i < n; i++) total += i;\nif (x<y && y/2 > 1) go();\n`), false);
  assert.equal(hasJsx(`export const Schema = z.object({ a: z.string() });\nconst handler = (event: Event<Target>) => event;\n`), false);
});

test("the index keeps a component file whose only JSX is such a tag, and still leaves logic out", () => {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-component-reader-test-"));
  made.push(root);
  const files = {
    "components/ui/button.tsx": BUTTON,
    "components/panels/panel-host.tsx": HOST,
    "app/record/[id]/page.tsx": PAGE,
    "components/fields/amount-field.tsx": FIELD,
    "components/fields/picker.tsx": GENERIC,
    "components/panels/types.tsx": `export type PanelProps = { onSave: (value: Map<string, number>) => void };\nexport const Limits = { max: 3 };\n`,
  };
  for (const [rel, text] of Object.entries(files)) {
    const at = path.join(root, rel);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  const index = buildIndex({ root, registry: null });
  assert.deepEqual(index.components["components/ui/button.tsx"]?.exports, ["Button"]);
  assert.deepEqual(index.components["components/panels/panel-host.tsx"]?.exports, ["PanelHost"]);
  assert.deepEqual(index.components["app/record/[id]/page.tsx"]?.exports, ["RecordPage"]);
  assert.deepEqual(index.components["components/fields/amount-field.tsx"]?.exports, ["AmountField"]);
  assert.deepEqual(index.components["components/fields/picker.tsx"]?.exports, ["Picker"]);
  assert.ok(!("components/panels/types.tsx" in index.components), "a file of types and constants draws no JSX");
});
