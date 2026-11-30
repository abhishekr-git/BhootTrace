// The Guide (task 9.2): Objectives, the 10 s highlight, the 20 s Investigator Hint and the
// Connection_Status in place of O-02. Requirements 12.4, 24.1–24.5, 62.13, with 22.7, 43.3
// and 54.3 for the Hint wording and 44.1 for the renderer. Uses the fake clock of support.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { HINTS, OBJECTIVES, PATHS, SCRIPT_LINES, STATE_DEFINITIONS } from '../static/story-data.js';
import {
  CONNECTION_LABEL, DEFAULT_CONNECTION_TEXT, EXPLICIT_AFTER_MS, HIGHLIGHT_AFTER_MS, HINT_AFTER_MS, OBJECTIVE_EVENTS,
  explicitHint, locationHint,
  createGuide, renderGuide,
} from '../static/guide.js';

// --- message builders -----------------------------------------------------------

/** The state's interactions as the director lists them; overrides[event] changes one. */
function interactionsOf(state, overrides = {}) {
  return STATE_DEFINITIONS[state].interactions.map((item) => ({
    event: item.event, label: item.label, target: item.target, line: item.line,
    enabled: true, reason: null, ...overrides[item.event],
  }));
}

function stateMessage(state, { objective = STATE_DEFINITIONS[state].objective, overrides } = {}) {
  return {
    type: 'state', state,
    objective: objective ? { id: objective, text: OBJECTIVES[objective].text } : null,
    interactions: interactionsOf(state, overrides),
  };
}

const interactionsMessage = (state, overrides) => ({ type: 'interactions', state, interactions: interactionsOf(state, overrides) });
const disabled = (reason) => ({ enabled: false, reason });
const CONNECTING = { SELECT_SLIP: disabled('connecting') };

function setup() {
  const clock = createClock();
  const renders = [];
  const guide = createGuide({ clock, onRender: (intent) => renders.push(intent) });
  return { clock, guide, renders };
}

// --- Objectives (Requirements 24.1, 24.2, 12.4) ---------------------------------

test('Req 24.1: the Objective appears in the same transition as its state, with the story-data.js text', () => {
  const { guide, renders } = setup();
  const intent = guide.handle(stateMessage('RETRY_DECISION'));
  assert.equal(renders.length, 1); // rendered inside the handle call
  assert.deepEqual(intent.objective, { id: 'O-03', text: OBJECTIVES['O-03'].text });

  // Only the id is read from the message: the text always comes from OBJECTIVES.
  guide.handle({ ...stateMessage('REPAIR_DECISION'), objective: { id: 'O-06', text: 'tampered' } });
  assert.equal(guide.intent.objective.text, OBJECTIVES['O-06'].text);
  guide.handle({ ...stateMessage('REPAIR_DECISION'), objective: { id: 'O-99', text: 'invented' } });
  assert.equal(guide.intent.objective, null);
});

test('Req 12.4: O-01 appears when the recording ends, from the objective message for WARNING', () => {
  const { guide } = setup();
  guide.handle(stateMessage('WARNING', { objective: null })); // the director holds O-01 back
  assert.equal(guide.intent.objective, null);
  guide.handle(interactionsMessage('WARNING', { SKIP_RECORDING: disabled('recording-ended') }));
  guide.handle({ type: 'objective', id: 'O-01', text: OBJECTIVES['O-01'].text, state: 'WARNING' });
  assert.deepEqual(guide.intent.objective, { id: 'O-01', text: OBJECTIVES['O-01'].text });

  // A late objective message for a state already left changes nothing.
  guide.handle(stateMessage('CHECK_IN_READY'));
  guide.handle({ type: 'objective', id: 'O-01', text: OBJECTIVES['O-01'].text, state: 'WARNING' });
  assert.equal(guide.intent.objective.id, 'O-02');
});

test('Req 24.2: an Objective is hidden while its interaction is disabled or no longer offered', () => {
  const { guide } = setup();
  guide.handle(stateMessage('RETRY_DECISION'));
  const pending = { CHOOSE_NEW_SLIP: disabled('request-pending'), CHOOSE_CARBON: disabled('request-pending') };
  guide.handle(interactionsMessage('RETRY_DECISION', pending));
  assert.equal(guide.intent.objective, null);
  guide.handle(interactionsMessage('RETRY_DECISION'));
  assert.equal(guide.intent.objective.id, 'O-03');

  // The director still names O-02 in CHECK_IN_PENDING, but the slip is already signed.
  guide.handle(stateMessage('CHECK_IN_PENDING'));
  assert.equal(guide.intent.objective, null);
  // The cause choices and the lens are held while D-05 and C-01 are read.
  const held = Object.fromEntries(['CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP', 'ACTIVATE_LENS']
    .map((event) => [event, disabled('reading')]));
  guide.handle(stateMessage('BHOOT_VISION_READY', { overrides: held }));
  assert.equal(guide.intent.objective, null);
  // A watch-or-read Objective shows only in the states listed for it (Table 2: O-05 in REALITY_REVEAL).
  guide.handle(stateMessage('REALITY_REVEAL'));
  assert.equal(guide.intent.objective.id, 'O-05');
  guide.handle(stateMessage('ROOT_CAUSE_DISCOVERED'));
  assert.equal(guide.intent.objective, null);
});

// --- highlight and Hint (Requirements 24.3, 24.4, 24.5) --------------------------

test('hint ladder: 5 s the target pulses, 10 s a location line, 15 s an explicit line and button emphasis', () => {
  assert.deepEqual([HIGHLIGHT_AFTER_MS, HINT_AFTER_MS, EXPLICIT_AFTER_MS], [5000, 10000, 15000]);
  const { clock, guide } = setup();
  guide.handle(stateMessage('REPAIR_DECISION'));
  clock.advance(HIGHLIGHT_AFTER_MS - 1);
  assert.equal(guide.intent.highlight, null);
  clock.advance(1);
  // Both choices, with equal weight: the Guide never points at the right one.
  assert.deepEqual(guide.intent.highlight, { targets: ['new choice slip', 'original slip'], events: ['CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'] });
  assert.equal(guide.intent.hint, null);
  assert.equal(guide.intent.emphasis, null);
  clock.advance(HINT_AFTER_MS - HIGHLIGHT_AFTER_MS - 1);
  assert.equal(guide.intent.hint, null);
  clock.advance(1);
  assert.deepEqual(guide.intent.hint, { text: locationHint(['CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP']) });
  assert.equal(guide.intent.emphasis, null);
  assert.equal(guide.intent.objective.id, 'O-06');
  clock.advance(EXPLICIT_AFTER_MS - HINT_AFTER_MS);
  assert.deepEqual(guide.intent.hint, { text: explicitHint(['new choice slip', 'original slip']) });
  assert.match(guide.intent.hint.text, /new choice slip.*original slip/); // both, never one
  assert.deepEqual(guide.intent.emphasis, { events: ['CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'] });

  // Nothing to wait for, nothing to escalate: a watch-or-read Objective, or a pending request.
  guide.handle(stateMessage('REALITY_REVEAL'));
  clock.advance(60000);
  assert.deepEqual([guide.intent.highlight, guide.intent.hint, guide.intent.emphasis], [null, null, null]);
  guide.handle(stateMessage('RETRY_DECISION', {
    overrides: { CHOOSE_NEW_SLIP: disabled('request-pending'), CHOOSE_CARBON: disabled('request-pending') },
  }));
  clock.advance(60000);
  assert.deepEqual([guide.intent.highlight, guide.intent.hint, guide.intent.emphasis], [null, null, null]);
});

test('hint ladder: input restarts the countdown and keeps help already shown; a state change clears it all', () => {
  const { clock, guide } = setup();
  guide.handle(stateMessage('CHECK_IN_READY')); // healthy: the slip is enabled
  clock.advance(4000);
  guide.activity();
  clock.advance(4000);
  assert.equal(guide.intent.highlight, null); // 8 s in, 4 s since the input
  clock.advance(1000);
  assert.deepEqual(guide.intent.highlight, { targets: ['registration slip'], events: ['SELECT_SLIP'] });

  clock.advance(2000);
  guide.activity();
  assert.deepEqual(guide.intent.highlight, { targets: ['registration slip'], events: ['SELECT_SLIP'] }); // not taken away
  clock.advance(HINT_AFTER_MS - 1);
  assert.equal(guide.intent.hint, null);
  clock.advance(1);
  assert.deepEqual(guide.intent.hint, { text: locationHint(['SELECT_SLIP']) });
  clock.advance(EXPLICIT_AFTER_MS - HINT_AFTER_MS);
  assert.ok(guide.intent.emphasis);
  guide.handle(stateMessage('CHECK_IN_PENDING'));
  assert.deepEqual([guide.intent.highlight, guide.intent.hint, guide.intent.emphasis], [null, null, null]);
});

test('player-paced events (PICK_UP_RECEIVER, INSPECT_APPARITION, PROCEED_TO_REPAIR) get the ladder even without an Objective', () => {
  const { clock, guide } = setup();
  guide.handle({ type: 'state', state: 'ARRIVAL', objective: null, interactions: [
    { event: 'PICK_UP_RECEIVER', label: 'Pick up the telephone', target: 'telephone', enabled: true, reason: null },
  ] });
  assert.equal(guide.intent.objective, null);
  clock.advance(HIGHLIGHT_AFTER_MS);
  assert.deepEqual(guide.intent.highlight, { targets: ['telephone'], events: ['PICK_UP_RECEIVER'] });
  clock.advance(HINT_AFTER_MS - HIGHLIGHT_AFTER_MS);
  assert.equal(guide.intent.hint.text, locationHint(['PICK_UP_RECEIVER']));
  // The same state without that interaction waits for nothing.
  guide.handle({ type: 'state', state: 'ARRIVAL', objective: null, interactions: [] });
  clock.advance(60000);
  assert.equal(guide.intent.highlight, null);
});

test('location and explicit hints are short, name no answer, and the cause challenge lists all three choices', () => {
  const lines = [
    ['PICK_UP_RECEIVER'], ['SELECT_SLIP'], ['CHOOSE_NEW_SLIP', 'CHOOSE_CARBON'], ['CHOOSE_RECONSTRUCT'], ['INSPECT_APPARITION'],
    ['ACTIVATE_LENS'], ['CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP'], ['PROCEED_TO_REPAIR'],
    ['CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'],
  ].map((events) => locationHint(events));
  for (const line of lines) {
    assert.ok(line && line.length <= 90, line);
    assert.doesNotMatch(line, /idempot|same slip|reuse|original slip|second slip|first slip|new slip number|cause is|because/i, line);
  }
  assert.equal(locationHint(['NOPE']), null);
  assert.equal(explicitHint([]), null);
  assert.match(explicitHint(['bell', 'first slip', 'second slip']), /bell.*first slip.*second slip/);
});

test('Req 24.4, 24.5: one Objective and one Hint at a time; a state change removes the Hint', () => {
  const { clock, guide, renders } = setup();
  guide.handle(stateMessage('RETRY_DECISION'));
  clock.advance(HINT_AFTER_MS);
  assert.equal(guide.intent.hint.text, locationHint(['CHOOSE_NEW_SLIP', 'CHOOSE_CARBON']));

  guide.handle(stateMessage('CARBON_EVIDENCE'));
  assert.deepEqual(guide.intent.objective, { id: 'O-CARBON', text: OBJECTIVES['O-CARBON'].text });
  assert.deepEqual([guide.intent.hint, guide.intent.highlight], [null, null]);
  clock.advance(60000); // the old timers are gone and CARBON_EVIDENCE waits for no action
  assert.equal(guide.intent.hint, null);

  guide.handle(stateMessage('RECONSTRUCTION_READY'));
  clock.advance(HINT_AFTER_MS);
  assert.equal(guide.intent.hint.text, locationHint(['CHOOSE_RECONSTRUCT']));

  // ERROR_RECOVERY: the old Hint goes; the recovery action is highlighted but gets no
  // Investigator Hint, because a real error is stated outside the story (Requirement 43.3).
  guide.handle({ ...stateMessage('ERROR_RECOVERY'), interactions: [
    { event: 'RECOVER', label: 'Repeat the read', target: 'recovery message', enabled: true, reason: null },
  ] });
  assert.equal(guide.intent.hint, null);
  clock.advance(60000);
  assert.deepEqual(guide.intent.highlight, { targets: ['recovery message'], events: ['RECOVER'] });
  assert.equal(guide.intent.hint, null);
  assert.deepEqual(guide.intent.emphasis, { events: ['RECOVER'] }); // the button is emphasised, still no Investigator line

  // Every render held at most one Objective and one Hint, and the DOM shows at most one of each.
  const doc = createFakeDocument();
  const box = doc.createElement('div');
  for (const intent of renders) {
    assert.ok(intent.objective === null || typeof intent.objective.id === 'string');
    assert.ok(intent.hint === null || typeof intent.hint.text === 'string');
    renderGuide(box, intent, { doc });
    assert.ok(box.findAll('guide-objective').length <= 1);
    assert.ok(box.findAll('guide-hint').length <= 1);
  }
});

// --- Connection_Status (Requirement 62.13) -----------------------------------------

test('Req 62.13: the Connection_Status text replaces O-02 until the first successful Health_Check', () => {
  const { clock, guide } = setup();
  guide.handle(stateMessage('WARNING', { objective: null }));
  guide.connection({ phase: 'connecting', text: 'Connecting to the guesthouse server…' });
  assert.equal(guide.intent.connection, null); // only in place of O-02

  guide.handle(stateMessage('CHECK_IN_READY', { overrides: CONNECTING }));
  assert.equal(guide.intent.objective, null);
  assert.deepEqual(guide.intent.connection, { phase: 'connecting', text: 'Connecting to the guesthouse server…' });
  guide.connection({ phase: 'waking', text: 'The guesthouse server is waking up…' });
  assert.deepEqual(guide.intent.connection, { phase: 'waking', text: 'The guesthouse server is waking up…' });
  clock.advance(60000); // the slip cannot be used, so it is never highlighted
  assert.deepEqual([guide.intent.highlight, guide.intent.hint], [null, null]);

  guide.connection({ phase: 'ready', text: 'Connected.' });
  assert.equal(guide.intent.connection, null);
  assert.equal(guide.intent.objective, null); // the slip is still being issued
  guide.handle(interactionsMessage('CHECK_IN_READY'));
  assert.equal(guide.intent.objective.id, 'O-02');
  // After the first success a later status does not bring the text back.
  guide.connection({ phase: 'unreachable', text: 'The guesthouse server is not responding.' });
  assert.deepEqual([guide.intent.connection, guide.intent.objective.id], [null, 'O-02']);
});

test('Req 62.13: with the real director, the default text shows until HEALTH_OK, then O-02', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const guide = createGuide({ clock: createClock() });
  director.on(guide.handle);

  await runPath(director, [{ type: 'ASSETS_READY' }, 'ENTER'], { clock });
  assert.equal(director.state, 'CHECK_IN_READY');
  assert.deepEqual(guide.intent.connection, { phase: 'connecting', text: DEFAULT_CONNECTION_TEXT });
  assert.equal(guide.intent.objective, null);

  await runPath(director, [{ type: 'HEALTH_OK' }], { clock });
  assert.equal(director.state, 'CHECK_IN_READY');
  assert.equal(guide.intent.connection, null);
  assert.deepEqual(guide.intent.objective, { id: 'O-02', text: OBJECTIVES['O-02'].text });
});

// --- with the real Story_Director on both branches (Requirements 24.1, 24.2, 58.10) ----

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const RUNS = {
  '4A': [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'],
  '4B': [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
};

for (const [branch, choices] of Object.entries(RUNS)) {
  test(`${branch}: every waiting state shows exactly its enabled Objective, from story-data.js`, async () => {
    const clock = createClock();
    const fake = createFakeApi({ clock });
    const director = createStoryDirector({ api: fake.api, clock });
    const guide = createGuide({ clock: createClock() }); // its own clock: no escalation here
    const seen = [];
    let offered = [];
    director.on(guide.handle);
    director.on((message) => {
      if (message.type === 'state' || message.type === 'interactions') offered = message.interactions;
      seen.push({ message, state: director.state, offered, intent: guide.intent });
    });
    await runPath(director, choices, { clock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
    assert.equal(director.state, 'CASE_COMPLETE');

    let lensObjective = false; // the O-05 objective message ends the cause challenge's O-CAUSE
    for (const { message, state, offered: list, intent } of seen) {
      if (message.type === 'objective' && message.id === 'O-05' && state === 'BHOOT_VISION_READY') lensObjective = true;
      let own = STATE_DEFINITIONS[state].objective;
      if (state === 'BHOOT_VISION_READY' && !lensObjective) own = 'O-CAUSE';
      // A pending Objective arrives in an objective message right after its state message.
      const awaited = message.type === 'state' && STATE_DEFINITIONS[state].objectivePending;
      const waiting = !awaited && own && list.some((item) => item.enabled && OBJECTIVE_EVENTS[own].includes(item.event));
      if (waiting) assert.equal(intent.objective?.id, own, `${state} after ${message.type}`);
      if (intent.objective) assert.equal(intent.objective.text, OBJECTIVES[intent.objective.id].text);
      if (state === 'CHECK_IN_PENDING') assert.equal(intent.objective, null);
      assert.equal(intent.connection, null);
    }
    // Every state that offers its Objective's action on this path showed that Objective.
    for (const state of PATHS[branch]) {
      const own = STATE_DEFINITIONS[state].objective;
      const offers = own && STATE_DEFINITIONS[state].interactions.some((item) => OBJECTIVE_EVENTS[own].includes(item.event));
      if (!offers) continue;
      assert.ok(seen.some((item) => item.state === state && item.intent.objective?.id === own), state);
    }
  });
}

// --- Hint wording (Requirements 22.7, 24.3, 43.3, 54.3) -----------------------------

test('Hints: in story-data.js, short, no player data, no choice named, no early answers to Q2–Q4', () => {
  for (const [id, hint] of Object.entries(HINTS)) {
    assert.ok(Object.hasOwn(OBJECTIVES, id), id);
    assert.equal(hint.objective, id);
    assert.ok(hint.text.split(/\s+/).length <= 25, `${id} is longer than 25 words`); // Requirement 58.14
    // Requirement 54.3: no guest name, Slip_Id, Receipt or reference to the player.
    assert.doesNotMatch(hint.text, /receipt|\bKiro\b|\bS-\d|your name|you (chose|picked|signed)/i, id);
    // A Hint helps the player reason; it never repeats a choice of its own states.
    for (const state of OBJECTIVES[id].states) {
      for (const item of STATE_DEFINITIONS[state].interactions) {
        if (item.line) assert.ok(!hint.text.toUpperCase().includes(SCRIPT_LINES[item.line].text), `${id}: ${item.line}`);
      }
    }
  }
  // Every Objective that waits for a story action has a Hint; ERROR_RECOVERY has none.
  for (const [id, events] of Object.entries(OBJECTIVE_EVENTS)) {
    if (events.length > 0 && id !== 'O-RECOVERY') assert.ok(HINTS[id], id);
  }
  assert.equal(HINTS['O-RECOVERY'], undefined);
  // Requirement 22.7: the Hints shown before ACKNOWLEDGEMENT_LOST give nothing of Q2–Q4 away.
  const before = PATHS['4A'].slice(0, PATHS['4A'].indexOf('ACKNOWLEDGEMENT_LOST'));
  const early = Object.keys(HINTS).filter((id) => OBJECTIVES[id].states.every((state) => before.includes(state)));
  assert.deepEqual(early, ['O-02']);
  for (const id of early) {
    assert.doesNotMatch(HINTS[id].text,
      /confirm|lost|\blose|sav(ed|e)\b|record|second|twice|another|duplicate|withheld|ghost|carbon|copy|beneath|already/i, id);
  }
});

// --- renderGuide (Requirement 44.1) ---------------------------------------------------

test('renderGuide writes text only: the Objective or the labelled Connection_Status, then the Hint', () => {
  const doc = createFakeDocument();
  const box = doc.createElement('div');
  const XSS = '<img src=x onerror=alert(1)>';

  renderGuide(box, { objective: { id: 'O-02', text: XSS }, hint: { text: XSS }, highlight: null, connection: null }, { doc });
  assert.deepEqual(box.findAll('guide-objective').map((node) => node.textContent), [XSS]);
  assert.equal(box.findAll('guide-objective')[0].getAttribute('data-objective'), 'O-02');
  assert.deepEqual(box.findAll('guide-hint').map((node) => node.textContent), [XSS]);
  assert.equal(box.hidden, false);

  renderGuide(box, { objective: null, hint: null, highlight: null, connection: { phase: 'waking', text: XSS } }, { doc });
  assert.equal(box.findAll('guide-objective').length, 0);
  const [status] = box.findAll('guide-connection');
  assert.equal(status.getAttribute('data-real'), 'connection');
  assert.equal(status.textContent, `${CONNECTION_LABEL} ${XSS}`);

  renderGuide(box, { objective: null, hint: null, highlight: null, connection: null }, { doc });
  assert.equal(box.textContent, '');
  assert.equal(box.hidden, true);
});

test('guide.js imports only story-data.js and ui-helpers.js and never writes HTML', async () => {
  const source = await readFile(new URL('../static/guide.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+["'](.+?)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./story-data.js', './ui-helpers.js']);
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(code, /\b(THREE|AudioContext|WebGL\w*)\b/);
});

// --- a minimal DOM fake: it throws if anything writes HTML ------------------------------

function createFakeDocument() {
  const textNode = (text) => ({ nodeType: 3, textContent: String(text), childNodes: [] });
  class FakeElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.hidden = false;
      this.childNodes = [];
      this.attributes = new Map();
    }
    get textContent() { return this.childNodes.map((child) => child.textContent).join(''); }
    set textContent(value) { this.childNodes = value === '' ? [] : [textNode(value)]; }
    set innerHTML(_value) { throw new Error('innerHTML was written'); }
    set outerHTML(_value) { throw new Error('outerHTML was written'); }
    insertAdjacentHTML() { throw new Error('insertAdjacentHTML was called'); }
    appendChild(child) { this.childNodes.push(child); return child; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    findAll(className) {
      const found = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue;
          if (child.className === className) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    }
  }
  return { createElement: (tag) => new FakeElement(tag), createTextNode: textNode };
}
