/**
 * Node's http objects and the web `Request` and `Response` the core's route handlers speak, both ways. The handlers are the
 * same functions a Next app runs (core/comments-route.ts, core/shots-route.ts); only this adapter is the server's own.
 */

/**
 * A comment's own picture travels in a JSON body (the route refuses over 25 MB); a picture attached to it is staged as its own
 * bytes, `application/octet-stream` (refused over 50 MB). A body is read up to a little past its kind's limit, then cut.
 */
const READ_LIMIT = 25 * 1024 * 1024 + 1024;
const PICTURE_READ_LIMIT = 50 * 1024 * 1024 + 1024;
const limitOf = (req) => (/^application\/octet-stream\b/i.test(req.headers["content-type"] ?? "") ? PICTURE_READ_LIMIT : READ_LIMIT);

function readBody(req, limit) {
  return new Promise((done, fail) => {
    const parts = [];
    let size = 0;
    req.on("data", (chunk) => {
      if (size >= limit) return;
      parts.push(chunk);
      size += chunk.length;
    });
    req.on("end", () => done(Buffer.concat(parts).subarray(0, limit)));
    req.on("error", fail);
  });
}

/** Whether a request declares a body larger than any the routes accept: it is not read, and the route refuses it on the header. */
export const declaredTooLarge = (req) => Number(req.headers["content-length"] ?? 0) > limitOf(req);

/** The web Request for a node request. The `Host`, `Origin` and `Sec-Fetch-Site` headers arrive as the browser sent them. */
export async function toRequest(req) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const url = `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`;
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : declaredTooLarge(req) ? Buffer.alloc(0) : await readBody(req, limitOf(req));
  return new Request(url, { method, headers, body, duplex: "half" });
}

/**
 * Writes a web Response onto a node response, its body as it arrives: the app passed through (proxy.mjs) streams and keeps
 * requests open. Each cookie keeps its own `Set-Cookie` line.
 */
export async function send(res, response) {
  const headers = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = response.headers.getSetCookie?.() ?? [];
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  /* A reader that leaves (a closed tab) ends the stream from the app as well. */
  const reader = response.body.getReader();
  res.on("close", () => reader.cancel().catch(() => {}));
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true }));
    if (done) break;
    res.write(value);
  }
  res.end();
}
