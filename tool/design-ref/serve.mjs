#!/usr/bin/env node
/**
 * Serves a built viewer (build.mjs) over the sample fixture, with the two API routes the viewer calls answered from
 * the fixture's files instead of a project's.
 *
 *   node tool/design-ref/serve.mjs --port <port> [--name e5c39c8]     then open /design-canvas/sample
 *
 * GET /api/design-canvas/shots returns the manifest, or with `id` the picture. GET /api/design-canvas/comments returns
 * the comment file. Writes (PATCH, POST, DELETE) change an in-memory copy only and never touch the fixture;
 * GET /__reset puts the copy back, which the renderer does before every state.
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "..", "tests", "fixtures", "design-sample", "design-canvas");

const page = () => `<!doctype html>
<html lang="en" class="h-full w-full __className_ref __variable_ref">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Design canvas</title>
<link rel="stylesheet" href="/assets/font.css">
<link rel="stylesheet" href="/assets/canvas.css">
</head>
<body class="word-break h-full w-full overflow-hidden antialiased">
<div id="root" style="display: contents"></div>
<script src="/assets/canvas.js"></script>
</body>
</html>
`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };

export function serve({ port, name = "e5c39c8" }) {
  const work = path.join(HERE, ".work", name);
  const fresh = () => JSON.parse(readFileSync(path.join(FIXTURE, "comments", "sample.json"), "utf8"));
  let comments = fresh();
  const json = (res, body, status = 200) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const read = (req) =>
    new Promise((done) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        try {
          done(body ? JSON.parse(body) : {});
        } catch {
          done({});
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/__reset") {
      comments = fresh();
      return json(res, { ok: true });
    }
    if (url.pathname.startsWith("/assets/")) {
      const file = path.join(work, path.basename(url.pathname));
      try {
        res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
        return res.end(readFileSync(file));
      } catch {
        res.writeHead(404);
        return res.end();
      }
    }
    if (url.pathname === "/api/design-canvas/shots") {
      if (url.searchParams.get("canvas") !== "sample") return json(res, { error: "unknown canvas" }, 400);
      const id = url.searchParams.get("id");
      const shots = path.join(FIXTURE, "shots", "sample");
      if (!id) return json(res, JSON.parse(readFileSync(path.join(shots, "manifest.json"), "utf8")));
      if (!/^[a-z0-9-]+$/.test(id)) return json(res, { error: "bad id" }, 400);
      try {
        res.writeHead(200, { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" });
        return res.end(readFileSync(path.join(shots, `${id}.webp`)));
      } catch {
        res.writeHead(404);
        return res.end("Not captured");
      }
    }
    if (url.pathname === "/api/design-canvas/comments") {
      if (req.method === "GET") return json(res, comments);
      const body = await read(req);
      if (req.method === "PATCH" && Array.isArray(body.seen)) comments.seen = [...new Set([...(comments.seen ?? []), ...body.seen])];
      else if (req.method === "PATCH" && body.id && typeof body.note === "string")
        comments.comments = comments.comments.map((one) => (one.id === body.id ? { ...one, note: body.note } : one));
      else if (req.method === "DELETE") {
        const ids = url.searchParams.get("all") ? comments.comments.map((one) => one.id) : (url.searchParams.get("ids") ?? "").split(",");
        comments.comments = comments.comments.filter((one) => !ids.includes(one.id));
      }
      return json(res, comments);
    }
    if (url.pathname.startsWith("/design-canvas")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(page());
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--port");
  const port = Number(at > 0 ? process.argv[at + 1] : NaN);
  if (!port) {
    console.error("serve: pass --port <a free port>");
    process.exit(1);
  }
  const named = process.argv.indexOf("--name");
  await serve({ port, name: named > 0 ? process.argv[named + 1] : undefined });
  console.log(`serving http://127.0.0.1:${port}/design-canvas/sample`);
}
