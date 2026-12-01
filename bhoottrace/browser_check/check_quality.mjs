// BhootTrace graphics quality check: Auto, Low, Medium, High, live changes and a hidden tab.
//
//   node bhoottrace/browser_check/check_quality.mjs
//
// Same setup as check_scene_3d.mjs (Chrome through cdp_harness.mjs, a throwaway Desk_Server, no port 8000).
// Device sizes are emulated on the host's graphics stack; this does not measure a physical phone.
//
// Checks: desktop Auto equals today's BALANCED (pixel ratio, shadows, particles, antialiasing); a phone-sized touch
// device in Auto starts with a smaller canvas buffer, a smaller shadow map, thinner rain and no antialiasing while
// the canvas CSS size stays the full viewport; each explicit mode is not adapted; the select applies live without a
// reload and is remembered; settings saved by an older version migrate; a hidden tab stops drawing and resumes;
// an orientation change is noted by the adaptation controller; the page throws no errors.
import { check, scenario, runChecks, launchBrowser, openPage, startServer, sleep } from "./cdp_harness.mjs";

const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; moto edge 50 fusion) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const REPORT = `(() => { const r = window.__bhootBoot && window.__bhootBoot.renderer; if (!r) return null; const rep = r.sceneReport(); const c = document.getElementById("scene");
  return { preset: rep.preset, mode: rep.qualityMode, pixelRatio: rep.pixelRatio, cap: rep.pixelRatioCap, scale: rep.resolutionScale, buffer: [c.width, c.height], css: [c.clientWidth, c.clientHeight],
    shadow: rep.shadowMapSizes, castShadow: rep.lights.filter((l) => l.castShadow).map((l) => l.name), atm: rep.atmosphere, antialias: rep.antialias, ctxAntialias: !!r.renderer.getContextAttributes().antialias,
    adaptive: rep.adaptation.adaptive, tier: rep.adaptation.tier, log: rep.adaptation.log.map((e) => e.kind), frames: rep.frames, every: rep.shadowEvery }; })()`;

async function open(cdp, server, { width = 1920, height = 1080, dpr = 1, mobile = false, store = null } = {}) {
  const page = await openPage(cdp, { width });
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) {
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setUserAgentOverride", { userAgent: UA_ANDROID, platform: "Linux armv8l", userAgentMetadata: { platform: "Android", platformVersion: "14", architecture: "", model: "moto edge 50 fusion", mobile: true, brands: [{ brand: "Google Chrome", version: "126" }] } });
  }
  if (store !== false) { // false: leave whatever the page saved before
    const src = store === null ? `localStorage.removeItem("bhoottrace.settings")` : `if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("bhoottrace.settings", ${JSON.stringify(JSON.stringify(store))}); }`;
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: src });
  }
  await page.goto(server.origin + "/?qa=1", { timeout: 30000 });
  await page.waitFor(`!document.getElementById("enter").disabled`, 30000, "ENTER enabled");
  return page;
}
const pick = (page, value) => page.eval(`(() => { const s = document.getElementById("set-graphics"); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change", { bubbles: true })); return document.getElementById("live").textContent; })()`);

await runChecks(async () => {
  const server = await startServer();
  const { cdp } = await launchBrowser();

  await scenario("desktop Auto equals BALANCED", async () => {
    const page = await open(cdp, server, { dpr: 1 });
    const r = await page.eval(REPORT);
    const sel = await page.eval(`[document.getElementById("set-graphics").value, [...document.querySelectorAll("#set-graphics option")].map((o) => o.textContent)]`);
    check("desktop 1920x1080 Auto: preset BALANCED, pixel ratio 1, lamp shadow 1024, 90 dust and 220 rain, antialias on, not adaptive",
      "", r.preset === "BALANCED" && r.mode === "AUTO" && r.pixelRatio === 1 && r.cap === 1.5 && JSON.stringify(r.shadow) === "[[1024,1024]]" && r.atm.dustMotes === 90 && r.atm.rainStreaks === 220
      && r.ctxAntialias === true && r.adaptive === false && r.every === 2 && r.scale === 1, JSON.stringify(r));
    check("Graphics select lists Auto, Low, Medium, High with Auto selected", "", sel[0] === "AUTO" && JSON.stringify(sel[1]) === JSON.stringify(["Auto", "Low", "Medium", "High"]), JSON.stringify(sel));
    const exc = page.exceptions.length + page.consoleErrors.length;
    check("desktop page: no exceptions or console errors", "", exc === 0, JSON.stringify([page.exceptions, page.consoleErrors]));
    await page.close();
  });

  await scenario("desktop dpr 2 keeps the BALANCED cap of 1.5", async () => {
    const page = await open(cdp, server, { dpr: 2 });
    const r = await page.eval(REPORT);
    check("desktop at devicePixelRatio 2, Auto: pixel ratio 1.5 (the BALANCED cap), buffer 2880 x 1620, same as before", "", r.pixelRatio === 1.5 && JSON.stringify(r.buffer) === "[2880,1620]" && r.adaptive === false, JSON.stringify(r));
    await page.close();
  });

  await scenario("phone Auto starts light and adapts", async () => {
    const page = await open(cdp, server, { width: 412, height: 915, dpr: 2.625, mobile: true });
    const r = await page.eval(REPORT);
    check("412 x 915 touch, dpr 2.625, Auto: adaptive, ratio about 1.05 (not 2.6), shadow map 512, antialias off, rain/dust halved, CSS size is the full viewport",
      "", r.adaptive === true && r.mode === "AUTO" && r.pixelRatio <= 1.1 && r.antialias === false && r.ctxAntialias === false && JSON.stringify(r.shadow) === "[[512,512]]"
      && r.atm.dustMotes === 45 && r.atm.rainStreaks === 110 && JSON.stringify(r.css) === "[412,915]" && r.buffer[0] < 412 * 1.2 && r.every === 4, JSON.stringify(r));
    // Orientation change: the controller notes it and ignores the frames around it.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 915, height: 412, deviceScaleFactor: 2.625, mobile: true });
    await sleep(600);
    const r2 = await page.eval(REPORT);
    check("rotating to landscape is noted by the adaptation controller (reset:orientation) and the buffer follows", "", r2.log.includes("reset:orientation") && r2.css[0] === 915 && r2.buffer[0] >= 915 * 0.6, JSON.stringify(r2));
    // Hidden tab: the loop stops, the story keeps its state, the loop resumes.
    const hide = (hidden) => page.eval(`(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event("visibilitychange")); })()`);
    await hide(true);
    await sleep(200);
    const f1 = (await page.eval(REPORT)).frames;
    await sleep(500);
    const f2 = (await page.eval(REPORT)).frames;
    await hide(false);
    await sleep(500);
    const f3 = (await page.eval(REPORT)).frames;
    check("hidden tab: no frames are drawn while hidden, and drawing resumes when it is shown", "", f2 === f1 && f3 > f2 + 5, JSON.stringify({ f1, f2, f3 }));
    await page.close();
  });

  await scenario("explicit modes and live changes", async () => {
    const page = await open(cdp, server, { dpr: 2, store: null });
    const marker = await page.eval(`window.__same = 1`);
    const low = await pick(page, "LOW");
    await sleep(300);
    let r = await page.eval(REPORT);
    check("choosing Low applies live: preset LOW, pixel ratio 1, no shadow-casting light, 90 rain and no dust, no reload", "",
      r.preset === "LOW" && r.mode === "LOW" && r.pixelRatio === 1 && r.castShadow.length === 0 && r.atm.dustMotes === 0 && r.atm.rainStreaks === 90 && r.adaptive === false
      && (await page.eval(`window.__same`)) === 1, JSON.stringify({ r, low }));
    check("the live message says anti-aliasing and texture detail wait for the next load (they were built for Medium)", "", /next time the page loads/.test(low), low);
    await pick(page, "BALANCED");
    await sleep(300);
    r = await page.eval(REPORT);
    check("choosing Medium again restores the BALANCED values: ratio 1.5, lamp shadow 1024, 90 dust, 220 rain", "",
      r.preset === "BALANCED" && r.pixelRatio === 1.5 && JSON.stringify(r.shadow) === "[[1024,1024]]" && r.atm.dustMotes === 90 && r.atm.rainStreaks === 220, JSON.stringify(r));
    await pick(page, "HIGH");
    await sleep(300);
    r = await page.eval(REPORT);
    check("choosing High: ratio 2, lamp and window light cast shadows, never adapted", "",
      r.preset === "HIGH" && r.pixelRatio === 2 && r.castShadow.includes("lamp") && r.castShadow.includes("window") && r.adaptive === false, JSON.stringify(r));
    await pick(page, "LOW");
    const saved = await page.eval(`JSON.parse(localStorage.getItem("bhoottrace.settings"))`);
    check("the choice is saved with the settings version", "", saved.graphics === "LOW" && saved.gfxV === 2, JSON.stringify(saved));
    await page.close();
    // The saved choice is used after a reload, and builds without antialiasing.
    const again = await open(cdp, server, { dpr: 2, store: false });
    const r2 = await again.eval(REPORT);
    const sel = await again.eval(`document.getElementById("set-graphics").value`);
    check("after a reload the saved Low is selected and applied (no antialiasing, ratio 1)", "", sel === "LOW" && r2.preset === "LOW" && r2.pixelRatio === 1 && r2.ctxAntialias === false, JSON.stringify({ sel, r2 }));
    await again.close();
  });

  await scenario("hidden tab suspends the audio", async () => {
    const page = await open(cdp, server, { store: null });
    await page.click("#enter");
    await page.waitFor(`window.__acs && window.__acs.length === 1 && window.__acs[0].state === "running"`, 15000, "audio running");
    const hide = (hidden) => page.eval(`(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event("visibilitychange")); })()`);
    await hide(true);
    let suspended = true;
    try { await page.waitFor(`window.__acs[0].state === "suspended"`, 3000, "suspended"); } catch { suspended = false; }
    await hide(false);
    let resumed = true;
    try { await page.waitFor(`window.__acs[0].state === "running"`, 3000, "running again"); } catch { resumed = false; }
    check("hidden tab: the audio context is suspended, and it runs again when the tab is shown (one context throughout)", "", suspended && resumed && (await page.eval(`window.__acs.length`)) === 1, JSON.stringify({ suspended, resumed }));
    await page.close();
  });

  await scenario("older saved settings migrate", async () => {
    const old = await open(cdp, server, { store: { sound: true, graphics: "BALANCED" } });
    const a = await old.eval(`document.getElementById("set-graphics").value`);
    await old.close();
    const hi = await open(cdp, server, { store: { graphics: "HIGH" } });
    const b = await hi.eval(`document.getElementById("set-graphics").value`);
    await hi.close();
    check("a Graphics value saved by the old version: BALANCED (the old default) becomes Auto, HIGH stays High", "", a === "AUTO" && b === "HIGH", JSON.stringify({ a, b }));
  });

  await scenario("phone: explicit Medium is not adapted", async () => {
    const page = await open(cdp, server, { width: 412, height: 915, dpr: 2.625, mobile: true, store: { graphics: "BALANCED", gfxV: 2 } });
    const r = await page.eval(REPORT);
    check("412 x 915 touch with Medium chosen: the plain BALANCED preset (ratio 1.5, shadow 1024, antialias on), not adapted", "",
      r.mode === "BALANCED" && r.adaptive === false && r.pixelRatio === 1.5 && JSON.stringify(r.shadow) === "[[1024,1024]]" && r.ctxAntialias === true, JSON.stringify(r));
    await page.close();
  });
}, { timeoutMs: 300000, shotsPrefix: "bhoottrace-quality-" });
