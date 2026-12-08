/**
 * Test helper, loaded with `node --import` before explore.mjs (r37-xhost.test.mjs): it makes the browser lose the end of one
 * request, as it does for a document request whose connection the app's server reset under a burst of tabs. In the first tab to
 * reach its second load of the app's page, the page never hears that one request ended (neither `requestfinished` nor
 * `requestfailed` reaches its listeners): that load's document request, or with `R37_LOSE=data` the first data read that load's
 * page makes. Every other event is untouched. Said once on stderr, so the test knows it fired.
 */
const playwright = await import(new URL("../../node_modules/playwright/index.mjs", import.meta.url).href);

const DATA = process.env.R37_LOSE === "data";
let lost = false;
const loads = new WeakMap();
const armed = new WeakSet();
const watchPage = (page) => {
  const emit = page.emit;
  page.emit = function (event, ...args) {
    const request = args[0];
    if (DATA && event === "request" && armed.has(page) && !lost && ["fetch", "xhr"].includes(request.resourceType())) {
      lost = true;
      request.__lose = true;
      process.stderr.write(`lost-event helper: the end of ${request.url()} is never told\n`);
    }
    if (DATA && (event === "requestfinished" || event === "requestfailed") && request?.__lose) return true;
    let navigation = false;
    try {
      navigation = (event === "request" || event === "requestfinished" || event === "requestfailed") && request.isNavigationRequest() && request.frame() === page.mainFrame() && request.url().startsWith("http");
    } catch {
      navigation = false;
    }
    if (navigation && event === "request") {
      loads.set(page, (loads.get(page) ?? 0) + 1);
      if (DATA && !lost && loads.get(page) === 2) armed.add(page);
      else if (!DATA && !lost && loads.get(page) === 2) {
        lost = true;
        request.__lose = true;
        process.stderr.write(`lost-event helper: the end of ${request.url()} is never told\n`);
      }
    }
    if (navigation && event !== "request" && request.__lose) return true;
    return emit.call(this, event, ...args);
  };
};
const launch = playwright.chromium.launch.bind(playwright.chromium);
playwright.chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    context.on("page", watchPage);
    return context;
  };
  return browser;
};
