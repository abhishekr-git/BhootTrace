// RETIRED (BhootTrace 1.0, task 8.1). This file checked the 2D reception page
// ("The Midnight Guestbook": #bell, Slip K-07, the CSS carbon peel). Task 8.1
// replaced bhoottrace/static/index.html with the 3D shell, so none of these
// checks can pass against / any more, and running this file now only prints a
// notice and exits 0 (see the end of the file). The checks it kept or ported live
// in check_scene_3d.mjs, whose header lists every check retired here with its
// reason (Requirement 2.6). The 2D desk markup survives as
// <template id="fallback-desk"> for the Fallback_Scene (task 9.4). The code below
// is kept unchanged for reference.
//
// BhootTrace reception scene: headless browser check (task 11.6).
//
// Run from the workspace root, with no BhootTrace server needed:
//
//   node bhoottrace/browser_check/check_scene.mjs
//
// Needs Node 22 (global WebSocket and fetch) and Google Chrome at
// /Applications/Google Chrome.app. No npm packages. The script starts its own
// servers with bhoottrace/browser_check/serve_temp.py on OS-chosen ports and
// throwaway SQLite files; it never uses port 8000 or bhoottrace/bhoottrace.sqlite.
// The Chrome, CDP and temp-server plumbing lives in cdp_harness.mjs (shared with
// check_scene_3d.mjs); this file holds only the 2D scene's checks.
//
// A passing run prints only "PASS <check> [requirements]" lines, then
//   Screenshots: /var/folders/.../bhoottrace-shots-<timestamp>
//   All <n> checks passed.
// and exits 0. Any failure prints "FAIL <check> [requirements]: <detail>" and
// the script exits 1. Chrome, the temp servers and the Chrome profile folder are
// always removed; the screenshot folder is kept for human review.

import path from "node:path";

import {
  check, scenario, sleep, startServer, stopProcess, launchBrowser, openPage, runChecks,
  allRequests, allExceptions, PROBE_HELPERS,
} from "./cdp_harness.mjs";

const GLOBAL_TIMEOUT_MS = 150000;

const PALETTE = {
  "charcoal-900": "#14161a", "charcoal-800": "#23262c", "teak-700": "#5b3a22",
  "teak-500": "#7a4e2c", "rosewood-900": "#3b2119", "parchment-100": "#f2e8cf",
  "parchment-200": "#e4d4ad", "ruling": "#b8a47c", "brass-200": "#e6c97f",
  "brass-400": "#c99b45", "brass-600": "#7d5a1e", "ink-lamp": "#efe6cf",
  "ink-iron": "#2b211b", "ink-blue": "#1d2a52", "carbon": "#191c2a",
};
const PALETTE_RGB = Object.values(PALETTE).map((hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
});

// ---------------------------------------------------------------------------
// In-page probes (strings evaluated in the page; PROBE_HELPERS comes from the harness)

const OVERFLOW_PROBE = `(() => {
  ${PROBE_HELPERS}
  const W = window.innerWidth;
  const bad = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest(".visually-hidden, .atmosphere, [hidden]")) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width === 0) continue;
      if (r.right > W + 0.5 || r.left < -0.5) bad.push(JSON.stringify(n.nodeValue.trim().slice(0, 30)) + " right=" + r.right.toFixed(1));
    }
  }
  for (const el of document.querySelectorAll("button, input")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > W + 0.5 || r.left < -0.5) bad.push(describe(el) + " right=" + r.right.toFixed(1));
  }
  return { W, scrollWidth: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth, bad: bad.slice(0, 6) };
})()`;

const TARGETS_FONTS_PROBE = `(() => {
  ${PROBE_HELPERS}
  const small = [];
  for (const el of document.querySelectorAll("button, input")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (el.offsetWidth < 44 || el.offsetHeight < 44) small.push(describe(el) + " " + el.offsetWidth + "x" + el.offsetHeight);
  }
  const tiny = [];
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest(".atmosphere")) continue;
    const hasText = [...el.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim());
    if (!hasText && !(el.tagName === "INPUT")) continue;
    if (!visible(el) && !el.classList.contains("visually-hidden")) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 16) tiny.push(describe(el) + " " + fs + "px");
  }
  const hand = [];
  for (const el of document.querySelectorAll("div.carbon-row, div.carbon-row *, #guest-name")) {
    if (!visible(el)) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 20) hand.push(describe(el) + " " + fs + "px");
  }
  return { small, tiny: tiny.slice(0, 6), hand };
})()`;

const STYLE_AUDIT = `(() => {
  ${PROBE_HELPERS}
  const palette = new Set(${JSON.stringify(PALETTE_RGB)});
  const emoji = /\\p{Extended_Pictographic}/u;
  const texts = [document.body.innerText, document.title];
  for (const el of document.querySelectorAll("[aria-label]")) texts.push(el.getAttribute("aria-label"));
  const emojiHits = texts.filter((t) => t && emoji.test(t)).map((t) => t.slice(0, 40));
  const shadows = [];
  const offColours = [];
  const parse = (c) => {
    const m = c.match(/^rgba?\\(([^)]+)\\)$/);
    if (!m) return { raw: c };
    const parts = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { rgb: parts.slice(0, 3).join(","), a: parts.length > 3 ? parts[3] : 1 };
  };
  const els = [document.body, ...document.body.querySelectorAll("*")];
  for (const el of els) {
    const cs = getComputedStyle(el);
    if (cs.textShadow && cs.textShadow !== "none") shadows.push(describe(el) + " " + cs.textShadow);
    const props = ["color", "background-color"];
    for (const side of ["top", "right", "bottom", "left"]) {
      if (parseFloat(cs.getPropertyValue("border-" + side + "-width")) > 0 && cs.getPropertyValue("border-" + side + "-style") !== "none") {
        props.push("border-" + side + "-color");
      }
    }
    for (const p of props) {
      const v = parse(cs.getPropertyValue(p));
      if (v.raw) { offColours.push(describe(el) + " " + p + " " + v.raw); continue; }
      if (v.a === 0) continue;
      if (!palette.has(v.rgb)) offColours.push(describe(el) + " " + p + " rgb(" + v.rgb + ")");
    }
  }
  return { emojiHits, shadows: shadows.slice(0, 5), offColours: [...new Set(offColours)].slice(0, 8) };
})()`;

const INSTALL_PRESS_WATCH = `(() => {
  ${PROBE_HELPERS}
  window.__press = null;
  const bell = $("#bell");
  const mo = new MutationObserver(() => {
    if (window.__press || !bell.classList.contains("is-pressed")) return;
    window.__press = document.getAnimations()
      .filter((a) => typeof CSSAnimation !== "undefined" && a instanceof CSSAnimation)
      .filter((a) => !(a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest(".atmosphere")))
      .map((a) => {
        const t = a.effect && a.effect.target;
        const frames = a.effect ? a.effect.getKeyframes() : [];
        return {
          name: a.animationName,
          target: describe(t),
          plunger: !!(t && t.closest && t.closest(".bell-plunger")),
          rotates: frames.some((f) => /rotate|skew/.test(String(f.transform || "")) || f.rotate),
        };
      });
    mo.disconnect();
  });
  mo.observe(bell, { attributes: true, attributeFilter: ["class"] });
  return true;
})()`;

const INSTALL_REVEAL_WATCH = `(() => {
  ${PROBE_HELPERS}
  window.__reveal = { seq: [], peel: null, everRevealing: false };
  const rows = $("#carbon-rows");
  const book = $("#guestbook");
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList" && r.target === rows && r.addedNodes.length) window.__reveal.seq.push("rows");
      if (r.type === "attributes" && r.target === book) {
        const had = (r.oldValue || "").split(/\\s+/).includes("is-revealing");
        if (book.classList.contains("is-revealing") && !had) {
          window.__reveal.seq.push("revealing");
          window.__reveal.everRevealing = true;
          const cs = getComputedStyle($(".carbon-paper"));
          window.__reveal.peel = { name: cs.animationName, duration: cs.animationDuration };
        }
      }
    }
  });
  mo.observe(rows, { childList: true });
  mo.observe(book, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
  window.__revealObserver = mo;
  return true;
})()`;

const PAPER_AT_REST = `(() => {
  ${PROBE_HELPERS}
  const book = $("#guestbook");
  return {
    revealing: book.classList.contains("is-revealing"),
    lifted: book.classList.contains("is-lifted"),
    carbonHidden: !visible($("#carbon")),
    rows: $("#carbon-rows").children.length,
  };
})()`;

// Each carbon row is three lines: "Slip <slip> · Entry <receipt>", the guest,
// and "Saved <date> <time>" with the Saved_Time split at "T" for display. The
// exact saved_at string is kept on the row as data-saved-at and title.
const ROWS_PROBE = `[...document.querySelectorAll("#carbon-rows .carbon-row")].map((r) => {
  const t = (s) => { const el = r.querySelector(s); return el ? el.textContent : null; };
  return {
    slip: t(".row-ref .row-slip"), entry: t(".row-ref .row-entry"), guest: t(".row-guest"),
    label: t(".row-saved .row-saved-label"), date: t(".row-saved .row-date"), time: t(".row-saved .row-time"),
    savedAt: r.getAttribute("data-saved-at"), title: r.title,
    text: [...r.children].map((c) => c.textContent).join("|"), lines: r.children.length,
  };
})`;

function rowMatches(row, e) {
  if (!row || !e) return false;
  const t = String(e.saved_at).indexOf("T");
  const date = t < 0 ? e.saved_at : e.saved_at.slice(0, t);
  const time = t < 0 ? null : e.saved_at.slice(t + 1);
  return row.lines === 3 && row.slip === `Slip ${e.slip}` && row.entry === `Entry ${e.receipt}` && row.guest === e.guest &&
    row.label === "Saved" && row.date === date && row.time === time &&
    (time === null ? row.date : row.date + "T" + row.time) === e.saved_at &&
    row.savedAt === e.saved_at && row.title === e.saved_at &&
    row.text === `Slip ${e.slip} \u00b7 Entry ${e.receipt}|${e.guest}|Saved ${date}${time === null ? "" : " " + time}`;
}

const VISIBLE_TEXT = (sel) => `(() => { ${PROBE_HELPERS} const el = $(${JSON.stringify(sel)}); return visible(el) ? el.textContent.trim() : null; })()`;

// ---------------------------------------------------------------------------
// Shared checks

async function overflowCheck(page, label) {
  const o = await page.eval(OVERFLOW_PROBE);
  check(`no horizontal scroll, text and controls inside viewport (${label})`, "11.1, 13.24",
    o.scrollWidth <= o.W && o.bodyScroll <= o.W && o.bad.length === 0,
    `innerWidth=${o.W} scrollWidth=${o.scrollWidth} body=${o.bodyScroll} outside=${o.bad.join("; ")}`);
}

async function targetsFontsCheck(page, label) {
  const t = await page.eval(TARGETS_FONTS_PROBE);
  check(`controls at least 44x44px (${label})`, "11.2", t.small.length === 0, t.small.join("; "));
  check(`text at least 16px, handwriting at least 20px (${label})`, "11.3",
    t.tiny.length === 0 && t.hand.length === 0, [...t.tiny, ...t.hand].join("; "));
}

async function styleAudit(page, label) {
  const a = await page.eval(STYLE_AUDIT);
  check(`no emoji and no text-shadow (${label})`, "13.17",
    a.emojiHits.length === 0 && a.shadows.length === 0, [...a.emojiHits, ...a.shadows].join("; "));
  check(`computed colours from the palette only (${label})`, "13.16", a.offColours.length === 0, a.offColours.join("; "));
}

async function nodeCarbon(server, pageId) {
  const res = await fetch(`${server.origin}/api/carbon?page=${encodeURIComponent(pageId)}`);
  if (res.status !== 200) throw new Error("Node GET /api/carbon returned " + res.status);
  return res.json();
}

function postBody(req) {
  try { return JSON.parse(req.postData || "{}"); } catch { return {}; }
}

// ---------------------------------------------------------------------------
// Story run: Arrival -> Silence -> Carbon -> Continue -> re-read -> read failure.
// Each run gets its own temp server, because it ends by stopping that server.

async function storyRun(cdp, width, shots, origins) {
  const w = `${width}px`;
  const server = await startServer();
  origins.push(server.origin);
  const page = await openPage(cdp, { width, fetch: true });
  try {
    await page.goto(server.origin + "/");

    // Arrival content
    const arrival = await page.eval(`(() => {
      ${PROBE_HELPERS}
      const bell = $("#bell");
      return {
        state: $(".desk-scene").dataset.state,
        title: visible($("h1")) && $("h1").textContent.trim(),
        subtitle: visible($(".subtitle")) && $(".subtitle").textContent.trim(),
        setting: visible($("#setting")) && $("#setting").textContent.trim(),
        bellTag: bell && bell.tagName,
        bellName: bell && (bell.getAttribute("aria-label") || bell.textContent.trim()),
        bellVisible: visible(bell),
        slip: visible($(".slip-label")) && $(".slip-label").textContent.trim(),
        nameLabel: visible($("label[for=guest-name]")) && $("label[for=guest-name]").textContent.trim(),
        nameField: visible($("#guest-name")) && $("#guest-name").tagName,
        checkIn: visible($("#check-in")) && $("#check-in").textContent.trim(),
        checkInTag: $("#check-in").tagName,
      };
    })()`);
    check(`Arrival shows title, subtitle, setting, bell, slip, name field, Check in (${w})`, "1.3, 13.1, 13.2, 13.3, 13.5",
      arrival.state === "arrival" && arrival.title === "BhootTrace" && arrival.subtitle === "The Midnight Guestbook" &&
      arrival.setting === "31 October. A guesthouse in Kerala. The last ferry has gone." &&
      arrival.slip === "Slip K-07" && arrival.nameLabel === "Your name" && arrival.nameField === "INPUT" &&
      arrival.checkIn === "Check in" && arrival.checkInTag === "BUTTON",
      JSON.stringify(arrival));
    check(`#bell is a BUTTON named "Ring the bell to check in" (${w})`, "13.5, 13.6",
      arrival.bellTag === "BUTTON" && arrival.bellName === "Ring the bell to check in" && arrival.bellVisible,
      JSON.stringify({ tag: arrival.bellTag, name: arrival.bellName, visible: arrival.bellVisible }));

    const faces = await page.eval(`(() => {
      ${PROBE_HELPERS}
      const strip = (f) => f.replace(/["']/g, "");
      return {
        setting: strip(getComputedStyle($("#setting")).fontFamily),
        name: strip(getComputedStyle($("#guest-name")).fontFamily),
        buttons: [...document.querySelectorAll("button")].map((b) => [describe(b), strip(getComputedStyle(b).fontFamily)])
          .filter(([, f]) => !f.startsWith("Iowan Old Style")),
      };
    })()`);
    check(`typefaces: setting and buttons in the print stack, name field in the hand stack (${w})`, "13.19",
      faces.setting.startsWith("Iowan Old Style") && faces.name.startsWith("Snell Roundhand") && faces.buttons.length === 0,
      JSON.stringify(faces));

    await overflowCheck(page, `arrival ${w}`);
    await targetsFontsCheck(page, `arrival ${w}`);
    await styleAudit(page, `arrival ${w}`);

    // Atmosphere inert
    const atmo = await page.eval(`(() => {
      ${PROBE_HELPERS}
      const layers = [...document.querySelectorAll(".atmosphere")];
      const notHidden = layers.filter((l) => l.getAttribute("aria-hidden") !== "true").map(describe);
      const catching = [...layers, ...document.querySelectorAll(".atmosphere *")]
        .filter((el) => getComputedStyle(el).pointerEvents !== "none").map(describe);
      const bell = $("#bell");
      bell.scrollIntoView({ block: "center" });
      const r = bell.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { count: layers.length, notHidden, catching: catching.slice(0, 5), hit: describe(hit), hitsBell: !!hit && bell.contains(hit) };
    })()`);
    check(`atmosphere is aria-hidden and lets pointer input through to the bell (${w})`, "13.14",
      atmo.count > 0 && atmo.notHidden.length === 0 && atmo.catching.length === 0 && atmo.hitsBell,
      JSON.stringify(atmo));

    await page.screenshot(path.join(shots, `arrival-${width}.png`));

    // Bell, blank name, double click
    const audioBefore = await page.eval(`window.__acCount`);
    await page.eval(INSTALL_PRESS_WATCH);
    page.hold.push("/api/check-in");
    const bellAt = await page.centre("#bell");
    await page.mouseClickAt(bellAt);
    await page.mouseClickAt(bellAt);
    await page.waitPaused("/api/check-in");
    const inFlight = await page.eval(`({ bell: document.getElementById("bell").disabled, checkIn: document.getElementById("check-in").disabled, pressed: document.getElementById("bell").classList.contains("is-pressed") })`);
    await sleep(150);
    const postsInFlight = page.posts().length;
    await page.release("/api/check-in");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "silence"`, 8000, "Silence state");
    await page.settle();
    await sleep(200);
    const posts = page.posts();
    const body = posts[0] ? postBody(posts[0]) : {};
    check(`double bell click with blank name sends exactly one POST {slip K-07, guest Kiro, fault after-writing} (${w})`, "2.2, 2.3, 2.4, 13.6, 13.8",
      posts.length === 1 && postsInFlight === 1 && body.slip === "K-07" && body.guest === "Kiro" && body.fault === "after-writing" && typeof body.page === "string" && body.page.length > 0,
      `posts=${posts.length} body=${JSON.stringify(body)}`);
    check(`#bell and #check-in disabled while the check-in is in flight (${w})`, "2.4, 13.6",
      inFlight.bell && inFlight.checkIn, JSON.stringify(inFlight));

    const press = await page.eval(`window.__press`);
    check(`bell press moves only the plunger, no rotation or vibration (${w})`, "13.7",
      Array.isArray(press) && press.length > 0 &&
      press.every((a) => a.plunger && a.name === "plunger" && !a.rotates),
      JSON.stringify(press));

    const silence = await page.eval(`(() => {
      ${PROBE_HELPERS}
      return {
        text: visible($("#silence-text")) && $("#silence-text").textContent.trim(),
        caption: visible($("#bell-caption")) && $("#bell-caption").textContent.trim(),
        lift: visible($("#lift-carbon")) && $("#lift-carbon").textContent.trim(),
        fresh: visible($("#fresh-slip")) && $("#fresh-slip").textContent.trim(),
        liftSize: [$("#lift-carbon").offsetWidth, $("#lift-carbon").offsetHeight],
        freshSize: [$("#fresh-slip").offsetWidth, $("#fresh-slip").offsetHeight],
        bellDisabled: $("#bell").disabled,
        checkInDisabled: $("#check-in").disabled,
        arrivalHidden: $("#arrival").hidden,
      };
    })()`);
    check(`Silence shows "No confirmation received." and "The bell did not ring." (${w})`, "5.1, 5.2, 13.8",
      silence.text === "No confirmation received." && silence.caption === "The bell did not ring." &&
      silence.lift === "Lift carbon copy" && silence.fresh === "Sign a fresh slip for the same stay" &&
      silence.bellDisabled && silence.checkInDisabled && silence.arrivalHidden,
      JSON.stringify(silence));
    const audioAfter = await page.eval(`window.__acCount`);
    check(`no AudioContext created by load or bell press with sound off (${w})`, "14.1, 14.2",
      audioBefore === 0 && audioAfter === 0, `before=${audioBefore} after=${audioAfter}`);

    await overflowCheck(page, `silence ${w}`);
    await targetsFontsCheck(page, `silence ${w}`);
    await styleAudit(page, `silence ${w}`);
    await page.screenshot(path.join(shots, `silence-${width}.png`));

    // Lift carbon copy, with the read paused first
    const pageId = body.page;
    await page.eval(INSTALL_REVEAL_WATCH);
    page.hold.push("/api/carbon");
    await page.click("#lift-carbon");
    await page.waitPaused("/api/carbon");
    await sleep(100);
    const rest = await page.eval(PAPER_AT_REST);
    check(`paper at rest and no rows while /api/carbon is pending (from Silence, ${w})`, "13.12",
      !rest.revealing && !rest.lifted && rest.carbonHidden && rest.rows === 0, JSON.stringify(rest));
    await page.release("/api/carbon");
    await page.waitFor(`document.getElementById("guestbook").classList.contains("is-lifted")`, 5000, "carbon paper lifted");
    await page.settle();

    const stored = await nodeCarbon(server, pageId);
    const shown = await page.eval(ROWS_PROBE);
    const e = stored[0] || {};
    check(`Lift carbon copy shows exactly the one K-07 row stored in the temp DB (${w})`, "6.4, 6.10, 13.10",
      stored.length === 1 && shown.length === 1 && e.slip === "K-07" && e.guest === "Kiro" &&
      rowMatches(shown[0], e),
      `stored=${JSON.stringify(stored)} shown=${JSON.stringify(shown)}`);
    const rev = await page.eval(`window.__reveal`);
    const dur = rev.peel ? parseFloat(rev.peel.duration) * (rev.peel.duration.endsWith("ms") ? 0.001 : 1) : NaN;
    check(`reveal starts after the rows are inserted, carbon-peel at most 1.2 s (${w})`, "13.10, 13.11",
      rev.seq.indexOf("rows") >= 0 && rev.seq.indexOf("revealing") > rev.seq.indexOf("rows") &&
      rev.peel && rev.peel.name === "carbon-peel" && dur > 0 && dur <= 1.2,
      JSON.stringify(rev));

    const hand = await page.eval(`(() => {
      const f = getComputedStyle(document.querySelector("div.carbon-row")).fontFamily.replace(/["']/g, "");
      return f;
    })()`);
    check(`carbon rows use the Snell Roundhand hand stack (${w})`, "13.19", hand.startsWith("Snell Roundhand"), hand);
    await overflowCheck(page, `carbon ${w}`);
    await targetsFontsCheck(page, `carbon ${w}`);
    await styleAudit(page, `carbon ${w}`);
    await page.screenshot(path.join(shots, `carbon-${width}.png`));

    // Continue
    const getsBefore = page.carbonGets().length;
    const contVisible = await page.eval(VISIBLE_TEXT("#continue"));
    await page.click("#continue");
    await sleep(400);
    const expl = await page.eval(VISIBLE_TEXT("#explanation"));
    check(`Continue shows the explanation and sends no request (${w})`, "6.8, 11.7",
      contVisible === "Continue" && expl === "Your first signature reached the book. The bell never sounded." &&
      page.carbonGets().length === getsBefore && page.posts().length === 1,
      `continue=${contVisible} explanation=${expl} newGets=${page.carbonGets().length - getsBefore}`);

    // Re-read from the open sheet: paper back at rest and rows cleared while pending
    page.hold.push("/api/carbon");
    await page.click("#carbon-corner");
    await page.waitPaused("/api/carbon");
    await sleep(100);
    const rest2 = await page.eval(PAPER_AT_REST);
    check(`paper at rest and rows cleared while a re-read is pending (${w})`, "13.12",
      !rest2.revealing && !rest2.lifted && rest2.rows === 0, JSON.stringify(rest2));
    await page.release("/api/carbon");
    await page.waitFor(`document.getElementById("guestbook").classList.contains("is-lifted")`, 5000, "carbon paper lifted again");

    // Read failure: stop the temp server, then read again
    await stopProcess(server.proc);
    await page.click("#carbon-corner");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "read-failure"`, 8000, "read-failure state");
    await page.waitFor(`document.getElementById("live").textContent === "The carbon copy could not be read."`, 2000, "Live_Region read-failure text");
    await page.settle();
    const fail = await page.eval(`(() => {
      ${PROBE_HELPERS}
      const book = $("#guestbook");
      return {
        text: visible($("#read-failure p")) && $("#read-failure p").textContent.trim(),
        again: visible($("#read-again")) && $("#read-again").textContent.trim(),
        rows: $("#carbon-rows").children.length,
        continueVisible: visible($("#continue")),
        carbonVisible: visible($("#carbon")),
        revealing: book.classList.contains("is-revealing"),
        lifted: book.classList.contains("is-lifted"),
        live: $("#live").textContent,
      };
    })()`);
    check(`read failure shows "The carbon copy could not be read." and "Try reading again", no rows, no Continue, paper at rest (${w})`,
      "6.11, 6.12, 6.13, 13.13",
      fail.text === "The carbon copy could not be read." && fail.again === "Try reading again" && fail.rows === 0 &&
      !fail.continueVisible && !fail.carbonVisible && !fail.revealing && !fail.lifted &&
      fail.live === "The carbon copy could not be read.",
      JSON.stringify(fail));
    await overflowCheck(page, `read failure ${w}`);
    await styleAudit(page, `read failure ${w}`);
    await page.screenshot(path.join(shots, `read-failure-${width}.png`));
  } finally {
    await page.close();
    await stopProcess(server.proc);
  }
}

// ---------------------------------------------------------------------------
// Other scenarios, on one shared temp server

async function layoutScenario(cdp, server) {
  const page = await openPage(cdp, { width: 320 });
  try {
    await page.goto(server.origin + "/");
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewport(width);
      await page.reload();
      await overflowCheck(page, `arrival ${width}px`);
      if (width === 320) await targetsFontsCheck(page, `arrival ${width}px`);

      const box = await page.eval(`(() => {
        const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top + scrollY, b: b.bottom + scrollY }; };
        return { setting: r("#setting"), book: r("#guestbook"), slip: r(".slip"), bell: r("#bell"), checkIn: r("#check-in") };
      })()`);
      if (width === 1280) {
        const sideBySide = box.book.r <= box.slip.l && box.book.t < box.slip.b && box.slip.t < box.book.b;
        const bellBeside = box.bell.l >= box.slip.r - 1 && box.bell.t < box.slip.b && box.slip.t < box.bell.b;
        check("1280px: guestbook left of the slip, bell beside (right of) the slip", "13.22",
          sideBySide && bellBeside, JSON.stringify(box));
        check("1280px: Check in beneath the slip", "13.22",
          box.checkIn.t >= box.slip.b - 1 && box.checkIn.l < box.slip.r && box.slip.l < box.checkIn.r, JSON.stringify({ slip: box.slip, checkIn: box.checkIn }));
      }
      if (width === 375) {
        const order = [box.setting.t, box.book.t, box.slip.t, box.bell.t, box.checkIn.t];
        check("375px: story order setting, guestbook, slip, bell, Check in", "13.23",
          order.every((v, i) => i === 0 || v > order[i - 1]), JSON.stringify(order.map((v) => Math.round(v))));
      }
    }
  } finally {
    await page.close();
  }
}

async function keyboardScenario(cdp, server) {
  const page = await openPage(cdp, { width: 1280 });
  try {
    await page.goto(server.origin + "/");
    await page.eval(`document.getElementById("bell").focus()`);
    const focused = await page.eval(`document.activeElement && document.activeElement.id`);
    await page.pressEnter();
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "silence"`, 8000, "Silence after Enter");
    await sleep(200);
    const posts = page.posts();
    const body = posts[0] ? postBody(posts[0]) : {};
    check("Enter on the focused bell sends exactly one POST and reaches Silence", "13.6, 11.6",
      focused === "bell" && posts.length === 1 && body.slip === "K-07" && body.guest === "Kiro" && body.fault === "after-writing",
      `focused=${focused} posts=${posts.length} body=${JSON.stringify(body)}`);
  } finally {
    await page.close();
  }
}

async function typedNameScenario(cdp, server) {
  const page = await openPage(cdp, { width: 1280 });
  try {
    await page.goto(server.origin + "/");
    await page.click("#guest-name");
    await page.send("Input.insertText", { text: "Anu" });
    await page.click("#check-in");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "silence"`, 8000, "Silence after Check in");
    await page.click("#lift-carbon");
    await page.waitFor(`document.getElementById("guestbook").classList.contains("is-lifted")`, 5000, "carbon lifted");
    const posts = page.posts();
    const body = posts[0] ? postBody(posts[0]) : {};
    const stored = body.page ? await nodeCarbon(server, body.page) : [];
    const shown = await page.eval(ROWS_PROBE);
    check(`typed name "Anu" is sent and shown in the carbon row`, "2.1, 2.3, 6.4",
      posts.length === 1 && body.guest === "Anu" && stored.length === 1 && stored[0].guest === "Anu" &&
      shown.length === 1 && rowMatches(shown[0], stored[0]) && shown[0].guest === "Anu",
      `posts=${posts.length} body=${JSON.stringify(body)} stored=${JSON.stringify(stored)} shown=${JSON.stringify(shown)}`);
  } finally {
    await page.close();
  }
}

async function soundScenario(cdp, server) {
  const page = await openPage(cdp, { width: 1280 });
  try {
    await page.goto(server.origin + "/");
    const fresh = await page.eval(`({ text: document.getElementById("sound-toggle").textContent.trim(), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), hidden: document.getElementById("sound-toggle").hidden, count: window.__acCount, key: sessionStorage.getItem("bhoottrace.sound") })`);
    check("fresh session: sound off, aria-pressed false, zero AudioContexts", "14.1, 14.2",
      fresh.text === "Sound off" && fresh.pressed === "false" && !fresh.hidden && fresh.count === 0, JSON.stringify(fresh));

    await page.click("#sound-toggle");
    let on = null;
    try {
      await page.waitFor(`window.__acs.length === 1 && window.__acs[0].state === "running"`, 3000, "running AudioContext");
    } catch {}
    on = await page.eval(`({ text: document.getElementById("sound-toggle").textContent.trim(), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), key: sessionStorage.getItem("bhoottrace.sound"), count: window.__acCount, state: window.__acs[0] && window.__acs[0].state })`);
    check(`toggle on: "Sound on", aria-pressed true, sessionStorage "on", one running AudioContext`, "14.2, 14.3, 14.8",
      on.text === "Sound on" && on.pressed === "true" && on.key === "on" && on.count === 1 && on.state === "running", JSON.stringify(on));

    await page.eval(`(() => {
      const c = window.__acs[0];
      window.__clickAt = null; window.__suspendedAt = null;
      document.addEventListener("click", () => { if (window.__clickAt === null) window.__clickAt = performance.now(); }, true);
      if (c) c.addEventListener("statechange", () => { if (c.state === "suspended" && window.__suspendedAt === null) window.__suspendedAt = performance.now(); });
      return true;
    })()`);
    await page.click("#sound-toggle");
    try { await page.waitFor(`window.__suspendedAt !== null`, 2000, "suspend"); } catch {}
    const off = await page.eval(`({ text: document.getElementById("sound-toggle").textContent.trim(), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), key: sessionStorage.getItem("bhoottrace.sound"), count: window.__acCount, state: window.__acs[0] && window.__acs[0].state, ms: window.__suspendedAt !== null && window.__clickAt !== null ? window.__suspendedAt - window.__clickAt : null })`);
    check(`toggle off: "Sound off", aria-pressed false, sessionStorage "off", context suspended within 150 ms`, "14.2, 14.5, 14.8",
      off.text === "Sound off" && off.pressed === "false" && off.key === "off" && off.count === 1 && off.state === "suspended" && off.ms !== null && off.ms <= 150,
      JSON.stringify(off));
  } finally {
    await page.close();
  }

  // Stored choice: "on" in sessionStorage, reload, sound starts at the first gesture
  const page2 = await openPage(cdp, { width: 1280 });
  try {
    await page2.goto(server.origin + "/");
    await page2.eval(`sessionStorage.setItem("bhoottrace.sound", "on")`);
    await page2.reload();
    const before = await page2.eval(`({ text: document.getElementById("sound-toggle").textContent.trim(), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), count: window.__acCount })`);
    await page2.click("#setting");
    await sleep(200);
    const after = await page2.eval(`window.__acCount`);
    check(`stored "on": toggle shows on with zero AudioContexts until the first click, then one`, "14.9",
      before.text === "Sound on" && before.pressed === "true" && before.count === 0 && after === 1,
      `before=${JSON.stringify(before)} after=${after}`);
  } finally {
    await page2.close();
  }
}

async function noWebAudioScenario(cdp, server) {
  const page = await openPage(cdp, { width: 1280, noWebAudio: true });
  try {
    await page.goto(server.origin + "/");
    const t = await page.eval(`(() => { ${PROBE_HELPERS} return { hidden: $("#sound-toggle").hidden, visible: visible($("#sound-toggle")), ac: typeof window.AudioContext }; })()`);
    await page.click("#bell");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "silence"`, 8000, "Silence without Web Audio");
    await sleep(200);
    const silence = await page.eval(VISIBLE_TEXT("#silence-text"));
    check("no Web Audio: toggle hidden, no exceptions, bell gives one POST and Silence", "14.10",
      t.ac !== "function" && t.hidden && !t.visible && page.exceptions.length === 0 && page.posts().length === 1 &&
      silence === "No confirmation received.",
      `toggle=${JSON.stringify(t)} exceptions=${JSON.stringify(page.exceptions)} posts=${page.posts().length} silence=${silence}`);
  } finally {
    await page.close();
  }
}

async function reducedMotionScenario(cdp, server) {
  const page = await openPage(cdp, { width: 1280, reducedMotion: true });
  try {
    await page.goto(server.origin + "/");
    const running = await page.eval(`document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.transitionProperty || "?")`);
    const still = await page.eval(`(() => {
      ${PROBE_HELPERS}
      return [".rain", ".fog-a", ".fog-b"].map((s) => {
        const el = $(s); const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        return { s, shown: r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility === "visible" && parseFloat(cs.opacity) > 0 };
      });
    })()`);
    check("reduced motion: no running animations after load, rain and fog still visible", "12.4, 14.11",
      running.length === 0 && still.every((x) => x.shown), `running=${JSON.stringify(running)} layers=${JSON.stringify(still)}`);

    await page.click("#bell");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "silence"`, 8000, "Silence (reduced motion)");
    const runningAfterPress = await page.eval(`document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.transitionProperty || "?")`);
    await page.eval(INSTALL_REVEAL_WATCH);
    await page.click("#lift-carbon");
    await page.waitFor(`document.querySelector(".desk-scene").dataset.state === "carbon"`, 5000, "Carbon (reduced motion)");
    await page.settle();
    const rev = await page.eval(`({ ever: window.__reveal.everRevealing, lifted: document.getElementById("guestbook").classList.contains("is-lifted"), running: document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.transitionProperty || "?") })`);
    check("reduced motion: reveal ends in is-lifted without is-revealing, nothing animates", "12.4, 14.12",
      rev.lifted && !rev.ever && rev.running.length === 0 && runningAfterPress.length === 0,
      `${JSON.stringify(rev)} afterPress=${JSON.stringify(runningAfterPress)}`);
  } finally {
    await page.close();
  }
}

function assetCheck(origins) {
  const allowed = /^\/(static\/[\w-]+\.(css|js)|api\/(check-in|carbon))?$/;
  const bad = [];
  for (const r of allRequests) {
    let u;
    try { u = new URL(r.url); } catch { bad.push(r.url); continue; }
    if (!origins.includes(u.origin) || !allowed.test(u.pathname) || ["Image", "Font", "Media"].includes(r.type)) {
      bad.push(`${r.type} ${r.url}`);
    }
  }
  check("no external, image, font or audio requests (only /, /static/*.css|js, /api/*)", "13.4, 13.20, 14.6",
    allRequests.length > 0 && bad.length === 0, [...new Set(bad)].slice(0, 8).join("; "));
}

// ---------------------------------------------------------------------------

async function main({ shots }) {
  const origins = [];
  const { cdp } = await launchBrowser();

  const shared = await startServer();
  origins.push(shared.origin);

  await scenario("layout", () => layoutScenario(cdp, shared));
  await scenario("keyboard bell", () => keyboardScenario(cdp, shared));
  await scenario("typed name", () => typedNameScenario(cdp, shared));
  await scenario("sound", () => soundScenario(cdp, shared));
  await scenario("no Web Audio", () => noWebAudioScenario(cdp, shared));
  await scenario("reduced motion", () => reducedMotionScenario(cdp, shared));

  for (const width of [1280, 390]) {
    await scenario(`story ${width}px`, () => storyRun(cdp, width, shots, origins));
  }

  assetCheck(origins);
  check("no uncaught script exceptions on any page (outside the no-Web-Audio run, which is checked above)", "13.25",
    allExceptions.length === 0, allExceptions.slice(0, 3).join(" | "));
}

// Retired in task 8.1: the 2D page this file checks is no longer served at /.
const RETIRED = true;
if (RETIRED) {
  console.log("check_scene.mjs is retired (task 8.1): the 2D reception page it checked was replaced by the 3D shell.");
  console.log("Run node bhoottrace/browser_check/check_scene_3d.mjs instead; its header lists each retired check with its reason.");
  process.exit(0);
}
runChecks(main, { timeoutMs: GLOBAL_TIMEOUT_MS });
