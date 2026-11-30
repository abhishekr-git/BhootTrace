// Fallback_Scene tests (task 9.4): the labelled 2D desk driven by a real Story_Director
// over the fake Desk_Server. Requirements 2.5, 28.11, 41.1, 41.2, 41.3, 42.5.
//
// A minimal fake DOM (reading or writing innerHTML throws) stands in for the page; the
// fallback-desk template is rebuilt from the ids the module binds to, and a check below
// ties those ids to the real <template id="fallback-desk"> in index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClock, createFakeApi, flush, runPath } from './support.mjs';
import { HOST_EVENTS, PLAYER_EVENTS, createStoryDirector } from '../static/story-director.js';
import { SCRIPT_LINES, T14_LABELS } from '../static/story-data.js';
import { MEDIUM_CUES } from '../static/dialogue.js';
import {
  FALLBACK_LABEL, PRESENTATION_HOLD_MS, SCENE_CSS_HREF, STYLESHEET_ID, TEMPLATE_IDS, mountFallbackScene,
} from '../static/fallback-scene.js';

const RAW_GUEST = '  Asha Verma  ';
const GUEST = 'Asha Verma';

// ---------------------------------------------------------------- a tiny DOM

function createFakeDocument() {
  class FakeText {
    constructor(text) { this.nodeType = 3; this.data = String(text); this.parentElement = null; }
    get textContent() { return this.data; }
    get childNodes() { return []; }
    cloneNode() { return new FakeText(this.data); }
  }
  class FakeElement {
    constructor(tag) {
      Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentElement: null, isFragment: false });
      Object.assign(this, { attributes: new Map(), listeners: new Map(), hidden: false, disabled: false, value: '' });
      const classes = () => (this.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
      const write = (list) => this.setAttribute('class', [...new Set(list)].join(' '));
      this.classList = {
        add: (...names) => write([...classes(), ...names]),
        remove: (...names) => write(classes().filter((name) => !names.includes(name))),
        contains: (name) => classes().includes(name),
      };
    }
    get className() { return this.getAttribute('class') ?? ''; }
    set className(value) { this.setAttribute('class', value); }
    get id() { return this.getAttribute('id') ?? ''; }
    set id(value) { this.setAttribute('id', value); }
    get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
    get textContent() { return this.childNodes.map((node) => node.textContent).join(''); }
    set textContent(value) {
      for (const child of [...this.childNodes]) this.removeChild(child);
      if (String(value) !== '') this.appendChild(new FakeText(value));
    }
    get innerHTML() { throw new Error('innerHTML was read'); }
    set innerHTML(_value) { throw new Error('innerHTML was written'); }
    set outerHTML(_value) { throw new Error('outerHTML was written'); }
    insertAdjacentHTML() { throw new Error('insertAdjacentHTML was called'); }
    appendChild(child) {
      if (child.isFragment) {
        for (const node of [...child.childNodes]) this.appendChild(node);
        return child;
      }
      child.parentElement?.removeChild(child);
      this.childNodes.push(child);
      child.parentElement = this;
      return child;
    }
    removeChild(child) {
      this.childNodes.splice(this.childNodes.indexOf(child), 1);
      child.parentElement = null;
      return child;
    }
    remove() { this.parentElement?.removeChild(this); }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(name); }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn)); }
    click() { if (!this.disabled) for (const fn of this.listeners.get('click') ?? []) fn({ type: 'click', target: this }); }
    cloneNode(deep = false) {
      const copy = new FakeElement(this.tagName);
      copy.isFragment = this.isFragment;
      for (const [name, value] of this.attributes) copy.attributes.set(name, value);
      Object.assign(copy, { hidden: this.hidden, disabled: this.disabled, value: this.value });
      if (deep) for (const node of this.childNodes) copy.appendChild(node.cloneNode(true));
      return copy;
    }
    *walk() {
      for (const node of this.children) {
        yield node;
        yield* node.walk();
      }
    }
    querySelector(selector) {
      const [, sigil, name] = /^([#.])([\w-]+)$/.exec(selector) ?? [];
      if (!sigil) throw new Error(`the fake querySelector does not support ${selector}`);
      for (const node of this.walk()) if (sigil === '#' ? node.id === name : node.classList.contains(name)) return node;
      return null;
    }
  }
  const documentElement = new FakeElement('html');
  const head = documentElement.appendChild(new FakeElement('head'));
  const body = documentElement.appendChild(new FakeElement('body'));
  return {
    documentElement, head, body,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => new FakeText(text),
    getElementById(id) {
      for (const node of documentElement.walk()) if (node.id === id) return node;
      return null;
    },
  };
}

function h(doc, tag, { text, hidden, ...attrs } = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.hidden = Boolean(hidden);
  if (text != null) node.textContent = text;
  for (const child of children) node.appendChild(child);
  return node;
}

/** The old 2D desk, reduced to the elements, ids and texts fallback-scene.js uses. */
function deskFragment(doc) {
  const button = (id, text, attrs = {}) => h(doc, 'button', { id, type: 'button', text, ...attrs });
  const section = (id, ...children) => h(doc, 'section', { id, class: 'scene-section', hidden: true }, ...children);
  const fragment = doc.createElement('#document-fragment');
  fragment.isFragment = true;
  fragment.appendChild(h(doc, 'div', { class: 'house' },
    h(doc, 'div', { class: 'atmosphere', 'aria-hidden': 'true' }),
    h(doc, 'main', { class: 'desk-scene', 'data-state': 'arrival' },
      h(doc, 'p', { id: 'setting', text: '31 October. A guesthouse in Kerala. The last ferry has gone.' }),
      h(doc, 'section', { id: 'arrival', class: 'scene-section' },
        h(doc, 'div', { class: 'slip' },
          h(doc, 'p', { class: 'slip-label', text: 'Slip K-07' }),
          h(doc, 'div', { class: 'signature-line' },
            h(doc, 'label', { for: 'guest-name', text: 'Your name' }), h(doc, 'input', { id: 'guest-name', type: 'text' }))),
        h(doc, 'div', { class: 'bell-station' },
          h(doc, 'button', { id: 'bell', class: 'bell-button', type: 'button', 'aria-label': 'Ring the bell to check in' },
            h(doc, 'svg'), h(doc, 'span', { class: 'control-caption', text: 'Ring the bell to check in' })),
          button('check-in', 'Check in'))),
      h(doc, 'div', { id: 'guestbook', class: 'guestbook' },
        h(doc, 'div', { class: 'guestbook-page' },
          h(doc, 'p', { class: 'register-head', text: 'Register — 31 October' }),
          section('carbon',
            h(doc, 'div', { class: 'carbon-sheet' }, button('carbon-corner', 'Lift carbon copy'), h(doc, 'div', { id: 'carbon-rows' })),
            button('continue', 'Continue', { hidden: true }), h(doc, 'p', { id: 'explanation' })),
          h(doc, 'div', { class: 'carbon-paper', 'aria-hidden': 'true' }))),
      section('silence',
        h(doc, 'svg', { class: 'bell bell--still' }),
        h(doc, 'p', { id: 'bell-caption', class: 'caption', text: 'The bell did not ring.' }),
        h(doc, 'p', { id: 'silence-text', text: 'No confirmation received.' }),
        button('lift-carbon', 'Lift carbon copy', { class: 'choice' }),
        button('fresh-slip', 'Sign a fresh slip for the same stay', { class: 'choice' })),
      section('read-failure', h(doc, 'p', { text: 'The carbon copy could not be read.' }), button('read-again', 'Try reading again')),
      section('http-error', h(doc, 'p', { id: 'http-status' }), button('http-retry', 'Try again')),
      section('keys', h(doc, 'div', { id: 'key-list' }), h(doc, 'p', { id: 'whisper', class: 'caption' }), button('keys-lift', 'Lift carbon copy')),
      h(doc, 'div', { class: 'desk-props', 'aria-hidden': 'true' }))));
  return fragment;
}

/** The parts of index.html the Fallback_Scene meets: the name field, #fallback-root and the template. */
function createShell() {
  const doc = createFakeDocument();
  doc.body.setAttribute('data-phase', 'identity');
  const guestInput = h(doc, 'input', { id: 'guest-name-input', type: 'text' });
  guestInput.value = 'Kiro';
  const label = h(doc, 'p', { id: 'fallback-label', class: 'fallback-label', text: FALLBACK_LABEL });
  const root = h(doc, 'div', { id: 'fallback-root', class: 'fallback-root', hidden: true }, label);
  const template = h(doc, 'template', { id: 'fallback-desk' });
  template.content = deskFragment(doc);
  doc.body.appendChild(h(doc, 'main', { id: 'main' }, h(doc, 'div', { id: 'name-field' }, guestInput), root));
  doc.body.appendChild(template);
  return { doc, root, label, template, guestInput };
}

const deskText = (root) => root.textContent.replace(FALLBACK_LABEL, '');
const CLAIMS_3D = /3D|three[- ]?dimensional/i;

function readRows(doc) {
  return doc.getElementById('carbon-rows').children.filter((row) => row.classList.contains('carbon-row')).map((row) => ({
    slip: row.getAttribute('data-slip'), receipt: Number(row.getAttribute('data-receipt')),
    saved_at: row.getAttribute('data-saved-at'), text: row.textContent,
  }));
}

function assertRowsMatch(rows, stored, guest, when) {
  assert.deepEqual(rows.map(({ slip, receipt, saved_at }) => ({ slip, receipt, saved_at })),
    stored.map(({ slip, receipt, saved_at }) => ({ slip, receipt, saved_at })), `${when}: carbon rows equal the stored Entries`);
  for (const [i, row] of rows.entries()) {
    for (const part of [`Slip ${stored[i].slip}`, `Entry ${stored[i].receipt}`, guest]) {
      assert.ok(row.text.includes(part), `${when}: row ${i} shows ${part}`);
    }
  }
}

/** "Slip S-1, entry 2, event 5" for a T-14 source Event, from the stored Event alone. */
function eventValues(event) {
  return [`Slip ${event.slip}`, Number.isInteger(event.receipt) ? `entry ${event.receipt}` : null, `event ${event.id}`]
    .filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- tests

test('the fallback-desk template in index.html holds every id the Fallback_Scene binds to', async () => {
  const html = (await readFile(new URL('../static/index.html', import.meta.url), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
  const start = html.indexOf('<template id="fallback-desk">');
  const template = html.slice(start, html.indexOf('</template>', start));
  assert.ok(start >= 0 && template.length > 0, 'the template exists');
  const missing = TEMPLATE_IDS.filter((id) => !template.includes(`id="${id}"`));
  assert.deepEqual(missing, []);
  assert.ok(template.includes('class="desk-scene"') && template.includes('class="slip-label"'));
  assert.ok(html.includes(`<p id="fallback-label" class="fallback-label">${FALLBACK_LABEL}</p>`), 'index.html carries the same label');
});

test('mount shows the label and scene.css, keeps one name field, blanks the Slip_Id; dispose undoes it', () => {
  const { doc, root, label, template, guestInput } = createShell();
  const clock = createClock();
  const dispatched = [];
  assert.equal(doc.getElementById('bell'), null, 'the template is inert before mount');

  const fallback = mountFallbackScene({ doc, root, template, clock, dispatch: (event) => { dispatched.push(event); return { accepted: true }; } });
  assert.equal(root.hidden, false);
  assert.equal(label.hidden, false);
  assert.equal(label.textContent, FALLBACK_LABEL);
  assert.equal(root.children[0], label, 'the label comes before the 2D desk');
  assert.equal(doc.body.getAttribute('data-phase'), 'fallback');
  const link = doc.getElementById(STYLESHEET_ID);
  assert.equal(link?.parentElement, doc.head);
  assert.deepEqual([link.getAttribute('rel'), link.getAttribute('href')], ['stylesheet', SCENE_CSS_HREF]);

  assert.equal(doc.getElementById('guest-name'), null, "the template's own name field is gone");
  assert.equal(doc.getElementById('guest-name-input'), guestInput);
  const text = deskText(root);
  assert.ok(!text.includes('K-07') && !text.includes('31 October. A guesthouse'), 'no hard-coded Slip_Id or old narration');
  assert.equal(root.querySelector('.slip-label').textContent, 'Slip');
  for (const node of root.children.slice(1)) assert.equal(node.getAttribute('aria-hidden'), 'true');
  const bell = doc.getElementById('bell');
  assert.equal(bell.getAttribute('tabindex'), '-1');

  // A desk control sends its event only while the director offers it enabled.
  bell.disabled = false; // even a stale enabled button does nothing until offered
  bell.click();
  assert.deepEqual(dispatched, []);
  fallback.handle({ type: 'state', state: 'CHECK_IN_READY', interactions: [{ event: 'SELECT_SLIP', label: 'Select the registration slip', enabled: true }] });
  assert.equal(bell.disabled, false);
  assert.equal(doc.getElementById('fresh-slip').hidden, true, 'a choice not offered is hidden');
  guestInput.value = 'Meera';
  bell.click();
  assert.deepEqual(dispatched, [{ type: 'SELECT_SLIP', guest: 'Meera' }]);

  // A presentation is reported done after the hold, through the same dispatch.
  fallback.handle({ type: 'presentation', phase: 'start', name: 'signing', state: 'CHECK_IN_PENDING' });
  clock.advance(PRESENTATION_HOLD_MS);
  assert.deepEqual(dispatched.at(-1), { type: 'ANIMATION_DONE', name: 'signing' });
  fallback.handle({ type: 'presentation', phase: 'start', name: 'signing', state: 'CHECK_IN_PENDING' });

  fallback.dispose();
  assert.equal(clock.pending(), 0, 'no hold left after dispose');
  assert.equal(doc.getElementById(STYLESHEET_ID), null);
  assert.equal(doc.getElementById('bell'), null);
  assert.equal(root.hidden, true);
  assert.equal(doc.body.getAttribute('data-phase'), 'identity');
  fallback.handle({ type: 'state', state: 'READY', interactions: [] });
});

test('branch 4A completes in the Fallback_Scene with the same requests, real carbon rows and the T-14 sequence', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const { doc, root, label, template, guestInput } = createShell();
  guestInput.value = RAW_GUEST;
  const fromFallback = [];
  const fallback = mountFallbackScene({
    doc, root, template, clock,
    dispatch: (event) => {
      fromFallback.push(event);
      return director.dispatch(event);
    },
  });
  director.on(fallback.handle);
  const snaps = [];
  let rowsAtDuplicate = null;
  director.on((message) => {
    snaps.push({ message, text: deskText(root), shown: !root.hidden && !label.hidden && label.textContent === FALLBACK_LABEL });
    if (message.type === 'story-event' && message.name === 'DUPLICATE_RECORD_CONFIRMED') {
      rowsAtDuplicate = { rows: readRows(doc), stored: fake.entries(message.page) };
    }
  });
  // The fallback reports every presentation itself, so runPath sends no handshake.
  const run = (choices, stopAt) => runPath(director, choices, { clock, handshake: [], stopAt: [...stopAt, 'ERROR_RECOVERY'] });

  let result = await run([{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER'], ['CHECK_IN_READY']);
  assert.equal(result.final, 'CHECK_IN_READY', result.states.join(' -> '));
  await flush();
  const bell = doc.getElementById('bell');
  assert.equal(bell.disabled, false, 'the bell is enabled once the Slip_Id is issued');
  bell.click(); // the 2D bell sends SELECT_SLIP with the shared name field
  assert.equal(director.state, 'CHECK_IN_PENDING');

  result = await run([], ['RETRY_DECISION']);
  assert.equal(result.final, 'RETRY_DECISION', result.states.join(' -> '));
  const freshSlip = doc.getElementById('fresh-slip');
  assert.equal(freshSlip.textContent, SCRIPT_LINES['T-09'].text);
  freshSlip.click();
  assert.equal(director.state, 'UNSAFE_RETRY_PENDING');

  result = await run(['ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'], ['CASE_COMPLETE']);
  assert.equal(result.final, 'CASE_COMPLETE', result.states.join(' -> '));
  const context = director.context;

  // The label is shown with every 2D frame, and no fallback text claims 3D.
  assert.ok(snaps.every((snap) => snap.shown), 'the label stays visible');
  assert.deepEqual(snaps.filter((snap) => CLAIMS_3D.test(snap.text)).map((snap) => snap.text), []);
  const firstSlip = snaps.findIndex((snap) => snap.message.type === 'slip');
  assert.ok(snaps.slice(0, firstSlip).every((snap) => !/K-07|S-\d/.test(snap.text)), 'no Slip_Id before the Slip_Issuer returned it');

  // Requests: only the director's, the same as a run without the Fallback_Scene.
  const sent = director.records.filter((item) => item.type === 'request' && item.phase === 'sent');
  assert.equal(fake.calls.length, sent.length, 'every api call is a director request');
  const allowed = new Set([...HOST_EVENTS, ...PLAYER_EVENTS]);
  assert.deepEqual(fromFallback.filter((event) => !allowed.has(event.type)), []);
  assert.ok(fromFallback.some((event) => event.type === 'ANIMATION_DONE'));
  assert.deepEqual(fromFallback.filter((event) => event.type !== 'ANIMATION_DONE'),
    [{ type: 'SELECT_SLIP', guest: RAW_GUEST }, { type: 'CHOOSE_NEW_SLIP' }]);
  assert.equal(fake.calls.find((call) => call.method === 'checkIn').arg.guest, GUEST);

  const controlClock = createClock();
  const control = createFakeApi({ clock: controlClock });
  const plain = createStoryDirector({ api: control.api, clock: controlClock });
  const plainRun = await runPath(plain, [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER',
    { type: 'SELECT_SLIP', guest: RAW_GUEST }, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  { clock: controlClock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
  assert.equal(plainRun.final, 'CASE_COMPLETE');
  const requests = (calls) => calls.map(({ method, arg }) => [method, arg]);
  assert.deepEqual(requests(fake.calls), requests(control.calls), 'same requests as the run without the Fallback_Scene');

  // Carbon rows equal the Desk_Server's stored Entries, at the duplicate and at the end.
  const page = context.duplicate.page;
  assert.ok(rowsAtDuplicate, 'DUPLICATE_RECORD_CONFIRMED was drawn');
  assert.equal(rowsAtDuplicate.rows.length, 2);
  assertRowsMatch(rowsAtDuplicate.rows, rowsAtDuplicate.stored, GUEST, 'at DUPLICATE_RECORD_CONFIRMED');
  assertRowsMatch(readRows(doc), fake.entries(page), GUEST, 'at CASE_COMPLETE');
  assert.equal(doc.getElementById('carbon').hidden, false);

  // Bhoot Vision: the six T-14 labels in order, each with its stored source values.
  const events = fake.events(page);
  const [slip1, slip2] = context.duplicate.slips;
  const find = (kind, slip) => events.find((event) => event.kind === kind && event.slip === slip);
  const received1 = find('check-in-received', slip1);
  const withheld = events.find((event) => event.kind === 'reply-withheld' && event.request_ref === received1.id);
  const stored = fake.entries(page);
  const expected = [
    eventValues(received1), eventValues(find('entry-created', slip1)), eventValues(withheld),
    eventValues(find('check-in-received', slip2)), eventValues(find('entry-created', slip2)),
    `Slip ${stored[0].slip}, entry ${stored[0].receipt} and Slip ${stored[1].slip}, entry ${stored[1].receipt}`,
  ];
  const items = root.querySelector('.fallback-evidence').children;
  assert.deepEqual(items.map((item) => item.getAttribute('data-t14-index')), ['0', '1', '2', '3', '4', '5']);
  for (const [i, item] of items.entries()) {
    assert.ok(item.textContent.includes(T14_LABELS[i]), `item ${i} names ${T14_LABELS[i]}`);
    assert.ok(item.textContent.includes(expected[i]), `item ${i} shows ${expected[i]}: ${item.textContent}`);
  }
  const evidenceText = root.querySelector('.fallback-evidence').textContent;
  const at = T14_LABELS.map((labelText) => evidenceText.indexOf(labelText));
  assert.deepEqual(at, [...at].sort((a, b) => a - b), 'labels appear in T-14 order');

  // Same Script_Lines: on-screen and in-world lines are written on the desk; Spoken_Lines are not.
  const inWorld = new Set(Object.entries(MEDIUM_CUES).filter(([, cue]) => cue.inWorld).map(([medium]) => medium));
  const drawn = new Set();
  for (const { message, text } of snaps.filter((snap) => snap.message.type === 'line')) {
    const line = SCRIPT_LINES[message.id];
    if (line.kind !== 'Investigator' || inWorld.has(message.medium)) {
      assert.ok(line.parts.every((part) => text.includes(part)), `${message.id} is written on the desk`);
      drawn.add(message.id);
    } else {
      assert.ok(!text.includes(line.text), `${message.id} is a Spoken_Line, Subtitles only`);
    }
  }
  for (const id of ['T-05', 'T-07', 'T-08', 'D-03', 'T-11', 'D-05', 'D-06', 'D-07', 'D-08', 'D-10', 'T-17', 'T-18', 'T-01', 'T-19', 'T-20']) {
    assert.ok(drawn.has(id), `${id} was drawn`);
  }
  const ready = snaps.find((snap) => snap.message.type === 'state' && snap.message.state === 'CHECK_IN_READY');
  assert.ok(ready.text.includes(SCRIPT_LINES['T-06'].text), 'the desk card T-06');

  // The ending: one Room_Token with the Original_Receipt, the verified counts, CASE SOLVED.
  const final = deskText(root);
  assert.ok(final.includes(`Room key · Slip ${context.replay.slip}, entry ${context.replay.receipt}`), final);
  assert.deepEqual(fake.entries(context.replay.page).map((entry) => entry.receipt), [context.replay.receipt]);
  assert.ok(final.includes('Repair verified by the guesthouse server'));
  assert.ok(final.includes(SCRIPT_LINES['T-19'].text) && final.includes(SCRIPT_LINES['T-20'].text));
  assert.equal(root.querySelector('.desk-scene').getAttribute('data-story-state'), 'CASE_COMPLETE');
  fallback.dispose();
});
