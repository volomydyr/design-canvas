/**
 * A small app with the two first-visit overlay cases the dismissal tests reproduce, served on a free local port.
 *
 *   /late     a camera page whose full-page update card ("Camera Update Available", buttons Later and Update Now, no dialog role)
 *             comes up `?delay=` ms after load (2000 by default), covering the Shutter button. Later keeps the dismissal in
 *             sessionStorage (cameraFirmwareUpgradeIsLater), so a tab that already pressed it never sees the card again.
 *             `window.__seenAtStart` is what that key held when the page's first script ran.
 *   /hidden   a page whose content is aria-hidden by an open modal dialog (as a dialog library hides everything beside it).
 *             `?title=0` drops the dialog's title, so only its words name it; `?role=0` makes the cover a plain layer, no dialog.
 *
 * Not a test file: imported by dismiss-overlays.test.mjs and by the lab runner in the round's scratch folder.
 */
import http from "node:http";

export const LATER_KEY = "cameraFirmwareUpgradeIsLater";

const LATE = `<!doctype html><html><head><meta charset="utf-8"><title>Camera</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} #card{position:fixed;inset:0;background:#fff;z-index:10;padding:40px}</style>
<script>window.__seenAtStart = sessionStorage.getItem("${LATER_KEY}");</script></head><body>
<main><h1>Camera</h1><button type="button" id="shutter">Shutter</button><p id="taken" hidden>Photo taken</p></main>
<script>
  const delay = Number(new URLSearchParams(location.search).get("delay") ?? 2000);
  document.getElementById("shutter").onclick = () => { document.getElementById("taken").hidden = false; };
  setTimeout(() => {
    if (sessionStorage.getItem("${LATER_KEY}") === "true") return;
    const card = document.createElement("div");
    card.id = "card";
    card.innerHTML = '<h2>Camera Update Available</h2><p>A new version of the camera software is ready</p><button type="button" id="later">Later</button> <button type="button">Update Now</button>';
    document.body.append(card);
    document.getElementById("later").onclick = () => { sessionStorage.setItem("${LATER_KEY}", "true"); card.remove(); };
  }, delay);
</script></body></html>`;

const hiddenPage = ({ title, role }) => `<!doctype html><html><head><meta charset="utf-8"><title>Studio</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .cover{position:fixed;inset:20%;background:#fff;border:1px solid #888;padding:24px}</style></head><body>
<main id="main" aria-hidden="true"><h1>Studio</h1><button type="button">Later</button><button type="button">Shutter</button></main>
<div class="cover"${role ? ` role="dialog" aria-modal="true"${title ? ' aria-labelledby="t"' : ""}` : ""}>${title ? '<h2 id="t">Black Friday credits</h2>' : ""}<p>Get twenty free credits this week only</p><button type="button">Claim</button></div>
</body></html>`;

/** Serve the lab; resolves to `{ base, close }`. `home`: which page "/" serves, "late" or "hidden". */
export async function serveLab({ home = "late" } = {}) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://lab");
    const send = (html) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    if (url.pathname === "/late" || (url.pathname === "/" && home === "late")) return send(LATE);
    if (url.pathname === "/hidden" || url.pathname === "/") return send(hiddenPage({ title: url.searchParams.get("title") !== "0", role: url.searchParams.get("role") !== "0" }));
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}
