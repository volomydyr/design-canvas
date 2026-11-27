/**
 * design-canvas: the frame's state, replayed in the app itself. The canvas server puts this script at the top of the app's page
 * when a frame's Open goes through it (see `proxy.mjs`), after `window.__designCanvasOpen = { steps, network, storage, session,
 * touch, camera }`:
 *
 *   browser  the page reads the browser as the capture's page read it: `navigator.webdriver` is false (as in a person's browser,
 *            and in the capture's), and a frame taken by touch (`touch`: `{ device, userAgent }`) gets a phone's or a tablet's
 *            answers to `matchMedia` about hover and the pointer (none, coarse) and that device's user agent, so an app that
 *            starts only on a phone starts in a desktop browser too. Stylesheets keep the browser's own answers
 *   storage  localStorage the capture's browser starts with (the saved session's, the frame's own, the dismissal seeds), and
 *            `session`, the frame's sessionStorage: planted first. A fresh Open (`fresh`) clears both first, so it is all the
 *            page has; a later page of the same Open plants only what is missing
 *   camera   the project's camera clip (`{ url }`), when settings name `cameraFeed`: the page's camera plays it
 *   network  the frame's data rules (hold, fail, answer), applied to the page's own fetch and XHR before the app asks for anything,
 *            whatever form its body takes, and answered in the form the request accepts (JSON, or an event stream)
 *   reads    the hosts the page may read data from (`{ own, allowed }`): a fetch, an XHR, an event stream, a socket or a beacon to
 *            any other host is refused as offline, as the capture's browser refuses it, unless a data rule answers it first
 *   steps    the frame's presses (click, hover, fill, press, scroll, waitFor), run in order once the page has loaded and gone quiet:
 *            a fill types through the browser's editing command, a press does what the key does (Enter submits a form), and
 *            while they run, and ten seconds after, a clipboard write the browser refuses still resolves, as the capture's
 *            browser holds the permission
 *   saves    held while the replay runs, as the capture's guard aborts them (`writeVerdict` and `socketWriteVerdict` in network.mjs,
 *            given as `__designCanvasVerdicts`): a fetch, an XHR, a beacon, a form post or a socket message that saves never
 *            leaves the page. `allowWrites` lets the settings' addresses through; nothing else does, on any canvas (a sandbox canvas
 *            that lets its capture save included)
 *   hand-over once the steps are done (or stop), the page is the person's app: nothing is held any more, the canvas server's
 *            mark for this replay is cleared (proxy.mjs), and a fresh Open says so in one line that fades
 *
 * The page runs on the canvas server's address, never the app's, so nothing here reaches the storage the app keeps on its own
 * address. The canvas's own keys on this address (`design-canvas:...`) are kept through every clear, the replay's and the app's.
 * A fresh Open starts IndexedDB on this address as the capture's browser starts it, empty but for the canvas's own databases.
 *
 * It is the same reading of a step and a rule as steps.mjs and network.mjs, for a browser with no test driver in it: a control is
 * found by its selector (`css=`), or by its role and its name as a person reads it. What it cannot find it leaves, and says so in
 * the console; the page stays usable either way.
 *
 * Self-contained: no imports, nothing global but what it patches. DELETE WITH: the design-canvas/ folder.
 */
(() => {
  const open = window.__designCanvasOpen;
  if (!open || window.__designCanvasReplayed) return;
  window.__designCanvasReplayed = true;
  const say = (line) => console.info(`design-canvas: ${line}`);
  /* What the replay did, for the canvas's own check of Open: each rule's hits, whether the steps finished, and why not. */
  const report = (window.__designCanvasReplay = { hits: {}, done: false, problem: null, step: 0, steps: 0 });
  /* The replay's own clock, taken before anything wraps the page's timers: a held moment (below) never stops the replay. */
  const later = window.setTimeout.bind(window);
  const every = window.setInterval.bind(window);

  /* ---- the progress card (`progress`, only when the Open came through the canvas's progress page, open-progress.mjs): the same
     card the progress page showed, drawn over the app's page while the presses run, so the person sees what is happening
     instead of a page half way there. It lives in a closed shadow root on an element of its own after the body, outside
     everything the app or a claim reads, and is gone before the page is the person's. */
  const progress = open.progress ? progressCard(open.progress) : null;

  /* ---- a fleeting frame (`fleeting`): its state lasts a moment after the last step, so the moment is held once the frame's
     claims show. Every timer the page sets remembers the era it was set in and fires only in that era; holding the moment
     starts a new era, so what the page had scheduled (the timer that turns a confirmation back) never fires. As the capture
     does it (`TIMER_ERAS` in steps.mjs). */
  if (open.fleeting) {
    window.__canvasTimerEra = 0;
    for (const name of ["setTimeout", "setInterval"]) {
      const real = window[name];
      window[name] = (handler, ...rest) => {
        if (typeof handler !== "function") return real.call(window, handler, ...rest);
        const era = window.__canvasTimerEra;
        return real.call(window, (...args) => (window.__canvasTimerEra === era ? handler(...args) : undefined), ...rest);
      };
    }
  }

  /* ---- the page's own requests in flight, for the quiet wait before a press, as the capture waits for them (`trackRequests`
     in network.mjs: one open six seconds or more is a channel, not data arriving). A held request never gets here. */
  const inflight = new Map();
  let lastRequest = 0;
  const track = (promise) => {
    const id = {};
    inflight.set(id, Date.now());
    lastRequest = Date.now();
    const end = () => {
      inflight.delete(id);
      lastRequest = Date.now();
    };
    Promise.resolve(promise).then(end, end);
    return promise;
  };
  const requestsQuiet = () => [...inflight.values()].every((at) => Date.now() - at >= 6000) && Date.now() - lastRequest >= 400;
  {
    const pageFetch = window.fetch;
    window.fetch = function () {
      return track(pageFetch.apply(this, arguments));
    };
    const pageSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      let done;
      track(new Promise((resolve) => (done = resolve)));
      this.addEventListener("loadend", () => done(), { once: true });
      return pageSend.apply(this, arguments);
    };
  }

  /* ---- other hosts (`reads`: `{ own, allowed }`, the hosts of the app and the other apps, and allowReads): a read (a GET, HEAD
     or OPTIONS fetch or XHR, an event stream) passes, and anything else sent to another host (a write, a socket, a beacon) is
     refused here, as the capture's browser does it, so the page shows what its frame shows. The page's own host and this machine
     always pass. A frame's data rule (below) answers first, since it wraps what is installed here. */
  if (open.reads) {
    const own = new Set([String(location.hostname).toLowerCase(), ...(open.reads.own ?? []).map((one) => String(one).toLowerCase())]);
    const allowed = (open.reads.allowed ?? []).map((one) => String(one).toLowerCase());
    const loopback = (host) => host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    const READS = new Set(["GET", "HEAD", "OPTIONS"]);
    /** The host a request to `address` would reach when it is refused, else null. `method` is a read's, or null for a socket or a beacon. */
    const refusedHost = (address, method = null) => {
      let url;
      try {
        url = new URL(String(address), location.href);
      } catch {
        return null;
      }
      if (!/^(?:https?|wss?):$/.test(url.protocol)) return null;
      if (method && READS.has(String(method).toUpperCase()) && /^https?:$/.test(url.protocol)) return null;
      const host = url.hostname.toLowerCase();
      if (loopback(host) || own.has(host)) return null;
      if (allowed.some((entry) => (entry.includes(":") ? entry === url.host.toLowerCase() : entry === host))) return null;
      return url.host;
    };
    report.refused = 0;
    const named = new Set();
    const refuse = (host) => {
      report.refused += 1;
      if (named.has(host)) return;
      named.add(host);
      say(`refused a request to ${host}, another host, as the capture does (only reads reach other hosts): a host the app's backend lives on is listed in design-canvas/settings.json as "allowReads"`);
    };
    /* A refused channel fails as one that could not connect: an error, then for a socket its close. */
    const deadChannel = (address, closeCode) => {
      const channel = new EventTarget();
      Object.assign(channel, { url: String(address), readyState: 0, onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() {} });
      later(() => {
        channel.readyState = closeCode ? 3 : 2;
        const error = new Event("error");
        channel.dispatchEvent(error);
        channel.onerror?.(error);
        if (!closeCode) return;
        const closed = new CloseEvent("close", { code: closeCode, wasClean: false });
        channel.dispatchEvent(closed);
        channel.onclose?.(closed);
      }, 0);
      return channel;
    };
    const innerFetch = window.fetch;
    window.fetch = function (input, init) {
      const method = (init && init.method) || (input instanceof Request ? input.method : "GET");
      const host = refusedHost(input instanceof Request ? input.url : input, method);
      if (!host) return innerFetch.apply(this, arguments);
      refuse(host);
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    const innerOpen = XMLHttpRequest.prototype.open;
    const innerSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__designCanvasReadHost = refusedHost(url, method || "GET");
      return innerOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      const host = this.__designCanvasReadHost;
      if (!host) return innerSend.apply(this, arguments);
      refuse(host);
      for (const [key, value] of [["readyState", 4], ["status", 0], ["responseText", ""], ["response", ""]]) Object.defineProperty(this, key, { configurable: true, get: () => value });
      later(() => {
        for (const type of ["readystatechange", "error", "loadend"]) this.dispatchEvent(new ProgressEvent(type));
      }, 0);
      return undefined;
    };
    for (const [name, closeCode] of [["WebSocket", 1006], ["EventSource", 0]]) {
      const Real = window[name];
      if (typeof Real !== "function") continue;
      const Guarded = function (address, options) {
        const host = refusedHost(address, name === "EventSource" ? "GET" : null);
        if (!host) return arguments.length > 1 ? new Real(address, options) : new Real(address);
        refuse(host);
        return deadChannel(address, closeCode);
      };
      Guarded.prototype = Real.prototype;
      for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) if (key in Real) Guarded[key] = Real[key];
      window[name] = Guarded;
    }
    if (typeof navigator.sendBeacon === "function") {
      const innerBeacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (address, data) => {
        const host = refusedHost(address);
        if (!host) return innerBeacon(address, data);
        refuse(host);
        return false;
      };
    }
  }

  /* ---- saves, while the replay drives the page: what the capture's guard aborts is held here (see the header), and the page meets
     what the capture's page met, a request that failed or the protocol's error reply. A frame's data rule (below) answers first,
     since it wraps what is installed here, as a page's own rule answers before the capture's guard. */
  let replaying = true;
  const verdicts = window.__designCanvasVerdicts ?? null;
  const allowed = (open.allowWrites ?? []).map(String);
  const READS = ["GET", "HEAD", "OPTIONS"];
  report.held = 0;
  const heldLabels = new Set();
  const held = (label) => {
    report.held += 1;
    if (heldLabels.has(label)) return;
    heldLabels.add(label);
    say(`held a save while the frame replayed (${label}): it never reached the app`);
  };
  const addressOf = (address) => {
    try {
      return new URL(String(address), location.href).href;
    } catch {
      return String(address);
    }
  };
  /**
   * The save a request is, as the capture's guard decides it (its label), or null for a read. A page given no verdicts (the replay
   * run without the canvas server's script before it) reads a GraphQL request by the word `mutation` and anything else by its
   * method, so a read still loads.
   */
  const saveOf = (method, address, body) => {
    const upper = String(method || "GET").toUpperCase();
    const href = addressOf(address);
    if (!verdicts) {
      if (allowed.some((part) => href.includes(part))) return null;
      let graphql = false;
      let words = String(body ?? "");
      try {
        const url = new URL(href);
        graphql = /graphql/i.test(url.pathname);
        words += ` ${url.searchParams.get("query") ?? ""}`;
      } catch {
        graphql = false;
      }
      if (graphql) return /\bmutation\b/.test(words) || (!READS.includes(upper) && !String(body ?? "").trim()) ? `${upper} ${href}` : null;
      return READS.includes(upper) ? null : `${upper} ${href}`;
    }
    const verdict = verdicts.writeVerdict({ method: () => upper, url: () => href, postData: () => body ?? null }, { origin: location.origin, allowed });
    return verdict.write ? verdict.label : null;
  };
  /** Whether the verdict reads the body: a GraphQL request that is not a GET (the operation is in the address then). */
  const readsBody = (method, address) => {
    if (["GET", "HEAD"].includes(String(method || "GET").toUpperCase())) return false;
    try {
      return /graphql/i.test(new URL(String(address), location.href).pathname);
    } catch {
      return false;
    }
  };
  if (replaying) {
    const innerFetch = window.fetch;
    window.fetch = function (input, init) {
      if (!replaying) return innerFetch.apply(this, arguments);
      const request = input instanceof Request ? input : null;
      const method = init?.method ?? request?.method ?? "GET";
      const address = request ? request.url : input;
      const args = arguments;
      const self = this;
      const decide = (body) => {
        const label = saveOf(method, address, body);
        if (!label) return innerFetch.apply(self, args);
        held(label);
        return Promise.reject(new TypeError("Failed to fetch"));
      };
      if (!readsBody(method, address)) return decide(null);
      const own = Boolean(init && "body" in init);
      const now = own ? textNow(init.body) : request ? undefined : null;
      if (now !== undefined) return decide(now);
      return (own ? textLater(init.body) : request.clone().text().catch(() => null)).then(decide);
    };
    const innerOpen = XMLHttpRequest.prototype.open;
    const innerSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__designCanvasAsked = { method, url };
      return innerOpen.apply(this, arguments);
    };
    const failXhr = (xhr, label) => {
      held(label);
      for (const [key, value] of [["readyState", 4], ["status", 0], ["responseText", ""], ["response", ""]]) Object.defineProperty(xhr, key, { configurable: true, get: () => value });
      later(() => {
        for (const type of ["readystatechange", "error", "loadend"]) xhr.dispatchEvent(new ProgressEvent(type));
      }, 0);
    };
    XMLHttpRequest.prototype.send = function (body) {
      const asked = this.__designCanvasAsked;
      if (!replaying || !asked) return innerSend.apply(this, arguments);
      const now = readsBody(asked.method, asked.url) ? textNow(body ?? null) : null;
      if (now !== undefined) {
        const label = saveOf(asked.method, asked.url, now);
        if (!label) return innerSend.apply(this, arguments);
        failXhr(this, label);
        return undefined;
      }
      const args = arguments;
      textLater(body).then((text) => {
        const label = saveOf(asked.method, asked.url, text);
        if (label) failXhr(this, label);
        else innerSend.apply(this, args);
      });
      return undefined;
    };
    if (typeof navigator.sendBeacon === "function") {
      const innerBeacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (address, data) => {
        if (!replaying) return innerBeacon(address, data);
        const label = saveOf("POST", address, readsBody("POST", address) ? (textNow(data ?? null) ?? null) : null);
        if (!label) return innerBeacon(address, data);
        held(label);
        return true;
      };
    }
    /* A form the page posts itself: the browser's own submission, which no fetch carries. A form that only reads (GET) or closes a
       dialog goes on; the app's own submit handler, which calls preventDefault and sends a fetch, meets the fetch above. */
    const formSave = (form, submitter) => {
      const method = (submitter?.getAttribute("formmethod") || form.getAttribute("method") || "get").toLowerCase();
      if (method !== "post") return null;
      const action = submitter?.getAttribute("formaction") || form.getAttribute("action") || location.href;
      let body = null;
      if (readsBody("POST", new URL(action, document.baseURI).href))
        try {
          body = new URLSearchParams(new FormData(form, submitter ?? undefined)).toString();
        } catch {
          body = null;
        }
      return saveOf("POST", new URL(action, document.baseURI).href, body);
    };
    window.addEventListener("submit", (event) => {
      if (!replaying || event.defaultPrevented || !(event.target instanceof HTMLFormElement)) return;
      const label = formSave(event.target, event.submitter);
      if (!label) return;
      event.preventDefault();
      held(label);
    });
    const innerSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      const label = replaying ? formSave(this, null) : null;
      if (!label) return innerSubmit.apply(this, arguments);
      held(label);
      return undefined;
    };
    /* A save on the app's own socket, in a protocol whose saves can be read (`socketWatched`): held, with the protocol's error
       reply where it has one; the binary parts that follow a held Socket.IO event are held with it. */
    if (verdicts && typeof WebSocket === "function") {
      const innerSocketSend = WebSocket.prototype.send;
      WebSocket.prototype.send = function (message) {
        let url = null;
        try {
          url = new URL(this.url);
        } catch {
          url = null;
        }
        if (!replaying || !url || !verdicts.socketWatched(url)) return innerSocketSend.apply(this, arguments);
        if ((this.__designCanvasAttachments ?? 0) > 0 && typeof message !== "string") {
          this.__designCanvasAttachments -= 1;
          return undefined;
        }
        this.__designCanvasAttachments = 0;
        let verdict;
        try {
          verdict =
            typeof Blob !== "undefined" && message instanceof Blob
              ? /\/_blazor(?:\/|$)/.test(url.pathname)
                ? { write: true, label: `a binary message (socket ${url.host}${url.pathname})` }
                : { write: false }
              : verdicts.socketWriteVerdict(url, message, { allowed });
        } catch {
          verdict = { write: false };
        }
        if (!verdict.write) return innerSocketSend.apply(this, arguments);
        held(verdict.label);
        this.__designCanvasAttachments = verdict.attachments ?? 0;
        if (verdict.reply) later(() => this.dispatchEvent(new MessageEvent("message", { data: verdict.reply, origin: url.origin })), 0);
        return undefined;
      };
    }
  }

  /**
   * The hand-over: the steps are done, or stopped, and the page is the person's app from here. Nothing is held any more, the canvas
   * server's mark for this replay is cleared so it holds nothing either, and a fresh Open says so in one line, for a few seconds,
   * outside the app's own document body so nothing that reads the page's words reads it.
   */
  const NOTE = "This is the live app now: what you press here is real";
  const handOver = () => {
    if (report.handedOver) return;
    replaying = false;
    report.handedOver = true;
    try {
      document.cookie = "design-canvas-replay=; Path=/; Max-Age=0; SameSite=Lax";
    } catch {
      /* A page with no cookies has no mark to clear. */
    }
    if (!open.fresh) return;
    report.note = NOTE;
    say(
      report.problem
        ? "the page is as far as the steps got: from here it is the live app, and what is pressed on it saves for real"
        : "the frame's state is reached: from here the page is the live app, and what is pressed on it saves for real",
    );
    const show = () => {
      try {
        const host = document.createElement("design-canvas-note");
        const shadow = host.attachShadow({ mode: "closed" });
        const line = document.createElement("div");
        line.setAttribute("role", "status");
        line.textContent = NOTE;
        line.style.cssText =
          "position:fixed;left:16px;right:16px;bottom:16px;margin:0 auto;width:max-content;max-width:calc(100vw - 32px);z-index:2147483647;" +
          "pointer-events:none;box-sizing:border-box;text-align:center;padding:8px 14px;border-radius:12px;background:rgba(24,24,27,0.92);color:#fafafa;" +
          "font:500 13px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif;box-shadow:0 4px 16px rgba(0,0,0,0.18);transition:opacity 0.4s";
        shadow.append(line);
        document.documentElement.append(host);
        later(() => (line.style.opacity = "0"), 5600);
        later(() => host.remove(), 6000);
      } catch {
        /* A page that cannot take the line still has it in the console. */
      }
    };
    const note = () => {
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true });
      else show();
    };
    /* With the progress card up, the line follows it: once the card is gone, or once the person chose to see the page. */
    if (progress && report.problem) progress.fail(personProblem(), note);
    else if (progress) progress.finish(note);
    else note();
  };

  /* ---- the browser, as the capture's page read it (see the header) */
  try {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
  } catch {
    /* A browser that will not let it be redefined keeps its own answer. */
  }
  if (open.touch) {
    try {
      asTouchDevice(open.touch);
    } catch (error) {
      say(`the ${open.touch.device}'s pointer and hover could not be set: ${error?.message ?? error}`);
    }
  }

  /* ---- storage, before any of the app's scripts read it: on a fresh Open exactly the capture's (a language or a setting an
     earlier visit chose must not show here, as no frame of the capture inherits another's), else only what is missing. The
     canvas's own keys on this address (its record of the last hand-off) are no part of the app's storage: every clear keeps
     them, the replay's and the app's own. */
  try {
    const realClear = Storage.prototype.clear;
    Storage.prototype.clear = function () {
      const kept = [];
      for (let at = 0; at < this.length; at += 1) {
        const key = this.key(at);
        if (/^design-canvas[:-]/.test(key ?? "")) kept.push([key, this.getItem(key)]);
      }
      realClear.call(this);
      for (const [key, value] of kept) this.setItem(key, value);
    };
  } catch {
    /* A browser that will not let it be wrapped clears as it does. */
  }
  for (const [area, values] of [["localStorage", open.storage], ["sessionStorage", open.session]]) {
    try {
      const store = window[area];
      if (open.fresh) store.clear();
      for (const [key, value] of Object.entries(values ?? {})) if (open.fresh || store.getItem(key) === null) store.setItem(key, value);
    } catch {
      /* A page without storage keeps none. */
    }
  }
  /* IndexedDB, on a fresh Open, as the capture's browser starts it: empty but for the canvas's own databases. Every database the
     app opens on this address is remembered (`design-canvas:databases`, a canvas key every clear keeps), so a fresh Open deletes
     them before any of the app's scripts can open one, the deletion queued ahead of the app's own open; one it never saw opened
     (left by an older visit) is found and deleted as the page starts, unless the app has opened it by then. */
  try {
    const DATABASES = "design-canvas:databases";
    const ownDatabase = (name) => /^design-canvas[:-]/.test(name);
    const known = () => {
      try {
        const list = JSON.parse(localStorage.getItem(DATABASES) ?? "[]");
        return Array.isArray(list) ? list.map(String) : [];
      } catch {
        return [];
      }
    };
    const opened = new Set();
    const realOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name) {
      const named = String(name);
      opened.add(named);
      try {
        const list = known();
        if (!ownDatabase(named) && !list.includes(named)) localStorage.setItem(DATABASES, JSON.stringify([...list, named]));
      } catch {
        /* A page without storage cannot remember it; the sweep below still finds it next time. */
      }
      return realOpen.apply(this, arguments);
    };
    if (open.fresh && window.indexedDB) {
      const deleted = new Set();
      for (const name of known()) {
        if (ownDatabase(name)) continue;
        window.indexedDB.deleteDatabase(name);
        deleted.add(name);
      }
      window.indexedDB
        .databases?.()
        .then((list) => {
          for (const { name } of list) if (name && !ownDatabase(name) && !deleted.has(name) && !opened.has(name)) window.indexedDB.deleteDatabase(name);
        })
        .catch(() => {});
    }
  } catch {
    /* A browser without IndexedDB has none to start from. */
  }
  if (open.storageProblem) say(`the frame's storage was not planted: ${open.storageProblem}`);
  if (open.runtimeProblem) say(`the canvas runtime (the frame's clock, named state or option) did not start: ${open.runtimeProblem}`);

  /* ---- the camera: a page that films gets the clip the capture's fake camera played (settings `cameraFeed`), whatever the
     browser has. One named video input, a granted permission, and a stream that plays the clip on a loop; a browser with no
     camera, or a denied prompt, still lands on the screen the picture shows. Audio, when asked for too, is silence. */
  if (open.camera) {
    try {
      cameraStandIn(open.camera);
    } catch (error) {
      say(`the camera stand-in could not start: ${error?.message ?? error}`);
    }
  } else if (navigator.mediaDevices?.getUserMedia) {
    /* No clip named: the page keeps the browser's own camera, and the report says it asked for one, so the check can name the
       remedy when the frame never reaches its screen. */
    const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) => {
      if (constraints?.video) report.cameraAsked = true;
      return realGetUserMedia(constraints);
    };
  }

  /* ---- the data rules */
  const rules = open.network ?? [];
  const FAIL = "The capture made this request fail";
  const operationName = (url, body) => {
    const named = (text) => /\b(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(text ?? "")?.[1];
    if (typeof body === "string" && body) {
      try {
        const parsed = JSON.parse(body);
        const one = Array.isArray(parsed) ? (parsed.length === 1 ? parsed[0] : null) : parsed;
        return one ? one.operationName || named(one.query) : null;
      } catch {
        return named(body);
      }
    }
    try {
      const params = new URL(url, location.href).searchParams;
      return params.get("operationName") || named(params.get("query"));
    } catch {
      return null;
    }
  };
  const hrefOf = (url) => {
    try {
      return new URL(url, location.href).href;
    } catch {
      return null;
    }
  };
  /** The rule a request's address meets by itself, as the capture decides it: a part of its address. */
  const ruleByAddress = (href) => rules.find((rule) => rule.op.includes("/") && href.includes(rule.op)) ?? null;
  /** Whether the request's one GraphQL operation decides its rule: an address the capture reads as GraphQL, and a rule by name. */
  const byOperation = (href) => /graphql/i.test(new URL(href).pathname) && rules.some((rule) => !rule.op.includes("/"));
  const ruleByOperation = (href, body) => {
    const name = operationName(href, body);
    return name ? rules.find((rule) => !rule.op.includes("/") && rule.op === name) ?? null : null;
  };
  /* A body as text, whatever the app sent: a string, form fields, bytes, a file or a GraphQL upload's `operations` field. */
  const textNow = (body) => {
    if (body === null || body === undefined) return null;
    if (typeof body === "string") return body;
    if (body instanceof URLSearchParams) return body.toString();
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
    if (body instanceof FormData) return typeof body.get("operations") === "string" ? body.get("operations") : null;
    return undefined;
  };
  const textLater = async (body) => {
    const now = textNow(body);
    if (now !== undefined) return now;
    return body instanceof Blob ? body.text().catch(() => null) : null;
  };
  const hit = (rule) => {
    report.hits[rule.op] = (report.hits[rule.op] ?? 0) + 1;
    return rule;
  };
  const bodyOf = (rule) => {
    if (rule.op.includes("/")) return rule.kind === "fail" ? { error: rule.message ?? FAIL } : rule.data ?? null;
    if (rule.kind === "fail") return { data: null, errors: [{ message: rule.message ?? FAIL }] };
    return rule.errors ? { data: rule.data ?? null, errors: rule.errors } : { data: rule.data ?? null };
  };
  const statusOf = (rule) => (rule.op.includes("/") && rule.kind === "fail" ? 500 : 200);
  /* What the answer says and how, as network.mjs fulfills it: JSON, or one event of a stream for a client that accepts only that. */
  const answerOf = (rule, accept) => {
    const stream = !rule.op.includes("/") && /text\/event-stream/i.test(accept ?? "") && !/json/i.test(accept ?? "");
    const payload = bodyOf(rule);
    return stream
      ? { text: `event: next\ndata: ${JSON.stringify(payload)}\n\nevent: complete\ndata:\n\n`, type: "text/event-stream" }
      : { text: JSON.stringify(payload), type: "application/json" };
  };
  if (rules.length > 0) {
    const realFetch = window.fetch;
    /* An answer arrives as a network answer does, a little later in a task of its own, never within the call: a page whose
       state goes "fetching", then "failed" in one breath renders neither, and an app that retries on that change never does. */
    const ANSWER_MS = 30;
    const settle = (rule, accept) => {
      hit(rule);
      if (rule.kind === "hold") return new Promise(() => {});
      const { text, type } = answerOf(rule, accept);
      return new Promise((done) => later(() => done(new Response(text, { status: statusOf(rule), headers: { "content-type": type } })), ANSWER_MS));
    };
    window.fetch = function (input, init) {
      const request = input instanceof Request ? input : null;
      const href = hrefOf(request ? request.url : String(input));
      if (!href) return realFetch.apply(this, arguments);
      let accept = "";
      try {
        accept = new Headers(init?.headers ?? request?.headers ?? undefined).get("accept") ?? "";
      } catch {
        accept = "";
      }
      const byAddress = ruleByAddress(href);
      if (byAddress) return settle(byAddress, accept);
      if (!byOperation(href)) return realFetch.apply(this, arguments);
      const ownBody = Boolean(init && "body" in init);
      const body = ownBody ? init.body : null;
      const now = request && !ownBody ? undefined : textNow(body);
      if (now !== undefined) {
        const rule = ruleByOperation(href, now);
        return rule ? settle(rule, accept) : realFetch.apply(this, arguments);
      }
      /* A body only readable later (a Request, a file): read a copy, then decide; the app's own request goes on untouched. */
      const args = arguments;
      const self = this;
      return (request && !ownBody ? request.clone().text().catch(() => null) : textLater(body)).then((text) => {
        const rule = ruleByOperation(href, text);
        return rule ? settle(rule, accept) : realFetch.apply(self, args);
      });
    };
    const realOpen = XMLHttpRequest.prototype.open;
    const realSend = XMLHttpRequest.prototype.send;
    const realHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__designCanvasUrl = url;
      this.__designCanvasAccept = "";
      return realOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      if (String(name).toLowerCase() === "accept") this.__designCanvasAccept = String(value);
      return realHeader.apply(this, arguments);
    };
    const answerXhr = (xhr, rule) => {
      hit(rule);
      if (rule.kind === "hold") return;
      const { text } = answerOf(rule, xhr.__designCanvasAccept);
      for (const [key, value] of [["readyState", 4], ["status", statusOf(rule)], ["responseText", text], ["response", text]])
        Object.defineProperty(xhr, key, { configurable: true, get: () => value });
      later(() => {
        for (const type of ["readystatechange", "load", "loadend"]) xhr.dispatchEvent(new Event(type));
        xhr.onreadystatechange?.();
        xhr.onload?.();
      }, ANSWER_MS);
    };
    XMLHttpRequest.prototype.send = function (body) {
      const href = hrefOf(this.__designCanvasUrl);
      const byAddress = href ? ruleByAddress(href) : null;
      if (byAddress) return answerXhr(this, byAddress);
      if (!href || !byOperation(href)) return realSend.apply(this, arguments);
      const now = textNow(body ?? null);
      if (now !== undefined) {
        const rule = ruleByOperation(href, now);
        return rule ? answerXhr(this, rule) : realSend.apply(this, arguments);
      }
      const args = arguments;
      textLater(body).then((text) => {
        const rule = ruleByOperation(href, text);
        if (rule) answerXhr(this, rule);
        else realSend.apply(this, args);
      });
      return undefined;
    };
  }

  /* ---- the clipboard: a step that copies writes from a script with no person's press behind it, which a browser may refuse.
     While the steps run, and for a while after the last one (a Copy that first fetches its link writes later), a refused write
     still resolves: the page goes on to its confirmation, as the capture's browser, which holds the permission, did. After
     that the browser decides again. The real write is called at once, so a person's own press keeps its activation. */
  const COPY_GRACE_MS = 10_000;
  const pressing = () => !report.problem && (!report.done || Date.now() < (report.copyUntil ?? 0));
  const refused = (error) => {
    if (!pressing()) throw error;
    say(`the browser refused a clipboard write while the steps replayed (${error?.name ?? error}); the page was told it worked`);
  };
  if (navigator.clipboard) {
    for (const name of ["writeText", "write"]) {
      const real = navigator.clipboard[name]?.bind(navigator.clipboard);
      if (!real) continue;
      navigator.clipboard[name] = (...args) => {
        try {
          return real(...args).catch(refused);
        } catch (error) {
          return Promise.reject(error).catch(refused);
        }
      };
    }
  }
  const realExec = document.execCommand?.bind(document);
  if (realExec)
    document.execCommand = (command, ...rest) => {
      const done = realExec(command, ...rest);
      return !done && pressing() && /^(copy|cut)$/i.test(String(command)) ? true : done;
    };

  /* ---- the presses */
  const steps = open.steps ?? [];
  if (steps.length === 0) {
    report.done = true;
    handOver();
    return;
  }
  const sleep = (ms) => new Promise((done) => later(done, ms));
  /**
   * Quiet: the page loaded, its text unchanged for half a second and none of its own requests in flight for 0.4 seconds (as the
   * capture waits for the page's data before it presses: a read still arriving can reset a field the next step fills), or
   * twelve seconds at most (a dev server compiling). Before the first step, and after the last one for three seconds at most:
   * a page whose text never rests (a clock, a counter) would otherwise spend twelve there. Between steps there is only the
   * capture's short beat (`start` below).
   */
  const quiet = async (seconds = 12) => {
    let before = document.body?.innerText ?? "";
    let still = 0;
    for (let tries = 0; tries < (seconds * 1000) / 150 && !(still >= 3 && requestsQuiet()); tries += 1) {
      await sleep(150);
      const now = document.body?.innerText ?? "";
      still = now === before && now.trim() && document.readyState === "complete" ? still + 1 : 0;
      before = now;
    }
  };
  /**
   * A fleeting frame's moment: held as soon as its claims and its `expectSelector` show (ten seconds at most), before anything
   * could outlast it. Never before they show, since the hold would stop the very timer that brings them.
   */
  const holdMoment = async () => {
    const wanted = open.expect ?? [];
    /* The shared claim reader when the canvas server gave it (words and a selector seen on top), else the words alone. */
    const surface = window.__designCanvasSurface;
    const present = () => !open.expectSelector || queryAll(open.expectSelector).length > 0;
    const shown = () => {
      if (typeof surface !== "function") return wanted.every((claim) => (document.body?.innerText ?? "").includes(claim)) && present();
      const read = surface({ claims: wanted, selector: open.expectSelector ?? null, wholePage: open.fullPage === true });
      return read.seen.length === wanted.length && read.selector !== false && present();
    };
    for (let tries = 0; tries < 200 && !shown(); tries += 1) await sleep(50);
    if (shown()) window.__canvasTimerEra += 1;
  };
  /* The roles a step looks for when it names none: the capture's own lists (`CLICK_ROLES`, `FIELD_ROLES` in steps.mjs), which
     the canvas server gives the page; the same lists here otherwise. */
  const ROLES = window.__designCanvasRoles ?? {};
  const CLICK_ROLES = ROLES.click ?? ["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch"];
  const FIELD_ROLES = ROLES.field ?? ["textbox", "searchbox", "combobox", "spinbutton"];
  /** An element's role as the accessibility tree has it: its own `role`, else the one its tag and type give it. */
  const roleOf = (el) => {
    const own = (el.getAttribute("role") ?? "").trim().split(/\s+/)[0];
    if (own) return own;
    const tag = el.tagName;
    if (tag === "BUTTON") return "button";
    if (tag === "A" || tag === "AREA") return el.hasAttribute("href") ? "link" : "";
    if (tag === "SELECT") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "OPTION") return "option";
    if (tag !== "INPUT") return "";
    const type = el.type;
    if (/^(button|submit|reset|image)$/.test(type)) return "button";
    if (type === "checkbox" || type === "radio") return type;
    if (type === "range") return "slider";
    if (type === "number") return "spinbutton";
    if (type === "search") return el.list ? "combobox" : "searchbox";
    return /^(text|email|tel|url|password)$/.test(type) ? (el.list ? "combobox" : "textbox") : "";
  };
  /* Roles whose name may come from what they hold; a field, a combobox or a list is named only by its label. */
  const FROM_CONTENT = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem", "cell", "gridcell", "columnheader", "rowheader", "heading", "tooltip", "row"]);
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[aria-hidden=true]");
  };
  /**
   * A control's name as the accessibility tree gives it, which is what Playwright's `getByRole` matches: `aria-labelledby`,
   * then `aria-label`, then a field's label, then its content with every part a reader skips left out (`aria-hidden`, hidden,
   * not displayed). A button that keeps its other labels in the same cell, hidden from readers, is named by the one on show.
   */
  const skipped = (node) => {
    if (node.getAttribute("aria-hidden") === "true" || node.hidden || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(node.tagName)) return true;
    const style = getComputedStyle(node);
    return style.display === "none" || style.visibility === "hidden";
  };
  const contentName = (node) => {
    let out = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.textContent;
      else if (child.nodeType === Node.ELEMENT_NODE && !skipped(child)) {
        const own = child.getAttribute("aria-label") || (child.tagName === "IMG" ? child.getAttribute("alt") : "");
        const inner = own || contentName(child);
        out += /^inline/.test(getComputedStyle(child).display) ? inner : ` ${inner} `;
      }
    }
    return out;
  };
  /*
   * The name, in the order the accessibility tree computes it: `aria-labelledby`, `aria-label`, the element's own `<label>`s
   * (any labelable element: a field, a button, a Radix radio whose label sits beside it), a button input's value or an image
   * input's alt, its content for a role that takes it (`FROM_CONTENT`), then `title`, then `placeholder`.
   */
  const nameOf = (el) => {
    const labelled = el.getAttribute("aria-labelledby");
    const byId = labelled ? labelled.split(/\s+/).map((id) => { const one = document.getElementById(id); return one ? contentName(one) : ""; }).join(" ") : "";
    const labels = [...(el.labels ?? [])].map(contentName).join(" ");
    const value = el instanceof HTMLInputElement ? (/^(button|submit|reset)$/.test(el.type) ? el.value : el.type === "image" ? el.alt : "") : "";
    const content = FROM_CONTENT.has(roleOf(el)) ? contentName(el) : "";
    const name = [byId, el.getAttribute("aria-label"), labels, value, content, el.getAttribute("title"), el.getAttribute("placeholder")].find((one) => one && one.trim());
    return (name ?? "").replace(/\s+/g, " ").trim();
  };
  /**
   * A selector as the capture's browser reads it: CSS, plus the extensions declarations use, `:text-is("…")` (exactly these
   * words; `:has-text` and `:text` for words it contains, in any case), in either quote and anywhere in a part, a list of
   * parts split by commas, and `:nth-match(<selector>, n)` (the nth of all matches).
   */
  /* The parts of a selector list: its top-level commas, never one inside quotes, brackets or parentheses. */
  const partsOf = (selector) => {
    const parts = [];
    let depth = 0;
    let quote = null;
    let from = 0;
    for (let at = 0; at < selector.length; at += 1) {
      const char = selector[at];
      if (quote) {
        if (char === "\\") at += 1;
        else if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(" || char === "[") depth += 1;
      else if (char === ")" || char === "]") depth -= 1;
      else if (char === "," && depth === 0) {
        parts.push(selector.slice(from, at));
        from = at + 1;
      }
    }
    parts.push(selector.slice(from));
    return parts.map((one) => one.trim()).filter(Boolean);
  };
  const inPageOrder = (els) => [...new Set(els)].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const queryAll = (selector, scope = document) => {
    const nth = /^:nth-match\((.+),\s*(\d+)\)$/.exec(selector.trim());
    if (nth) {
      const one = queryAll(nth[1], scope).filter(visible)[Number(nth[2]) - 1];
      return one ? [one] : [];
    }
    const parts = partsOf(selector);
    if (parts.length > 1) return inPageOrder(parts.flatMap((part) => queryAll(part, scope)));
    /* `:has(…)` or `:not(…)` around words (`body:not(:has(span:has-text("Saving")))`): the browser cannot read the words, so the
       group is a test of each element the selector before it found. */
    const group = groupWithWords(selector);
    if (group) {
      const left = selector.slice(0, group.at).trim();
      const rest = selector.slice(group.end);
      const inner = group.arg;
      const has = (el, sel) => queryAll(sel, el).length > 0;
      const matchesItself = (el, sel) => queryAll(`*${sel}`, el.parentElement ?? document).includes(el);
      const test =
        group.kind === "has"
          ? (el) => has(el, inner)
          : /^:has\(/.test(inner) && closingOf(inner, 4) === inner.length - 1
            ? (el) => !has(el, inner.slice(5, -1))
            : (el) => !matchesItself(el, inner);
      const found = queryAll(left || "*", scope).filter(test);
      return afterWords(found, rest);
    }
    const text = /:(text-is|has-text|text)\((["'])((?:(?!\2)[^\\]|\\.)*)\2\)/.exec(selector);
    if (!text) {
      try {
        return [...scope.querySelectorAll(selector)];
      } catch {
        return [];
      }
    }
    const left = selector.slice(0, text.index).trim();
    const rest = selector.slice(text.index + text[0].length);
    const wanted = text[3].replace(/\\(.)/g, "$1");
    const words = (el) => (el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
    /* `:text-is` is exactly these words; `:has-text` and `:text` hold them, whatever their case, as in Playwright. */
    let found = queryAll(left || "*", scope).filter((el) => (text[1] === "text-is" ? words(el) === wanted : words(el).toLowerCase().includes(wanted.toLowerCase())));
    /* With no element named, the innermost holder of the words, as the capture's browser picks it. */
    if (!left) found = found.filter((el) => !found.some((other) => other !== el && el.contains(other)));
    return afterWords(found, rest);
  };
  /* What follows the words in a part: more of the same element (`.primary`), or what sits inside it (` span`, ` > a`). */
  const afterWords = (found, rest) => {
    if (!rest.trim()) return found;
    if (/^[.#[:]/.test(rest)) return found.filter((el) => queryAll(`*${rest}`, el.parentElement ?? document).includes(el));
    return inPageOrder(found.flatMap((el) => queryAll(`:scope${rest}`, el)));
  };
  /* The index of the parenthesis that closes the one at `open`, quotes skipped; -1 when it never closes. */
  const closingOf = (text, open) => {
    let depth = 0;
    let quote = null;
    for (let at = open; at < text.length; at += 1) {
      const char = text[at];
      if (quote) {
        if (char === "\\") at += 1;
        else if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth += 1;
      else if (char === ")" && --depth === 0) return at;
    }
    return -1;
  };
  /* The first `:has(…)` or `:not(…)` of a part, outside quotes and other groups, whose argument holds words to match. */
  const groupWithWords = (selector) => {
    let quote = null;
    for (let at = 0; at < selector.length; at += 1) {
      const char = selector[at];
      if (quote) {
        if (char === "\\") at += 1;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === "(") {
        const end = closingOf(selector, at);
        if (end < 0) return null;
        const kind = /:(has|not)$/.exec(selector.slice(0, at))?.[1];
        const arg = selector.slice(at + 1, end);
        if (kind && /:(?:text-is|has-text|text)\(/.test(arg)) return { kind, at: at - kind.length - 1, end: end + 1, arg: arg.trim() };
        at = end;
      }
    }
    return null;
  };
  /**
   * Every visible control a step names: a selector, or a role (one or a list) and a name, matched as the capture's `getByRole`
   * with `exact` matches it: the element's own role (a `button` given `role="radio"` is a radio, not a button), and its whole
   * name, case and all, spacing collapsed. In role order, then page order, as the capture lists them for `nth`.
   */
  /*
   * A selector (`css=`) finds what shows, whatever readers are told (an element under `aria-hidden` included, as the capture's
   * `css=` locator keeps it); a role, a label or a placeholder finds only what readers are given, as `getByRole` does.
   */
  const shows = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  /* A field's label as `getByLabel` reads it: `aria-labelledby`, `aria-label`, or the text of its own `<label>`s. */
  const labelOf = (el) => {
    const labelled = el.getAttribute("aria-labelledby");
    const byId = labelled ? labelled.split(/\s+/).map((id) => { const one = document.getElementById(id); return one ? contentName(one) : ""; }).join(" ") : "";
    const label = [byId, el.getAttribute("aria-label"), [...(el.labels ?? [])].map(contentName).join(" ")].find((one) => one && one.trim()) ?? "";
    return label.replace(/\s+/g, " ").trim();
  };
  /**
   * Every visible control a step names, in the groups the capture looks in, the first group with any answering: a selector;
   * or a role (one or a list) and a name, matched as `getByRole` with `exact` matches it (the element's own role, so a `button`
   * given `role="radio"` is a radio, and its whole name, case and all, spacing collapsed), in role order then page order;
   * then, for a field (`field`), its label, then its placeholder, as `getByLabel` and `getByPlaceholder` find a date input or
   * a labelled editable area no role names.
   */
  const matches = (target, roles, scope = document, field = false) => {
    if (target.startsWith("css=")) return queryAll(target.slice(4), scope).filter(shows);
    const want = target.replace(/\s+/g, " ").trim();
    const all = [...scope.querySelectorAll("*")];
    const found = [];
    for (const role of roles) for (const el of all) if (roleOf(el) === role && visible(el) && nameOf(el) === want && !found.includes(el)) found.push(el);
    if (found.length > 0 || !field) return found;
    const labelled = all.filter((el) => visible(el) && labelOf(el) === want);
    if (labelled.length > 0) return labelled;
    return all.filter((el) => visible(el) && el.getAttribute("placeholder") === want);
  };
  const enabled = (el) => !el.matches(":disabled, [aria-disabled=true]");
  /** Why the last `find` came back empty: its control showing but disabled the whole time, or several and no `nth`. */
  let foundDisabled = false;
  let foundMany = 0;
  /**
   * The control a step names, waiting for it: the one match, or the one `nth` counts to (-1, the last). `unique`: several
   * matches and no `nth` stop the step, as they stop the capture's (`oneControl` in steps.mjs). `usable`, for a press: waited for
   * until it is enabled as well, as Playwright waits before a click (a button that turns on once a request returns is pressed
   * then, never while it is still off). `field`: the label and placeholder lookups too.
   */
  const find = async (target, roles, within, seconds = 15, nth, { usable = false, unique = false, field = false } = {}) => {
    foundDisabled = false;
    foundMany = 0;
    for (let tries = 0; tries < seconds * 8; tries += 1) {
      const scope = within ? document.querySelector(within) : document;
      const all = scope ? matches(target, roles, scope, field) : [];
      if (unique && nth === undefined && all.length > 1) {
        foundMany = all.length;
        return null;
      }
      const at = nth === undefined ? 0 : nth === -1 ? all.length - 1 : nth;
      const one = all.length > at && at >= 0 ? all[at] : null;
      foundDisabled = Boolean(one && usable && !enabled(one));
      if (one && !foundDisabled) return one;
      await sleep(125);
    }
    return null;
  };
  /* What a step that found nothing says, as the capture says it. */
  /** Why the last step stopped, in a person's words, for the progress card. */
  let personReason = null;
  const nameOfTarget = (target) => {
    const one = String(target ?? "").replace(/\s+/g, " ").trim();
    return one && !/^(?:css|tag)=/.test(one) ? `“${one.length > 48 ? `${one.slice(0, 47)}…` : one}”` : null;
  };
  const missedInWords = (kind, target) => {
    const name = nameOfTarget(target);
    const what = name ?? (kind === "field" ? "the field it types in" : "the control it presses");
    personReason = foundMany > 0 ? `${what} is on the page more than once` : foundDisabled ? `${what} stayed turned off` : `${what} is not on the page`;
  };
  const missed = (kind, target) => {
    missedInWords(kind, target);
    return foundMany > 0 ? `${foundMany} visible ${kind}s are named "${target}": add nth (from 0) or within (a CSS scope) to say which` : foundDisabled ? `the ${kind} "${target}" stayed disabled` : `no visible ${kind} "${target}"`;
  };
  const pointer = (el, types) => {
    const box = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true };
    /* Enter and leave never bubble in a browser: one that did would tell every container the pointer left it. */
    for (const type of types) {
      const init = /(enter|leave)$/.test(type) ? { ...at, bubbles: false, cancelable: false } : at;
      el.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
    }
  };
  const HOVER = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];
  const TYPED = new Set(["text", "search", "url", "tel", "email", "password", "number"]);
  const editable = (el) => el.isContentEditable || el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TYPED.has(el.type));
  const valueOf = (el) => (el.isContentEditable ? el.textContent : el.value);
  /**
   * An edit as the keyboard makes it: `beforeinput` first, which a page may cancel to take the text itself (a field that formats
   * or filters what is typed), then the browser's own editing command, which changes the field and sends `input`. A script's
   * editing command sends no `beforeinput` of its own. True when the page or the browser made the edit.
   */
  const edit = (el, inputType, data = null) => {
    try {
      if (!el.dispatchEvent(new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true, composed: true }))) return true;
      const command = { insertText: "insertText", insertLineBreak: "insertText", deleteContentBackward: "delete", deleteContentForward: "forwardDelete" }[inputType];
      return document.execCommand(command, false, inputType === "insertLineBreak" ? "\n" : data ?? undefined);
    } catch {
      return false;
    }
  };
  /**
   * A field filled as typing fills it: everything in it selected, then the text put in as one edit (`edit`). Where the browser
   * cannot edit the field that way, its value is set and `input` and `change` are sent.
   */
  const fill = (el, value) => {
    el.focus();
    const before = valueOf(el);
    try {
      if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      } else el.select?.();
    } catch {
      /* A field with no selection still takes the value below. */
    }
    if (edit(el, value ? "insertText" : "deleteContentBackward", value || null) || valueOf(el) !== before) return;
    if (el.isContentEditable) el.textContent = value;
    else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  /* Key codes and physical keys, for the pages that read `keyCode` or `code` rather than `key`. */
  const KEYS = {
    Enter: [13, "Enter"], Escape: [27, "Escape"], Tab: [9, "Tab"], " ": [32, "Space"], Backspace: [8, "Backspace"], Delete: [46, "Delete"],
    ArrowLeft: [37, "ArrowLeft"], ArrowUp: [38, "ArrowUp"], ArrowRight: [39, "ArrowRight"], ArrowDown: [40, "ArrowDown"],
    Home: [36, "Home"], End: [35, "End"], PageUp: [33, "PageUp"], PageDown: [34, "PageDown"],
  };
  /* Native controls only: a browser gives an ARIA role no default action, so a `role=button` acts through its own key handler. */
  const BUTTONS = "button, input[type=button], input[type=submit], input[type=reset], input[type=image], summary";
  const BLOCKS_IMPLICIT = new Set(["text", "search", "url", "tel", "email", "password", "date", "month", "week", "time", "datetime-local", "number"]);
  /**
   * What the browser does after a key nobody cancelled, which a dispatched event never does by itself: Enter in a form's field
   * submits it (its default button, or the form when one field could only mean it), Enter or Space on a native button presses it
   * (Enter on a link follows it), Tab
   * moves the focus, and a typed character or a deletion edits the field.
   */
  const keyAction = (el, key, shift) => {
    if (key === "Enter") {
      if (el instanceof HTMLTextAreaElement || el.isContentEditable) return void edit(el, "insertLineBreak");
      if (el.matches?.(`${BUTTONS}, a[href]`)) return void el.click();
      const form = el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.form : null;
      if (!form) return undefined;
      const fields = [...form.elements];
      const submitter = fields.find((one) => (one instanceof HTMLButtonElement && one.type === "submit") || (one instanceof HTMLInputElement && (one.type === "submit" || one.type === "image")));
      if (submitter) return void (submitter.disabled ? undefined : submitter.click());
      if (fields.filter((one) => one instanceof HTMLInputElement && BLOCKS_IMPLICIT.has(one.type)).length <= 1) form.requestSubmit();
      return undefined;
    }
    if (key === " " && (el.matches?.(BUTTONS) || (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")))) return void el.click();
    if (key === "Tab") {
      const order = [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"], [contenteditable=""]')].filter((one) => !one.disabled && one.tabIndex >= 0 && visible(one));
      const at = order.indexOf(el);
      return void order[(at + (shift ? -1 : 1) + order.length) % order.length]?.focus();
    }
    if (!editable(el)) return undefined;
    if (key.length === 1) edit(el, "insertText", key);
    else if (key === "Backspace") edit(el, "deleteContentBackward");
    else if (key === "Delete") edit(el, "deleteContentForward");
    return undefined;
  };
  /** A key as Playwright names it (`Enter`, `a`, `Shift+Tab`, `ControlOrMeta+a`): its events, then what the browser does with it. */
  const press = (el, combo) => {
    const parts = combo.length > 1 ? combo.split("+") : [combo];
    let key = parts.pop() || "+";
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const mods = new Set(parts.map((one) => (one === "ControlOrMeta" ? (mac ? "Meta" : "Control") : one)));
    if (key === "Space") key = " ";
    const [keyCode, code] = KEYS[key] ?? (key.length === 1 ? [key.toUpperCase().charCodeAt(0), /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : ""] : [0, key]);
    const init = { key, code, bubbles: true, cancelable: true, composed: true, shiftKey: mods.has("Shift"), ctrlKey: mods.has("Control"), altKey: mods.has("Alt"), metaKey: mods.has("Meta") };
    const event = (type, charCode = 0) => {
      const one = new KeyboardEvent(type, init);
      const legacy = type === "keypress" ? charCode : keyCode;
      for (const [name, value] of [["keyCode", legacy], ["which", legacy], ["charCode", charCode]]) Object.defineProperty(one, name, { get: () => value });
      return one;
    };
    const chord = init.ctrlKey || init.metaKey || init.altKey;
    let go = el.dispatchEvent(event("keydown"));
    if (go && !chord && (key.length === 1 || key === "Enter")) go = el.dispatchEvent(event("keypress", key === "Enter" ? 13 : key.charCodeAt(0)));
    if (go && !chord) keyAction(el, key, init.shiftKey);
    (document.activeElement ?? el).dispatchEvent(event("keyup"));
  };
  const run = async (step) => {
    const roles = step.role ? [step.role] : CLICK_ROLES;
    if ("click" in step || "hover" in step || "scroll" in step || "waitFor" in step) {
      const target = step.click ?? step.hover ?? step.scroll ?? step.waitFor;
      const el = await find(target, roles, step.within, step.seconds ?? 15, step.nth, { usable: "click" in step, unique: !("waitFor" in step) });
      if (!el) return missed("control", target);
      if ("click" in step) {
        /* Brought into view only when it is not wholly in view, as Playwright does before a click: a page scrolled for nothing
           would put other words under a sticky header. */
        const box = el.getBoundingClientRect();
        if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) el.scrollIntoView({ block: "center", inline: "nearest" });
        pointer(el, [...HOVER, "pointerdown", "mousedown"]);
        el.focus?.({ preventScroll: true });
        pointer(el, ["pointerup", "mouseup", "click"]);
      } else if ("hover" in step) {
        /* After a press the pointer arrives from outside, as in the capture (`hover` in steps.mjs): a tooltip that closed on the
           press opens again only when the pointer leaves and comes back. After a hover it goes straight on, as along a menu. */
        const previous = steps[report.step - 2];
        if (!(previous && "hover" in previous)) pointer(el, ["pointerout", "pointerleave", "mouseout", "mouseleave"]);
        pointer(el, HOVER);
      }
      else if ("scroll" in step) step.to !== undefined ? el.scrollTo({ top: step.to, behavior: "instant" }) : el.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
      return null;
    }
    /* Until the words are on the open surface, as the capture waits (twenty seconds at most): the dialog stack when one is open,
       through the shared reader the canvas server gives the page, else the body. */
    if ("waitText" in step) {
      const surfaceText = () => (typeof window.__designCanvasSurface === "function" ? window.__designCanvasSurface() : document.body?.innerText ?? "");
      for (let tries = 0; tries < 160; tries += 1) {
        if (surfaceText().includes(step.waitText)) return null;
        await sleep(125);
      }
      personReason = `${nameOfTarget(step.waitText) ?? "the words it waits for"} never appeared`;
      return `"${step.waitText}" never appeared`;
    }
    /* A first-run dialog: pressed when it shows, nothing when it does not, as the capture treats it. */
    if ("closeWelcome" in step) {
      if (typeof step.closeWelcome === "string") {
        const el = await find(step.closeWelcome, ["button", "link"], undefined, 3);
        if (el) pointer(el, [...HOVER, "pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
      }
      return null;
    }
    if ("fill" in step) {
      const el = await find(step.fill, step.role ? [step.role] : FIELD_ROLES, step.within, 15, undefined, { unique: true, field: true });
      if (!el) return missed("field", step.fill);
      fill(el, step.with ?? "");
      lastFill = { step: report.step, el, typed: valueOf(el) };
      return null;
    }
    if ("press" in step) {
      const el = step.on ? await find(step.on, FIELD_ROLES, undefined, 15, undefined, { unique: true, field: true }) : document.activeElement ?? document.body;
      if (!el) return missed("field", step.on);
      el.focus?.();
      press(el, step.press);
      return null;
    }
    return "a step this page cannot replay";
  };
  /** The last field a fill typed into, and what it read right after, for a later step's miss to say what became of it. */
  let lastFill = null;
  const clip = (text) => {
    const one = String(text ?? "").replace(/\s+/g, " ").trim();
    return one.length > 60 ? `${one.slice(0, 60)}…` : one;
  };
  /* What the page had when a step missed: the controls showing, and the last fill's field then and now. */
  const seenAtMiss = () => {
    const roles = new Set([...CLICK_ROLES, ...FIELD_ROLES, ...(steps[report.step - 1]?.role ? [steps[report.step - 1].role] : [])]);
    const controls = [...document.querySelectorAll("*")].filter((el) => roles.has(roleOf(el)) && visible(el));
    const names = [...new Set(controls.map((el) => `${nameOf(el)}${roleOf(el) === "button" || roleOf(el) === "link" ? "" : ` (${roleOf(el)})`}`).filter((one) => one && !one.startsWith(" (")))].slice(0, 12);
    const parts = [names.length > 0 ? `the controls showing: ${names.map((one) => `"${clip(one)}"`).join(", ")}` : "no control showing"];
    if (lastFill)
      parts.push(
        lastFill.el.isConnected
          ? `step ${lastFill.step}'s field read "${clip(lastFill.typed)}" right after its fill and reads "${clip(valueOf(lastFill.el))}" now`
          : `step ${lastFill.step}'s field is no longer on the page`,
      );
    return parts.join("; ");
  };
  /** The progress card's sentence for a stop: the sign-in the app asked for, else the step and what became of its control. */
  const personProblem = () => {
    const where = String(location.pathname);
    const signIn = open.progress?.signIn;
    let onSignIn = false;
    try {
      const route = signIn?.route ? String(signIn.route).replace(/\/$/, "") : null;
      onSignIn = Boolean(signIn) && (new RegExp(signIn.pattern, "i").test(where) || Boolean(route && (where === route || where.startsWith(`${route}/`))));
    } catch {
      onSignIn = false;
    }
    if (onSignIn) return open.progress.words.signedOut;
    const reason = personReason ?? "it could not be done";
    return `Step ${report.step} of ${steps.length} could not be done: ${reason}. ${open.progress.words.stepChanged}`;
  };
  const start = async () => {
    await quiet();
    report.steps = steps.length;
    for (const [at, step] of steps.entries()) {
      report.step = at + 1;
      personReason = null;
      progress?.say(`Step ${at + 1} of ${steps.length}: ${open.progress.steps[at] ?? "replaying a press"}`);
      const problem = await run(step);
      if (problem) {
        report.problem = `step ${at + 1} of ${steps.length} (${JSON.stringify(step)}): ${problem} (${seenAtMiss()})`;
        say(`step ${at + 1} of ${steps.length} stopped: ${problem}. The page is as far as the steps got`);
        handOver();
        return;
      }
      /* Between steps the capture's beat (`runSteps`: a fifth of a second; the next step waits for its own control): a longer
         wait leaves time for the page's own updates, a read landing, to undo what a step did before the next one presses. */
      if (at < steps.length - 1) await sleep(200);
      else if (open.fleeting) {
        /* The moment is read on top of the page, so the card is gone first. */
        await progress?.remove({ now: true });
        await holdMoment();
      } else {
        progress?.say(open.progress.words.settle);
        await quiet(3);
      }
    }
    report.copyUntil = Date.now() + COPY_GRACE_MS;
    report.done = true;
    say(`the frame's ${steps.length} step(s) replayed`);
    handOver();
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });

  /**
   * The progress card over the app's page: `{ styles, markup, steps, words, failColor, failMark }` from the canvas server. It
   * is put on the document at once, after the body as soon as the body is there, so the first thing the tab paints is the card,
   * as the progress page before it showed it. It takes the pointer, so nothing under it is pressed while the steps run.
   * `say(line)` changes its line; `finish(then)` takes it away once the page has loaded; `fail(sentence, then)` turns it into
   * the plain failure with the choice to see the page as it is; `remove()` takes it away now. `then` runs once it is gone.
   */
  function progressCard(card) {
    let host;
    let root;
    let gone = false;
    try {
      host = document.createElement("design-canvas-progress");
      host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;display:block;";
      root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `<style>${card.styles}</style><div class="page">${card.markup}</div>`;
      document.documentElement.append(host);
      if (!document.body) {
        const watch = new MutationObserver(() => {
          if (!document.body) return;
          watch.disconnect();
          if (!gone) document.documentElement.append(host);
        });
        watch.observe(document.documentElement, { childList: true });
      }
    } catch (error) {
      say(`the progress card could not be shown: ${error?.message ?? error}`);
      return null;
    }
    const part = (id) => root.getElementById(id);
    /* What the card shows, for a check that cannot see into its closed root. */
    report.card = { shown: true, line: part("line").textContent, failed: false, lines: [part("line").textContent] };
    /* Faded out, or at once (`now`) where the page's own moment must not wait for the fade. */
    const remove = ({ now = false } = {}) =>
      new Promise((done) => {
        if (gone) return done();
        gone = true;
        root.querySelector(".page")?.classList.add("leaving");
        later(
          () => {
            host.remove();
            report.card.shown = false;
            done();
          },
          now ? 0 : 130,
        );
      });
    return {
      say(line) {
        if (gone) return;
        part("line").textContent = line;
        report.card.line = line;
        report.card.lines.push(line);
      },
      remove,
      finish(then) {
        if (gone) return then();
        let once = false;
        const go = () => {
          if (once) return;
          once = true;
          remove().then(then);
        };
        if (document.readyState === "complete") go();
        else {
          window.addEventListener("load", go, { once: true });
          later(go, 15_000);
        }
      },
      fail(sentence, then) {
        if (gone) return then();
        const state = part("state");
        state.style.background = card.failColor;
        state.innerHTML = card.failMark;
        part("title").textContent = card.words.failTitle;
        part("line").textContent = sentence;
        Object.assign(report.card, { line: sentence, failed: true });
        report.card.lines.push(sentence);
        const button = part("act");
        button.textContent = card.words.showPage;
        part("actions").hidden = false;
        button.addEventListener("click", () => remove().then(then), { once: true });
        button.focus({ preventScroll: true });
      },
    };
  }

  /**
   * A phone's or a tablet's answers, for a frame the capture took by touch (`touch: { device, userAgent }`). `matchMedia` reads
   * every hover and pointer feature as that device has it (hover: none, pointer: coarse, the `any-` forms alike): each is put back
   * as `(grid: 0)`, which every screen matches, or `(grid: 1)`, which none does, so the rest of the query is the browser's own,
   * and the list keeps the words it was asked. The user agent is the one the capture's browser sent.
   */
  function asTouchDevice(touch) {
    const FEATURE = /\(\s*(any-)?(hover|pointer)\s*(?::\s*([a-z-]+)\s*)?\)/gi;
    const answer = (kind, value) => {
      const asked = value?.toLowerCase();
      if (kind === "hover") return asked === "none";
      return asked === undefined || asked === "coarse";
    };
    const realMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = function matchMedia(query) {
      const asked = String(query);
      const read = asked.replace(FEATURE, (_, any, kind, value) => (answer(kind.toLowerCase(), value) ? "(grid: 0)" : "(grid: 1)"));
      const list = realMatchMedia(read);
      if (read !== asked) Object.defineProperty(list, "media", { value: asked, configurable: true });
      return list;
    };
    if (typeof touch.userAgent === "string" && touch.userAgent) {
      Object.defineProperty(Navigator.prototype, "userAgent", { get: () => touch.userAgent, configurable: true });
      Object.defineProperty(Navigator.prototype, "appVersion", { get: () => touch.userAgent.replace(/^Mozilla\//, ""), configurable: true });
    }
  }

  /**
   * The stand-in. `camera.url` is the clip on the canvas server: a `.mjpeg` (JPEG pictures one after another) or a `.y4m` (a
   * header, then raw 4:2:0 frames), the two files Chromium's fake camera plays. Each frame is drawn on a canvas, and the canvas's
   * own stream is the camera's.
   */
  function cameraStandIn(camera) {
    const media = navigator.mediaDevices ?? Object.defineProperty(navigator, "mediaDevices", { value: {}, configurable: true }).mediaDevices;
    const realEnumerate = media.enumerateDevices?.bind(media);
    const realGetUserMedia = media.getUserMedia?.bind(media);
    /* The page's own fetch, taken before the data rules patch it: the clip is never a request a rule answers or counts. */
    const pageFetch = window.fetch.bind(window);
    const DEVICE = { deviceId: "design-canvas-camera", groupId: "design-canvas", kind: "videoinput", label: "Design Canvas Camera" };
    const device = () => ({ ...DEVICE, toJSON: () => ({ ...DEVICE }) });
    let clip = null;
    /** Every frame of the clip as something `drawImage` takes, and the rate it plays at. Loaded once, on the first ask. */
    const loadClip = () =>
      (clip ??= pageFetch(camera.url, { cache: "force-cache" })
        .then((answer) => {
          if (!answer.ok) throw new Error(`the clip answered ${answer.status}`);
          return answer.arrayBuffer();
        })
        .then((buffer) => {
          const bytes = new Uint8Array(buffer);
          return String.fromCharCode(...bytes.subarray(0, 9)) === "YUV4MPEG2" ? y4mFrames(bytes) : jpegFrames(bytes);
        }));
    const jpegFrames = async (bytes) => {
      const frames = [];
      let from = -1;
      for (let at = 0; at < bytes.length - 1; at += 1) {
        if (bytes[at] !== 0xff) continue;
        if (bytes[at + 1] === 0xd8 && from < 0) from = at;
        else if (bytes[at + 1] === 0xd9 && from >= 0) {
          frames.push(await createImageBitmap(new Blob([bytes.subarray(from, at + 2)], { type: "image/jpeg" })));
          from = -1;
        }
      }
      return { frames, fps: 30 };
    };
    const y4mFrames = async (bytes) => {
      const headerEnd = bytes.indexOf(0x0a);
      const header = String.fromCharCode(...bytes.subarray(0, headerEnd));
      const w = Number(/ W(\d+)/.exec(header)?.[1]);
      const h = Number(/ H(\d+)/.exec(header)?.[1]);
      const rate = / F(\d+):(\d+)/.exec(header);
      const fps = rate ? Number(rate[1]) / Number(rate[2]) || 30 : 30;
      const cw = w >> 1;
      const ch = h >> 1;
      const frames = [];
      for (let at = headerEnd + 1; at < bytes.length; ) {
        const lineEnd = bytes.indexOf(0x0a, at);
        if (lineEnd < 0) break;
        const y = lineEnd + 1;
        const u = y + w * h;
        const v = u + cw * ch;
        if (v + cw * ch > bytes.length) break;
        const pixels = new ImageData(w, h);
        for (let row = 0; row < h; row += 1)
          for (let col = 0; col < w; col += 1) {
            const luma = bytes[y + row * w + col];
            const chroma = (row >> 1) * cw + (col >> 1);
            const cb = bytes[u + chroma] - 128;
            const cr = bytes[v + chroma] - 128;
            const out = (row * w + col) * 4;
            pixels.data[out] = luma + 1.402 * cr;
            pixels.data[out + 1] = luma - 0.344 * cb - 0.714 * cr;
            pixels.data[out + 2] = luma + 1.772 * cb;
            pixels.data[out + 3] = 255;
          }
        frames.push(await createImageBitmap(pixels));
        at = v + cw * ch;
      }
      return { frames, fps };
    };
    /** A live stream of the clip, on a loop. */
    const videoStream = async () => {
      const { frames, fps } = await loadClip();
      if (frames.length === 0) throw new Error("the clip holds no frame");
      const canvas = document.createElement("canvas");
      canvas.width = frames[0].width;
      canvas.height = frames[0].height;
      const draw = canvas.getContext("2d");
      let at = 0;
      const paint = () => {
        draw.drawImage(frames[at % frames.length], 0, 0, canvas.width, canvas.height);
        at += 1;
      };
      paint();
      const stream = canvas.captureStream(fps);
      const timer = every(paint, 1000 / fps);
      const [track] = stream.getVideoTracks();
      const stop = track.stop.bind(track);
      track.stop = () => {
        clearInterval(timer);
        stop();
      };
      const settings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...settings(), deviceId: DEVICE.deviceId, groupId: DEVICE.groupId });
      Object.defineProperty(track, "label", { configurable: true, get: () => DEVICE.label });
      return stream;
    };
    const silence = () => {
      const audio = new AudioContext();
      return audio.createMediaStreamDestination().stream.getAudioTracks()[0];
    };
    media.enumerateDevices = async () => {
      const real = realEnumerate ? await realEnumerate().catch(() => []) : [];
      return [device(), ...real.filter((one) => one.kind !== "videoinput")];
    };
    media.getUserMedia = async (constraints = {}) => {
      if (!constraints.video) {
        if (realGetUserMedia) return realGetUserMedia(constraints);
        throw new DOMException("Requested device not found", "NotFoundError");
      }
      const stream = await videoStream();
      if (constraints.audio) stream.addTrack(silence());
      return stream;
    };
    if (navigator.permissions?.query) {
      const realQuery = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (descriptor) => {
        if (descriptor?.name !== "camera" && descriptor?.name !== "microphone") return realQuery(descriptor);
        const status = new EventTarget();
        Object.defineProperties(status, { state: { value: "granted" }, name: { value: descriptor.name }, onchange: { value: null, writable: true } });
        return Promise.resolve(status);
      };
    }
  }
})();
