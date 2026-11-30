// BhootTrace 1.0 — "The Guest Who Never Left": the Case_Report (task 10.6).
//
// The end screen shown in CASE_COMPLETE (design §4.2, §5.2; Requirements 3.5,
// 8.7, 19.8, 21.3–21.7, 26.2–26.5, 44.1, 45.4). Two parts:
//
//   const model = buildCaseReport(director.context, { assets });   // pure, Node-testable
//   renderCaseReport(document.getElementById("case-report"), model, { dispatch: director.dispatch });
//   renderCaseReport(container, null);                              // hide it again
//
// buildCaseReport reads only the director context of this playthrough:
//   context.duplicate            the duplicate page's two Slip_Ids, two Receipts and
//                                Entry count from its carbon read (and its Entries)
//   context.replay.verification  the Verification_Result as the Replay_Verifier
//                                returned it: passed, counts, receipt, slip, event_ids
//   context.sessions.incident.carbonRead  4B: the incident page's single-Entry read
//   context.interactions         the CASE_COMPLETE actions the director offers
// Every number and identifier is copied from those server values; nothing here
// counts anything (Requirement 8.7, 21.4). A value that is absent is shown as
// "not recorded" and listed in model.notRecorded, never guessed. On a valid
// CASE_COMPLETE notRecorded is empty.
//
// The model (plain data, strings only besides flags):
//   title       { brand, heading, tagline }   each { id, text }: T-01, T-19, T-20
//   purpose     the one-sentence purpose shown under the heading
//   discoveries { label, items }  the five observations (plain words, real values); the last names idempotency
//   branch      "4A" | "4B" | null;  reconstruction: the duplicate came from 4B's replay
//   verified    the Verification_Result is present and passed
//   sections    [{ id, label, paragraphs: [text], rows: [{ label, value }] }] in reading order:
//               incident, cause, repair, verification, concept (the five Requirement 21.3
//               facts), history (21.6), why (21.7), metaphors (26.2), limits (26.4, 26.5)
//   actions     [{ event, label, enabled }]   REPLAY always; OPEN_LEARN when the director offers it
//   learn       { id: "T-21", label, text } | null   revealed after OPEN_LEARN is accepted
//   evidence    { label, groups: [{ session, label, rows }] }  the native <details> disclosure
//   credits     { label, rows }               from assets.json (Requirement 45.4)
//   notRecorded [where]                       every value shown as "not recorded"
//
// renderCaseReport builds the DOM with ui-helpers.js el() only (textContent and
// setAttribute; no HTML parsing, Requirement 44.1). Its buttons dispatch the
// director's REPLAY and OPEN_LEARN events. The wording presents the duplicate
// as still stored history and the ending as prevention in the repaired replay,
// never as an Entry or Event taken back (Requirement 20.6, 21.6).

import { SCRIPT_LINES } from "./story-data.js";
import { el } from "./ui-helpers.js";

export const NOT_RECORDED = "not recorded";
export const REPLAY_EVENT = "REPLAY";
export const LEARN_EVENT = "OPEN_LEARN";
export const REPLAY_LABEL = "Replay the investigation";
export const LEARN_LABEL = "Learn the real-world application";
export const EVIDENCE_LABEL = "Examine the complete technical evidence";
export const CREDITS_LABEL = "Credits";
export const CASE_FILE_LABEL = "The case file in full";
export const LEARN_ID = "case-report-learn";
// Resolved next to this module, so it is /static/assets/assets.json on the Desk_Server.
export const ASSETS_URL = new URL("./assets/assets.json", import.meta.url).href;

const line = (id) => ({ id, text: SCRIPT_LINES[id].text });

// --- fixed wording ---------------------------------------------------------------

const INCIDENT_TEXT = {
  original: "Duplicate registration: one guest signed in twice, with two different slips, on the same guestbook page.",
  reconstruction: "Duplicate registration, reconstructed on separate records: one guest signed in twice, with two different slips, on the same guestbook page.",
};

const CAUSE_TEXT = [
  "The first check-in was saved, but its confirmation was lost, so the bell stayed silent.",
  "Receiving no confirmation does not prove that an operation failed.",
  "The retry was unsafe: it used a new slip, which told the guesthouse this was a different operation, so a second entry was saved.",
];

const REPAIR_TEXT = [
  "Reuse the original operation identifier.",
  "Retrying the same intended operation with the same identifier prevents the duplicate when the server recognises that identifier. Here the retry carried the original slip, so the guesthouse server matched it to the saved check-in and returned the original receipt.",
];

const VERIFICATION_TEXT = "Measured by the guesthouse server on the repaired replay's own page.";

const CONCEPT_TEXT = "Idempotency: repeating the same intended operation, with the same identifier, should not create an extra record.";

const HISTORY_TEXT = {
  original: "The duplicate entry from the original incident still exists in the database as history.",
  reconstruction: "The duplicate entry from the reconstructed incident still exists in the database as history.",
  replay: "In the repaired replay the first confirmation was lost again, and the retry reused the original slip, which prevented a new duplicate.",
};

// The first screen: a beginner's reading of the same case (task 15.5).
const COMPARE_TEXT = {
  nightTitle: "The night it went wrong", nightTag: "unsafe retry", nightMark: "✗ Duplicate created",
  nightResult: "Two guests. One of them never arrived.",
  replayTitle: "The repaired replay", replayTag: "safe retry", replayMark: "✓ No duplicate",
  replayResult: "One guest. The retry was recognised.",
  badge: "Verified by the server", badgeFailed: "Not verified by the server",
  kicker: "YOUR REPAIR",
};
export const BACK_LABEL = "Back to the room";
export const OPEN_REPORT_LABEL = "Open the case report";
const PURPOSE_TEXT = "BhootTrace teaches how to prevent duplicate software operations by turning real software failures into supernatural mysteries.";
const DISCOVERIES_LABEL = "What you discovered";
const IDEMPOTENCY_OBSERVATION = "That is idempotency — it works because the server recognises the repeated ID.";
const EXAMPLE_LABEL = "A familiar example: paying for a train ticket";
const EXAMPLE_TEXT = "You pay for a train ticket. The server charges you, but the confirmation never reaches your phone. "
  + "You tap Pay again. A brand-new payment can charge you twice; the same payment ID is recognised and charges once. "
  + "Same ghost, different building.";

// Requirement 21.7: at most two sentences.
const WHY_TEXT = "A lost booking or payment confirmation followed by an unsafe retry can book a room or charge a card twice. "
  + "BhootTrace is for students, beginner programmers and developers who build such systems.";

// Requirement 26.2.
const METAPHORS = [
  ["Guestbook", "the database"],
  ["Bell", "the acknowledgement: the server's reply that the operation was saved"],
  ["Slip", "the operation identifier"],
  ["Ghost (the apparition)", "an unintended additional record"],
  ["Exorcism", "verified prevention in a repaired replay"],
];

// Requirement 26.4, 26.5.
const LIMITS_TEXT = [
  "Two entries with the same guest name and different slips can be two legitimate stays: the slip, not the name, tells the server which operation it is.",
  "An idempotent retry prevents duplicate effects of retries only when the server handles the identifier correctly, and it does not solve every failure in a distributed system.",
];

const SESSION_LABELS = {
  incident: "Incident session",
  reconstruction: "Reconstruction session",
  replay: "Replay session",
};

// Verification_Result event_ids keys (server.VERIFY_EVENT_IDS), in Event_Id order.
const REPLAY_EVENTS = [
  ["first_received", "First check-in received"],
  ["first_outcome", "First check-in saved (entry created)"],
  ["withheld", "First confirmation withheld"],
  ["second_received", "Retry received"],
  ["second_outcome", "Retry recognised (entry reused)"],
  ["reply_sent", "Reply sent with the receipt"],
];

// --- the model ---------------------------------------------------------------------

const isText = (value) => typeof value === "string" && value.length > 0;
const isPresent = (value) => isText(value) || Number.isFinite(value);
const listOf = (value) => (Array.isArray(value) ? value : []);
const joinPresent = (parts, separator = " · ") => parts.filter(isText).join(separator);
/** The Event_Ids the verifier returned (present values only). */
const eventIdsOf = (verification) => (verification?.event_ids && typeof verification.event_ids === "object"
  ? Object.values(verification.event_ids).filter(isPresent) : []);

/** The Case_Report data model for one playthrough's director context; see the file header. */
export function buildCaseReport(context, { assets = null } = {}) {
  const ctx = context && typeof context === "object" ? context : {};
  const duplicate = ctx.duplicate && typeof ctx.duplicate === "object" ? ctx.duplicate : null;
  const replay = ctx.replay && typeof ctx.replay === "object" ? ctx.replay : null;
  const verification = replay?.verification && typeof replay.verification === "object" ? replay.verification : null;
  const counts = verification?.counts && typeof verification.counts === "object" ? verification.counts : null;
  const reconstruction = duplicate ? duplicate.reconstruction === true : ctx.branch === "4B";

  const notRecorded = [];
  const show = (where, raw) => {
    if (isPresent(raw)) return String(raw);
    notRecorded.push(where);
    return NOT_RECORDED;
  };
  const row = (where, label, raw) => ({ label, value: show(`${where}: ${label}`, raw) });
  const pairRow = (where, label, list) => ({
    label,
    value: [0, 1].map((index) => show(`${where}: ${label} ${index + 1}`, listOf(list)[index])).join(" and "),
  });
  const outcome = typeof verification?.passed === "boolean"
    ? (verification.passed ? "passed" : "failed")
    : show("Verification: Verifier result", null);

  const sections = [
    {
      id: "incident",
      label: "Original incident",
      paragraphs: [reconstruction ? INCIDENT_TEXT.reconstruction : INCIDENT_TEXT.original],
      rows: [
        row("Original incident", "Guest", duplicate?.guest),
        pairRow("Original incident", "Slips", duplicate?.slips),
        pairRow("Original incident", "Receipts", duplicate?.receipts),
        row("Original incident", "Entries on the page", duplicate?.count),
      ],
    },
    { id: "cause", label: "Root cause", paragraphs: [...CAUSE_TEXT], rows: [] },
    {
      id: "repair",
      label: "Repair",
      paragraphs: [...REPAIR_TEXT],
      rows: [row("Repair", "Slip reused", verification?.slip)],
    },
    {
      id: "verification",
      label: "Verification",
      paragraphs: [VERIFICATION_TEXT],
      rows: [
        { label: "Verifier result", value: outcome },
        row("Verification", "Request attempts", counts?.request_attempts),
        row("Verification", "Distinct slips (logical operations)", counts?.logical_operations),
        row("Verification", "Entries saved", counts?.entries),
        row("Verification", "Receipt", verification?.receipt),
      ],
    },
    { id: "concept", label: "Concept learned", paragraphs: [CONCEPT_TEXT], rows: [] },
    {
      id: "history",
      label: "History",
      paragraphs: [reconstruction ? HISTORY_TEXT.reconstruction : HISTORY_TEXT.original, HISTORY_TEXT.replay],
      rows: [],
    },
    { id: "why", label: "Why it matters", paragraphs: [WHY_TEXT], rows: [] },
    {
      id: "metaphors",
      label: "What the guesthouse stood for",
      paragraphs: [],
      rows: METAPHORS.map(([label, value]) => ({ label, value })),
    },
    { id: "limits", label: "Good to know", paragraphs: [...LIMITS_TEXT], rows: [] },
  ];

  // The first-screen comparison and discoveries: the same server values, in plain words.
  const where = "Comparison";
  const slips = listOf(duplicate?.slips).filter(isPresent);
  const receipts = listOf(duplicate?.receipts);
  const hash = (label, raw) => (isPresent(raw) ? `#${raw}` : show(`${where}: ${label}`, null));
  const operations = (n) => `${n} ${n === 1 ? "operation" : "different operations"}`;
  const nightSlips = slips.length === 2
    ? `${slips[0]} and ${slips[1]} → ${operations(new Set(slips).size)}`
    : show(`${where}: Night slip numbers`, null);
  const eventCount = eventIdsOf(verification).length;
  const verifiedOne = verification?.passed === true && counts?.entries === 1 && counts?.logical_operations === 1;
  const times = counts?.request_attempts === 2 ? "twice" : `${counts?.request_attempts} times`;
  const replaySlips = isPresent(verification?.slip) && isPresent(counts?.request_attempts) && isPresent(counts?.logical_operations)
    ? `${verification.slip} ${times} → ${operations(counts.logical_operations)}`
    : show(`${where}: Replay slip numbers`, null);
  const comparison = {
    cards: [
      {
        id: "night", ok: false,
        title: COMPARE_TEXT.nightTitle, tag: reconstruction ? `${COMPARE_TEXT.nightTag}, reconstruction` : COMPARE_TEXT.nightTag,
        mark: COMPARE_TEXT.nightMark,
        rows: [
          { label: "Request attempts", value: show(`${where}: Night request attempts`, slips.length || null) },
          { label: "Slip numbers used", value: nightSlips },
          {
            label: "Records saved",
            value: isPresent(duplicate?.count)
              ? `${duplicate.count} (receipts ${hash("Night receipt 1", receipts[0])} and ${hash("Night receipt 2", receipts[1])})`
              : show(`${where}: Night records saved`, null),
          },
        ],
        result: duplicate?.count === 2 ? COMPARE_TEXT.nightResult : show(`${where}: Night result`, null),
        badge: null,
      },
      {
        id: "replay", ok: verification?.passed === true, kicker: COMPARE_TEXT.kicker,
        title: COMPARE_TEXT.replayTitle, tag: COMPARE_TEXT.replayTag, mark: COMPARE_TEXT.replayMark,
        rows: [
          { label: "Request attempts", value: show(`${where}: Replay request attempts`, counts?.request_attempts) },
          { label: "Slip numbers used", value: replaySlips },
          {
            label: "Records saved",
            value: isPresent(counts?.entries)
              ? `${counts.entries} (receipt ${hash("Replay receipt", verification?.receipt)})`
              : show(`${where}: Replay records saved`, null),
          },
        ],
        result: verifiedOne ? COMPARE_TEXT.replayResult : show(`${where}: Replay result`, null),
        badge: {
          text: verification?.passed === true ? COMPARE_TEXT.badge : COMPARE_TEXT.badgeFailed,
          detail: `Receipt ${hash("Badge receipt", verification?.receipt)} · ${eventCount} event IDs`,
        },
      },
    ],
  };
  // The five observations, in plain words with the real values; the fifth names the concept.
  const slipOne = show(`${where}: Observation 1 slip`, slips[0]);
  const slipTwo = show(`${where}: Observation 2 slip`, slips[1]);
  const attempts = isPresent(counts?.request_attempts) ? times : show(`${where}: Observation 4 request attempts`, null);
  const fourth = verifiedOne
    ? `Reusing the original slip in the repaired replay saved one record (slip ${verification.slip} sent ${attempts}, receipt ${hash("Observation 4 receipt", verification.receipt)}).`
    : `Reusing the original slip in the repaired replay was not verified (slip ${show(`${where}: Observation 4 slip`, verification?.slip)}, `
      + `records saved ${show(`${where}: Observation 4 records saved`, counts?.entries)}).`;
  const discoveries = {
    label: DISCOVERIES_LABEL,
    items: [
      `Your first slip was saved even though no confirmation reached you (slip ${slipOne}, entry ${hash("Observation 1 entry", receipts[0])}).`,
      `A new slip is a different operation (${slipOne} vs ${slipTwo}).`,
      `That second operation saved a second record (entries ${hash("Observation 3 entry 1", receipts[0])} and ${hash("Observation 3 entry 2", receipts[1])}).`,
      fourth,
      IDEMPOTENCY_OBSERVATION,
    ],
  };

  // Actions: the director's own labels when it offers them.
  const offered = listOf(ctx.interactions);
  const replayOffer = offered.find((item) => item?.event === REPLAY_EVENT) ?? null;
  const learnOffer = offered.find((item) => item?.event === LEARN_EVENT) ?? null;
  const actions = [{
    event: REPLAY_EVENT,
    label: isText(replayOffer?.label) ? replayOffer.label : REPLAY_LABEL,
    enabled: replayOffer?.enabled !== false,
  }];
  let learn = null;
  if (learnOffer) {
    const label = isText(learnOffer.label) ? learnOffer.label : LEARN_LABEL;
    actions.push({ event: LEARN_EVENT, label, enabled: learnOffer.enabled !== false });
    learn = { ...line("T-21"), label };
  }

  // The disclosure: the replay's Event_Ids and the duplicate page's Entries.
  const eventIds = verification?.event_ids && typeof verification.event_ids === "object" ? verification.event_ids : null;
  const replayGroup = {
    session: "replay",
    label: `${SESSION_LABELS.replay}: the repaired replay`,
    rows: [
      row("Evidence", "Page", replay?.page),
      ...REPLAY_EVENTS.map(([key, label]) => ({
        label, value: isPresent(eventIds?.[key]) ? `Event ${eventIds[key]}` : show(`Evidence: ${label}`, null),
      })),
    ],
  };
  const entryRow = (where, label, entry) => ({
    label,
    value: [
      `slip ${show(`${where}: ${label} slip`, entry?.slip)}`,
      `receipt ${show(`${where}: ${label} receipt`, entry?.receipt)}`,
      `saved ${show(`${where}: ${label} saved time`, entry?.saved_at ?? entry?.savedAt)}`,
    ].join(", "),
  });
  const duplicateKind = SESSION_LABELS[duplicate?.session] ? duplicate.session : reconstruction ? "reconstruction" : "incident";
  const duplicateGroup = {
    session: duplicateKind,
    label: `${SESSION_LABELS[duplicateKind]}: the duplicate page`,
    rows: [
      row("Evidence", "Page", duplicate?.page),
      row("Evidence", "Entries on the page", duplicate?.count),
      entryRow("Evidence", "Entry 1", listOf(duplicate?.entries)[0]),
      entryRow("Evidence", "Entry 2", listOf(duplicate?.entries)[1]),
    ],
  };
  const groups = [replayGroup, duplicateGroup];
  // 4B keeps the incident page's single-Entry read for comparison (Requirement 16.7).
  const incidentRead = reconstruction ? ctx.sessions?.incident?.carbonRead ?? null : null;
  if (incidentRead) {
    groups.push({
      session: "incident",
      label: `${SESSION_LABELS.incident}: the carbon read`,
      rows: [
        row("Evidence", "Page", incidentRead.page),
        row("Evidence", "Entries on the page", incidentRead.count),
        entryRow("Evidence", "Entry 1", listOf(incidentRead.entries)[0]),
      ],
    });
  }

  return {
    title: { brand: line("T-01"), heading: line("T-19"), tagline: line("T-20") },
    branch: ctx.branch === "4A" || ctx.branch === "4B" ? ctx.branch : null,
    reconstruction,
    verified: verification?.passed === true,
    comparison,
    purpose: PURPOSE_TEXT,
    discoveries,
    example: { label: EXAMPLE_LABEL, text: EXAMPLE_TEXT },
    caveat: LIMITS_TEXT[1],
    sections,
    actions,
    learn,
    evidence: { label: EVIDENCE_LABEL, groups },
    credits: { label: CREDITS_LABEL, rows: creditsOf(assets) },
    notRecorded,
  };
}

/**
 * Credits rows from the parsed assets.json (Requirement 45.4): each vendored
 * library with its licence and attribution, each listed texture, each procedural
 * asset as original work, and an investigator voice recording only when listed.
 */
export function creditsOf(assets) {
  if (!assets || typeof assets !== "object") return [{ label: "Asset list", value: NOT_RECORDED }];
  const rows = [];
  for (const library of listOf(assets.libraries)) {
    if (!isText(library?.name)) continue;
    const licenceText = isText(library.licenceFile) ? `licence text in ${library.licenceFile}` : null;
    rows.push({ label: library.name, value: joinPresent([library.licence, library.attribution, licenceText]) || NOT_RECORDED });
  }
  for (const texture of listOf(assets.textures)) {
    if (!isText(texture?.name)) continue;
    rows.push({ label: texture.name, value: joinPresent([texture.author, texture.licence, texture.attribution]) || NOT_RECORDED });
  }
  for (const item of listOf(assets.procedural)) {
    if (!isText(item?.name)) continue;
    const files = listOf(item.generatedIn).filter(isText);
    const made = joinPresent([item.author, "original work", files.length ? `generated in ${files.join(", ")}` : null], ", ");
    rows.push({ label: item.name, value: made });
  }
  const voice = assets.voice && typeof assets.voice === "object" && !Array.isArray(assets.voice) ? assets.voice : {};
  for (const [id, recording] of Object.entries(voice)) {
    if (!isText(recording?.path)) continue; // only recordings that are listed with a file
    rows.push({
      label: `Investigator voice, ${id}`,
      value: joinPresent([recording.author, recording.licence, recording.attribution]) || NOT_RECORDED,
    });
  }
  return rows.length ? rows : [{ label: "Asset list", value: NOT_RECORDED }];
}

/** Fetch assets.json for the credits view; null when it cannot be read. Same origin only. */
export async function loadCreditAssets({ fetch: fetchFn = globalThis.fetch, url = ASSETS_URL } = {}) {
  if (typeof fetchFn !== "function") return null;
  try {
    const response = await fetchFn(url, { cache: "no-cache" });
    if (!response || !response.ok) return null;
    const body = await response.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

// --- rendering (textContent only, Requirement 44.1) ------------------------------------

function rowsNode(rows, make) {
  return make("dl", {
    className: "case-report__rows",
    children: rows.flatMap((item) => [make("dt", { text: item.label }), make("dd", { text: item.value })]),
  });
}

function sectionNode(section, make) {
  const children = [make("h3", { className: "case-report__label", text: section.label })];
  for (const text of section.paragraphs) children.push(make("p", { className: "case-report__text", text }));
  if (section.rows.length) children.push(rowsNode(section.rows, make));
  return make("section", { className: "case-report__section", attrs: { "data-section": section.id }, children });
}

/** One side of the comparison: a text mark, the three facts, the result, and the verifier's badge. */
function cardNode(card, make) {
  const children = [
    ...(card.kicker ? [make("p", { className: "case-report__kicker", text: card.kicker })] : []),
    make("p", { className: "case-report__mark", text: card.mark }),
    make("h3", {
      className: "case-report__card-title",
      children: [make("span", { text: card.title }), make("span", { className: "case-report__tag", text: ` (${card.tag})` })],
    }),
    rowsNode(card.rows, make),
    make("p", { className: "case-report__result", text: card.result }),
  ];
  if (card.badge) {
    children.push(make("p", {
      className: "case-report__badge",
      children: [make("strong", { text: `${card.ok ? "✓ " : "? "}${card.badge.text}` }), make("span", { text: card.badge.detail })],
    }));
  }
  return make("article", {
    className: `case-report__card case-report__card--${card.ok ? "fixed" : "wrong"}`,
    attrs: { "data-card": card.id },
    children,
  });
}

function disclosureNode(label, groups, make, name) {
  const children = [make("summary", { text: label })];
  for (const group of groups) {
    children.push(make("section", {
      className: "case-report__group",
      attrs: group.session ? { "data-session": group.session } : null,
      children: [make("h4", { text: group.label }), rowsNode(group.rows, make)],
    }));
  }
  return make("details", { className: "case-report__more", attrs: { "data-disclosure": name }, children });
}

/**
 * Show a Case_Report model in `container` (#case-report), replacing what was there;
 * a null model empties and hides it. options:
 *   dispatch  the director's dispatch; the buttons send { type: "REPLAY" } and
 *             { type: "OPEN_LEARN" }. An accepted OPEN_LEARN reveals T-21; an
 *             accepted REPLAY hides the report (the new night starts).
 *   doc       the document for new elements (default: the global document)
 *   onBack    called by the "Back to the room" button, which also hides the report; the dawn room can then
 *             be looked at, and the host offers "Open the case report" again
 * Returns the container, or null without one.
 */
export function renderCaseReport(container, model, { dispatch = null, doc = globalThis.document, onBack = null } = {}) {
  if (!container) return null;
  container.textContent = "";
  if (!model) {
    container.hidden = true;
    return container;
  }
  const make = (tag, options = {}) => el(tag, { ...options, doc });
  const { brand, heading, tagline } = model.title;

  const back = make("button", { className: "case-report__back", text: BACK_LABEL, attrs: { type: "button" } });
  back.addEventListener("click", () => {
    container.hidden = true;
    if (typeof onBack === "function") onBack();
  });
  container.appendChild(back);
  container.appendChild(make("header", {
    className: "case-report__title",
    children: [
      make("p", { className: "case-report__brand", text: brand.text, attrs: { "data-script-line": brand.id } }),
      make("h2", { className: "case-report__heading", text: heading.text, attrs: { "data-script-line": heading.id } }),
      make("p", { className: "case-report__tagline", text: tagline.text, attrs: { "data-script-line": tagline.id } }),
      make("p", { className: "case-report__purpose", text: model.purpose }),
    ],
  }));
  container.appendChild(make("div", {
    className: "case-report__compare",
    attrs: { "data-section": "comparison" },
    children: model.comparison.cards.map((card) => cardNode(card, make)),
  }));
  const history = model.sections.find((section) => section.id === "history");
  if (history) {
    container.appendChild(make("div", {
      className: "case-report__history",
      attrs: { "data-section": "history" },
      children: history.paragraphs.map((text) => make("p", { className: "case-report__text", text })),
    }));
  }
  container.appendChild(make("div", {
    className: "case-report__lower",
    children: [
      make("section", {
        className: "case-report__discover",
        attrs: { "data-section": "discoveries" },
        children: [
          make("h3", { className: "case-report__label", text: model.discoveries.label }),
          make("ol", {
            className: "case-report__list",
            children: model.discoveries.items.map((text, i, all) => make("li", {
              text, className: i === all.length - 1 ? "case-report__idem" : "", attrs: i === all.length - 1 ? { "data-section": "idempotency" } : null,
            })),
          }),
        ],
      }),
      make("section", {
        className: "case-report__side",
        children: [
          make("div", {
            className: "case-report__example",
            attrs: { "data-section": "example" },
            children: [
              make("h3", { className: "case-report__label", text: model.example.label }),
              make("p", { className: "case-report__text", text: model.example.text }),
            ],
          }),
          make("p", { className: "case-report__caveat", attrs: { "data-section": "caveat" }, text: model.caveat }),
        ],
      }),
    ],
  }));

  let learnNode = null;
  if (model.learn) {
    learnNode = make("section", {
      className: "case-report__learn",
      attrs: { id: LEARN_ID, "aria-label": model.learn.label },
      children: [make("p", { className: "case-report__text", text: model.learn.text, attrs: { "data-script-line": model.learn.id } })],
    });
    learnNode.hidden = true;
  }

  const actions = make("div", { className: "case-report__actions", attrs: { role: "group", "aria-label": "Case report actions" } });
  for (const action of model.actions) {
    const learning = action.event === LEARN_EVENT && learnNode !== null;
    const button = make("button", {
      className: "case-report__action",
      text: action.label,
      attrs: {
        type: "button", "data-event": action.event,
        "aria-controls": learning ? LEARN_ID : null, "aria-expanded": learning ? "false" : null,
      },
    });
    button.disabled = !action.enabled;
    button.addEventListener("click", () => {
      if (typeof dispatch !== "function") return;
      const result = dispatch({ type: action.event });
      if (result?.accepted !== true) return;
      if (learning) {
        learnNode.hidden = false;
        button.setAttribute("aria-expanded", "true");
      }
      if (action.event === REPLAY_EVENT) container.hidden = true;
    });
    actions.appendChild(button);
  }
  container.appendChild(actions);
  if (learnNode) container.appendChild(learnNode);

  // Everything else stays one click away: the full case file, the evidence, the credits.
  const caseFile = make("details", {
    className: "case-report__more",
    attrs: { "data-disclosure": "case-file" },
    children: [
      make("summary", { text: CASE_FILE_LABEL }),
      ...model.sections.filter((section) => section.id !== "history").map((section) => sectionNode(section, make)),
    ],
  });
  container.appendChild(caseFile);
  container.appendChild(disclosureNode(model.evidence.label, model.evidence.groups, make, "evidence"));
  container.appendChild(disclosureNode(model.credits.label, [{ session: null, label: "Assets and licences", rows: model.credits.rows }], make, "credits"));

  if (typeof container.setAttribute === "function") container.setAttribute("data-branch", model.branch ?? "");
  container.hidden = false;
  return container;
}

// Default Case_Report look: a calm parchment-on-night card. The first screen is a
// header, two side-by-side cards (stacked under 48rem), a history line, the
// discoveries and the example; the rest is in collapsed <details>. Low specificity
// (:where) so scene3d.css can override any of it. The one exception is the panel
// box (.case-report[data-branch]), widened here so the two cards fit side by side
// at 1280x720; it needs the extra specificity to beat scene3d.css `.case-report`.
export const CASE_REPORT_CSS = `
.case-report[data-branch] { max-width: 72rem; inset: 3vh 1rem; padding: 0.9rem 1.25rem 1rem; }
:where(.case-report) { color: var(--ink-lamp, #efe6cf); font: 0.9375rem / 1.45 var(--text-face, Georgia, serif); }
:where(.case-report__title) { margin: 0 0 0.6rem; text-align: center; }
:where(.case-report__brand) { margin: 0; font-size: 0.75rem; letter-spacing: 0.32em; color: var(--brass-200, #e6c97f); }
:where(.case-report__heading) {
  margin: 0.1rem 0 0.15rem; font: 400 clamp(1.4rem, 1.1rem + 1.2vw, 1.9rem) / 1.1 var(--title-face, Georgia, serif);
  letter-spacing: 0.18em;
}
:where(.case-report__tagline) { margin: 0; font-style: italic; color: var(--ink-soft, #d9cfb6); }
:where(.case-report__compare) { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
:where(.case-report__card) { padding: 0.6rem 0.9rem 0.7rem; border: 2px solid var(--brass-400, #c99b45); border-radius: 4px; background: rgba(9, 9, 12, 0.55); }
:where(.case-report__card--wrong) { border-style: dashed; border-color: #c9826b; }
:where(.case-report__card--fixed) { border-style: solid; border-color: #8fbf8f; }
:where(.case-report__mark) { margin: 0; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
:where(.case-report__card--wrong) .case-report__mark { color: #f0a58e; }
:where(.case-report__card--fixed) .case-report__mark { color: #a9d9a9; }
:where(.case-report__card-title) { margin: 0.1rem 0 0.3rem; font-size: 1.05rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
:where(.case-report__tag) { font-weight: 400; letter-spacing: 0.02em; text-transform: none; color: var(--ink-soft, #d9cfb6); }
:where(.case-report__rows) { display: grid; grid-template-columns: max-content 1fr; gap: 0.1rem 0.9rem; margin: 0.2rem 0 0; }
:where(.case-report__rows) dt { color: var(--ink-soft, #d9cfb6); }
:where(.case-report__rows) dd { margin: 0; font-family: var(--mono-face, monospace); font-size: 0.875rem; overflow-wrap: anywhere; }
:where(.case-report__result) { margin: 0.45rem 0 0; font-size: 1.05rem; font-style: italic; }
:where(.case-report__badge) {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.1rem 0.7rem; margin: 0.5rem 0 0; padding: 0.3rem 0.6rem;
  border: 1px solid #8fbf8f; border-radius: 3px; font-size: 0.875rem;
}
:where(.case-report__badge) strong { color: #a9d9a9; }
:where(.case-report__badge) span { font-family: var(--mono-face, monospace); font-size: 0.8125rem; color: var(--ink-soft, #d9cfb6); }
:where(.case-report__history) { margin: 0.55rem 0 0; padding: 0.3rem 0.8rem; border-left: 3px solid var(--brass-400, #c99b45); font-size: 0.875rem; }
:where(.case-report__text) { margin: 0 0 0.25rem; }
:where(.case-report__lower) { display: grid; grid-template-columns: 1.5fr 1fr; gap: 0.75rem 1.5rem; margin-top: 0.7rem; }
:where(.case-report__label) {
  margin: 0 0 0.25rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase;
  color: var(--brass-200, #e6c97f);
}
:where(.case-report__list) { margin: 0 0 0.3rem; padding-left: 1.3rem; font-size: 0.875rem; }
:where(.case-report__list) li { margin: 0 0 0.15rem; }
:where(.case-report__idem) { padding: 0.15rem 0.5rem; background: rgba(201, 155, 69, 0.14); border-radius: 3px; font-weight: 600; }
:where(.case-report__purpose) { margin: 0.3rem 0 0; font-size: 0.875rem; color: var(--ink-lamp, #efe6cf); }
:where(.case-report__example) { padding: 0.45rem 0.8rem; border: 1px solid rgba(201, 155, 69, 0.4); border-radius: 3px; }
:where(.case-report__caveat) { margin: 0.5rem 0 0; padding-left: 0.8rem; border-left: 2px solid rgba(201, 155, 69, 0.5); font-size: 0.875rem; color: var(--ink-soft, #d9cfb6); }
:where(.case-report__section) { margin: 0 0 0.9rem; padding-top: 0.7rem; border-top: 1px solid rgba(201, 155, 69, 0.3); }
:where(.case-report__kicker) { margin: 0 0 0.1rem; font-size: 0.8rem; font-weight: 800; letter-spacing: 0.16em; color: #ffd98a; }
:where(.case-report__back) {
  float: right; min-height: 44px; min-width: 44px; padding: 0.4rem 0.9rem; border: 1px solid #c9b88a; border-radius: 0.4rem;
  background: rgba(0, 0, 0, 0.45); color: inherit; font: 600 0.9rem system-ui, sans-serif; cursor: pointer;
}
:where(.case-report-pill) {
  position: fixed; left: 50%; bottom: 7.5rem; transform: translateX(-50%); z-index: 30; min-height: 44px; padding: 0.5rem 1.3rem;
  border: 1px solid #f0e6cc; border-radius: 999px; background: rgba(12, 8, 4, 0.82); color: #fff6df;
  font: 600 1rem system-ui, sans-serif; letter-spacing: 0.03em; cursor: pointer; white-space: nowrap;
}
:where(.case-report-pill)[hidden] { display: none; }
:where(.case-report__actions) { display: flex; flex-wrap: wrap; gap: 0.75rem; margin: 0.8rem 0 0.4rem; }
:where(.case-report__action) {
  min-width: 44px; min-height: 44px; padding: 0.5rem 1.1rem; border: 1px solid var(--brass-400, #c99b45);
  border-radius: 3px; background: rgba(9, 9, 12, 0.66); color: var(--ink-lamp, #efe6cf); font: inherit; cursor: pointer;
}
:where(.case-report__action):is(:hover, :focus-visible):enabled { border-color: var(--brass-200, #e6c97f); }
:where(.case-report__action):disabled { opacity: 0.6; cursor: default; }
:where(.case-report__learn) { margin: 0 0 0.75rem; padding: 0.6rem 0.9rem; border-left: 2px solid var(--brass-400, #c99b45); }
:where(.case-report__learn)[hidden] { display: none; }
:where(.case-report__more) { margin: 0.3rem 0 0; font-size: 0.9375rem; }
:where(.case-report__more) > summary { display: flex; align-items: center; min-height: 44px; color: var(--ink-soft, #d9cfb6); cursor: pointer; }
:where(.case-report__group) { margin: 0.5rem 0 0.75rem; }
:where(.case-report__group) h4 { margin: 0 0 0.2rem; font-size: 0.875rem; font-weight: 600; }
@media (max-width: 48rem) {
  .case-report[data-branch] { padding: 0.8rem 0.9rem 1rem; }
  :where(.case-report__compare, .case-report__lower) { grid-template-columns: 1fr; }
}
@media (max-width: 32rem) {
  :where(.case-report__section, .case-report__group) .case-report__rows { grid-template-columns: 1fr; }
  :where(.case-report__section, .case-report__group) .case-report__rows dd { margin-bottom: 0.3rem; }
  :where(.case-report__card) .case-report__rows { grid-template-columns: 6.2rem 1fr; gap: 0.2rem 0.6rem; }
  :where(.case-report__card) { padding: 0.5rem 0.7rem 0.6rem; }
  :where(.case-report__heading) { letter-spacing: 0.1em; }
  /* the fixed settings/Notes buttons (top right, z-index 6) sit over the report: keep Back clear of them */
  :where(.case-report__back) { margin-right: 3.2rem; }
}
`;

/** Add the default Case_Report styles once (a static stylesheet; no runtime values). */
export function installCaseReportStyles(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return null;
  const existing = typeof doc.getElementById === "function" ? doc.getElementById("bt-case-report-style") : null;
  if (existing) return existing;
  const style = doc.createElement("style");
  style.id = "bt-case-report-style";
  style.textContent = CASE_REPORT_CSS;
  (doc.head ?? doc.body)?.appendChild(style);
  return style;
}
