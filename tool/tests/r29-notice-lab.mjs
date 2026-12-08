/**
 * A small app with an update notice on every page, served on a free local port, for the app-wide notice tests
 * (r29-notice.test.mjs):
 *
 *   /, /reports, /settings   a page with a fixed side menu, a centered title and a little content. A moment after load (once its
 *                            answer from /api/latest is in) an update notice comes up fixed over the top of the page, covering the
 *                            title: "A new version is available: v<latest>", with View details and Dismiss. Dismiss keeps the
 *                            version in localStorage (`VERSION_KEY`), and a page whose stored version is the latest shows none.
 *   /settings                also holds a tips card of its own, in the page's flow, with a Dismiss button of the same name.
 *   ?quiet=1                 leaves the notice out, as a page without it.
 *
 * `latest` (settable) is the version the app announces. Not a test file.
 */
import http from "node:http";

export const VERSION_KEY = "lab.version-check";
export const NOTICE_WORDS = "A new version is available";

const PAGES = {
  "/": { title: "Overview", body: "<p>Visitors this week: 1,204</p>" },
  "/reports": { title: "Reports", body: '<p>Monthly report</p><button type="button" id="more">Show more</button><p id="extra" hidden>Older reports</p>' },
  "/settings": {
    title: "Settings",
    body: '<section class="tips"><p>Tip: name your sites so the team finds them</p><button type="button" id="tip-close">Dismiss</button></section><label>Name <input value="Lab"></label>',
  },
};

const page = ({ title, body }, quiet) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
  body{margin:0;font:16px/1.4 sans-serif}
  nav{position:fixed;left:0;top:0;bottom:0;width:180px;background:#f3f3f3;padding:12px;box-sizing:border-box}
  nav a{display:block;margin:6px 0}
  main{margin-left:180px;padding:16px}
  h1{text-align:center;margin:8px 0 24px}
  .wrap{position:fixed;top:10px;left:0;width:100%;display:flex;justify-content:center;z-index:5}
  .box{width:600px;background:#fff;border:1px solid #888;padding:10px 14px;box-sizing:border-box}
  .tips{border:1px solid #ccc;padding:8px;margin-bottom:12px}
</style></head><body>
<nav><a href="/">Overview</a><a href="/reports">Reports</a><a href="/settings">Settings</a></nav>
<main><h1>${title}</h1>${body}</main>
<script>
  const more = document.getElementById("more");
  if (more) more.onclick = () => { document.getElementById("extra").hidden = false; };
  const tip = document.getElementById("tip-close");
  if (tip) tip.onclick = () => tip.parentElement.remove();
  ${
    quiet
      ? ""
      : `fetch("/api/latest").then((r) => r.json()).then(({ latest }) => {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem("${VERSION_KEY}") ?? "null"); } catch {}
    if (stored?.version === latest) return;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.innerHTML = '<div class="box" role="alert"><strong>${NOTICE_WORDS}: v' + latest + '</strong> <button type="button">View details</button> <button type="button" class="dismiss">Dismiss</button></div>';
    document.body.append(wrap);
    wrap.querySelector(".dismiss").onclick = () => { localStorage.setItem("${VERSION_KEY}", JSON.stringify({ version: latest, time: Date.now() })); wrap.remove(); };
  });`
  }
</script></body></html>`;

/** Serve the lab; resolves to `{ base, close, setLatest }`. */
export async function serveNoticeLab({ latest = "3.5.0" } = {}) {
  let announced = latest;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://lab");
    if (url.pathname === "/api/latest") {
      setTimeout(() => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ latest: announced })), 200);
      return;
    }
    const one = PAGES[url.pathname];
    if (!one) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(one, url.searchParams.get("quiet") === "1"));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => server.close(done)),
    setLatest: (next) => (announced = next),
  };
}
