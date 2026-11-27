/**
 * A small app for the Open progress tests: every page answers after `delayMs`, as a dev server compiling a route does. `/wizard`
 * has two presses to its last state ("Next", then "Finish"; `?reveal=<ms>` is how long "Finish" takes to show); `/locked` sends the browser to the sign-in page; `/signin` is it.
 */
import http from "node:http";

const page = (body) => `<!doctype html><html><head><title>Wizard</title></head><body>${body}</body></html>`;

const wizard = (reveal) => page(`<main>
  <h1>Pack a bag</h1>
  <section id="one"><p>First part</p><button type="button" onclick="setTimeout(()=>{document.getElementById('one').hidden=true;document.getElementById('two').hidden=false},${reveal})">Next</button></section>
  <section id="two" hidden><p>Second part</p><button type="button" onclick="setTimeout(()=>{document.getElementById('two').hidden=true;document.getElementById('three').hidden=false},150)">Finish</button></section>
  <section id="three" hidden><p>All packed</p></section>
</main>`);

/** Starts the app on `port` (a free one when 0); resolves to `{ url, close, seen, setDelay }`. */
export async function startSlowApp({ delayMs = 0, port = 0 } = {}) {
  let delay = delayMs;
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, at: Date.now(), headers: req.headers });
    const path = new URL(req.url, "http://x").pathname;
    setTimeout(() => {
      if (path === "/locked") {
        res.writeHead(307, { location: "/signin?next=%2Flocked" });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      const reveal = Math.min(10_000, Number(new URL(req.url, "http://x").searchParams.get("reveal")) || 150);
      res.end(path === "/signin" ? page("<h1>Sign in</h1>") : wizard(reveal));
    }, path === "/favicon.ico" ? 0 : delay);
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return {
    url: `http://localhost:${server.address().port}`,
    port: server.address().port,
    seen,
    setDelay: (ms) => (delay = ms),
    close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(() => done()))),
  };
}
