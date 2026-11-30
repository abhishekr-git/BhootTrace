// Dialogue delivery (task 9.3). A real Story_Director runs on the fake Desk_Server and
// the fake clock; dialogue.js listens to it and calls the real Audio_Director's speak
// hook (no Web Audio in Node, so the voice is the silent fallback). Requirements 12.2,
// 12.3, 22.2, 22.4, 36.15, 40.4, 54.1, 54.3, 54.7, 57.2–57.4, 61.1–61.3, 61.5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { createAudioDirector } from '../static/audio-director.js';
import {
  DELIVERY, MANDATORY_SPOKEN_SECONDS, MEDIA, SCRIPT_LINES, spokenSeconds,
} from '../static/story-data.js';
import {
  MEDIUM_CUES, SKIP_LINE_LABEL, createDialogue, renderDialogue,
} from '../static/dialogue.js';

const GUEST = 'Asha Verma';
const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', { type: 'SELECT_SLIP', guest: GUEST }];
const PATHS_UNDER_TEST = {
  '4A': [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  '4B': [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  'wrong repair': [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'],
};
const SPOKEN_LINES = ['D-01', 'D-02', 'D-06', 'D-07', 'D-11', 'D-12'];
const SETTINGS = [
  { name: 'sound on', muted: false, subtitles: true },
  { name: 'muted, Subtitles setting off', muted: true, subtitles: false },
];

function setup({ muted = false, subtitles = true } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const engine = createAudioDirector({ settings: { muted } }); // no AudioContext in Node
  const speaks = [];
  const audio = {
    speak(lineId, options) {
      speaks.push({ lineId, ...options });
      return engine.speak(lineId, options);
    },
  };
  const intents = [];
  const dialogue = createDialogue({
    audio,
    onIntent: (intent) => intents.push(intent),
    dispatch: director.dispatch,
    currentLine: () => director.context.line,
    settings: { muted, subtitles },
  });
  director.on(dialogue.handle);
  return { clock, fake, director, dialogue, speaks, intents };
}

const investigatorLines = (director) => director.records
  .filter((item) => item.type === 'line' && SCRIPT_LINES[item.id].kind === 'Investigator');
const delivered = (intents) => intents.filter((intent) => intent.accessible !== null);

/** Every guest name, Page_Id, Slip_Id and Receipt the Desk_Server handled in this run. */
function runValues(fake) {
  const values = { strings: [GUEST], receipts: new Set() };
  for (const call of fake.calls) {
    const body = call.result?.ok ? call.result.body : null;
    if (call.method === 'createScenario' && body) values.strings.push(body.page);
    if (call.method === 'issueSlip' && body) values.strings.push(body.slip);
    if (call.method === 'checkIn' && body) values.receipts.add(body.receipt);
    if (call.method === 'carbon' && Array.isArray(body)) for (const entry of body) values.receipts.add(entry.receipt);
  }
  return values;
}

function textsOf(intent) {
  return [intent.subtitle?.text, intent.subtitle?.cue, intent.written?.text, intent.announce,
    intent.accessible?.text, intent.accessible?.cue, intent.skipControl.label].filter((text) => typeof text === 'string');
}

for (const [path, choices] of Object.entries(PATHS_UNDER_TEST)) {
  for (const settings of SETTINGS) {
    test(`${path}, ${settings.name}: every Investigator line is delivered through its Table 8 delivery and Table 5 medium`, async () => {
      const { clock, fake, director, speaks, intents } = setup(settings);
      await runPath(director, choices, { clock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
      assert.equal(director.state, 'CASE_COMPLETE');

      const lines = investigatorLines(director);
      const shown = delivered(intents);
      assert.deepEqual(shown.map((intent) => intent.accessible.id), lines.map((line) => line.id));

      for (const intent of shown) {
        const { id } = intent.accessible;
        const row = DELIVERY[id];
        const { text } = SCRIPT_LINES[id];
        // The Subtitle is always there, verbatim, with the medium's speaker cue (Requirement 40.4, 57.4, 61.3).
        assert.deepEqual(
          { id: intent.subtitle.id, speaker: intent.subtitle.speaker, text: intent.subtitle.text, medium: intent.subtitle.medium },
          { id, speaker: 'investigator', text, medium: row.medium }, id,
        );
        assert.equal(intent.subtitle.cue, MEDIUM_CUES[row.medium].cue, id);
        assert.equal(intent.accessible.text, text, id);
        // No spoken dialogue: every line, including the six former Spoken_Lines, is read on its object.
        assert.equal(row.delivery, 'Written', id);
        assert.deepEqual(intent.written, { medium: row.medium, id, text }, id);
        assert.ok(intent.announce.endsWith(text), id);
      }
      assert.deepEqual(speaks, [], 'dialogue never calls the voice path');
      const reading = (id) => lines.find((line) => line.id === id).holdMs;
      assert.deepEqual(SPOKEN_LINES.map(reading), [5000, 2750, 3500, 3750, 2500, 3000]);
      assert.equal(spokenSeconds(SPOKEN_LINES), MANDATORY_SPOKEN_SECONDS);

      // D-04 only on branch 4B (Requirement 54.7); D-09 only on the wrong-repair path.
      const ids = shown.map((intent) => intent.accessible.id);
      assert.equal(ids.includes('D-04'), path === '4B');
      assert.equal(ids.includes('D-09'), path === 'wrong repair');

      // No line mentions the guest name, a Page_Id, a Slip_Id or a Receipt of this run (Requirement 54.3).
      const { strings, receipts } = runValues(fake);
      assert.ok(receipts.size >= 2 && strings.length >= 3);
      for (const intent of intents) {
        for (const value of textsOf(intent)) {
          for (const secret of strings) assert.ok(!value.includes(secret), `"${value}" contains "${secret}"`);
          for (const receipt of receipts) assert.ok(!new RegExp(`\\b${receipt}\\b`).test(value), `"${value}" contains ${receipt}`);
        }
      }
    });
  }
}

test('the warning skip (Requirement 12.3): D-02 shows as text only and no audio is requested', async () => {
  const { clock, director, dialogue, speaks, intents } = setup();
  await runPath(director, INCIDENT.slice(0, 3), { clock, stopAt: ['WARNING'] });
  assert.equal(director.state, 'WARNING');
  assert.equal(dialogue.intent.subtitle.id, 'D-01');
  assert.deepEqual(dialogue.intent.skipControl, { visible: true, label: 'Skip the warning', event: 'SKIP_RECORDING' });

  assert.equal(dialogue.skip().accepted, true);
  const d02 = director.records.find((item) => item.type === 'line' && item.id === 'D-02');
  assert.equal(d02.skipped, true);
  assert.deepEqual(speaks, []);
  const shownD02 = delivered(intents).find((intent) => intent.accessible.id === 'D-02');
  assert.equal(shownD02.subtitle.text, SCRIPT_LINES['D-02'].text);
  assert.ok(shownD02.subtitle.until > d02.at, 'shown briefly, display only');
  assert.equal(dialogue.intent.skipControl.visible, false);
  assert.equal(dialogue.skip().accepted, false, 'nothing left to skip');
});

test('a state that needs the next line waits for the Written_Line hold or a skip (Requirement 61.5)', async () => {
  const { clock, director, dialogue } = setup();
  await runPath(director, [...INCIDENT, 'CHOOSE_NEW_SLIP'], { clock, stopAt: ['BHOOT_VISION_READY'] });
  assert.equal(director.state, 'BHOOT_VISION_READY');
  assert.equal(director.context.line, 'D-05');
  assert.deepEqual(dialogue.intent.skipControl, { visible: true, label: SKIP_LINE_LABEL, event: 'SKIP' });
  const d05 = director.records.find((item) => item.type === 'line' && item.id === 'D-05');
  assert.equal(dialogue.intent.subtitle.until - d05.at, DELIVERY['D-05'].readingEstimate * 1000);
  assert.equal(director.dispatch({ type: 'ACTIVATE_LENS' }).accepted, false, 'held while D-05 is read');

  assert.equal(dialogue.skip().accepted, true);
  assert.equal(director.context.line, 'C-01', 'the challenge prompt follows D-05');
  assert.equal(dialogue.skip().accepted, true);
  assert.equal(director.context.line, null);
  assert.equal(dialogue.intent.subtitle, null);
  assert.equal(dialogue.intent.skipControl.visible, false);
  assert.equal(director.dispatch({ type: 'ACTIVATE_LENS' }).accepted, false, 'held until the cause is found');
  assert.equal(director.dispatch({ type: 'CHOOSE_CAUSE_SECOND_SLIP' }).accepted, true);
  assert.equal(director.dispatch({ type: 'ACTIVATE_LENS' }).accepted, true);
});

test('expire() and lineDone() never move the story by themselves', async () => {
  const { clock, director, dialogue } = setup();
  await runPath(director, [...INCIDENT, 'CHOOSE_NEW_SLIP'], { clock, stopAt: ['BHOOT_VISION_READY'] });
  const before = director.records.length;
  dialogue.expire(dialogue.intent.subtitle.until);
  assert.equal(dialogue.intent.subtitle, null);
  assert.equal(dialogue.intent.skipControl.visible, false);
  assert.equal(dialogue.lineDone('D-05').accepted, false, 'a Written_Line has no recording to finish');
  assert.equal(director.records.length, before);
  assert.equal(director.context.line, 'D-05', 'the director alone ends the hold');
  const source = await readFile(new URL('../static/dialogue.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setTimeout|setInterval|requestAnimationFrame|setTimer/);
});

test('MEDIUM_CUES cover every Table 5 medium with a fixed cue', () => {
  assert.deepEqual(Object.keys(MEDIUM_CUES).sort(), Object.keys(MEDIA).sort());
  for (const row of Object.values(DELIVERY)) assert.ok(MEDIUM_CUES[row.medium], row.line);
  for (const { cue } of Object.values(MEDIUM_CUES)) assert.match(cue, /^\[[a-z' ]+\]$/);
});

test('renderDialogue writes text only, hides an empty Subtitle and labels the skip control', () => {
  const node = (tag) => ({
    tagName: tag.toUpperCase(), hidden: false, disabled: false, children: [], attributes: {}, textContent: '',
    setAttribute(name, value) { this.attributes[name] = String(value); },
    appendChild(child) { this.children.push(child); return child; },
    set innerHTML(_value) { throw new Error('innerHTML was written'); },
  });
  const doc = { createElement: node, createTextNode: (text) => ({ textContent: text }) };
  const elements = {
    subtitle: node('p'), cue: node('span'), text: node('span'), skip: node('button'),
    transcript: node('ol'), announce: (text) => announced.push(text), doc,
  };
  const announced = [];
  const dialogue = createDialogue({ onIntent: (intent) => renderDialogue(elements, intent) });
  dialogue.handle({ type: 'line', id: 'D-03', kind: 'Investigator', holdMs: 3500, at: 10, state: 'DUPLICATE_CONFIRMED' });

  assert.equal(elements.subtitle.hidden, false);
  assert.equal(elements.cue.textContent, '[written in the guestbook]');
  assert.equal(elements.text.textContent, SCRIPT_LINES['D-03'].text);
  assert.equal(elements.subtitle.attributes['data-line'], 'D-03');
  assert.deepEqual([elements.skip.hidden, elements.skip.textContent, elements.skip.attributes['data-event']],
    [false, SKIP_LINE_LABEL, 'SKIP']);
  assert.deepEqual(announced, [`Written in the guestbook: ${SCRIPT_LINES['D-03'].text}`]);
  assert.equal(elements.transcript.children.length, 1);
  assert.equal(elements.transcript.children[0].textContent, announced[0]);

  dialogue.expire(3510);
  assert.equal(elements.subtitle.hidden, true);
  assert.equal(elements.text.textContent, '');
  assert.deepEqual([elements.skip.hidden, elements.skip.disabled], [true, true]);
  assert.equal(elements.transcript.children.length, 1, 'the Accessible_Layer entry stays');
});

test('player-paced notes: D-01 and D-02 read as one note, D-04 persists across its states, R-01 names the real slip', () => {
  const dialogue = createDialogue({});
  dialogue.handle({ type: 'line', id: 'D-01', state: 'WARNING', holdMs: 0, together: true, at: 0 });
  dialogue.handle({ type: 'line', id: 'D-02', state: 'WARNING', holdMs: 0, needsAck: true, at: 0 });
  const note = dialogue.intent.subtitle.text;
  assert.ok(note.startsWith(SCRIPT_LINES['D-01'].text) && note.endsWith(SCRIPT_LINES['D-02'].text), note);
  assert.equal(dialogue.intent.accessible.text, SCRIPT_LINES['D-02'].text, 'the transcript keeps each line on its own');
  dialogue.handle({ type: 'state', state: 'CHECK_IN_READY', interactions: [] });
  assert.equal(dialogue.intent.subtitle, null);
  dialogue.handle({ type: 'line', id: 'D-04', state: 'CARBON_EVIDENCE', holdMs: 3000, at: 0, persist: true, persistStates: ['CARBON_EVIDENCE', 'RECONSTRUCTION_READY'] });
  dialogue.handle({ type: 'state', state: 'RECONSTRUCTION_READY', interactions: [] });
  assert.equal(dialogue.intent.subtitle?.id, 'D-04');
  dialogue.handle({ type: 'state', state: 'UNSAFE_RETRY_PENDING', interactions: [] });
  assert.equal(dialogue.intent.subtitle, null);
  dialogue.handle({ type: 'line', id: 'R-01', state: 'REPAIR_DECISION', holdMs: 2500, at: 0, slip: 'S-0042' });
  assert.equal(dialogue.intent.subtitle.text, "You chose to reuse slip S-0042. Let's see if the register agrees.");
});
