// Case_Report (task 10.6). A real Story_Director runs on the fake Desk_Server to
// CASE_COMPLETE on branch 4A and 4B; the model must carry the values the fake stored.
// Requirements 3.5, 8.7, 19.8, 21.3–21.7, 26.2–26.5, 44.1, 45.4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { SCRIPT_LINES } from '../static/story-data.js';
import {
  CASE_FILE_LABEL, CASE_REPORT_CSS, EVIDENCE_LABEL, NOT_RECORDED, buildCaseReport, installCaseReportStyles, loadCreditAssets,
  renderCaseReport,
} from '../static/case-report.js';

const GUEST = 'Asha Verma';
const XSS = '<img src=x onerror=alert(1)>';
const incident = (guest) => [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', { type: 'SELECT_SLIP', guest }];
const BRANCH = { '4A': ['CHOOSE_NEW_SLIP'], '4B': ['CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'] };
const FORBIDDEN = /delet|remov|undo|erase/i;

const SAMPLE_ASSETS = {
  schema: 1,
  libraries: [{
    id: 'three', name: 'Three.js r187', licence: 'MIT', licenceFile: 'vendor/three/LICENSE',
    attribution: 'Three.js, Copyright © 2010-2026 three.js authors, MIT License.',
  }],
  procedural: [
    { id: 'room-geometry', name: 'Room geometry', author: 'BhootTrace project', licence: 'original', generatedIn: ['geometry/room.js'] },
    { id: 'procedural-sfx', name: 'Procedural SFX', author: 'BhootTrace project', licence: 'original', generatedIn: ['sound.js', 'audio-director.js'] },
  ],
  textures: [],
  voice: {},
};

async function playToEnd(branch, guest = GUEST) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  await runPath(director, [...incident(guest), ...BRANCH[branch], 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
    { clock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
  assert.equal(director.state, 'CASE_COMPLETE');
  return { fake, director };
}

const sectionOf = (model, id) => model.sections.find((section) => section.id === id);
const rowsOf = (rows) => Object.fromEntries(rows.map((item) => [item.label, item.value]));
const textOf = (model, id) => sectionOf(model, id).paragraphs.join(' ');
const sentences = (text) => text.split(/(?<=[.!?])\s+/).filter(Boolean);
const pageOfKind = (fake, kind) => fake.pages().find((page) => fake.kindOf(page) === kind);

/** Every string in a value, depth first. */
function stringsOf(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringsOf);
  return [];
}

for (const branch of ['4A', '4B']) {
  test(`${branch}: the Case_Report shows the Desk_Server's slips, receipts and verified counts`, async () => {
    const { fake, director } = await playToEnd(branch);
    const model = buildCaseReport(director.context, { assets: SAMPLE_ASSETS });

    assert.deepEqual(model.notRecorded, []);
    assert.equal(model.verified, true);
    assert.equal(model.branch, branch);
    assert.deepEqual([model.title.brand, model.title.heading, model.title.tagline].map((item) => item.text),
      ['T-01', 'T-19', 'T-20'].map((id) => SCRIPT_LINES[id].text));
    assert.deepEqual(model.sections.slice(0, 5).map((section) => section.label),
      ['Original incident', 'Root cause', 'Repair', 'Verification', 'Concept learned']);

    // Original incident: the duplicate page's two Entries as the fake stored them (Requirement 21.3, 21.4).
    const duplicatePage = pageOfKind(fake, branch === '4A' ? 'incident' : 'reconstruction');
    const stored = fake.entries(duplicatePage);
    assert.equal(stored.length, 2);
    assert.deepEqual(rowsOf(sectionOf(model, 'incident').rows), {
      Guest: GUEST,
      Slips: `${stored[0].slip} and ${stored[1].slip}`,
      Receipts: `${stored[0].receipt} and ${stored[1].receipt}`,
      'Entries on the page': String(stored.length),
    });
    assert.equal(/reconstructed on separate records/.test(textOf(model, 'incident')), branch === '4B');

    // Verification: the replay page's stored Events and Entries (Requirement 8.7, 19.8).
    const replayPage = pageOfKind(fake, 'replay');
    const [entry, ...others] = fake.entries(replayPage);
    assert.equal(others.length, 0);
    const events = fake.events(replayPage);
    const received = events.filter((event) => event.kind === 'check-in-received');
    assert.deepEqual(rowsOf(sectionOf(model, 'verification').rows), {
      'Verifier result': 'passed',
      'Request attempts': String(received.length),
      'Distinct slips (logical operations)': String(new Set(received.map((event) => event.slip)).size),
      'Entries saved': String(fake.entries(replayPage).length),
      Receipt: String(entry.receipt),
    });
    assert.deepEqual(rowsOf(sectionOf(model, 'repair').rows), { 'Slip reused': entry.slip });

    // The disclosure: replay Event_Ids in order, the duplicate page's Entries, 4B's incident read.
    const groups = Object.fromEntries(model.evidence.groups.map((group) => [group.session, rowsOf(group.rows)]));
    const idOf = (kind, n = 0) => `Event ${events.filter((event) => event.kind === kind)[n].id}`;
    assert.deepEqual(groups.replay, {
      Page: replayPage,
      'First check-in received': idOf('check-in-received'),
      'First check-in saved (entry created)': idOf('entry-created'),
      'First confirmation withheld': idOf('reply-withheld'),
      'Retry received': idOf('check-in-received', 1),
      'Retry recognised (entry reused)': idOf('entry-reused'),
      'Reply sent with the receipt': idOf('reply-sent'),
    });
    const duplicateRows = groups[branch === '4A' ? 'incident' : 'reconstruction'];
    assert.equal(duplicateRows.Page, duplicatePage);
    stored.forEach((row, i) => assert.equal(duplicateRows[`Entry ${i + 1}`],
      `slip ${row.slip}, receipt ${row.receipt}, saved ${row.saved_at}`));
    if (branch === '4B') {
      const incidentPage = pageOfKind(fake, 'incident');
      const [only] = fake.entries(incidentPage);
      assert.equal(fake.entries(incidentPage).length, 1);
      assert.deepEqual(rowsOf(model.evidence.groups[2].rows), {
        Page: incidentPage, 'Entries on the page': '1',
        'Entry 1': `slip ${only.slip}, receipt ${only.receipt}, saved ${only.saved_at}`,
      });
    } else {
      assert.equal(model.evidence.groups.length, 2);
    }

    // Statements: 21.6 history, 21.7 in at most two sentences, the 26.2 map, 26.3–26.5.
    const history = textOf(model, 'history');
    for (const part of [/still exists in the database as history/, /first confirmation was lost again/,
      /prevented a new duplicate/, /reused the original slip/]) assert.match(history, part);
    const why = textOf(model, 'why');
    assert.ok(sentences(why).length <= 2, why);
    assert.match(why, /lost booking or payment confirmation followed by an unsafe retry can book .* or charge .* twice/);
    assert.match(why, /students, beginner programmers and developers who build such systems/);
    assert.deepEqual(rowsOf(sectionOf(model, 'metaphors').rows), {
      Guestbook: 'the database',
      Bell: "the acknowledgement: the server's reply that the operation was saved",
      Slip: 'the operation identifier',
      'Ghost (the apparition)': 'an unintended additional record',
      Exorcism: 'verified prevention in a repaired replay',
    });
    assert.match(textOf(model, 'cause'), /no confirmation does not prove that an operation failed/i);
    assert.match(textOf(model, 'repair'), /same identifier prevents the duplicate when the server recognises that identifier/);
    assert.match(textOf(model, 'concept'), /^Idempotency: /);
    assert.equal(sentences(textOf(model, 'concept')).length, 1);
    assert.match(textOf(model, 'limits'), /two legitimate stays/);
    assert.match(textOf(model, 'limits'), /only when the server handles the identifier correctly, and it does not solve every failure/);
    assert.deepEqual(stringsOf(model).filter((text) => FORBIDDEN.test(text)), []);

    // Actions as the director offers them in CASE_COMPLETE (Requirement 21.5).
    assert.deepEqual(model.actions, [
      { event: 'REPLAY', label: 'Replay the investigation', enabled: true },
      { event: 'OPEN_LEARN', label: 'Learn the real-world application', enabled: true },
    ]);
    assert.equal(model.learn.text, SCRIPT_LINES['T-21'].text);
  });
}

const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

for (const branch of ['4A', '4B']) {
  test(`${branch}: the first screen compares the unsafe night with the verified replay, using the stored rows`, async () => {
    const { fake, director } = await playToEnd(branch);
    const model = buildCaseReport(director.context, { assets: SAMPLE_ASSETS });
    assert.deepEqual(model.notRecorded, []);

    const stored = fake.entries(pageOfKind(fake, branch === '4A' ? 'incident' : 'reconstruction'));
    const replayPage = pageOfKind(fake, 'replay');
    const [saved] = fake.entries(replayPage);
    const received = fake.events(replayPage).filter((event) => event.kind === 'check-in-received');
    const ids = fake.events(replayPage).length;
    assert.equal(stored.length, 2);

    const [night, replay] = model.comparison.cards;
    assert.deepEqual([night.id, replay.id], ['night', 'replay']);
    assert.equal(night.tag, branch === '4B' ? 'unsafe retry, reconstruction' : 'unsafe retry');
    assert.deepEqual(rowsOf(night.rows), {
      'Request attempts': '2',
      'Slip numbers used': `${stored[0].slip} and ${stored[1].slip} → 2 different operations`,
      'Records saved': `2 (receipts #${stored[0].receipt} and #${stored[1].receipt})`,
    });
    assert.equal(night.result, 'Two guests. One of them never arrived.');
    assert.equal(night.badge, null);
    assert.deepEqual(rowsOf(replay.rows), {
      'Request attempts': String(received.length),
      'Slip numbers used': `${saved.slip} twice → 1 operation`,
      'Records saved': `1 (receipt #${saved.receipt})`,
    });
    assert.equal(replay.result, 'One guest. The retry was recognised.');
    assert.equal(replay.badge.text, 'Verified by the server');
    assert.equal(replay.badge.detail, `Receipt #${saved.receipt} · ${Object.values(director.context.replay.verification.event_ids).filter((id) => id != null).length} event IDs`);
    assert.ok(ids >= 6);
    assert.equal(replay.ok, true);

    // The five observations: plain words with the real slip and receipt values.
    assert.equal(model.purpose, 'BhootTrace teaches how to prevent duplicate software operations by turning real software failures into supernatural mysteries.');
    assert.equal(model.discoveries.items.length, 5);
    assert.deepEqual(model.discoveries.items, [
      `Your first slip was saved even though no confirmation reached you (slip ${stored[0].slip}, entry #${stored[0].receipt}).`,
      `A new slip is a different operation (${stored[0].slip} vs ${stored[1].slip}).`,
      `That second operation saved a second record (entries #${stored[0].receipt} and #${stored[1].receipt}).`,
      `Reusing the original slip in the repaired replay saved one record (slip ${saved.slip} sent twice, receipt #${saved.receipt}).`,
      'That is idempotency — it works because the server recognises the repeated ID.',
    ]);
    assert.match(model.example.text, /train ticket/);
    assert.match(model.example.label, /train ticket/);
    assert.match(model.example.text, /charge you twice/);
    assert.match(model.example.text, /Same ghost, different building\.$/);
    assert.equal(model.caveat, 'An idempotent retry prevents duplicate effects of retries only when the server handles the identifier correctly, and it does not solve every failure in a distributed system.');

    // First-screen size limits: five observations, short card text, a longer example.
    const short = [night.result, replay.result, ...night.rows.map((r) => r.value), ...replay.rows.map((r) => r.value),
      replay.badge.detail, ...model.discoveries.items, model.purpose, model.caveat,
      ...sectionOf(model, 'history').paragraphs];
    for (const text of short) assert.ok(wordCount(text) <= 30, `${wordCount(text)} words: ${text}`);
    assert.ok(wordCount(model.example.text) <= 45, model.example.text);
    // History stays visible beside the comparison, and nothing says a record was taken back.
    assert.match(sectionOf(model, 'history').paragraphs[0], /still exists in the database as history/);
    assert.deepEqual(stringsOf(model).filter((text) => FORBIDDEN.test(text)), []);

    // Rendered: textContent only, two cards, three discoveries, the narrow-screen class hooks.
    const doc = createFakeDocument();
    const container = doc.createElement('section');
    renderCaseReport(container, model, { dispatch: director.dispatch, doc });
    const has = (cls) => container.findAll((node) => node.className.split(' ').includes(cls));
    assert.equal(has('case-report__card').length, 2);
    assert.equal(has('case-report__list')[0].childNodes.length, 5);
    assert.equal(has('case-report__purpose')[0].textContent, model.purpose);
    for (const cls of ['case-report__compare', 'case-report__lower', 'case-report__history', 'case-report__example',
      'case-report__caveat', 'case-report__idem', 'case-report__badge']) assert.equal(has(cls).length, 1, cls);
    assert.match(CASE_REPORT_CSS, /@media \(max-width: 48rem\)[\s\S]*case-report__compare/);
    // First-screen order: header, comparison, history, lower block, actions; the rest is collapsed.
    const top = container.childNodes.map((node) => node.className.split(' ')[0]);
    assert.deepEqual(top.slice(0, 6), ['case-report__back', 'case-report__title', 'case-report__compare', 'case-report__history',
      'case-report__lower', 'case-report__actions']);
    assert.equal(container.childNodes.filter((node) => node.tagName === 'SECTION' && node.className === 'case-report__section').length, 0);
    assert.ok(container.find((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event') === 'REPLAY'));
  });
}

test('the repaired card is labelled YOUR REPAIR, and "Back to the room" hides the report and tells the host', async () => {
  const { director } = await playToEnd('4A');
  const model = buildCaseReport(director.context, { assets: SAMPLE_ASSETS });
  assert.deepEqual(model.comparison.cards.map((card) => card.kicker ?? null), [null, 'YOUR REPAIR']);
  const doc = createFakeDocument();
  const container = doc.createElement('section');
  let backs = 0;
  renderCaseReport(container, model, { dispatch: director.dispatch, doc, onBack: () => { backs += 1; } });
  assert.equal(container.hidden, false);
  const kicker = container.findAll((node) => node.className.split(' ').includes('case-report__kicker'));
  assert.deepEqual(kicker.map((node) => node.textContent), ['YOUR REPAIR']);
  const back = container.find((node) => node.tagName === 'BUTTON' && node.textContent === 'Back to the room');
  assert.ok(back);
  back.click();
  assert.deepEqual([container.hidden, backs], [true, 1]);
});
test('the comparison shows "not recorded" and a failed badge when the verifier result is missing', async () => {
  const { director } = await playToEnd('4A');
  const context = director.context;
  context.replay.verification = null;
  const model = buildCaseReport(context);
  const replay = model.comparison.cards[1];
  assert.equal(replay.ok, false);
  assert.equal(replay.badge.text, 'Not verified by the server');
  assert.equal(replay.result, NOT_RECORDED);
  assert.equal(rowsOf(replay.rows)['Slip numbers used'], NOT_RECORDED);
  assert.match(model.discoveries.items[3], new RegExp(`slip ${NOT_RECORDED},`));
  assert.match(model.discoveries.items[3], /was not verified/);
  assert.deepEqual(stringsOf(model).filter((text) => FORBIDDEN.test(text)), []);
});

test('counts and identifiers come only from the Verification_Result; a missing value is "not recorded"', async () => {
  const { director } = await playToEnd('4A');
  const context = director.context;
  // Values no client could count to: the report must copy them, not recount.
  context.replay.verification.counts = { request_attempts: 9, logical_operations: 4, entries: 3 };
  context.replay.verification.receipt = 77;
  const changed = rowsOf(sectionOf(buildCaseReport(context), 'verification').rows);
  assert.deepEqual([changed['Request attempts'], changed['Distinct slips (logical operations)'],
    changed['Entries saved'], changed.Receipt], ['9', '4', '3', '77']);

  context.replay.verification = null;
  context.duplicate.receipts = [context.duplicate.receipts[0]];
  const model = buildCaseReport(context);
  const verification = rowsOf(sectionOf(model, 'verification').rows);
  assert.ok(Object.values(verification).every((value) => value === NOT_RECORDED));
  assert.equal(model.verified, false);
  assert.match(rowsOf(sectionOf(model, 'incident').rows).Receipts, new RegExp(`^\\d+ and ${NOT_RECORDED}$`));
  assert.ok(model.notRecorded.includes('Verification: Request attempts'));
  assert.ok(model.notRecorded.includes('Original incident: Receipts 2'));
  assert.ok(model.notRecorded.includes('Evidence: Reply sent with the receipt'));
});

test('credits come from assets.json: libraries, procedural assets, and voice recordings only when listed', async () => {
  const credits = (assets) => rowsOf(buildCaseReport({}, { assets }).credits.rows);
  assert.deepEqual(credits(SAMPLE_ASSETS), {
    'Three.js r187': 'MIT · Three.js, Copyright © 2010-2026 three.js authors, MIT License. · licence text in vendor/three/LICENSE',
    'Room geometry': 'BhootTrace project, original work, generated in geometry/room.js',
    'Procedural SFX': 'BhootTrace project, original work, generated in sound.js, audio-director.js',
  });
  const voiced = credits({
    ...SAMPLE_ASSETS,
    voice: { 'D-01': { path: 'assets/voice/D-01.mp3', author: 'Project owner', licence: 'original', attribution: 'Voice by the project owner' }, 'D-02': {} },
  });
  assert.equal(voiced['Investigator voice, D-01'], 'Project owner · original · Voice by the project owner');
  assert.equal(voiced['Investigator voice, D-02'], undefined);
  assert.deepEqual(credits(null), { 'Asset list': NOT_RECORDED });

  // The shipped assets.json yields the Three.js MIT credit, loaded the way the browser would.
  const shipped = await readFile(new URL('../static/assets/assets.json', import.meta.url), 'utf8');
  const fetched = [];
  const fetch = async (url) => { fetched.push(url); return { ok: true, json: async () => JSON.parse(shipped) }; };
  const assets = await loadCreditAssets({ fetch });
  assert.match(fetched[0], /\/static\/assets\/assets\.json$/);
  assert.match(credits(assets)['Three.js r187'], /^MIT · .*MIT License\./);
  assert.equal(await loadCreditAssets({ fetch: async () => ({ ok: false }) }), null);
  assert.equal(await loadCreditAssets({ fetch: async () => { throw new Error('offline'); } }), null);
});

test('renderCaseReport writes text only; its buttons dispatch OPEN_LEARN and REPLAY to the director', async () => {
  const { director } = await playToEnd('4B', XSS);
  const doc = createFakeDocument();
  const container = doc.createElement('section');
  container.hidden = true;
  const model = buildCaseReport(director.context, { assets: SAMPLE_ASSETS });
  renderCaseReport(container, model, { dispatch: director.dispatch, doc });

  assert.equal(container.hidden, false);
  assert.equal(container.getAttribute('data-branch'), '4B');
  const text = container.textContent;
  for (const value of [SCRIPT_LINES['T-01'].text, SCRIPT_LINES['T-19'].text, SCRIPT_LINES['T-20'].text,
    ...model.sections.flatMap((section) => section.rows.map((item) => item.value))]) assert.ok(text.includes(value), value);
  assert.ok(container.find((node) => node.tagName === 'DD' && node.textContent === XSS), 'the guest name is plain text');
  assert.doesNotMatch(text, FORBIDDEN);
  const disclosures = container.findAll((node) => node.tagName === 'DETAILS');
  assert.deepEqual(disclosures.map((node) => node.childNodes[0].textContent), [CASE_FILE_LABEL, EVIDENCE_LABEL, 'Credits']);
  assert.ok(disclosures.every((node) => node.childNodes[0].tagName === 'SUMMARY'));

  // OPEN_LEARN: the director says T-21 and the report reveals it.
  const button = (event) => container.find((node) => node.tagName === 'BUTTON' && node.getAttribute('data-event') === event);
  const learn = container.find((node) => node.getAttribute('data-script-line') === 'T-21');
  assert.equal(container.find((node) => node.getAttribute('id') === 'case-report-learn').hidden, true);
  button('OPEN_LEARN').click();
  assert.equal(learn.textContent, SCRIPT_LINES['T-21'].text);
  assert.equal(container.find((node) => node.getAttribute('id') === 'case-report-learn').hidden, false);
  assert.equal(button('OPEN_LEARN').getAttribute('aria-expanded'), 'true');
  assert.equal(director.records.filter((item) => item.type === 'line').at(-1).id, 'T-21');

  // REPLAY: a new playthrough on new pages (Requirement 3.5, 21.5); the report hides.
  button('REPLAY').click();
  assert.equal(director.state, 'READY');
  assert.equal(director.context.playthrough, 2);
  assert.equal(container.hidden, true);

  renderCaseReport(container, null, { doc });
  assert.deepEqual([container.hidden, container.childNodes.length], [true, 0]);
});

test('case-report.js imports only story-data.js and ui-helpers.js, writes no HTML and installs static styles once', async () => {
  const source = await readFile(new URL('../static/case-report.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+["'](.+?)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./story-data.js', './ui-helpers.js']);
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/);
  assert.doesNotMatch(source, FORBIDDEN);
  assert.doesNotMatch(CASE_REPORT_CSS, /\$\{|url\(/);

  const doc = createFakeDocument();
  const first = installCaseReportStyles(doc);
  assert.equal(installCaseReportStyles(doc), first);
  assert.equal(doc.head.childNodes.length, 1);
  assert.equal(first.textContent, CASE_REPORT_CSS);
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
      this.disabled = false;
      this.childNodes = [];
      this.attributes = new Map();
      this.listeners = new Map();
    }
    get textContent() { return this.childNodes.map((child) => child.textContent).join(''); }
    set textContent(value) { this.childNodes = value === '' ? [] : [textNode(value)]; }
    set innerHTML(_value) { throw new Error('innerHTML was written'); }
    set outerHTML(_value) { throw new Error('outerHTML was written'); }
    insertAdjacentHTML() { throw new Error('insertAdjacentHTML was called'); }
    appendChild(child) { this.childNodes.push(child); return child; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    get id() { return this.getAttribute('id'); }
    set id(value) { this.setAttribute('id', value); }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    click() { if (!this.disabled) for (const fn of this.listeners.get('click') ?? []) fn({ type: 'click' }); }
    findAll(match) {
      const found = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue;
          if (match(child)) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    }
    find(match) { return this.findAll(match)[0] ?? null; }
  }
  const head = new FakeElement('head');
  return {
    head,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: textNode,
    getElementById: (id) => head.find((node) => node.id === id),
  };
}
