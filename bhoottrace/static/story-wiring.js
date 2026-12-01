// BhootTrace 1.0, "The Guest Who Never Left": story wiring (task 10.7).
//
// bootstrap.js awaits wireStory({ ctx }) once, inside the T-04 (#enter) click handler, after
// audio.unlock() has run. It builds ONE Story_Director and connects every existing module to it:
// effects, bhoot-vision, audio, dialogue, accessible layer, guide, case report, camera, and the
// canvas raycasts (3D) or the Fallback_Scene (no WebGL). Returns true when the story is wired
// (bootstrap then ends the Identity_Frame).
//
// ctx, built by bootstrap.js:
//   mode               "3d" | "fallback"
//   settings           { sound, volume (0-100), subtitles, reducedEffects, graphics } (live object)
//   onSettings(fn)     fn(settings, changedKey) on every Settings change; returns unsubscribe
//   connection         connection.js handle; isReady() is false until a real HTTP 200 { ready: true }
//   onHealthOk(fn)     fn() when the connection becomes ready (immediately if it already is)
//   api                createApi({}) instance (the one the connection uses)
//   renderer, cameraDirector   3D mode only (bootstrap drives cameraDirector.update every frame)
//   fallback           the placeholder fallback handle (fallback mode only; replaced here)
//   getAudio()         Promise of the Audio_Director (null if unavailable)
//   setPhase, enterButton, doc, qa, boot
//
// Handshakes (the director waits for ANIMATION_DONE after a `presentation` message):
//   effects.js   camera-to-desk, note, signing, carbon-lift, duplicate, apparition,
//                wrong-repair-warning, rewind, held-bell, verified, exorcism -> onDone(name)
//   bhoot-vision t14-label -> onDone(name)
//   camera-to-desk is sent only when the effects' arrival, the camera move AND the ring (RING_MS)
//   have all finished. Any other presentation gets a host timer (FALLBACK_PRESENTATION_MS); owned
//   ones a long stall guard. One ANIMATION_DONE per presentation (deduped). In fallback mode
//   fallback-scene.js owns the handshakes and the host sends none.
// SKIP: effects.finish() (repeated until the skipped presentation's effect ends), vision.skip(),
//   cameraDirector.skip(), then { type: "SKIP" }.
// New night / replay: the director returns to READY with new pages; the page reloads so the room,
//   effects, vision and audio start from a clean state (documented in the 10.7 report).

import { createStoryDirector } from "./story-director.js";
import { RING_MS } from "./audio-director.js";
import { createEffects, OWNED_PRESENTATIONS } from "./effects.js";
import { createBhootVision } from "./bhoot-vision.js";
import { anchorForState } from "./camera-director.js";
import {
  createAccessibleLayer, findAccessibleElements, installAccessibleStyles, renderAccessibleLayer, REASON_TEXT,
} from "./accessible-layer.js";
import { createDialogue, renderDialogue } from "./dialogue.js";
import { createGuide } from "./guide.js";
import { createCaseBoard, createObjectTags, installSettingsMenu, renderCaseBoard, VIEW_WAIT, waitText } from "./case-board.js";
import { OPEN_REPORT_LABEL, buildCaseReport, installCaseReportStyles, loadCreditAssets, renderCaseReport } from "./case-report.js";
import { createAnnouncer, prefersReducedMotion } from "./ui-helpers.js";
import { createResultSheet } from "./result-sheet.js";

export const FALLBACK_PRESENTATION_MS = 1200; // a presentation nothing in this build animates
export const STALL_GUARD_MS = 30000;          // an owned presentation whose effect never reports
export const MISSION_ANNOUNCE = "The case. Something is creating guests who never arrived. Investigate the reception. Break the curse.";
export const PICK_DEBOUNCE_MS = 300;          // repeated canvas picks are ignored for this long
export const ACTION_LOCK_MS = 300;            // the same player action sent twice inside this window is sent once
export const TAP_SLOP_PX = 10;                // a press that moves further than this is a drag or a pinch, never a tap
export const PULSE_REPEAT_MS = 3000;          // hint ladder rung 1: the pulse repeats this often while it stays
const SKIP_BURST_MS = 3000;
export const TOAST_MS = 2200;                 // a "not ready yet" reason stays this long beside the clicked object

let wired = null;

// The gear button must work on the title frame too; bootstrap.js imports this module at load.
if (typeof document !== "undefined") installSettingsMenu(document);

export function wireStory({ ctx }) {
  if (!wired) wired = build(ctx).catch((e) => { wired = null; throw e; });
  return wired;
}

async function build(ctx) {
  const doc = ctx.doc ?? document;
  const $ = (id) => doc.getElementById(id);
  const is3d = ctx.mode === "3d" && !!ctx.renderer;
  const settings = ctx.settings;
  const { renderer, cameraDirector } = ctx;
  let THREE = null;
  if (is3d) {
    THREE = await import("three");
    await renderer.ready; // the Hero_Objects exist from here on
  }
  const reduced = () => prefersReducedMotion({ setting: settings.reducedEffects });
  let enabledEvents = []; // the interactions the director lists as enabled now
  const touch = () => !!globalThis.matchMedia?.("(pointer: coarse)")?.matches; // asked at render time: "Tap" on touch screens, "Click" with a pointer

  // ---- the director ------------------------------------------------------------------
  const requests = [];
  const api = Object.fromEntries(Object.entries(ctx.api).map(([key, value]) => [key, typeof value === "function"
    ? (...args) => {
      let copy = null;
      try { copy = structuredClone(args); } catch { /* not cloneable: log the call only */ }
      requests.push({ method: key, args: copy, at: performance.now() });
      return value(...args);
    }
    : value]));
  const clock = {
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id), now: () => performance.now(),
  };
  const director = createStoryDirector({
    api, clock, settings: { reducedMotion: reduced(), muted: !settings.sound, skipAnimations: false, preset: renderer?.getQuality?.().preset ?? settings.graphics, playerPaced: true }, // the resolved preset (AUTO on a desktop is BALANCED)
  });
  const subscribe = (fn) => { for (const record of [...director.records]) fn(record); return director.on(fn); };
  const dispatchRaw = (event) => director.dispatch(event);

  // ---- the shared event builder (accessible buttons, canvas picks, fallback desk) ---------
  const eventFor = (type) => {
    if (type !== "SELECT_SLIP") return { type };
    const input = $("guest-name-input");
    return input ? { type, guest: input.value } : { type };
  };

  // ---- guide -------------------------------------------------------------------------
  // The Case Board (case-board.js) is the one place the Objective, Hint and progress are drawn.
  const guideEl = $("guide");
  let boardIntent = null;
  let evidenceOpen = false;
  const drawBoard = () => {
    renderCaseBoard(guideEl, boardIntent, { doc, expanded: evidenceOpen });
    if (guideEl) doc.documentElement.style.setProperty("--board-bottom", `${Math.ceil(guideEl.getBoundingClientRect().bottom)}px`);
  };
  const board = createCaseBoard({ reducedMotion: reduced, touch, onRender: (intent) => { boardIntent = intent; drawBoard(); } });
  guideEl?.addEventListener("click", (e) => {
    if (!e.target?.closest?.("#evidence-toggle")) return;
    evidenceOpen = !evidenceOpen;
    drawBoard();
  });
  // Hint ladder (guide.js): 5 s the object and its tag pulse, 10 s a hint line (the Case Board shows it),
  // 15 s the matching Accessible_Layer button is emphasised. Nothing is ever done for the player.
  let tags = null;
  let pulseTimer = null;
  let emphasisEvents = [];
  function applyEmphasis() {
    for (const node of doc.querySelectorAll?.("#accessible-layer [data-event]") ?? []) {
      if (node.tagName !== "BUTTON") continue;
      node.classList.toggle("hint-emphasis", emphasisEvents.includes(node.getAttribute("data-event")));
    }
  }
  function applyLadder(intent) {
    clearInterval(pulseTimer);
    pulseTimer = null;
    const events = intent?.highlight?.events ?? [];
    tags?.setPulse(reduced() ? null : events);
    if (events.length > 0 && !reduced() && renderer?.pulse) {
      renderer.pulse(events);
      pulseTimer = setInterval(() => renderer.pulse(events), PULSE_REPEAT_MS);
    }
    emphasisEvents = intent?.emphasis?.events ?? [];
    applyEmphasis();
  }
  const guide = createGuide({ clock, onRender: (intent) => { board.setObjective(intent); applyLadder(intent); } });
  // THE CASE card: shown after ENTER, stays until the player dismisses it ("Start investigating", Esc, or a click on it)
  // or first interacts with the scene (a press on the canvas or any action), then fades.
  const missionCard = $("mission-card");
  const onMissionKey = (e) => { if (e.key === "Escape") dismissMission(); };
  function dismissMission() {
    if (!missionCard || missionCard.hidden || missionCard.dataset.leaving === "1") return;
    missionCard.dataset.leaving = "1";
    doc.removeEventListener("keydown", onMissionKey);
    setTimeout(() => { missionCard.hidden = true; }, reduced() ? 0 : 650);
  }
  function showMission() {
    if (!missionCard) return;
    missionCard.hidden = false;
    delete missionCard.dataset.leaving;
    setTimeout(() => createAnnouncer($("live"))(MISSION_ANNOUNCE), 500); // after the first lines of ARRIVAL
    missionCard.addEventListener("click", dismissMission);
    doc.addEventListener("keydown", onMissionKey);
    ($("scene") ?? doc.body).addEventListener("pointerdown", dismissMission, { once: true, passive: true });
  }
  installSettingsMenu(doc);
  let ackWaiting = false; // a key clue line waits for "Got it" (needsAck): the stall guard must not finish the presentation under it
  // One player action is one request: the same interaction sent twice inside ACTION_LOCK_MS (a double tap, a tap that
  // lands on the canvas and its button) is sent once. The director also disables every interaction while a request is
  // pending, so this only closes the window between two taps. SKIP and LINE_DONE are not interactions and may repeat.
  const lastAction = new Map();
  const dispatch = (event) => {
    guide.activity();
    dismissMission();
    if (event?.type === "SKIP" || event?.type === "LINE_DONE") { ackWaiting = false; board.acknowledged(); }
    else if (typeof event?.type === "string" && enabledEvents.includes(event.type)) {
      const now = performance.now();
      const before = lastAction.get(event.type);
      if (before !== undefined && now - before < ACTION_LOCK_MS) return { accepted: false, reason: "debounced" };
      lastAction.set(event.type, now);
    }
    return dispatchRaw(event);
  };

  // ---- audio -------------------------------------------------------------------------
  const audio = await ctx.getAudio().catch(() => null);

  // ---- presentations: handshake bookkeeping ---------------------------------------------
  let current = null;       // { name, seq, sent, join, timer }
  let arrivalCamera = null;
  const owned = new Set(is3d ? [...OWNED_PRESENTATIONS, "t14-label"] : []);
  const stalls = [];
  let skipBurst = null;

  function sendDone(name, why) {
    if (!current || current.name !== name || current.sent) return false;
    current.sent = true;
    clock.clearTimer(current.timer);
    if (why === "stall") stalls.push({ name, seq: current.seq, at: performance.now() });
    const result = dispatchRaw({ type: "ANIMATION_DONE", name });
    setSkipVisible(false);
    return result?.accepted === true;
  }
  function finished(name, source) {
    if (!current || current.name !== name || current.sent) return;
    if (name === "camera-to-desk" && current.join) {
      current.join[source] = true;
      if (current.join.effects && current.join.camera && current.join.ring) sendDone(name, "join");
      return;
    }
    if (source === "effects" || source === "vision") sendDone(name, source);
  }
  function startPresentation(m) {
    clock.clearTimer(current?.timer);
    current = { name: m.name, seq: m.seq, sent: false, join: null, timer: null };
    setSkipVisible(true);
    if (ctx.mode === "fallback") return; // fallback-scene.js sends its own ANIMATION_DONE
    const name = m.name;
    if (name === "camera-to-desk") {
      current.join = { effects: false, camera: false, ring: false };
      Promise.resolve(arrivalCamera).then(() => finished(name, "camera"));
      clock.setTimer(() => finished(name, "ring"), RING_MS);
    }
    const guardMs = owned.has(name) ? STALL_GUARD_MS : FALLBACK_PRESENTATION_MS;
    const seq = m.seq;
    // The player sets the pace: a Bhoot Vision label waits for an inspection and a key clue waits for "Got it".
    // The guard re-arms while either is waiting; it only fires for a presentation that is really stuck.
    const arm = () => {
      current.timer = clock.setTimer(() => {
        if (current?.seq !== seq) return;
        if (owned.has(name) && (ackWaiting || (name === "t14-label" && vision?.waitingFor?.()))) return arm();
        sendDone(name, "stall");
      }, guardMs);
    };
    arm();
  }

  // ---- effects, vision ------------------------------------------------------------------
  let effects = null;
  let vision = null;
  if (is3d) {
    effects = createEffects({
      THREE, renderer, room: renderer.room, hero: renderer.hero, camera: renderer.camera, audio,
      onDone: (name) => finished(name, "effects"), reducedMotion: reduced(),
      requestCamera: (name) => cameraDirector?.moveTo(name, { reducedMotion: reduced() }),
    });
    let visionLayer = $("vision-layer");
    if (!visionLayer) {
      visionLayer = doc.createElement("div");
      visionLayer.id = "vision-layer";
      Object.assign(visionLayer.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "1" });
      doc.body.appendChild(visionLayer);
    }
    vision = createBhootVision({
      THREE, renderer, room: renderer.room, hero: renderer.hero, camera: renderer.camera, container: visionLayer, audio,
      reducedMotion: reduced(), lowPreset: settings.graphics === "LOW", onDone: (name) => finished(name, "vision"), playerPaced: true,
      frameSource: ctx.onFrame,
      requestCamera: (name) => cameraDirector?.moveTo(name, { reducedMotion: reduced() }),
    });
    if (renderer.getLightingState?.() !== "A") renderer.setLightingState("A", { durationMs: 0 });
  }

  // ---- skip --------------------------------------------------------------------------------
  const skipButton = doc.createElement("button");
  skipButton.type = "button";
  skipButton.id = "skip-presentation";
  skipButton.className = "bt-a11y-button";
  skipButton.setAttribute("data-event", "SKIP");
  skipButton.textContent = "Skip";
  skipButton.hidden = true;
  ($("accessible-layer")?.parentElement ?? doc.body).insertBefore(skipButton, $("accessible-layer"));
  let skipWanted = false;
  function setSkipVisible(on) {
    if (on !== undefined) skipWanted = on;
    skipButton.hidden = !(skipWanted && !dialogue.intent.skipControl.visible);
  }
  function skipEverything() {
    const target = current && !current.sent ? current.name : null;
    effects?.finish();
    vision?.skip();
    cameraDirector?.skip();
    if (effects && target && owned.has(target)) { // an effect chain has several steps: keep finishing until it ends
      const start = performance.now();
      clearInterval(skipBurst);
      skipBurst = setInterval(() => {
        effects.finish();
        if (performance.now() - start > SKIP_BURST_MS || !current || current.name !== target || current.sent) {
          clearInterval(skipBurst);
          skipBurst = null;
        }
      }, 50);
    }
    return dispatch({ type: "SKIP" });
  }
  skipButton.addEventListener("click", skipEverything);

  // ---- dialogue + accessible layer ------------------------------------------------------------
  installAccessibleStyles(doc);
  installCaseReportStyles(doc);
  const elements = findAccessibleElements(doc);
  const layer = createAccessibleLayer({
    dispatch, eventFor, ownsSkip: true, omit: ["ENTER"],
    skipLine: () => {
      const result = dialogue.skip();
      if (result?.accepted) effects?.finish();
      return result;
    },
    onRender: (intent) => { renderAccessibleLayer({ ...elements, activate: layer.activate }, intent); applyEmphasis(); },
  });
  const dialogue = createDialogue({
    dispatch: (event) => dispatch(event),
    currentLine: () => director.context.line,
    settings: { muted: !settings.sound, subtitles: settings.subtitles },
    onIntent: (intent) => {
      layer.dialogue(intent); // transcript, live region, "Skip line"
      renderDialogue({ subtitle: $("subtitles"), doc }, intent); // the written line itself is drawn by effects.js
      setSkipVisible();
    },
  });

  // ---- case report ---------------------------------------------------------------------------
  const reportEl = $("case-report");
  let creditAssets = null;
  loadCreditAssets().then((assets) => { creditAssets = assets; }).catch(() => {});
  // CASE_COMPLETE does not cover the dawn room: a small pill opens the report, and "Back to the room" closes it again.
  const reportPill = doc.createElement("button");
  reportPill.type = "button";
  reportPill.id = "open-case-report";
  reportPill.className = "case-report-pill";
  reportPill.textContent = OPEN_REPORT_LABEL;
  reportPill.hidden = true;
  doc.body.appendChild(reportPill);
  function showReport(on) {
    if (!on) { reportPill.hidden = true; return renderCaseReport(reportEl, null, { doc }); }
    renderCaseReport(reportEl, buildCaseReport(director.context, { assets: creditAssets }), {
      dispatch, doc, onBack: () => { reportPill.hidden = false; reportPill.focus?.(); },
    });
    reportPill.hidden = true;
    return reportEl;
  }
  reportPill.addEventListener("click", () => showReport(true));

  // The verified counts as a large card on phones (result-sheet.js); it listens for effects.js "bhoot:repair-result".
  const resultSheet = createResultSheet({ doc });

  // ---- interactions on the canvas -----------------------------------------------------------
  tags = is3d && $("object-tags") ? createObjectTags({ doc, THREE, renderer, layer: $("object-tags"), touch }) : null;
  let offered = [];           // every interaction the state lists, enabled or not (the readiness of each target)
  let cameraMoving = false;
  // Readiness: a target the player cannot use yet shows a dim "…" tag with the reason; it turns bright when ready.
  const syncTags = () => tags?.update(offered.map((item) => ({
    ...item, wait: item.enabled === true ? (cameraMoving ? VIEW_WAIT : null) : waitText(item.reason),
  })));
  if (tags) {
    ctx.onFrame?.(() => {
      const moving = !!cameraDirector?.moving;
      if (moving !== cameraMoving) { cameraMoving = moving; syncTags(); }
      tags.frame();
    });
  }
  // A click on an object that exists but is not ready gets a short reason beside it, never silence. Nothing is queued.
  const toast = doc.createElement("div");
  toast.className = "pick-toast";
  toast.setAttribute("aria-hidden", "true");
  let toastTimer = null;
  $("object-tags")?.appendChild(toast);
  function showToast(text, x, y) {
    toast.textContent = text;
    const layerBox = $("object-tags")?.getBoundingClientRect();
    const w = layerBox?.width || globalThis.innerWidth || 1280;
    const h = layerBox?.height || globalThis.innerHeight || 720;
    const half = Math.min(144, w * 0.43);
    toast.style.transform = `translate(${Math.min(Math.max(x, half), w - half).toFixed(0)}px, ${Math.min(Math.max(y - 58, 70), h - 120).toFixed(0)}px) translateX(-50%)`;
    toast.dataset.show = "1";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.dataset.show = "0"; }, TOAST_MS);
  }
  const reasonOf = (item) => waitText(item.reason) ?? REASON_TEXT[item.reason] ?? REASON_TEXT.unavailable;
  if (vision) ctx.onFrame?.(() => board.setVisionWaiting(!!vision.waitingFor?.())); // the player inspects, the board says so
  function syncInteractions(list) {
    offered = Array.isArray(list) ? list.filter((item) => item && typeof item.event === "string") : [];
    enabledEvents = offered.filter((item) => item.enabled === true).map((item) => item.event);
    renderer?.setEnabledInteractions(enabledEvents);
    syncTags();
  }

  // ---- director messages -----------------------------------------------------------------------
  let tension = 0;
  let started = false;
  subscribe((m) => {
    if (m.type === "state") {
      tension = m.tension ?? tension;
      setSkipVisible(false);
      syncInteractions(m.interactions);
      if (cameraDirector && m.state !== "LOADING" && m.state !== "READY") { // the title dolly keeps running until ENTER
        const anchor = anchorForState(m.state, { current: cameraDirector.anchor, focus: m.state === "CHECK_IN_READY" });
        if (anchor) {
          const move = cameraDirector.moveTo(anchor);
          if (m.state === "ARRIVAL") arrivalCamera = move;
        }
      }
      if (m.state !== "REPAIR_VERIFIED" && m.state !== "EXORCISM") resultSheet.hide(); // the Case Report has the result from here
      if (m.state === "CASE_COMPLETE") { if (reportEl) reportEl.hidden = true; reportPill.hidden = false; } else showReport(false);
      if (m.state === "READY" && started) setTimeout(() => location.reload(), 50); // a new night: clean room
    } else if (m.type === "interactions") {
      syncInteractions(m.interactions);
    } else if (m.type === "presentation") {
      if (m.phase === "start") startPresentation(m);
      else if (current && current.name === m.name) setSkipVisible(false);
    }
  });
  if (audio) subscribe((m) => audio.handle(m));
  if (effects) subscribe((m) => effects.handle(m));
  if (vision) subscribe((m) => vision.handle(m));
  subscribe((m) => dialogue.handle(m));
  subscribe((m) => layer.handle(m));
  subscribe((m) => guide.handle(m));
  subscribe((m) => board.handle(m));
  subscribe((m) => { // key clue lines wait for the player's "Got it"
    if (m.type === "line") ackWaiting = m.needsAck === true;
    else if (m.type === "state") ackWaiting = false;
  });
  ctx.connection.on("status", (s) => guide.connection(s));

  // ---- pointer, keyboard, hover --------------------------------------------------------------------
  for (const type of ["pointerdown", "keydown", "pointermove"]) doc.addEventListener(type, () => guide.activity(), { passive: true });
  if (is3d) {
    const canvas = $("scene");
    // The canvas rectangle is read at the moment of each event, so a rotation or a resize can never leave a stale offset.
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let lastPick = -Infinity;
    // ONE input path for mouse, pen and finger: pointer events. A tap is a primary pointer that goes down and up on the
    // canvas without moving more than TAP_SLOP_PX and without a second finger joining (a pinch or a drag is never a tap).
    // There is no separate click or touch listener, so nothing can fire twice.
    let press = null; // { id, x, y, moved }
    const onTap = (e) => {
      // Bhoot Vision, player-paced: a tap on the object it waits for is its to consume, before any other pick.
      if (vision?.waitingFor?.() && vision.inspectAt?.(e.clientX, e.clientY)) return;
      const now = performance.now();
      if (now - lastPick < PICK_DEBOUNCE_MS) return;
      const [x, y] = local(e);
      const event = renderer.pick(x, y);
      if (event && enabledEvents.includes(event)) {
        if (cameraDirector?.moving) { showToast(VIEW_WAIT, e.clientX, e.clientY); return; } // the view is still moving: not ready, said out loud
        lastPick = now;
        layer.activate(event);
        return;
      }
      const any = renderer.pickAny?.(x, y, offered.map((item) => item.event));
      const item = any ? offered.find((entry) => entry.event === any) : null;
      if (item) showToast(reasonOf(item), e.clientX, e.clientY);
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (press && e.pointerId !== press.id) { press.moved = true; return; } // a second finger: a pinch, not a tap
      if (!e.isPrimary) return;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* a pointer that is already gone */ }
      if (e.pointerType === "touch") renderer.hover(...local(e)); // touch has no hover: a finger down strengthens the glow
    }, { passive: true });
    canvas.addEventListener("pointermove", (e) => {
      if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) press.moved = true;
      if (e.pointerType !== "touch") renderer.hover(...local(e));
    }, { passive: true });
    canvas.addEventListener("pointerup", (e) => {
      const mine = press && e.pointerId === press.id ? press : null;
      if (mine) press = null;
      if (e.pointerType === "touch") setTimeout(() => renderer.hover(-1, -1), 250); // and relaxes shortly after
      if (!mine || mine.moved || Math.hypot(e.clientX - mine.x, e.clientY - mine.y) > TAP_SLOP_PX) return;
      onTap(e);
    }, { passive: true });
    canvas.addEventListener("pointercancel", (e) => {
      if (press && e.pointerId === press.id) press = null;
      if (e.pointerType === "touch") setTimeout(() => renderer.hover(-1, -1), 250);
    }, { passive: true });
  }
  if (ctx.mode === "fallback") {
    try { ctx.fallback?.dispose?.(); } catch { /* the placeholder */ }
    const { mountFallbackScene } = await import("./fallback-scene.js");
    const fallback = mountFallbackScene({ doc, dispatch, eventFor });
    ctx.fallback = fallback;
    subscribe((m) => fallback.handle(m));
  }

  // ---- settings, display tick ---------------------------------------------------------------------------
  ctx.onSettings((s) => {
    const motion = reduced();
    effects?.setReducedMotion(motion);
    vision?.setReducedMotion(motion);
    vision?.setPreset(s.graphics);
    cameraDirector?.setReducedMotion(motion);
    dialogue.setSettings({ muted: !s.sound, subtitles: s.subtitles });
  });
  setInterval(() => { const now = clock.now(); dialogue.expire(now); layer.expire(now); }, 200);

  // ---- host events ------------------------------------------------------------------------------------------
  ctx.onHealthOk(() => dispatchRaw({ type: "HEALTH_OK" }));

  // ---- QA ---------------------------------------------------------------------------------------------------------
  if (ctx.qa) {
    window.__bhoot = {
      get state() { return director.state; },
      get tension() { return tension; },
      get records() { return director.records; },
      get effectsLog() { return effects ? effects.log : []; },
      get audioLog() { return audio ? audio.log : []; },
      get requests() { return requests; },
      get stalls() { return stalls; },
      get enabled() { return enabledEvents; },
      get context() { return director.context; },
      get vision() { return vision ? vision.report() : null; },
      get visionWaiting() { return vision?.waitingFor?.() ?? null; },
      sceneReport: () => renderer?.sceneReport(),
      dispatch, director, skip: skipEverything,
    };
  }

  // ---- go: ASSETS_READY, then T-04 (the click that got us here) -----------------------------------------------------------
  dispatchRaw({ type: "ASSETS_READY" });
  dispatchRaw({ type: "ENTER" });
  showMission();
  started = true;
  doc.body.dataset.entered = "1";
  return true;
}
