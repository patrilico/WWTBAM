/* Web Audio player driven by assets/assets.json: one exclusive music track plus short effects. */
(function () {
  'use strict';

  var ctx = null;
  var cues = {};
  var buffers = {};
  var buses = {};
  var track = null;          // the music track that owns the channel
  var wanted = { cue: null, seq: -1, paused: false };
  var settings = { master: 0.8, music: 0.6, sfx: 0.9, muted: false };
  var paused = false;

  var manifest = fetch('/assets/assets.json')
    .then(function (r) { return r.json(); })
    .catch(function (e) { console.warn('Asset configuration unavailable', e); return {}; })
    .then(function (data) { cues = data.cues || {}; return data; });

  function load(name) {
    if (!buffers[name]) {
      buffers[name] = manifest.then(function () {
        var cue = cues[name];
        if (!cue) return null;
        return fetch('/assets/' + cue.file)
          .then(function (r) {
            if (!r.ok) throw new Error(r.status);
            return r.arrayBuffer();
          })
          .then(function (data) {
            return new Promise(function (resolve, reject) { ctx.decodeAudioData(data, resolve, reject); });
          });
      }).catch(function (e) {
        console.warn('Could not load sound "' + name + '"', e);
        return null;
      });
    }
    return buffers[name];
  }

  function or(value, fallback) { return value === undefined ? fallback : value; }

  function applyVolumes() {
    if (!ctx) return;
    buses.master.gain.value = settings.muted ? 0 : settings.master;
    buses.music.gain.value = settings.music;
    buses.sfx.gain.value = settings.sfx;
  }

  function makeSource(buffer, bus) {
    var source = ctx.createBufferSource();
    var gain = ctx.createGain();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(buses[bus] || buses.sfx);
    return { source: source, gain: gain };
  }

  /** Starts (or resumes) the track from its stored position. */
  function sound(t, fadeSeconds) {
    var cue = t.cue;
    var volume = or(cue.volume, 1);
    var node = makeSource(t.buffer, cue.bus || 'music');
    var now = ctx.currentTime;
    node.source.loop = !!cue.loop;
    if (cue.loop) {
      node.source.loopStart = cue.loopStart || 0;
      node.source.loopEnd = cue.loopEnd || t.buffer.duration;
    }
    node.gain.gain.setValueAtTime(0, now);
    node.gain.gain.linearRampToValueAtTime(volume, now + fadeSeconds);
    node.source.start(now, t.position);
    t.node = node;
    t.startedAt = now;
  }

  function silence(t, seconds) {
    if (!t || !t.node) return;
    var node = t.node;
    var now = ctx.currentTime;
    node.gain.gain.cancelScheduledValues(now);
    node.gain.gain.setValueAtTime(node.gain.gain.value, now);
    node.gain.gain.linearRampToValueAtTime(0, now + seconds);
    node.source.stop(now + seconds + 0.05);
    t.node = null;
  }

  function positionOf(t) {
    var at = t.position + (ctx.currentTime - t.startedAt);
    var end = t.cue.loopEnd || t.buffer.duration;
    var start = t.cue.loopStart || 0;
    if (t.cue.loop && at >= end) at = start + ((at - start) % (end - start));
    return at;
  }

  function changeTrack() {
    if (!ctx) return;
    var request = wanted;
    silence(track, 0.5);
    track = null;
    if (!request.cue) return;
    load(request.cue).then(function (buffer) {
      // Another track may have been asked for while this one was loading.
      if (!buffer || request.seq !== wanted.seq || request.cue !== wanted.cue) return;
      var cue = cues[request.cue];
      track = { cue: cue, buffer: buffer, position: 0, node: null, startedAt: 0 };
      if (!wanted.paused) sound(track, or(cue.fadeIn, 0.05));
    });
  }

  function applyTrackPause() {
    if (!ctx || !track) return;
    if (wanted.paused && track.node) {
      track.position = positionOf(track);
      silence(track, 0.25);
    } else if (!wanted.paused && !track.node && track.position < track.buffer.duration) {
      sound(track, 0.25);
    }
  }

  window.GameAudio = {
    manifest: manifest,
    /** Must be called from a click or key press. */
    unlock: function () {
      var AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return Promise.resolve(false);
      if (!ctx) {
        ctx = new AudioContext();
        ['master', 'music', 'sfx'].forEach(function (n) { buses[n] = ctx.createGain(); });
        buses.music.connect(buses.master);
        buses.sfx.connect(buses.master);
        buses.master.connect(ctx.destination);
        applyVolumes();
        manifest.then(function () { Object.keys(cues).forEach(load); });
        changeTrack();
      }
      return ctx.resume().then(function () {
        if (paused) ctx.suspend();
        return true;
      });
    },
    get enabled() { return !!ctx; },
    setSettings: function (next) {
      settings = next;
      applyVolumes();
    },
    setMusic: function (music) {
      var same = music.seq === wanted.seq && music.cue === wanted.cue;
      wanted = { cue: music.cue, seq: music.seq, paused: !!music.paused };
      if (same) applyTrackPause();
      else changeTrack();
    },
    setPaused: function (value) {
      if (value === paused) return;
      paused = value;
      if (!ctx) return;
      if (value) ctx.suspend();
      else ctx.resume();
    },
    play: function (name) {
      if (!ctx || paused) return;
      var requested = ctx.currentTime;
      load(name).then(function (buffer) {
        // Skip effects that arrive far too late to still make sense.
        if (!buffer || ctx.currentTime - requested > 1.5) return;
        var cue = cues[name];
        var node = makeSource(buffer, cue.bus || 'sfx');
        node.gain.gain.value = or(cue.volume, 1);
        node.source.start();
      });
    }
  };
})();
