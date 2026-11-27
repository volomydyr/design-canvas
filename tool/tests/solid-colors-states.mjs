/**
 * The states the browser check of solid-colors visits on the real canvas page, and what it reads in each: every icon and every
 * text node's drawn color, fill and stroke, the opacity of everything above it, and where an icon sits in its button.
 * Shared by tool/tests/solid-colors-browser.test.mjs and by anything that photographs the same states.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The agent's state as the canvas server would answer it: at work since a minute ago, or finished just now. */
const AGENT = "/api/design-canvas/agent";
const working = () => ({ working: true, listening: false, startedAt: new Date(Date.now() - 60_000).toISOString(), finishedAt: null, step: { text: "Capturing screens", done: 3, total: 8 }, queued: 0, sessionEndedAt: null, questions: null, late: null });
/** No work, and a wait listening: Send to Agent is offered (without one the button offers Copy Prompt). */
const listening = () => ({ working: false, listening: true, startedAt: null, finishedAt: null, step: null, queued: 0, sessionEndedAt: null, questions: null, late: null });
const answer = (page, body) => page.route((url) => url.pathname === AGENT, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(typeof body === "function" ? body() : body) }));
/** A Send answered by the server without touching the sample: picked up by a waiting agent, or kept for the next one. */
const sendAnswer = (page, listening) =>
  page.route(/\/api\/design-canvas\/comments/, (route) =>
    route.request().method() === "POST" && /handoff|hand-off|send/i.test(route.request().postData() ?? "")
      ? route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, listening }) })
      : route.continue(),
  );

/** The states, built over a skill's own design reference (its sample canvas and its ways of reaching a state). */
export async function visits(skill) {
  const ref = (file) => import(pathToFileURL(path.join(skill, "tool", "design-ref", file)).href);
  const { STATES, openHandoffMenu } = await ref("render.mjs");
  const { PART_STATES } = await ref("current.mjs");
  const act = (name) => [...STATES, ...PART_STATES].find((one) => one.name === name).act;
  const tab = (page, label) => page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${label}$`) }).click();
  return [
    { name: "top-bar", label: "The top bar on Grouped Screens", act: async (page, settle) => { await tab(page, "Grouped Screens"); await settle(); } },
    {
      name: "review-row",
      label: "The review row",
      act: async (page, settle) => {
        await tab(page, "Grouped Screens");
        await settle();
        await page.waitForSelector("[data-canvas-review-row]");
      },
    },
    { name: "comment-open", label: "An open comment with its earlier rounds and its footer", act: act("comment-rounds-open") },
    { name: "handoff-menu", label: "The Hand Off menu", act: async (page, settle) => { await tab(page, "Grouped Screens"); await settle(); await openHandoffMenu(page); } },
    {
      name: "frame-foot",
      label: "A frame's footer, its outlined button under the pointer",
      act: async (page, settle) => {
        await act("grouped-frame")(page, settle);
        await settle();
        const button = page.locator('[data-canvas-screen="item-list"] [data-canvas-foot] button').first();
        await button.hover();
      },
    },
    {
      name: "switcher",
      label: "The canvas switcher, open",
      act: async (page, settle) => {
        await tab(page, "Grouped Screens");
        await settle();
        await page.locator("[data-canvas-switcher] button").first().click();
      },
    },
    { name: "find", label: "Find, open on a query", act: act("search-open") },
    {
      name: "send-working",
      label: "The Send button while the agent works",
      quick: true,
      before: (page) => answer(page, working),
      act: async (page) => { await page.waitForSelector("[data-canvas-work-ring]", { timeout: 8000 }); },
    },
    {
      name: "send-sent-working",
      label: "The Send button saying Sent, a send pressed while the agent works",
      quick: true,
      before: async (page) => { await answer(page, working); await sendAnswer(page, false); },
      act: async (page) => {
        await page.waitForSelector("[data-canvas-work-ring]", { timeout: 8000 });
        await page.locator("[data-canvas-handoff-send]").first().click();
        await page.waitForSelector('[data-canvas-handoff-send="sent"]', { timeout: 4000 });
      },
    },
    {
      name: "send-sent",
      label: "The Send button saying Sent, picked up by a waiting agent",
      quick: true,
      before: async (page) => { await answer(page, listening); await sendAnswer(page, true); },
      act: async (page) => {
        await page.waitForSelector('[data-canvas-handoff-send="rest"]', { timeout: 8000 });
        await page.locator("[data-canvas-handoff-send]").first().click();
        await page.waitForSelector('[data-canvas-handoff-send="sent"]', { timeout: 4000 });
      },
    },
    {
      name: "finished",
      label: "The popup when the agent finished a round",
      quick: true,
      before: async (page, run) => {
        const started = new Date(Date.now() - 60_000).toISOString();
        run.finished = false;
        await page.route((url) => url.pathname === AGENT, (route) =>
          route.fulfill({ contentType: "application/json", body: JSON.stringify(run.finished ? { working: false, listening: false, startedAt: started, finishedAt: new Date().toISOString(), step: null, queued: 0, sessionEndedAt: null, questions: null, late: null } : working()) }),
        );
      },
      /* While the agent "works", a comment of the sample is worked on disk, as a round does; then the round finishes. */
      act: async (page, settle, run) => {
        await page.waitForSelector("[data-canvas-work-ring]", { timeout: 8000 });
        const file = path.join(run.project.canvasDir, "comments", "sample.json");
        const review = JSON.parse(readFileSync(file, "utf8"));
        const open = review.comments.find((one) => !one.consumedAt && !one.kind);
        if (open) open.consumedAt = new Date().toISOString();
        writeFileSync(file, `${JSON.stringify(review, null, 2)}\n`);
        await page.waitForTimeout(2500);
        /* The round passes, as the round tools record it, so the page is served the worked comment (passed-state.mjs). */
        const { passRound } = await import(pathToFileURL(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "passed-state.mjs")).href);
        await passRound({ canvasDir: run.project.canvasDir, slugs: ["sample"], covers: false });
        run.finished = true;
        await page.waitForSelector("[data-canvas-finished]", { timeout: 15_000 });
      },
    },
    {
      name: "settings",
      label: "The switcher's menu with Settings",
      act: async (page, settle) => {
        await page.locator("[data-canvas-switcher] button").first().click();
        await settle();
        await page.waitForSelector("[data-canvas-settings-open]");
      },
    },
    {
      name: "settings-level-2",
      label: "The Settings menu's second level",
      act: async (page, settle) => {
        await page.locator("[data-canvas-switcher] button").first().click();
        await settle();
        await page.locator("[data-canvas-settings-open]").click();
        await page.waitForSelector("[data-canvas-settings]");
      },
    },
    {
      name: "thumbnails",
      label: "A new comment's line of picture thumbnails",
      act: async (page, settle) => {
        await act("comment-draft")(page, settle);
        await settle();
        const shots = path.join(skill, "tool", "tests", "fixtures", "design-sample-current", "design-canvas", "shots", "sample");
        const files = readdirSync(shots).filter((one) => one.endsWith(".webp")).slice(0, 3).map((name) => ({ name, type: "image/webp", b64: readFileSync(path.join(shots, name)).toString("base64") }));
        await page.evaluate((files) => {
          const data = new DataTransfer();
          for (const one of files) data.items.add(new File([Uint8Array.from(atob(one.b64), (c) => c.charCodeAt(0))], one.name, { type: one.type }));
          document.querySelector("[data-canvas-draft-box] textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
        }, files);
        await page.waitForSelector("[data-canvas-draft-box] [data-canvas-picture-draft] [data-canvas-picture='3'] img", { timeout: 8000 });
      },
    },
    {
      name: "comment-foot",
      label: "A comment open on Home, the frame's footer under the review row",
      act: async (page, settle) => {
        await tab(page, "Grouped Screens");
        await settle();
        await page.evaluate(() => window.__devCanvas.goTo("home"));
        await settle();
        await page.locator('[data-canvas-pin="c4"]').first().click();
        await page.waitForSelector("[data-canvas-foot] [data-canvas-part-chip]");
      },
    },
    {
      name: "busy",
      label: "A new comment's Save while it saves, its spinner running",
      quick: true,
      /* The save is held unanswered, so the button stays busy for as long as it is read. */
      before: (page) => page.route(/\/api\/design-canvas\/comments/, (route) => (route.request().method() === "POST" ? undefined : route.continue())),
      act: async (page, settle) => {
        await act("comment-draft")(page, settle);
        await page.locator("[data-canvas-draft-box] textarea").first().fill("Give the numbers more room");
        await page.locator("[data-canvas-draft-box] button", { hasText: /^Save$/ }).first().click();
        await page.waitForSelector("[data-canvas-draft-box] button:disabled .animate-spin", { timeout: 5000 });
      },
    },
    {
      name: "empty-view",
      label: "A view with nothing to show on the tablet, its empty-state card",
      act: async (page, settle) => {
        await tab(page, "Grouped Screens");
        await settle();
        /* The sample has no tablet screens: its tablet view is empty. */
        await page.evaluate(() => window.__devCanvas.setDevice("tablet"));
        await page.waitForSelector("[data-canvas-empty] > div");
      },
    },
    { name: "system-list", label: "The Design System canvas with its side list", act: act("system-outline") },
    { name: "cleanup", label: "The Cleanup tab", act: act("cleanup") },
    {
      name: "open-progress",
      label: "The Open progress page",
      page: async (page, theme = "dark") => {
        const { progressPage } = await import(pathToFileURL(path.join(skill, "tool", "server", "open-progress.mjs")).href);
        await page.setContent(progressPage({ label: "Home Page", token: "check" }));
        /* A page set from a string has no address and so no stored choice: the theme is set as the stored one would set it. */
        if (theme === "light") await page.evaluate(() => document.documentElement.setAttribute("data-canvas-theme", "light"));
      },
    },
  ];
}

/**
 * Read in the page: every visible icon (`svg`) and every element holding text. Returns the translucent colors, the dimming
 * opacities above them, and the icons not centered in their buttons and squares (more than half a pixel off).
 */
export function inspect() {
  const alpha = (value) => {
    if (!value || value === "none" || value.startsWith("url(")) return 1;
    if (value === "transparent") return 0;
    const m = value.match(/rgba?\(([^)]*)\)/);
    if (!m) return 1;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    return parts.length > 3 ? Number(parts[3]) : 1;
  };
  const describe = (el) => {
    const attrs = [...el.attributes].filter((a) => a.name.startsWith("data-canvas") || a.name === "aria-label").map((a) => `[${a.name}${a.value ? `="${a.value.slice(0, 30)}"` : ""}]`);
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").slice(0, 30);
    return `${el.tagName.toLowerCase()}${attrs.join("")}${text ? ` "${text}"` : ""}`;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  };
  const found = { colors: [], opacity: [], center: [] };
  for (const el of document.querySelectorAll("body *")) {
    const icon = el.tagName.toLowerCase() === "svg";
    const text = !icon && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if ((!icon && !text) || el.closest("svg") !== (icon ? el : null) || !visible(el)) continue;
    let opacity = 1;
    let dimmer = null;
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const o = Number(getComputedStyle(at).opacity);
      if (o < 1 && !dimmer) dimmer = at;
      opacity *= o;
    }
    if (opacity === 0) continue;
    if (opacity < 1) found.opacity.push(`${describe(el)} under opacity ${Math.round(opacity * 1000) / 1000} (${describe(dimmer)})`);
    const st = getComputedStyle(el);
    if (alpha(st.color) < 1 && alpha(st.color) > 0) found.colors.push(`${describe(el)} color ${st.color}`);
    if (icon) {
      for (const shape of el.querySelectorAll("path, circle, rect, line, polyline, polygon, ellipse")) {
        const s = getComputedStyle(shape);
        for (const [prop, value] of [["fill", s.fill], ["stroke", s.stroke]]) {
          const a = alpha(value);
          if (a > 0 && a < 1) found.colors.push(`${describe(el)} ${prop} ${value}`);
        }
        for (const prop of ["fillOpacity", "strokeOpacity", "opacity"]) {
          const v = Number(s[prop]);
          if (v > 0 && v < 1) found.colors.push(`${describe(el)} ${prop} ${v}`);
        }
      }
    }
    if ((el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.placeholder) {
      const p = getComputedStyle(el, "::placeholder").color;
      if (alpha(p) < 1 && alpha(p) > 0) found.colors.push(`${describe(el)} placeholder ${p}`);
    }
  }
  /*
   * Icon buttons and icon squares: the element right around an icon when it holds that icon alone, and the button or link that
   * holds it with no words. Each is the box that centers the icon by its layout.
   */
  const checked = new Set();
  for (const icon of document.querySelectorAll("svg")) {
    if (!visible(icon) || icon.parentElement?.closest("svg")) continue;
    const boxes = [icon.parentElement, icon.closest("button, a, [role=button]")];
    for (const box of boxes) {
      if (!box || checked.has(box) || !visible(box)) continue;
      checked.add(box);
      if (box.querySelectorAll("svg").length !== 1 || box.textContent.trim()) continue;
      const r = box.getBoundingClientRect();
      if (r.width > 64 || r.height > 64) continue;
      const i = icon.getBoundingClientRect();
      const dx = i.left + i.width / 2 - (r.left + r.width / 2);
      const dy = i.top + i.height / 2 - (r.top + r.height / 2);
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) found.center.push(`${describe(box)} icon off by ${Math.round(dx * 10) / 10}, ${Math.round(dy * 10) / 10} px`);
    }
  }
  /*
   * In light, a bar holding an open menu sits above every other bar, so no bar's shadow (soft and wide in light) falls on the
   * menu. Read from the layers, since a shadow is drawn but never hit.
   */
  /*
   * In light, a frame's footer sits on the stage: its quiet fills are never darker than the stage around them (only Open, the
   * one strong fill, is ink).
   */
  /*
   * In light, a busy button (disabled, its spinner running) reads at 4.5 to 1, word against fill; and a part's "Where It's Used"
   * chip stands off the panel under it, its line or its fill at 2 to 1 at least against that ground.
   */
  found.busy = [];
  found.chip = [];
  found.empty = [];
  if (document.querySelector('[data-canvas-theme="light"]')) {
    const rgbOf = (value) => {
      const m = value && value.match(/rgba?\(([^)]*)\)/);
      if (!m) return null;
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return p.length > 3 && p[3] === 0 ? null : p.slice(0, 3);
    };
    const lum = (c) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const groundOf = (el) => {
      for (let at = el.parentElement; at; at = at.parentElement) {
        const c = rgbOf(getComputedStyle(at).backgroundColor);
        if (c) return c;
      }
      return [255, 255, 255];
    };
    for (const button of document.querySelectorAll("button:disabled")) {
      if (!visible(button) || !button.querySelector(".animate-spin")) continue;
      const st = getComputedStyle(button);
      const fill = rgbOf(st.backgroundColor) ?? groundOf(button);
      const word = rgbOf(st.color);
      if (word && ratio(word, fill) < 4.5) found.busy.push(`${describe(button)} busy at ${Math.round(ratio(word, fill) * 100) / 100} to 1 (${st.color} on ${st.backgroundColor})`);
    }
    /* An empty view's card lifts off the light stage, never below it, and its words read at 4.5 to 1 on it. */
    const stageOf = rgbOf(getComputedStyle(document.querySelector('[data-canvas-theme="light"]')).getPropertyValue("--canvas-stage").trim());
    for (const card of document.querySelectorAll("[data-canvas-empty] > div, [data-canvas-too-small] > div")) {
      if (!visible(card)) continue;
      const fill = rgbOf(getComputedStyle(card).backgroundColor);
      if (fill && stageOf && lum(fill) < lum(stageOf)) found.empty.push(`${describe(card)} fill ${getComputedStyle(card).backgroundColor} darker than the stage`);
      for (const word of card.querySelectorAll("p")) {
        const c = rgbOf(getComputedStyle(word).color);
        if (c && fill && ratio(c, fill) < 4.5) found.empty.push(`${describe(word)} at ${Math.round(ratio(c, fill) * 100) / 100} to 1 on the card`);
      }
    }
    for (const chip of document.querySelectorAll("[data-canvas-part-uses]")) {
      if (!visible(chip)) continue;
      const st = getComputedStyle(chip);
      const ground = groundOf(chip);
      const line = rgbOf(st.getPropertyValue("--tw-ring-color").trim());
      const fill = rgbOf(st.backgroundColor);
      const best = Math.max(line ? ratio(line, ground) : 1, fill ? ratio(fill, ground) : 1);
      if (best < 2) found.chip.push(`${describe(chip)} stands off its ground at only ${Math.round(best * 100) / 100} to 1`);
    }
  }
  found.ground = [];
  const root = document.querySelector('[data-canvas-theme="light"]');
  if (root) {
    const lum = (value) => {
      const m = value.match(/rgba?\(([^)]*)\)/);
      if (!m) return null;
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (p.length > 3 && p[3] === 0) return null;
      return (p[0] + p[1] + p[2]) / 3;
    };
    const stage = lum(getComputedStyle(root).getPropertyValue("--canvas-stage").trim() || "rgb(234 239 239)") ?? 237;
    for (const el of document.querySelectorAll("[data-canvas-foot] *")) {
      if (!visible(el) || el.matches("[data-canvas-open]")) continue;
      const fill = lum(getComputedStyle(el).backgroundColor);
      if (fill !== null && fill < 100) continue;
      if (fill !== null && fill < stage - 1) found.ground.push(`${describe(el)} fill ${getComputedStyle(el).backgroundColor} darker than the stage`);
    }
  }
  found.layer = [];
  if (document.querySelector('[data-canvas-theme="light"]')) {
    const layerOf = (el) => {
      for (let at = el; at && at !== document.body; at = at.parentElement) {
        const st = getComputedStyle(at);
        if (st.position !== "static" && st.zIndex !== "auto") return { at, z: Number(st.zIndex) };
      }
      return null;
    };
    for (const trigger of document.querySelectorAll(':is([data-canvas-switcher], [data-canvas-toolbar], [data-canvas-zoombar]) [aria-expanded="true"]')) {
      if (!visible(trigger)) continue;
      const own = layerOf(trigger);
      if (!own) continue;
      for (const bar of document.querySelectorAll("[data-canvas-chrome], [data-canvas-toolbar], [data-canvas-switcher]")) {
        const other = layerOf(bar);
        if (!other || other.at === own.at || own.at.contains(other.at) || other.at.contains(own.at) || !visible(other.at)) continue;
        if (other.z >= own.z) found.layer.push(`${describe(own.at)} holding an open menu is not above ${describe(other.at)} (${own.z} against ${other.z})`);
      }
    }
    found.layer = [...new Set(found.layer)];
  }
  return found;
}
