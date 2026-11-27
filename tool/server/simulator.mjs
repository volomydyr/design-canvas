/**
 * design-canvas: Open on a React Native app's frame: its route opened in the iOS Simulator, the simulator started first when it is
 * off. The page the Open button lands on (`openPage`) answers at once in the canvas's own look and asks for the opening
 * (`openInSimulator`), which can take a minute on a cold start: the phone boots, its window shows, the app's dev server is asked
 * whether it serves, and the link is sent until the app takes it (Expo Go refuses a link while it is still starting).
 *
 * The phone's own commands (list, boot, window, link) go through the device layer (tool/device/); every command runs without a
 * shell, each value one argument, so no route or device name becomes a command. The opening itself is the link driver's
 * (`openInSimulator` in drivers/link.mjs), named here as it always was.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { runCommand } from "../device/index.mjs";
import { phonesInWindows, viewerApp } from "../device/ios-simulator.mjs";
import { DONE_COLOR, DONE_MARK, FAIL_COLOR, FAIL_MARK, lookStyles, SPINNER, THEME_SCRIPT } from "./open-look.mjs";

export { phonesInWindows };
/* Open for an app reached by deep links lives with the link driver, which sends the link to every phone in view. */
export { openInSimulator } from "../drivers/link.mjs";

/**
 * The link one Open press sends: the frame's route on the link base, plus `canvasOpen=<press>`. A second press on the same frame
 * would otherwise send the very same link, and Expo Router keeps the mounted screen, so whatever the reviewer changed since (a
 * menu closed) stays. A pinned screen keyed on `canvasOpen` starts again on every press.
 */
export function linkFor(linkBase, route, press) {
  const at = linkBase.endsWith("://") ? `${linkBase}${route.replace(/^\/+/, "")}` : `${linkBase}${route}`;
  return `${at}${at.includes("?") ? "&" : "?"}canvasOpen=${encodeURIComponent(press)}`;
}

let icon;
/** That app's own icon as a data address, so the page says at a glance which app it opens; null when it cannot be read. */
export async function simulatorIcon() {
  if (icon !== undefined) return icon;
  icon = null;
  const app = viewerApp();
  if (!app) return icon;
  const named = await runCommand("defaults", ["read", path.join(app, "Contents", "Info"), "CFBundleIconFile"], { timeout: 5_000 });
  const base = named.ok ? named.stdout.trim().replace(/\.icns$/, "") : "AppIcon";
  const source = path.join(app, "Contents", "Resources", `${base}.icns`);
  if (!existsSync(source)) return icon;
  const dir = mkdtempSync(path.join(tmpdir(), "design-canvas-icon-"));
  try {
    const out = path.join(dir, "icon.png");
    if ((await runCommand("sips", ["-s", "format", "png", "-Z", "128", source, "--out", out], { timeout: 10_000 })).ok && existsSync(out))
      icon = `data:image/png;base64,${readFileSync(out).toString("base64")}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return icon;
}

const escape = (text) => String(text).replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);

/** The words the Open page names its device with: the iOS Simulator, or the Android emulator. */
const DEVICE_WORDS = {
  ios: { the: "the iOS Simulator", The: "The Simulator", short: "the simulator" },
  android: { the: "the Android emulator", The: "The emulator", short: "the emulator" },
};

/**
 * The page Open lands on: in the canvas's look, with the simulator app's own icon, it asks for the opening and says that the
 * screen is open there, or why it is not. `icon` is `simulatorIcon()`'s answer. `device` is the device it opens on, "ios" (the
 * iOS Simulator, the default) or "android" (the Android emulator), and the page names it in its own words.
 */
export function openPage({ asked, label, icon: picture = null, device = "ios" }) {
  const words = DEVICE_WORDS[device] ?? DEVICE_WORDS.ios;
  const spinner = SPINNER;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(label ?? "Open")} in ${words.the}</title>
${THEME_SCRIPT}
<style>
${lookStyles()}
</style>
<main>
  <div class="app">${picture ? `<img src="${escape(picture)}" alt="">` : '<div class="plain"></div>'}<span class="state" id="state">${spinner}</span></div>
  <h1 id="title">Opening in ${words.the}</h1>
  <p id="line">${words.The} comes to the front with this screen</p>
</main>
<script>
  const title = document.getElementById("title"), line = document.getElementById("line"), state = document.getElementById("state");
  const slow = setTimeout(() => { line.textContent = ${JSON.stringify(`Starting ${words.short}, which takes up to a minute when it was off`)}; }, 2500);
  const fail = (why) => {
    clearTimeout(slow);
    state.style.background = "${FAIL_COLOR}";
    state.innerHTML = '${FAIL_MARK}';
    title.textContent = ${JSON.stringify(`${words.The} could not open this screen`)};
    line.textContent = why.charAt(0).toUpperCase() + why.slice(1);
  };
  fetch("/api/design-canvas/open-in-simulator?to=" + encodeURIComponent(${JSON.stringify(asked).replace(/</g, "\\u003c")}), { method: "POST" })
    .then((answer) => answer.json())
    .then((result) => {
      clearTimeout(slow);
      if (result.ok) {
        state.style.background = "${DONE_COLOR}";
        state.innerHTML = '${DONE_MARK}';
        title.textContent = ${JSON.stringify(`Open in ${words.the}`)};
        const phones = result.devices && result.devices.length ? result.devices : result.device ? [result.device] : [];
        const named = phones.length > 1 ? phones.slice(0, -1).join(", ") + " and " + phones[phones.length - 1] : phones[0];
        line.textContent = (named ? "Open on " + named + ". " : "") + ${JSON.stringify(`${words.The} is in front with this screen. You can close this tab`)} +
          (result.note ? ". " + result.note.charAt(0).toUpperCase() + result.note.slice(1) : "");
      } else fail(result.why ?? "No answer from the canvas server");
    })
    .catch(() => fail("The canvas server did not answer"));
</script>`;
}
