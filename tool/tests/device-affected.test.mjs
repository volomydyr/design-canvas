/**
 * affected.mjs on a phone canvas: frames declared for a fold or a device often name no `source` (the explorer cannot name the file
 * behind a state reached by presses, and a canvas of fold pairs is declared by route). Such a frame is still declared, and the files
 * it is made of are the ones its capture recorded (its manifest entry's stamp), so the frames that share them are found from those.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { linesForComments, loadGraph } from "../affected.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "device-affected-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "studio", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } }));
  put("app/media.tsx", `import { Grid } from "../ui/grid";\nexport default function Media() { return Grid(); }\n`);
  put("app/products.tsx", `export default function Products() { return null; }\n`);
  put("ui/grid.tsx", `export function Grid() { return null; }\n`);
  const screen = (id, route, fold) => ({ id, label: id, route, kind: "Pages", fold });
  put(
    "design-canvas/project/flows.ts",
    `export const MAIN = ${JSON.stringify({
      title: "Studio",
      flows: [
        {
          id: "fold-pairs",
          title: "Every page, folded and unfolded",
          note: "n",
          groupedOnly: true,
          edges: [],
          screens: [screen("media-folded", "/media", "folded"), screen("media-unfolded", "/media", "unfolded"), screen("products-unfolded", "/products", "unfolded")],
        },
      ],
    })};\n`,
  );
  const stamp = (files) => ({ decl: "d", product: Object.fromEntries(files.map((one) => [one, "h"])), sources: Object.fromEntries(files.map((one) => [one, "h"])) });
  put(
    "design-canvas/shots/main/manifest.json",
    JSON.stringify({
      shots: [
        { screenId: "media-folded", hash: "1", stamp: stamp(["app/media.tsx", "ui/grid.tsx", "design-canvas/project/canvas-native.tsx"]) },
        { screenId: "media-unfolded", hash: "2", stamp: stamp(["app/media.tsx", "ui/grid.tsx", "design-canvas/project/canvas-native.tsx"]) },
        { screenId: "products-unfolded", hash: "3", stamp: stamp(["app/products.tsx", "design-canvas/project/canvas-native.tsx"]) },
      ],
    }),
  );
  return { root, canvasDir: path.join(root, "design-canvas") };
}

test("a phone frame that names no source is a declared frame: its files are the ones its capture recorded", async () => {
  const app = project();
  const graph = await loadGraph(app.canvasDir);
  const lines = linesForComments([{ id: "c1", screenId: "media-folded" }, { id: "c2", screenId: "products-unfolded" }], { canvas: "main", graph });
  const one = lines.get("c1");
  assert.ok(one, "media-folded is declared");
  assert.ok(one.some((line) => /media-unfolded/.test(line)), one.join("\n"));
  assert.ok(!one.some((line) => /not declared/.test(line)));
  assert.ok(lines.get("c2"), "products-unfolded is declared too");
});

test("a declared frame with no source and no picture yet says so, never that it is not declared", async () => {
  const app = project();
  rmSync(path.join(app.canvasDir, "shots"), { recursive: true, force: true });
  const graph = await loadGraph(app.canvasDir);
  const lines = linesForComments([{ id: "c1", screenId: "media-folded" }, { id: "c9", screenId: "gone" }], { canvas: "main", graph });
  assert.match(lines.get("c1").join("\n"), /names no source files and has no picture yet/);
  assert.equal(lines.get("c9"), undefined, "a frame the canvas does not declare has no lines, as before");
});
