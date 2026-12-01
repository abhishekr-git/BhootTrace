// Shared harness for the BhootTrace headless browser checks.
//
// Used by check_scene.mjs (the 2D baseline scene) and check_scene_3d.mjs (the 3D
// scene). Needs Node 22 (global WebSocket and fetch) and Google Chrome at
// /Applications/Google Chrome.app. Built-in node: modules only, no npm packages.
//
// What it gives a check script:
//   Reporting   check(name, reqs, ok, detail), skip(name, reqs, reason),
//               scenario(name, fn), runChecks(body, { timeoutMs, shotsPrefix })
//   Servers     startServer({ port, db, staticDir, allowedOrigins, env }),
//               restartServer(server, { freshDb }), stopProcess(proc), freePort(),
//               makeTempDir(prefix), copyStatic({ edit })
//   Chrome      launchBrowser({ extraArgs }) -> { chrome, cdp }, openPage(cdp, opts)
//   Page        goto, reload, eval, waitFor, settle, setViewport, click, centre,
//               mouseClickAt, pressEnter, screenshot, close; Fetch-domain holds
//               (hold/waitPaused/release) and rules (onPaused + fulfill/fail/
//               continueRequest) for failure injection
//   Raw HTTP    httpRequest(origin, { method, path, headers, body }) sends the path
//               bytes exactly as given (fetch would normalise "/a/../b")
//   Records     allRequests, allExceptions (every page), plus per page requests,
//               responses, failures, exceptions and consoleErrors
//
// Safety: every Desk_Server is started through serve_temp.py on an OS-chosen port
// (or a port the caller chose that is never 8000) with a throwaway SQLite file
// (or a caller-owned file in a temporary folder), never bhoottrace/bhoottrace.sqlite.
// Chrome runs with a temporary profile. runChecks() always stops every child
// process and removes every temporary folder except the screenshot folder.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..", "..");
export const APP_DIR = path.join(ROOT, "bhoottrace");
export const STATIC_DIR = path.join(APP_DIR, "static");
export const REAL_DB = path.join(APP_DIR, "bhoottrace.sqlite");
export const SERVE_TEMP = path.join(HERE, "serve_temp.py");
export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const FORBIDDEN_PORT = 8000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Results: "PASS <check> [requirements]", "FAIL <check> [requirements]: <detail>",
// "SKIP <check> [requirements] (<reason>)". A skip is neither a pass nor a failure.

const results = [];
const skipped = [];

export function check(name, reqs, ok, detail = "") {
  results.push({ name, ok: !!ok });
  const tag = reqs ? ` [${reqs}]` : "";
  if (ok) console.log(`PASS ${name}${tag}`);
  else console.log(`FAIL ${name}${tag}: ${detail}`);
  return !!ok;
}

export function skip(name, reqs, reason) {
  skipped.push({ name, reason });
  const tag = reqs ? ` [${reqs}]` : "";
  console.log(`SKIP ${name}${tag} (${reason})`);
}

export async function scenario(name, fn) {
  try {
    await fn();
  } catch (err) {
    check(`${name} (scenario ran to the end)`, "", false, err && err.stack ? err.stack.split("\n").slice(0, 3).join(" | ") : String(err));
  }
}

// ---------------------------------------------------------------------------
// Processes and temporary folders

const children = new Set();
const tempDirs = new Set();
const connections = new Set();

export function pythonPath() {
  const venv = path.join(ROOT, ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : "/opt/homebrew/bin/python3.14";
}

export function makeTempDir(prefix = "bhoottrace-tmp-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.add(dir);
  return dir;
}

// Copy bhoottrace/static/ into a temporary folder and return the copy's path; the
// optional edit(dir) callback may change the copy (add probe files, rewrite
// config.js). The real static/ is only read.
export function copyStatic({ edit } = {}) {
  const root = makeTempDir("bhoottrace-static-");
  const dir = path.join(root, "static");
  fs.cpSync(STATIC_DIR, dir, { recursive: true });
  if (edit) edit(dir, root);
  return dir;
}

// A TCP port that was free a moment ago (never 8000), for a server that must start
// later on a known port.
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => (port === FORBIDDEN_PORT ? freePort().then(resolve, reject) : resolve(port)));
    });
  });
}

// Start a Desk_Server through serve_temp.py. Options:
//   port            0 (default, OS-chosen) or a fixed port, never 8000
//   db              a SQLite path the caller owns (kept by serve_temp.py, removed
//                   with its temporary folder); default: serve_temp.py's own
//                   throwaway file, removed when the server stops
//   staticDir       serve / and /static/ from this folder (see copyStatic)
//   allowedOrigins  array or comma string passed as --allowed-origin
//   env             extra environment, for example { ALLOWED_ORIGIN: "http://..." }.
//                   An ALLOWED_ORIGIN inherited from the caller's shell is dropped,
//                   so a server is same-origin only unless asked otherwise.
// Resolves to { proc, port, db, origin, staticDir, allowedOrigins, options, stop() }.
export function startServer(options = {}) {
  const { port = 0, db = null, staticDir = null, allowedOrigins = null, env = {} } = options;
  if (port === FORBIDDEN_PORT) return Promise.reject(new Error("startServer: port 8000 is reserved for local play"));
  if (db && path.resolve(db).startsWith(REAL_DB)) return Promise.reject(new Error("startServer: refusing the real Ledger " + REAL_DB));
  const args = [SERVE_TEMP];
  if (port) args.push("--port", String(port));
  if (db) args.push("--db", db);
  if (staticDir) args.push("--static-dir", staticDir);
  if (allowedOrigins !== null) {
    args.push("--allowed-origin", Array.isArray(allowedOrigins) ? allowedOrigins.join(",") : String(allowedOrigins));
  }
  const childEnv = { ...process.env };
  delete childEnv.ALLOWED_ORIGIN;
  Object.assign(childEnv, env);
  return new Promise((resolve, reject) => {
    const proc = spawn(pythonPath(), args, { cwd: ROOT, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    children.add(proc);
    let buf = "";
    let err = "";
    let done = false;
    const fail = (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } };
    const timer = setTimeout(() => fail(new Error("temp server did not report its port: " + err)), 10000);
    proc.stderr.on("data", (d) => { err += d; });
    proc.stdout.on("data", (d) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl < 0 || done) return;
      done = true;
      clearTimeout(timer);
      try {
        const info = JSON.parse(buf.slice(0, nl));
        if (info.port === FORBIDDEN_PORT) throw new Error("temp server landed on port 8000");
        resolve({
          proc, port: info.port, db: info.db, origin: `http://127.0.0.1:${info.port}`,
          staticDir: info.static, allowedOrigins: info.allowed_origins || [], options,
          stop: () => stopProcess(proc),
        });
      } catch (e) {
        stopProcess(proc);
        reject(e);
      }
    });
    proc.on("exit", (code) => {
      children.delete(proc);
      fail(new Error(`temp server exited with ${code} before reporting its port: ${err.trim().split("\n").slice(-2).join(" | ")}`));
    });
    proc.on("error", fail);
  });
}

// Stop a server and start it again on the same port with the same options. With
// freshDb (default true) the new process gets a new throwaway database, as after a
// free-tier restart that loses the Ledger; with freshDb false it reuses the caller-
// owned db path the server was started with (start it with { db } for that).
export async function restartServer(server, { freshDb = true } = {}) {
  await stopProcess(server.proc);
  const options = { ...server.options, port: server.port };
  if (freshDb) options.db = null;
  else if (!options.db) throw new Error("restartServer: keeping the database needs a server started with { db }");
  return startServer(options);
}

export function stopProcess(proc, graceMs = 3000) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return resolve();
    const t = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, graceMs);
    proc.once("exit", () => { clearTimeout(t); resolve(); });
    try { proc.kill("SIGTERM"); } catch { resolve(); }
  });
}

export function startChrome({ extraArgs = [] } = {}) {
  return new Promise((resolve, reject) => {
    const profile = makeTempDir("bhoottrace-chrome-");
    const proc = spawn(CHROME, [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--mute-audio",
      ...extraArgs,
      "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    children.add(proc);
    let err = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not print its DevTools URL")), 20000);
    proc.stderr.on("data", (d) => {
      err += d;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, wsUrl: m[1] });
      }
    });
    proc.on("exit", () => children.delete(proc));
    proc.on("error", reject);
  });
}

// Start Chrome and connect to it. The connection is closed by runChecks().
export async function launchBrowser(options = {}) {
  const chrome = await startChrome(options);
  const cdp = new CDP(chrome.wsUrl);
  await cdp.open();
  return { chrome, cdp };
}

export async function cleanup() {
  for (const c of connections) c.close();
  connections.clear();
  await Promise.all([...children].map((p) => stopProcess(p, 2000)));
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Chrome may still be flushing its cache: a leftover temporary folder is harmless */ }
  }
  tempDirs.clear();
}

// ---------------------------------------------------------------------------
// Raw HTTP: one request with the path exactly as given (no "..", "%2e" or "\"
// normalisation, unlike fetch). Resolves to { status, headers, rawHeaders, body,
// text, all(name) } where all(name) lists every value of a header (case-insensitive).

export function httpRequest(origin, { method = "GET", path: reqPath = "/", headers = {}, body = null, timeoutMs = 5000 } = {}) {
  const u = new URL(origin);
  const sendHeaders = { ...headers };
  // The Desk_Server's body rules need a Content-Length (Node would otherwise send chunked).
  if (body !== null && !Object.keys(sendHeaders).some((h) => h.toLowerCase() === "content-length")) {
    sendHeaders["Content-Length"] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: reqPath, headers: sendHeaders, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const pairs = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2) pairs.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
        const data = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          rawHeaders: pairs,
          body: data,
          text: data.toString("utf8"),
          all: (name) => pairs.filter(([n]) => n.toLowerCase() === name.toLowerCase()).map(([, v]) => v),
        });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`${method} ${reqPath}: no reply within ${timeoutMs} ms`)));
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Chrome DevTools Protocol

export class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.sessions = new Map();
    connections.add(this);
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else if (msg.sessionId && this.sessions.has(msg.sessionId)) {
        this.sessions.get(msg.sessionId).onEvent(msg.method, msg.params);
      }
    };
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error("DevTools WebSocket error"));
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(msg));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

export const allRequests = []; // every request from every page, for the request checks
export const allExceptions = [];

// Counts AudioContexts the page creates (window.__acCount, window.__acs).
export const AUDIO_COUNTER = `(() => {
  window.__acCount = 0;
  window.__acs = [];
  const Original = window.AudioContext;
  if (typeof Original !== "function") return;
  const Counted = function (...args) {
    const ctx = new Original(...args);
    window.__acCount++;
    window.__acs.push(ctx);
    return ctx;
  };
  Counted.prototype = Original.prototype;
  window.AudioContext = Counted;
  if (window.webkitAudioContext) window.webkitAudioContext = Counted;
})();`;

// Removes Web Audio before any page script runs.
export const NO_WEB_AUDIO = `(() => {
  try { delete window.AudioContext; } catch (e) {}
  try { delete window.webkitAudioContext; } catch (e) {}
  window.AudioContext = undefined;
  window.webkitAudioContext = undefined;
})();`;

// Helpers to paste at the top of an in-page probe expression.
export const PROBE_HELPERS = `
  const $ = (s) => document.querySelector(s);
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const describe = (el) => el ? (el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.classList && el.classList.length ? "." + [...el.classList].join(".") : "")) : "null";
`;

const urlMatcher = (match) => (typeof match === "function" ? match : (req) => req.url.includes(match));

export class Page {
  constructor(cdp, targetId, sessionId) {
    this.cdp = cdp;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.requests = [];
    this.responses = [];
    this.failures = [];
    this.exceptions = [];
    this.consoleErrors = [];
    this.paused = [];
    this.hold = [];
    this.fetchRules = [];
    this.loadWaiters = [];
    this.fetchOn = false;
  }
  send(method, params) {
    return this.cdp.send(method, params, this.sessionId);
  }
  onEvent(method, params) {
    if (method === "Network.requestWillBeSent") {
      const r = { url: params.request.url, method: params.request.method, postData: params.request.postData, type: params.type };
      this.requests.push(r);
      allRequests.push(r);
    } else if (method === "Network.responseReceived") {
      this.responses.push({ url: params.response.url, status: params.response.status, mimeType: params.response.mimeType, type: params.type });
    } else if (method === "Network.loadingFailed") {
      this.failures.push({ requestId: params.requestId, type: params.type, errorText: params.errorText, blockedReason: params.blockedReason, cors: params.corsErrorStatus });
    } else if (method === "Runtime.exceptionThrown") {
      const d = params.exceptionDetails;
      const text = (d.exception && d.exception.description) || d.text;
      this.exceptions.push(text);
      allExceptions.push(text);
    } else if (method === "Runtime.consoleAPICalled") {
      if (params.type === "error" || params.type === "assert") {
        this.consoleErrors.push((params.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(" "));
      }
    } else if (method === "Page.loadEventFired") {
      const w = this.loadWaiters;
      this.loadWaiters = [];
      w.forEach((fn) => fn());
    } else if (method === "Fetch.requestPaused") {
      if (this.hold.some((s) => params.request.url.includes(s))) {
        this.paused.push(params);
        return;
      }
      const rule = this.fetchRules.find((r) => r.match(params.request, params));
      if (rule) {
        Promise.resolve().then(() => rule.handle(params, this)).catch(() => this.continueRequest(params.requestId));
      } else {
        this.continueRequest(params.requestId);
      }
    }
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error("page eval: " + ((d.exception && d.exception.description) || d.text));
    }
    return res.result.value;
  }
  async setViewport(width, height = 900) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: width <= 480,
    });
  }
  async settle() {
    await this.eval(`document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`);
  }
  async goto(url, { timeout = 10000 } = {}) {
    const loaded = new Promise((r) => this.loadWaiters.push(r));
    await this.send("Page.navigate", { url });
    await Promise.race([loaded, sleep(timeout).then(() => { throw new Error("load timeout " + url); })]);
    await this.settle();
  }
  async reload({ timeout = 10000 } = {}) {
    const loaded = new Promise((r) => this.loadWaiters.push(r));
    await this.send("Page.reload", { ignoreCache: true });
    await Promise.race([loaded, sleep(timeout).then(() => { throw new Error("reload timeout"); })]);
    await this.settle();
  }
  async waitFor(expr, timeout = 5000, what = expr) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.eval(`!!(${expr})`)) return true;
      await sleep(40);
    }
    throw new Error("timed out waiting for " + what);
  }
  async centre(selector) {
    return this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  }
  async mouseClickAt({ x, y }) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }
  async click(selector) {
    const c = await this.centre(selector);
    if (!c) throw new Error("no element " + selector);
    await this.mouseClickAt(c);
  }
  async pressEnter() {
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  }
  // Pause matching requests in the Fetch domain. Without a hold or a rule, a paused
  // request is continued unchanged.
  async enableFetch(patterns = [{ urlPattern: "*/api/*", requestStage: "Request" }]) {
    await this.send("Fetch.enable", { patterns });
    this.fetchOn = true;
  }
  async waitPaused(substr, timeout = 5000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (this.paused.some((p) => p.request.url.includes(substr))) return;
      await sleep(20);
    }
    throw new Error("request was not paused: " + substr);
  }
  async release(substr) {
    this.hold = this.hold.filter((s) => s !== substr);
    const mine = this.paused.filter((p) => p.request.url.includes(substr));
    this.paused = this.paused.filter((p) => !p.request.url.includes(substr));
    for (const p of mine) await this.send("Fetch.continueRequest", { requestId: p.requestId });
  }
  // Failure injection: handle(params, page) decides each paused request whose
  // request matches (a URL substring or a function of the CDP request). It must call
  // fulfill, fail or continueRequest with params.requestId. Returns a remover.
  onPaused(match, handle) {
    const rule = { match: urlMatcher(match), handle };
    this.fetchRules.push(rule);
    return () => { this.fetchRules = this.fetchRules.filter((r) => r !== rule); };
  }
  continueRequest(requestId) {
    return this.send("Fetch.continueRequest", { requestId }).catch(() => {});
  }
  fulfill(requestId, { status = 200, headers = {}, body = "" } = {}) {
    return this.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: status,
      responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value: String(value) })),
      body: Buffer.from(body).toString("base64"),
    });
  }
  fail(requestId, errorReason = "Failed") {
    return this.send("Fetch.failRequest", { requestId, errorReason });
  }
  posts() {
    return this.requests.filter((r) => r.method === "POST" && r.url.includes("/api/check-in"));
  }
  carbonGets() {
    return this.requests.filter((r) => r.method === "GET" && r.url.includes("/api/carbon"));
  }
  async screenshot(file) {
    await this.eval(`window.scrollTo(0, 0)`);
    await this.settle();
    const size = await this.eval(`({ w: document.documentElement.scrollWidth, h: Math.max(document.documentElement.scrollHeight, innerHeight) })`);
    const shot = await this.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 },
    });
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  }
  async close() {
    try { await this.cdp.send("Target.closeTarget", { targetId: this.targetId }); } catch {}
    this.cdp.sessions.delete(this.sessionId);
  }
}

// Open a new tab. Options: width (1280), reducedMotion, noWebAudio, audioCounter
// (true: install AUDIO_COUNTER), initScripts (more scripts to run before any page
// script, for example a QA hook), fetch (true or an array of Fetch patterns).
export async function openPage(cdp, { width = 1280, reducedMotion = false, noWebAudio = false, audioCounter = true, initScripts = [], fetch = false } = {}) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const page = new Page(cdp, targetId, sessionId);
  cdp.sessions.set(sessionId, page);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (noWebAudio) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: NO_WEB_AUDIO });
  if (audioCounter) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: AUDIO_COUNTER });
  for (const source of initScripts) await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  await page.setViewport(width);
  if (reducedMotion) {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  }
  if (fetch) await page.enableFetch(Array.isArray(fetch) ? fetch : undefined);
  return page;
}

// ---------------------------------------------------------------------------
// Run a check script: body({ shots }) runs inside a watchdog; afterwards every child
// process is stopped, temporary folders are removed (the screenshot folder is kept),
// the summary is printed and the process exits 0 (all passed) or 1.

export async function runChecks(body, { timeoutMs = 150000, shotsPrefix = "bhoottrace-shots-" } = {}) {
  const shots = path.join(os.tmpdir(), `${shotsPrefix}${new Date().toISOString().replace(/[:.]/g, "-")}`);
  fs.mkdirSync(shots, { recursive: true });

  const watchdog = setTimeout(async () => {
    check("whole run finishes within the global timeout", "", false, `${timeoutMs} ms elapsed`);
    await cleanup();
    process.exit(1);
  }, timeoutMs);

  try {
    await body({ shots });
  } catch (err) {
    check("browser check setup", "", false, err && err.stack ? err.stack : String(err));
  } finally {
    clearTimeout(watchdog);
    await cleanup();
  }

  const failed = results.filter((r) => !r.ok).length;
  const skippedNote = skipped.length ? ` ${skipped.length} skipped.` : "";
  console.log(`Screenshots: ${shots}`);
  if (failed) {
    console.log(`${failed} of ${results.length} checks failed.${skippedNote}`);
    process.exit(1);
  }
  console.log(`All ${results.length} checks passed.${skippedNote}`);
  process.exit(0);
}
