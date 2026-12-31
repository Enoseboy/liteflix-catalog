/* Verified VOD checkpoints: bounded local persistence plus safe line-change seeking. */
(function (global) {
  'use strict';
  const WAIT_MS = 7000;
  const EVENTS = ['loadedmetadata', 'durationchange', 'loadeddata', 'progress',
    'canplay', 'playing', 'timeupdate', 'seeking', 'seeked', 'pause', 'waiting', 'ended', 'error'];
  const EDITION = /导演剪辑|加长|未删减|删减|剧场版|重制|director['’]?s?\s*cut|extended|unrated|uncut|theatrical|remaster/gi;
  const normalize = (x) => String(x || '').normalize('NFKC').toLowerCase().replace(/[\W_]+/gu, (s) =>
    [...s].filter((c) => /[\p{L}\p{N}]/u.test(c)).join(''));
  const finiteVod = (d) => Number.isFinite(d) && d >= 5;
  const yearOf = (x) => String(x || '').match(/^\d{4}$/)?.[0] || '';

  function scope(media, ctx) {
    return JSON.stringify([String(media.key), media.type, Number(ctx.season), Number(ctx.episode)]);
  }

  function variant(media, ctx, res) {
    const type = media.type;
    const vodTitle = String(res.vodName || '');
    const year = yearOf(res.vodYear);
    const expectedYear = yearOf(media.year);
    const title = normalize(vodTitle);
    const text = [vodTitle, res.remark, res.label, res.source].join(' ');
    const edition = [...new Set((text.match(EDITION) || []).map(normalize))].sort().join('|');
    const tv = type === 'tv';
    const trial = res.trial === true || /预告|花絮|片段|特辑|试看|trailer|preview|teaser/i.test(text);
    // Scope ties the (media, season, episode) selection, but never treats a fallback array index as proof.
    // Without an explicit source season for seasons 2+, conservative cross-source resume is disabled.
    const ordinal = Number(ctx.season);
    const season = vodTitle.match(/第\s*([零一二三四五六七八九十\d]+)\s*季|\bseason\s*(\d+)\b/i);
    const seasonText = season && (season[1] || season[2]);
    const chinese = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const declared = seasonText ? (/^\d+$/.test(seasonText) ? Number(seasonText) : chinese.indexOf(seasonText)) : 1;
    const knownEpisode = tv && res.episodeExplicit === true && res.episodeNumber === Number(ctx.episode);
    const plausibleVOD = !trial && (tv ? knownEpisode && ordinal === declared
      : type === 'movie' && Number(res.total) === 1 && Number(ctx.episode) === 1);
    return {scope: scope(media, ctx), site: String(res.site.id), asset: String(res.vodId || ''),
      path: String(res.url || ''), title, year, edition,
      matchable: plausibleVOD && !!title && !!year && (!expectedYear || year === expectedYear)};
  }

  function compatible(from, to) {
    if (!from || !to || from.scope !== to.scope || !from.path || !to.path) return false;
    // The exact URL on the same provider is useful even when its title or episode metadata is incomplete.
    // An existing explicit mismatch never permits a seek across different URLs.
    if (from.site === to.site && from.path === to.path) return from.edition === to.edition;
    return from.matchable && to.matchable && from.title === to.title && from.year === to.year &&
      from.edition === to.edition && (from.site !== to.site || (from.asset && from.asset === to.asset));
  }

  function targetFor(checkpoint, duration, ranges) {
    if (!finiteVod(duration) || !checkpoint || !finiteVod(checkpoint.duration) ||
        !Number.isFinite(checkpoint.at) || checkpoint.at < 1.5) return {kind: 'wait'};
    // No percent mapping or clamping into a different edit or exiting near end credits.
    if (Math.abs(checkpoint.duration - duration) > Math.min(8, Math.max(2, duration * .02)) ||
        checkpoint.at >= Math.min(duration, checkpoint.duration) - 1) return {kind: 'mismatch'};
    for (let i = 0; ranges && i < ranges.length; i++) {
      if (ranges.start(i) <= checkpoint.at && checkpoint.at < ranges.end(i) - .15) {
        return {kind: 'seek', at: checkpoint.at};
      }
    }
    return {kind: 'wait'};
  }

  const STORAGE_KEY = 'liteflix-resume-v1';
  let storageGeneration = 0;
  // Keep incompatible editions separately; a failed replacement must not erase a good stop.
  function createPersistence(storage, now = () => Date.now()) {
    function valid(p) {
      return p && p.identity && typeof p.identity.scope === 'string' &&
        typeof p.identity.path === 'string' && p.identity.path &&
        finiteVod(p.duration) && Number.isFinite(p.at) && p.at >= 0 && p.at < p.duration - 1;
    }
    function same(from, to) {
      if (!compatible(from, to)) return false;
      // Across process lifetimes even a provider may recycle a URL for another film.
      return ['title', 'year', 'asset'].every(k => from[k] === to[k] ||
        (k === 'asset' && from.site !== to.site));
    }
    function read() {
      try {
        const data = JSON.parse(storage.getItem(STORAGE_KEY) || '[]');
        return Array.isArray(data) ? data.filter(valid).slice(0, 200) : [];
      } catch { return []; }
    }
    function write(rows) { try { storage.setItem(STORAGE_KEY, JSON.stringify(rows)); } catch {} }
    return {
      generation() { return storageGeneration; },
      get(identity) { const point = read().find(p => same(p.identity, identity)); return point?.at >= 1.5 ? point : null; },
      getLocal(identity) {
        const point = read().find(p => p.identity.site === identity.site && same(p.identity, identity));
        return point?.at >= 1.5 ? point : null;
      },
      put(point) {
        if (!valid(point)) return;
        write([{...point, savedAt: now()}, ...read().filter(p => p.identity.site !== point.identity.site || !same(p.identity, point.identity))].slice(0, 200));
      },
      remove(identity, duration) {
        write(read().filter(p => !same(p.identity, identity) ||
          (p.identity.site !== identity.site && finiteVod(duration) &&
           targetFor(p, duration, null).kind === 'mismatch')));
      },
      clear() { storageGeneration++; try { storage.removeItem(STORAGE_KEY); } catch {} }
    };
  }

  function bind(video, identity, incoming, options) {
    const { current, onSettled, onConfirmed, onInterrupted, onClear } = options;
    const defer = options.setTimer || setTimeout;
    const cancel = options.clearTimer || clearTimeout;
    let original = compatible(incoming?.identity, identity) ? incoming : null;
    // A different cut can reject the carried time. Keep the target site's own stop available.
    const local = () => {
      const p = options.localPoint?.();
      return p?.identity?.site === identity.site && compatible(p.identity, identity) ? p : null;
    };
    if (!original && incoming?.identity?.scope === identity.scope) original = local();
    let phase = original ? 'pending' : 'ready';
    let attempted = null;
    let adjusted = false;
    // MSE seekable can span holes. Only correct our own still-pending seek once,
    // by at most 200 ms including a 30 ms margin inside the next buffered range.
    function checkGap() {
      if (!valid() || phase !== 'seeking' || adjusted || !video.seeking ||
          Math.abs(video.currentTime - attempted) > .005) return;
      const ranges = video.buffered;
      for (let i = 0; ranges && i < ranges.length; i++) {
        if (ranges.end(i) <= attempted) continue;
        const start = ranges.start(i);
        const next = start + .03;
        if (start <= attempted || next - attempted > .2 || next >= ranges.end(i) ||
            targetFor({...original, at: next}, video.duration, video.seekable).kind !== 'seek') return;
        adjusted = true;
        const previous = attempted;
        attempted = next;
        try { video.currentTime = next; } catch { attempted = previous; }
        return;
      }
    }
    let dead = false;
    let verified = null;
    let played = false;
    let sample = null;
    let timer = null;
    let announced = false;
    let isLive = false;
    let lastSavedAt = -Infinity;
    let savedPoint = null;
    let userSeek = false;
    function flush() {
      if (!valid() || isLive || video.seeking || !verified || verified === savedPoint) return;
      options.onCheckpoint?.(verified);
      savedPoint = verified;
      lastSavedAt = (options.now || Date.now)();
    }
    function valid() { return !dead && current(); }
    function done(reason) {
      if (timer !== null) cancel(timer);
      timer = null;
      phase = 'ready';
      // Retain a just-seeked checkpoint until this line proves forward playback, in case loading fails again.
      if (reason !== 'resumed') original = null;
      if (valid()) onSettled(reason);
    }
    function inspect() {
      if (!valid() || phase !== 'pending') return;
      if (video.duration === Infinity) { done('live'); return; }
      let t = targetFor(original, video.duration, video.seekable);
      if (t.kind === 'mismatch' && original.identity.site !== identity.site) {
        const own = local();
        if (own) {
          original = own;
          t = targetFor(original, video.duration, video.seekable);
        }
      }
      if (t.kind === 'mismatch') { done('duration'); return; }
      if (t.kind !== 'seek') return;
      if (Math.abs(video.currentTime - t.at) <= .4 && !video.seeking) { done('resumed'); return; }
      phase = 'seeking';
      attempted = t.at;
      try { video.currentTime = t.at; } catch {
        if (phase === 'seeking') { phase = 'pending'; attempted = null; }
      }
    }
    function confirm() {
      if (!valid() || phase !== 'ready' || !played || video.seeking || video.paused ||
          video.readyState < 2 || !video.videoWidth || !video.videoHeight ||
          !Number.isFinite(video.currentTime)) return;
      const pos = video.currentTime;
      if (sample === null || pos < sample) { sample = pos; return; }
      if (pos - sample < .07) return;
      sample = pos;
      if (!isLive && finiteVod(video.duration)) {
        verified = { at: pos, duration: video.duration, identity };
        original = null;
        if ((options.now || Date.now)() - lastSavedAt >= 5000) flush();
      }
      if (!announced) { announced = true; onConfirmed(); }
    }
    function event(e) {
      if (!valid()) return;
      const type = e.type;
      if (type === 'playing') {
        played = true;
        sample = video.currentTime;
      }
      if (type === 'pause' || type === 'waiting' || type === 'error' || type === 'ended') {
        if (type !== 'ended') flush();
        if (announced || type === 'error' || type === 'ended') onInterrupted?.(type);
        announced = played = false;
        sample = null;
        if (type === 'ended') {
          verified = original = null;
          onClear?.('ended');
        }
        return;
      }
      if (e.type === 'seeking') {
        // Only an already verified current line can persist an explicit seek.
        // Our automatic restore runs in phase=seeking and must never grant this permission.
        userSeek = phase === 'ready' && !!verified && !isLive;
        if (announced) onInterrupted?.('seeking');
        announced = false;
        sample = null;
        // A gesture on a pending replacement takes priority over automatic resume.
        if (phase === 'pending' || (phase === 'seeking' && Math.abs(video.currentTime - attempted) > 1.5)) {
          done('manual');
        }
        return;
      }
      if (e.type === 'seeked' && phase === 'seeking') {
        if (Math.abs(video.currentTime - attempted) <= 1.5) done('resumed');
        else done('manual');
        return;
      }
      if (e.type === 'seeked') {
        sample = video.currentTime;
        if (userSeek && !video.seeking && finiteVod(video.duration) &&
            Number.isFinite(sample) && sample >= 0 && sample < video.duration - 1) {
          verified = { at: sample, duration: video.duration, identity };
          original = null;
          flush();
        }
        userSeek = false;
      }
      if (phase === 'pending') inspect();
      if (type === 'progress') checkGap();
      if (e.type === 'timeupdate') confirm();
    }
    EVENTS.forEach((name) => video.addEventListener(name, event));
    if (original) {
      timer = defer(() => { if (valid() && phase !== 'ready') done('timeout'); }, WAIT_MS);
    }
    return {
      initial: original ? 'pending' : incoming ? 'identity' : 'fresh',
      checkGap,
      flush,
      allowsPlay: () => valid() && phase === 'ready',
      checkpoint: () => valid() && !isLive ? verified || original : null,
      onLive: () => {
        if (!valid()) return;
        isLive = true;
        verified = original = null;
        onClear?.('live');
        if (phase !== 'ready') done('live');
      },
      dispose: () => {
        dead = true;
        if (timer !== null) cancel(timer);
        EVENTS.forEach((name) => video.removeEventListener(name, event));
      }
    };
  }
  const api = { scope, variant, compatible, targetFor, bind, createPersistence, STORAGE_KEY, WAIT_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.LiteFlixResume = api;
})(typeof window === 'undefined' ? globalThis : window);
