// BhootTrace mobile layout, camera framing and touch check (mobile pass 2).
//
//   node bhoottrace/browser_check/check_responsive.mjs                 the viewport matrix, then the touch playthroughs
//   node bhoottrace/browser_check/check_responsive.mjs --matrix        only the viewport matrix
//   node bhoottrace/browser_check/check_responsive.mjs --play          only the touch playthroughs
//   node bhoottrace/browser_check/check_responsive.mjs --play=4A@390x844,4B@412x915   chosen playthroughs
//
// EMULATION on a desktop Chrome (mobile device metrics, device pixel ratio 2.625, pointer: coarse, a phone user agent,
// Input.dispatchTouchEvent fingers). It is NOT a physical phone: it says nothing about a real GPU, thermals, the browser's
// address bar, a notch or a real touch digitiser. Same harness and safety rules as check_scene_3d.mjs (a throwaway
// Desk_Server on an OS-chosen port, a temporary Chrome profile, never port 8000 or the real Ledger).
//
// The matrix (each viewport is a fresh page): no horizontal overflow and no page scroll; the canvas CSS box is the whole
// viewport and its buffer has the same aspect (nothing stretched); the camera aspect follows; every anchor's key objects
// project inside the viewport (6 percent margin) with the REAL camera and the live hero bounds, and clear of the Case
// Board, the gear and the action buttons; the table of key objects equals the live bounds; touch targets are at least
// 44 x 44; no text under 12 px on a touch screen; at 1920 x 1080 every anchor is rendered with exactly its designed pose.
// The playthroughs (touch_play.mjs): both branches to CASE_COMPLETE by finger, requests counted per action, an
// orientation change in mid-game, Settings, Notes, Bhoot Vision, the repair choice, the YOUR REPAIR result and the Case Report.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { check, scenario, runChecks, launchBrowser, openPage, startServer, copyStatic, sleep, ROOT } from "./cdp_harness.mjs";
import { emulateTouchDevice, rotateTo, tapAt, playTouch } from "./touch_play.mjs";
import { ANCHORS } from "../static/camera-director.js";
import { ANCHOR_FOCUS, FOCUS_BOXES, strength } from "../static/responsive-camera.js";

const args = process.argv.slice(2);
const only = (name) => args.includes(`--${name}`);
const playArg = args.find((a) => a.startsWith("--play="));
const doMatrix = !only("play") && !only("cold") && !playArg;
const doCold = !only("play") && !playArg && !only("matrix-only");
const doPlay = !only("matrix") && !only("cold");
const OUT = process.env.RESP_OUT || (only("head") ? "/tmp/bt-responsive-head" : "/tmp/bt-responsive");
fs.mkdirSync(OUT, { recursive: true });
const results = { matrix: [], plays: [] };

const MATRIX = [
  ["portrait 360x800 (20:9)", 360, 800], ["portrait 390x844", 390, 844], ["portrait 412x915", 412, 915], ["portrait 430x932", 430, 932],
  ["portrait 360x640 (9:16)", 360, 640],
  ["landscape 800x360", 800, 360], ["landscape 844x390", 844, 390], ["landscape 915x412", 915, 412], ["landscape 932x430", 932, 430],
  ["landscape 640x360 (16:9)", 640, 360],
  ["tablet 768x1024", 768, 1024], ["tablet 1024x768", 1024, 768],
  ["desktop 1920x1080", 1920, 1080],
];

// What the page reports about its own layout, in one evaluation.
const LAYOUT = `(() => {
  const c = document.getElementById("scene"), r = window.__bhootBoot && window.__bhootBoot.renderer;
  const se = document.scrollingElement; const q = c.getBoundingClientRect();
  return { inner: [innerWidth, innerHeight], visual: [visualViewport.width, visualViewport.height], css: [c.clientWidth, c.clientHeight], rect: [q.width, q.height], buffer: [c.width, c.height],
    camAspect: r ? r.camera.aspect : null, scroll: [se.scrollWidth, se.scrollHeight], dpr: devicePixelRatio, coarse: matchMedia("(pointer: coarse)").matches };
})()`;

// Visible interactive things that are smaller than 44 x 44, and visible text under 12 px.
const AUDIT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false; const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) return false;
    for (let p = el; p && p !== document.body; p = p.parentElement) { if (p.hidden) return false; const s = getComputedStyle(p); if (s.display === "none" || s.visibility === "hidden") return false; } return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const small = [], tiny = []; let scanned = 0, texts = 0;
  const targetOf = (el) => (el.matches("input[type=checkbox], input[type=range]") ? (el.closest("label, .ctl") || el) : el);
  for (const el of document.querySelectorAll("button, summary, select, input:not([type=hidden]), a[href], [role=button]")) {
    if (el.closest("#fallback-root, template")) continue;
    const t = targetOf(el);
    if (!vis(el) && !vis(t)) continue;
    if (el.matches(".sr-only")) continue;
    scanned++;
    const r = t.getBoundingClientRect();
    if (r.width < 43.5 || r.height < 43.5) small.push({ el: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""), size: [Math.round(r.width), Math.round(r.height)], text: (el.textContent || "").trim().slice(0, 30) });
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el || el.closest("template, script, style, #fallback-root, .sr-only, #live") || !vis(el)) continue;
    texts++; const px = parseFloat(getComputedStyle(el).fontSize); if (px < 12) tiny.push({ el: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""), px, text: n.nodeValue.trim().slice(0, 30) });
  }
  return { small, tiny, scanned, texts };
})()`;

// Rectangles the HUD occupies right now (Case Board, gear and Notes, the action strip), with a small pad.
const HUD = `(() => {
  const out = []; const add = (el, name, pad = 4) => { if (!el || !el.getClientRects().length || el.hidden) return; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return;
    const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none") return; out.push({ name, l: r.left - pad, t: r.top - pad, r: r.right + pad, b: r.bottom + pad }); };
  add(document.getElementById("guide"), "board");
  for (const id of ["settings-toggle", "notes-toggle"]) add(document.getElementById(id), id);
  for (const el of document.querySelectorAll(".hud-bottom button, .hud-bottom .subtitles, .hud-bottom .captions, #skip-presentation")) add(el, "action " + (el.textContent || "").trim().slice(0, 20));
  add(document.getElementById("mission-card"), "mission-card");
  return out;
})()`;

// The real camera: where the centre of every key object lands, in 0..1 of the viewport.
const PROJECT = (names) => `(() => {
  const r = window.__bhootBoot.renderer; const V = r.camera.position.constructor; r.camera.updateMatrixWorld(true);
  const out = {}; const bounds = r.hero.bounds;
  for (const n of ${JSON.stringify(names)}) { let box = bounds[n]; let c;
    if (box) c = new V((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
    else if (n === "apparition") c = new V(3, 1.45, -0.55);
    else { out[n] = null; continue; }
    const p = c.clone().project(r.camera);
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9, front = p.z < 1;
    const lo = box ? box.min : { x: 2.75, y: 1, z: -0.75 }, hi = box ? box.max : { x: 3.25, y: 1.85, z: -0.35 };
    for (let i = 0; i < 8; i++) { const q = new V(i & 1 ? hi.x : lo.x, i & 2 ? hi.y : lo.y, i & 4 ? hi.z : lo.z).project(r.camera); front = front && q.z < 1;
      x0 = Math.min(x0, (q.x + 1) / 2); x1 = Math.max(x1, (q.x + 1) / 2); y0 = Math.min(y0, (1 - q.y) / 2); y1 = Math.max(y1, (1 - q.y) / 2); }
    out[n] = { x: (p.x + 1) / 2, y: (1 - p.y) / 2, front, rect: [x0, y0, x1, y1] }; }
  return { objects: out, pose: { position: r.camera.position.toArray(), fov: r.camera.fov, aspect: r.camera.aspect } };
})()`;

async function openViewport(cdp, server, label, w, h, { touch = true } = {}) {
  const page = await openPage(cdp, { width: w });
  if (touch) await emulateTouchDevice(page, { width: w, height: h, dpr: w <= 600 || h <= 520 ? 2.625 : 2 });
  else await page.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await page.goto(server.origin + "/?qa=1", { timeout: 30000 });
  await page.waitFor(`!document.getElementById("enter").disabled`, 30000, "ENTER enabled");
  return page;
}

function layoutChecks(label, l, where) {
  check(`${label} ${where}: no horizontal overflow (scrollWidth ${l.scroll[0]} <= innerWidth ${l.inner[0]})`, "", l.scroll[0] <= l.inner[0], JSON.stringify(l));
  check(`${label} ${where}: the canvas fills the real viewport (CSS ${l.css.join("x")} vs ${l.inner.join("x")}, visual viewport ${l.visual.map(Math.round).join("x")})`, "",
    Math.abs(l.css[0] - l.inner[0]) <= 1 && Math.abs(l.css[1] - l.inner[1]) <= 1 && Math.abs(l.visual[0] - l.inner[0]) <= 1 && Math.abs(l.visual[1] - l.inner[1]) <= 1, JSON.stringify(l));
  const bufAspect = l.buffer[0] / l.buffer[1], cssAspect = l.rect[0] / l.rect[1];
  check(`${label} ${where}: drawing buffer aspect ${bufAspect.toFixed(4)} equals CSS aspect ${cssAspect.toFixed(4)} (not stretched), camera aspect ${l.camAspect && l.camAspect.toFixed(4)}`, "",
    Math.abs(bufAspect / cssAspect - 1) < 0.005 && l.camAspect && Math.abs(l.camAspect / cssAspect - 1) < 0.005, JSON.stringify(l));
}
const inRect = (p, r) => p.x >= r.l && p.x <= r.r && p.y >= r.t && p.y <= r.b;

async function matrix(cdp, server) {
  for (const [label, w, h] of MATRIX) {
    await scenario(`viewport ${label}`, async () => {
      const desktop = w >= 1900;
      const page = await openViewport(cdp, server, label, w, h, { touch: !desktop });
      const row = { label, width: w, height: h, checks: {} };
      results.matrix.push(row);
      await sleep(400);
      // ---- title
      let l = await page.eval(LAYOUT);
      layoutChecks(label, l, "title");
      const enter = await page.eval(`(() => { const e = document.getElementById("enter"), r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { rect: [r.left, r.top, r.right, r.bottom], top: t === e, h: r.height, w: r.width }; })()`);
      check(`${label} title: ENTER is inside the viewport, not covered, and at least 44 px tall`, "", enter.rect[0] >= 0 && enter.rect[2] <= w && enter.rect[1] >= 0 && enter.rect[3] <= h && enter.top && enter.h >= 44, JSON.stringify(enter));
      const nameIn = await page.eval(`(() => { const e = document.getElementById("guest-name-input"), r = e.getBoundingClientRect(); return { rect: [r.left, r.top, r.right, r.bottom].map(Math.round), h: Math.round(r.height), inside: r.bottom <= innerHeight && r.top >= 0 }; })()`);
      check(`${label} title: the name field is inside the viewport (${nameIn.rect}) and at least 44 px tall`, "", nameIn.inside && nameIn.h >= 44, JSON.stringify(nameIn));
      let audit = await page.eval(AUDIT);
      if (!desktop) {
        check(`${label} title: touch targets all >= 44 x 44 (${audit.small.length} of ${audit.scanned} smaller)`, "", audit.small.length === 0, JSON.stringify(audit.small));
        check(`${label} title: no visible text under 12 px (${audit.tiny.length} of ${audit.texts} text runs)`, "", audit.tiny.length === 0, JSON.stringify(audit.tiny.slice(0, 5)));
      }
      row.title = { layout: l, small: audit.small, tiny: audit.tiny };
      // ---- enter by finger (a click on the desktop)
      const c = await page.eval(`(() => { const r = document.getElementById("enter").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (desktop) await page.mouseClickAt(c); else await tapAt(page, c);
      await page.waitFor(`window.__bhoot && window.__bhoot.state !== "LOADING"`, 30000, "wired");
      await sleep(2200);
      l = await page.eval(LAYOUT);
      layoutChecks(label, l, "in the room");
      check(`${label} in the room: the page does not scroll (scrollHeight ${l.scroll[1]} <= innerHeight ${l.inner[1]})`, "", l.scroll[1] <= l.inner[1], JSON.stringify(l));
      // THE CASE card and the board do not overlap; the card is inside the viewport and its button is a real target
      const mc = await page.eval(`(() => { const card = document.getElementById("mission-card"), board = document.getElementById("guide"); if (!card || card.hidden) return null;
        const a = card.getBoundingClientRect(), b = board.getBoundingClientRect(), s = document.getElementById("mission-start").getBoundingClientRect();
        const hit = (x, y, el) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
        return { card: [a.left, a.top, a.right, a.bottom].map(Math.round), board: [b.left, b.top, b.right, b.bottom].map(Math.round), overlap: !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom),
          inside: a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight, start: [Math.round(s.width), Math.round(s.height)], startTop: hit(s.left + s.width / 2, s.top + s.height / 2, document.getElementById("mission-start")) }; })()`);
      if (mc) {
        check(`${label} THE CASE card: inside the viewport, clear of the Case Board, Start investigating >= 44 px and not covered`, "", mc.inside && !mc.overlap && mc.start[1] >= 44 && mc.start[0] >= 44 && mc.startTop, JSON.stringify(mc));
        row.missionCard = mc;
      }
      // Settings by finger: the panel's controls
      if (!desktop) {
        const gear = await page.eval(`(() => { const r = document.getElementById("settings-toggle").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await tapAt(page, gear);
        await sleep(350);
        const panel = await page.eval(`(() => { const p = document.getElementById("controls-panel"), r = p.getBoundingClientRect(); return { open: p.dataset.open === "1", rect: [r.left, r.top, r.right, r.bottom].map(Math.round), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, scrolls: p.scrollHeight > p.clientHeight }; })()`);
        check(`${label} Settings panel opens by tap and stays inside the viewport (${panel.rect})`, "", panel.open && panel.inside, JSON.stringify(panel));
        // No click-through: every point of the open panel (each control's centre and inner corners) belongs to the panel, never to the room behind it.
        const through = await page.eval(`(() => { const panel = document.getElementById("controls-panel"); const bad = [];
          for (const ctl of panel.querySelectorAll(".ctl")) { const r = ctl.getBoundingClientRect(); if (!r.width) continue;
            const box = panel.getBoundingClientRect();
            for (const [x, y] of [[0.5, 0.5], [0.08, 0.2], [0.92, 0.2], [0.08, 0.8], [0.92, 0.8]]) { const px = r.left + r.width * x, py = r.top + r.height * y; if (px < box.left || px > box.right || py < box.top || py > box.bottom) continue; /* scrolled out of the panel's box */
              const e = document.elementFromPoint(px, py); if (!e || !panel.contains(e)) bad.push((ctl.id || ctl.className) + " " + x + "," + y + " -> " + (e ? e.tagName + "#" + e.id : null)); } }
          return bad; })()`);
        check(`${label} Settings open: a press anywhere on the panel stays on the panel (no click-through to the room, ${through.length} points leak)`, "", through.length === 0, through.join("; "));
        audit = await page.eval(AUDIT);
        check(`${label} Settings open: touch targets >= 44 x 44 (${audit.small.length} smaller), no text under 12 px (${audit.tiny.length})`, "", audit.small.length === 0 && audit.tiny.length === 0, JSON.stringify([audit.small, audit.tiny.slice(0, 5)]));
        await tapAt(page, gear);
        await sleep(300);
      }
      // dismiss THE CASE card so it does not sit on the objects
      await page.eval(`document.getElementById("mission-start").click()`);
      await sleep(900);
      audit = await page.eval(AUDIT);
      if (!desktop) {
        check(`${label} in the room: touch targets >= 44 x 44 (${audit.small.length} of ${audit.scanned} smaller), no text under 12 px (${audit.tiny.length} of ${audit.texts} runs)`, "", audit.small.length === 0 && audit.tiny.length === 0, JSON.stringify([audit.small, audit.tiny.slice(0, 5)]));
        row.room = { small: audit.small, tiny: audit.tiny };
      }
      // ---- every anchor, with the real camera
      const live = await page.eval(`(() => { const b = window.__bhootBoot.renderer.hero.bounds, o = {}; for (const n of Object.keys(b)) o[n] = [b[n].min.toArray(), b[n].max.toArray()]; return o; })()`);
      const drift = [];
      for (const [name, box] of Object.entries(FOCUS_BOXES)) if (live[name]) for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) if (Math.abs(live[name][i][k] - box[i][k]) > 0.0015) drift.push(`${name}[${i}][${k}] ${live[name][i][k]} vs ${box[i][k]}`);
      if (w === 360) check(`the key-object table in responsive-camera.js equals the live hero bounds (within 1.5 mm)`, "", drift.length === 0, drift.join("; "));
      const hud = await page.eval(HUD);
      const rows = [];
      for (const name of Object.keys(ANCHOR_FOCUS)) {
        await page.eval(`(() => { const cd = window.__bhootBoot.cameraDirector; cd.skip(); cd.moveTo(${JSON.stringify(name)}, { reducedMotion: true }); })()`);
        await sleep(220);
        const proj = await page.eval(PROJECT(ANCHOR_FOCUS[name].objects));
        const bad = [];
        for (const [obj, p] of Object.entries(proj.objects)) {
          if (!p || !p.front) { bad.push(`${obj} not in front of the camera`); continue; }
          const px = { x: p.x * w, y: p.y * h };
          if (strength({ width: w, height: h }) > 0 || h < 520) {
            if (p.x < 0.06 || p.x > 0.94 || p.y < 0.06 || p.y > 0.94) bad.push(`${obj} at ${(p.x * 100).toFixed(0)}%,${(p.y * 100).toFixed(0)}% is outside the 6% margin`);
            // the whole object, not just its centre, is on screen (2 percent margin)
            if (p.rect[0] < 0.02 || p.rect[2] > 0.98 || p.rect[1] < 0.02 || p.rect[3] > 0.98) bad.push(`${obj} is cut off by the screen edge (spans ${p.rect.map((v) => (v * 100).toFixed(0)).join(",")}%)`);
            const covered = hud.filter((r) => r.name !== "mission-card" && inRect(px, r)).map((r) => r.name);
            if (covered.length) bad.push(`${obj} at (${Math.round(px.x)},${Math.round(px.y)}) is under ${covered.join(", ")}`);
          }
        }
        rows.push({ anchor: name, bad, objects: proj.objects, pose: proj.pose });
        if (desktop) {
          // The desktop regression: the live camera renders the designed pose exactly.
          const a = ANCHORS[name];
          const same = a.fov === proj.pose.fov && a.position.every((v, i) => Math.abs(v - proj.pose.position[i]) < 1e-9);
          rows[rows.length - 1].desktopIdentity = same;
          check(`desktop 1920x1080 anchor ${name}: the camera renders EXACTLY the designed pose (fov ${a.fov}, position ${a.position})`, "", same, JSON.stringify([proj.pose, a]));
        }
      }
      row.anchors = rows;
      if (!desktop) {
        const bads = rows.filter((r) => r.bad.length);
        check(`${label}: every anchor's key objects project inside the viewport (centres 6% margin, whole object 2%) and clear of the HUD (${rows.length - bads.length}/${rows.length} anchors)`, "", bads.length === 0, bads.map((r) => `${r.anchor}: ${r.bad.join("; ")}`).join(" | "));
      }
      // the camera aspect and CSS stay right after the camera moved around
      l = await page.eval(LAYOUT);
      layoutChecks(label, l, "after the anchor sweep");
      // ---- a screenshot per viewport (the arrival anchor), for the report
      await page.eval(`window.__bhootBoot.cameraDirector.moveTo("DESK", { reducedMotion: true })`);
      await sleep(400);
      const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale: Math.min(1, 540 / Math.max(w, h)) } });
      fs.writeFileSync(path.join(OUT, `matrix-${w}x${h}.png`), Buffer.from(shot.data, "base64"));
      check(`${label}: no page exceptions or console errors`, "", page.exceptions.length + page.consoleErrors.length === 0, JSON.stringify([page.exceptions, page.consoleErrors]));
      await page.close();
    });
  }
}


// The loading state on a phone: the real connection status (not a story event), the lamp cue, nothing overflowing, ENTER only after a real 200.
async function coldStart(cdp, server) {
  for (const [label, w, h] of [["portrait 360x800", 360, 800], ["landscape 915x412", 915, 412]]) {
    await scenario(`cold start ${label}`, async () => {
      const page = await openPage(cdp, { width: w, fetch: [{ urlPattern: "*/api/health*", requestStage: "Request" }] });
      await emulateTouchDevice(page, { width: w, height: h, dpr: 2.625 });
      page.hold.push("/api/health");
      await page.send("Page.navigate", { url: server.origin + "/?qa=1" });
      await page.waitFor(`document.getElementById("connection-status") && document.getElementById("connection-status").dataset.state === "connecting"`, 15000, "connecting");
      await sleep(11500); // past the 10 s "waking up" switch; the held probe times out and retries
      const probe = await page.eval(`(() => { const s = document.getElementById("connection-status"), t = document.getElementById("connection-text"), e = document.getElementById("enter"), cue = document.getElementById("enter-cue"), se = document.scrollingElement;
        const r = s.getBoundingClientRect(), er = e.getBoundingClientRect(); const px = (el) => parseFloat(getComputedStyle(el).fontSize);
        return { state: s.dataset.state, text: t.textContent, rect: [r.left, r.top, r.right, r.bottom].map(Math.round), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, textPx: px(t), tagPx: px(s.querySelector(".sys-tag")),
          enterDisabled: e.disabled, enterInside: er.bottom <= innerHeight && er.top >= 0, cue: cue && !cue.hidden && cue.getClientRects().length > 0 ? cue.textContent : null, overflow: se.scrollWidth > innerWidth, story: window.__bhoot ? window.__bhoot.state : null,
          overlap: !(r.bottom <= er.top || r.top >= er.bottom) && !(r.right <= er.left || r.left >= er.right) }; })()`);
      await page.screenshot(path.join(OUT, `loading-${w}x${h}.png`)).catch(() => {});
      check(`cold start ${label}: the real connection status is shown (${probe.state}), says it is waking up, fits the viewport, text ${probe.textPx}px / tag ${probe.tagPx}px`, "",
        /waking up/.test(probe.text) && probe.inside && probe.textPx >= 13 && probe.tagPx >= 12 && !probe.overflow, JSON.stringify(probe));
      // ENTER follows the first 3D frame, not the server (the story itself waits for a real HEALTH_OK), so it may be enabled already.
      const posts = page.requests.filter((r) => r.method === "POST").length;
      check(`cold start ${label}: ENTER is inside the viewport and clear of the status, the story has not started (${probe.story}) and no story request was sent while the server was silent (${posts} POSTs)`, "",
        probe.enterInside && !probe.overlap && probe.story === null && posts === 0, JSON.stringify(probe));
      page.hold.length = 0; // the held probe has timed out by now; the next retry goes straight through
      await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 30000, "a real 200");
      check(`cold start ${label}: after the real 200 the status is gone and ENTER works`, "", await page.eval(`getComputedStyle(document.getElementById("connection-status")).display === "none" && !document.getElementById("enter").disabled`));
      await page.close();
    });
  }
}

// ---- the touch playthroughs -----------------------------------------------------------------------------------
const PLAYS = [
  { branch: "4A", width: 390, height: 844, doubleTapFirstSlip: true, settingsProbe: true },
  { branch: "4B", width: 390, height: 844, quickTour: true },
  { branch: "4A", width: 412, height: 915 },
  { branch: "4B", width: 412, height: 915 },
  { branch: "4A", width: 360, height: 800 },
  { branch: "4B", width: 915, height: 412, label: "4B-915x412-rotating", rotations: [{ atState: "CHECK_IN_READY", to: [412, 915] }, { atState: "APPARITION_MANIFESTED", to: [915, 412] }] },
  { branch: "4A", width: 412, height: 915, label: "4A-412x915-to-landscape", rotations: [{ atState: "RETRY_DECISION", to: [915, 412] }, { atState: "REPAIR_DECISION", to: [412, 915] }] },
];
const parsePlays = () => {
  if (!playArg) return PLAYS;
  return playArg.slice("--play=".length).split(",").map((s) => { const m = /^(4[AB])@(\d+)x(\d+)$/.exec(s); if (!m) throw new Error("bad --play item " + s); return { branch: m[1], width: +m[2], height: +m[3] }; });
};

const isPost = (r) => r.startsWith("POST ");
const row_ = (log, o) => { log.requestSummary = o; };
async function plays(cdp, server) {
  fs.rmSync(path.join(OUT, "play"), { recursive: true, force: true });
  for (const opts of parsePlays()) {
    const name = opts.label || `${opts.branch}-${opts.width}x${opts.height}`;
    await scenario(`touch playthrough ${name}`, async () => {
      const log = await playTouch(cdp, server, { ...opts, label: name, shots: path.join(OUT, "play") });
      results.plays.push(log);
      fs.writeFileSync(path.join(OUT, `play-${name}.json`), JSON.stringify(log, null, 1));
      const sec = log.elapsedMs ? (log.elapsedMs / 1000).toFixed(0) : "-";
      check(`${name}: reached CASE_COMPLETE with real touch taps only (${sec} s from ENTER)${log.error ? " — " + log.error : ""}`, "", log.reached === "CASE_COMPLETE", log.error || "");
      check(`${name}: no layout, hit-target, overflow, aspect or result-card failure along the way (${log.failures.length})`, "", log.failures.length === 0, log.failures.slice(0, 6).join(" | "));
      // What the director sends after each tap is a chain by design (a scenario, a slip, the check-in, the carbon read, the verifier).
      // The meaningful operations are the check-in POSTs and the verifier GET: none may repeat, and the register and the retry are one each.
      const checkIns = log.requests.filter((r) => isPost(r) && r.includes("/api/check-in"));
      const verifies = log.requests.filter((r) => r.startsWith("GET /api/verify"));
      const dup = checkIns.filter((r, i) => checkIns.indexOf(r) !== i);
      const perTap = (re) => log.taps.filter((t) => re.test(t.label)).map((t) => t.requests.filter((r) => r.includes("/api/check-in")).length);
      const register = perTap(/registration slip/);
      // 4A: the incident (S-1 with the lost reply), the unsafe retry (S-2), then the verified replay (S-1, then S-1 again). 4B reconstructs the retry
      // from the carbon, so its incident, the reconstruction and the replay are three scenarios: five check-ins.
      const expected = log.branch === "4A" ? 4 : 5;
      row_(log, { checkIns: checkIns.length, expected, verifies: verifies.length, register });
      check(`${name}: ${checkIns.length} check-in POSTs (expected ${expected} for branch ${log.branch}), all distinct (${dup.length} repeated); ${verifies.length} verifier read (expected 1)`, "",
        dup.length === 0 && verifies.length === 1 && checkIns.length === expected, JSON.stringify({ checkIns, dup, verifies }));
      check(`${name}: the register tap sent exactly ${register} check-in`, "", register.length === 1 && register[0] === 1, JSON.stringify({ register }));
      const doubled = log.taps.find((t) => t.double);
      if (doubled) check(`${name}: a deliberate double tap on the registration slip sent exactly ONE check-in (${doubled.requests.filter((r) => r.includes("/api/check-in")).length}) and ONE SELECT_SLIP event (${doubled.events.filter((e) => e === "SELECT_SLIP").length})`, "",
        doubled.requests.filter((r) => r.includes("/api/check-in")).length === 1 && doubled.events.filter((e) => e === "SELECT_SLIP").length === 1, JSON.stringify(doubled));
      for (const rot of log.rotations) {
        check(`${name}: after rotating to ${rot.to.join("x")} at ${rot.at}: story state kept, canvas and camera aspect right, ${rot.hits.length} enabled object(s) still resolve (${rot.pickMismatches} mismatches)`, "", rot.sameState && rot.pickMismatches === 0, JSON.stringify(rot));
      }
      if (log.gestures) check(`${name}: a drag that starts on the telephone and a two-finger gesture dispatched ${log.gestures.dragAndPinchDispatched} story events (the state stayed ${log.gestures.stateAfter})`, "", log.gestures.dragAndPinchDispatched === 0 && log.gestures.stateAfter === "ARRIVAL", JSON.stringify(log.gestures));
      if (log.readiness) check(`${name}: a tap while the camera was still moving showed "${log.readiness.toast}" and dispatched ${log.readiness.dispatched} events (never a dead tap, never queued)`, "", !!log.readiness.toast && log.readiness.dispatched === 0, JSON.stringify(log.readiness));
      check(`${name}: instructions say "Tap" on the touch screen, never "Click" (${(log.words || []).map((w) => w.words.join("/")).join(" | ")})`, "", (log.words || []).length >= 2 && (log.words || []).every((w) => w.words.every((x) => /tap/i.test(x))), JSON.stringify(log.words));
      check(`${name}: no page exceptions or console errors`, "", log.exceptions.length === 0 && log.consoleErrors.length === 0, JSON.stringify([log.exceptions, log.consoleErrors]));
      if (log.settingsProbe) {
        const p = log.settingsProbe;
        check(`${name}: Settings by finger: Sound, Reduced effects, Volume, Graphics (Auto/Low/Medium/High live) all work`, "", log.failures.length === 0 && p.graphics.length === 4, JSON.stringify(p));
      }
    });
  }
}

// --head: serve the static files exactly as the last commit has them (read with git show, nothing is modified or stashed), to
// record what the same checks say about the code before the mobile passes. The page then lacks the newer modules, which is the point.
function headStatic() {
  return copyStatic({
    edit(dir) {
      const git = (...a) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
      const changed = git("diff", "--name-only", "HEAD", "--", "bhoottrace/static").toString().split("\n").filter(Boolean);
      const untracked = git("ls-files", "--others", "--exclude-standard", "--", "bhoottrace/static").toString().split("\n").filter(Boolean);
      for (const f of changed) fs.writeFileSync(path.join(dir, path.relative("bhoottrace/static", f)), git("show", `HEAD:${f}`));
      for (const f of untracked) fs.rmSync(path.join(dir, path.relative("bhoottrace/static", f)), { force: true });
    },
  });
}

await runChecks(async () => {
  const server = await startServer(only("head") ? { staticDir: headStatic() } : {});
  const { cdp } = await launchBrowser();
  if (doMatrix) await matrix(cdp, server);
  if (doCold || only("cold")) await coldStart(cdp, server);
  if (doPlay) await plays(cdp, server);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log(`Results and screenshots: ${OUT}`);
}, { timeoutMs: 3000000, shotsPrefix: "bhoottrace-responsive-" });
