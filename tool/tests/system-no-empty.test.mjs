import { test } from "node:test";
import assert from "node:assert/strict";
import { blankStateCell, codeInventory, noDataWhy } from "../code-system.mjs";
import { encodePng } from "../device-look.mjs";

const picture = (w, h, ink = 0) => {
  const data = Buffer.alloc(w * h * 4, 255);
  for (let at = 0; at < ink; at += 1) data.set([0, 0, 0, 255], at * 4);
  return encodePng({ w, h, data });
};

test("a part whose data prop gets no sample is left off; one with a data sample stays; a name alone decides nothing", () => {
  const read = { props: [{ name: "markers", kind: "list", type: "{ x: number; y: number }[]" }] };
  assert.match(noDataWhy({ sample: { variants: [{ props: { markers: [] } }] }, read }), /no sample fills/);
  assert.equal(noDataWhy({ sample: { variants: [{ props: { markers: [{ x: 1, y: 2 }] } }] }, read }), null);
  assert.equal(noDataWhy({ sample: { variants: [{ props: { height: "400px" } }] }, read: { props: [{ name: "height", kind: "string" }] } }), null);
  assert.equal(noDataWhy({ sample: { variants: [{ props: { chartData: { labels: ["a"], datasets: [] } } }] }, read: { props: [] } }), null);
});

test("a part that fetches by an id alone is left off; a plain part is kept", () => {
  const read = { props: [{ name: "websiteId", kind: "string" }] };
  assert.match(noDataWhy({ part: "ActiveVisitors", text: "const { data } = useActiveQuery(websiteId);", sample: { variants: [{ props: { websiteId: "1" } }] }, read }), /server/);
  assert.equal(noDataWhy({ part: "Avatar", text: "return <img />", sample: { variants: [{ props: { websiteId: "1" } }] }, read }), null);
});

test("a nearly blank state cell is not drawn; a Default cell keeps the exact check", () => {
  assert.equal(blankStateCell("default/busy", picture(100, 60, 3)), true);
  assert.equal(blankStateCell("default/default", picture(100, 60, 3)), false);
  assert.equal(blankStateCell("default/busy", picture(100, 60, 600)), false);
});

test("a whole page or page body is a screen, not a part", () => {
  const index = { components: { "src/components/common/PageBody.tsx": { exports: ["PageBody"] }, "src/components/common/Button.tsx": { exports: ["Button"] } } };
  const out = codeInventory(index, { readFile: () => "export function X() { return null; }" });
  assert.equal(out.find((one) => one.part === "PageBody").kind, "left");
  assert.equal(out.find((one) => one.part === "Button").kind, "part");
});
