// Feature: guest-who-never-left, Property 18: Questions are raised before they are answered
// Validates: Requirements 22.5, 22.6
//
// Task 5.10. For seeded playthroughs on branch 4A and branch 4B (wrong-repair detours,
// SKIP or ANIMATION_DONE as the host handshake, line skips, LINE_DONE, SKIP_RECORDING, late
// HEALTH_OK, guest names and random clock advances), every row of story-data.js QUESTIONS
// (requirements.md Table 7: Q1 to Q6, C1 to C3) is checked against director.records:
//   - each raising reference is recorded before each answering reference, and each answering
//     reference before each closing reference (Requirement 22.6);
//   - every reference is recorded on every successful run, the answers and closings no later
//     than the CASE_COMPLETE state record: every question raised is answered by the ending
//     (Requirement 22.5);
//   - every Story_State the row lists is entered; a raise is recorded no later than the moment
//     the last listed raising state is left, and an answer or closing no earlier than the
//     first listed answering (closing) state is entered. Table 7 names the state in which a
//     raise completes, so D-03 (said in DUPLICATE_CONFIRMED) counts for Q4's
//     APPARITION_MANIFESTED and D-07 (said at the end of REALITY_REVEAL) for Q6's
//     ROOT_CAUSE_DISCOVERED.
//
// Mapping (REFERENCES below). Script_Line ids are their `line` records, T-14 label texts their
// "t14-label" presentations. The director records states, lines, Story_Events and
// presentations, not 3D objects, so each object or Signature_Moment is matched by the nearest
// record that shows it, after the Story_Event (Table 3 effect, Table 6 trigger) carrying its
// backend values. No reference is presentation-only: each one has such a record, and a
// reference without a mapping fails the first test below.
//
// Reproduce one run:  P18_SEED=<seed> [P18_BRANCH=4A|4B] node --test bhoottrace/tests_js/p18-question-order.test.mjs
// More runs:          P18_RUNS=1000 node --test bhoottrace/tests_js/p18-question-order.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createFakeApi, createRng, flush, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import {
  CUE_SHEET, QUESTIONS, SCRIPT_LINES, STORY_STATES, T14_LABELS,
} from '../static/story-data.js';

const RUNS = Number(process.env.P18_RUNS ?? 100); // per branch
const ONLY_SEED = process.env.P18_SEED === undefined ? null : Number(process.env.P18_SEED);
const SEEDS = ONLY_SEED !== null ? [ONLY_SEED] : Array.from({ length: RUNS }, (_, i) => i + 1);
// P18_PACED=1 runs the same property in player-paced mode (see player-paced.test.mjs).
const SETTINGS = process.env.P18_PACED === '1' ? { playerPaced: true } : undefined;
const BRANCHES = (process.env.P18_BRANCH ?? '4A,4B').split(',');

const PHASES = ['raised', 'answered', 'closed'];
const END = ['CASE_COMPLETE', 'ERROR_RECOVERY'];
const BRANCH_CHOICES = { '4A': ['CHOOSE_NEW_SLIP'], '4B': ['CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'] };
const HANDSHAKES = [['ANIMATION_DONE'], ['SKIP'], ['ANIMATION_DONE', 'SKIP'], ['SKIP', 'ANIMATION_DONE']];
const GUESTS = [undefined, 'Asha', '  Mira  ', 'Kiro'];
// Host and player actions dropped in at random state entries, besides runPath's handshakes.
const JITTER = ['advance', 'advance', 'SKIP', 'ANIMATION_DONE', 'LINE_DONE', 'SKIP_RECORDING'];
const MAX_ADVANCE_MS = 8000; // below the 20 s request timeout; spans D-01, the beat and D-02
const MAX_SEGMENTS = 400;

// ------------------------------------------------------------------ record matchers

const where = (type, test) => (r) => r.type === type && (!test || test(r));
const stateIs = (name, test) => where('state', (r) => r.state === name && (!test || test(r)));
const storyEventIs = (name, test) => where('story-event', (r) => r.name === name && (!test || test(r)));
const presentationIs = (name, test) => where('presentation', (r) => r.phase === 'start' && r.name === name
  && (!test || test(r)));

/** The record matching the last predicate, found after records matching each earlier one in turn. */
function chain(records, ...predicates) {
  let found = null;
  for (const predicate of predicates) {
    const after = found?.seq ?? 0;
    found = records.find((r) => r.seq > after && predicate(r)) ?? null;
    if (found === null) return null;
  }
  return found;
}

const eventsOf = (r) => r.events ?? [];
const received = (r, slip) => eventsOf(r).find((e) => e.kind === 'check-in-received' && e.slip === slip);
const secondReplySent = (r) => eventsOf(r).some((e) => e.kind === 'reply-sent' && e.status === 200
  && e.slip === r.slips[1] && e.receipt === r.receipts[1]);

// Table 4: the actual state each Bhoot_Vision object shows, in the BHOOT_VISION_ACTIVATED reads.
const TABLE_4 = {
  'First slip': (r) => Boolean(received(r, r.slips[0])),
  Guestbook: (r) => r.entries.length === 2
    && r.entries.map((e) => e.receipt).join() === r.receipts.join(),
  'Bell and Bell_Line': (r) => eventsOf(r).some((e) => e.kind === 'reply-withheld'
    && e.request_ref === received(r, r.slips[0])?.id) && secondReplySent(r),
  'Second slip': (r) => Boolean(received(r, r.slips[1])),
  'Missing_Key': secondReplySent,
  Apparition: (r) => r.entries.some((e) => e.slip === r.slips[1] && e.receipt === r.receipts[1]),
  'Carbon paper': (r) => r.entries.length > 0 && r.entries.every((e) => e.page === r.page),
};
const showsTable4 = (r) => Object.values(TABLE_4).every((shown) => shown(r));

const bothSignatures = (r) => r.entries?.length === 2 && r.slips[0] !== r.slips[1]
  && r.entries.every((e) => e.guest === r.guest);
const secondReceipt = (r) => r.receipts[0] !== r.receipts[1] && r.receipt === r.receipts[1];
const offersCaseReport = (r) => r.interactions.some((item) => item.target === 'Case_Report');
// S-CLEAR, the Clear_Bell, is triggered by entering this state (design §7.1).
const CLEAR_BELL_STATE = CUE_SHEET.find((cue) => cue.id === 'S-CLEAR').trigger.state;

// Every QUESTIONS reference that is not a Script_Line id or a T-14 label.
const REFERENCES = {
  'empty hook': {
    record: 'READY state record (opening composition, camera OPENING; Requirement 11.6)',
    find: (records) => chain(records, stateIs('READY', (r) => r.camera === 'OPENING')),
  },
  'SM-2': {
    record: 'ACKNOWLEDGEMENT_LOST state record after the ACKNOWLEDGEMENT_LOST Story_Event (Table 6 trigger)',
    find: (records) => chain(records, storyEventIs('ACKNOWLEDGEMENT_LOST'), stateIs('ACKNOWLEDGEMENT_LOST')),
  },
  'first signature shown with the second': {
    record: '"duplicate" presentation after DUPLICATE_RECORD_CONFIRMED with both Entries (two Slip_Ids, one guest)',
    find: (records) => chain(records, storyEventIs('DUPLICATE_RECORD_CONFIRMED', bothSignatures),
      presentationIs('duplicate')),
  },
  'carbon sheet shows the first Entry': {
    record: '"carbon-lift" presentation after CARBON_EVIDENCE_REVEALED with the incident page\'s first Entry',
    find: (records) => chain(records, storyEventIs('CARBON_EVIDENCE_REVEALED', (r) => r.session === 'incident'
      && r.entries.some((e) => e.slip === r.slip && e.receipt === r.receipt)), presentationIs('carbon-lift')),
  },
  'Missing_Key with the second Receipt': {
    record: '"duplicate" presentation after DUPLICATE_RECORD_CONFIRMED carrying the second, distinct Receipt (Table 3 Room_Token)',
    find: (records) => chain(records, storyEventIs('DUPLICATE_RECORD_CONFIRMED', secondReceipt),
      presentationIs('duplicate')),
  },
  'Missing_Key tagged as the second acknowledgement': {
    record: 'REALITY_REVEAL state record after BHOOT_VISION_ACTIVATED with the Unsafe_Retry\'s reply-sent 200 (Table 4)',
    find: (records) => chain(records, storyEventIs('BHOOT_VISION_ACTIVATED', secondReplySent), stateIs('REALITY_REVEAL')),
  },
  'Table 4 object reveal': {
    record: 'REALITY_REVEAL state record after BHOOT_VISION_ACTIVATED with the actual state of every Table 4 object',
    find: (records) => chain(records, storyEventIs('BHOOT_VISION_ACTIVATED', showsTable4), stateIs('REALITY_REVEAL')),
  },
  'Annotated_Slip': {
    record: 'first line record delivered on the Annotated_Slip medium (D-08)',
    find: (records) => chain(records, where('line', (r) => r.medium === 'Annotated_Slip')),
  },
  'T-13': {
    record: 'BHOOT_VISION_READY state record offering ACTIVATE_LENS (T-13 is a choice label, not a said line)',
    find: (records) => chain(records, stateIs('BHOOT_VISION_READY',
      (r) => r.interactions.some((item) => item.line === 'T-13'))),
  },
  CAUSE_IDENTIFIED: {
    record: 'CAUSE_IDENTIFIED Story_Event naming both slips, after DUPLICATE_RECORD_CONFIRMED (the cause challenge)',
    find: (records) => chain(records, storyEventIs('DUPLICATE_RECORD_CONFIRMED', bothSignatures),
      storyEventIs('CAUSE_IDENTIFIED', (r) => r.slips?.length === 2 && r.slips[0] !== r.slips[1])),
  },
  'T-16': {
    record: 'REPAIR_SELECTED Story_Event with choice T-16 (T-16 is a choice label, not a said line)',
    find: (records) => chain(records, storyEventIs('REPAIR_SELECTED', (r) => r.choice === 'T-16')),
  },
  'verified replay': {
    record: 'REPAIR_VERIFICATION_PASSED Story_Event',
    find: (records) => chain(records, storyEventIs('REPAIR_VERIFICATION_PASSED')),
  },
  'SM-5': {
    record: '"exorcism" presentation (dissolution, prevention on the replay page, duplicate still stored) after REPAIR_VERIFICATION_PASSED',
    find: (records) => chain(records, storyEventIs('REPAIR_VERIFICATION_PASSED'), presentationIs('exorcism',
      (r) => Boolean(r.detail?.prevented) && r.detail?.history?.stillStored === true)),
  },
  'Clear_Bell': {
    record: `${CLEAR_BELL_STATE} state record entered from REPAIR_VERIFIED (S-CLEAR trigger)`,
    find: (records) => chain(records, stateIs(CLEAR_BELL_STATE, (r) => r.from === 'REPAIR_VERIFIED')),
  },
  'Case_Report': {
    record: 'CASE_COMPLETE state record offering the Case_Report, after CASE_COMPLETED (Table 3 effect)',
    find: (records) => chain(records, storyEventIs('CASE_COMPLETED'), stateIs('CASE_COMPLETE', offersCaseReport)),
  },
  'Case_Report root cause': {
    record: 'CASE_COMPLETE state record offering the Case_Report, after CASE_COMPLETED with the duplicate kept as history',
    find: (records) => chain(records, storyEventIs('CASE_COMPLETED', (r) => r.history?.count === 2
      && r.history.stillStored === true), stateIs('CASE_COMPLETE', offersCaseReport)),
  },
};

/** How a QUESTIONS reference is found in director.records, or null when it has no mapping. */
function matcherFor(ref) {
  if (REFERENCES[ref]) return REFERENCES[ref];
  if (T14_LABELS.includes(ref)) {
    return {
      record: `"t14-label" presentation for ${ref}`,
      find: (records) => chain(records, presentationIs('t14-label', (r) => r.detail?.label === ref)),
    };
  }
  if (SCRIPT_LINES[ref]) {
    return { record: `line record ${ref}`, find: (records) => chain(records, where('line', (r) => r.id === ref)) };
  }
  return null;
}

// ------------------------------------------------------------------ the property

const placeOf = (rec) => `seq ${rec.seq}, ${rec.type}${rec.state ? ` in ${rec.state}` : ''}`;

/** Every Property 18 violation of one successful run's records, as readable lines. */
function questionProblems(records, branch) {
  const problems = [];
  const states = records.filter((r) => r.type === 'state');
  const entry = (name) => states.find((r) => r.state === name) ?? null;
  const caseComplete = entry('CASE_COMPLETE');

  for (const row of QUESTIONS) {
    const found = {};
    for (const phase of PHASES) {
      const spec = row[phase]?.[branch];
      if (!spec) continue;
      const entries = [];
      for (const name of spec.states) {
        const rec = entry(name);
        if (rec) entries.push(rec);
        else problems.push(`${row.id} ${phase}: Story_State ${name} was never entered`);
      }
      const refs = [];
      for (const ref of spec.by) {
        const matcher = matcherFor(ref);
        const rec = matcher ? matcher.find(records) : null;
        if (rec) refs.push({ ref, rec });
        else problems.push(`${row.id} ${phase}: "${ref}" (${matcher?.record ?? 'no mapping'}) was never recorded`);
      }
      found[phase] = { entries, refs };
    }

    // Requirement 22.6: raise before answer, answer before closing.
    const ordered = [['raised', 'answered'], ['answered', 'closed'], ['raised', 'closed']];
    for (const [earlier, later] of ordered) {
      for (const first of found[earlier]?.refs ?? []) {
        for (const next of found[later]?.refs ?? []) {
          if (first.rec.seq >= next.rec.seq) {
            problems.push(`${row.id}: ${later} "${next.ref}" (${placeOf(next.rec)}) is not recorded after `
              + `${earlier} "${first.ref}" (${placeOf(first.rec)})`);
          }
        }
      }
    }

    // Requirement 22.5: in the Story_States listed in Table 7.
    const raised = found.raised;
    if (raised.entries.length > 0) {
      const last = raised.entries.reduce((a, b) => (b.seq > a.seq ? b : a));
      const left = states.find((r) => r.seq > last.seq) ?? null;
      for (const { ref, rec } of raised.refs) {
        if (left !== null && rec.seq > left.seq) {
          problems.push(`${row.id} raised: "${ref}" (${placeOf(rec)}) comes after ${last.state} was left for ${left.state}`);
        }
      }
    }
    for (const phase of ['answered', 'closed']) {
      const group = found[phase];
      if (!group || group.entries.length === 0) continue;
      const opening = group.entries.reduce((a, b) => (b.seq < a.seq ? b : a));
      for (const { ref, rec } of group.refs) {
        if (rec.seq < opening.seq) {
          problems.push(`${row.id} ${phase}: "${ref}" (${placeOf(rec)}) comes before ${opening.state} was entered`);
        }
        // Requirement 22.5: answered by the end of Scene 9.
        if (caseComplete === null || rec.seq > caseComplete.seq) {
          problems.push(`${row.id} ${phase}: "${ref}" (${placeOf(rec)}) is not recorded by CASE_COMPLETE`);
        }
      }
    }
  }
  return problems;
}

// ------------------------------------------------------------------ the seeded driver

/** One seeded playthrough on `branch`; returns the records, the final state and an action log. */
async function playthrough(seed, branch) {
  const rng = createRng(seed);
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock, settings: SETTINGS });
  const log = [];
  const stats = { wrongChoices: rng.int(0, 3), accepted: new Set() };
  const healthAt = rng.pick(['LOADING', 'READY', 'ARRIVAL', 'WARNING', 'CHECK_IN_READY']);
  let healthy = false;
  let pending = [
    { type: 'ASSETS_READY' }, 'ENTER', { type: 'SELECT_SLIP', guest: rng.pick(GUESTS) },
    ...BRANCH_CHOICES[branch], 'ACTIVATE_LENS',
    ...Array(stats.wrongChoices).fill('CHOOSE_CREATE_SLIP'), 'CHOOSE_REUSE_SLIP',
  ];
  const act = async (event) => {
    const here = director.state;
    const { accepted } = director.dispatch(event);
    await flush();
    if (accepted) {
      stats.accepted.add(event.type);
      log.push(`${here}:${event.type}${event.id ? `(${event.id})` : ''}`);
    }
  };

  for (let segment = 0; segment < MAX_SEGMENTS && !END.includes(director.state); segment += 1) {
    // HEALTH_OK arrives at a random point before the slip can be selected.
    if (!healthy && STORY_STATES.indexOf(director.state) >= STORY_STATES.indexOf(healthAt)) {
      healthy = true;
      await act({ type: 'HEALTH_OK' });
    }
    for (let n = rng.int(0, 3); n > 0 && !END.includes(director.state); n -= 1) {
      const action = rng.pick(JITTER);
      if (action === 'advance') {
        const ms = rng.int(0, MAX_ADVANCE_MS);
        log.push(`${director.state}:+${ms}ms`);
        clock.advance(ms);
        await flush();
      } else if (action === 'LINE_DONE') {
        const id = director.context.line;
        if (id) await act({ type: 'LINE_DONE', id });
      } else {
        await act({ type: action });
      }
    }
    if (END.includes(director.state)) break;
    const here = director.state;
    const handshake = rng.pick(HANDSHAKES);
    const result = await runPath(director, pending, {
      clock, handshake, stopAt: STORY_STATES.filter((name) => name !== here), settings: SETTINGS,
    });
    pending = result.unused;
  }
  await flush();
  return { records: director.records, final: director.state, context: director.context, log, stats };
}

// ------------------------------------------------------------------ tests

test('Property 18: every Table 7 row of QUESTIONS maps each reference to a Story_Director record', () => {
  assert.deepEqual(QUESTIONS.map((row) => row.id), ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'C1', 'C2', 'C3']);
  const unmapped = [];
  for (const row of QUESTIONS) {
    for (const branch of ['4A', '4B']) {
      for (const phase of PHASES) {
        const spec = row[phase]?.[branch];
        if (phase !== 'closed') assert.ok(spec, `${row.id} has no ${phase} entry for ${branch}`);
        if (!spec) continue;
        assert.ok(spec.by.length > 0 && spec.states.length > 0, `${row.id} ${phase} ${branch} is empty`);
        for (const ref of spec.by) if (!matcherFor(ref)) unmapped.push(`${row.id} ${branch} ${phase}: "${ref}"`);
        for (const name of spec.states) {
          if (!STORY_STATES.includes(name)) unmapped.push(`${row.id} ${branch} ${phase}: state ${name}`);
        }
      }
    }
  }
  assert.deepEqual(unmapped, [], `Table 7 references with no director record mapping:\n${unmapped.join('\n')}`);
});

for (const branch of BRANCHES) {
  test(`Property 18 on branch ${branch}: each Table 7 question is raised before it is answered, `
    + `and answered by CASE_COMPLETE (${SEEDS.length} seeded playthroughs)`, async () => {
    const seen = new Set();
    let detours = 0;
    const failures = [];
    const kinds = new Set(); // distinct problems across the failing seeds
    for (const seed of SEEDS) {
      let run;
      try {
        run = await playthrough(seed, branch);
      } catch (err) {
        assert.fail(`seed ${seed} (branch ${branch}): the playthrough threw: ${err.stack ?? err}`);
      }
      const problems = [];
      if (run.final !== 'CASE_COMPLETE') {
        problems.push(`the run ended in ${run.final}, not CASE_COMPLETE`
          + (run.context.error ? `: ${run.context.error.reason} ${run.context.error.message}` : ''));
      } else {
        if (run.context.branch !== branch) problems.push(`the run took branch ${run.context.branch}`);
        problems.push(...questionProblems(run.records, branch));
      }
      for (const problem of problems) kinds.add(problem.replace(/seq \d+/g, 'seq _'));
      if (problems.length > 0) {
        failures.push(`seed ${seed} (reproduce with P18_SEED=${seed} P18_BRANCH=${branch}):\n  `
          + `${problems.join('\n  ')}\n  wrong-repair detours: ${run.stats.wrongChoices}; `
          + `actions: ${run.log.join(', ')}`);
      }
      for (const type of run.stats.accepted) seen.add(type);
      if (run.stats.wrongChoices > 0) detours += 1;
    }
    if (failures.length > 0) {
      assert.fail(`Property 18 failed on branch ${branch} for ${failures.length} of ${SEEDS.length} seeds.\n`
        + `Distinct problems:\n  ${[...kinds].join('\n  ')}\n`
        + `First failing ${Math.min(3, failures.length)}:\n${failures.slice(0, 3).join('\n')}\n`
        + `Failing seeds: ${failures.map((text) => text.match(/^seed (\d+)/)[1]).join(', ')}`);
    }
    if (ONLY_SEED === null && SEEDS.length >= 100) {
      // The generator really varies what the property claims to cover.
      for (const type of ['SKIP', 'ANIMATION_DONE', 'LINE_DONE', 'SKIP_RECORDING']) {
        assert.ok(seen.has(type), `no run used ${type} outside runPath`);
      }
      assert.ok(detours > 0, 'no run took a wrong-repair detour');
    }
  });
}
