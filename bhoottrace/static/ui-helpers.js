// BhootTrace 1.0 — "The Guest Who Never Left": shared UI helpers.
//
// The scene.js UI behaviours that Requirement 2.2 carries forward, in one
// module shared by the 3D path (Accessible_Layer, Guide, dialogue, Case_Report)
// and the Fallback_Scene:
//   - Guest_Name normalisation: trim, at most 80 characters, default "Kiro"
//   - textContent-only rendering of stored or typed values (Requirement 44.1)
//   - the clear-then-set live-region announcer
//   - focus on the first enabled control of a new step (Requirement 40.2)
//   - Reduced_Motion: the in-app setting or `prefers-reduced-motion: reduce`
//
// Nothing here touches `window` or `document` at import time. Each function
// takes its browser dependency (document, requestAnimationFrame, matchMedia) as
// an option that defaults to the global, so Node tests can pass small fakes.
// No function parses HTML: values reach the page only through textContent,
// setAttribute and text nodes, so a plain grep for HTML sinks finds nothing.

// Guest_Name normalisation lives in the Story_Director, which sends the name
// with the check-in. Re-exporting it keeps one implementation: the name the
// player sees is the name the server stores. It counts Unicode code points, as
// the Desk_Server's length check does, so an emoji is never cut in half.
export { DEFAULT_GUEST, GUEST_MAX_CHARS, normaliseGuest } from "./story-director.js";

// --- textContent-only rendering (Requirement 44.1) ---------------------------

const asText = (value) => (value == null ? "" : String(value));

/** Show a stored or typed value as plain text; null and undefined show nothing. */
export function setText(node, value) {
  node.textContent = asText(value);
  return node;
}

// Attributes that run script or load a document from a string value.
const SCRIPT_ATTRIBUTE = /^(on|srcdoc$)/i;

/**
 * Build an element without HTML parsing.
 *   text      set with textContent
 *   attrs     set with setAttribute; null/false skip the attribute, true sets it
 *             empty; event-handler (on*) and srcdoc attributes throw
 *   children  nodes, or strings that become text nodes
 *   doc       the document to build in (defaults to the global document)
 */
export function el(tag, { className, text, attrs, children, doc = globalThis.document } = {}) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (SCRIPT_ATTRIBUTE.test(name)) throw new Error(`el(): refusing the "${name}" attribute`);
    if (value == null || value === false) continue;
    node.setAttribute(name, value === true ? "" : String(value));
  }
  if (text != null) node.textContent = String(text);
  for (const child of children ?? []) {
    node.appendChild(typeof child === "string" ? doc.createTextNode(child) : child);
  }
  return node;
}

// --- Live region ---------------------------------------------------------------

function browserRaf(callback) {
  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(callback);
  } else {
    callback();
  }
}

/**
 * Return announce(text) for one live-region element. Each call clears the region
 * and sets the text on the next frame, so a repeated message is announced again
 * by assistive technology. When two calls land in the same frame only the later
 * text is set. Pass raf: null to set the text at once.
 */
export function createAnnouncer(liveEl, { raf = browserRaf } = {}) {
  let latest = 0;
  return function announce(text) {
    if (!liveEl) return;
    const token = ++latest;
    const message = asText(text);
    liveEl.textContent = "";
    const set = () => {
      if (token === latest) liveEl.textContent = message;
    };
    if (typeof raf === "function") raf(set);
    else set();
  };
}

// --- Focus (Requirement 40.2) ----------------------------------------------------

export const CONTROL_SELECTOR = "button, input, select, textarea";

// Hidden itself, inside a hidden element of the container, or an <input type="hidden">.
function isHidden(control, container) {
  if (control.tagName === "INPUT" && String(control.type).toLowerCase() === "hidden") return true;
  for (let node = control; node && node !== container; node = node.parentElement) {
    if (node.hidden) return true;
  }
  return false;
}

/** The first control in document order that is neither disabled nor hidden, else null. */
export function firstEnabledControl(container, { selector = CONTROL_SELECTOR } = {}) {
  if (!container) return null;
  for (const control of container.querySelectorAll(selector)) {
    if (!control.disabled && !isHidden(control, container)) return control;
  }
  return null;
}

/** Move focus to the first enabled control of a new step; returns it, or null. */
export function focusFirstControl(container, options) {
  const control = firstEnabledControl(container, options);
  if (control) control.focus();
  return control;
}

// --- Reduced_Motion ----------------------------------------------------------------

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function browserMatchMedia(query) {
  return typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(query) : null;
}

/**
 * Reduced_Motion is active when the in-app setting is on or the system asks for
 * reduced motion. The in-app setting can add reduced motion but never switches
 * off a system request. A missing or failing matchMedia counts as no request.
 */
export function prefersReducedMotion({ setting = false, matchMedia = browserMatchMedia } = {}) {
  if (setting === true) return true;
  if (typeof matchMedia !== "function") return false;
  try {
    return Boolean(matchMedia(REDUCED_MOTION_QUERY)?.matches);
  } catch {
    return false;
  }
}
