/* Bounded media retry lifecycle. Never a network classifier or a media identity checker. */
(function (global) {
  'use strict';
  const STARTUP_MS = {direct: 8000, web: 12000, live: 10000};
  const LIVE_BACKOFF_MS = [2000, 5000, 10000];
  const WAIT_MS = [2000, 5000, 10000, 20000, 30000, 60000];

  function create({mode, events, onStart, onAbandon = () => {}, onWait = () => {},
                   onMetric = () => {}, clock = {now: Date.now, set: (...args) => setTimeout(...args), clear: (id) => clearTimeout(id)}}) {
    if (mode !== 'vod' && mode !== 'live') throw new TypeError('mode');
    let active = true;
    let listening = false;
    let attempt = null;
    let wait = null;
    let serial = 0;
    let timer = null;
    let options = [];
    let preferred = null;
    let failedFrom = null;
    let visited = new Set();
    let switches = 0;
    let sameRetries = 0;
    let waitStep = 0;
    let point = null;
    let failedAt = null;
    let liveCurrent = null;
    let preferManual = false;
    let held = false;
    let heldFailure = null;
    const id = (item) => item.key;
    const known = (item) => item && options.some((line) => id(line) === id(item));
    const current = (token) => active && attempt?.token === token;

    function cancelTimer() {
      if (timer) clock.clear(timer.handle);
      timer = null;
    }
    function after(ms, fn) {
      cancelTimer();
      const ticket = {};
      timer = ticket;
      ticket.handle = clock.set(() => {
        if (timer !== ticket || !active) return;
        timer = null;
        fn();
      }, ms);
    }
    function abandon(reason) {
      cancelTimer();
      const previous = attempt;
      attempt = null; // invalidate before teardown, including synchronous Hls events
      if (previous) onAbandon(previous.token, reason);
    }
    function begin(line, why) {
      if (!active || !known(line)) return;
      abandon();
      if (!active) return;
      wait = null;
      const token = ++serial;
      attempt = {token, line, why, started: clock.now(), advanced: false, webLoaded: false, armed: false};
      visited.add(id(line));
      if (mode === 'live') liveCurrent = line;
      try {
        const ack = onStart({token, line, reason: why, checkpoint: line.kind === 'direct' ? point : null});
        if (ack?.catch) ack.catch(() => fail(token, 'fatal'));
      } catch (_) {
        fail(token, 'fatal');
      }
      return token;
    }
    // Resolve/install can be asynchronous. Call on selection to include resolver, or after replacing media
    // when a separately bounded resolver is in use. Explicit user play arms an autoplay-blocked attempt.
    function arm(token) {
      if (held || !current(token) || attempt.armed || attempt.advanced || attempt.webLoaded) return false;
      attempt.armed = true;
      after(STARTUP_MS[attempt.line.kind], () => fail(token, 'startup-timeout'));
      return true;
    }
    function disarm(token) {
      if (!current(token)) return;
      cancelTimer();
      attempt.armed = false;
    }
    function inRound({resetPoint = false, user = false} = {}) {
      visited = new Set();
      switches = 0;
      sameRetries = 0;
      if (user) waitStep = 0;
      if (resetPoint) point = null;
    }
    function recover(why) {
      if (!active || !preferred) return;
      inRound({user: why === 'manual-retry'});
      // Periodic probes retry one preferred/current line, not an endless rotation. A confirmed
      // online signal or manual retry can start a new bounded round.
      if (why === 'scheduled-retry') {
        switches = mode === 'live' ? 3 : 2;
        if (mode === 'live') sameRetries = LIVE_BACKOFF_MS.length;
      }
      // On a real user choice restore that line first. Otherwise resume selected live channel
      // or the previous/current VOD line if present.
      const target = mode === 'live' || preferManual || why === 'online' ? preferred : (failedFrom || preferred);
      return begin(target, why);
    }
    function setWait(reason) {
      if (!active) return;
      const delay = WAIT_MS[Math.min(waitStep++, WAIT_MS.length - 1)];
      const value = {kind: 'exhausted', delay, reason};
      wait = value;
      onWait(value);
      if (active && wait === value) after(delay, () => recover('scheduled-retry'));
    }
    function fail(token, reason = 'fatal') {
      if (!current(token)) return false;
      if (held) { heldFailure = {token,reason}; return false; }
      const previous = attempt;
      failedFrom = previous.line;
      if (failedAt === null && previous.line.kind !== 'web') failedAt = clock.now();
      abandon(reason);
      if (!active) return true;
      if (mode === 'live') {
        if (sameRetries < LIVE_BACKOFF_MS.length) {
          const delay = LIVE_BACKOFF_MS[sameRetries++];
          const value = {kind: 'same-channel', delay, reason};
          wait = value;
          onWait(value);
          if (active && wait === value) after(delay, () => begin(previous.line, 'same-channel-retry'));
          return true;
        }
        const next = options.find((line) => !visited.has(id(line)));
        if (switches < 3 && next) {
          switches++;
          sameRetries = 0;
          begin(next, 'live-fallback');
          return true;
        }
      } else {
        const next = options.find((line) => !visited.has(id(line)));
        // Allow manual selection the full 8s/12s startup budget; only a real fatal or expired attempt can displace it.
        // All automatic candidate changes, including fatal and iframe timeout, share the same cap.
        if (switches < 2 && next) {
          switches++;
          begin(next, reason === 'fatal' ? 'fatal-fallback' : reason === 'stall' ? 'stall-fallback' : 'startup-fallback');
          return true;
        }
      }
      setWait(reason);
      return true;
    }
    function progressed(token, checkpoint) {
      if (!current(token) || attempt.line.kind === 'web') return false;
      if (attempt.line.kind === 'direct' && checkpoint != null) point = checkpoint;
      if (attempt.advanced) return true;
      attempt.advanced = true;
      cancelTimer();
      const now = clock.now();
      const recovered = failedAt === null ? null : now - failedAt;
      failedAt = null;
      sameRetries = 0; // a live channel recovered, later outage gets a fresh same-channel grace period
      waitStep = 0;
      onMetric({kind: 'first-confirmed-progress', startupMs: now - attempt.started, recoveryMs: recovered});
      return true;
    }
    function clearProgress(token) {
      if (!current(token) || attempt.line.kind !== 'direct') return false;
      point = null;
      return true;
    }
    function loadedWeb(token) {
      if (!current(token) || attempt.line.kind !== 'web') return false;
      attempt.webLoaded = true;
      cancelTimer(); // iframe onload proves the document loaded, not that the media started
      return true;
    }
    function online() {
      // Connectivity-restored event is only a retry signal. Never gate playback on network type or read navigator.onLine.
      if (held) return;
      if (active && wait?.kind === 'same-channel' && liveCurrent) begin(liveCurrent, 'online');
      else if (active && wait?.kind === 'exhausted') recover('online');
    }
    function choose(lines, choice, {manual = false, keepCheckpoint = false, checkpoint} = {}) {
      if (!active) return;
      if (!Array.isArray(lines) || !choice || lines.some((l) => !l || typeof l.key !== 'string' ||
          (mode === 'live' ? l.kind !== 'live' : !['direct', 'web'].includes(l.kind))) ||
          new Set(lines.map(id)).size !== lines.length || !lines.some((l) => id(l) === id(choice))) {
        throw new TypeError('eligible and unique lines required; page-only live channels belong outside the controller');
      }
      options = lines.slice();
      preferred = options.find((line) => id(line) === id(choice));
      failedFrom = null;
      failedAt = null;
      preferManual = manual;
      held = false;
      heldFailure = null;
      inRound({resetPoint: !keepCheckpoint, user: true});
      if (checkpoint !== undefined) point = checkpoint;
      if (!listening && events) { events.addEventListener('online', online); listening = true; }
      return begin(preferred, manual ? 'manual' : 'initial');
    }
    function hold() {
      if (!active || held) return;
      held = true;
      cancelTimer();
    }
    function release() {
      if (!active || !held) return;
      held = false;
      const failure = heldFailure;
      heldFailure = null;
      if (failure && current(failure.token)) fail(failure.token, failure.reason);
      else if (attempt?.armed && !attempt.advanced) { attempt.armed = false; arm(attempt.token); }
      else if (wait?.kind === 'exhausted') after(wait.delay, () => recover('scheduled-retry'));
      else if (wait?.kind === 'same-channel') after(wait.delay, () => begin(liveCurrent,'same-channel-retry'));
    }
    function close() {
      if (!active) return;
      active = false;
      wait = null;
      point = null;
      abandon();
      if (listening) events.removeEventListener('online', online);
      listening = false;
    }
    return {choose, current, arm, disarm, fail, progressed, clearProgress, loadedWeb, hold, release, close,
      retry: () => active && wait && !held ? recover('manual-retry') : undefined};
  }

  const api = {create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.LiteFlixRecovery = api;
})(typeof window === 'undefined' ? globalThis : window);
