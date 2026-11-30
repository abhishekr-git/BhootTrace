/* BhootTrace sound: Rain_Loop and Muffled_Tap, generated with the Web Audio API.
   No audio files and no network requests. Sound is off by default, and no
   AudioContext exists until the guest makes a gesture (Requirements 14.1-14.10). */
(function () {
  "use strict";

  var STORAGE_KEY = "bhoottrace.sound";
  var AC = window.AudioContext || window.webkitAudioContext;
  var supported = typeof AC === "function";
  var toggleButton = document.getElementById("sound-toggle");

  var on = false;          // current setting
  var ctx = null;          // created lazily inside a user gesture
  var master = null;       // single GainNode every sound passes through
  var rainBuffer = null;
  var tapBuffer = null;
  var rainSource = null;
  var rainGain = null;
  var suspendTimer = null;

  // A click on #sound-toggle may reach toggle() twice: from this file's own
  // handler and from scene.js. One click must change the setting only once.
  var clickInProgress = false;
  var toggledInClick = false;

  function readStored() {
    try {
      return window.sessionStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }

  function writeStored(value) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, value);
    } catch (e) {
      /* storage unavailable (e.g. Safari private mode); keep the in-page setting */
    }
  }

  function renderToggle() {
    if (!toggleButton) return;
    toggleButton.textContent = on ? "Sound on" : "Sound off";
    toggleButton.setAttribute("aria-pressed", on ? "true" : "false");
  }

  // --- Audio graph ---------------------------------------------------------

  function noiseBuffer(seconds, smoothing) {
    var length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    var y = 0;
    var peak = 0;
    for (var i = 0; i < length; i++) {
      var x = Math.random() * 2 - 1;
      y = smoothing ? y + smoothing * (x - y) : x; // one-pole smoother
      data[i] = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    if (peak > 0) {
      for (var j = 0; j < length; j++) data[j] /= peak;
    }
    return buffer;
  }

  function ensureContext() {
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
    }
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      var p = ctx.resume();
      if (p && typeof p.catch === "function") p.catch(function () {});
    }
    return ctx;
  }

  function startRain() {
    ensureContext();
    var t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(1, t);
    if (rainSource) return; // already raining

    if (!rainBuffer) rainBuffer = noiseBuffer(2, 0.35);
    var source = ctx.createBufferSource();
    source.buffer = rainBuffer;
    source.loop = true;

    var highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 400;

    var lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 2500;

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.04, t + 0.5);

    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(master);
    source.start(t);

    rainSource = source;
    rainGain = gain;
  }

  function stopAll() {
    if (!ctx) return;
    var t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(0, t + 0.05);
    if (rainSource) {
      try {
        rainSource.stop(t + 0.06);
      } catch (e) {
        /* already stopped */
      }
      var oldGain = rainGain;
      rainSource.onended = function () {
        try {
          oldGain.disconnect();
        } catch (e) {}
      };
    }
    rainSource = null; // turning on again builds a fresh source
    rainGain = null;
    if (suspendTimer !== null) clearTimeout(suspendTimer);
    suspendTimer = setTimeout(function () {
      suspendTimer = null;
      if (!on && ctx && typeof ctx.suspend === "function") {
        var p = ctx.suspend();
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
    }, 80);
  }

  function playTap() {
    ensureContext();
    var t = ctx.currentTime;
    if (!tapBuffer) tapBuffer = noiseBuffer(0.07, 0);

    var source = ctx.createBufferSource();
    source.buffer = tapBuffer;

    var lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 350;
    lowpass.Q.value = 0.7;

    var highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 60;

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.35, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);

    source.connect(lowpass);
    lowpass.connect(highpass);
    highpass.connect(gain);
    gain.connect(master);
    source.start(t);
    source.stop(t + 0.08);
  }

  // --- Public API ----------------------------------------------------------

  function enabled() {
    return supported && on;
  }

  function toggle() {
    if (!supported) return;
    if (clickInProgress) {
      if (toggledInClick) return;
      toggledInClick = true;
    }
    removeGestureStart();
    on = !on;
    writeStored(on ? "on" : "off");
    renderToggle();
    if (on) startRain();
    else stopAll();
  }

  function tap() {
    if (!enabled()) return;
    playTap();
  }

  // --- Start on first gesture when the stored setting is "on" --------------

  function onFirstGesture() {
    removeGestureStart();
    if (on) startRain();
  }

  function removeGestureStart() {
    document.removeEventListener("pointerdown", onFirstGesture, true);
    document.removeEventListener("keydown", onFirstGesture, true);
  }

  // --- Init ----------------------------------------------------------------

  if (!supported) {
    if (toggleButton) toggleButton.hidden = true;
  } else {
    on = readStored() === "on";
    renderToggle();
    if (on) {
      document.addEventListener("pointerdown", onFirstGesture, true);
      document.addEventListener("keydown", onFirstGesture, true);
    }
    if (toggleButton) {
      document.addEventListener(
        "click",
        function (e) {
          if (e.target === toggleButton || toggleButton.contains(e.target)) {
            clickInProgress = true;
            toggledInClick = false;
            setTimeout(function () {
              clickInProgress = false;
              toggledInClick = false;
            }, 0);
          }
        },
        true
      );
      toggleButton.addEventListener("click", toggle);
    }
  }

  window.BhootSound = {
    supported: supported,
    enabled: enabled,
    toggle: toggle,
    tap: tap
  };
})();
