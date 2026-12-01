// BhootTrace mobile performance probe (diagnostic, not a pass/fail check).
//
//   node bhoottrace/browser_check/measure_perf.mjs <out.json> [config ...]
//
// Configs: desktop, mobile4x, mobile1x, mobile4x-low, mobile4x-ablate.
// Drives headless Chrome through cdp_harness.mjs against a throwaway Desk_Server,
// with device emulation (Emulation.setDeviceMetricsOverride, touch, optional CPU
// throttle). EVERYTHING HERE IS EMULATED on the host's graphics stack: it is NOT
// a physical phone. CPU throttle slows JavaScript and the main thread only; it does
// not slow the GPU.
//
// Per config it records: device facts, load cost (resources, bytes, first frame,
// ENTER ready), renderer facts (sceneReport), then frame-time windows (idle
// title screen, idle reception, apparition, Bhoot Vision, dawn) with rAF loop
// count, JS time per frame, render() CPU time, DOM mutations per second.
import fs from "node:fs";
import {
  launchBrowser, openPage, startServer, runChecks, sleep,
} from "./cdp_harness.mjs";

const CONFIGS = {
  desktop: { label: "desktop 1920x1080, dpr 1, no throttle", width: 1920, height: 1080, dpr: 1, mobile: false, throttle: 1 },
  mobile4x: { label: "mobile 412x915, dpr 2.625, touch, CPU 4x", width: 412, height: 915, dpr: 2.625, mobile: true, throttle: 4 },
  mobile1x: { label: "mobile 412x915, dpr 2.625, touch, CPU 1x", width: 412, height: 915, dpr: 2.625, mobile: true, throttle: 1 },
  "mobile4x-low": { label: "mobile 412x915, dpr 2.625, touch, CPU 4x, stored graphics LOW", width: 412, height: 915, dpr: 2.625, mobile: true, throttle: 4, graphics: "LOW" },
  "mobile4x-ablate": { label: "mobile 412x915, CPU 4x, live ablations (diagnostic)", width: 412, height: 915, dpr: 2.625, mobile: true, throttle: 4, ablate: true },
};
const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; moto edge 50 fusion) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const SAMPLE_MS = Number(process.env.SAMPLE_MS || 10000);

// Installed before any page script runs.
const PROBE = `(() => {
  const P = window.__perf = { rafCalls: 0, cbMs: 0, cbCount: 0, frameTs: [], mut: { n: 0, attributes: 0, childList: 0, characterData: 0, targets: {} },
    longTasks: [], renders: 0, renderMs: 0, sampling: false, callsSeen: [] };
  const orig = window.requestAnimationFrame.bind(window);
  let lastT = -1;
  window.requestAnimationFrame = (cb) => { P.rafCalls++; return orig((t) => {
    if (P.sampling && t !== lastT) P.frameTs.push(t);
    lastT = t;
    const s = performance.now();
    try { cb(t); } finally { P.cbMs += performance.now() - s; P.cbCount++; }
  }); };
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver((list) => {
      if (!P.sampling) return;
      for (const m of list) {
        P.mut.n++; P.mut[m.type]++;
        const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        const key = t ? t.tagName.toLowerCase() + (t.id ? "#" + t.id : "") + (m.attributeName ? "[" + m.attributeName + "]" : "") : "?";
        P.mut.targets[key] = (P.mut.targets[key] || 0) + 1;
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  try { new PerformanceObserver((l) => { if (P.sampling) for (const e of l.getEntries()) P.longTasks.push(Math.round(e.duration)); }).observe({ entryTypes: ["longtask"] }); } catch (e) {}
  P.hookRender = () => {
    const b = window.__bhootBoot; const r = b && b.renderer && b.renderer.renderer;
    if (!r || r.__hooked) return !!r;
    const o = r.render.bind(r);
    r.render = (s, c) => { const t = performance.now(); o(s, c); if (P.sampling) { P.renders++; P.renderMs += performance.now() - t; if (P.callsSeen.length < 400) P.callsSeen.push(r.info.render.calls * 1e6 + r.info.render.triangles); } };
    r.__hooked = true; return true;
  };
  P.begin = () => { P.hookRender(); Object.assign(P, { rafCalls: 0, cbMs: 0, cbCount: 0, frameTs: [], longTasks: [], renders: 0, renderMs: 0, callsSeen: [], sampling: true, t0: performance.now(),
    mut: { n: 0, attributes: 0, childList: 0, characterData: 0, targets: {} } }); };
  P.end = () => {
    P.sampling = false;
    const secs = (performance.now() - P.t0) / 1000;
    const d = []; for (let i = 1; i < P.frameTs.length; i++) d.push(P.frameTs[i] - P.frameTs[i - 1]);
    d.sort((a, b) => a - b);
    const q = (p) => d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))] : null;
    const frames = P.frameTs.length;
    const top = Object.entries(P.mut.targets).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const f1 = (x) => x == null ? null : Math.round(x * 10) / 10;
    return { seconds: f1(secs), frames, fps: f1(frames / secs), p50: f1(q(0.5)), p95: f1(q(0.95)), max: f1(d[d.length - 1]),
      rafCallsPerFrame: frames ? f1(P.rafCalls / frames) : null, jsMsPerFrame: frames ? f1(P.cbMs / frames) : null,
      drawCallsPerRender: P.callsSeen.length ? { min: Math.min(...P.callsSeen.map((x) => Math.floor(x / 1e6))), max: Math.max(...P.callsSeen.map((x) => Math.floor(x / 1e6))), mean: f1(P.callsSeen.reduce((a, x) => a + Math.floor(x / 1e6), 0) / P.callsSeen.length) } : null,
      trianglesPerRender: P.callsSeen.length ? { min: Math.min(...P.callsSeen.map((x) => x % 1e6)), max: Math.max(...P.callsSeen.map((x) => x % 1e6)) } : null,
      renderCalls: P.renders, renderCpuMsPerCall: P.renders ? f1(P.renderMs / P.renders) : null,
      mutationsPerSec: f1(P.mut.n / secs), mutationKinds: { attributes: P.mut.attributes, childList: P.mut.childList, characterData: P.mut.characterData }, topMutationTargets: top,
      longTasks: P.longTasks.length, longTaskMs: P.longTasks.reduce((a, b) => a + b, 0) };
  };
})();`;

const FACTS = `(() => {
  const b = window.__bhootBoot; const r = b && b.renderer; if (!r) return { renderer: null, mode: b && b.mode };
  const gl = r.renderer.getContext(); const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const rep = r.sceneReport();
  const atmos = r.scene.getObjectByName("atmosphere");
  const transparent = []; r.scene.traverse((o) => { if (o.isMesh || o.isPoints || o.isLine) { const ms = Array.isArray(o.material) ? o.material : [o.material]; if (o.visible && ms.some((m) => m && m.transparent)) transparent.push(o.name || o.type); } });
  const canvas = document.getElementById("scene");
  return {
    glRenderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "n/a", webgl2: gl instanceof WebGL2RenderingContext,
    antialiasContext: !!r.renderer.getContextAttributes().antialias, devicePixelRatio: window.devicePixelRatio,
    hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory ?? null,
    pointerCoarse: matchMedia("(pointer: coarse)").matches, hoverNone: matchMedia("(hover: none)").matches, maxTouchPoints: navigator.maxTouchPoints,
    uaMobile: navigator.userAgentData ? navigator.userAgentData.mobile : null, screen: [screen.width, screen.height], innerSize: [innerWidth, innerHeight],
    canvasCss: [canvas.clientWidth, canvas.clientHeight], drawingBuffer: [canvas.width, canvas.height],
    drawingBufferPixels: canvas.width * canvas.height,
    stored: localStorage.getItem("bhoottrace.settings"),
    sceneReport: { preset: rep.preset, qualityMode: rep.qualityMode, pixelRatio: rep.pixelRatio, pixelRatioCap: rep.pixelRatioCap, resolutionScale: rep.resolutionScale, drawingBufferSize: rep.drawingBufferSize,
      shadowsEnabled: rep.shadowsEnabled, shadowMapSizes: rep.shadowMapSizes, lights: rep.lights.map((l) => [l.name, l.type, l.castShadow, l.shadowMapSize]), info: rep.info,
      atmosphere: rep.atmosphere, shadowEvery: rep.shadowEvery, adaptation: rep.adaptation },
    shadowAutoUpdate: r.renderer.shadowMap.autoUpdate, shadowType: r.renderer.shadowMap.type,
    cpuProbeMs: (() => { const t = performance.now(); let a = 0; for (let i = 0; i < 4e6; i++) a += Math.sqrt(i); return Math.round((performance.now() - t) * 10) / 10 + (a < 0 ? 1 : 0); })(),
    postProcessing: "none (renderer.render straight to the canvas; no EffectComposer in the code)",
    transparentVisible: transparent.length, transparentNames: [...new Set(transparent)].slice(0, 12),
    atmosphereChildren: atmos ? atmos.children.map((c) => [c.name, c.type, c.visible, c.geometry.attributes.position.count]) : null,
    renderInfo: { calls: r.renderer.info.render.calls, triangles: r.renderer.info.render.triangles, geometries: r.renderer.info.memory.geometries, textures: r.renderer.info.memory.textures },
  };
})()`;

const SNAPSHOT = `(() => {
  const b = window.__bhoot; if (!b) return null;
  const buttons = [...document.querySelectorAll("#accessible-layer button[data-event]")].map((n) => ({ event: n.dataset.event, kind: n.dataset.kind, label: n.textContent, enabled: n.getAttribute("aria-disabled") !== "true" }));
  const tour = document.querySelector("#vision-layer .bv-quicktour"); const skip = document.getElementById("skip-presentation");
  return { state: b.state, buttons, quickTour: !!tour && !tour.hidden && !tour.disabled && tour.getClientRects().length > 0, skipVisible: !!skip && !skip.hidden && skip.getClientRects().length > 0 };
})()`;
const CHOICES = { RETRY_DECISION: "CHOOSE_NEW_SLIP", REPAIR_DECISION: "CHOOSE_REUSE_SLIP" };
const WINDOWS = { APPARITION_MANIFESTED: "apparition", REALITY_REVEAL: "bhoot-vision", CASE_COMPLETE: "dawn" };

async function sample(page, ms) {
  await page.eval(`window.__perf.begin()`);
  await sleep(ms);
  const out = await page.eval(`window.__perf.end()`);
  // The quality state at the end of the window (fields exist only in builds that have the quality controller).
  out.quality = await page.eval(`(() => { const b = window.__bhootBoot; const r = b && b.renderer; if (!r) return null; const rep = r.sceneReport(); const c = document.getElementById("scene");
    return { preset: rep.preset, mode: rep.qualityMode ?? null, pixelRatio: rep.pixelRatio, scale: rep.resolutionScale ?? null, buffer: [c.width, c.height], calls: rep.info.calls, shadowMap: rep.shadowMapSizes, atmosphere: rep.atmosphere }; })()`);
  return out;
}

async function ablations(page) {
  // Diagnostic only: toggle one cost at a time on the live renderer and re-measure idle reception.
  const out = {};
  const ms = Number(process.env.ABLATE_MS || 6000);
  const run = async (name, js) => { await page.eval(js); await sleep(1200); out[name] = await sample(page, ms); };
  out.baseline = await sample(page, ms);
  await run("shadows off (lamp.castShadow=false)", `(() => { const r = window.__bhootBoot.renderer; r.renderer.shadowMap.enabled = false; for (const l of r.scene.children.filter((c) => c.isLight)) l.castShadow = false; r.scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; }); })()`);
  await run("+ pixelRatio 1.0", `(() => { const r = window.__bhootBoot.renderer; r.renderer.setPixelRatio(1); r.resize(); })()`);
  await run("+ atmosphere hidden", `(() => { window.__bhootBoot.renderer.scene.getObjectByName("atmosphere").visible = false; })()`);
  out.bufferAtEnd = await page.eval(`[document.getElementById("scene").width, document.getElementById("scene").height]`);
  return out;
}

async function measure(cdp, server, name, cfg) {
  const page = await openPage(cdp, { width: cfg.width, initScripts: [PROBE] });
  const res = { name, ...cfg, windows: {} };
  try {
    await page.send("Emulation.setDeviceMetricsOverride", { width: cfg.width, height: cfg.height, deviceScaleFactor: cfg.dpr, mobile: cfg.mobile });
    if (cfg.mobile) {
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await page.send("Emulation.setUserAgentOverride", { userAgent: UA_ANDROID, platform: "Linux armv8l", userAgentMetadata: { platform: "Android", platformVersion: "14", architecture: "", model: "moto edge 50 fusion", mobile: true, brands: [{ brand: "Google Chrome", version: "126" }] } });
    }
    await page.send("Emulation.setCPUThrottlingRate", { rate: cfg.throttle });
    // localStorage is shared by every page of this Chrome profile: start each config clean, then set what it needs.
    const store = cfg.graphics ? `localStorage.setItem("bhoottrace.settings", JSON.stringify({ graphics: ${JSON.stringify(cfg.graphics)}, gfxV: 2 }))` : `localStorage.removeItem("bhoottrace.settings")`;
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: store });
    const t0 = Date.now();
    const say = (m) => console.log(`  [${name} +${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
    say("loading");
    await page.goto(server.origin + "/?qa=1", { timeout: 60000 });
    const loadMs = Date.now() - t0;
    await page.waitFor(`!document.getElementById("enter").disabled`, 120000, "ENTER enabled");
    res.enterReadyMs = Date.now() - t0;
    say("ENTER ready");
    res.loadEventMs = loadMs;
    await page.waitFor(`document.getElementById("connection-status").dataset.state === "ready"`, 60000, "connection ready");
    res.load = await page.eval(`(() => {
      const nav = performance.getEntriesByType("navigation")[0]; const rs = performance.getEntriesByType("resource");
      const sum = (f) => rs.reduce((a, e) => a + (f(e) || 0), 0);
      const by = {}; for (const e of rs) { const k = e.name.includes("/vendor/") ? "vendor" : e.name.includes("/api/") ? "api" : e.name.includes("/assets/") ? "assets" : "app"; by[k] = by[k] || { n: 0, bytes: 0 }; by[k].n++; by[k].bytes += e.encodedBodySize; }
      return { domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd), loadEventMs: Math.round(nav.loadEventEnd), resources: rs.length,
        encodedBytes: sum((e) => e.encodedBodySize), decodedBytes: sum((e) => e.decodedBodySize), byKind: by,
        firstFrameMs: window.__bhootBoot.firstFrameMs, apiTimings: rs.filter((e) => e.name.includes("/api/")).map((e) => ({ url: e.name.replace(location.origin, ""), durationMs: Math.round(e.duration * 10) / 10, ttfbMs: Math.round((e.responseStart - e.requestStart) * 10) / 10 })) };
    })()`);
    res.facts = await page.eval(FACTS);
    if (!res.facts.renderer && res.facts.mode) { res.fallback = true; return res; }
    res.windows["idle-title"] = await sample(page, SAMPLE_MS);
    if (cfg.ablate) { res.ablations = await ablations(page); return res; }

    say("sampling idle title done; pressing ENTER");
    await page.click("#enter");
    await page.waitFor(`window.__bhoot && window.__bhoot.state !== "LOADING"`, 120000, "story wired");
    say("story wired");
    await sleep(2500);
    res.windows["idle-reception"] = await sample(page, SAMPLE_MS);
    res.factsInPlay = await page.eval(FACTS);

    const done = new Set();
    const deadline = Date.now() + (cfg.throttle > 1 ? 420000 : 240000);
    let last = "";
    for (;;) {
      if (Date.now() > deadline) { res.driver = `deadline at ${last}`; break; }
      const s = await page.eval(SNAPSHOT);
      if (!s) { res.driver = "no __bhoot"; break; }
      if (s.state !== last) say(`state ${s.state}`);
      last = s.state;
      if (s.state === "ERROR_RECOVERY") { res.driver = "ERROR_RECOVERY"; break; }
      const w = WINDOWS[s.state];
      if (w && !done.has(w)) {
        done.add(w);
        await sleep(1200);
        res.windows[w] = await sample(page, SAMPLE_MS - 2000);
        res.windows[w].atState = s.state;
        res.factsAt = res.factsAt || {};
        res.factsAt[w] = (await page.eval(FACTS)).renderInfo;
        if (s.state === "CASE_COMPLETE") { res.driver = "reached CASE_COMPLETE"; break; }
        continue;
      }
      if (s.state === "BHOOT_VISION_READY" && s.buttons.some((b) => b.event === "CHOOSE_CAUSE_SECOND_SLIP" && b.enabled)) { await page.click(`#accessible-layer [data-event="CHOOSE_CAUSE_SECOND_SLIP"]`); await sleep(80); continue; }
      if (s.buttons.some((b) => b.kind === "skip-line" && b.enabled && /^got it$/i.test(b.label.trim()))) { await page.click(`#accessible-layer [data-kind="skip-line"]`); await sleep(80); continue; }
      if (s.quickTour) { await page.click("#vision-layer .bv-quicktour"); await sleep(80); continue; }
      const choice = CHOICES[s.state];
      const offered = s.buttons.filter((b) => b.kind === "interaction" && b.enabled && !["SKIP_RECORDING", "OPEN_LEARN", "REPLAY"].includes(b.event));
      const wanted = choice ? offered.find((b) => b.event === choice) : offered[0];
      if (wanted) { await page.click(`#accessible-layer [data-event="${wanted.event}"]`); await sleep(80); continue; }
      if (s.state === "WARNING") { await sleep(200); continue; }
      if (s.buttons.some((b) => b.event === "SKIP_RECORDING" && b.enabled)) await page.click(`#accessible-layer [data-event="SKIP_RECORDING"]`);
      else if (s.buttons.some((b) => b.kind === "skip-line" && b.enabled)) await page.click(`#accessible-layer [data-kind="skip-line"]`);
      else if (s.skipVisible && !["APPARITION_MANIFESTED", "REALITY_REVEAL"].includes(s.state)) await page.click("#skip-presentation");
      await sleep(120);
    }
    res.adaptationLog = await page.eval(`(() => { const r = window.__bhootBoot.renderer.sceneReport(); return r.adaptation ? { adaptive: r.adaptation.adaptive, mobile: r.adaptation.mobile, reasons: r.adaptation.reasons, tier: r.adaptation.tier, state: r.adaptation.controller, log: r.adaptation.log } : null; })()`);
    res.storyRequests = await page.eval(`window.__bhoot.requests.map((r) => ({ method: r.method, ms: r.ms ?? r.durationMs ?? null, keys: Object.keys(r).join(",") })).slice(0, 12)`).catch(() => null);
    res.apiAfterStory = await page.eval(`performance.getEntriesByType("resource").filter((e) => e.name.includes("/api/")).map((e) => ({ url: e.name.replace(location.origin, "").slice(0, 40), durationMs: Math.round(e.duration * 10) / 10 }))`);
    res.exceptions = page.exceptions.slice(0, 5);
    res.consoleErrors = page.consoleErrors.slice(0, 5);
  } finally {
    await page.close();
  }
  return res;
}

const outFile = process.argv[2];
const names = process.argv.slice(3).length ? process.argv.slice(3) : ["desktop", "mobile4x"];
if (!outFile) { console.error("usage: measure_perf.mjs <out.json> [config ...]"); process.exit(2); }

await runChecks(async () => {
  // STATIC_DIR serves another copy of static/ (for example a pristine checkout of the commit before the change).
  const server = await startServer({ staticDir: process.env.STATIC_DIR || null });
  const { cdp } = await launchBrowser({ extraArgs: process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(" ") : [] });
  const all = {};
  for (const name of names) {
    console.log(`measuring ${name} ...`);
    try { all[name] = await measure(cdp, server, name, CONFIGS[name]); } catch (e) { all[name] = { error: String(e && e.stack || e) }; console.log(`  ${name} failed: ${e}`); }
    fs.writeFileSync(outFile, JSON.stringify(all, null, 1));
  }
  console.log(`wrote ${outFile}`);
}, { timeoutMs: 1700000, shotsPrefix: "bhoottrace-perf-" });
