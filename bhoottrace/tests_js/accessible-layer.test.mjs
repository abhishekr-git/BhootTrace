// Accessible_Layer (task 9.1). A real Story_Director runs on the fake Desk_Server and the
// fake clock, with dialogue.js feeding the layer. Every player action goes through the
// layer (its activate(), or a click on its rendered <button>), so these runs show the
// story is operable without the canvas. Requirements 25.2, 40.1, 40.2, 40.3, 40.5, 43.3,
// 44.1, 61.1, 63.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClock, createFakeApi, flush, runPath } from './support.mjs';
import { PLAYER_EVENTS, RECONSTRUCTION_LABEL, createStoryDirector } from '../static/story-director.js';
import { DELIVERY, RECOVERY_ACTIONS, SCRIPT_LINES, STATE_DEFINITIONS } from '../static/story-data.js';
import { createDialogue, cueFor } from '../static/dialogue.js';
import {
  CAPTIONS, CAPTION_HOLD_MS, REAL_ERROR_STATEMENT, REASON_TEXT, SERVER_EVENT_STATEMENT,
  createAccessibleLayer, createLiveAnnouncer, renderAccessibleLayer,
} from '../static/accessible-layer.js';

const GUEST = 'Asha Verma';
const HOSTILE_NAME = '<img src=x onerror=alert(1)>';
const START = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
// The cause challenge: two wrong objects, then the second slip (one button each).
const CAUSE_CHOICES = ['CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP'];
const PATHS = {
  '4A': [...START, 'CHOOSE_NEW_SLIP', ...CAUSE_CHOICES, 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  '4B': [...START, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', ...CAUSE_CHOICES, 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
};
// Caption order: the incident's lost acknowledgement, (4B) the reconstruction's, the
// duplicate, the replay's lost acknowledgement, the Held_Bell, the Clear_Bell.
const LOST_ACK = ['bell-line-failing', 'silent-bell'];
const EXPECTED_CAPTIONS = {
  '4A': ['telephone-ring', ...LOST_ACK, 'muffled-bell', 'footsteps', ...LOST_ACK, 'held-bell', 'clear-bell'],
  '4B': ['telephone-ring', ...LOST_ACK, ...LOST_ACK, 'muffled-bell', 'footsteps', ...LOST_ACK, 'held-bell', 'clear-bell'],
};
const STOP = ['CASE_COMPLETE', 'ERROR_RECOVERY'];

// ---------------------------------------------------------------- a tiny DOM

/** Just enough DOM for renderAccessibleLayer; writing or reading innerHTML throws. */
function createFakeDocument() {
  const doc = { created: [], focusLog: [] };
  class FakeText {
    constructor(text) { this.nodeType = 3; this.parentElement = null; this.text = String(text); }
    get textContent() { return this.text; }
  }
  class FakeElement {
    constructor(tag) {
      Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: doc, children: [], parentElement: null });
      Object.assign(this, { attributes: new Map(), listeners: new Map(), hidden: false, className: '', id: '', text: '' });
    }
    get textContent() { return this.children.length ? this.children.map((child) => child.textContent).join('') : this.text; }
    set textContent(value) {
      for (const child of [...this.children]) this.removeChild(child);
      this.text = String(value);
    }
    set innerHTML(_value) { throw new Error('innerHTML was written'); }
    get innerHTML() { throw new Error('innerHTML was read'); }
    get firstChild() { return this.children[0] ?? null; }
    get nextSibling() {
      const siblings = this.parentElement?.children ?? [];
      return siblings[siblings.indexOf(this) + 1] ?? null;
    }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, ref) {
      if (child.parentElement) child.parentElement.removeChild(child);
      const at = ref ? this.children.indexOf(ref) : -1;
      if (at < 0) this.children.push(child);
      else this.children.splice(at, 0, child);
      child.parentElement = this;
      return child;
    }
    removeChild(child) {
      this.children.splice(this.children.indexOf(child), 1);
      child.parentElement = null;
      // A browser moves focus to <body> when the focused element leaves the page.
      if (child.nodeType === 1 && child.contains(doc.activeElement)) doc.activeElement = doc.body;
      return child;
    }
    remove() { this.parentElement?.removeChild(this); }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === 'id') this.id = String(value);
    }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(name); }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    click() { for (const fn of this.listeners.get('click') ?? []) fn({ type: 'click', target: this }); }
    focus() {
      doc.activeElement = this;
      doc.focusLog.push(this);
    }
    contains(node) {
      for (let at = node; at; at = at.parentElement) if (at === this) return true;
      return false;
    }
    findAll(match) {
      const found = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (child.nodeType !== 1) continue;
          if (match(child)) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    }
  }
  doc.createElement = (tag) => {
    doc.created.push(tag.toUpperCase());
    return new FakeElement(tag);
  };
  doc.createTextNode = (text) => new FakeText(text);
  doc.body = new FakeElement('body');
  doc.documentElement = new FakeElement('html');
  doc.activeElement = doc.body;
  return doc;
}

// ---------------------------------------------------------------- setup

function setup({ guest = GUEST, dom = false, ...options } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const intents = [];
  const dispatched = [];
  const live = [];
  const doc = dom ? createFakeDocument() : null;
  const elements = dom ? { layer: doc.createElement('section'), captions: doc.createElement('div'), doc } : null;
  if (dom) elements.layer.id = 'accessible-layer';
  const focusMismatches = [];
  let dialogue = null;
  const layer = createAccessibleLayer({
    dispatch: (event) => {
      const result = director.dispatch(event);
      dispatched.push({ event, result });
      return result;
    },
    // The canvas raycasts will use the same builder (task 10.7).
    eventFor: (type) => (type === 'SELECT_SLIP' ? { type, guest } : { type }),
    skipLine: () => dialogue.skip(),
    onRender: (intent) => {
      intents.push(intent);
      if (!dom) return;
      renderAccessibleLayer({ ...elements, announce: (text) => live.push(text), activate: layer.activate }, intent);
      if (intent.focus && doc.activeElement.getAttribute?.('data-event') !== intent.focus) {
        focusMismatches.push(`${intent.state}: ${intent.focus}`);
      }
    },
    ...options,
  });
  dialogue = createDialogue({ onIntent: layer.dialogue, dispatch: director.dispatch, currentLine: () => director.context.line });
  director.on(layer.handle);
  director.on(dialogue.handle);
  // Subscribed after the layer: what the layer offers right after each state and interactions message.
  const shown = [];
  director.on((message) => {
    if (message.type === 'state' || message.type === 'interactions') shown.push({ message, intent: layer.intent });
  });

  // Player actions go through the layer; host events (HEALTH_OK, ANIMATION_DONE…) go to the director.
  function press(type) {
    if (!dom) return layer.activate(type);
    const [button] = elements.layer.findAll((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event') === type);
    if (!button || button.getAttribute('aria-disabled') === 'true') return { accepted: false };
    const before = dispatched.length;
    button.click();
    return dispatched.length > before ? dispatched.at(-1).result : { accepted: false };
  }
  const player = {
    get state() { return director.state; },
    get context() { return director.context; },
    get records() { return director.records; },
    on: (fn) => director.on(fn),
    dispatch: (event) => (PLAYER_EVENTS.includes(event.type) ? press(event.type) : director.dispatch(event)),
  };
  return { clock, fake, director, layer, dialogue, intents, dispatched, shown, player, live, doc, elements, focusMismatches };
}

/** The first enabled interaction of each state the layer saw, from the director's own records. */
function expectedFocus(records, omit = []) {
  const segments = [];
  for (const item of records) {
    if (item.type === 'state') segments.push({ state: item.state, focus: null });
    const current = segments.at(-1);
    const offers = item.type === 'state' || (item.type === 'interactions' && item.state === current?.state);
    if (!offers || !current || current.focus !== null) continue;
    const first = item.interactions.find((entry) => entry.enabled && !omit.includes(entry.event));
    if (first) current.focus = first.event;
  }
  return segments.filter((segment) => segment.state !== 'LOADING').map(({ state, focus }) => [state, focus ? [focus] : []]);
}

/** The focus targets the layer gave in each state, in the order the states were entered. */
function actualFocus(intents) {
  const segments = [];
  for (const intent of intents) {
    if (segments.at(-1)?.[0] !== intent.state) segments.push([intent.state, []]);
    if (intent.focus) segments.at(-1)[1].push(intent.focus);
  }
  return segments;
}

const time = (savedAt) => savedAt.slice(11, 19); // HH:MM:SS of the Desk_Server's ISO Saved_Time
const entry = (row) => `Slip ${row.slip}, entry ${row.receipt}`;
const outcome = (transcript, id) => transcript.filter((item) => item.kind === 'outcome' && item.id === id).map((item) => item.text);

async function settleUntil(t, done) {
  for (let i = 0; i < 20 && !done(); i += 1) await flush();
}

// ---------------------------------------------------------------- the two branches

for (const [path, choices] of Object.entries(PATHS)) {
  test(`${path}: the whole story plays through the Accessible_Layer, one button per interaction, focus on each state change`, async () => {
    const t = setup();
    await runPath(t.player, choices, { clock: t.clock, stopAt: STOP });
    assert.equal(t.director.state, 'CASE_COMPLETE');

    // Every player action was a layer button press, and each one was accepted.
    const pressed = choices.filter((choice) => typeof choice === 'string');
    assert.deepEqual(t.dispatched.map(({ event }) => event.type), pressed);
    assert.ok(t.dispatched.every(({ result }) => result.accepted === true));
    assert.deepEqual(t.dispatched.find(({ event }) => event.type === 'SELECT_SLIP').event, { type: 'SELECT_SLIP', guest: GUEST });

    // One button per director interaction, same name and enabled state, after every change (Requirement 40.1, 25.2).
    assert.ok(t.shown.length > 20);
    for (const { message, intent } of t.shown) {
      assert.equal(intent.state, message.state);
      const offered = message.interactions.map(({ event, label, enabled }) => ({ event, label, enabled }));
      const buttons = intent.buttons.filter((button) => button.kind === 'interaction')
        .map(({ event, label, enabled }) => ({ event, label, enabled }));
      assert.deepEqual(buttons, offered, `${message.type} in ${message.state}`);
      for (const button of intent.buttons.filter((item) => !item.enabled)) {
        // A reason that states an outcome ("You have found the cause.") shows once, under the first such button.
        const repeat = ['identified', 'selected', 'activated'].includes(button.reasonCode)
          && intent.buttons.findIndex((other) => other.reasonCode === button.reasonCode) !== intent.buttons.indexOf(button);
        assert.equal(button.reason, repeat ? null : REASON_TEXT[button.reasonCode], `${button.event}: ${button.reasonCode}`);
      }
    }

    // Focus moves to the first enabled control of each new state, once (Requirement 40.2).
    assert.deepEqual(actualFocus(t.intents), expectedFocus(t.director.records));
    const focusByState = Object.fromEntries(actualFocus(t.intents).filter(([, list]) => list.length).map(([state, [focus]]) => [state, focus]));
    assert.deepEqual(focusByState, {
      READY: 'ENTER', WARNING: 'SKIP_RECORDING', CHECK_IN_READY: 'SELECT_SLIP', RETRY_DECISION: 'CHOOSE_NEW_SLIP',
      ...(path === '4B' ? { RECONSTRUCTION_READY: 'CHOOSE_RECONSTRUCT' } : {}),
      BHOOT_VISION_READY: 'CHOOSE_CAUSE_BELL', REPAIR_DECISION: 'CHOOSE_CREATE_SLIP', CASE_COMPLETE: 'REPLAY',
    });

    // Captions for each listed sound, in story order, with sound off as well (Requirement 40.3, 40.4).
    const { transcript } = t.layer.intent;
    const captions = transcript.filter((item) => item.kind === 'caption');
    assert.deepEqual(captions.map((item) => item.id), EXPECTED_CAPTIONS[path]);
    for (const item of captions) assert.equal(item.text, CAPTIONS[item.id].text);
    assert.ok(t.intents.some((intent) => intent.captions.slice(-2).map((item) => item.id).join() === LOST_ACK.join()),
      'the Bell_Line and the silent bell are captioned together');
    const announced = t.intents.map((intent) => intent.announce).filter(Boolean).join('\n');
    for (const id of new Set(EXPECTED_CAPTIONS[path])) assert.ok(announced.includes(CAPTIONS[id].text), id);
    assert.ok(t.intents.every((intent) => intent.captions.length <= 3));
    assert.equal(t.layer.expire(t.clock.now() + CAPTION_HOLD_MS).captions.length, 0, 'Captions clear after their hold');

    // Every Investigator line is mirrored in the transcript; Written_Lines are also announced (Requirement 61.1).
    const said = t.director.records.filter((item) => item.type === 'line' && SCRIPT_LINES[item.id].kind === 'Investigator');
    const lines = transcript.filter((item) => item.kind === 'line');
    assert.deepEqual(lines.map((item) => item.id), said.map((item) => item.id));
    for (const item of lines) assert.equal(item.text, `${cueFor(DELIVERY[item.id].medium).label}: ${SCRIPT_LINES[item.id].text}`);
    const written = said.map((item) => item.id).filter((id) => DELIVERY[id].delivery === 'Written');
    assert.deepEqual(written.includes('D-04'), path === '4B');
    for (const id of written) assert.ok(announced.includes(SCRIPT_LINES[id].text), `${id} announced`);

    // On-screen text lines (and the T-06 desk card) are in the transcript too.
    const texts = t.director.records.flatMap((item) => {
      if (item.type === 'state' && item.state === 'CHECK_IN_READY') return ['T-06'];
      return item.type === 'line' && SCRIPT_LINES[item.id].kind !== 'Investigator' ? [item.id] : [];
    });
    assert.deepEqual(transcript.filter((item) => item.kind === 'text').map((item) => item.id), texts);

    // Important outcomes in text, with the values the Desk_Server stored for this run (Requirement 40.5).
    const ctx = t.director.context;
    const duplicateRows = t.fake.entries(ctx.duplicate.page);
    assert.equal(duplicateRows.length, 2);
    const [duplicate] = outcome(transcript, 'DUPLICATE_RECORD_CONFIRMED');
    for (const row of duplicateRows) assert.ok(duplicate.includes(`${entry(row)}, ${time(row.saved_at)}`), duplicate);
    assert.ok(duplicate.includes(GUEST));
    const [apparition] = outcome(transcript, 'APPARITION_MANIFESTED');
    assert.ok(apparition.endsWith(`linked to the second entry: ${entry(duplicateRows[1])}.`), apparition);
    const [replayRow] = t.fake.entries(ctx.replay.page);
    assert.ok(outcome(transcript, 'IDEMPOTENT_RETRY_CONFIRMED')[0].includes(entry(replayRow)));
    const { counts } = ctx.replay.verification;
    assert.deepEqual(counts, { request_attempts: 2, logical_operations: 1, entries: 1 });
    assert.deepEqual(outcome(transcript, 'REPAIR_VERIFICATION_PASSED'),
      [`Repair verified by the guesthouse server: 2 check-in attempts, 1 operation, 1 saved entry (${entry(replayRow)}).`]);
    const labels = outcome(transcript, 'T-14');
    assert.equal(labels.length, 6);
    assert.equal(labels[0], `Bhoot Vision 1 of 6, FIRST SLIP: Slip ${duplicateRows[0].slip}.`);
    if (path === '4B') {
      const [incidentRow] = t.fake.entries(ctx.sessions.incident.page);
      assert.deepEqual(outcome(transcript, 'CARBON_EVIDENCE_REVEALED'),
        [`The carbon copy shows your first signature. Saved in the guestbook: ${entry(incidentRow)}, ${time(incidentRow.saved_at)}.`]);
      assert.ok(duplicate.startsWith(`${RECONSTRUCTION_LABEL}. `) && apparition.startsWith(`${RECONSTRUCTION_LABEL}. `));
    } else {
      assert.deepEqual(outcome(transcript, 'CARBON_EVIDENCE_REVEALED'), []);
      assert.ok(!duplicate.includes(RECONSTRUCTION_LABEL));
    }
    // No Slip_Id or entry number in an outcome that the Desk_Server did not store.
    const rows = t.fake.pages().flatMap((page) => t.fake.entries(page));
    for (const item of transcript.filter((entryItem) => entryItem.kind === 'outcome')) {
      for (const [, receipt] of item.text.matchAll(/entry (\d+)/g)) assert.ok(rows.some((row) => row.receipt === Number(receipt)), item.text);
      for (const [, slip] of item.text.matchAll(/Slip (\S+?)[,.:) ]/g)) assert.ok(rows.some((row) => row.slip === slip), item.text);
    }
    // The connection is its own status region: nothing about it goes through #live.
    assert.doesNotMatch(announced, /connect|server is not responding/i);
  });
}

test('the rendered layer: native buttons, focus, Captions and transcript as text only, a typed name stays text (Requirement 44.1)', async () => {
  const t = setup({ dom: true, guest: HOSTILE_NAME });
  await runPath(t.player, PATHS['4A'], { clock: t.clock, stopAt: STOP });
  assert.equal(t.director.state, 'CASE_COMPLETE', 'played to the end by clicking the rendered buttons');
  assert.equal(t.dispatched.length, PATHS['4A'].filter((choice) => typeof choice === 'string').length);
  assert.deepEqual(t.focusMismatches, []);

  const { layer, captions } = t.elements;
  const buttons = layer.findAll((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event'));
  assert.deepEqual(buttons.map((node) => [node.getAttribute('type'), node.getAttribute('data-event'), node.textContent, node.getAttribute('aria-disabled')]),
    [['button', 'REPLAY', 'Replay the investigation', 'false'], ['button', 'OPEN_LEARN', 'Learn the real-world application', 'false']]);
  assert.equal(t.doc.activeElement, buttons[0], 'CASE_COMPLETE focuses its first action');
  assert.ok(buttons.every((node) => node.className === 'bt-a11y-button'), 'the 44 × 44 px style hook');

  const items = layer.findAll((node) => node.tagName === 'LI');
  assert.deepEqual(items.map((node) => node.textContent), t.layer.intent.transcript.map((item) => item.text));
  const duplicate = items.find((node) => node.getAttribute('data-id') === 'DUPLICATE_RECORD_CONFIRMED');
  assert.ok(duplicate.textContent.includes(HOSTILE_NAME), 'the typed name is shown as text');
  assert.ok(!t.doc.created.includes('IMG') && !t.doc.created.includes('SCRIPT'));
  assert.deepEqual(captions.children.map((node) => [node.tagName, node.textContent]),
    t.layer.intent.captions.map((item) => ['P', item.text]));
  assert.ok(t.live.some((text) => text.includes(CAPTIONS['clear-bell'].text)));

  // A disabled button is focusable, carries its reason and does nothing when pressed (Requirement 25.4).
  const r = setup({ dom: true });
  await runPath(r.player, [{ type: 'ASSETS_READY' }, 'ENTER'], { clock: r.clock, stopAt: ['CHECK_IN_READY'] });
  const [slip] = r.elements.layer.findAll((node) => node.getAttribute('data-event') === 'SELECT_SLIP' && node.tagName === 'BUTTON');
  assert.equal(slip.getAttribute('aria-disabled'), 'true');
  const [reason] = r.elements.layer.findAll((node) => node.getAttribute('id') === slip.getAttribute('aria-describedby'));
  assert.equal(reason.textContent, REASON_TEXT.connecting);
  slip.click();
  assert.deepEqual(r.dispatched.map(({ event }) => event.type), ['ENTER'], 'the disabled slip sent nothing');

  const source = await readFile(new URL('../static/accessible-layer.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/);
});

// ---------------------------------------------------------------- pending requests and readiness

test('a pending request disables the slip with "Waiting for the guesthouse…"; focus follows once it is enabled', async () => {
  const t = setup();
  await runPath(t.player, [{ type: 'ASSETS_READY' }, 'ENTER'], { clock: t.clock, stopAt: ['CHECK_IN_READY'] });
  const slip = () => t.layer.intent.buttons.find((button) => button.event === 'SELECT_SLIP');
  assert.deepEqual([slip().enabled, slip().reasonCode, slip().reason], [false, 'connecting', REASON_TEXT.connecting]);
  assert.equal(t.layer.activate('SELECT_SLIP').accepted, false);

  t.fake.inject('createScenario', 'reply', { delayMs: 3000 });
  t.director.dispatch({ type: 'HEALTH_OK' });
  assert.deepEqual([slip().enabled, slip().reasonCode, slip().reason], [false, 'request-pending', 'Waiting for the guesthouse…']);
  assert.equal(t.layer.activate('SELECT_SLIP').accepted, false);
  assert.ok(!t.fake.calls.some((call) => call.method === 'checkIn'));

  const before = t.intents.length;
  t.clock.advance(3000);
  await settleUntil(t, () => slip().enabled);
  assert.equal(slip().enabled, true);
  const focused = t.intents.slice(before).filter((intent) => intent.focus);
  assert.deepEqual(focused.map((intent) => [intent.focus, intent.focusReason]), [['SELECT_SLIP', 'enabled']]);
  assert.ok(!t.intents.some((intent) => /connect/i.test(intent.announce ?? '')), 'no connection text in #live');
});

// ---------------------------------------------------------------- ERROR_RECOVERY

test('unknown-scenario: the server restart is a real server event with "Start a new night" as the only action (Requirement 63.6)', async () => {
  const t = setup();
  await runPath(t.player, START, { clock: t.clock, stopAt: ['RETRY_DECISION'] });
  assert.equal(t.director.state, 'RETRY_DECISION');
  t.fake.restart(); // the Desk_Server lost this night's records
  assert.equal(t.layer.activate('CHOOSE_NEW_SLIP').accepted, true);
  await runPath(t.player, [], { clock: t.clock, stopAt: STOP });
  assert.equal(t.director.state, 'ERROR_RECOVERY');

  const { intent } = t.layer;
  assert.deepEqual(intent.buttons.map(({ event, label, enabled }) => [event, label, enabled]), [['RECOVER', 'Start a new night', true]]);
  assert.deepEqual(intent.error, {
    title: 'The guesthouse server restarted',
    text: "The guesthouse server restarted and lost this night's records.",
    statement: SERVER_EVENT_STATEMENT,
    reason: 'unknown-scenario',
    action: { event: 'RECOVER', label: RECOVERY_ACTIONS.NEW_NIGHT.label, enabled: true },
  });
  assert.match(intent.error.statement, /^This is a real .+, not part of the story\.$/);
  assert.deepEqual(intent.captions, [], 'no bell or effect Caption in a real error (Requirement 43.8)');
  const entered = t.intents.find((item) => item.state === 'ERROR_RECOVERY');
  assert.deepEqual([entered.focus, entered.focusReason], ['RECOVER', 'state']);
  assert.equal(entered.announce, `${intent.error.title}. ${intent.error.text} ${intent.error.statement}`);
  assert.ok(!t.intents.slice(t.intents.indexOf(entered)).some((item) => item.transcript.at(-1)?.kind === 'outcome'));

  assert.equal(t.layer.activate('RECOVER').accepted, true);
  assert.equal(t.director.state, 'READY');
  assert.deepEqual([t.layer.intent.error, t.layer.intent.transcript, t.layer.intent.buttons.map((button) => button.event)], [null, [], ['ENTER']]);
});

test('a failed read: the panel names what failed, says it is a real error, and offers one recovery (Requirement 43.3)', async () => {
  const t = setup({ dom: true });
  t.fake.inject('trace', 'http', { status: 500 });
  await runPath(t.player, START, { clock: t.clock, stopAt: STOP });
  assert.equal(t.director.state, 'ERROR_RECOVERY');
  const { error, buttons, captions } = t.layer.intent;
  assert.equal(error.title, 'Reading the event trace failed');
  assert.match(error.text, /^Reading the event trace failed with HTTP 500\./);
  assert.ok(!error.text.includes('not part of the story'), 'the statement is shown once, on its own line');
  assert.equal(error.statement, REAL_ERROR_STATEMENT);
  assert.deepEqual(buttons.map((button) => button.label), [RECOVERY_ACTIONS.RESTART_SESSION.label]);
  assert.deepEqual(captions, []);

  const { layer } = t.elements;
  const [panel] = layer.findAll((node) => node.getAttribute('data-real') === 'error');
  assert.equal(panel.hidden, false);
  assert.deepEqual(panel.children.map((node) => node.textContent), [REAL_ERROR_STATEMENT, error.title, error.text]);
  assert.equal(layer.findAll((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event')).length, 1, 'exactly one action on the page');
  assert.equal(t.doc.activeElement.getAttribute('data-event'), 'RECOVER');

  t.elements.layer.findAll((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event'))[0].click();
  assert.equal(t.director.state, 'CHECK_IN_READY', 'restarted on a new page');
  assert.equal(panel.hidden, true);
});

test('a failed verification: the Held_Bell is captioned, the result is stated, and no Clear_Bell follows (Requirement 40.5, 43.8)', async () => {
  const t = setup();
  t.fake.inject('verify', 'verify-failed');
  await runPath(t.player, PATHS['4A'], { clock: t.clock, stopAt: STOP });
  assert.equal(t.director.state, 'ERROR_RECOVERY');
  const { transcript, buttons, error } = t.layer.intent;
  const captions = transcript.filter((item) => item.kind === 'caption').map((item) => item.id);
  assert.equal(captions.at(-1), 'held-bell');
  assert.ok(!captions.includes('clear-bell'));
  assert.deepEqual(outcome(transcript, 'REPAIR_VERIFICATION_FAILED'), ['The repair was not verified.']);
  assert.deepEqual(outcome(transcript, 'REPAIR_VERIFICATION_PASSED'), []);
  assert.equal(error.title, 'Verifying the repair failed');
  assert.deepEqual(buttons.map((button) => button.label), [RECOVERY_ACTIONS.RERUN_REPLAY.label]);
});

// ---------------------------------------------------------------- skip ownership and options

test('ownsSkip: one "Skip the warning" button from the director, plus "Skip line" from dialogue.js; off hands both back', async () => {
  const t = setup();
  await runPath(t.player, START.slice(0, 3), { clock: t.clock, stopAt: ['WARNING'] });
  await settleUntil(t, () => t.layer.intent.buttons.some((button) => button.enabled));
  assert.equal(t.layer.ownsSkip, true);
  assert.deepEqual(t.layer.intent.buttons.map(({ kind, event, label, enabled }) => [kind, event, label, enabled]),
    [['interaction', 'SKIP_RECORDING', 'Skip the warning', true]], 'one recording skip, not two');
  assert.equal(t.layer.activate('SKIP_RECORDING').accepted, true);
  assert.ok(t.director.records.some((item) => item.type === 'line' && item.id === 'D-02' && item.skipped));

  await runPath(t.player, ['SELECT_SLIP', 'CHOOSE_NEW_SLIP'], { clock: t.clock, stopAt: ['BHOOT_VISION_READY'] });
  assert.equal(t.director.context.line, 'D-05');
  const lensAndCauses = ['CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP', 'ACTIVATE_LENS'];
  assert.deepEqual(t.layer.intent.buttons.map(({ kind, event, enabled }) => [kind, event, enabled]),
    [...lensAndCauses.map((event) => ['interaction', event, false]), ['skip-line', 'SKIP', true]]);
  assert.equal(t.layer.intent.buttons.at(-1).label, 'Skip line');
  assert.equal(t.layer.activate('SKIP').accepted, true, 'runs dialogue.skip(): D-05 ends, C-01 follows');
  assert.equal(t.layer.activate('SKIP').accepted, true, 'and C-01 ends');
  assert.equal(t.director.context.line, null);
  // Three cause buttons, then the lens button once the second slip is chosen.
  assert.deepEqual(t.layer.intent.buttons.map(({ event, enabled }) => [event, enabled]),
    [['CHOOSE_CAUSE_BELL', true], ['CHOOSE_CAUSE_FIRST_SLIP', true], ['CHOOSE_CAUSE_SECOND_SLIP', true], ['ACTIVATE_LENS', false]]);
  assert.equal(t.layer.activate('CHOOSE_CAUSE_SECOND_SLIP').accepted, true);
  assert.deepEqual(t.layer.intent.buttons.map(({ event, enabled }) => [event, enabled]),
    [['CHOOSE_CAUSE_BELL', false], ['CHOOSE_CAUSE_FIRST_SLIP', false], ['CHOOSE_CAUSE_SECOND_SLIP', false], ['ACTIVATE_LENS', true],
      ['SKIP', true]]); // C-04 is a written line like the others: skippable, never held back
  const off = setup({ ownsSkip: false, omit: ['ENTER'] });
  await runPath(off.player, START.slice(0, 2), { clock: off.clock, stopAt: ['READY'] });
  assert.deepEqual([off.layer.intent.buttons, off.layer.intent.focus], [[], null], 'T-04 is the #enter button');
  off.director.dispatch({ type: 'ENTER' });
  await runPath(off.player, [], { clock: off.clock, stopAt: ['WARNING'] });
  await settleUntil(off, () => off.director.context.line === 'D-01');
  assert.deepEqual(off.layer.intent.buttons, [], 'dialogue.js keeps its own skip button');
});

test('Captions cover every sound the state table lists; the live announcer reads every text of one frame', () => {
  const listed = new Set(Object.values(STATE_DEFINITIONS).flatMap((def) => def.accessible.captions));
  assert.deepEqual(new Set(Object.values(CAPTIONS).map((caption) => caption.sound)), listed);
  for (const { text } of Object.values(CAPTIONS)) assert.match(text, /^\[[A-Z][^\]]+\]$/);

  const live = { textContent: 'old' };
  const frames = [];
  const announce = createLiveAnnouncer(live, { raf: (fn) => frames.push(fn) });
  announce('[The bell does not ring]');
  announce('No confirmation received.');
  announce('No confirmation received.');
  assert.equal(live.textContent, '', 'cleared first, so a repeat is announced again');
  frames.shift()();
  assert.equal(live.textContent, '[The bell does not ring] No confirmation received.');
  announce('[The bell does not ring]');
  assert.equal(live.textContent, '');
  frames.shift()();
  assert.equal(live.textContent, '[The bell does not ring]');
});
