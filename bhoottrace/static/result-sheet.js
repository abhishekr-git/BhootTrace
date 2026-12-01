// result-sheet.js — the YOUR REPAIR result, large and readable on a phone (mobile pass 2).
//
// The verified counts ("2 attempts · 1 operation · 1 record") are written on a 10 cm desk card in the 3D room. On a
// phone that card is a few hundred pixels wide at best, so its typed text is small. On touch and narrow screens this
// module also shows the same three real figures as a card of large numbers with a Continue button the thumb can reach.
// It adds no information: effects.js sends the strings it writes on the card ("bhoot:repair-result"), and the sheet
// shows them with textContent only. It does not hold up the story: the presentation runs on its own timing, as it does
// on a desktop; the sheet stays until the player taps Continue (or Escape) or the case is complete, so the player reads
// the result at their own pace.
//
//   const sheet = createResultSheet({ doc, win });   // listens for RESULT_EVENT on win
//   sheet.hide();                                    // the story has moved on (CASE_COMPLETE)

export const RESULT_EVENT = "bhoot:repair-result";
export const SHEET_ID = "result-sheet";
const KICKER = "YOUR REPAIR"; // the same words as the desk card and the Case Report
const CONTINUE = "Continue";

/** "2 attempts" -> { figure: "2", word: "attempts" }; anything else is shown whole. */
export function splitFigure(text) {
  const m = /^(\d+)\s+(.+)$/.exec(String(text ?? "").trim());
  return m ? { figure: m[1], word: m[2] } : { figure: String(text ?? ""), word: "" };
}

/** Phones and tablets (touch or narrow or short): the places where the 3D card is too small to read. */
export function wantsResultSheet(win = globalThis) {
  const q = (css) => !!win.matchMedia?.(css)?.matches;
  return q("(pointer: coarse)") || q("(max-width: 899.98px)") || q("(max-height: 520px)");
}

export function createResultSheet({ doc = globalThis.document, win = globalThis, onDismiss = null } = {}) {
  let el = null;
  const onKey = (e) => { if (e.key === "Escape") hide(); };

  // Sit just above the action buttons (the Skip button, the captions), so neither is covered and the sheet is in thumb reach.
  function place() {
    if (!el) return;
    const hud = doc.querySelector?.(".hud-bottom");
    const top = hud && hud.getClientRects().length ? hud.getBoundingClientRect().top : null;
    const height = win.innerHeight || 0;
    if (top !== null && height) el.style.setProperty("--sheet-bottom", `${Math.max(8, Math.round(height - top + 8))}px`);
    else el.style.removeProperty("--sheet-bottom");
  }

  function hide() {
    if (!el) return false;
    el.remove();
    el = null;
    win.removeEventListener?.("resize", place);
    doc.removeEventListener?.("keydown", onKey);
    onDismiss?.();
    return true;
  }

  function show(detail) {
    if (!doc?.body || !detail || !wantsResultSheet(win)) return null;
    hide();
    const figures = [detail.attempts, detail.operations, detail.records].map(splitFigure);
    el = doc.createElement("section");
    el.id = SHEET_ID;
    el.className = "result-sheet";
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", `${KICKER}: ${[detail.attempts, detail.operations, detail.records].join(", ")}`);
    const kicker = doc.createElement("h2");
    kicker.className = "result-sheet__kicker";
    kicker.textContent = KICKER;
    const list = doc.createElement("ul");
    list.className = "result-sheet__figures";
    for (const f of figures) {
      const item = doc.createElement("li");
      const num = doc.createElement("span");
      num.className = "result-sheet__figure";
      num.textContent = f.figure;
      const word = doc.createElement("span");
      word.className = "result-sheet__word";
      word.textContent = f.word;
      item.append(num, word);
      list.append(item);
    }
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "result-sheet__continue";
    button.textContent = CONTINUE;
    button.addEventListener("click", hide);
    // The sheet is a real control surface: a press on it never reaches the room behind it.
    for (const type of ["pointerdown", "pointerup", "click"]) el.addEventListener(type, (e) => e.stopPropagation());
    el.append(kicker, list, button);
    doc.body.append(el);
    place();
    win.addEventListener?.("resize", place);
    doc.addEventListener?.("keydown", onKey);
    return el;
  }

  const listener = (e) => show(e.detail);
  win.addEventListener?.(RESULT_EVENT, listener);
  return {
    show, hide,
    get element() { return el; },
    dispose() { hide(); win.removeEventListener?.(RESULT_EVENT, listener); },
  };
}
