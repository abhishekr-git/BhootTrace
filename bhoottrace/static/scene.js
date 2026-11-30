// BhootTrace 1.0 — The Midnight Guestbook: Scene_Client.
// Plain script loaded with `defer`. No HTML string injection: every stored or
// typed value is rendered with textContent (Requirement 2.5).
//
// Shared implementation going forward: static/ui-helpers.js (task 7.5,
// Requirement 2.2) holds the guest-name normalisation, textContent setters, the
// clear-then-set announcer, first-control focus and Reduced_Motion detection
// used by the 3D path and the Fallback_Scene. This classic deferred script
// cannot import an ES module, so its own copies below (normaliseName, announce,
// firstControl, prefersReducedMotion) stay only until task 8.1 stops loading
// it. New code imports ui-helpers.js instead of copying from here.
(function () {
  "use strict";

  var SECTION_IDS = ["arrival", "silence", "carbon", "read-failure", "http-error", "keys"];
  var SILENCE_TEXT = "No confirmation received.";

  // --- Page identity (Requirement 1.1) -------------------------------------

  // crypto.randomUUID only exists in secure contexts; a phone opening
  // http://192.168.x.x is not one, so fall back to getRandomValues.
  function newPageId() {
    var c = window.crypto;
    if (c && typeof c.randomUUID === "function") {
      return c.randomUUID();
    }
    var bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
      hex += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
      if (i === 3 || i === 5 || i === 7 || i === 9) hex += "-";
    }
    return hex;
  }

  // --- Guest_Name (Requirements 2.1, 2.2) ----------------------------------

  function normaliseName(raw) {
    return String(raw == null ? "" : raw).trim().slice(0, 80) || "Kiro";
  }

  // --- Scene model ---------------------------------------------------------

  var scene = {
    page: newPageId(),   // generated once, at load
    guest: "Kiro",
    state: "Arrival",
    entries: [],         // last Carbon_Reader response only
    checkInFlight: false,
    readInFlight: false,
    cameFrom: null       // "silence" when the carbon is lifted from the Silence_State

  };

  function $(id) {
    return document.getElementById(id);
  }

  // --- Live_Region (Requirement 12.3) --------------------------------------

  // Clear first, then set on the next frame, so a repeated message is
  // announced again by assistive technology.
  function announce(text) {
    var live = $("live");
    if (!live) return;
    live.textContent = "";
    var set = function () { live.textContent = text; };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(set);
    } else {
      set();
    }
  }

  // --- Sections ------------------------------------------------------------

  function firstControl(section) {
    var controls = section.querySelectorAll("input, button");
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i];
      if (!el.hidden && !el.disabled) return el;
    }
    return null;
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // --- Carbon paper (Requirements 13.10-13.13, 12.4, 14.12) ----------------

  var REVEAL_ANIMATION = "carbon-peel";
  var REVEAL_FALLBACK_MS = 1300;
  var reveal = { timer: null, listener: null, paper: null };

  function cancelReveal() {
    if (reveal.timer !== null) {
      window.clearTimeout(reveal.timer);
      reveal.timer = null;
    }
    if (reveal.listener && reveal.paper) {
      reveal.paper.removeEventListener("animationend", reveal.listener);
    }
    reveal.listener = null;
    reveal.paper = null;
  }

  // Put the carbon paper back at rest over the ruled area, with no animation.
  function resetCarbonPaper() {
    cancelReveal();
    var book = $("guestbook");
    if (!book) return;
    book.classList.remove("is-revealing");
    book.classList.remove("is-lifted");
  }

  // Peel the carbon paper away. Called only after a Successful_Carbon_Read
  // has been rendered into #carbon-rows (13.10, 13.11).
  function playReveal() {
    var book = $("guestbook");
    if (!book) return;
    resetCarbonPaper();
    if (prefersReducedMotion()) {
      book.classList.add("is-lifted"); // instant state change (12.4, 14.12)
      return;
    }
    var paper = book.querySelector(".carbon-paper");
    void book.offsetWidth; // restart the animation on a re-read
    book.classList.add("is-revealing");

    function finish() {
      cancelReveal();
      book.classList.remove("is-revealing");
      book.classList.add("is-lifted");
    }
    if (paper) {
      reveal.paper = paper;
      reveal.listener = function (event) {
        if (event.target !== paper) return;
        if (event.animationName && event.animationName !== REVEAL_ANIMATION) return;
        finish();
      };
      paper.addEventListener("animationend", reveal.listener);
    }
    // In case animationend never fires (animation overridden, tab hidden).
    reveal.timer = window.setTimeout(finish, REVEAL_FALLBACK_MS);
  }

  // Hide every section, show one, and move focus to its first control.
  function show(sectionId) {
    var desk = document.querySelector(".desk-scene");
    if (desk) desk.dataset.state = sectionId;
    // The paper is lifted only while the Carbon_Sheet is shown; playReveal
    // runs after show("carbon") (13.13).
    if (sectionId !== "carbon") resetCarbonPaper();
    var shown = null;
    for (var i = 0; i < SECTION_IDS.length; i++) {
      var section = $(SECTION_IDS[i]);
      if (!section) continue;
      var visible = SECTION_IDS[i] === sectionId;
      section.hidden = !visible;
      if (visible) shown = section;
    }
    if (shown) {
      var control = firstControl(shown);
      if (control) control.focus();
    }
    return shown;
  }

  // --- Outcomes ------------------------------------------------------------

  // #check-in and #bell are enabled only in Arrival with no check-in in flight (2.4, 13.6).
  function setCheckInDisabled(flag) {
    var ids = ["check-in", "bell"];
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (el) el.disabled = flag;
    }
  }

  function enterArrival() {
    scene.state = "Arrival";
    resetCarbonPaper();
    setCheckInDisabled(false);
    show("arrival");
    announce("At the desk. Slip K-07 waits for your name.");
  }

  // Lost_Reply on K-07: no Receipt is held, save outcome unknown (4.5, 5.1, 5.3, 5.6).
  function enterSilence() {
    scene.state = "Silence";
    scene.cameFrom = "silence";
    setCheckInDisabled(true);
    $("silence-text").textContent = SILENCE_TEXT;
    show("silence");
    announce(SILENCE_TEXT);
  }

  // HTTP error or unexpected reply: stay out of the Silence_State (5.5).
  function enterHttpError(message) {
    scene.state = "HttpError";
    setCheckInDisabled(true);
    $("http-status").textContent = message;
    show("http-error");
    announce(message);
  }

  // --- Check-in (Requirements 2.3, 2.4, 4.5, 4.6) --------------------------

  function checkIn() {
    if (scene.checkInFlight || scene.state !== "Arrival") return;
    scene.guest = normaliseName($("guest-name").value);
    scene.checkInFlight = true;
    scene.state = "CheckingIn";
    setCheckInDisabled(true);
    announce("Signing slip K-07.");

    fetch("/api/check-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        page: scene.page,
        slip: "K-07",
        guest: scene.guest,
        fault: "after-writing"
      })
    }).then(function (response) {
      if (!response.ok) {
        enterHttpError("The desk returned HTTP " + response.status + ".");
      } else {
        // The after-writing fault should never produce a reply. Do not fake
        // the silence; report what actually happened.
        enterHttpError("The desk replied unexpectedly.");
      }
    }, function () {
      // fetch rejected: the connection closed with no HTTP response.
      // Only this drives the Silence_State; no timer stands in for it.
      enterSilence();
    }).then(function () {
      scene.checkInFlight = false;
      // Both outcomes leave Arrival, so the controls stay disabled until
      // enterArrival() re-enables them.
      if (scene.state === "Arrival") setCheckInDisabled(false);
    });
  }

  // --- Bell (Requirements 13.6, 13.7, 14.4) ---------------------------------

  var PRESS_FALLBACK_MS = 250;
  var pressTimer = null;

  // Only the plunger moves; nothing vibrates, swings or shows sound lines.
  function pressPlunger() {
    var bell = $("bell");
    if (!bell) return;
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
    if (prefersReducedMotion()) {
      bell.classList.remove("is-pressed");
      return;
    }
    bell.classList.remove("is-pressed");
    void bell.offsetWidth;
    bell.classList.add("is-pressed");
    var plunger = bell.querySelector(".bell-plunger");
    function release() {
      if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
      }
      bell.removeEventListener("animationend", onEnd);
      bell.classList.remove("is-pressed");
    }
    function onEnd(event) {
      if (plunger && event.target !== plunger) return;
      release();
    }
    bell.addEventListener("animationend", onEnd);
    pressTimer = window.setTimeout(release, PRESS_FALLBACK_MS);
  }

  function ringBell() {
    if (scene.checkInFlight || scene.state !== "Arrival") return;
    pressPlunger();
    if (window.BhootSound && window.BhootSound.enabled()) window.BhootSound.tap();
    checkIn();
  }

  // --- Carbon read (Requirements 6.4-6.14, 11.4, 11.7, 12.3) ---------------

  var READ_FAILURE_TEXT = "The carbon copy could not be read.";
  var EXPLANATION_TEXT = "Your first signature reached the book. The bell never sounded.";
  var READ_TRIGGER_IDS = ["lift-carbon", "carbon-corner", "read-again", "keys-lift"];

  function setReadTriggersDisabled(disabled) {
    for (var i = 0; i < READ_TRIGGER_IDS.length; i++) {
      var el = $(READ_TRIGGER_IDS[i]);
      if (el) el.disabled = disabled;
    }
  }

  // Remove every rendered row, the explanation and Continue, so each read
  // result is drawn from its own response only (6.10, 6.12).
  function clearCarbonSheet() {
    var rows = $("carbon-rows");
    while (rows.firstChild) rows.removeChild(rows.firstChild);
    $("explanation").textContent = "";
    $("continue").hidden = true;
  }

  function span(text, className) {
    var el = document.createElement("span");
    if (className) el.className = className;
    el.textContent = text;
    return el;
  }

  function line(className, parts) {
    var el = document.createElement("div");
    el.className = className;
    for (var i = 0; i < parts.length; i++) {
      // A plain space between tokens: lines wrap there, never inside a token.
      if (i > 0) el.appendChild(document.createTextNode(" "));
      el.appendChild(parts[i]);
    }
    return el;
  }

  // One carbon row as three handwritten lines:
  //   "Slip K-07 · Entry 1" / the guest name / "Saved <date> <time>".
  // The Saved_Time is split at "T" for display only; the exact string the
  // Carbon_Reader returned stays on the row as data-saved-at and title.
  function renderRow(entry) {
    var savedAt = String(entry.saved_at);
    var t = savedAt.indexOf("T");
    var date = t < 0 ? savedAt : savedAt.slice(0, t);
    var time = t < 0 ? "" : savedAt.slice(t + 1);

    var row = document.createElement("div");
    row.className = "carbon-row";
    row.setAttribute("data-saved-at", savedAt);
    row.title = savedAt;

    var sep = span("\u00b7", "row-sep");
    sep.setAttribute("aria-hidden", "true");
    row.appendChild(line("row-ref", [
      span("Slip " + String(entry.slip), "row-slip"),
      sep,
      span("Entry " + String(entry.receipt), "row-entry")
    ]));
    row.appendChild(line("row-guest", [span(String(entry.guest), "row-name")]));
    var saved = [span("Saved", "row-saved-label"), span(date, "row-date")];
    if (time) saved.push(span(time, "row-time"));
    row.appendChild(line("row-saved", saved));
    return row;
  }

  function holdsFirstSignature(entries) {
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (e && e.slip === "K-07" && e.guest === scene.guest) return true;
    }
    return false;
  }

  // Successful_Carbon_Read: render only what the Carbon_Reader returned.
  function enterCarbon(entries) {
    scene.state = "Carbon";
    scene.entries = entries;
    clearCarbonSheet();
    var rows = $("carbon-rows");
    if (entries.length === 0) {
      var blank = document.createElement("p");
      blank.className = "carbon-row";
      blank.textContent = "Blank carbon paper";
      rows.appendChild(blank);
    } else {
      for (var i = 0; i < entries.length; i++) {
        rows.appendChild(renderRow(entries[i]));
      }
    }
    // Continue only after a lift from the Silence path with a matching
    // K-07 Entry (6.7, 6.9).
    var offerContinue = scene.cameFrom === "silence" && holdsFirstSignature(entries);
    $("continue").hidden = !offerContinue;
    show("carbon");
    announce(entries.length + (entries.length === 1 ? " entry found." : " entries found."));
    playReveal();
  }

  // Carbon_Read_Failure: show only the read-failure section (6.11-6.13).
  function enterReadFailure() {
    scene.state = "ReadFailure";
    scene.entries = [];
    resetCarbonPaper();
    clearCarbonSheet();
    show("read-failure");
    announce(READ_FAILURE_TEXT);
  }

  function readCarbon() {
    if (scene.readInFlight) return;
    scene.readInFlight = true;
    setReadTriggersDisabled(true);
    // Paper at rest, and no rows showing, while the request runs (13.12).
    resetCarbonPaper();
    var sheet = $("carbon");
    if (sheet && !sheet.hidden) {
      var rows = $("carbon-rows");
      while (rows.firstChild) rows.removeChild(rows.firstChild);
    }

    fetch("/api/carbon?page=" + encodeURIComponent(scene.page), {
      method: "GET",
      cache: "no-store"
    }).then(function (response) {
      if (response.status !== 200) return null;
      return response.json().then(function (body) {
        return Array.isArray(body) ? body : null;
      }, function () {
        return null;
      });
    }, function () {
      return null; // network error
    }).then(function (entries) {
      scene.readInFlight = false;
      setReadTriggersDisabled(false);
      if (entries) {
        enterCarbon(entries);
      } else {
        enterReadFailure();
      }
    });
  }

  // Continue: reveal the explanation and advance; sends no request (6.8).
  function continueFromCarbon() {
    var button = $("continue");
    if (button.hidden) return;
    var explanation = $("explanation");
    explanation.textContent = EXPLANATION_TEXT;
    button.hidden = true;
    scene.cameFrom = null;
    scene.state = "Explained";
    var corner = $("carbon-corner");
    if (corner) corner.focus();
    announce(EXPLANATION_TEXT);
  }

  // --- Fresh slip (TASK 6.1 PLACEHOLDER) -----------------------------------

  // TODO(task 6.1): replace with the K-08 "send-receipt" check-in.
  function signFreshSlip() {
    announce("Not wired yet");
  }

  // --- Wiring --------------------------------------------------------------

  function on(id, handler) {
    var el = $(id);
    if (el) el.addEventListener("click", handler);
  }

  on("check-in", checkIn);
  on("bell", ringBell); // native <button>: Enter and Space arrive as click
  // #sound-toggle is wired by sound.js itself; wiring it here too would
  // toggle twice per click.
  on("http-retry", enterArrival);
  on("lift-carbon", function () { readCarbon(); });
  on("carbon-corner", function () { readCarbon(); });
  on("read-again", function () { readCarbon(); });
  on("keys-lift", function () { readCarbon(); });
  on("continue", continueFromCarbon);
  on("fresh-slip", function () { signFreshSlip(); });

  // Enter in the name field submits, like a form.
  var nameField = $("guest-name");
  if (nameField) {
    nameField.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        checkIn();
      }
    });
  }

  // Optional console checks.
  window.BhootTrace = { newPageId: newPageId, normaliseName: normaliseName };
})();
