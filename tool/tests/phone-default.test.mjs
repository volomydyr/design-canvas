/**
 * In a phone project a frame that names no device is a phone frame (the Phone tab), as the device capture photographs it; a web
 * project's frames stay desktop frames. Read through `loadDeclarations`, which every tool and the canvas's server load through.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { loadDeclarations } from "../declarations.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const FLOWS = `export const MAIN = { title: "Shop", flows: [{ id: "pages", title: "Pages", note: "Pages", edges: [], screens: [
  { id: "home", label: "Home", route: "/" },
  { id: "home-tablet", label: "Home", route: "/", device: "tablet" },
] }], explorations: [{ id: "q", title: "Q", surface: "Home", round: 1, screens: [{ id: "q-1", label: "One", route: "/design-canvas/explore/main/q/1" }] }] };\n`;

function project(dependencies) {
  const root = mkdtempSync(path.join(tmpdir(), "phone-default-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "shop", private: true, dependencies }));
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), FLOWS);
  return path.join(root, "design-canvas");
}
const devicesOf = (loaded) => {
  const declaration = loaded.bare ?? Object.values(loaded.registry)[0];
  return [...declaration.flows, ...declaration.explorations].flatMap((group) => group.screens.map((one) => [one.id, one.device ?? null]));
};

test("a React Native project's frames with no device are phone frames; a named device is kept", async () => {
  const loaded = await loadDeclarations(project({ expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" }));
  assert.deepEqual(devicesOf(loaded), [["home", "phone"], ["home-tablet", "tablet"], ["q-1", "phone"]]);
});

test("a web project's frames with no device stay desktop frames", async () => {
  const loaded = await loadDeclarations(project({ next: "15.0.0", react: "19.0.0" }));
  assert.deepEqual(devicesOf(loaded), [["home", null], ["home-tablet", "tablet"], ["q-1", null]]);
});
