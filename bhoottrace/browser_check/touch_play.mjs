// A full playthrough of the story with REAL TOUCH input (Input.dispatchTouchEvent), for check_responsive.mjs.
//
// EMULATION on a desktop Chrome: a touch device (mobile metrics, device pixel ratio 2.625, pointer: coarse, a phone
// user agent). It is not a physical phone and says nothing about a phone's GPU, thermal state or touch hardware.
//
// playTouch(cdp, server, options) plays branch 4A (the second slip, the unsafe retry) or 4B (the carbon, then the
// reconstruction) from the title to CASE_COMPLETE using only taps: every canvas object is tapped at a point that the
// renderer's own raycast resolves to that object AND that nothing in the HTML covers, every button is tapped at its
// centre after checking it is the topmost element there. It records, per action, the backend requests the page sent
// (from the browser's network events), so a double activation shows up as a second request.
//
// options: { branch: "4A"|"4B", width, height, dpr, label, shots (folder), rotations: [{ atState, to: [w, h] }],
//            doubleTapFirstSlip, quickTour, settingsProbe }
import fs from "node:fs";
import path from "node:path";
import { openPage, sleep } from "./cdp_harness.mjs";

export const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; moto edge 50 fusion) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

export async function emulateTouchDevice(page, { width, height, dpr = 2.625 }) {
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: true, screenOrientation: { type: width > height ? "landscapePrimary" : "portraitPrimary", angle: width > height ? 90 : 0 } });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page.send("Emulation.setUserAgentOverride", { userAgent: UA_ANDROID, platform: "Linux armv8l", userAgentMetadata: { platform: "Android", platformVersion: "14", architecture: "", model: "moto edge 50 fusion", mobile: true, brands: [{ brand: "Google Chrome", version: "126" }] } });
}

export async function rotateTo(page, width, height, dpr = 2.625) {
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: true, screenOrientation: { type: width > height ? "landscapePrimary" : "portraitPrimary", angle: width > height ? 90 : 0 } });
}

/** One real finger tap at CSS pixel (x, y). */
export async function tapAt(page, { x, y }, holdMs = 50) {
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await sleep(holdMs);
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** A one-finger drag from a to b in `steps` moves. */
export async function dragFrom(page, a, b, steps = 8) {
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [a] });
  for (let i = 1; i <= steps; i++) {
    await page.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }] });
    await sleep(16);
  }
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const SNAP = `(() => {
  const b = window.__bhoot; if (!b) return null;
  const cd = window.__bhootBoot && window.__bhootBoot.cameraDirector;
  const vis = (n) => !!n && n.getClientRects().length > 0 && !n.hidden;
  const got = [...document.querySelectorAll('#accessible-layer [data-kind="skip-line"]')].find((n) => /^got it$/i.test(n.textContent.trim()) && n.getAttribute("aria-disabled") !== "true" && vis(n));
  const q = document.getElementById("open-case-report");
  return { state: b.state, enabled: b.enabled.slice(), moving: !!(cd && cd.moving), got: !!got, vw: b.visionWaiting,
    fx: b.effectsLog.map((e) => e.effect), pill: vis(q), mission: vis(document.getElementById("mission-card")),
    sheet: vis(document.getElementById("result-sheet")) };
})()`;

// The point to tap for an enabled canvas object: inside its screen box, resolved to that object by the renderer's raycast,
// and with the canvas (not a panel) as the topmost element there. Falls back to nothing when the HTML covers it all.
const FIND = (ev) => `(() => {
  const b = window.__bhootBoot, r = b.renderer, rep = window.__bhoot.sceneReport();
  const h = rep.hits.find((x) => x.event === ${JSON.stringify(ev)} && x.active);
  if (!h || !h.center) return { none: true, hit: !!h };
  const rect = document.getElementById("scene").getBoundingClientRect();
  const [cx, cy] = h.center, [ew, eh] = h.effectivePx;
  const ok = (x, y) => { if (x < 2 || y < 2 || x > innerWidth - 2 || y > innerHeight - 2) return false;
    if (r.pick(x - rect.left, y - rect.top) !== ${JSON.stringify(ev)}) return false;
    const el = document.elementFromPoint(x, y); return !!el && el.id === "scene"; };
  const cand = [];
  for (let dx = -ew / 2; dx <= ew / 2; dx += 6) for (let dy = -eh / 2; dy <= eh / 2; dy += 6) cand.push([cx + dx, cy + dy]);
  cand.sort((a, c) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(c[0] - cx, c[1] - cy));
  for (const [x, y] of cand) if (ok(x, y)) return { x, y, centre: [cx, cy], offCentre: Math.round(Math.hypot(x - cx, y - cy)), size: h.effectivePx };
  const el = document.elementFromPoint(cx, cy);
  return { blocked: true, centre: [cx, cy], covering: el ? el.tagName + "#" + el.id + "." + el.className : null, size: h.effectivePx };
})()`;

const LAYOUT = `(() => {
  const c = document.getElementById("scene"), r = window.__bhootBoot.renderer;
  const se = document.scrollingElement;
  return { inner: [innerWidth, innerHeight], css: [c.clientWidth, c.clientHeight], rect: (() => { const q = c.getBoundingClientRect(); return [q.width, q.height]; })(),
    buffer: [c.width, c.height], camAspect: r.camera.aspect, scroll: [se.scrollWidth, se.scrollHeight], state: window.__bhoot ? window.__bhoot.state : null };
})()`;

export async function playTouch(cdp, server, options) {
  const { branch = "4A", width, height, dpr = 2.625, label = `${branch}-${width}x${height}`, shots = null, rotations = [], doubleTapFirstSlip = false, quickTour = false, settingsProbe = false, desktop = false, shotScale = 0.5 } = options;
  const log = { run: label, branch, viewport: [width, height], dpr, taps: [], notes: [], failures: [], layouts: [], rotations: [], shots: [], requests: [] };
  const fail = (msg) => { log.failures.push(msg); };
  const page = await openPage(cdp, { width });
  let shotN = 0;
  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    const file = path.join(shots, `${label}-${String(++shotN).padStart(2, "0")}-${name}.png`);
    const dim = await page.eval(`[innerWidth, innerHeight]`);
    const r = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: dim[0], height: dim[1], scale: shotScale } });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    log.shots.push(path.basename(file));
  };
  const tap = (pt, holdMs) => (desktop ? page.mouseClickAt(pt) : tapAt(page, pt, holdMs)); // a finger, or the mouse for the desktop stills
  const snap = () => page.eval(SNAP);
  const apiNow = () => page.requests.filter((r) => r.url.includes("/api/")).map((r) => `${r.method} ${new URL(r.url).pathname}${r.postData ? " " + r.postData.slice(0, 160) : ""}`);
  const until = async (pred, what, timeout = 90000) => {
    const end = Date.now() + timeout;
    for (;;) {
      const s = await snap();
      if (!s) throw new Error("no __bhoot");
      if (s.state === "ERROR_RECOVERY") throw new Error("ERROR_RECOVERY while waiting for " + what);
      if (pred(s)) return s;
      if (Date.now() > end) throw new Error(`timeout waiting for ${what} (state ${s.state}, enabled ${s.enabled}, moving ${s.moving}, got ${s.got})`);
      await sleep(50);
    }
  };
  const layoutCheck = async (tag) => {
    const l = await page.eval(LAYOUT);
    const bufAspect = l.buffer[0] / l.buffer[1], cssAspect = l.rect[0] / l.rect[1];
    const row = { tag, ...l, bufferAspectError: Math.abs(bufAspect / cssAspect - 1) };
    log.layouts.push(row);
    if (Math.abs(l.css[0] - l.inner[0]) > 1 || Math.abs(l.css[1] - l.inner[1]) > 1) fail(`${tag}: canvas ${l.css} is not the viewport ${l.inner}`);
    if (row.bufferAspectError > 0.01) fail(`${tag}: buffer aspect ${bufAspect.toFixed(4)} differs from css aspect ${cssAspect.toFixed(4)}`);
    if (Math.abs(l.camAspect / cssAspect - 1) > 0.01) fail(`${tag}: camera aspect ${l.camAspect.toFixed(4)} differs from css aspect ${cssAspect.toFixed(4)}`);
    if (l.scroll[0] > l.inner[0]) fail(`${tag}: horizontal overflow ${l.scroll[0]} > ${l.inner[0]}`);
    if (l.scroll[1] > l.inner[1]) fail(`${tag}: page scrolls vertically ${l.scroll[1]} > ${l.inner[1]}`);
    return row;
  };
  // A real finger tap, with the requests it caused. `settle` waits for the page to react.
  const tapAction = async (labelText, point, { settle = 450, double = false, kind } = {}) => {
    const reqBefore = apiNow().length;
    const dlogBefore = await page.eval(`window.__dlog.length`);
    await tap(point);
    if (double) { await sleep(40); await tap(point); }
    await sleep(settle);
    const reqs = apiNow().slice(reqBefore);
    const events = await page.eval(`window.__dlog.slice(${dlogBefore}).map((e) => e.type)`);
    const row = { label: labelText, kind, double, events, requests: reqs };
    log.taps.push(row);
    return row;
  };
  const press = async (selector, labelText, opts = {}) => {
    const c = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y); return { x, y, w: Math.round(r.width), h: Math.round(r.height), top: !!top && (top === el || el.contains(top)), cover: top ? top.tagName + "#" + top.id + "." + top.className : null }; })()`);
    if (!c) throw new Error("no button " + selector);
    if (!c.top) fail(`button "${labelText}" is covered by ${c.cover}`);
    if (c.w < 44 || c.h < 44) fail(`button "${labelText}" is ${c.w}x${c.h}, under 44x44`);
    const row = await tapAction(labelText, c, { kind: "button", ...opts });
    row.size = [c.w, c.h];
    return row;
  };
  // The floating object tags (the callouts) stay whole on screen and clear of the Case Board.
  const tagsCheck = async (where) => {
    const bad = await page.eval(`(() => { const out = []; const board = document.getElementById("guide").getBoundingClientRect();
      for (const n of document.querySelectorAll(".object-tag:not(.object-tag-off)")) { if (n.hidden) continue; const t = n.querySelector(".object-tag-text"); const r = t.getBoundingClientRect(); if (!r.width) continue;
        const cut = r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1;
        const onBoard = !(r.right <= board.left || r.left >= board.right || r.bottom <= board.top || r.top >= board.bottom);
        if (cut || onBoard) out.push({ event: n.dataset.event, rect: [r.left, r.top, r.right, r.bottom].map(Math.round), cut, onBoard }); } return out; })()`);
    (log.tagChecks ??= []).push({ where, bad: bad.length });
    if (bad.length) fail(`${where}: object tags ${JSON.stringify(bad)} (viewport ${width}x${height})`);
  };
  const ready = (ev) => until((s) => s.enabled.includes(ev) && !s.moving && !s.got, `${ev} ready`);
  const canvasTap = async (ev, labelText, { double = false } = {}) => {
    await ready(ev);
    await sleep(350);
    const s2 = await snap();
    if (s2.moving || !s2.enabled.includes(ev)) await ready(ev);
    await tagsCheck(`before tapping ${labelText}`);
    const pt = await page.eval(FIND(ev));
    if (!pt || pt.x === undefined) {
      fail(`${labelText}: no tappable canvas point (${JSON.stringify(pt)})`);
      throw new Error(`cannot tap ${labelText}`);
    }
    const row = await tapAction(labelText, pt, { kind: "canvas", double });
    row.offCentre = pt.offCentre;
    row.targetPx = pt.size;
    return row;
  };
  const gotIt = async (labelText) => {
    await until((s) => s.got, `Got it (${labelText})`);
    await sleep(250);
    await press(`#accessible-layer [data-kind="skip-line"]`, `Got it (${labelText})`);
  };
  // "Tap" on a touch screen, "Click" with a mouse: no visible instruction may say the wrong one.
  const wordsCheck = async (where) => {
    const words = await page.eval(`(() => [...document.querySelectorAll("#guide, #object-tags, #accessible-layer, #hint, #subtitles, #captions, #mission-card, #vision-layer, #result-sheet")].filter((e) => e.getClientRects().length).map((e) => e.innerText).join(" ").match(/\\b(click|tap)\\b/gi) || [])()`);
    (log.words ??= []).push({ where, words });
    if (!desktop && words.some((w) => /click/i.test(w))) fail(`${where}: an instruction says "Click" on a touch screen (${words})`);
    if (desktop && words.some((w) => /tap/i.test(w))) fail(`${where}: an instruction says "Tap" with a mouse (${words})`);
  };
  const waitFx = (name, t = 60000) => until((s) => s.fx.includes(name), "effect " + name, t);
  const fired = new Set();
  const maybeRotate = async (state) => {
    for (const rot of rotations) {
      if (rot.atState !== state || fired.has(rot)) continue;
      fired.add(rot);
      const before = await page.eval(`({ state: window.__bhoot.state, enabled: window.__bhoot.enabled.slice() })`);
      await rotateTo(page, rot.to[0], rot.to[1], dpr);
      await sleep(900);
      const row = await layoutCheck(`after rotating to ${rot.to.join("x")} at ${state}`);
      const after = await page.eval(`({ state: window.__bhoot.state, enabled: window.__bhoot.enabled.slice() })`);
      const sameState = before.state === after.state && JSON.stringify(before.enabled) === JSON.stringify(after.enabled);
      // Hit detection after the rotation: every enabled canvas object still resolves at the centre the renderer reports.
      const hits = await page.eval(`(() => { const r = window.__bhootBoot.renderer, rep = window.__bhoot.sceneReport(), rect = document.getElementById("scene").getBoundingClientRect();
        return rep.hits.filter((h) => h.active && h.center).map((h) => ({ event: h.event, centre: h.center, picked: r.pick(h.center[0] - rect.left, h.center[1] - rect.top), inView: h.center[0] >= 0 && h.center[0] <= innerWidth && h.center[1] >= 0 && h.center[1] <= innerHeight })); })()`);
      const bad = hits.filter((h) => h.picked !== h.event && h.inView);
      log.rotations.push({ at: state, to: rot.to, layout: row, sameState, hits, pickMismatches: bad.length });
      if (!sameState) fail(`rotation at ${state} changed the story state or the enabled interactions: ${JSON.stringify([before, after])}`);
      if (bad.length) fail(`rotation at ${state}: ${bad.length} enabled object(s) no longer resolve at their reported centre: ${JSON.stringify(bad)}`);
      await tagsCheck(`after rotating to ${rot.to.join("x")} at ${state}`);
      await shot(`rotated-${rot.to.join("x")}-${state}`);
    }
  };

  const t0 = Date.now();
  try {
    if (desktop) await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    else await emulateTouchDevice(page, { width, height, dpr });
    const tg = Date.now();
    await page.goto(server.origin + "/?qa=1", { timeout: 60000 });
    await page.waitFor(`!document.getElementById("enter").disabled`, 60000, "ENTER");
    log.enterEnabledMs = Date.now() - tg;
    await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 60000, "ready");
    await sleep(500);
    await layoutCheck("title");
    await shot("title");
    const enter = await page.eval(`(() => { const r = document.getElementById("enter").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height), top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === document.getElementById("enter") }; })()`);
    if (!enter.top) fail("ENTER is covered");
    if (enter.h < 44) fail(`ENTER is ${enter.w}x${enter.h}`);
    const tStart = Date.now();
    await tap(enter);
    await page.waitFor(`window.__bhoot && window.__bhoot.state !== "LOADING"`, 30000, "wired");
    await page.eval(`(() => {
      window.__dlog = []; const d = window.__bhoot.director, o = d.dispatch.bind(d);
      d.dispatch = (e) => { window.__dlog.push({ t: performance.now(), type: e && e.type }); return o(e); };
    })()`);
    await until((s) => s.mission, "mission card", 8000).catch(() => log.notes.push("mission card not visible"));
    await sleep(600);
    await layoutCheck("mission card");
    await shot("mission-card");
    await press("#mission-start", "Start investigating");
    // ARRIVAL: the ringing telephone
    await until((s) => s.state === "ARRIVAL" || s.state === "WARNING", "ARRIVAL");
    await ready("PICK_UP_RECEIVER");
    await sleep(500);
    await shot("telephone-waiting");
    if (settingsProbe) await probeSettings(page, log, fail, shot);
    await wordsCheck("the ringing telephone");
    if (!desktop) {
      // Gestures that must NOT act: a drag that starts on the object, and a second finger joining (a pinch).
      const p0 = await page.eval(FIND("PICK_UP_RECEIVER"));
      if (p0 && p0.x !== undefined) {
        const n0 = await page.eval(`window.__dlog.length`);
        await dragFrom(page, { x: p0.x, y: p0.y }, { x: p0.x + 40, y: p0.y + 32 }, 6);
        await sleep(300);
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p0.x, y: p0.y, id: 1 }, { x: Math.min(width - 4, p0.x + 70), y: p0.y + 12, id: 2 }] });
        await sleep(80);
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await sleep(400);
        const acted = (await page.eval(`window.__dlog.length`)) - n0;
        log.gestures = { dragAndPinchDispatched: acted, stateAfter: (await snap()).state };
        if (acted !== 0) fail(`a drag or a two-finger gesture on the telephone dispatched ${acted} event(s)`);
      } else log.notes.push("gesture probe: the telephone had no tappable point");
    }
    await canvasTap("PICK_UP_RECEIVER", "telephone");
    await gotIt("warning note");
    // Readiness: an object the camera is still moving toward answers with its reason, never a dead tap and never a queued action.
    if (!desktop) {
      const end = Date.now() + 2500;
      for (;;) {
        const s = await snap();
        if (s.moving && s.enabled.includes("SELECT_SLIP")) {
          const pt = await page.eval(FIND("SELECT_SLIP"));
          if (pt && pt.x !== undefined) {
            const n0 = await page.eval(`window.__dlog.length`);
            await tapAt(page, pt);
            await sleep(150);
            const toast = await page.eval(`(() => { const t = document.querySelector(".pick-toast"); return t && t.dataset.show === "1" ? t.textContent : null; })()`);
            const acted = (await page.eval(`window.__dlog.length`)) - n0;
            log.readiness = { toast, dispatched: acted };
            if (!toast) fail("a tap while the camera was moving showed no readiness message");
            if (acted !== 0) fail(`a tap while the camera was moving dispatched ${acted} event(s)`);
          }
          break;
        }
        if (Date.now() > end || (!s.moving && s.enabled.includes("SELECT_SLIP"))) { log.notes.push("readiness probe: the camera had already arrived (not exercised in this run)"); break; }
        await sleep(30);
      }
    }
    await maybeRotate("CHECK_IN_READY");
    // CHECK_IN_READY: sign the slip (one deliberate double tap on the first run: it must still be ONE request)
    await canvasTap("SELECT_SLIP", "registration slip", { double: doubleTapFirstSlip });
    await until((s) => s.state === "ACKNOWLEDGEMENT_LOST", "ACKNOWLEDGEMENT_LOST");
    await sleep(1400);
    await shot("ack-lost");
    await until((s) => s.state === "RETRY_DECISION", "RETRY_DECISION");
    await maybeRotate("RETRY_DECISION");
    await ready(branch === "4A" ? "CHOOSE_NEW_SLIP" : "CHOOSE_CARBON");
    await sleep(700);
    await shot("retry-decision");
    if (branch === "4A") await canvasTap("CHOOSE_NEW_SLIP", "fresh slip pad (retry on a new slip)");
    else {
      await canvasTap("CHOOSE_CARBON", "carbon corner");
      await until((s) => s.state === "RECONSTRUCTION_READY", "RECONSTRUCTION_READY");
      await ready("CHOOSE_RECONSTRUCT");
      await sleep(900);
      await shot("carbon-reconstruct");
      await canvasTap("CHOOSE_RECONSTRUCT", "carbon sheet (reconstruct)");
    }
    await until((s) => s.state === "DUPLICATE_CONFIRMED", "DUPLICATE_CONFIRMED");
    await waitFx("guestbookSecondEntry", 30000).then(async () => { await sleep(1400); await shot("duplicate-landed"); }).catch(() => log.notes.push("no second entry"));
    await until((s) => s.state === "APPARITION_MANIFESTED", "APPARITION_MANIFESTED");
    await ready("INSPECT_APPARITION");
    await sleep(500);
    await maybeRotate("APPARITION_MANIFESTED");
    await shot("apparition");
    await canvasTap("INSPECT_APPARITION", "the figure");
    await until((s) => s.state === "BHOOT_VISION_READY", "BHOOT_VISION_READY");
    await ready("CHOOSE_CAUSE_SECOND_SLIP");
    await sleep(800);
    await shot("challenge");
    if (branch === "4A") {
      await canvasTap("CHOOSE_CAUSE_BELL", "WRONG cause: the bell");
      await sleep(700);
      await shot("wrong-cause");
    }
    await canvasTap("CHOOSE_CAUSE_SECOND_SLIP", "cause: second slip");
    await ready("ACTIVATE_LENS");
    await sleep(900);
    await canvasTap("ACTIVATE_LENS", "Bhoot Vision lens");
    await until((s) => s.state === "REALITY_REVEAL", "REALITY_REVEAL");
    let step = 0;
    let toured = false;
    for (;;) {
      const s = await until((x) => x.vw || x.state !== "REALITY_REVEAL", "vision waiting");
      if (s.state !== "REALITY_REVEAL") break;
      await sleep(900);
      if (!(await snap()).vw) continue;
      step++;
      if (step === 2 || step === 5) await shot(`vision-step-${step}`);
      if (quickTour && step === 3 && !toured) {
        toured = true;
        const q = await page.eval(`(() => { const b = document.querySelector(".bv-quicktour"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height), top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b }; })()`);
        if (q) {
          if (q.h < 44 || q.w < 44) fail(`Quick tour is ${q.w}x${q.h}`);
          if (!q.top) fail("Quick tour is covered");
          await tapAction("Quick tour", q, { kind: "button", settle: 700 });
          continue;
        }
        log.notes.push("no Quick tour button at step 3");
      }
      const info = await page.eval(`(() => { const w = window.__bhoot.visionWaiting; if (!w || !w.screen) return null; const el = document.elementFromPoint(w.screen.x, w.screen.y); return { x: w.screen.x, y: w.screen.y, idx: w.index, top: el ? el.tagName + "#" + el.id + "." + el.className : null }; })()`);
      if (!info) { log.notes.push(`vision step ${step}: no screen point; used the Inspect button`); await press(".bv-inspect", `vision step ${step} (Inspect button)`); continue; }
      const row = await tapAction(`vision step ${step} (idx ${info.idx})`, info, { kind: "canvas", settle: 600 });
      row.top = info.top;
      const after = await snap();
      if (after.vw && after.vw.index === info.idx) {
        log.notes.push(`vision step ${step}: the tap at (${Math.round(info.x)},${Math.round(info.y)}) over ${info.top} did not inspect; used the Inspect button`);
        await press(".bv-inspect", `vision step ${step} (Inspect button, fallback)`);
      }
      if (step > 14) throw new Error("vision loop");
    }
    await until((s) => s.state === "ROOT_CAUSE_DISCOVERED" || s.state === "REPAIR_DECISION", "ROOT_CAUSE_DISCOVERED");
    await sleep(1200);
    await shot("what-if");
    await until((s) => s.enabled.includes("PROCEED_TO_REPAIR"), "PROCEED_TO_REPAIR enabled");
    await sleep(1500);
    await press(`#accessible-layer [data-event="PROCEED_TO_REPAIR"]`, "Choose the repair");
    await until((s) => s.state === "REPAIR_DECISION", "REPAIR_DECISION");
    await maybeRotate("REPAIR_DECISION");
    await ready("CHOOSE_REUSE_SLIP");
    await sleep(700);
    await shot("repair-decision");
    await wordsCheck("the repair decision");
    if (branch === "4A") {
      await canvasTap("CHOOSE_CREATE_SLIP", "WRONG repair: a new slip");
      await sleep(900);
      await shot("wrong-repair");
    }
    await canvasTap("CHOOSE_REUSE_SLIP", "repair: the original slip");
    await waitFx("repairResult", 90000);
    // the YOUR REPAIR result: measured while it is on screen
    if (!desktop) await until((s) => s.sheet, "result sheet", 8000).catch(() => fail("the YOUR REPAIR result sheet never appeared"));
    await sleep(1300);
    log.repairCard = await page.eval(`(() => {
      const sheet = document.getElementById("result-sheet");
      const fig = sheet && sheet.querySelector(".result-sheet__figure"), word = sheet && sheet.querySelector(".result-sheet__word"), btn = sheet && sheet.querySelector(".result-sheet__continue");
      const r = sheet ? sheet.getBoundingClientRect() : null, b = btn ? btn.getBoundingClientRect() : null;
      const px = (el) => el ? parseFloat(getComputedStyle(el).fontSize) : 0;
      return { present: !!sheet, rect: r && [r.left, r.top, r.right, r.bottom].map(Math.round), viewport: [innerWidth, innerHeight],
        figures: sheet ? [...sheet.querySelectorAll(".result-sheet__figure")].map((e) => e.textContent) : [], words: sheet ? [...sheet.querySelectorAll(".result-sheet__word")].map((e) => e.textContent) : [],
        figurePx: px(fig), wordPx: px(word), continue: b && [Math.round(b.width), Math.round(b.height)], continueCentre: b && [b.left + b.width / 2, b.top + b.height / 2],
        continueTop: b ? (() => { const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e === btn; })() : false,
        label: sheet && sheet.getAttribute("aria-label"), text: sheet && sheet.innerText };
    })()`);
    await shot("repair-card");
    const rc = log.repairCard;
    if (rc.present && desktop) fail("the result sheet appeared on a desktop window");
    if (rc.present) {
      if (rc.rect[0] < 0 || rc.rect[1] < 0 || rc.rect[2] > rc.viewport[0] || rc.rect[3] > rc.viewport[1]) fail(`the result sheet leaves the viewport: ${JSON.stringify(rc.rect)} in ${rc.viewport}`);
      if (rc.figurePx < 28 || rc.wordPx < 14) fail(`the result sheet text is small: figures ${rc.figurePx}px, words ${rc.wordPx}px`);
      if (!rc.continue || rc.continue[0] < 44 || rc.continue[1] < 44) fail(`Continue is ${rc.continue}`);
      if (!rc.continueTop) fail("Continue is covered");
      if (rc.continueCentre && rc.continueCentre[1] < rc.viewport[1] * 0.45) fail(`Continue is above the middle of the screen (y ${Math.round(rc.continueCentre[1])} of ${rc.viewport[1]}): out of thumb reach`);
      if (!/2 attempts/.test(rc.label || "") || !/1 operation/.test(rc.label || "") || !/1 record/.test(rc.label || "")) fail(`the sheet does not carry the verified counts: ${rc.label}`);
    }
    // the 3D card on the desk, too: where it is on screen, how wide
    log.deskCard = await page.eval(`(() => { const r = window.__bhootBoot.renderer; const c = r.hero.objects.deskCard; const THREE_Vector3 = r.camera.position.constructor; const box = (() => { const b = r.hero.bounds.deskCard; return b; })();
      const pts = []; for (let i = 0; i < 8; i++) pts.push(new THREE_Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(r.camera));
      const xs = pts.map((p) => (p.x + 1) / 2), ys = pts.map((p) => (1 - p.y) / 2);
      return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)], widthShare: Math.max(...xs) - Math.min(...xs), anchor: window.__bhootBoot.cameraDirector.anchor }; })()`);
    // Continue by thumb. The story goes on by itself; the sheet only closes.
    const cont = rc.present ? { x: rc.continueCentre[0], y: rc.continueCentre[1] } : null;
    if (cont) {
      const stateBefore = (await snap()).state;
      const row = await tapAction("Continue (YOUR REPAIR sheet)", cont, { kind: "button", settle: 300 });
      row.requests.length && fail(`closing the result sheet sent ${row.requests.length} request(s)`);
      const gone = !(await snap()).sheet;
      if (!gone) fail("Continue did not close the result sheet");
      if ((await snap()).state === "ERROR_RECOVERY") fail("closing the result sheet disturbed the story");
      log.sheetClosedInState = stateBefore;
    }
    await waitFx("apparitionDissolve", 60000).then(async () => { await sleep(1200); await shot("dissolve"); }).catch(() => log.notes.push("no dissolve"));
    await waitFx("clearBellStrike", 60000).then(async () => { await sleep(350); await shot("clear-bell"); }).catch(() => log.notes.push("no clear bell"));
    await waitFx("lightingC", 60000).then(async () => { await sleep(4000); await shot("dawn"); }).catch(() => log.notes.push("no dawn"));
    await gotIt("final");
    await until((s) => s.state === "CASE_COMPLETE", "CASE_COMPLETE");
    log.elapsedMs = Date.now() - tStart;
    log.reached = "CASE_COMPLETE";
    await maybeRotate("CASE_COMPLETE");
    await until((s) => s.pill, "pill", 15000);
    await sleep(500);
    await shot("pill");
    await press("#open-case-report", "Open the case report");
    await page.waitFor(`!document.getElementById("case-report").hidden && document.getElementById("case-report").children.length > 0`, 8000, "report");
    await sleep(600);
    await shot("case-report-open");
    // The long report scrolls inside its own panel, by finger, and never moves the page.
    log.report = await page.eval(`(() => { const p = document.getElementById("case-report"); const se = document.scrollingElement; const r = p.getBoundingClientRect();
      const cs = getComputedStyle(p); return { scrollable: p.scrollHeight > p.clientHeight, scrollHeight: p.scrollHeight, clientHeight: p.clientHeight, overflowY: cs.overflowY, overscroll: cs.overscrollBehaviorY,
        rect: [r.left, r.top, r.right, r.bottom].map(Math.round), viewport: [innerWidth, innerHeight], pageScroll: [se.scrollWidth, se.scrollHeight], backSize: (() => { const b = p.querySelector(".case-report__back"); if (!b) return null; const q = b.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height)]; })() }; })()`);
    const rp = log.report;
    if (rp.rect[0] < 0 || rp.rect[2] > rp.viewport[0] || rp.rect[1] < 0 || rp.rect[3] > rp.viewport[1]) fail(`the case report leaves the viewport ${JSON.stringify(rp.rect)}`);
    if (rp.overflowY !== "auto" && rp.overflowY !== "scroll" && !desktop) fail(`case report overflow-y is ${rp.overflowY}`);
    if (rp.overscroll !== "contain" && !desktop) fail(`case report overscroll-behavior is ${rp.overscroll}`);
    if (rp.scrollable && !desktop) {
      const from = { x: width / 2, y: height * 0.7 };
      await dragFrom(page, from, { x: from.x, y: from.y - height * 0.45 }, 10);
      await sleep(400);
      log.reportScroll = await page.eval(`(() => { const p = document.getElementById("case-report"); const se = document.scrollingElement; return { panelTop: Math.round(p.scrollTop), pageY: Math.round(se.scrollTop), pageH: se.scrollHeight, inner: innerHeight }; })()`);
      if (log.reportScroll.panelTop <= 0) fail("a finger drag did not scroll the case report panel");
      if (log.reportScroll.pageY !== 0 || log.reportScroll.pageH > log.reportScroll.inner) fail(`the page scrolled behind the report: ${JSON.stringify(log.reportScroll)}`);
    } else log.notes.push("the case report fits without scrolling at this size");
    // scroll back to the top by finger, then Back is where the thumb expects it
    if (rp.scrollable && !desktop) { await dragFrom(page, { x: width / 2, y: height * 0.25 }, { x: width / 2, y: height * 0.85 }, 12); await sleep(300); }
    await press("#case-report .case-report__back", "Back to the room");
    await page.waitFor(`document.getElementById("case-report").hidden && !document.getElementById("open-case-report").hidden`, 5000, "back");
    log.states = await page.eval(`(() => { const s = []; for (const r of window.__bhoot.records) if (r.type === "state" && s[s.length - 1] !== r.state) s.push(r.state); return s; })()`);
    await layoutCheck("end");
  } catch (e) {
    log.reached = log.reached ?? "STOPPED";
    log.error = String(e.message || e).slice(0, 500);
    try { log.stoppedState = (await snap())?.state; await shot("FAILED"); } catch { /* the page is gone */ }
  }
  log.totalMs = Date.now() - t0;
  log.requests = apiNow();
  log.failedRequests = page.failures.length;
  log.exceptions = page.exceptions.slice(0, 5);
  log.consoleErrors = page.consoleErrors.slice(0, 5);
  await page.close();
  return log;
}

// Sound, Volume, Subtitles, Reduced effects, Graphics, Notes, by finger. Called once, before the first interaction.
async function probeSettings(page, log, fail, shot) {
  const probe = { checked: [] };
  const rectOf = (sel) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const t = el.closest("label, .ctl") || el; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height), top: (() => { const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && (t === e || t.contains(e)); })() }; })()`);
  const stored = () => page.eval(`JSON.parse(localStorage.getItem("bhoottrace.settings") || "{}")`);
  const gear = await rectOf("#settings-toggle");
  if (!gear || gear.w < 44 || gear.h < 44) fail(`settings gear ${JSON.stringify(gear)}`);
  await tapAt(page, gear);
  await sleep(350);
  const open = await page.eval(`document.getElementById("controls-panel").dataset.open === "1" && document.getElementById("settings-toggle").getAttribute("aria-expanded") === "true"`);
  if (!open) fail("tapping the gear did not open the settings panel");
  await shot("settings-open");
  const sizes = {};
  for (const sel of ["#set-sound", "#set-volume", "#set-subtitles", "#set-reduced-effects", "#set-graphics", "#tech-info-toggle"]) {
    const r = await rectOf(sel);
    sizes[sel] = r && [r.w, r.h];
    if (!r) fail(`${sel} missing`);
    else {
      if (r.h < 44 || r.w < 44) fail(`${sel} is ${r.w}x${r.h}, under 44x44`);
      if (!r.top) fail(`${sel} is covered`);
    }
  }
  probe.sizes = sizes;
  // Sound: a finger on the pill flips the real switch and the saved setting.
  const before = await stored();
  await tapAt(page, await rectOf("#set-sound"));
  await sleep(300);
  const afterSound = await stored();
  probe.sound = [before.sound, afterSound.sound];
  if (afterSound.sound === before.sound) fail("tapping Sound did not change the saved setting");
  await tapAt(page, await rectOf("#set-sound")); // and back
  await sleep(300);
  // Reduced effects and Subtitles the same way.
  const b2 = await stored();
  await tapAt(page, await rectOf("#set-reduced-effects"));
  await sleep(300);
  const a2 = await stored();
  probe.reduced = [b2.reducedEffects, a2.reducedEffects];
  if (a2.reducedEffects === b2.reducedEffects) fail("tapping Reduced effects did not change the saved setting");
  await tapAt(page, await rectOf("#set-reduced-effects"));
  await sleep(300);
  // Volume: a finger on the slider moves it.
  const vol = await page.eval(`(() => { const el = document.getElementById("set-volume"); const r = el.getBoundingClientRect(); return { x: r.left + r.width * 0.2, y: r.top + r.height / 2, v: el.value }; })()`);
  await tapAt(page, { x: vol.x, y: vol.y });
  await sleep(300);
  probe.volume = [vol.v, await page.eval(`document.getElementById("set-volume").value`)];
  if (probe.volume[0] === probe.volume[1]) fail("tapping the Volume slider did not move it");
  // Graphics: the select is a native control; set each mode the way a chosen option does, and check it applies live.
  probe.graphics = [];
  for (const mode of ["LOW", "BALANCED", "HIGH", "AUTO"]) {
    const q = await page.eval(`(() => { const s = document.getElementById("set-graphics"); s.value = ${JSON.stringify(mode)}; s.dispatchEvent(new Event("change", { bubbles: true })); const r = window.__bhootBoot.renderer.getQuality(); return { mode: r.mode, preset: r.preset, ratio: r.pixelRatio }; })()`);
    probe.graphics.push({ asked: mode, ...q });
    if (q.mode !== mode) fail(`Graphics ${mode} resolved to ${q.mode}`);
    await sleep(250);
  }
  // Close again by finger.
  await tapAt(page, await rectOf("#settings-toggle"));
  await sleep(350);
  const closed = await page.eval(`document.getElementById("controls-panel").dataset.open !== "1"`);
  if (!closed) fail("tapping the gear again did not close the settings panel");
  log.settingsProbe = probe;
}
