'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const R = require('../app/playback-recovery.js');

const src = fs.readFileSync(path.join(__dirname, '../app/app.js'), 'utf8');
const gate = src.match(/const nudge = \(\) => \{[\s\S]*?\r?\n    \};\r?\n    const requestPlayNow = \(\) => \{[\s\S]*?\r?\n    \};/);
assert.ok(gate, 'mounted VOD startup gate is present');

function startup({duration, end, elapsed = 4000, readyState = 4}) {
  const calls = [];
  const v = {
    paused: true, ended: false, error: null, currentTime: 0, duration, readyState,
    buffered: {length: 1, start: () => 0, end: () => end},
    play() { calls.push('play'); this.paused = false; return Promise.resolve(); }
  };
  const context = {
    v, RECOVERY: R, bornAt: 1000, Date: {now: () => 1000 + elapsed},
    current: () => true, session: {allowsPlay: () => true},
    state: {directFailed: false}, inPlay: false, started: false, manualPlay: false,
    setPlayerWaiting() {}, setStatus() {}, removeOverlay() {}, showOverlay() {}
  };
  vm.createContext(context);
  vm.runInContext(gate[0] + '\nthis.gate = {nudge, requestPlayNow};', context);
  return {v, calls, gate: context.gate};
}

test('finite last fragment a few microseconds short of duration starts automatically', async () => {
  const x = startup({duration: 5.999999, end: 5.999999});
  x.gate.nudge();
  await Promise.resolve();
  assert.deepEqual(x.calls, ['play']);
});

test('long media stays gated at 5.9 seconds, then manual play uses the same player', async () => {
  const x = startup({duration: 3600, end: 5.94});
  x.gate.nudge();
  assert.deepEqual(x.calls, []);
  x.gate.requestPlayNow();
  await Promise.resolve();
  assert.deepEqual(x.calls, ['play']);
});

test('manual play still waits until a decodable frame exists', () => {
  const x = startup({duration: 3600, end: 5.94, readyState: 1});
  x.gate.requestPlayNow();
  assert.deepEqual(x.calls, []);
  x.v.readyState = 2;
  x.gate.nudge();
  assert.deepEqual(x.calls, ['play']);
});
