const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const R = require('../app/playback-resume.js');

const m = { key: 'local-test-id', name: '外测试剧', type: 'tv', year: 2026 };
const ep = { season: 1, episode: 2 };
const res = (id, extra = {}) => ({
  site: { id }, vodId: '001', vodName: '外测试剧', vodYear: '2026', episodeExplicit: true,
  episodeNumber: 2, total: 12, label: '第2集', url: 'https://fixture.invalid/' + id + '.m3u8',
  ...extra
});
const a = R.variant(m, ep, res('a'));
const b = R.variant(m, ep, res('b'));
const checkpoint = (identity = a) => ({ identity, at: 42, duration: 100 });
const ranges = (...pairs) => ({ length: pairs.length, start: i => pairs[i][0], end: i => pairs[i][1] });
class Video extends EventTarget {
  constructor() {
    super();
    Object.assign(this, { duration: NaN, seekable: ranges(), paused: true, seeking: false,
      readyState: 0, videoWidth: 0, videoHeight: 0 });
    this.at = 0;
    this.seeks = [];
  }
  get currentTime() { return this.at; }
  set currentTime(to) { this.seeks.push(to); this.at = to; this.seeking = true; }
  emit(type) { this.dispatchEvent(new Event(type)); }
  media(duration = 100, seekable = ranges([0, 100])) {
    Object.assign(this, { duration, seekable, readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    this.emit('loadedmetadata');
  }
  sample(at) { this.at = at; this.emit('timeupdate'); }
}
function fake(incoming, identity = b) {
  const video = new Video();
  const results = [];
  let current = true;
  let elapsed;
  const state = R.bind(video, identity, incoming, {
    current: () => current,
    onSettled: (r) => results.push(r),
    onConfirmed: () => results.push('confirmed'),
    onClear: () => results.push('clear'),
    setTimer: (f, ms) => { assert.equal(ms, R.WAIT_MS); elapsed = f; return 1; },
    clearTimer: (n) => assert.equal(n, 1)
  });
  return { video, state, results, expire: () => { if (elapsed) elapsed(); },
    endOwner: () => { current = false; } };
}

test('same verified title/year/episode applies to independent catalog ids', () => {
  assert.equal(R.compatible(a, b), true);
  assert.equal(R.compatible(a, R.variant(m, ep, res('b', { vodId: '999' }))), true);
});

test('scope, year, alternate cuts, trailers and inferred episodes fail closed', () => {
  const other = [
    R.variant({...m, key:'other-title'}, ep, res('b')),
    R.variant(m, {...ep, episode: 3}, res('b', {episodeNumber:3})),
    R.variant(m, {...ep, season: 2}, res('b')),
    R.variant(m, ep, res('b', {vodYear:'2024'})),
    R.variant(m, ep, res('b', {vodYear:''})),
    R.variant(m, ep, res('b', {vodName:'旁支故事'})),
    R.variant(m, ep, res('b', {label:'第2集导演剪辑版'})),
    R.variant(m, ep, res('b', {trial:true})),
    R.variant(m, ep, res('b', {episodeExplicit:false})),
    R.variant(m, ep, res('b', {episodeNumber:1}))
  ];
  for (const id of other) assert.equal(R.compatible(a, id), false);
});

test('same URL reload can use the active instance, change of asset at same provider cannot', () => {
  const missingYear = R.variant(m, ep, res('a', {vodName:'',vodYear:''}));
  assert.equal(R.compatible(a, missingYear), true);
  const replacement = R.variant(m, ep, res('a', {vodId:'different',url:'https://fixture.invalid/different.m3u8'}));
  assert.equal(R.compatible(a, replacement), false);
});

test('duration, genuine seekable ranges and near-end check', () => {
  assert.deepEqual(R.targetFor(checkpoint(), 100, ranges([0, 30], [40, 99])), { kind: 'seek', at: 42 });
  assert.equal(R.targetFor(checkpoint(), 100, ranges([0, 30], [55, 99])).kind, 'wait');
  assert.equal(R.targetFor(checkpoint(), 75, ranges([0,75])).kind, 'mismatch');
  assert.equal(R.targetFor({...checkpoint(), at: 99.4}, 100, ranges([0,100])).kind, 'mismatch');
  assert.equal(R.targetFor(checkpoint(), Infinity, ranges([0,100])).kind, 'wait');
});

test('does not seek on metadata alone; seeks once when range exists; waits for seeked', () => {
  const { video, state, results } = fake(checkpoint());
  assert.equal(state.initial, 'pending');
  assert.equal(state.allowsPlay(), false);
  video.media(100, ranges([0, 20]));
  assert.deepEqual(video.seeks, []);
  video.seekable = ranges([0, 100]);
  video.emit('progress');
  video.emit('canplay');
  assert.deepEqual(video.seeks, [42]);
  assert.equal(state.allowsPlay(), false);
  video.seeking = false;
  video.emit('seeked');
  assert.deepEqual(results, ['resumed']);
  assert.equal(state.allowsPlay(), true);
  assert.equal(state.checkpoint().at, 42);
});

test('checkpoint advances only on decoded, playing, non-seeking movement', () => {
  const {video, state, results} = fake(null);
  video.media();
  video.sample(3);
  assert.equal(state.checkpoint(), null);
  video.paused = false;
  video.emit('playing');
  video.sample(4);
  assert.equal(state.checkpoint().at, 4);
  video.sample(4.2);
  assert.equal(state.checkpoint().at, 4.2);
  video.seeking = true;
  video.emit('seeking');
  video.sample(72);
  assert.equal(state.checkpoint().at, 4.2);
  video.seeking = false;
  video.emit('seeked');
  video.sample(72.01);
  assert.equal(state.checkpoint().at, 4.2);
  video.sample(72.3);
  assert.equal(state.checkpoint().at, 72.3);
  video.emit('ended');
  assert.equal(state.checkpoint(), null);
  assert.deepEqual(results, ['confirmed', 'confirmed', 'clear']);
});

test('retains verified old checkpoint across an unstarted intermediate replacement', () => {
  const old = checkpoint();
  const { video, state } = fake(old);
  video.media(100, ranges([0,18]));
  assert.equal(state.checkpoint(), old);
  video.seekable = ranges([0,100]);
  video.emit('canplay');
  assert.equal(state.checkpoint(), old);
  video.seeking = false;
  video.emit('seeked');
  video.paused = false;
  video.emit('playing');
  video.sample(42.1);
  video.sample(42.3);
  assert.equal(state.checkpoint().identity, b);
});

test('timeout or duration mismatch lets source play normally without an old seek', () => {
  const t = fake(checkpoint());
  t.video.media(100, ranges([0, 4]));
  t.expire();
  t.video.seekable = ranges([0,100]);
  t.video.emit('progress');
  assert.deepEqual(t.results, ['timeout']);
  assert.deepEqual(t.video.seeks, []);
  assert.equal(t.state.allowsPlay(), true);
  const d = fake(checkpoint());
  d.video.media(35, ranges([0,35]));
  assert.deepEqual(d.results, ['duration']);
  assert.equal(d.state.checkpoint(), null);
});

test('live HLS marker invalidates inherited position even when live window has a finite duration', () => {
  const f = fake(checkpoint());
  f.state.onLive();
  f.video.media();
  f.video.paused = false;
  f.video.emit('playing');
  f.video.sample(44);
  f.video.sample(45);
  assert.deepEqual(f.video.seeks, []);
  assert.equal(f.state.checkpoint(), null);
  assert.equal(f.state.allowsPlay(), true);
});

test('user seek and obsolete mounted media events cannot overwrite current playback', () => {
  const f = fake(checkpoint());
  f.video.emit('seeking');
  f.video.media();
  assert.deepEqual(f.results, ['manual']);
  assert.deepEqual(f.video.seeks, []);
  const old = fake(checkpoint());
  old.endOwner();
  old.video.media();
  old.expire();
  old.video.emit('ended');
  assert.deepEqual(old.results, []);
  old.state.dispose();
  assert.equal(old.state.allowsPlay(), false);
});

test('offline cache and packaged Android assets include the resume runtime', () => {
  const assets = fs.readFileSync(path.join(__dirname, '../app/android/build.ps1'), 'utf8');
  assert.match(assets, /\$webFiles = @\([^\n]*'playback-resume\.js'/);
});
