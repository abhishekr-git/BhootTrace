// result-sheet.js: the YOUR REPAIR figures as a large card on touch and narrow screens (mobile pass 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RESULT_EVENT, SHEET_ID, createResultSheet, splitFigure, wantsResultSheet } from '../static/result-sheet.js';

// A very small DOM: enough for the sheet (createElement, append, remove, set/removeProperty, listeners).
function fakeDoc() {
  const listeners = {};
  const make = (tag) => {
    const el = {
      tag, children: [], attrs: {}, props: {}, className: '', textContent: '', parent: null, listeners: {},
      style: { setProperty: (k, v) => { el.props[k] = v; }, removeProperty: (k) => { delete el.props[k]; } },
      setAttribute(k, v) { el.attrs[k] = v; }, getAttribute(k) { return el.attrs[k]; },
      append(...nodes) { for (const n of nodes) { n.parent = el; el.children.push(n); } },
      addEventListener(type, fn) { (el.listeners[type] ??= []).push(fn); },
      remove() { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); el.parent = null; },
      click() { for (const fn of el.listeners.click ?? []) fn({ stopPropagation() {} }); },
      find(cls) { const out = []; const walk = (n) => { if (n.className === cls) out.push(n); n.children.forEach(walk); }; walk(el); return out; },
    };
    return el;
  };
  const doc = {
    body: make('body'), createElement: make, querySelector: () => null,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); },
    key(k) { for (const fn of listeners.keydown ?? []) fn({ key: k }); },
  };
  return doc;
}
const fakeWin = (matches) => {
  const handlers = {};
  return {
    innerHeight: 800, matchMedia: (q) => ({ matches: matches.includes(q) }),
    addEventListener(t, fn) { (handlers[t] ??= []).push(fn); }, removeEventListener(t, fn) { handlers[t] = (handlers[t] ?? []).filter((f) => f !== fn); },
    emit(t, detail) { for (const fn of handlers[t] ?? []) fn({ detail }); },
  };
};
const DETAIL = { attempts: '2 attempts', operations: '1 operation', records: '1 record' };

test('splitFigure turns "2 attempts" into a big figure and a word, and keeps anything else whole', () => {
  assert.deepEqual(splitFigure('2 attempts'), { figure: '2', word: 'attempts' });
  assert.deepEqual(splitFigure('1 operation'), { figure: '1', word: 'operation' });
  assert.deepEqual(splitFigure('12 records'), { figure: '12', word: 'records' });
  assert.deepEqual(splitFigure('none'), { figure: 'none', word: '' });
});

test('wantsResultSheet: touch, narrow or short screens only; a desktop window never gets the sheet', () => {
  assert.equal(wantsResultSheet(fakeWin(['(pointer: coarse)'])), true);
  assert.equal(wantsResultSheet(fakeWin(['(max-width: 899.98px)'])), true);
  assert.equal(wantsResultSheet(fakeWin(['(max-height: 520px)'])), true);
  assert.equal(wantsResultSheet(fakeWin([])), false);
});

test('the sheet shows the three real figures with textContent, labelled for screen readers, and ignores the event on a desktop', () => {
  const doc = fakeDoc();
  const phone = fakeWin(['(pointer: coarse)']);
  const sheet = createResultSheet({ doc, win: phone });
  phone.emit(RESULT_EVENT, DETAIL);
  const el = sheet.element;
  assert.ok(el && el.id === SHEET_ID);
  assert.deepEqual(el.find('result-sheet__figure').map((n) => n.textContent), ['2', '1', '1']);
  assert.deepEqual(el.find('result-sheet__word').map((n) => n.textContent), ['attempts', 'operation', 'record']);
  assert.equal(el.getAttribute('aria-label'), 'YOUR REPAIR: 2 attempts, 1 operation, 1 record');
  assert.equal(el.find('result-sheet__continue')[0].textContent, 'Continue');
  assert.equal(doc.body.children.length, 1);

  const desk = createResultSheet({ doc: fakeDoc(), win: fakeWin([]) });
  assert.equal(desk.show(DETAIL), null, 'no sheet on a desktop: the 3D card is the result');
});

test('Continue, Escape and hide() close the sheet; a second result replaces the first (never two sheets)', () => {
  const doc = fakeDoc();
  const win = fakeWin(['(max-width: 899.98px)']);
  const sheet = createResultSheet({ doc, win });
  win.emit(RESULT_EVENT, DETAIL);
  win.emit(RESULT_EVENT, DETAIL);
  assert.equal(doc.body.children.length, 1);
  sheet.element.find('result-sheet__continue')[0].click();
  assert.equal(doc.body.children.length, 0);
  assert.equal(sheet.element, null);
  win.emit(RESULT_EVENT, DETAIL);
  doc.key('Escape');
  assert.equal(doc.body.children.length, 0);
  win.emit(RESULT_EVENT, DETAIL);
  assert.equal(sheet.hide(), true);
  assert.equal(sheet.hide(), false);
});
