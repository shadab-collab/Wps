/* ======================================================
   One long-lived headless Chromium shared by the PDF and Image exports.

   Starting Chromium for every export cost several seconds each time and,
   on a small (512 MB) instance, was what made bigger documents stall.
   Now the browser is started once, reused for the next exports, and shut
   down by itself after a few idle minutes to give the memory back. A page
   (tab) is opened per export and always closed afterwards.
   ====================================================== */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const puppeteer = require("puppeteer-core");
const { LAUNCH_ARGS } = require("./render-html");

const IDLE_MS = 4 * 60 * 1000;
let browserPromise = null;
let idleTimer = null;

function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        headless: "new",
        args: LAUNCH_ARGS,
        defaultViewport: null,
        timeout: 60000
      })
      .then((b) => {
        b.on("disconnected", () => { browserPromise = null; });
        return b;
      })
      .catch((e) => {
        browserPromise = null;
        throw e;
      });
  }
  return browserPromise;
}

async function closeBrowser() {
  const p = browserPromise;
  browserPromise = null;
  if (p) {
    try {
      (await p).close(); } catch (e) { /* already gone */ }
  }
}

function touchIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(closeBrowser, IDLE_MS);
  if (idleTimer.unref) idleTimer.unref();
}

// Opens a tab, runs fn(page), always closes the tab. If the browser itself
// died, it is started again for the next export.
async function withPage(fn) {
  clearTimeout(idleTimer);
  let browser = await getBrowser();
  let page;
  try {
    page = await browser.newPage();
  } catch (e) {
    await closeBrowser();
    browser = await getBrowser();
    page = await browser.newPage();
  }
  try {
    return await fn(page);
  } catch (e) {
    if (!browser.isConnected()) browserPromise = null;
    throw e;
  } finally {
    await page.close().catch(() => {});
    touchIdle();
  }
}

// Loads a (big) HTML string into the tab. Written to a temp file and opened
// as a normal page: faster and lighter than pushing megabytes through
// setContent. Only that one file, data: and about: URLs may be loaded.
async function loadHtml(page, html, timeout) {
  const file = path.join(os.tmpdir(), "wps-" + process.pid + "-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".html");
  const href = pathToFileURL(file).href;
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    const u = r.url();
    if (u === href || /^(data:|about:)/.test(u)) r.continue();
    else r.abort();
  });
  try {
    await fs.promises.writeFile(file, html, "utf8");
    await page.goto(href, { waitUntil: "load", timeout: timeout });
  } catch (e) {
    // very unusual (no writable temp dir, file URLs blocked): old way
    await page.setContent(html, { waitUntil: "load", timeout: timeout });
  } finally {
    fs.promises.unlink(file).catch(() => {});
  }
}

module.exports = { withPage, loadHtml, closeBrowser };