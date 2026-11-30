// The level hierarchy (task 13.3). The measured table lives in audio-director.js (offline render in headless
// Chrome). This test computes each cue's peak before spatialisation from the pure renderers and the gain
// constants, so a changed level or renderer cannot slip by unnoticed: if it fails after an intended change,
// re-measure (see the comment above LEVELS) and update the numbers here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BED_LAYERS, CUE_LEVELS_DB as LEVELS, THUNDER } from '../static/audio-director.js';
import { RENDERERS } from '../static/audio-synth.js';

const SOURCE = {
  'S-SLIP': 'slipSlide', 'S-PEN': 'penScratch', 'S-CARBON': 'carbonLift', 'S-SLIP:choice': 'slipChoice', 'S-SLIP:paper': 'slipChoice',
  'S-RING:receiver-lift': 'receiverLift', 'S-SLIP:clink': 'keyClink', 'S-SLIP:knock': 'dullKnock', 'S-SLIP:hook': 'hookTick',
  'S-SLIP:chime': 'evidenceChime', 'S-SLIP:tick': 'evidenceChime', 'S-SLIP:swell': 'apparitionSwell', 'S-SLIP:warm': 'warmResolve',
  'S-SLIP:stitch': 'stitchLow', 'S-SLIP:resolve': 'warmResolve', 'S-FOOT': 'footstep', 'S-MUFFLED': 'muffledBell', 'S-CLEAR': 'clearBell',
};
// Peak in dBFS before the panner, limiter and ceiling, as of the audit; each may move by 1.5 dB.
const EXPECTED = {
  'S-SLIP': -15.9, 'S-PEN': -17.9, 'S-CARBON': -16.9, 'S-SLIP:choice': -13.4, 'S-SLIP:paper': -10.9, 'S-RING:receiver-lift': -13.9,
  'S-SLIP:clink': -17.9, 'S-SLIP:knock': -8.9, 'S-SLIP:hook': -23.1, 'S-SLIP:chime': -3.7, 'S-SLIP:tick': -4.2, 'S-SLIP:swell': -16.1,
  'S-SLIP:warm': -17.1, 'S-SLIP:stitch': -11.2, 'S-SLIP:resolve': -11.1, 'S-FOOT': -8.4, 'S-MUFFLED': -17.9, 'S-CLEAR': -5.9,
};
const peakDb = (data) => 20 * Math.log10(data.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
const rmsDb = (data) => 10 * Math.log10(data.reduce((s, v) => s + v * v, 0) / data.length);

test('level hierarchy: bed far below the cues, the muffled bell far below the Clear_Bell, thunder under −14', () => {
  const estimate = {};
  for (const [cue, source] of Object.entries(SOURCE)) {
    assert.ok(cue in LEVELS, `${cue} has a level`);
    estimate[cue] = LEVELS[cue] + peakDb(RENDERERS[source](24000).channels[0]);
    assert.ok(Math.abs(estimate[cue] - EXPECTED[cue]) <= 1.5, `${cue}: ${estimate[cue].toFixed(1)} dBFS, audited ${EXPECTED[cue]}`);
  }
  // the rain bed, layer by layer (the gust LFO and the wind are left out)
  const power = BED_LAYERS['A-RAIN'].reduce((sum, layer) => sum + 10 ** ((rmsDb(RENDERERS[layer.key](24000).channels[0]) + layer.db) / 10), 0);
  const bedRms = 10 * Math.log10(power);
  assert.ok(bedRms >= -34 && bedRms <= -28, `bed RMS ${bedRms.toFixed(1)} dBFS`);
  for (const cue of Object.keys(SOURCE)) {
    if (cue !== 'S-SLIP:hook') assert.ok(estimate[cue] >= bedRms + 8, `${cue} sits at least 8 dB over the bed`);
  }
  assert.ok(estimate['S-CLEAR'] - estimate['S-MUFFLED'] >= 10, 'the Muffled_Bell is far quieter than the Clear_Bell');
  for (const cue of ['S-SLIP', 'S-PEN', 'S-CARBON', 'S-SLIP:clink', 'S-SLIP:hook', 'S-FOOT', 'S-SLIP:warm', 'S-SLIP:swell']) {
    assert.ok(estimate['S-CLEAR'] - estimate[cue] >= 2.5, `the Clear_Bell is louder than ${cue}`);
  }
  assert.ok(estimate['S-SLIP:hook'] < estimate['S-SLIP:clink'] - 4, 'the tick at the hook is fainter than the key landing');
  const thunder = THUNDER.db + peakDb(RENDERERS.thunderRoll(16000).channels[0]) - 1;
  assert.ok(thunder <= -14, `thunder ${thunder.toFixed(1)} dBFS`);
});
