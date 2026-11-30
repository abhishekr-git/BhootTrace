// The Case Board (UX pass): stage mapping, evidence chips from real story-event payloads,
// no spoilers before ACKNOWLEDGEMENT_LOST, reduced motion, textContent-only rendering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { STORY_STATES } from '../static/story-data.js';
import { calloutFor, createCaseBoard, createObjectTags, primaryInstruction, renderCaseBoard, stageOf, tagLabel, tapWords, waitText } from '../static/case-board.js';

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const PATH_4A = [...INCIDENT, 'CHOOSE_NEW_SLIP'];
const PATH_4B = [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'];
const TO_VISION = { stopAt: ['BHOOT_VISION_READY', 'ERROR_RECOVERY'] };
const STAGE_BY_STATE = {
  1: ['LOADING', 'READY', 'ARRIVAL', 'WARNING', 'CHECK_IN_READY', 'CHECK_IN_PENDING', 'ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION'],
  2: ['UNSAFE_RETRY_PENDING', 'DUPLICATE_CONFIRMED', 'APPARITION_MANIFESTED', 'CARBON_EVIDENCE', 'RECONSTRUCTION_READY'],
  3: ['BHOOT_VISION_READY', 'REALITY_REVEAL', 'ROOT_CAUSE_DISCOVERED'],
  4: ['REPAIR_DECISION', 'SAFE_REPLAY_PENDING', 'REPAIR_VERIFICATION_PENDING', 'REPAIR_VERIFIED', 'EXORCISM', 'CASE_COMPLETE'],
};

/** A real director over the fake Desk_Server, with a board subscribed to every message. */
async function play(path, { reducedMotion = false } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const renders = [];
  const board = createCaseBoard({ reducedMotion: () => reducedMotion, onRender: (intent) => renders.push(intent) });
  director.on((m) => board.handle(m));
  await runPath(director, path, { clock, ...TO_VISION });
  return { board, director, fake, renders };
}

test('every Story_State maps to its stage; ERROR_RECOVERY keeps the current one', () => {
  for (const [stage, states] of Object.entries(STAGE_BY_STATE)) {
    for (const state of states) {
      assert.equal(stageOf(state), Number(stage), state);
      const board = createCaseBoard();
      assert.equal(board.handle({ type: 'state', state }).stage, Number(stage), state);
    }
  }
  assert.deepEqual(STORY_STATES.filter((s) => s !== 'ERROR_RECOVERY' && !Object.values(STAGE_BY_STATE).flat().includes(s)), []);
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'APPARITION_MANIFESTED' });
  assert.equal(board.handle({ type: 'state', state: 'ERROR_RECOVERY' }).stage, 2);
});

for (const [name, path] of [['4A', PATH_4A], ['4B', PATH_4B]]) {
  test(`${name}: stages follow the real director, earlier stages are ticked, and the vision stage is reached`, async () => {
    const { board, director } = await play(path);
    const seen = director.records.filter((r) => r.type === 'state').map((r) => r.state);
    assert.equal(seen.at(-1), 'BHOOT_VISION_READY');
    assert.equal(board.intent.stage, 3);
    assert.deepEqual(board.intent.pips.map((p) => p.status), ['done', 'done', 'current', 'todo']);
    assert.deepEqual(board.intent.pips.map((p) => p.name), ['THE SILENT BELL', 'THE OTHER GUEST', 'HIDDEN REALITY', 'BREAK THE CURSE']);
    // Stages never go backwards on the way there.
    const stages = seen.map((s) => stageOf(s));
    assert.deepEqual(stages, [...stages].sort((a, b) => a - b));
  });

  test(`${name}: the evidence chips are built from the rows the fake server stored`, async () => {
    const { board, director, fake } = await play(path);
    const page = director.records.find((r) => r.type === 'story-event' && r.name === 'DATABASE_COMMITTED').page;
    const [first, second] = fake.entries(page);
    const texts = board.intent.chips.map((c) => c.text);
    assert.ok(texts.includes(`Slip ${first.slip} saved · entry #${first.receipt}`), texts.join(' | '));
    assert.ok(texts.includes('Bell: no confirmation'));
    if (name === '4B') assert.ok(texts.some((t) => t.startsWith(`Carbon copy read · slip ${first.slip}, entry #${first.receipt}`)), texts.join(' | '));
    const secondChip = texts.find((t) => t.startsWith('Second slip'));
    const reconstruction = name === '4B';
    if (!reconstruction) {
      assert.ok(second, 'the fake stored a second row');
      assert.equal(secondChip, `Second slip ${second.slip} · entry #${second.receipt}`);
    } else {
      assert.match(secondChip, /^Second slip S-\S+ · entry #\d+$/);
    }
    // No chip without a payload behind it: nothing about a cause or a verification yet.
    assert.ok(!texts.some((t) => /Cause found|Verified/.test(t)));
  });
}

test('nothing before ACKNOWLEDGEMENT_LOST names the duplicate, the retry or the cause', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const board = createCaseBoard();
  const texts = [];
  director.on((m) => {
    const intent = board.handle(m);
    if (m.type === 'state' && m.state !== 'ACKNOWLEDGEMENT_LOST') {
      texts.push(JSON.stringify({ ...intent, objective: null, hint: null }));
    }
  });
  await runPath(director, INCIDENT, { clock, stopAt: ['ACKNOWLEDGEMENT_LOST', 'ERROR_RECOVERY'] });
  assert.ok(texts.length >= 5);
  for (const t of texts) assert.doesNotMatch(t, /duplicate|twice|carbon|fresh slip|new slip|retry|idempot|cause|ghost|original slip|second guest|reuse/i, t);
});

test('a chip pulses once, and not at all under reduced motion', async () => {
  const normal = await play(PATH_4A);
  assert.ok(normal.renders.some((i) => i.chips.some((c) => c.fresh)));
  assert.ok(!normal.board.intent.chips.some((c) => c.fresh), 'the pulse ends after one render');
  const reduced = await play(PATH_4A, { reducedMotion: true });
  assert.ok(reduced.renders.every((i) => i.chips.every((c) => c.fresh === false)));
  assert.ok(reduced.board.intent.chips.length >= 3);
});

test('the cause challenge and the verified chip come only from their story-events; unknown messages are ignored', () => {
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'BHOOT_VISION_READY', interactions: [{ event: 'CHOOSE_CAUSE_BELL', enabled: true }] });
  assert.match(board.intent.next, /Compare the two slips in the guestbook, then click what created the second guest/);
  board.handle({ type: 'story-event', name: 'CAUSE_REJECTED', choice: 'CHOOSE_CAUSE_BELL' });
  assert.match(board.intent.justHappened, /not it/i);
  assert.equal(board.intent.chips.length, 0);
  board.handle({ type: 'story-event', name: 'CAUSE_IDENTIFIED', slips: ['S-1', 'S-2'], receipts: [1, 2] });
  assert.equal(board.intent.chips.at(-1).text, 'Cause found: a new slip number');
  const before = board.intent;
  assert.equal(board.handle({ type: 'mystery', x: 1 }), before);
  assert.equal(board.handle(null), before);
  board.handle({ type: 'story-event', name: 'REPAIR_VERIFICATION_PASSED', counts: { entries: 1, request_attempts: 2, logical_operations: 1 } });
  assert.equal(board.intent.chips.at(-1).text, 'Verified: 1 entry after 2 attempts');
  board.handle({ type: 'story-event', name: 'REPAIR_VERIFICATION_PASSED', counts: {} }); // no numbers: no chip
  assert.equal(board.intent.chips.length, 2);
});

test('the guide intent feeds the Objective line and the Hint', () => {
  const board = createCaseBoard();
  board.setObjective({ objective: { id: 'O-03', text: 'Check it.' }, hint: { text: 'Think.' }, connection: null });
  assert.deepEqual(board.intent.objective, { id: 'O-03', text: 'Check it.' });
  assert.equal(board.intent.hint.text, 'Think.');
});

// --- DOM: textContent only ---------------------------------------------------------------------

function createFakeDocument() {
  const textNode = (text) => ({ nodeType: 3, textContent: String(text), childNodes: [] });
  class FakeElement {
    constructor(tagName) {
      this.nodeType = 1; this.tagName = tagName.toUpperCase(); this.className = ''; this.hidden = true;
      this.childNodes = []; this.attributes = new Map();
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    set textContent(v) { this.childNodes = v === '' ? [] : [textNode(v)]; }
    set innerHTML(_v) { throw new Error('innerHTML was written'); }
    appendChild(c) { this.childNodes.push(c); return c; }
    setAttribute(n, v) { this.attributes.set(n, String(v)); }
    getAttribute(n) { return this.attributes.has(n) ? this.attributes.get(n) : null; }
    find(pred, out = []) {
      for (const c of this.childNodes) if (c.nodeType === 1) { if (pred(c)) out.push(c); c.find(pred, out); }
      return out;
    }
  }
  return { createElement: (t) => new FakeElement(t), createTextNode: textNode };
}

test('renderCaseBoard shows stage names, #objective and #hint, and the newest chip (all when expanded); hostile text stays text', () => {
  const doc = createFakeDocument();
  const box = doc.createElement('div');
  const XSS = '<img src=x onerror=alert(1)>';
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'ACKNOWLEDGEMENT_LOST' });
  for (const [i, slip] of [XSS, 'S-2', 'S-3', 'S-4'].entries()) {
    board.handle({ type: 'story-event', name: 'DUPLICATE_RECORD_CONFIRMED', slip, receipt: i });
    board.handle({ type: 'story-event', name: 'CARBON_EVIDENCE_REVEALED', slip, receipt: i });
  }
  board.setObjective({ objective: { id: 'O-03', text: XSS }, hint: { text: XSS }, connection: null });
  renderCaseBoard(box, board.intent, { doc });
  const text = box.textContent;
  for (const name of ['1 THE SILENT BELL', '2 THE OTHER GUEST', '3 HIDDEN REALITY', '4 BREAK THE CURSE']) assert.ok(text.includes(name), name);
  assert.equal(box.find((n) => n.getAttribute('id') === 'objective').length, 1);
  assert.equal(box.find((n) => n.getAttribute('id') === 'hint')[0].textContent, XSS);
  assert.equal(box.find((n) => /^cb-chip( |$)/.test(n.className)).length, 1); // collapsed: the newest only (the <ul> is cb-chips)
  const button = box.find((n) => n.tagName === 'BUTTON')[0];
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.match(button.textContent, /^Evidence 2$/);
  const open = doc.createElement('div');
  renderCaseBoard(open, board.intent, { doc, expanded: true });
  assert.equal(open.find((n) => /^cb-chip( |$)/.test(n.className)).length, 2); // two keys, so two chips
  assert.equal(open.find((n) => n.tagName === 'BUTTON')[0].getAttribute('aria-expanded'), 'true');
  assert.ok(text.includes('▶') && text.includes('○'), 'current and todo pips carry a shape, not only a colour');
});

test('callouts: a bold verb phrase and a one-line why; cause choices keep the director label; unknown events fall back to the object name', () => {
  assert.deepEqual(calloutFor({ event: 'PICK_UP_RECEIVER', target: 'telephone' }), { verb: 'Answer the telephone', why: 'He left you a warning' });
  assert.equal(tagLabel({ event: 'SELECT_SLIP', target: 'registration slip' }), 'Sign the slip · This starts your stay');
  assert.equal(tagLabel({ event: 'CHOOSE_CAUSE_FIRST_SLIP', label: 'The first slip', target: 'first slip' }), 'The first slip');
  assert.equal(tagLabel({ event: 'CHOOSE_REUSE_SLIP' }), 'Reuse this slip');
  assert.equal(tagLabel({ event: 'OTHER', target: 'bell' }), 'Bell');
  for (const [event, [, why]] of Object.entries({ SELECT_SLIP: 1 }).map(([k]) => [k, [0, calloutFor({ event: k }).why]])) assert.ok(why.split(' ').length <= 12, event);
  assert.equal(waitText('ringing'), 'Wait for the phone to ring');
  assert.equal(waitText('selected'), null, 'an outcome is not a wait');
});

test('createObjectTags: dim wait state with the reason, bright when ready, "why" only the first two appearances, Click/Tap by device', () => {
  const doc = fakeTagDoc();
  const THREE = { Vector3: class {}, Box3: class {} };
  const tags = createObjectTags({ doc, THREE, renderer: {}, layer: doc.layer, touch: true });
  const textOf = (event) => doc.layer.children.find((n) => n.attrs['data-event'] === event).findText();
  tags.update([{ event: 'PICK_UP_RECEIVER', target: 'telephone', enabled: false, wait: 'Wait for the phone to ring' }]);
  assert.deepEqual(textOf('PICK_UP_RECEIVER'), ['…', 'Wait for the phone to ring', '']);
  tags.update([{ event: 'PICK_UP_RECEIVER', target: 'telephone', enabled: true, wait: null }]);
  assert.deepEqual(textOf('PICK_UP_RECEIVER'), ['Tap', 'Answer the telephone', 'He left you a warning']);
  for (const round of [2, 3]) {
    tags.update([]);
    tags.update([{ event: 'PICK_UP_RECEIVER', target: 'telephone', enabled: true, wait: null }]);
    assert.equal(textOf('PICK_UP_RECEIVER')[2], round === 2 ? 'He left you a warning' : '', `appearance ${round}`);
  }
  tags.update([{ event: 'SELECT_SLIP', target: 'registration slip', enabled: false, reason: 'selected' }]);
  assert.ok(doc.layer.children.find((n) => n.attrs['data-event'] === 'PICK_UP_RECEIVER').classes.has('object-tag-off'), 'a tag with nothing to wait for goes away');
});

test('the board says Tap on touch screens and shows one wonder line instead of "Just happened"', () => {
  const touchBoard = createCaseBoard({ touch: true });
  touchBoard.handle({ type: 'state', state: 'CHECK_IN_READY', interactions: [{ event: 'SELECT_SLIP', enabled: true }] });
  assert.match(touchBoard.intent.instruction, /^Tap the registration slip/);
  assert.equal(tapWords('Click it', false), 'Click it');
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'CHECK_IN_READY', interactions: [] });
  assert.equal(board.intent.wonder, 'Why does he fear the bell?');
  assert.equal(board.intent.justHappened, '', 'the wonder replaces the "just happened" line');
  board.handle({ type: 'state', state: 'ARRIVAL', interactions: [] });
  assert.equal(board.intent.wonder, '');
  assert.ok(board.intent.justHappened);
  board.handle({ type: 'state', state: 'APPARITION_MANIFESTED', interactions: [] });
  assert.equal(board.intent.wonder, 'Two signatures. Who is the second guest?');
  board.handle({ type: 'story-event', name: 'APPARITION_INSPECTED', slip: 'S-2', receipt: 2 });
  assert.equal(board.intent.wonder, 'It has my name. How can a record walk?');
  board.handle({ type: 'state', state: 'CASE_COMPLETE', interactions: [] });
  assert.equal(board.intent.wonder, '', 'no wonder at the end');
  for (const text of Object.values({ a: 'Why does he fear the bell?', b: 'Was my signature even saved?', c: 'Saved… so why no bell?', d: 'Two signatures. Who is the second guest?', e: 'It has my name. How can a record walk?', f: 'How did one slip make a ghost?', g: 'Would the right slip stop it?', h: 'Will my choice hold?' })) {
    assert.ok(text.split(/\s+/).length <= 12);
  }
});


// --- the one primary instruction ----------------------------------------------------------------

const enabled = (...events) => events.map((event) => ({ event, enabled: true }));
const instructionFor = (state, interactions = [], extra = {}) => {
  const board = createCaseBoard();
  board.handle({ type: 'state', state, interactions });
  for (const m of extra.messages ?? []) board.handle(m);
  return board.intent.instruction;
};

test('each state tells the player exactly what to click, and intent.next is the same single line', () => {
  assert.equal(instructionFor('ARRIVAL', enabled('PICK_UP_RECEIVER')), 'Click the ringing telephone.');
  assert.equal(instructionFor('CHECK_IN_READY', enabled('SELECT_SLIP')), 'Click the registration slip to sign your name.');
  assert.match(instructionFor('RETRY_DECISION', enabled('CHOOSE_NEW_SLIP', 'CHOOSE_CARBON')), /^Lift the carbon paper to see whether your signature was saved/);
  assert.equal(instructionFor('APPARITION_MANIFESTED', enabled('INSPECT_APPARITION')), 'Look at the figure in the mirror.');
  assert.equal(instructionFor('BHOOT_VISION_READY', enabled('CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP')),
    'Compare the two slips in the guestbook, then click what created the second guest.');
  assert.equal(instructionFor('BHOOT_VISION_READY', enabled('ACTIVATE_LENS')), 'Raise the Bhoot Vision lens and inspect the highlighted objects.');
  assert.equal(instructionFor('ROOT_CAUSE_DISCOVERED', enabled('PROCEED_TO_REPAIR')), "Press 'Choose the repair' when you understand.");
  assert.equal(instructionFor('REPAIR_DECISION', enabled('CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP')), 'Predict: which slip stops a second guest? Click it.');
  assert.equal(instructionFor('SAFE_REPLAY_PENDING'), 'Watch: the same night, with your repair.');
  assert.equal(instructionFor('REPAIR_VERIFICATION_PENDING'), 'Watch: the same night, with your repair.');
  assert.equal(instructionFor('CASE_COMPLETE'), 'Read the case report.');
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'ARRIVAL', interactions: enabled('PICK_UP_RECEIVER') });
  assert.equal(board.intent.next, board.intent.instruction);
});

test('without the player-paced events the lines stay honest (no click on a telephone nobody can click)', () => {
  assert.equal(instructionFor('ARRIVAL', []), 'Look at the desk.');
  assert.equal(instructionFor('ROOT_CAUSE_DISCOVERED', []), 'Read the labels.');
  assert.equal(instructionFor('REALITY_REVEAL', []), 'Read the labels.');
});

test('a key clue line waits for "Got it", and the vision waiting flag switches the reveal instruction', () => {
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'WARNING', interactions: [] });
  board.handle({ type: 'line', id: 'N-01', needsAck: true });
  assert.equal(board.intent.instruction, 'Read the note, then press Got it.');
  board.acknowledged();
  assert.notEqual(board.intent.instruction, 'Read the note, then press Got it.');
  board.handle({ type: 'line', id: 'N-01', needsAck: true });
  board.handle({ type: 'line', id: 'D-02' }); // a plain line replaces it
  assert.notEqual(board.intent.instruction, 'Read the note, then press Got it.');
  board.handle({ type: 'state', state: 'REALITY_REVEAL', interactions: [] });
  assert.equal(board.intent.instruction, 'Read the labels.');
  board.setVisionWaiting(true);
  assert.equal(board.intent.instruction, 'Click each highlighted object to inspect it.');
  assert.equal(primaryInstruction('NOPE'), '');
});

test('APPARITION_INSPECTED adds one chip with the real slip and entry; ROOT_CAUSE_ACKNOWLEDGED adds none', () => {
  const board = createCaseBoard();
  board.handle({ type: 'state', state: 'APPARITION_MANIFESTED', interactions: [] });
  board.handle({ type: 'story-event', name: 'APPARITION_INSPECTED', slip: 'S-2', receipt: 7 });
  assert.equal(board.intent.chips.at(-1).text, 'The second guest has a record: slip S-2 · entry #7');
  board.handle({ type: 'story-event', name: 'APPARITION_INSPECTED' }); // no payload: no chip
  board.handle({ type: 'story-event', name: 'ROOT_CAUSE_ACKNOWLEDGED' });
  board.handle({ type: 'story-event', name: 'RECEIVER_LIFTED' });
  assert.equal(board.intent.chips.length, 1);
});

function fakeTagDoc() {
  const make = (tag) => {
    const node = {
      tag, attrs: {}, children: [], classes: new Set(), hidden: false, style: {}, offsetWidth: 100, _text: '',
      set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); },
      get className() { return [...this.classes].join(' '); },
      set textContent(v) { this._text = String(v); },
      get textContent() { return this._text; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(c) { this.children.push(c); return c; },
      classList: null,
      findText() { return this.children[0].children.map((c) => c._text); },
    };
    node.classList = {
      add: (c) => node.classes.add(c), remove: (c) => node.classes.delete(c),
      toggle: (c, on) => (on ? node.classes.add(c) : node.classes.delete(c)),
    };
    return node;
  };
  const doc = { createElement: make, createTextNode: (t) => ({ _text: t }), getElementById: () => null };
  doc.layer = make('div');
  return doc;
}
