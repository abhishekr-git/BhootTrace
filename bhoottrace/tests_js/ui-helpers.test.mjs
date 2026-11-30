// Unit tests for the shared UI helpers (task 7.5; Requirements 2.2, 40.2, 44.1).
// Node has no DOM, so the tests use a few fake elements. A fake element throws
// if anything writes HTML into it, so a passing test also shows the helper
// rendered values as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as director from '../static/story-director.js';
import {
  DEFAULT_GUEST, GUEST_MAX_CHARS, REDUCED_MOTION_QUERY,
  createAnnouncer, el, firstEnabledControl, focusFirstControl, normaliseGuest,
  prefersReducedMotion, setText,
} from '../static/ui-helpers.js';

const XSS = '<img src=x onerror=alert(1)>';

// --- fakes -------------------------------------------------------------------

function textNode(text) {
  return { nodeType: 3, textContent: String(text), parentElement: null };
}

class FakeElement {
  constructor(tagName) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.type = '';
    this.parentElement = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.textWrites = []; // every value written to textContent, in order
    this.focused = false;
  }
  get textContent() { return this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(value) {
    this.textWrites.push(value);
    this.childNodes = value === '' ? [] : [textNode(value)];
  }
  set innerHTML(_value) { throw new Error('innerHTML was written'); }
  set outerHTML(_value) { throw new Error('outerHTML was written'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML was called'); }
  appendChild(child) {
    child.parentElement = this;
    this.childNodes.push(child);
    return child;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  focus() { this.focused = true; }
  // Descendants in document order whose tag is one of a comma-separated tag list.
  querySelectorAll(selector) {
    const tags = selector.split(',').map((part) => part.trim().toUpperCase());
    const found = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (tags.includes(child.tagName)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}

function fakeDocument() {
  const doc = {
    created: 0,
    createElement(tag) { doc.created += 1; return new FakeElement(tag); },
    createTextNode: textNode,
  };
  return doc;
}

function control(tag, props = {}) {
  return Object.assign(new FakeElement(tag), props);
}

function fakeRaf() {
  const pending = [];
  const raf = (callback) => { pending.push(callback); };
  raf.runFrame = () => { for (const callback of pending.splice(0)) callback(); };
  raf.pending = pending;
  return raf;
}

// --- Guest_Name normalisation (Requirement 2.2) --------------------------------

test('normaliseGuest is the Story_Director implementation, not a copy', () => {
  assert.equal(normaliseGuest, director.normaliseGuest);
  assert.equal(DEFAULT_GUEST, 'Kiro');
  assert.equal(GUEST_MAX_CHARS, 80);
});

test('normaliseGuest trims, keeps at most 80 characters and defaults to Kiro', () => {
  assert.equal(normaliseGuest('  Asha \t\n'), 'Asha');
  for (const blank of ['', '   ', '\n\t', null, undefined]) assert.equal(normaliseGuest(blank), 'Kiro');
  assert.equal(normaliseGuest('x'.repeat(80)), 'x'.repeat(80));
  assert.equal(normaliseGuest('x'.repeat(81)), 'x'.repeat(80));
  // 80 characters, counted as code points: an emoji is kept whole.
  const emoji = normaliseGuest('\u{1F47B}'.repeat(81));
  assert.equal(Array.from(emoji).length, 80);
  assert.equal(emoji, '\u{1F47B}'.repeat(80));
});

test('a name that looks like HTML stays literal text (Requirement 44.1)', () => {
  const name = normaliseGuest(`  ${XSS}  `);
  assert.equal(name, XSS);

  const doc = fakeDocument();
  const node = doc.createElement('span');
  setText(node, name);
  assert.equal(node.textContent, XSS);
  assert.deepEqual(node.childNodes.map((child) => child.nodeType), [3]); // one text node
  assert.equal(doc.created, 1); // no <img> element was made

  const built = el('span', { className: 'row-name', text: name, doc });
  assert.equal(built.textContent, XSS);
  assert.ok(built.childNodes.every((child) => child.nodeType === 3));
  assert.equal(doc.created, 2);
});

// --- textContent-only setters (Requirement 44.1) ---------------------------------

test('setText writes plain text and shows nothing for null or undefined', () => {
  const node = new FakeElement('p');
  assert.equal(setText(node, 7), node);
  assert.equal(node.textContent, '7');
  setText(node, null);
  assert.equal(node.textContent, '');
  setText(node, undefined);
  assert.equal(node.textContent, '');
});

test('el builds class, attributes, text and text-node children without HTML', () => {
  const doc = fakeDocument();
  const sep = el('span', { className: 'row-sep', text: '\u00b7', attrs: { 'aria-hidden': 'true' }, doc });
  const row = el('div', {
    className: 'row-ref',
    attrs: { 'data-saved-at': '2026-11-29T10:00:00', hidden: false, title: null, 'data-new': true },
    children: ['Slip S-1', sep, `Entry ${XSS}`],
    doc,
  });
  assert.equal(row.tagName, 'DIV');
  assert.equal(row.className, 'row-ref');
  assert.equal(row.getAttribute('data-saved-at'), '2026-11-29T10:00:00');
  assert.equal(row.getAttribute('data-new'), '');
  assert.equal(row.getAttribute('hidden'), null);
  assert.equal(row.getAttribute('title'), null);
  assert.equal(sep.getAttribute('aria-hidden'), 'true');
  assert.deepEqual(row.childNodes.map((child) => child.nodeType), [3, 1, 3]);
  assert.equal(row.textContent, `Slip S-1\u00b7Entry ${XSS}`);
});

test('el refuses event-handler and srcdoc attributes', () => {
  const doc = fakeDocument();
  for (const name of ['onerror', 'OnClick', 'srcdoc']) {
    assert.throws(() => el('img', { attrs: { [name]: 'alert(1)' }, doc }), /refusing/);
  }
});

test('ui-helpers.js contains no HTML sink', async () => {
  const source = await readFile(new URL('../static/ui-helpers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/);
});

// --- Live region announcer ---------------------------------------------------------

test('announcer clears the region, then sets the text on the next frame', () => {
  const live = new FakeElement('div');
  const raf = fakeRaf();
  const announce = createAnnouncer(live, { raf });

  announce('No confirmation received.');
  assert.equal(live.textContent, '');
  assert.equal(raf.pending.length, 1);
  raf.runFrame();
  assert.equal(live.textContent, 'No confirmation received.');

  // The same message again is cleared first, so it is announced again.
  announce('No confirmation received.');
  assert.equal(live.textContent, '');
  raf.runFrame();
  assert.deepEqual(live.textWrites, [
    '', 'No confirmation received.', '', 'No confirmation received.',
  ]);
});

test('announcer sets only the later of two messages in one frame, as text', () => {
  const live = new FakeElement('div');
  const raf = fakeRaf();
  const announce = createAnnouncer(live, { raf });
  announce('first');
  announce(XSS);
  raf.runFrame();
  assert.deepEqual(live.textWrites, ['', '', XSS]);
  assert.deepEqual(live.childNodes.map((child) => child.nodeType), [3]);
});

test('announcer without a frame callback sets at once, and ignores a missing region', () => {
  const live = new FakeElement('div');
  createAnnouncer(live, { raf: null })('2 entries found.');
  assert.deepEqual(live.textWrites, ['', '2 entries found.']);
  // Node has no requestAnimationFrame, so the default also sets at once.
  const other = new FakeElement('div');
  createAnnouncer(other)('ready');
  assert.deepEqual(other.textWrites, ['', 'ready']);
  assert.doesNotThrow(() => createAnnouncer(null)('nothing to write to'));
});

// --- Focus on the first enabled control (Requirement 40.2) ------------------------

test('focusFirstControl skips hidden, disabled and hidden-input controls', () => {
  const section = new FakeElement('section');
  const hiddenWrap = new FakeElement('div');
  hiddenWrap.hidden = true;
  const controls = {
    hidden: control('button', { hidden: true }),
    disabled: control('button', { disabled: true }),
    hiddenInput: control('input', { type: 'hidden' }),
    insideHidden: control('button'),
    target: control('input', { type: 'text' }),
    later: control('button'),
  };
  section.appendChild(controls.hidden);
  section.appendChild(controls.disabled);
  section.appendChild(controls.hiddenInput);
  section.appendChild(hiddenWrap);
  hiddenWrap.appendChild(controls.insideHidden);
  section.appendChild(controls.target);
  section.appendChild(controls.later);

  assert.equal(firstEnabledControl(section), controls.target);
  assert.equal(focusFirstControl(section), controls.target);
  const focused = Object.entries(controls).filter(([, item]) => item.focused).map(([name]) => name);
  assert.deepEqual(focused, ['target']);
});

test('focusFirstControl returns null and focuses nothing when no control is enabled', () => {
  const section = new FakeElement('section');
  const off = control('button', { disabled: true });
  section.appendChild(off);
  assert.equal(focusFirstControl(section), null);
  assert.equal(off.focused, false);
  assert.equal(focusFirstControl(null), null);
});

test('focusFirstControl honours a custom selector', () => {
  const section = new FakeElement('section');
  const field = control('input', { type: 'text' });
  const button = control('button');
  section.appendChild(field);
  section.appendChild(button);
  assert.equal(focusFirstControl(section, { selector: 'button' }), button);
  assert.equal(field.focused, false);
});

// --- Reduced_Motion ------------------------------------------------------------------

test('Reduced_Motion is on when the in-app setting or the system preference asks', () => {
  const queries = [];
  const media = (matches) => (query) => { queries.push(query); return { matches }; };
  const cases = [
    [false, false, false],
    [false, true, true],
    [true, false, true],
    [true, true, true],
  ];
  for (const [setting, system, expected] of cases) {
    assert.equal(prefersReducedMotion({ setting, matchMedia: media(system) }), expected, `${setting}/${system}`);
  }
  assert.ok(queries.length > 0);
  assert.ok(queries.every((query) => query === REDUCED_MOTION_QUERY));
  assert.equal(REDUCED_MOTION_QUERY, '(prefers-reduced-motion: reduce)');
});

test('Reduced_Motion treats a missing or failing matchMedia as no system request', () => {
  assert.equal(prefersReducedMotion({ matchMedia: null }), false);
  assert.equal(prefersReducedMotion({ matchMedia: () => null }), false);
  assert.equal(prefersReducedMotion({ matchMedia: () => { throw new Error('no media'); } }), false);
  assert.equal(prefersReducedMotion({ setting: true, matchMedia: null }), true);
  // Node has no global matchMedia, so the defaults read only the setting.
  assert.equal(prefersReducedMotion(), false);
  assert.equal(prefersReducedMotion({ setting: true }), true);
});
