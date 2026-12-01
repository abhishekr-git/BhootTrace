// BhootTrace 1.0 ("The Guest Who Never Left"): headless browser check (tasks 7.1, 8.1).
//
// Run from the workspace root, with no BhootTrace server needed:
//
//   node bhoottrace/browser_check/check_scene_3d.mjs
//
// Needs Node 22 (global WebSocket and fetch) and Google Chrome at
// /Applications/Google Chrome.app. Built-in node: modules only, no npm packages.
// Chrome, CDP and the throwaway Desk_Servers come from cdp_harness.mjs; every
// server is serve_temp.py on an OS-chosen port with a throwaway SQLite file. The
// check never uses port 8000 or bhoottrace/bhoottrace.sqlite, and only reads
// bhoottrace/static/ (probe files go into a temporary copy).
//
// Output: one "PASS <check> [requirements]", "FAIL <check> [requirements]: <detail>"
// or "SKIP <check> [requirements] (<reason>)" line per check, then
//   Screenshots: /var/folders/.../bhoottrace-3d-shots-<timestamp>
//   All <n> checks passed.            (plus " <k> skipped." when any were skipped)
// Exit 0 when nothing failed, else 1.
//
// Checks ported from the baseline (Requirement 2.6):
//   - static serving of / and /static/*.css|js: implicit in every check_scene.mjs
//     page load; here explicit, with content type and exact bytes for every file.
//   - path traversal: /static/../server.py and /static/missing.js return 404
//     (baseline tests/test_api_examples.py), now also over the harness, extended to
//     vendor/ and assets/.
//   - no external requests (check_scene.mjs assetCheck): every request goes to a
//     server this check started. The old ban on image, font and audio requests
//     (13.4, 13.20, 14.6) belongs to the 2D scene and stays in check_scene.mjs.
//   - no uncaught script exceptions on any page (check_scene.mjs, 13.25).
//   - (task 8.1) no horizontal scroll and every control at least 44 x 44 px
//     (check_scene.mjs overflowCheck/targetsFontsCheck [11.1, 11.2, 13.24]): now on
//     the Identity_Frame at 1280 x 720 and 360 x 640 (Requirement 42.2, 42.3).
//   - (task 8.1) decorative layer aria-hidden and letting pointer input through
//     [13.14]: now #backdrop and the canvas, with the hit test on T-04.
//   - (task 8.1) no AudioContext created by page load [14.1]: now Requirement 11.3
//     (audio starts only after T-04 or the Sound control).
//   - (task 8.1) reduced motion: no running animations, rain and fog still shown
//     [12.4, 14.11]: now on the Identity_Frame backdrop (Requirement 40.6).
//   - (task 8.1) no Web Audio: the page loads with no exceptions [14.10]: the Sound
//     control now stays and the story continues silently (Requirement 36.7).
// New checks: vendor/, assets/ and geometry/ files served through the allow-list
// (2.7), the vendored Three.js importable in Chrome, hidden files and `..` paths
// refused, OPTIONS preflight 204 with ALLOWED_ORIGIN and with --allowed-origin
// (62.15), a real cross-origin request from Chrome allowed and refused (62.15), and
// (task 8.1) the 3D shell: T-01–T-04 in the raw HTML before any <script>, the
// Identity_Frame visible with JavaScript disabled, first paint within 1 s, every
// control native with its accessible name, the technical panel (11.5), the
// optional guest name (13.2, 44.3), the containers later tasks bind to, the
// import map, the old 2D files no longer loaded, and no console errors.
//
// Retired check_scene.mjs checks (task 8.1). The 2D reception page they test was
// replaced by the 3D shell, so check_scene.mjs no longer runs (it prints a notice
// and exits). Each check is listed as check_scene.mjs prints it, with its reason:
//   - "Arrival shows title, subtitle, setting, bell, slip, name field, Check in"
//     [1.3, 13.1, 13.2, 13.3, 13.5]: 2D Arrival section replaced; the titles are now
//     T-01–T-03 (checked above) and the hard-coded "Slip K-07" is replaced by issued
//     Slip_Ids (Requirement 2.3).
//   - "#bell is a BUTTON named ..." [13.5, 13.6]: 2D bell replaced by the 3D bell
//     and its Accessible_Layer button (tasks 8.4, 9.1).
//   - "typefaces: setting and buttons in the print stack, name field in the hand
//     stack" and "carbon rows use the Snell Roundhand hand stack" [13.19]: 2D
//     typography rule; the 3D shell sets its own faces.
//   - "text at least 16px, handwriting at least 20px" [11.3]: 2D size floor; the
//     new rule is contrast (Requirement 42.1, task 18.6).
//   - "no emoji and no text-shadow" [13.17] and "computed colours from the palette
//     only" [13.16]: the 2D Approved_Palette style rules; 3D colours come from the
//     lighting and materials, and the titles carry a lamp-glow shadow.
//   - "double bell click with blank name sends exactly one POST {slip K-07, guest
//     Kiro, fault after-writing}" [2.2, 2.3, 2.4, 13.6, 13.8] and "#bell and
//     #check-in disabled while the check-in is in flight" [2.4, 13.6]: K-07 and the
//     2D bell are gone; one request while pending and the default name move to the
//     Story_Director tests and the 3D branch runs (Requirement 25.4, task 10.8).
//   - "bell press moves only the plunger, no rotation or vibration" [13.7]: 2D CSS
//     animation replaced by the 3D bell.
//   - "Silence shows 'No confirmation received.' and 'The bell did not ring.'"
//     [5.1, 5.2, 13.8]: 2D Silence section replaced by the Intentional_Silence and
//     T-08 (Requirement 14).
//   - "no AudioContext created by load or bell press with sound off" [14.1, 14.2]:
//     Sound is now on by default (Requirement 36.2); the load half is ported above.
//   - "paper at rest and no rows while /api/carbon is pending (from Silence)",
//     "paper at rest and rows cleared while a re-read is pending" [13.12], "Lift
//     carbon copy shows exactly the one K-07 row stored in the temp DB" [6.4, 6.10,
//     13.10], "reveal starts after the rows are inserted, carbon-peel at most 1.2 s"
//     [13.10, 13.11] and "reduced motion: reveal ends in is-lifted without
//     is-revealing, nothing animates" [12.4, 14.12]: the 2D carbon sheet and its CSS
//     peel are replaced by the 3D carbon sheet and Bhoot_Vision (tasks 10.x).
//   - "Continue shows the explanation and sends no request" [6.8, 11.7]: the 2D
//     explanation line is replaced by the story's Script_Lines.
//   - "read failure shows 'The carbon copy could not be read.' ..." [6.11, 6.12,
//     6.13, 13.13]: replaced by ERROR_RECOVERY (Requirement 43.3, task 10.9).
//   - "1280px: guestbook left of the slip, bell beside (right of) the slip",
//     "1280px: Check in beneath the slip" [13.22] and "375px: story order setting,
//     guestbook, slip, bell, Check in" [13.23]: 2D desk layout replaced by the 3D
//     room; the 2D desk survives only in the Fallback_Scene (task 9.4).
//   - "Enter on the focused bell sends exactly one POST and reaches Silence"
//     [13.6, 11.6]: keyboard play moves to the Accessible_Layer (tasks 9.1, 10.8).
//   - "typed name 'Anu' is sent and shown in the carbon row" [2.1, 2.3, 6.4]: the
//     field itself is checked above (#guest-name-input); the round trip moves to
//     the 3D branch runs (task 10.8).
//   - "fresh session: sound off, aria-pressed false, zero AudioContexts", "toggle
//     on: 'Sound on', aria-pressed true, sessionStorage 'on', one running
//     AudioContext", "toggle off: ... context suspended within 150 ms" [14.1, 14.2,
//     14.3, 14.5, 14.8] and "stored 'on': toggle shows on with zero AudioContexts
//     until the first click, then one" [14.9]: the off-by-default #sound-toggle is
//     replaced by the on-by-default Sound switch #set-sound with master volume
//     (Requirement 36.2), bound by bootstrap.js and the Audio_Director (8.7, 10.x).
//   - "no Web Audio: toggle hidden, ..." [14.10]: the Sound control now stays
//     visible (Requirement 36.7); the no-exception half is ported above.
//   - "no external, image, font or audio requests (only /, /static/*.css|js,
//     /api/*)" [13.4, 13.20, 14.6]: the no-external half is ported above; the 3D
//     path loads textures and audio from static/assets/.
//
// Extension points for tasks 10.8 and 10.9 (not implemented here): open pages with
// `?qa=1` and read window.__bhoot through page.eval/page.waitFor; inject failures
// with openPage({ fetch: true }) + page.onPaused(match, handler) and
// page.fulfill/page.fail; serve a static copy whose config.js points elsewhere
// with copyStatic({ edit }) + startServer({ staticDir }); reserve a port with
// freePort() and start a Desk_Server on it later with startServer({ port,
// allowedOrigins }); restart one mid-run with restartServer(server, { freshDb }).

import fs from "node:fs";
import path from "node:path";

import {
  check, skip, scenario, runChecks, launchBrowser, openPage, startServer, copyStatic,
  httpRequest, sleep, allRequests, allExceptions, APP_DIR, STATIC_DIR, PROBE_HELPERS,
} from "./cdp_harness.mjs";
import { SCRIPT_LINES } from "../static/story-data.js";

const GLOBAL_TIMEOUT_MS = process.env.BHOOT_FULL_RUN === "1" ? 1500000 : 600000; // task 10.7 plays the whole story twice

// What the browser must receive for each allow-listed suffix; mirrors CONTENT_TYPES
// and STATIC_SUBDIRS in bhoottrace/server.py. A new suffix or folder there needs
// a matching entry here.
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".m4a": "audio/mp4",
  ".json": "application/json",
};
const SUBDIRS = ["vendor", "assets", "geometry"];
const THREE_ENTRY = "vendor/three/three.module.js";
const THREE_REVISION = "187"; // design R9: pinned r187

const SERVER_PY_MARK = "def make_server(";   // text that only server.py contains
const NEVER_MARK = "bhoottrace-probe never served";
const OUTSIDE_MARK = "bhoottrace-probe outside static";
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// ---------------------------------------------------------------------------
// Static tree helpers

// Every file and symlink under dir, as "/"-separated paths relative to dir.
function walk(dir, prefix = "") {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isSymbolicLink()) out.push({ rel, symlink: true });
    else if (ent.isDirectory()) out.push(...walk(path.join(dir, ent.name), rel));
    else if (ent.isFile()) out.push({ rel, symlink: false });
  }
  return out;
}

// Whether the allow-list (Requirement 2.7) should serve this file, and why not.
function expectation({ rel, symlink }) {
  const parts = rel.split("/");
  if (parts.some((p) => p.startsWith("."))) return { served: false, why: "hidden" };
  if (parts.length > 1 && !SUBDIRS.includes(parts[0])) return { served: false, why: "sub-folder off the list" };
  if (!(path.extname(rel) in CONTENT_TYPES)) return { served: false, why: "suffix off the list" };
  if (symlink) return { served: false, why: "symlink" };
  return { served: true, why: "" };
}

const readOrNull = (file) => { try { return fs.readFileSync(file); } catch { return null; } };

// GET /static/<rel> and compare with the file in root. The file is read before and
// after the request, so a file another task is rewriting at that moment still
// matches one of its versions.
async function servedExactly(origin, root, rel) {
  const file = path.join(root, ...rel.split("/"));
  const before = readOrNull(file);
  const res = await httpRequest(origin, { path: "/static/" + rel });
  const after = readOrNull(file);
  const type = CONTENT_TYPES[path.extname(rel)];
  const same = [before, after].some((b) => b !== null && b.equals(res.body));
  const ok = res.status === 200 && res.headers["content-type"] === type && same;
  return { ok, detail: `${rel}: ${res.status} ${res.headers["content-type"]} (want ${type}) bytes ${same ? "match" : "differ"}` };
}

async function refused(origin, reqPath, marks) {
  const res = await httpRequest(origin, { path: reqPath });
  const leaked = marks.filter((m) => res.text.includes(m));
  return { ok: res.status === 404 && leaked.length === 0, detail: `${reqPath}: ${res.status}${leaked.length ? " leaked " + leaked.join(",") : ""}` };
}

async function allServed(origin, root, rels) {
  const bad = [];
  for (const rel of rels) {
    const r = await servedExactly(origin, root, rel);
    if (!r.ok) bad.push(r.detail);
  }
  return bad;
}

async function allRefused(origin, paths, marks) {
  const bad = [];
  for (const p of paths) {
    const r = await refused(origin, p, marks);
    if (!r.ok) bad.push(r.detail);
  }
  return bad;
}

const sample = (list, n = 4) => list.slice(0, n).join(", ") + (list.length > n ? `, … (${list.length})` : "");

// ---------------------------------------------------------------------------
// Static serving against the real bhoottrace/static/

async function staticServingScenario(desk) {
  const index = await servedExactly(desk.origin, STATIC_DIR, "index.html");
  const root = await httpRequest(desk.origin, { path: "/" });
  const indexBytes = readOrNull(path.join(STATIC_DIR, "index.html"));
  check("GET / serves static/index.html as text/html with its exact bytes", "2.1, 2.6",
    root.status === 200 && root.headers["content-type"] === CONTENT_TYPES[".html"] && indexBytes !== null && indexBytes.equals(root.body) && index.ok,
    `/: ${root.status} ${root.headers["content-type"]}; ${index.detail}`);

  const files = walk(STATIC_DIR).map((f) => ({ ...f, ...expectation(f) }));
  const top = files.filter((f) => !f.rel.includes("/") && f.served).map((f) => f.rel);
  const topBad = await allServed(desk.origin, STATIC_DIR, top);
  check(`every top-level static/ file with an allow-listed suffix is served with its content type and exact bytes (${top.length} files)`,
    "2.1, 2.6, 2.7", top.length > 0 && topBad.length === 0, topBad.join("; ") || "no files found");

  for (const [dir, missing] of [["vendor", "not yet vendored"], ["assets", "not yet created"], ["geometry", "not yet created"]]) {
    const rels = files.filter((f) => f.rel.startsWith(dir + "/") && f.served).map((f) => f.rel);
    const name = `/static/${dir}/ files are served at any depth with their content type and exact bytes`;
    if (rels.length === 0) {
      skip(name, "2.7, 62.1", `${missing}: no servable file under static/${dir}/`);
      continue;
    }
    const bad = await allServed(desk.origin, STATIC_DIR, rels);
    check(`${name} (${sample(rels)})`, "2.7, 62.1", bad.length === 0, bad.join("; "));
  }

  // The import-map target and every local file it imports (design: three.core.js).
  const threeFile = path.join(STATIC_DIR, ...THREE_ENTRY.split("/"));
  if (!fs.existsSync(threeFile)) {
    skip(`${THREE_ENTRY} and its local imports are served as text/javascript`, "2.7, 62.1", `not yet vendored: static/${THREE_ENTRY} missing`);
  } else {
    const src = fs.readFileSync(threeFile, "utf8");
    const imports = [...new Set([...src.matchAll(/from\s*['"]\.\/([^'"]+)['"]/g)].map((m) => `vendor/three/${m[1]}`))];
    const bad = await allServed(desk.origin, STATIC_DIR, [THREE_ENTRY, ...imports]);
    check(`${THREE_ENTRY} and its local imports (${imports.join(", ") || "none"}) are served as text/javascript`, "2.7, 62.1",
      bad.length === 0, bad.join("; "));
  }

  const off = files.filter((f) => !f.served);
  if (off.length === 0) {
    skip("files under static/ that are hidden or off the suffix/folder allow-list return 404", "2.7", "no such file in static/ (the copy checks below cover it)");
  } else {
    const bad = await allRefused(desk.origin, off.map((f) => "/static/" + f.rel), []);
    check(`files under static/ that are hidden or off the suffix/folder allow-list return 404 (${sample(off.map((f) => `${f.rel}: ${f.why}`))})`,
      "2.7", bad.length === 0, bad.join("; "));
  }
}

// ---------------------------------------------------------------------------
// Traversal and hidden files

const TRAVERSALS = [
  "/static/../server.py",
  "/static/vendor/../server.py",
  "/static/assets/../server.py",
  "/static/vendor/../../server.py",
  "/static/assets/../../bhoottrace/server.py",
  "/static/vendor/three/../../../server.py",
  "/static/%2e%2e/server.py",
  "/static/vendor/%2e%2e/%2e%2e/server.py",
  "/static/vendor/..%2f..%2fserver.py",
  "/static/vendor\\..\\..\\server.py",
  "/static/vendor/../scene.js",          // resolves inside static/, still refused
  "/static/./scene.js",
  "/static/vendor//three/three.module.js",
  "/server.py",
];

async function traversalScenario(desk) {
  const missing = await allRefused(desk.origin, ["/static/missing.js", "/static/vendor/missing.js", "/static/assets/missing.json"], []);
  check("/static/missing.js, /static/vendor/missing.js and /static/assets/missing.json return 404", "2.6, 2.7",
    missing.length === 0, missing.join("; "));

  const absolute = "/static/" + encodeURI(path.join(APP_DIR, "server.py"));
  const bad = await allRefused(desk.origin, [...TRAVERSALS, absolute], [SERVER_PY_MARK]);
  check("/static/../server.py, /static/vendor/../server.py and other `..`, encoded, backslash and absolute paths return 404 without server.py's text (real static/)",
    "2.6, 2.7", bad.length === 0, bad.join("; "));
}

// A copy of static/ with throwaway probe files, and files beside it that must stay
// unreachable: <tmp>/server.py and <tmp>/outside.js.
const HIDDEN_PROBES = [
  ".probe-hidden.js",
  "vendor/.probe-hidden.js",
  "vendor/probe/.cache/probe.js",
  "assets/.probe-hidden.json",
  "assets/.private/notes.json",
];
const VISIBLE_PROBES = {
  "probe-visible.js": "export const probe = 'top';\n",
  "vendor/probe/deep/probe.js": "export const probe = 'vendor';\n",
  "assets/probe/probe.json": "{\"probe\": \"assets\"}\n",
};
const CORS_PROBE_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>CORS probe</title></head>
<body><p>Static-origin probe page for check_scene_3d.mjs.</p></body></html>
`;

function makeProbeCopy() {
  let symlinkOk = true;
  const dir = copyStatic({
    edit(staticDir, root) {
      const write = (rel, text) => {
        const file = path.join(staticDir, ...rel.split("/"));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      };
      for (const rel of HIDDEN_PROBES) write(rel, NEVER_MARK + "\n");
      for (const [rel, text] of Object.entries(VISIBLE_PROBES)) write(rel, text);
      write("cors-probe.html", CORS_PROBE_PAGE);
      fs.writeFileSync(path.join(root, "server.py"), `# ${OUTSIDE_MARK}\n`);
      fs.writeFileSync(path.join(root, "outside.js"), `// ${OUTSIDE_MARK}\n`);
      try {
        fs.symlinkSync(path.join(root, "outside.js"), path.join(staticDir, "vendor", "probe", "link.js"));
      } catch {
        symlinkOk = false;
      }
    },
  });
  return { dir, symlinkOk };
}

async function copyScenario(copy, copyServer) {
  const visible = Object.keys(VISIBLE_PROBES);
  const shown = await allServed(copyServer.origin, copy.dir, visible);
  check(`throwaway files at any depth under vendor/ and assets/ of a static/ copy are served (${visible.join(", ")})`, "2.7",
    shown.length === 0, shown.join("; "));

  const hidden = await allRefused(copyServer.origin, HIDDEN_PROBES.map((r) => "/static/" + r), [NEVER_MARK]);
  check(`hidden files and folders return 404 in static/, vendor/ and assets/ while their siblings are served (${HIDDEN_PROBES.join(", ")})`, "2.7",
    hidden.length === 0, hidden.join("; "));

  const outside = [...TRAVERSALS.filter((p) => p.includes("server.py")), "/static/../outside.js", "/static/vendor/../../outside.js"];
  if (copy.symlinkOk) outside.push("/static/vendor/probe/link.js");
  const leaks = await allRefused(copyServer.origin, outside, [OUTSIDE_MARK]);
  check(`\`..\` paths${copy.symlinkOk ? " and a symlink" : ""} return 404 when a real server.py and outside.js sit beside the copied static/`, "2.7",
    leaks.length === 0, leaks.join("; "));
}

// ---------------------------------------------------------------------------
// CORS preflight (Requirement 62.15)

const API_ROUTES = ["/api/check-in", "/api/scenarios", "/api/slips", "/api/carbon", "/api/trace", "/api/verify", "/api/health"];

async function preflight(origin, route, from) {
  return httpRequest(origin, {
    method: "OPTIONS",
    path: route,
    headers: { Origin: from, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
  });
}

function preflightProblems(res, allowed) {
  const p = [];
  const vary = res.all("Vary").flatMap((v) => v.split(",").map((s) => s.trim()));
  if (res.status !== 204) p.push(`status ${res.status}`);
  if (JSON.stringify(res.all("Access-Control-Allow-Origin")) !== JSON.stringify([allowed])) p.push(`ACAO ${JSON.stringify(res.all("Access-Control-Allow-Origin"))}`);
  if (!vary.includes("Origin")) p.push(`Vary ${JSON.stringify(vary)}`);
  if (res.headers["access-control-allow-methods"] !== "GET, POST, OPTIONS") p.push(`methods ${res.headers["access-control-allow-methods"]}`);
  if (res.headers["access-control-allow-headers"] !== "Content-Type") p.push(`headers ${res.headers["access-control-allow-headers"]}`);
  if (res.all("Access-Control-Allow-Credentials").length) p.push("credentials header present");
  if (res.headers["cache-control"] !== "no-store") p.push(`cache-control ${res.headers["cache-control"]}`);
  if (res.body.length) p.push(`body ${res.body.length} bytes`);
  return p;
}

async function preflightCheck(name, server, allowed) {
  const bad = [];
  for (const route of API_ROUTES) {
    const p = preflightProblems(await preflight(server.origin, route, allowed), allowed);
    if (p.length) bad.push(`${route}: ${p.join(", ")}`);
  }
  check(name, "62.15", bad.length === 0, bad.join("; "));
}

async function corsScenario({ desk, staticHost, envDesk, flagDesk, flagOrigin, cdp }) {
  await preflightCheck(`ALLOWED_ORIGIN env: OPTIONS on every /api/* route from the allowed origin returns 204 with that origin, Vary: Origin, GET, POST, OPTIONS, Content-Type, no-store, no credentials`,
    envDesk, staticHost.origin);
  await preflightCheck(`--allowed-origin flag: OPTIONS on every /api/* route from ${flagOrigin} returns 204 with the same CORS headers`,
    flagDesk, flagOrigin);

  const other = "https://elsewhere.example";
  const cases = [
    ["origin not on the list", await preflight(envDesk.origin, "/api/check-in", other)],
    ["second origin of another server's list", await preflight(envDesk.origin, "/api/check-in", flagOrigin)],
    ["non-API path", await preflight(envDesk.origin, "/", staticHost.origin)],
    ["static path", await preflight(envDesk.origin, "/static/index.html", staticHost.origin)],
    ["same-origin-only server", await preflight(desk.origin, "/api/check-in", staticHost.origin)],
  ];
  const bad = cases
    .filter(([, r]) => r.status !== 404 || r.all("Access-Control-Allow-Origin").length || r.headers["access-control-allow-methods"])
    .map(([what, r]) => `${what}: ${r.status} ACAO=${JSON.stringify(r.all("Access-Control-Allow-Origin"))}`);
  check("OPTIONS from an origin not on the list, on non-API paths, and on a server with no list returns 404 with no CORS headers", "62.15",
    bad.length === 0, bad.join("; "));

  const allowedGet = await httpRequest(envDesk.origin, { path: "/api/health", headers: { Origin: staticHost.origin } });
  const otherGet = await httpRequest(envDesk.origin, { path: "/api/health", headers: { Origin: other } });
  check("GET /api/health carries Access-Control-Allow-Origin for the allowed origin only, with no-store", "62.15",
    allowedGet.status === 200 && JSON.stringify(allowedGet.all("Access-Control-Allow-Origin")) === JSON.stringify([staticHost.origin]) &&
    allowedGet.headers["cache-control"] === "no-store" &&
    otherGet.status === 200 && otherGet.all("Access-Control-Allow-Origin").length === 0,
    `allowed: ${allowedGet.status} ${JSON.stringify(allowedGet.all("Access-Control-Allow-Origin"))} ${allowedGet.headers["cache-control"]}; other: ${otherGet.status} ${JSON.stringify(otherGet.all("Access-Control-Allow-Origin"))}`);

  // Real cross-origin requests from Chrome: a JSON POST needs a preflight.
  const crossPost = (deskOrigin) => `(async () => {
    try {
      const r = await fetch(${JSON.stringify(deskOrigin + "/api/scenarios")}, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "incident" }),
      });
      return { ok: true, status: r.status, body: await r.json() };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;

  const page = await openPage(cdp, { width: 1280 });
  try {
    await page.goto(staticHost.origin + "/static/cors-probe.html");
    const res = await page.eval(crossPost(envDesk.origin));
    let issued = null;
    if (res.ok && res.body && typeof res.body.page === "string") {
      const slip = await httpRequest(envDesk.origin, {
        method: "POST", path: "/api/slips?scenario=1",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: res.body.page }),
      });
      issued = slip.status;
    }
    check("Chrome on the static origin POSTs JSON cross-origin to the Desk_Server (preflight passes) and gets an issued Page_Id", "62.15, 47.3",
      res.ok && res.status === 200 && res.body.kind === "incident" && UUID4.test(res.body.page) && issued === 200,
      `${JSON.stringify(res)} slip-issue=${issued}`);
  } finally {
    await page.close();
  }

  const page2 = await openPage(cdp, { width: 1280 });
  try {
    await page2.goto(desk.origin + "/");
    const res = await page2.eval(crossPost(envDesk.origin));
    check("Chrome on an origin not on the Desk_Server's list is refused the same cross-origin request", "62.15, 47.3",
      !res.ok && /TypeError/.test(res.error), JSON.stringify(res));
  } finally {
    await page2.close();
  }
}

// ---------------------------------------------------------------------------
// The page in Chrome

async function pageScenario(cdp, desk, shots) {
  const page = await openPage(cdp, { width: 1280 });
  try {
    await page.goto(desk.origin + "/");
    await page.screenshot(path.join(shots, "title-1280.png"));
    const local = page.responses.filter((r) => r.url.startsWith(desk.origin));
    const notOk = local.filter((r) => r.status !== 200).map((r) => `${r.status} ${r.url}`);
    check("the page at / loads in headless Chrome and every request it makes to the Desk_Server returns 200", "2.1, 47.3",
      local.length > 0 && notOk.length === 0 && page.failures.length === 0,
      `responses=${local.length} not-200=${notOk.join("; ")} failed=${JSON.stringify(page.failures)}`);

    const threeName = `the vendored Three.js imports in Chrome as an ES module (REVISION ${THREE_REVISION})`;
    if (!fs.existsSync(path.join(STATIC_DIR, ...THREE_ENTRY.split("/")))) {
      skip(threeName, "2.7, 47.3", `not yet vendored: static/${THREE_ENTRY} missing`);
    } else {
      const res = await page.eval(`import(${JSON.stringify("/static/" + THREE_ENTRY)})
        .then((m) => ({ ok: true, revision: m.REVISION, scene: typeof m.Scene, renderer: typeof m.WebGLRenderer }))
        .catch((e) => ({ ok: false, error: String(e) }))`);
      const vendorBad = page.responses.filter((r) => r.url.includes("/static/vendor/") && r.status !== 200).map((r) => `${r.status} ${r.url}`);
      check(threeName, "2.7, 47.3",
        res.ok && res.revision === THREE_REVISION && res.scene === "function" && res.renderer === "function" && vendorBad.length === 0,
        `${JSON.stringify(res)} ${vendorBad.join("; ")}`);
    }
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// The 3D shell (task 8.1): Identity_Frame, T-04, controls and containers

const IDENTITY = [
  { id: "T-01", sel: "#title" },
  { id: "T-02", sel: "#title-sub" },
  { id: "T-03", sel: "#tagline" },
  { id: "T-04", sel: "#enter" },
];
const IMPORT_MAP = { imports: { three: "/static/vendor/three/three.module.js" } };
const CONNECTING_TEXT = "Connecting to the guesthouse server…"; // Requirement 62.9

// Each control: its native element, its role and accessible name as Chrome computes
// them (CDP Accessibility domain), and for switches the default state.
const CONTROLS = [
  { sel: "#enter", tag: "BUTTON", role: "button", name: SCRIPT_LINES["T-04"].text },
  { sel: "#set-sound", tag: "INPUT", type: "checkbox", role: "switch", name: "Sound", checked: "true" },
  { sel: "#set-volume", tag: "INPUT", type: "range", role: "slider", name: "Volume" },
  { sel: "#set-subtitles", tag: "INPUT", type: "checkbox", role: "switch", name: "Subtitles", checked: "true" },
  { sel: "#set-reduced-effects", tag: "INPUT", type: "checkbox", role: "switch", name: "Reduced effects", checked: "false" },
  { sel: "#set-graphics", tag: "SELECT", role: "combobox", name: "Graphics" },
  { sel: "#tech-info-toggle", tag: "SUMMARY", role: "DisclosureTriangle", name: "Technical information" },
  { sel: "#guest-name-input", tag: "INPUT", type: "text", role: "textbox", name: "Sign the register as" },
];

// Containers later tasks bind to (8.7, 9.1–9.4, 10.6, 7.4).
const CONTAINERS = [
  "#live", "#scene", "#backdrop", "#connection-status", "#connection-text", "#connection-retry",
  "#identity-frame", "#name-field", "#guide", "#objective", "#hint", "#captions", "#subtitles",
  "#accessible-layer", "#case-report", "#fallback-root", "#fallback-label", "#controls", "#tech-info",
];

// Requirement 11.5: what the technical panel must say, and (22.7) nothing that
// names the injected failure before Scene 3.
const TECH_MUST = [
  [/Python\/SQLite|Python and SQLite/, "real Python/SQLite backend"],
  [/\bbackend\b/i, "backend"],
  [/one failure/i, "one failure"],
  [/injected on purpose/i, "injected on purpose"],
  [/teaching/i, "for teaching"],
  [/real network or server errors/i, "real network or server errors"],
  [/never as part of the story/i, "never part of the story"],
  [/students/i, "students"],
  [/beginner programmers/i, "beginner programmers"],
  [/developers/i, "developers"],
  [/bookings or payments/i, "online bookings or payments"],
];
const TECH_SPOILERS = /duplicat|idempot|acknowledg|retr(y|ies)|withh|twice|double|\blost\b|reply|after-writing|second (entry|slip|signature)/i;

const words = (text) => text.split(/\s+/).filter(Boolean);

// Chrome's computed role, name, description, value and properties for one element.
async function axInfo(page, selector) {
  const doc = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector });
  if (!nodeId) return null;
  const { nodes } = await page.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
  const n = nodes[0] || {};
  const props = Object.fromEntries((n.properties || []).map((p) => [p.name, p.value && p.value.value]));
  return {
    role: n.role && n.role.value, name: n.name && n.name.value,
    description: n.description && n.description.value, value: n.value && n.value.value, props,
  };
}

// Collect console messages Chrome logs itself (failed loads, import-map and CSP
// errors), which the harness does not record.
async function captureLog(page) {
  const entries = [];
  const forward = page.onEvent.bind(page);
  page.onEvent = (method, params) => {
    if (method === "Log.entryAdded" && params.entry && ["error", "warning"].includes(params.entry.level)) {
      entries.push(`${params.entry.level} ${params.entry.source}: ${params.entry.text} ${params.entry.url || ""}`.trim());
    }
    forward(method, params);
  };
  await page.send("Log.enable");
  return entries;
}

async function shoot(page, file) {
  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
}

// What each Identity_Frame element shows: exact text, on screen, not transparent.
const IDENTITY_PROBE = `(() => {
  ${PROBE_HELPERS}
  const shown = (el) => {
    if (!visible(el)) return false;
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    const r = el.getBoundingClientRect();
    return o > 0.9 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  return ${JSON.stringify(IDENTITY)}.map(({ id, sel }) => {
    const el = $(sel);
    return { id, sel, tag: el && el.tagName, text: el && el.textContent, line: el && el.dataset.scriptLine, shown: shown(el) };
  });
})()`;

function identityProblems(rows) {
  return rows.filter((r) => r.text !== SCRIPT_LINES[r.id].text || r.line !== r.id || !r.shown)
    .map((r) => `${r.id} ${r.sel}: ${JSON.stringify(r)}`);
}

// Ported from check_scene.mjs OVERFLOW_PROBE and TARGETS_FONTS_PROBE (text and
// controls inside the viewport; controls at least 44 x 44).
const LAYOUT_PROBE = `(() => {
  ${PROBE_HELPERS}
  const W = innerWidth;
  const outside = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest(".sr-only, [aria-hidden=true], [hidden], template")) continue;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue; // e.g. a closed <details>
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width && (r.right > W + 0.5 || r.left < -0.5)) outside.push(JSON.stringify(n.nodeValue.trim().slice(0, 30)) + " " + r.left.toFixed(1) + ".." + r.right.toFixed(1));
    }
  }
  const small = [];
  for (const el of document.querySelectorAll("button, input, select, summary, textarea, a")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > W + 0.5 || r.left < -0.5) outside.push(describe(el) + " " + r.left.toFixed(1) + ".." + r.right.toFixed(1));
    if (el.offsetWidth < 44 || el.offsetHeight < 44) small.push(describe(el) + " " + el.offsetWidth + "x" + el.offsetHeight);
  }
  return { W, scrollWidth: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth, outside: outside.slice(0, 6), small };
})()`;

async function layoutChecks(page, label) {
  const o = await page.eval(LAYOUT_PROBE);
  check(`no horizontal scroll; text and controls inside the viewport (${label})`, "42.3",
    o.scrollWidth <= o.W && o.bodyScroll <= o.W && o.outside.length === 0,
    `innerWidth=${o.W} scrollWidth=${o.scrollWidth} body=${o.bodyScroll} outside=${o.outside.join("; ")}`);
  check(`every visible control is at least 44 x 44 px (${label})`, "25.3, 42.2", o.small.length === 0, o.small.join("; "));
}

// The raw HTML as served: the Identity_Frame needs no script (Requirement 38.6).
async function rawHtmlScenario(desk) {
  const res = await httpRequest(desk.origin, { path: "/" });
  const html = res.text.replace(/<!--[\s\S]*?-->/g, ""); // comments may name the template
  const tStart = html.indexOf('<template id="fallback-desk">');
  const tEnd = tStart < 0 ? -1 : html.indexOf("</template>", tStart);
  const template = tEnd > tStart ? html.slice(tStart, tEnd) : "";
  const live = tEnd > tStart ? html.slice(0, tStart) + html.slice(tEnd + "</template>".length) : html;
  const firstScript = live.search(/<script\b/i);

  const lines = IDENTITY.map(({ id }) => {
    const m = live.match(new RegExp(`<(\\w+)\\b([^>]*\\bdata-script-line="${id}"[^>]*)>([^<]*)<`));
    return m ? { id, tag: m[1], text: m[3], at: m.index, hidden: /\s(hidden|style)(\s|=|$)/.test(m[2]) } : { id, missing: true };
  });
  const frame = live.match(/<div\b[^>]*\bid="identity-frame"[^>]*>/);
  const bad = lines.filter((l) => l.missing || l.text !== SCRIPT_LINES[l.id].text || l.hidden || firstScript < 0 || l.at > firstScript)
    .map((l) => JSON.stringify(l));
  if (!frame || /\shidden/.test(frame[0])) bad.push(`identity-frame: ${frame ? frame[0] : "missing"}`);
  check("raw HTML: T-01, T-02, T-03 and T-04 appear verbatim (story-data.js SCRIPT_LINES), not hidden, before the first <script>",
    "11.2, 22.4, 38.6", bad.length === 0, bad.join("; "));

  const scripts = [...live.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((m) => ({ attrs: m[1].trim(), body: m[2].trim() }));
  let map = null;
  try { map = scripts[1] ? JSON.parse(scripts[1].body) : null; } catch { map = "unparsable"; }
  check(`raw HTML: scripts are exactly config.js, then the import map {"imports":{"three":"/static/vendor/three/three.module.js"}}, then the bootstrap.js module`,
    "2.5, 28.4, 62.16",
    scripts.length === 3 && scripts[0].attrs === 'src="/static/config.js"' && scripts[0].body === "" &&
    scripts[1].attrs === 'type="importmap"' && JSON.stringify(map) === JSON.stringify(IMPORT_MAP) &&
    scripts[2].attrs === 'type="module" src="/static/bootstrap.js"' && scripts[2].body === "",
    JSON.stringify(scripts.map((s) => s.attrs)) + " map=" + JSON.stringify(map));

  const oldRefs = live.match(/scene\.js|sound\.js|scene\.css/g) || [];
  const deskIds = ["desk-scene", 'id="arrival"', 'id="guestbook"', 'id="bell"', 'id="silence"', 'id="carbon"', 'class="atmosphere"'];
  const missingDesk = deskIds.filter((s) => !template.includes(s));
  check("raw HTML: scene.js, sound.js and scene.css are not loaded; <template id=\"fallback-desk\"> holds the old 2D desk markup and no script",
    "2.5, 42.5", oldRefs.length === 0 && template.length > 0 && missingDesk.length === 0 && !/<script\b/i.test(template),
    `old refs=${JSON.stringify(oldRefs)} template=${template.length} chars, missing=${JSON.stringify(missingDesk)}`);

  const nav = (live.match(/<nav\b|<a\b|<form\b|type="password"|\srequired(\s|=|>)|<iframe\b/gi) || []);
  check("raw HTML: no navigation, links, forms, sign-in or required field on the page", "11.2",
    nav.length === 0, JSON.stringify(nav));
}

// JavaScript disabled: the Identity_Frame and T-04 still show (Requirement 38.6).
// requestAnimationFrame never fires here, so the harness's goto()/settle() is not used.
async function noScriptScenario(cdp, desk, shots) {
  const page = await openPage(cdp, { width: 1280, audioCounter: false });
  try {
    await page.setViewport(1280, 720);
    await page.send("Emulation.setScriptExecutionDisabled", { value: true });
    const loaded = new Promise((r) => page.loadWaiters.push(r));
    await page.send("Page.navigate", { url: desk.origin + "/" });
    await Promise.race([loaded, sleep(10000).then(() => { throw new Error("load timeout with JavaScript disabled"); })]);
    await sleep(200);
    const rows = await page.eval(IDENTITY_PROBE);
    const scriptsLoaded = page.requests.filter((r) => /\.m?js(\?|$)/.test(new URL(r.url).pathname)).map((r) => r.url);
    await shoot(page, path.join(shots, "identity-noscript-1280x720.png"));
    const bad = identityProblems(rows);
    check("JavaScript disabled: T-01–T-03 and T-04 are on screen with their exact text, and no script file was requested",
      "11.2, 38.6, 38.8", bad.length === 0 && scriptsLoaded.length === 0,
      `${bad.join("; ")} scripts=${JSON.stringify(scriptsLoaded)}`);
  } finally {
    await page.close();
  }
}

async function identityScenario(cdp, desk, shots) {
  const page = await openPage(cdp, { width: 1280 });
  try {
    const log = await captureLog(page);
    await page.setViewport(1280, 720);
    await page.goto(desk.origin + "/");
    await sleep(300);
    await shoot(page, path.join(shots, "identity-1280x720.png"));

    const rows = await page.eval(IDENTITY_PROBE);
    const paint = await page.eval(`(async () => {
      const fcp = performance.getEntriesByName("first-contentful-paint")[0];
      const lcp = await new Promise((resolve) => {
        let last = null;
        try {
          new PerformanceObserver((list) => { const e = list.getEntries(); last = e[e.length - 1]; })
            .observe({ type: "largest-contentful-paint", buffered: true });
        } catch (e) {}
        setTimeout(() => resolve(last), 150);
      });
      return { fcp: fcp ? Math.round(fcp.startTime) : null, lcp: lcp ? Math.round(lcp.startTime) : null,
        lcpElement: lcp && lcp.element ? (lcp.element.id || lcp.element.tagName) : null };
    })()`);
    const bad = identityProblems(rows);
    check(`the Identity_Frame is on screen with exact T-01–T-04 text; first paint ${paint.fcp} ms, largest paint ${paint.lcp} ms (${paint.lcpElement}), both within 1 s`,
      "11.2, 38.5, 38.6, 58.1", bad.length === 0 && paint.fcp !== null && paint.fcp <= 1000 && (paint.lcp === null || paint.lcp <= 1000),
      `${bad.join("; ")} ${JSON.stringify(paint)}`);

    // T-04: a native button; while the room loads it is disabled with an in-world cue
    // (Requirement 38.8); once bootstrap.js enables it the cue is gone.
    const enter = await page.eval(`(() => { ${PROBE_HELPERS}
      return { disabled: $("#enter").disabled, cue: visible($("#enter-cue")) ? $("#enter-cue").textContent.trim() : null,
        describedBy: $("#enter").getAttribute("aria-describedby") }; })()`);
    check(`T-04 #enter: ${enter.disabled ? `disabled while the room loads, with the in-world cue "${enter.cue}"` : "enabled, loading cue hidden"}`,
      "11.2, 38.8", enter.disabled ? !!enter.cue && enter.describedBy === "enter-cue" : enter.cue === null, JSON.stringify(enter));

    // Controls: native, labelled, with Chrome's computed names and roles.
    const problems = [];
    for (const c of CONTROLS) {
      const dom = await page.eval(`(() => { ${PROBE_HELPERS} const el = $(${JSON.stringify(c.sel)});
        return el && { tag: el.tagName, type: el.type || null, visible: visible(el), required: el.required || el.getAttribute("aria-required") === "true" }; })()`);
      const ax = await axInfo(page, c.sel);
      const p = [];
      if (!dom) p.push("missing");
      else {
        if (dom.tag !== c.tag || (c.type && dom.type !== c.type)) p.push(`element ${dom.tag}[${dom.type}]`);
        if (!dom.visible) p.push("not visible");
        if (dom.required) p.push("required");
      }
      if (!ax || ax.role !== c.role) p.push(`role ${ax && ax.role}`);
      if (!ax || ax.name !== c.name) p.push(`name ${JSON.stringify(ax && ax.name)}`);
      if (c.checked && (!ax || String(ax.props.checked) !== c.checked)) p.push(`checked ${ax && ax.props.checked}`);
      if (p.length) problems.push(`${c.sel}: ${p.join(", ")}`);
    }
    const presets = await page.eval(`[...document.querySelectorAll("#set-graphics option")].map((o) => o.value).concat(document.getElementById("set-graphics").value)`);
    const volume = await page.eval(`(() => { const v = document.getElementById("set-volume"); return [v.min, v.max, v.value]; })()`);
    // Mobile optimisation pass 1: Auto (the default) joins the three presets; BALANCED is labelled "Medium".
    if (JSON.stringify(presets.slice(0, 4)) !== JSON.stringify(["AUTO", "LOW", "BALANCED", "HIGH"]) || presets[4] !== "AUTO") {
      problems.push(`#set-graphics options ${JSON.stringify(presets)}`);
    }
    if (volume[0] !== "0" || volume[1] !== "100") problems.push(`#set-volume range ${JSON.stringify(volume)}`);
    check("controls are native and named: Sound switch (on), master Volume, Subtitles switch (on), Reduced effects switch (off), Graphics AUTO/LOW/BALANCED/HIGH, Technical information, guest name",
      "11.2, 25.6, 36.2, 38.1, 40.1", problems.length === 0, problems.join("; "));

    // Optional guest name, prefilled "Kiro", with the demo-server note beside it.
    const nameAx = await axInfo(page, "#guest-name-input");
    const name = await page.eval(`(() => { const i = document.getElementById("guest-name-input");
      return { value: i.value, required: i.required, inIdentity: !!i.closest("#identity-frame"), notes: i.getAttribute("aria-describedby") }; })()`);
    check(`guest name: optional, prefilled "Kiro", described as "${nameAx && nameAx.description}"`, "13.2, 44.3, 11.2",
      name.value === "Kiro" && !name.required && name.inIdentity && nameAx && /saved on the demo server/i.test(nameAx.description || "") &&
      /optional/i.test(nameAx.description || ""), JSON.stringify({ name, nameAx }));

    // Containers, canvas, live region and the Connection_Status.
    const shell = await page.eval(`(() => { ${PROBE_HELPERS}
      const missing = ${JSON.stringify(CONTAINERS)}.filter((s) => !$(s));
      const live = $("#live"), canvas = $("#scene"), backdrop = $("#backdrop"), status = $("#connection-status");
      const catching = [backdrop, ...backdrop.querySelectorAll("*")].filter((el) => getComputedStyle(el).pointerEvents !== "none").map(describe);
      const enter = $("#enter").getBoundingClientRect();
      const hit = document.elementFromPoint(enter.left + enter.width / 2, enter.top + enter.height / 2);
      const story = status.closest("#identity-frame, #guide, #subtitles, #captions, #accessible-layer, #case-report");
      const template = $("#fallback-desk");
      return {
        missing,
        live: live && [live.getAttribute("role"), live.getAttribute("aria-live")],
        canvas: canvas && [canvas.tagName, canvas.getAttribute("aria-hidden"), canvas.getAttribute("tabindex")],
        backdrop: backdrop.getAttribute("aria-hidden"), catching: catching.slice(0, 4), hit: describe(hit),
        status: { role: status.getAttribute("role"), state: status.dataset.state, shown: visible(status), story: story ? describe(story) : null,
          tag: status.querySelector(".sys-tag").textContent, text: $("#connection-text").textContent,
          face: getComputedStyle($("#connection-text")).fontFamily, storyFace: getComputedStyle($("#tagline")).fontFamily },
        template: template && template.tagName === "TEMPLATE" && !!template.content.querySelector("main.desk-scene"),
        inertIds: ["bell", "guestbook", "check-in", "guest-name"].filter((id) => document.getElementById(id)),
        fallbackHidden: $("#fallback-root").hidden, caseHidden: $("#case-report").hidden,
      };
    })()`);
    check("containers present: live region, Accessible_Layer, Subtitles, Captions, Objective, Hint, Case_Report, Fallback_Scene mount and label, Connection_Status",
      "25.6, 40.1, 41.2", shell.missing.length === 0 && JSON.stringify(shell.live) === JSON.stringify(["status", "polite"]) &&
      shell.fallbackHidden && shell.caseHidden && shell.template && shell.inertIds.length === 0,
      JSON.stringify({ missing: shell.missing, live: shell.live, template: shell.template, inertIds: shell.inertIds }));
    check(`the <canvas> is aria-hidden and out of the tab order; the backdrop is aria-hidden and lets pointer input through to T-04 (hit ${shell.hit})`,
      "40.1, 25.2", shell.canvas && shell.canvas[0] === "CANVAS" && shell.canvas[1] === "true" && shell.canvas[2] === null &&
      shell.backdrop === "true" && shell.catching.length === 0 && shell.hit.startsWith("button#enter"),
      JSON.stringify(shell));
    const st = shell.status;
    const statusText = st.state === "ready" || !st.shown ? "ready (hidden)" : st.text;
    check(`Connection_Status is a role=status system message outside the story text, marked as the real server connection, in a monospace face (now: ${statusText})`,
      "62.9, 62.10", st.role === "status" && st.story === null && /real server connection/i.test(st.tag) && /not part of the story/i.test(st.tag) &&
      /monospace/.test(st.face) && st.face !== st.storyFace && (st.state === "ready" || !st.shown || st.text === CONNECTING_TEXT || st.state === "failed"),
      JSON.stringify(st));

    // The import map resolves the bare "three" specifier to the vendored file.
    const three = await page.eval(`import("three").then((m) => ({ ok: true, revision: m.REVISION })).catch((e) => ({ ok: false, error: String(e) }))`);
    check(`import("three") resolves through the import map to the vendored Three.js (REVISION ${three.revision})`, "28.4, 2.7",
      three.ok && three.revision === THREE_REVISION, JSON.stringify(three));

    // Load the CSS backdrop moves (rain and fog animate) unless reduced motion asks otherwise.
    const anims = await page.eval(`[...new Set(document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName))]`);
    check(`the backdrop rain and fog animate in CSS (${anims.join(", ")})`, "38.6",
      ["rain-far", "rain-near", "fog-drift"].every((n) => anims.includes(n)), JSON.stringify(anims));

    // Technical information: native <details>, at most 80 words, the Requirement 11.5
    // statements, and nothing that names the injected failure (22.7).
    await page.click("#tech-info-toggle");
    await page.waitFor(`document.getElementById("tech-info").open`, 2000, "technical panel open");
    await sleep(100);
    await shoot(page, path.join(shots, "identity-tech-info-1280x720.png"));
    const tech = await page.eval(`(() => { ${PROBE_HELPERS}
      const panel = $("#tech-info .tech-panel"); const r = panel.getBoundingClientRect();
      return { visible: visible($("#tech-info-text")), inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        text: panel.textContent.trim().replace(/\\s+/g, " ") }; })()`);
    const techAx = await axInfo(page, "#tech-info-toggle");
    const missingStatements = TECH_MUST.filter(([re]) => !re.test(tech.text)).map(([, what]) => what);
    const spoiler = tech.text.match(TECH_SPOILERS);
    const n = words(tech.text).length;
    check(`technical panel opens (expanded=${techAx && techAx.props.expanded}), ${n} words (at most 80), states Requirement 11.5, names no injected failure`,
      "11.2, 11.5, 22.7", tech.visible && tech.inside && techAx && techAx.props.expanded === true && n <= 80 &&
      missingStatements.length === 0 && !spoiler,
      `missing=${JSON.stringify(missingStatements)} spoiler=${spoiler && spoiler[0]} ${JSON.stringify(tech)}`);
    await page.click("#tech-info-toggle");

    const ac = await page.eval(`window.__acCount`);
    check("no AudioContext created by loading the page or opening the technical panel", "11.3", ac === 0, `AudioContexts=${ac}`);

    await layoutChecks(page, "1280 x 720");

    const notOk = page.responses.filter((r) => r.url.startsWith(desk.origin) && r.status !== 200).map((r) => `${r.status} ${r.url}`);
    const oldFiles = page.requests.filter((r) => /\/static\/(scene\.js|sound\.js|scene\.css)$/.test(r.url)).map((r) => r.url);
    const loadedBoot = page.requests.some((r) => r.url === desk.origin + "/static/bootstrap.js") &&
      page.requests.some((r) => r.url === desk.origin + "/static/config.js");
    check("the 3D shell loads config.js and bootstrap.js, not scene.js, sound.js or scene.css", "2.5",
      loadedBoot && oldFiles.length === 0, `bootstrap+config=${loadedBoot} old=${JSON.stringify(oldFiles)}`);
    check("no console errors or warnings, uncaught exceptions, failed loads or non-200 responses on / (1280 x 720)", "47.3",
      log.length === 0 && page.consoleErrors.length === 0 && page.exceptions.length === 0 && page.failures.length === 0 && notOk.length === 0,
      JSON.stringify({ log, console: page.consoleErrors, exceptions: page.exceptions, failures: page.failures, notOk }));
  } finally {
    await page.close();
  }
}

// 360 x 640 portrait (Requirement 42.3): nothing off to the side, every control
// reachable, the Identity_Frame on screen.
async function mobileScenario(cdp, desk, shots) {
  const page = await openPage(cdp, { width: 360 });
  try {
    const log = await captureLog(page);
    await page.setViewport(360, 640);
    await page.goto(desk.origin + "/");
    await sleep(300);
    await shoot(page, path.join(shots, "identity-360x640.png"));
    const bad = identityProblems(await page.eval(IDENTITY_PROBE));
    // On phones the settings sit behind the gear button (bottom right): it must be on screen and at least 44 px,
    // and once opened every control must be reachable inside the first screen.
    const gear = await page.eval(`(() => { const r = document.getElementById("settings-toggle").getBoundingClientRect();
      return { w: r.width, h: r.height, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, shown: r.width > 0 }; })()`);
    await layoutChecks(page, "360 x 640, settings closed");
    await page.click("#settings-toggle");
    await page.waitFor(`document.getElementById("controls-panel").dataset.open === "1"`, 2000, "settings panel open");
    await sleep(100);
    await shoot(page, path.join(shots, "identity-settings-360x640.png"));
    const fit = await page.eval(`(() => { ${PROBE_HELPERS}
      return ${JSON.stringify(CONTROLS.filter((c) => c.sel !== "#enter" && c.sel !== "#guest-name-input").map((c) => c.sel))}.filter((s) => {
        const el = $(s); if (!el) return true; const r = el.getBoundingClientRect();
        return !visible(el) || r.top < 0 || r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5; }); })()`);
    check("360 x 640: T-01–T-04 on screen; the gear is on screen and 44 px; with the gear open every control is inside the first screen", "42.3, 11.2",
      bad.length === 0 && gear.shown && gear.inside && gear.w >= 44 && gear.h >= 44 && fit.length === 0,
      `${bad.join("; ")} gear=${JSON.stringify(gear)} outside the screen: ${JSON.stringify(fit)}`);
    await layoutChecks(page, "360 x 640, settings open");

    await page.click("#tech-info-toggle");
    await page.waitFor(`document.getElementById("tech-info").open`, 2000, "technical panel open");
    await sleep(100);
    await shoot(page, path.join(shots, "identity-tech-info-360x640.png"));
    const panel = await page.eval(`(() => { const r = document.querySelector("#tech-info .tech-panel").getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, W: innerWidth, H: innerHeight }; })()`);
    check("360 x 640: the open technical panel fits inside the viewport", "11.5, 42.3",
      panel.left >= 0 && panel.top >= 0 && panel.right <= panel.W && panel.bottom <= panel.H, JSON.stringify(panel));
    await page.click("#tech-info-toggle");
    await page.click("#settings-toggle");

    check("no console errors, exceptions or failed loads on / (360 x 640)", "47.3",
      log.length === 0 && page.consoleErrors.length === 0 && page.exceptions.length === 0 && page.failures.length === 0,
      JSON.stringify({ log, console: page.consoleErrors, exceptions: page.exceptions, failures: page.failures }));
  } finally {
    await page.close();
  }
}

// Ported from check_scene.mjs reducedMotionScenario [12.4, 14.11].
async function reducedMotionScenario(cdp, desk) {
  const page = await openPage(cdp, { width: 1280, reducedMotion: true });
  try {
    await page.goto(desk.origin + "/");
    // bootstrap.js fades the backdrop (<= 0.3 s under reduced motion) and enables T-04 on the first frame: let those settle.
    await page.waitFor(`document.body.dataset.phase !== "identity"`, 15000, "bootstrap phase change");
    await sleep(900);
    const running = await page.eval(`document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.transitionProperty || "?")`);
    const layers = await page.eval(`(() => {
      return [".rain--far", ".rain--near", ".fog--a", ".fog--b", ".glow--window"].map((s) => {
        const el = document.querySelector(s); const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        return { s, shown: r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility === "visible" && parseFloat(cs.opacity) > 0 };
      });
    })()`);
    const rows = await page.eval(IDENTITY_PROBE);
    check("prefers-reduced-motion: no running animations; rain, fog and the lamp glow still shown; titles shown", "40.6, 38.6",
      running.length === 0 && layers.every((l) => l.shown) && identityProblems(rows).length === 0,
      `running=${JSON.stringify(running)} layers=${JSON.stringify(layers)}`);
  } finally {
    await page.close();
  }
}

// Ported from check_scene.mjs noWebAudioScenario [14.10]: without Web Audio the
// page still loads cleanly and the Sound control stays (Requirement 36.7).
async function noWebAudioScenario(cdp, desk) {
  const page = await openPage(cdp, { width: 1280, noWebAudio: true, audioCounter: false });
  try {
    await page.goto(desk.origin + "/");
    await sleep(200);
    const t = await page.eval(`(() => { ${PROBE_HELPERS} return { ac: typeof window.AudioContext, sound: visible($("#set-sound")) }; })()`);
    const rows = await page.eval(IDENTITY_PROBE);
    check("no Web Audio: no exceptions, the Identity_Frame and the Sound control are shown", "36.7",
      t.ac !== "function" && t.sound && page.exceptions.length === 0 && identityProblems(rows).length === 0,
      `${JSON.stringify(t)} exceptions=${JSON.stringify(page.exceptions)}`);
  } finally {
    await page.close();
  }
}

// Task 8.5: renderer3d.js through the import map; states A, B and C at BALANCED.
async function renderer3dScenario(cdp, desk, shots) {
  const name = "renderer3d.js: states A, B, C render at BALANCED with a shadow-casting light, no WebGL or console errors";
  if (!fs.existsSync(path.join(STATIC_DIR, "renderer3d.js"))) {
    skip(name, "25.2, 28.1, 29.1, 29.2", "static/renderer3d.js not yet created");
    return;
  }
  const page = await openPage(cdp, { width: 1280 });
  try {
    const log = await captureLog(page);
    await page.setViewport(1280, 720);
    await page.goto(desk.origin + "/");
    const webgl = await page.eval(`!!document.createElement("canvas").getContext("webgl2")`);
    if (!webgl) {
      skip(name, "25.2, 28.1, 29.1, 29.2", "no WebGL2 context in this Chrome");
      return;
    }
    const frames = `const frames = (n) => new Promise((res) => { let i = 0; (function f() { if (++i >= n) res(); else requestAnimationFrame(f); })(); });`;
    const first = await page.eval(`(async () => { ${frames}
      window.__errs = [];
      for (const k of ["error", "warn"]) { const o = console[k].bind(console); console[k] = (...a) => { window.__errs.push(k + ": " + a.map(String).join(" ")); o(...a); }; }
      const canvas = document.createElement("canvas");
      canvas.id = "renderer3d-check";
      Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", zIndex: "99999" });
      document.body.appendChild(canvas);
      const { createRenderer } = await import("/static/renderer3d.js");
      const r = createRenderer(canvas, "BALANCED");
      window.__r3 = r;
      const ff = new Promise((res) => r.on("firstFrame", res));
      r.start();
      const firstFrame = await ff;
      const readyOk = await Promise.race([r.ready, new Promise((res) => setTimeout(() => res("timeout"), 60000))]);
      await frames(4);
      return { firstFrame, readyOk };
    })()`);
    const states = {};
    for (const s of ["A", "B", "C"]) {
      await page.eval(`(async () => { ${frames}
        const r = window.__r3;
        if (${JSON.stringify(s)} === "A") { r.setEnabledInteractions(["SELECT_SLIP", "SKIP_RECORDING"]); }
        await r.setLightingState(${JSON.stringify(s)}, { durationMs: 0 });
        await frames(6);
      })()`);
      await shoot(page, path.join(shots, `renderer3d-state-${s}-1280x720.png`));
      states[s] = await page.eval(`(() => { const rep = window.__r3.sceneReport(); return { calls: rep.info.calls, triangles: rep.info.triangles, state: rep.lightingState }; })()`);
    }
    const out = await page.eval(`(() => { const r = window.__r3; const rep = r.sceneReport();
      const gl = r.renderer.getContext();
      const hit = rep.hits.find((h) => h.active && h.center);
      return { rep, glError: gl.getError(), errs: window.__errs, picked: hit ? r.pick(hit.center[0], hit.center[1]) : null, expected: hit ? hit.event : null,
        miss: r.pick(2, 2) }; })()`);
    const rep = out.rep;
    const shadowCasters = rep.lights.filter((l) => l.castShadow);
    const problems = [];
    if (first.readyOk !== true) problems.push(`ready=${first.readyOk}`);
    if (shadowCasters.length < 1) problems.push("no shadow-casting light");
    if (!shadowCasters.some((l) => l.shadowMapSize[0] === 1024)) problems.push("lamp shadow map is not 1024");
    if (rep.pixelRatio > 1.5) problems.push(`pixel ratio ${rep.pixelRatio} above the BALANCED cap`);
    if (out.glError !== 0) problems.push(`gl.getError()=${out.glError}`);
    if (out.errs.length) problems.push(`console: ${out.errs.slice(0, 3).join(" | ")}`);
    if (page.exceptions.length) problems.push(`exceptions: ${JSON.stringify(page.exceptions)}`);
    if (log.length) problems.push(`log: ${log.slice(0, 3).join(" | ")}`);
    if (!Object.values(states).every((s) => s.triangles > 0 && s.calls > 0)) problems.push(`empty frame ${JSON.stringify(states)}`);
    if (!out.expected || out.picked !== out.expected || out.miss !== null) problems.push(`pick ${out.picked} expected ${out.expected}, miss ${out.miss}`);
    if (rep.hits.some((h) => h.active && h.effectivePx && (h.effectivePx[0] < 44 || h.effectivePx[1] < 44))) problems.push("a hit region is below 44 x 44 px");
    check(name, "25.2, 28.1, 29.1, 29.2, 29.3, 38.4", problems.length === 0, problems.join("; "));
    console.log(`  renderer3d: first frame ${Math.round(first.firstFrame.ms)} ms (${first.firstFrame.drawCalls} calls, ${first.firstFrame.triangles} triangles); ` +
      `per state calls/triangles ${JSON.stringify(states)}; lights ${JSON.stringify(rep.lights.map((l) => [l.name, l.type, l.castShadow, l.shadowMapSize]))}; ` +
      `pixelRatio ${rep.pixelRatio}; info ${JSON.stringify(rep.info)}; hits ${JSON.stringify(rep.hits.map((h) => [h.event, h.active, h.px, h.effectivePx]))}`);
    console.log(`  renderer3d screenshots: ${["A", "B", "C"].map((s) => path.join(shots, `renderer3d-state-${s}-1280x720.png`)).join(", ")}`);
  } finally {
    await page.close();
  }
}

// Task 8.7: bootstrap.js. Real server up, backend down, and no WebGL.
async function bootstrapScenario(cdp, desk, shots) {
  const reqs = "11.1, 38.6, 38.7, 38.9, 41.1, 62.4, 62.8";
  const boot = (page) => page.eval(`(() => { const b = window.__bhootBoot; return b && { mode: b.mode, firstFrameMs: b.firstFrameMs, preset: b.preset, ready: b.connection.isReady() }; })()`);
  const ui = (page) => page.eval(`(() => { const $ = (s) => document.querySelector(s); const bs = $("#connection-status");
    return { phase: document.body.dataset.phase, enterDisabled: $("#enter").disabled, cueHidden: $("#enter-cue").hidden,
      state: bs.dataset.state, text: $("#connection-text").textContent, title: $("#title").textContent,
      backdropOpacity: parseFloat(getComputedStyle($("#backdrop")).opacity), titleOpacity: parseFloat(getComputedStyle($("#title")).opacity),
      fallbackLabel: $("#fallback-label") && !$("#fallback-root").hidden ? $("#fallback-label").textContent : null }; })()`);

  // 1. Server up: the live room draws, backdrop fades, ENTER enables, connection reads ready.
  let page = await openPage(cdp, { width: 1280 });
  try {
    const log = await captureLog(page);
    await page.setViewport(1280, 720);
    await page.goto(desk.origin + "/?qa=1");
    const webgl = await page.eval(`!!document.createElement("canvas").getContext("webgl2")`);
    if (!webgl) { skip("bootstrap.js: live room", reqs, "no WebGL2 context in this Chrome"); }
    else {
      await page.waitFor(`window.__bhootBoot && window.__bhootBoot.firstFrameMs !== null`, 15000, "first 3D frame");
      await page.waitFor(`document.body.dataset.phase === "room"`, 3000, "phase room");
      await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 8000, "connection ready");
      await sleep(1600); // let the dolly move and the backdrop fade finish
      const b = await boot(page);
      const u = await ui(page);
      const problems = [];
      if (b.mode !== "3d") problems.push(`mode ${b.mode}`);
      if (b.firstFrameMs > 5000) problems.push(`first frame ${b.firstFrameMs} ms > 5000`);
      if (u.enterDisabled || !u.cueHidden) problems.push("ENTER not enabled after the first frame");
      if (!(u.backdropOpacity < 0.05)) problems.push(`backdrop opacity ${u.backdropOpacity}`);
      if (u.title !== "BHOOTTRACE" || u.titleOpacity < 0.9) problems.push("titles not visible");
      if (!b.ready) problems.push("connection not ready after a real 200");
      if (log.length || page.exceptions.length) problems.push(`log ${JSON.stringify(log.slice(0, 2))} ${JSON.stringify(page.exceptions)}`);
      const pose = await page.eval(`window.__bhootBoot.renderer.camera.position.toArray()`);
      await sleep(1500);
      const pose2 = await page.eval(`window.__bhootBoot.renderer.camera.position.toArray()`);
      if (!pose.some((v, i) => Math.abs(v - pose2[i]) > 1e-4)) problems.push("OPENING dolly is not moving the camera");
      // Task 10.7: ENTER wires the story, so the titles give way (phase "play") and the director leaves LOADING.
      const enterWired = await page.eval(`(async () => { document.getElementById("enter").click(); await new Promise((r) => setTimeout(r, 1500)); return document.body.dataset.phase + "/" + (window.__bhoot && window.__bhoot.state); })()`);
      if (!/^play\/(ARRIVAL|WARNING|CHECK_IN_READY)$/.test(enterWired)) problems.push(`ENTER led to ${enterWired}, not play/ARRIVAL..`);
      check(`bootstrap.js: first 3D frame ${b.firstFrameMs} ms, backdrop faded behind T-01–T-03, ENTER enabled, dolly moving, connection ready (${b.preset})`, reqs, problems.length === 0, problems.join("; "));
      await shoot(page, path.join(shots, "bootstrap-title-over-live-room-1280x720.png"));
      console.log(`  bootstrap screenshot: ${path.join(shots, "bootstrap-title-over-live-room-1280x720.png")}`);
    }
  } finally { await page.close(); }

  // 2. Backend down: Connection_Status stays honest and never claims ready.
  page = await openPage(cdp, { width: 1280, initScripts: [`(() => { const f = window.fetch.bind(window); window.fetch = (u, ...a) => String(u).includes("/api/") ? Promise.reject(new TypeError("backend down (check)")) : f(u, ...a); })();`] });
  try {
    await page.setViewport(1280, 720);
    await page.goto(desk.origin + "/?qa=1");
    await sleep(1500);
    const u = await ui(page);
    const b = await boot(page);
    const problems = [];
    if (u.state !== "connecting" || !u.text.startsWith("Connecting to the guesthouse server")) problems.push(`status ${u.state} "${u.text}"`);
    if (b && b.ready) problems.push("claims ready with the backend down");
    check(`backend down: Connection_Status reads "${u.text.slice(0, 60)}…" (${u.state}), never ready; the room still draws (${b && b.mode})`, reqs, problems.length === 0, problems.join("; "));
  } finally { await page.close(); }

  // 3. No WebGL: labelled Fallback_Scene, ENTER enabled, connection still started.
  page = await openPage(cdp, { width: 1280, initScripts: [`(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/i.test(t) ? null : g.call(this, t, ...a); }; })();`] });
  try {
    await page.setViewport(1280, 720);
    await page.goto(desk.origin + "/?qa=1");
    await page.waitFor(`document.body.dataset.phase === "fallback"`, 8000, "phase fallback");
    await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 8000, "connection ready");
    const u = await ui(page);
    const b = await boot(page);
    const problems = [];
    if (u.fallbackLabel !== "WebGL is unavailable — this is a 2D fallback, not real-time 3D") problems.push(`label ${JSON.stringify(u.fallbackLabel)}`);
    if (b.mode !== "fallback" || u.enterDisabled) problems.push(`mode ${b.mode}, enter disabled ${u.enterDisabled}`);
    check("no WebGL: the labelled Fallback_Scene is mounted (body[data-phase=fallback]), titles stay, ENTER enabled", reqs, problems.length === 0, problems.join("; "));
    await shoot(page, path.join(shots, "bootstrap-fallback-1280x720.png"));
  } finally { await page.close(); }
}

// ---------------------------------------------------------------------------
// Task 10.7: the whole story in a real browser, title to CASE_COMPLETE, on a throwaway
// Desk_Server. Branch 4A (unsafe retry) and 4B (investigate first), driven only through the
// Accessible_Layer buttons, one canvas pick and the visible Skip control; every assertion reads
// window.__bhoot (?qa=1) or the Desk_Server's own API.

const PATH_4A = ["READY", "ARRIVAL", "WARNING", "CHECK_IN_READY", "CHECK_IN_PENDING", "ACKNOWLEDGEMENT_LOST", "RETRY_DECISION",
  "UNSAFE_RETRY_PENDING", "DUPLICATE_CONFIRMED", "APPARITION_MANIFESTED", "BHOOT_VISION_READY", "REALITY_REVEAL",
  "ROOT_CAUSE_DISCOVERED", "REPAIR_DECISION", "SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING", "REPAIR_VERIFIED",
  "EXORCISM", "CASE_COMPLETE"];
const PATH_4B = [...PATH_4A.slice(0, 7), "CARBON_EVIDENCE", "RECONSTRUCTION_READY", ...PATH_4A.slice(7)];
const CHOICES = { // state -> the interaction the player takes
  "4A": { RETRY_DECISION: "CHOOSE_NEW_SLIP", REPAIR_DECISION: "CHOOSE_REUSE_SLIP" },
  "4B": { RETRY_DECISION: "CHOOSE_CARBON", REPAIR_DECISION: "CHOOSE_REUSE_SLIP" },
};
const BEATS = { // state -> [screenshot name, ms to wait (not skipping) before the shot]
  ACKNOWLEDGEMENT_LOST: ["silent-bell", 1800], APPARITION_MANIFESTED: ["apparition", 1700], REALITY_REVEAL: ["bhoot-vision", 2500],
  EXORCISM: ["dissolve", 2200],
};
const storyOrigins = []; // throwaway Desk_Servers started by the story scenarios (for the request check)
const ENDING_CUES = ["S-CLEAR", "A-MORN", "V-D11", "V-D12"];
const NOT_ENDING_STATES = ["EXORCISM", "CASE_COMPLETE"];

const STORY_SNAPSHOT = `(() => {
  const b = window.__bhoot;
  if (!b) return null;
  const buttons = [...document.querySelectorAll("#accessible-layer button[data-event]")].map((n) => ({
    event: n.dataset.event, kind: n.dataset.kind, label: n.textContent, enabled: n.getAttribute("aria-disabled") !== "true" }));
  const tour = document.querySelector("#vision-layer .bv-quicktour");
  const skip = document.getElementById("skip-presentation");
  return { state: b.state, buttons, quickTour: !!tour && !tour.hidden && !tour.disabled && tour.getClientRects().length > 0,
    paced: !!(b.context && b.context.settings && b.context.settings.playerPaced), skipVisible: !!skip && !skip.hidden && skip.getClientRects().length > 0,
    reportVisible: !document.getElementById("case-report").hidden, phase: document.body.dataset.phase,
    held: b.effectsLog.some((e) => e.effect === "heldBell"),
    moving: !!(window.__bhootBoot && window.__bhootBoot.cameraDirector && window.__bhootBoot.cameraDirector.moving) };
})()`;

// Screen position of the hit target for an interaction, from the live scene.
const hitCentre = (event) => `(() => {
  const r = window.__bhootBoot.renderer;
  const obj = r.interactiveObjects().find((o) => o.userData.interaction === ${JSON.stringify(event)});
  if (!obj) return null;
  const v = obj.getWorldPosition(new obj.position.constructor());
  v.project(r.camera);
  const rect = document.getElementById("scene").getBoundingClientRect();
  return { x: rect.left + (v.x + 1) / 2 * rect.width, y: rect.top + (1 - v.y) / 2 * rect.height };
})()`;

// The cause challenge (BHOOT_VISION_READY): 4A points at the bell first (wrong), then the second slip;
// 4B points at the second slip. The lens button must stay disabled until then. Returns true if it clicked.
async function causeStep(page, s, branch, notes) {
  if (s.state !== "BHOOT_VISION_READY") return false;
  const lens = s.buttons.find((b) => b.event === "ACTIVATE_LENS");
  if (lens && !lens.enabled) notes.lensLocked = true;
  if (lens && lens.enabled && !notes.identifiedSeen) notes.lensOpenBeforeCause = true;
  if (!s.buttons.some((b) => b.event === "CHOOSE_CAUSE_SECOND_SLIP" && b.enabled)) return false;
  notes.causeButtons = s.buttons.filter((b) => b.event.startsWith("CHOOSE_CAUSE_")).length;
  let event = "CHOOSE_CAUSE_SECOND_SLIP";
  if (branch === "4A" && !notes.wrongTried) { notes.wrongTried = true; event = "CHOOSE_CAUSE_BELL"; }
  else notes.identifiedSeen = true;
  if (notes.realCause && event === "CHOOSE_CAUSE_SECOND_SLIP" && !notes.causeTried) { // a real mouse click on the object, not the button
    if (s.moving) { await sleep(150); return true; }
    const at = await page.eval(hitCentre(event));
    notes.causeTried = true;
    if (at) {
      const before = await page.eval(`window.__dlog.length`);
      await page.mouseClickAt(at);
      await sleep(500);
      notes.causeDispatches = await page.eval(`window.__dlog.slice(${before})`);
      notes.causeIdentified = await page.eval(`window.__bhoot.records.filter((r) => r.name === "CAUSE_IDENTIFIED").length`);
      if (notes.causeDispatches.length > 0) return true;
    }
  }
  await page.click(`#accessible-layer [data-event="${event}"]`);
  await sleep(60);
  return true;
}
// Player-paced steps shared by the 3D and fallback drivers: press "Got it" on a key clue (the Accessible_Layer's
// skip-line button), and take Bhoot Vision's "Quick tour" when the lens offers it. Returns true if it clicked.
async function pacedStep(page, s) {
  if (s.buttons.some((b) => b.kind === "skip-line" && b.enabled && /^got it$/i.test(b.label.trim()))) {
    await page.click(`#accessible-layer [data-kind="skip-line"]`);
    await sleep(60);
    return true;
  }
  if (s.quickTour) {
    await page.click("#vision-layer .bv-quicktour");
    await sleep(60);
    return true;
  }
  return false;
}
const CAUSE_RECORDS = `(() => {
  const ev = (name) => window.__bhoot.records.filter((r) => r.type === "story-event" && r.name === name);
  return { rejected: ev("CAUSE_REJECTED").map((r) => r.choice), identified: ev("CAUSE_IDENTIFIED").map((r) => ({ page: r.page, slips: r.slips, receipts: r.receipts })),
    lines: window.__bhoot.records.filter((r) => r.type === "line" && /^C-0/.test(r.id)).map((r) => r.id) };
})()`;
async function playStory(cdp, shots, { branch, skipping = true, guest = "Kiro", canvasPick = false, phonePick = false, realCause = false, deadlineMs = 240000 }) {
  const tag = `${branch}${skipping ? "" : "-unskipped"}`;
  const reqs = "9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21";
  const server = await startServer();
  storyOrigins.push(server.origin);
  const page = await openPage(cdp, { width: 1280 });
  const timings = { states: [], realCause };
  try {
    await page.setViewport(1280, 720);
    await page.goto(server.origin + "/?qa=1");
    await page.waitFor(`!document.getElementById("enter").disabled`, 15000, "ENTER enabled");
    await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 15000, "connection ready");
    await shoot(page, path.join(shots, `story-${tag}-opening.png`));
    await page.eval(`document.getElementById("guest-name-input").value = ${JSON.stringify(guest)}`);
    const t0 = Date.now();
    await page.click("#enter");
    await page.waitFor(`window.__bhoot && window.__bhoot.state !== "LOADING"`, 30000, "story wired");
    await page.eval(`(() => { // every event the views send to the director, to prove one real click sends exactly one
      window.__dlog = [];
      const d = window.__bhoot.director, orig = d.dispatch.bind(d);
      d.dispatch = (e) => { window.__dlog.push(e && e.type); return orig(e); };
    })()`);
    await page.eval(`(() => { // ending visuals or the Clear_Bell before REPAIR_VERIFICATION_PASSED are recorded here
      window.__endingViolations = [];
      const cues = ${JSON.stringify(ENDING_CUES)};
      setInterval(() => {
        const b = window.__bhoot;
        if (!b || b.records.some((r) => r.type === "story-event" && r.name === "REPAIR_VERIFICATION_PASSED")) return;
        const audio = b.audioLog.filter((e) => cues.includes(e.id) && e.op !== "blocked").length;
        const fx = b.effectsLog.filter((e) => e.event === "presentation:exorcism").length;
        if (audio || fx) window.__endingViolations.push({ audio, fx, state: b.state });
      }, 10);
    })()`);

    const shot = new Set();
    let picked = false;
    let last = "";
    const stuck = { state: "", since: Date.now() };
    for (;;) {
      if (Date.now() - t0 > deadlineMs) throw new Error(`story did not finish within ${deadlineMs} ms, at ${last}`);
      const s = await page.eval(STORY_SNAPSHOT);
      if (!s) throw new Error("window.__bhoot disappeared (page reloaded?)");
      if (s.state !== last) {
        timings.states.push([s.state, Date.now() - t0]);
        last = s.state;
        stuck.state = s.state; stuck.since = Date.now();
      }
      if (Date.now() - stuck.since > 60000) throw new Error(`stuck in ${s.state} for 60 s`);
      if (s.state === "ERROR_RECOVERY") throw new Error("ERROR_RECOVERY: " + (await page.eval(`document.getElementById("accessible-layer").innerText.slice(0, 400)`)));
      if (s.state === "CASE_COMPLETE") break;

      if (s.held && !shot.has("held-bell") && s.state !== "EXORCISM" && s.state !== "CASE_COMPLETE") { // the striker rises and does not ring
        shot.add("held-bell");
        await sleep(450);
        await shoot(page, path.join(shots, `story-${tag}-held-bell.png`));
        continue;
      }
      const beat = BEATS[s.state];
      if (beat && !shot.has(beat[0])) {
        shot.add(beat[0]);
        await sleep(beat[1]);
        await shoot(page, path.join(shots, `story-${tag}-${beat[0]}.png`));
        continue;
      }
      if (await causeStep(page, s, branch, timings)) continue;
      if (await pacedStep(page, s)) { timings.paced = s.paced; timings.gotIt = (timings.gotIt ?? 0) + 1; continue; }
      const choice = CHOICES[branch][s.state];
      const offered = s.buttons.filter((b) => b.kind === "interaction" && b.enabled && !["SKIP_RECORDING", "OPEN_LEARN", "REPLAY"].includes(b.event));
      const wanted = choice ? offered.find((b) => b.event === choice) : offered[0];
      if (wanted) {
        if (canvasPick && !picked && wanted.event === "SELECT_SLIP") {
          if (s.moving) { await sleep(150); continue; }
          const at = await page.eval(hitCentre("SELECT_SLIP"));
          picked = true;
          if (at) {
            await page.mouseClickAt(at);
            await page.mouseClickAt(at); // a second click inside 300 ms must not send a second request
            try {
              await page.waitFor(`window.__bhoot.state !== "CHECK_IN_READY"`, 4000, "canvas pick");
              timings.canvasPick = true;
              continue;
            } catch { timings.canvasPick = false; }
          } else timings.canvasPick = false;
        }
        if (phonePick && !timings.phoneTried && wanted.event === "PICK_UP_RECEIVER") { // player-paced: click the telephone itself
          if (s.moving) { await sleep(150); continue; }
          timings.phoneTried = true;
          const at = await page.eval(hitCentre("PICK_UP_RECEIVER"));
          if (at) {
            const before = await page.eval(`window.__dlog.length`);
            await page.mouseClickAt(at);
            try {
              await page.waitFor(`window.__bhoot.state !== "ARRIVAL"`, 4000, "telephone pick");
              timings.phoneDispatches = await page.eval(`window.__dlog.slice(${before})`);
              timings.phonePick = true;
              continue;
            } catch { timings.phonePick = false; }
          } else timings.phonePick = false;
        }
        await page.click(`#accessible-layer [data-event="${wanted.event}"]`);
        await sleep(60);
        continue;
      }
      if (s.paced && s.state === "WARNING") { await sleep(150); continue; } // player-paced: read D-01, then press "Got it" on D-02
      if (skipping) {
        if (s.buttons.some((b) => b.event === "SKIP_RECORDING" && b.enabled)) { await page.click(`#accessible-layer [data-event="SKIP_RECORDING"]`); }
        else if (s.buttons.some((b) => b.kind === "skip-line" && b.enabled)) { await page.click(`#accessible-layer [data-kind="skip-line"]`); }
        else if (s.skipVisible) { await page.click("#skip-presentation"); }
      }
      await sleep(skipping ? 90 : 250);
    }
    timings.totalMs = Date.now() - t0;
    await sleep(600);
    await shoot(page, path.join(shots, `story-${tag}-dawn.png`)); // CASE_COMPLETE: dawn and the restored room
    // CASE_COMPLETE leaves the dawn room uncovered: a pill opens the report and "Back to the room" closes it again.
    await page.waitFor(`!document.getElementById("open-case-report").hidden && document.getElementById("case-report").hidden`, 8000, "Open the case report pill");
    await shoot(page, path.join(shots, `story-${tag}-pill.png`));
    await page.click("#open-case-report");
    await page.waitFor(`!document.getElementById("case-report").hidden && document.getElementById("case-report").children.length > 0`, 8000, "case report");
    await shoot(page, path.join(shots, `story-${tag}-case-report.png`));
    await page.click("#case-report .case-report__back"); // "Back to the room": the dawn room is clear again, reopening is one click
    await page.waitFor(`document.getElementById("case-report").hidden && !document.getElementById("open-case-report").hidden`, 4000, "Back to the room");
    await page.click("#open-case-report");
    await page.waitFor(`!document.getElementById("case-report").hidden && document.getElementById("open-case-report").hidden`, 4000, "report reopened");
    // ---- assertions ----
    const data = await page.eval(`(async () => {
      const b = window.__bhoot;
      const states = [];
      for (const r of b.records) if (r.type === "state" && states[states.length - 1] !== r.state) states.push(r.state);
      const ctxo = b.context;
      const api = window.__bhootBoot.ctx.api;
      const rows = async (p) => { const r = await api.carbon(p); return r && Array.isArray(r.body) ? r.body : []; };
      const dup = ctxo.duplicate, replay = ctxo.replay, inc = ctxo.sessions.incident;
      const trace = await api.trace(inc.page);
      const out = {
        violations: window.__endingViolations, dupRaw: JSON.stringify(await api.carbon(dup.page)).slice(0, 400),
        states, branch: ctxo.branch, guest: ctxo.guest, dup, replay: { page: replay.page, slip: replay.slip, receipt: replay.receipt },
        incidentPage: inc.page, dupRows: await rows(dup.page), replayRows: await rows(replay.page),
        traceOk: !!(trace && trace.ok !== false && trace.body), traceKeys: trace && trace.body ? Object.keys(trace.body) : null,
        transcript: [...document.querySelectorAll(".bt-a11y-entry")].map((n) => n.textContent),
        effectsEnding: b.effectsLog.filter((e) => e.event === "presentation:exorcism").map((e) => [e.effect, e.state, e.event]),
        audioEnding: b.audioLog.filter((e) => ${JSON.stringify(ENDING_CUES)}.includes(e.id) && e.op !== "blocked").map((e) => [e.id, e.trigger]),
        passedSeq: (b.records.find((r) => r.type === "story-event" && r.name === "REPAIR_VERIFICATION_PASSED") || {}).seq ?? null,
        exorcismSeq: (b.records.find((r) => r.type === "state" && r.state === "EXORCISM") || {}).seq ?? null,
        reqs: b.requests.map((r) => r.method), cause: ${CAUSE_RECORDS},
        pacedEvents: b.records.filter((r) => r.type === "story-event" && ["RECEIVER_LIFTED", "APPARITION_INSPECTED", "ROOT_CAUSE_ACKNOWLEDGED"].includes(r.name)).map((r) => r.name),
        ackLines: b.records.filter((r) => r.type === "line" && r.needsAck).map((r) => r.id),
        settings: ctxo.settings,
        stalls: b.stalls, anims: b.records.filter((r) => r.type === "presentation" && r.phase === "start").map((r) => r.name),
        surfaces: Object.fromEntries(Object.entries(window.__bhootBoot.renderer.hero.surfaces).map(([k, v]) => [k, v.drawn().join(" ")])),
        lighting: window.__bhootBoot.renderer.getLightingState(), phase: document.body.dataset.phase,
        report: document.getElementById("case-report").innerText.slice(0, 1500),
        scene: (() => { try { const r = window.__bhoot.sceneReport(); return { frames: r.frames, ready: r.ready, lost: r.contextLost }; } catch (e) { return String(e); } })(),
      };
      return out;
    })()`);
    return { server, page, data, timings, picked: timings.canvasPick, reqs, tag, branch, guest };
  } catch (err) {
    await shoot(page, path.join(shots, `story-${tag}-FAILED.png`)).catch(() => {});
    const snap = await page.eval(STORY_SNAPSHOT).catch(() => null);
    err.message += ` | snapshot ${JSON.stringify(snap)} | states ${JSON.stringify(timings.states.slice(-4))}`;
    await page.close(); await server.stop();
    throw err;
  }
}

async function assertStory(r) {
  const { data, page, server, timings, tag, branch, guest } = r;
  const reqs = "9, 11-21, 25";
  const expect = branch === "4A" ? PATH_4A : PATH_4B;
  const path4 = data.states.filter((s) => s !== "LOADING");
  check(`story ${tag}: state path is exactly the ${branch} path to CASE_COMPLETE (no ERROR_RECOVERY)`, reqs,
    JSON.stringify(path4) === JSON.stringify(expect), JSON.stringify(path4));
  check(`story ${tag}: no ending effects or Clear_Bell before REPAIR_VERIFICATION_PASSED`, "20.4, 36.6",
    data.violations.length === 0 && data.passedSeq !== null && data.exorcismSeq !== null && data.passedSeq < data.exorcismSeq
    && data.effectsEnding.every(([, state]) => NOT_ENDING_STATES.includes(state)),
    JSON.stringify({ violations: data.violations.slice(0, 3), passed: data.passedSeq, exorcism: data.exorcismSeq, fx: data.effectsEnding.slice(0, 8) }));
  check(`story ${tag}: Clear_Bell/dawn cues played only after verification`, "20.4",
    data.audioEnding.length === 0 || data.passedSeq !== null, JSON.stringify(data.audioEnding));
  const rows = (x) => (Array.isArray(x) ? x : []);
  const dupRows = rows(data.dupRows);
  const same = dupRows.length === 2 && dupRows.every((row, i) => row.slip === data.dup.slips[i] && row.receipt === data.dup.receipts[i]);
  check(`story ${tag}: the duplicate's slips and receipts equal the Desk_Server's own rows`, "15, 63",
    same, JSON.stringify({ dup: data.dup && [data.dup.slips, data.dup.receipts], db: dupRows.map((x) => [x.slip, x.receipt]), raw: data.dupRaw }));
  const replayRows = rows(data.replayRows);
  check(`story ${tag}: the replay page holds exactly one entry with the original slip and receipt`, "19, 21",
    replayRows.length === 1 && replayRows[0].slip === data.replay.slip && replayRows[0].receipt === data.replay.receipt,
    JSON.stringify({ replay: data.replay, db: replayRows.map((x) => [x.slip, x.receipt]) }));
  const text = data.transcript.join("\n");
  check(`story ${tag}: transcript and drawn surfaces show the database's slip ids and receipts`, "40.5, 63",
    dupRows.length === 2 && dupRows.every((row) => text.includes(`Slip ${row.slip}`) && text.includes(`entry ${row.receipt}`))
    && Object.values(data.surfaces).join(" ").includes(dupRows[0].slip),
    JSON.stringify({ transcriptTail: data.transcript.slice(-6), surfaceNames: Object.keys(data.surfaces) }));
  check(`story ${tag}: the guest name signed is the one typed (${guest})`, "13",
    dupRows.every((row) => row.guest === guest), JSON.stringify(dupRows.map((x) => x.guest)));
  check(`story ${tag}: the Desk_Server's trace of the incident page is readable`, "63", data.traceOk, JSON.stringify(data.traceKeys));
  check(`story ${tag}: no presentation stalled (no stall guard fired)`, "9.6", data.stalls.length === 0, JSON.stringify(data.stalls));
  check(`story ${tag}: lighting ended at C; phase play; case report shown; WebGL alive`, "20, 21",
    data.lighting === "C" && data.phase === "play" && data.report.length > 100 && data.scene.ready === true && data.scene.lost === false,
    JSON.stringify({ lighting: data.lighting, phase: data.phase, scene: data.scene, report: data.report.slice(0, 80) }));
  if (branch === "4B") {
    check("story 4B: the carbon was read before the reconstruction and no further request went to the incident page", "16",
      data.reqs.indexOf("carbon") !== -1 && data.states.includes("CARBON_EVIDENCE"), JSON.stringify(data.reqs));
  }
  const cause = data.cause;
  check(`story ${tag}: the lens stayed disabled until the second slip was chosen (3 cause buttons)`, "22, 62.14",
    timings.lensLocked === true && timings.lensOpenBeforeCause !== true && timings.causeButtons === 3, JSON.stringify({ locked: timings.lensLocked, early: timings.lensOpenBeforeCause, buttons: timings.causeButtons }));
  check(`story ${tag}: CAUSE_${branch === "4A" ? "REJECTED (bell) then CAUSE_" : ""}IDENTIFIED are in the records, with the duplicate's real slips and receipts`, "22",
    JSON.stringify(cause.rejected) === JSON.stringify(branch === "4A" ? ["bell"] : [])
    && cause.identified.length === 1 && JSON.stringify(cause.identified[0].slips) === JSON.stringify(data.dup.slips)
    && JSON.stringify(cause.identified[0].receipts) === JSON.stringify(data.dup.receipts) && cause.identified[0].page === data.dup.page
    && cause.lines.includes("C-01") && cause.lines.includes("C-04") && (branch !== "4A" || cause.lines.includes("C-02")),
    JSON.stringify(cause));
  check(`story ${tag}: no console errors or exceptions`, "47.3",
    page.exceptions.length === 0 && page.consoleErrors.length === 0, JSON.stringify({ ex: page.exceptions.slice(0, 2), ce: page.consoleErrors.slice(0, 3) }));
  console.log(`INFO story ${tag}: total ${(timings.totalMs / 1000).toFixed(1)} s; states ${timings.states.map(([s, ms]) => `${s}@${(ms / 1000).toFixed(1)}`).join(" ")}`);
  await page.close();
  await server.stop();
}

// No WebGL: the Fallback_Scene owns the handshakes; branch 4A must still reach CASE_COMPLETE.
async function fallbackStory(cdp, shots) {
  const server = await startServer();
  storyOrigins.push(server.origin);
  const page = await openPage(cdp, { width: 1280, initScripts: [`(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/i.test(t) ? null : g.call(this, t, ...a); }; })();`] });
  try {
    await page.setViewport(1280, 720);
    await page.goto(server.origin + "/?qa=1");
    await page.waitFor(`document.body.dataset.phase === "fallback" && !document.getElementById("enter").disabled`, 15000, "fallback ready");
    await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 15000, "connection ready");
    const t0 = Date.now();
    await page.click("#enter");
    await page.waitFor(`window.__bhoot && window.__bhoot.state !== "LOADING"`, 20000, "story wired");
    let state = "";
    const causeNotes = {};
    while (state !== "CASE_COMPLETE") {
      if (Date.now() - t0 > 120000) throw new Error("fallback story did not finish, at " + state);
      const s = await page.eval(STORY_SNAPSHOT);
      state = s.state;
      if (state === "ERROR_RECOVERY") throw new Error("ERROR_RECOVERY in fallback");
      if (await causeStep(page, s, "4A", causeNotes)) continue;
      if (await pacedStep(page, s)) continue;
      const offered = s.buttons.filter((b) => b.kind === "interaction" && b.enabled && !["SKIP_RECORDING", "OPEN_LEARN", "REPLAY"].includes(b.event));
      const wanted = CHOICES["4A"][state] ? offered.find((b) => b.event === CHOICES["4A"][state]) : offered[0];
      if (wanted) await page.click(`#accessible-layer [data-event="${wanted.event}"]`);
      else if (s.buttons.some((b) => b.kind === "skip-line" && b.enabled)) await page.click(`#accessible-layer [data-kind="skip-line"]`);
      else if (s.skipVisible) await page.click("#skip-presentation");
      await sleep(120);
    }
    await page.waitFor(`!document.getElementById("open-case-report").hidden`, 8000, "Open the case report pill");
    await page.click("#open-case-report");
    await page.waitFor(`!document.getElementById("case-report").hidden && document.getElementById("case-report").children.length > 0`, 8000, "case report");
    await shoot(page, path.join(shots, "story-fallback-case-report.png"));
    const states = await page.eval(`(() => { const o = []; for (const r of window.__bhoot.records) if (r.type === "state" && o[o.length - 1] !== r.state) o.push(r.state); return o; })()`);
    const fbCause = await page.eval(CAUSE_RECORDS);
    check("story, no WebGL: the cause challenge works in the Fallback_Scene (lens locked, CAUSE_REJECTED then CAUSE_IDENTIFIED)", "22, 41",
      causeNotes.lensLocked === true && fbCause.rejected.join() === "bell" && fbCause.identified.length === 1, JSON.stringify({ causeNotes, fbCause }));
    check("story, no WebGL: the Fallback_Scene plays branch 4A to CASE_COMPLETE (labelled 2D fallback, host sends no ANIMATION_DONE)", "41, 42",
      JSON.stringify(states.filter((x) => x !== "LOADING")) === JSON.stringify(PATH_4A) && page.exceptions.length === 0 && page.consoleErrors.length === 0,
      JSON.stringify({ states, ex: page.exceptions.slice(0, 2), ce: page.consoleErrors.slice(0, 2) }));
    console.log(`INFO story fallback: total ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } finally { await page.close(); await server.stop(); }
}

// Player-paced mode (the wiring passes playerPaced: true): the player took each gate, pressed "Got it" on the key
// clues, and the telephone itself could be clicked. Before the wiring passes it, report that instead of failing.
function pacedChecks(branch, r) {
  const { data, timings } = r;
  if (!data.settings || data.settings.playerPaced !== true) {
    skip(`story ${branch}: player-paced gates`, "", "the browser is not running playerPaced yet (the wiring passes settings.playerPaced)");
    return;
  }
  const wantAck = ["D-02", "D-12"]; // D-01 is read with D-02 as one note; D-04 and D-08 stay up with no "Got it"
  check(`story ${branch}: player-paced, the player took the telephone, the figure and the repair gates, and pressed "Got it" on ${wantAck.join(", ")}`, "9, 22",
    JSON.stringify(data.pacedEvents) === JSON.stringify(["RECEIVER_LIFTED", "APPARITION_INSPECTED", "ROOT_CAUSE_ACKNOWLEDGED"])
      && JSON.stringify(data.ackLines) === JSON.stringify(wantAck) && timings.gotIt >= wantAck.length,
    JSON.stringify({ ev: data.pacedEvents, ack: data.ackLines, gotIt: timings.gotIt }));
  if (branch === "4B") {
    check("story 4B: a canvas click on the telephone picked up the receiver", "25.2, 40",
      timings.phonePick === true && JSON.stringify(timings.phoneDispatches) === JSON.stringify(["PICK_UP_RECEIVER"]),
      JSON.stringify({ phonePick: timings.phonePick, dispatches: timings.phoneDispatches }));
    check("story 4B: one real mouse click on the telephone sends exactly one event (PICK_UP_RECEIVER), and one on the second slip sends exactly one (CHOOSE_CAUSE_SECOND_SLIP) and identifies the cause once",
      "25.2, 40, 18", JSON.stringify(timings.causeDispatches) === JSON.stringify(["CHOOSE_CAUSE_SECOND_SLIP"]) && timings.causeIdentified === 1,
      JSON.stringify({ cause: timings.causeDispatches, identified: timings.causeIdentified }));
  }
}
async function storyScenarios(cdp, shots) {
  const full = process.env.BHOOT_FULL_RUN === "1";
  const a = await playStory(cdp, shots, { branch: "4A", skipping: true, canvasPick: true });
  check("story 4A: a canvas pick on the registration slip checked in, and the second click inside 300 ms sent nothing", "25.4, 40",
    a.picked === true && a.data.reqs.filter((m) => m === "issueSlip").length === 3 && a.data.reqs.filter((m) => m === "checkIn").length === 4,
    JSON.stringify({ picked: a.picked, reqs: a.data.reqs }));
  await assertStory(a);
  const b = await playStory(cdp, shots, { branch: "4B", skipping: true, guest: "Asha", phonePick: true, realCause: true });
  await assertStory(b);
  pacedChecks("4A", a);
  pacedChecks("4B", b);
  if (full) {
    const c = await playStory(cdp, shots, { branch: "4A", skipping: false, deadlineMs: 600000 });
    await assertStory(c);
  } else {
    skip("story 4A un-skipped wall-clock run", "", "set BHOOT_FULL_RUN=1 to measure the guided duration");
  }
  await fallbackStory(cdp, shots);
}

// Ported from check_scene.mjs assetCheck: every request from every page went to a
// server this check started (data: and blob: URLs never leave the browser).
function requestCheck(origins) {
  const bad = [];
  for (const r of allRequests) {
    let u;
    try { u = new URL(r.url); } catch { bad.push(r.url); continue; }
    if (u.protocol === "data:" || u.protocol === "blob:") continue;
    const localPath = u.pathname === "/" || u.pathname.startsWith("/static/") || u.pathname.startsWith("/api/");
    if (!origins.includes(u.origin) || !localPath) bad.push(`${r.type} ${r.url}`);
  }
  check(`no third-party requests: all ${allRequests.length} requests went to the temp servers' /, /static/ or /api/ paths`, "2.6, 44.4, 62.16",
    allRequests.length > 0 && bad.length === 0, [...new Set(bad)].slice(0, 8).join("; "));
}

// ---------------------------------------------------------------------------

async function main({ shots }) {
  const origins = [];
  const { cdp } = await launchBrowser();
  if (process.env.BHOOT_ONLY === "story") { // faster loop while working on the story wiring
    await scenario("story 4A and 4B in the browser", () => storyScenarios(cdp, shots));
    check("no uncaught script exceptions on any page", "2.6, 47.3", allExceptions.length === 0, allExceptions.slice(0, 3).join(" | "));
    return;
  }

  // Same-origin Desk_Server on the real static/ (ALLOWED_ORIGIN unset).
  const desk = await startServer();
  origins.push(desk.origin);

  await scenario("static serving", () => staticServingScenario(desk));
  await scenario("path traversal", () => traversalScenario(desk));

  // A static/ copy with probe files, served by its own throwaway server; it is also
  // the "static origin" the CORS servers below allow.
  const copy = makeProbeCopy();
  const staticHost = await startServer({ staticDir: copy.dir });
  origins.push(staticHost.origin);
  await scenario("static copy", () => copyScenario(copy, staticHost));

  const envDesk = await startServer({ env: { ALLOWED_ORIGIN: staticHost.origin } });
  const flagOrigin = "http://localhost:5500";
  const flagDesk = await startServer({ allowedOrigins: [flagOrigin] });
  origins.push(envDesk.origin, flagDesk.origin);
  check("serve_temp.py passes ALLOWED_ORIGIN and --allowed-origin to make_server(..., allowed_origins)", "62.15",
    JSON.stringify(envDesk.allowedOrigins) === JSON.stringify([staticHost.origin]) &&
    JSON.stringify(flagDesk.allowedOrigins) === JSON.stringify([flagOrigin]) &&
    desk.allowedOrigins.length === 0,
    `env=${JSON.stringify(envDesk.allowedOrigins)} flag=${JSON.stringify(flagDesk.allowedOrigins)} default=${JSON.stringify(desk.allowedOrigins)}`);
  await scenario("CORS preflight", () => corsScenario({ desk, staticHost, envDesk, flagDesk, flagOrigin, cdp }));

  await scenario("page in Chrome", () => pageScenario(cdp, desk, shots));

  // The 3D shell (task 8.1)
  await scenario("raw HTML", () => rawHtmlScenario(desk));
  await scenario("JavaScript disabled", () => noScriptScenario(cdp, desk, shots));
  await scenario("Identity_Frame", () => identityScenario(cdp, desk, shots));
  await scenario("360 x 640", () => mobileScenario(cdp, desk, shots));
  await scenario("reduced motion", () => reducedMotionScenario(cdp, desk));
  await scenario("no Web Audio", () => noWebAudioScenario(cdp, desk));
  await scenario("renderer3d.js", () => renderer3dScenario(cdp, desk, shots));
  await scenario("bootstrap.js", () => bootstrapScenario(cdp, desk, shots));
  await scenario("story 4A and 4B in the browser", () => storyScenarios(cdp, shots));

  requestCheck([...origins, ...storyOrigins]);
  check("no uncaught script exceptions on any page", "2.6, 47.3",
    allExceptions.length === 0, allExceptions.slice(0, 3).join(" | "));
}

runChecks(main, { timeoutMs: GLOBAL_TIMEOUT_MS, shotsPrefix: "bhoottrace-3d-shots-" });
