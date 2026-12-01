// BhootTrace 1.0, "The Guest Who Never Left": bootstrap v1 (task 8.7).
//
// Order: (1) start connection.js and bind Connection_Status, before any 3D asset;
// (2) read Settings; (3) detect WebGL: none -> labelled Fallback_Scene, else build the
// renderer, start the OPENING dolly, and on the first frame fade the CSS backdrop
// (body[data-phase="room"]) and enable T-04. Task 10.7 extends this through
// story-wiring.js wireStory({ ctx }), called from the T-04 click.
// Requirements 11.1, 11.3, 38.5-38.9, 41.1, 62.4, 62.8.

import { createApi } from "./api.js";
import { startConnection } from "./connection.js";
import { prefersReducedMotion } from "./ui-helpers.js";
import { wireStory } from "./story-wiring.js";
import { MODE_LABEL, SETTINGS_VERSION, migrateStoredGraphics } from "./quality-controller.js";

const t0 = performance.now();
const doc = document;
const $ = (id) => doc.getElementById(id);
const qa = new URLSearchParams(location.search).get("qa") === "1";
const ROOM_TIMEOUT_MS = 20000;
const STORE_KEY = "bhoottrace.settings";

// ---- (1) Connection first -----------------------------------------------------------
const api = createApi({});
const clock = { setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id) };
const connection = startConnection({ api, clock });

function renderConnection(s) {
  const box = $("connection-status");
  if (!box) return;
  box.dataset.state = s.phase === "ready" ? "ready" : s.phase === "unreachable" ? "failed" : "connecting";
  $("connection-text").textContent = s.detail && s.phase !== "ready" ? `${s.text} ${s.detail}` : s.text;
  $("connection-retry").hidden = !s.canRetry;
}
connection.on("status", renderConnection);
$("connection-retry")?.addEventListener("click", () => connection.retry());
const healthListeners = new Set();
connection.on("ready", () => {
  for (const fn of [...healthListeners]) { try { fn(); } catch (e) { console.error(e); } }
  window.dispatchEvent(new CustomEvent("bhoot:health-ok"));
});

// ---- (2) Settings -----------------------------------------------------------------
// graphics is a quality mode: AUTO | LOW | BALANCED (shown as "Medium") | HIGH. AUTO is the default (quality-controller.js).
const settings = { sound: true, volume: 80, subtitles: true, reducedEffects: false, graphics: "AUTO", gfxV: SETTINGS_VERSION };
let stored = null;
try { stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"); } catch { /* storage unavailable */ }
if (stored && typeof stored === "object") Object.assign(settings, stored);
settings.graphics = migrateStoredGraphics(stored); // a BALANCED saved by an older version was only the default, so it becomes AUTO
settings.gfxV = SETTINGS_VERSION;
const settingListeners = new Set();
const controls = {
  sound: ["set-sound", "checked"], volume: ["set-volume", "value"], subtitles: ["set-subtitles", "checked"],
  reducedEffects: ["set-reduced-effects", "checked"], graphics: ["set-graphics", "value"],
};
function persist() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* ignore */ } }
function applySettingsToPage() {
  doc.body.dataset.subtitles = settings.subtitles ? "on" : "off";
  doc.body.dataset.reducedEffects = settings.reducedEffects ? "on" : "off";
}
for (const [key, [id, prop]] of Object.entries(controls)) {
  const node = $(id);
  if (!node) continue;
  node[prop] = key === "volume" ? String(settings[key]) : settings[key];
  node.addEventListener("change", () => {
    settings[key] = prop === "checked" ? node.checked : key === "volume" ? Number(node.value) : node.value;
    persist(); applySettingsToPage();
    if (key === "sound" || key === "volume") applyAudioSettings(true);
    if (key === "graphics") applyGraphics();
    for (const fn of [...settingListeners]) fn(settings, key);
  });
}
applySettingsToPage();

// The Graphics choice applies live (no restart): pixel ratio, shadows and rain/dust density change at once.
// Anti-aliasing and texture detail are fixed when the page loads, so the message says so when that matters.
function applyGraphics() {
  const label = MODE_LABEL[settings.graphics] ?? settings.graphics;
  let note = `Graphics quality saved: ${label}.`;
  try {
    const result = ctx.renderer?.setQualityMode?.(settings.graphics);
    if (result) {
      ctx.boot.preset = result.preset;
      note = result.needsReload ? `Graphics set to ${label}. Anti-aliasing and texture detail change the next time the page loads.` : `Graphics set to ${label}.`;
    }
  } catch (e) { console.warn("graphics:", e?.message ?? e); }
  const live = $("live");
  if (live) live.textContent = note;
}

// ---- Audio: created lazily, never started before a gesture --------------------------
let audioPromise = null;
function getAudio() {
  audioPromise ??= import("./audio-director.js").then(({ createAudioDirector }) => createAudioDirector({
    AudioContext: window.AudioContext || window.webkitAudioContext,
    settings: { sound: settings.sound, volume: settings.volume / 100 },
  })).catch((e) => { console.warn("audio unavailable:", e?.message ?? e); return null; });
  return audioPromise;
}
// A hidden tab keeps its story state but should not keep sounding: suspend the audio context, resume on return.
doc.addEventListener("visibilitychange", () => {
  audioPromise?.then((audio) => audio?.setBackgrounded?.(doc.hidden)).catch(() => {});
});
async function applyAudioSettings(gesture) {
  const audio = await getAudio();
  if (!audio) return;
  audio.setVolume(settings.volume / 100);
  audio.setMuted(!settings.sound);
  if (gesture && settings.sound) audio.unlock();
}

// ---- Phases, T-04, shared context ---------------------------------------------------
const setPhase = (name) => { doc.body.dataset.phase = name; };
const frameListeners = new Set();
const ctx = {
  mode: "3d", settings, api, connection, renderer: null, cameraDirector: null, fallback: null,
  getAudio, setPhase, doc, qa, enterButton: $("enter"),
  boot: { firstFrameMs: null, preset: settings.graphics, reducedMotion: false },
  onSettings(fn) { settingListeners.add(fn); return () => settingListeners.delete(fn); },
  onHealthOk(fn) { healthListeners.add(fn); if (connection.isReady()) queueMicrotask(fn); return () => healthListeners.delete(fn); },
  onFrame(fn) { frameListeners.add(fn); return () => frameListeners.delete(fn); },
};
if (qa) {
  window.__bhootBoot = {
    get renderer() { return ctx.renderer; }, get cameraDirector() { return ctx.cameraDirector; }, connection,
    get mode() { return ctx.mode; }, get firstFrameMs() { return ctx.boot.firstFrameMs; },
    get preset() { return ctx.boot.preset; }, get quality() { return ctx.renderer?.getQuality?.() ?? null; }, ctx,
  };
}

function enableEnter() {
  const enter = $("enter");
  if (!enter || !enter.disabled) return;
  enter.disabled = false;
  const cue = $("enter-cue");
  if (cue) cue.hidden = true;
}
let entered = false;
$("enter")?.addEventListener("click", async () => {
  if (entered) return;
  entered = true;
  try {
    const audio = await getAudio(); // a failure here must not block the room
    if (audio) { audio.setMuted(!settings.sound); audio.setVolume(settings.volume / 100); if (settings.sound) audio.unlock(); }
  } catch (e) { console.warn("audio:", e?.message ?? e); }
  try {
    if ((await wireStory({ ctx })) === true) setPhase(ctx.mode === "fallback" ? "fallback" : "play");
  } catch (e) { console.error("story wiring failed:", e); }
  entered = false;
});

// ---- (3) WebGL or Fallback_Scene ----------------------------------------------------
function webglAvailable() {
  try {
    const probe = doc.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch { return false; }
}
let renderer = null;
let stopped = false;
function stopRenderer() {
  stopped = true;
  try { renderer?.stop(); renderer?.dispose(); } catch { /* ignore */ }
  renderer = null; ctx.renderer = null; ctx.cameraDirector = null;
}
async function mountFallback(reason) {
  if (ctx.mode === "fallback") return;
  stopRenderer();
  ctx.mode = "fallback"; ctx.boot.fallbackReason = reason;
  setPhase("fallback");
  try {
    const { mountFallbackScene } = await import("./fallback-scene.js");
    ctx.fallback = mountFallbackScene({ doc, dispatch: () => {} }); // director-less until 10.7
  } catch (e) { console.error("Fallback_Scene failed:", e); }
  setPhase("fallback");
  enableEnter();
}

// Requirement 38.5-38.9: after 20 s without a rendered room, offer LOW, the Fallback_Scene and a retry.
function offerRecovery() {
  if ($("room-timeout") || ctx.boot.firstFrameMs !== null || ctx.mode !== "3d") return;
  const box = doc.createElement("div");
  box.id = "room-timeout"; box.setAttribute("role", "status");
  box.className = "enter-cue";
  const msg = doc.createElement("p");
  msg.textContent = "The 3D room has not drawn yet. This device may be too slow for it. You can try Low graphics, use the 2D view, or try again.";
  box.append(msg);
  const add = (label, fn) => {
    const b = doc.createElement("button"); b.type = "button"; b.textContent = label;
    b.addEventListener("click", fn); box.append(b);
  };
  add("Use Low graphics", () => { settings.graphics = "LOW"; persist(); location.reload(); });
  add("Use the 2D fallback", () => { box.remove(); mountFallback("timeout"); });
  add("Try again", () => location.reload());
  ($("enter")?.closest(".entry") ?? doc.body).append(box);
}

async function startRoom() {
  const reduced = prefersReducedMotion({ setting: settings.reducedEffects });
  ctx.boot.reducedMotion = reduced;
  const timer = setTimeout(offerRecovery, ROOM_TIMEOUT_MS);
  try {
    const [{ createRenderer }, { createCameraDirector }] = await Promise.all([
      import("./renderer3d.js"), import("./camera-director.js"),
    ]);
    if (stopped) return;
    renderer = createRenderer($("scene"), settings.graphics, { reducedMotion: reduced });
    ctx.boot.preset = renderer.getQuality().preset; // what the mode resolved to (AUTO on a desktop is BALANCED)
    renderer.on("qualitychange", (q) => { ctx.boot.preset = q.preset; });
    const cameraDirector = createCameraDirector({
      obstacles: [...renderer.room.bounds, ...Object.values(renderer.hero?.bounds ?? {})], reducedMotion: reduced,
    });
    ctx.renderer = renderer; ctx.cameraDirector = cameraDirector;
    renderer.on("firstFrame", () => {
      clearTimeout(timer);
      ctx.boot.firstFrameMs = Math.round(performance.now() - t0);
      $("room-timeout")?.remove();
      if (doc.body.dataset.phase === "identity") setPhase("room");
      enableEnter();
    });
    renderer.on("contextlost", () => { if (ctx.boot.firstFrameMs === null) offerRecovery(); });
    cameraDirector.startOpeningDolly({ reducedMotion: reduced });
    let last = performance.now();
    // One frame loop: the renderer calls this just before each render (no second requestAnimationFrame).
    renderer.setFrameHook((now) => {
      if (stopped) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const { position, target, fov, blend } = cameraDirector.update(dt);
      renderer.setCameraPose({ position, target, fov, blend });
      for (const fn of [...frameListeners]) fn(dt, now);
    });
    renderer.start();
  } catch (e) {
    clearTimeout(timer);
    console.error("3D room failed to start:", e);
    mountFallback("renderer-error");
  }
}

if (webglAvailable()) startRoom(); else mountFallback("no-webgl");
