/**
 * Design token items as the Cleanup shows them (tool/cleanup.mjs `shownTokenItems`): no garbled title reaches the page, no file
 * name or path is shown, and a finding that lives inside a dependency only is not offered. Built from the titles a real Swift
 * app's and a real web app's token findings wrote.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { garbled, shownTokenItems } from "../cleanup.mjs";

const item = (title, more = {}) => ({ id: `tokens-${title.length}`, kind: "tokens", finding: "same-value", title, suggestion: "Keep one name for it and use that one wherever the others are used", tokens: [{ name: "a", value: "#fff", kind: "color", file: "App/Tokens.swift", line: null }], uses: [], pictures: [], screens: [], files: ["App/Tokens.swift"], ...more });

test("a value note in parentheses and a cut-off list never reach a title", () => {
  const shown = shownTokenItems([
    item("neutral50 and peach50 are the same color (#F5EDEA (lightest, warm))"),
    item("infoCardBackground and infoCardHighlight are the same color (rgba(25,88,193,0.1))"),
    item("onboardingPageIndicator and standardTransition are the same motion (Animation.easeInOut(duration: DesignTokens.standardAnimationDuration))"),
    item("categoryEmptyStateTitleFont and actionOptionTitleFont are the same type (Title font (17px SF Pro Semibold))"),
    item("80 tokens nothing in the app uses: onboardingLogoAppear, onboardingPageIndicator, fastTransition, ..."),
  ]);
  assert.deepEqual(
    shown.map((one) => one.title),
    [
      "neutral50 and peach50 are the same color",
      "infoCardBackground and infoCardHighlight are the same color",
      "onboardingPageIndicator and standardTransition are the same motion",
      "categoryEmptyStateTitleFont and actionOptionTitleFont are the same type",
      "80 tokens nothing in the app uses",
    ],
  );
  for (const one of shown) assert.equal(garbled(one.title), false, one.title);
});

test("a title that still does not read cleanly is dropped, and a token whose value did not parse is left out", () => {
  assert.deepEqual(shownTokenItems([item("one and two are the same color (warm))")]), []);
  const [kept] = shownTokenItems([item("a and b are the same color", { tokens: [{ name: "a", value: "Color(red: 0.1" }, { name: "b", value: "#fff" }] })]);
  assert.deepEqual(kept.tokens.map((one) => one.name), ["b"]);
  assert.deepEqual(shownTokenItems([item("a and b are the same color", { tokens: [{ name: "a", value: "Color(red: 0.1" }] })]), []);
});

test("no file name or path is shown, and a finding inside a dependency only is not the project's to clean up", () => {
  const kit = "node_modules/@umami/react-zen/styles.full.css";
  const shown = shownTokenItems([
    item(`--zen-font-family is defined 2 times, in ${kit} and src/app/global.css`, { files: [kit, "src/app/global.css"] }),
    item(`31 tokens are each defined twice, in ${kit}`, { files: [kit], tokens: [{ name: "--zen-gap", value: ".75rem", file: kit }] }),
    item("23 colors written by hand in 11 view files instead of a token", { suggestion: "Use the design tokens for them: Views/Home.swift (3), Views/Records.swift (2)", tokens: [], uses: [{ file: "Views/Home.swift", value: "Color.black" }, { file: "Views/Home.swift", value: ".font(.system(size:" }] }),
    item("OnboardingSemantics.x is declared twice: again as Font.x", { suggestion: "Keep OnboardingSemantics.x and use it where Font.x is used, then remove Font.x (DesignSystem/OnboardingSemantics.swift)" }),
  ]);
  assert.deepEqual(
    shown.map((one) => `${one.title} | ${one.suggestion}`),
    [
      "--zen-font-family is defined 2 times, in the UI kit and again in your app's styles | Keep one name for it and use that one wherever the others are used",
      "23 colors written by hand in 11 view files instead of a token | Use the design tokens for them",
      "OnboardingSemantics.x is declared twice: again as Font.x | Keep OnboardingSemantics.x and use it where Font.x is used, then remove Font.x",
    ],
  );
  assert.deepEqual(shown[1].uses.map((one) => one.value), ["Color.black"], "a value written by hand that did not read cleanly is not drawn");
});

test("other kinds pass as they are", () => {
  const copies = { id: "copies-1", kind: "copies", title: "2 buttons look like Button", suggestion: "Replace them", pictures: [], screens: [], files: [] };
  assert.deepEqual(shownTokenItems([copies]), [copies]);
});
