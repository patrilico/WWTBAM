'use strict';
/**
 * Synthesises the original soundtrack and effects as WAV files under assets/.
 * Existing files are kept, so your replacements are safe; use --force to overwrite.
 */
const fs = require('node:fs');
const path = require('node:path');

const SR = 32000;
const TAU = Math.PI * 2;
const ASSETS = path.join(__dirname, '..', 'assets');

let seed = 1;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

const NOTES = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
function hz(name) {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(name);
  return 440 * Math.pow(2, (NOTES[m[1]] + (Number(m[2]) + 1) * 12 - 69) / 12);
}

function track(seconds) {
  const n = Math.ceil(seconds * SR);
  return { l: new Float32Array(n), r: new Float32Array(n), seconds };
}

function polyBlep(t, dt) {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** A pitched voice with envelope, one-pole low-pass sweep, glide, vibrato and unison detune. */
function tone(tr, o) {
  const {
    t = 0, dur = 1, freq, type = 'sine', gain = 0.2, attack = 0.01, release = 0.1, decay = 0,
    pan = 0, voices = 1, detune = 0, cutoff = 0, cutoffEnd = 0, glideTo = 0, vibrato = 0, tremolo = 0
  } = o;
  const start = Math.floor(t * SR);
  const length = Math.floor((dur + release) * SR);
  for (let v = 0; v < voices; v++) {
    const spread = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1;
    const ratio = Math.pow(2, (spread * detune) / 1200);
    const p = Math.max(-1, Math.min(1, pan + spread * 0.6));
    const gl = Math.cos(((p + 1) * Math.PI) / 4) * gain / Math.sqrt(voices);
    const gr = Math.sin(((p + 1) * Math.PI) / 4) * gain / Math.sqrt(voices);
    let phase = rand();
    let low = 0;
    let low2 = 0;
    for (let i = 0; i < length && start + i < tr.l.length; i++) {
      const s = i / SR;
      let f = freq * ratio;
      if (glideTo) f *= Math.pow(glideTo / freq, Math.min(1, s / dur));
      if (vibrato) f *= 1 + Math.sin(TAU * 5.2 * s) * vibrato;
      const dt = f / SR;
      phase += dt;
      if (phase >= 1) phase -= 1;
      let x;
      if (type === 'saw') x = 2 * phase - 1 - polyBlep(phase, dt);
      else if (type === 'square') x = (phase < 0.5 ? 1 : -1) + polyBlep(phase, dt) - polyBlep((phase + 0.5) % 1, dt);
      else if (type === 'tri') x = 1 - 4 * Math.abs(phase - 0.5);
      else x = Math.sin(TAU * phase);
      if (cutoff) {
        const c = cutoffEnd ? cutoff * Math.pow(cutoffEnd / cutoff, Math.min(1, s / dur)) : cutoff;
        const a = 1 - Math.exp((-TAU * c) / SR);
        low += a * (x - low);
        low2 += a * (low - low2);
        x = low2;
      }
      let env = s < attack ? s / attack : 1;
      if (decay) env *= Math.exp(-Math.max(0, s - attack) / decay);
      if (s > dur) env *= Math.max(0, 1 - (s - dur) / release);
      if (tremolo) env *= 0.75 + 0.25 * Math.sin(TAU * tremolo * s);
      tr.l[start + i] += x * env * gl;
      tr.r[start + i] += x * env * gr;
    }
  }
}

function noise(tr, o) {
  const { t = 0, dur = 0.5, gain = 0.2, attack = 0.005, decay = 0.2, lp = 8000, lpEnd = 0, hp = 0, pan = 0 } = o;
  const start = Math.floor(t * SR);
  const length = Math.floor(dur * SR);
  let low = 0;
  let slow = 0;
  let lowR = 0;
  let slowR = 0;
  const hpA = hp ? 1 - Math.exp((-TAU * hp) / SR) : 0;
  for (let i = 0; i < length && start + i < tr.l.length; i++) {
    const s = i / SR;
    const c = lpEnd ? lp * Math.pow(lpEnd / lp, s / dur) : lp;
    const a = 1 - Math.exp((-TAU * c) / SR);
    low += a * (rand() * 2 - 1 - low);
    lowR += a * (rand() * 2 - 1 - lowR);
    slow += hpA * (low - slow);
    slowR += hpA * (lowR - slowR);
    let env = s < attack ? s / attack : decay ? Math.exp(-(s - attack) / decay) : 1;
    env *= Math.min(1, (dur - s) / 0.02);
    tr.l[start + i] += (low - slow) * env * gain * (1 - Math.max(0, pan));
    tr.r[start + i] += (lowR - slowR) * env * gain * (1 + Math.min(0, pan));
  }
}

// ---------- instruments ----------

const kick = (tr, t, gain = 0.7) => {
  tone(tr, { t, dur: 0.35, freq: 110, glideTo: 38, gain, attack: 0.003, decay: 0.16, release: 0.05 });
  noise(tr, { t, dur: 0.04, gain: gain * 0.25, decay: 0.01, lp: 2500 });
};
const heartbeat = (tr, t, gain = 0.6) => {
  kick(tr, t, gain);
  kick(tr, t + 0.24, gain * 0.62);
};
const timpani = (tr, t, note, gain = 0.45) => {
  const f = hz(note);
  tone(tr, { t, dur: 1.1, freq: f * 1.06, glideTo: f, gain, attack: 0.004, decay: 0.45, release: 0.2 });
  tone(tr, { t, dur: 0.6, freq: f * 1.5, gain: gain * 0.3, attack: 0.004, decay: 0.2 });
  noise(tr, { t, dur: 0.12, gain: gain * 0.5, decay: 0.035, lp: 900 });
};
const cymbal = (tr, t, gain = 0.22, decay = 0.9) => noise(tr, { t, dur: decay * 3, gain, decay, lp: 14000, hp: 4500 });
const swell = (tr, t, dur, gain = 0.18) => noise(tr, { t, dur, gain, attack: dur * 0.97, decay: 0, lp: 700, lpEnd: 9000, hp: 500 });
const bell = (tr, t, note, gain = 0.16, pan = 0, decay = 0.7) => {
  const f = hz(note);
  [[1, 1], [2.01, 0.45], [2.98, 0.22], [4.17, 0.12]].forEach(([ratio, level], i) => {
    tone(tr, { t, dur: decay * 2.5, freq: f * ratio, gain: gain * level, attack: 0.002, decay: decay / (i + 1), pan });
  });
};
const pad = (tr, t, dur, notes, gain = 0.12, cutoff = 900, attack = 0.6, release = 0.9) => {
  notes.forEach((n, i) => tone(tr, {
    t, dur, freq: hz(n), type: 'saw', gain, attack, release, voices: 3, detune: 11, cutoff, pan: (i % 2 ? 0.2 : -0.2)
  }));
};
const brass = (tr, t, dur, notes, gain = 0.14) => {
  notes.forEach((n) => {
    tone(tr, { t, dur, freq: hz(n), type: 'saw', gain, attack: 0.045, release: 0.22, voices: 3, detune: 8, cutoff: 900, cutoffEnd: 3600, vibrato: 0.003 });
    tone(tr, { t, dur, freq: hz(n) / 2, type: 'square', gain: gain * 0.25, attack: 0.05, release: 0.2, cutoff: 1200 });
  });
};
const bass = (tr, t, dur, note, gain = 0.28, cutoff = 420) => {
  tone(tr, { t, dur, freq: hz(note), type: 'saw', gain, attack: 0.008, release: 0.08, cutoff, decay: dur * 1.6 });
  tone(tr, { t, dur, freq: hz(note) / 2, gain: gain * 0.7, attack: 0.008, release: 0.08 });
};
const tick = (tr, t, high, gain = 0.2) => {
  tone(tr, { t, dur: 0.03, freq: high ? 2100 : 1500, gain, attack: 0.001, decay: 0.012, release: 0.01, pan: high ? 0.3 : -0.3 });
  noise(tr, { t, dur: 0.02, gain: gain * 0.6, decay: 0.006, lp: 9000, hp: 3000 });
};
const boom = (tr, t, gain = 0.8) => {
  tone(tr, { t, dur: 2.2, freq: 70, glideTo: 30, gain, attack: 0.004, decay: 0.8, release: 0.4 });
  noise(tr, { t, dur: 1.6, gain: gain * 0.5, decay: 0.3, lp: 600, lpEnd: 90 });
};
const sparkle = (tr, t, notes, gain = 0.09, step = 0.07) => notes.forEach((n, i) => bell(tr, t + i * step, n, gain, i % 2 ? 0.6 : -0.6, 0.35));

// ---------- reverb and mastering ----------

function reverb(tr, wet, size = 1) {
  for (const [channel, offset] of [[tr.l, 0], [tr.r, 23]]) {
    const dry = channel.slice();
    const out = new Float32Array(channel.length);
    for (const base of [943, 1001, 1087, 1163]) {
      const buf = new Float32Array(Math.floor(base * size) + offset);
      let k = 0;
      let damp = 0;
      for (let i = 0; i < dry.length; i++) {
        const y = buf[k];
        damp += 0.5 * (y - damp);
        buf[k] = dry[i] + damp * 0.82;
        out[i] += y * 0.25;
        k = (k + 1) % buf.length;
      }
    }
    for (const base of [161, 401]) {
      const buf = new Float32Array(base + offset);
      let k = 0;
      for (let i = 0; i < out.length; i++) {
        const y = buf[k];
        const x = out[i];
        out[i] = y - x * 0.5;
        buf[k] = x + y * 0.5;
        k = (k + 1) % buf.length;
      }
    }
    for (let i = 0; i < channel.length; i++) channel[i] = dry[i] + out[i] * wet;
  }
}

/** For loops, folds the tail back onto the start so the file repeats seamlessly. */
function fold(tr, seconds) {
  const n = Math.floor(seconds * SR);
  for (const key of ['l', 'r']) {
    const data = tr[key];
    for (let i = n; i < data.length; i++) data[(i - n) % n] += data[i];
    tr[key] = data.slice(0, n);
  }
  return tr;
}

function writeWav(file, tr, peak) {
  const n = tr.l.length;
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(tr.l[i]), Math.abs(tr.r[i]));
  const scale = max ? peak / max : 0;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(tr.l[i] * scale * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(tr.r[i] * scale * 32767), 46 + i * 4);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

// ---------- the cues ----------

function loopCue(seconds, build, wet = 0.3) {
  const tr = track(seconds + 4);
  build(tr);
  reverb(tr, wet, 1.4);
  return fold(tr, seconds);
}

function cue(seconds, build, wet = 0.35, size = 1.3) {
  const tr = track(seconds);
  build(tr);
  reverb(tr, wet, size);
  // short fade so nothing clicks at the end
  const n = Math.floor(0.25 * SR);
  for (let i = 0; i < n; i++) {
    const k = tr.l.length - 1 - i;
    tr.l[k] *= i / n;
    tr.r[k] *= i / n;
  }
  return tr;
}

/** A short motif (D - A - Bb - A) that ties the theme, fanfares and finale together. */
function motif(tr, t, beat, gain, octave = 4) {
  [['D', 0, 0.9], ['A', 1, 0.9], ['A#', 2, 0.45], ['A', 2.5, 1.4]].forEach(([n, at, len]) => {
    brass(tr, t + at * beat, len * beat, [`${n}${octave}`], gain);
  });
}

const CUES = {
  'music/theme.wav': [0.89, () => cue(21, (tr) => {
    pad(tr, 0, 5.6, ['D2', 'A2', 'D3'], 0.16, 500, 2.5);
    for (let i = 0; i < 12; i++) bell(tr, 0.8 + i * 0.38, ['D5', 'F5', 'A5', 'D6'][i % 4], 0.07 + i * 0.006, i % 2 ? 0.5 : -0.5);
    swell(tr, 3.2, 2.4, 0.3);
    boom(tr, 5.6, 0.7); cymbal(tr, 5.6, 0.2);
    const bars = [['D3', 'F3', 'A3', 'D4'], ['A#2', 'D3', 'F3', 'A#3'], ['C3', 'E3', 'G3', 'C4'], ['A2', 'C#3', 'E3', 'A3']];
    bars.forEach((chord, b) => {
      const t = 5.6 + b * 2.4;
      pad(tr, t, 2.3, chord, 0.1, 1600, 0.1, 0.4);
      brass(tr, t, 0.3, chord.slice(1), 0.08);
      brass(tr, t + 0.9, 0.2, chord.slice(1), 0.06);
      timpani(tr, t, chord[0].replace('3', '2'));
      for (let i = 0; i < 16; i++) bass(tr, t + i * 0.15, 0.1, chord[0].replace(/\d/, '2'), i % 4 ? 0.1 : 0.17, 700);
    });
    motif(tr, 5.6, 0.6, 0.13);
    motif(tr, 10.4, 0.6, 0.13);
    swell(tr, 13.4, 1.8, 0.3);
    for (let i = 0; i < 8; i++) timpani(tr, 14.3 + i * 0.11, 'A2', 0.14 + i * 0.03);
    boom(tr, 15.2, 0.8); cymbal(tr, 15.2, 0.28, 1.3);
    brass(tr, 15.2, 3.4, ['D3', 'A3', 'D4', 'F#4', 'A4', 'D5'], 0.1);
    pad(tr, 15.2, 3.6, ['D2', 'A2', 'F#3'], 0.12, 1800, 0.05, 1.5);
    sparkle(tr, 15.4, ['D5', 'F#5', 'A5', 'D6', 'F#6', 'A6'], 0.1, 0.12);
  })],

  'music/lobby.wav': [0.6, () => loopCue(19.2, (tr) => {
    const chords = [['D3', 'A3', 'F4'], ['A#2', 'F3', 'D4'], ['G2', 'D3', 'A#3'], ['A2', 'E3', 'C#4']];
    chords.forEach((chord, i) => {
      const t = i * 4.8;
      pad(tr, t, 4.6, chord, 0.1, 800, 1.4, 1.4);
      bass(tr, t, 2.4, chord[0], 0.14, 300);
      const arp = [chord[1], chord[2], chord[1], chord[2]];
      arp.forEach((n, k) => bell(tr, t + 0.6 + k * 1.2, n.replace(/\d/, (d) => String(Number(d) + 1)), 0.055, k % 2 ? 0.5 : -0.5, 0.8));
    });
  })],

  'music/suspense_low.wav': [0.62, () => loopCue(16, (tr) => {
    pad(tr, 0, 7.8, ['C2', 'G2', 'D#3'], 0.13, 520, 1.5, 1.2);
    pad(tr, 8, 7.8, ['C2', 'G#2', 'D#3'], 0.13, 520, 1.5, 1.2);
    for (let i = 0; i < 16; i++) heartbeat(tr, i, 0.34);
    for (let i = 0; i < 32; i++) tone(tr, { t: i * 0.5, dur: 0.12, freq: hz(i % 8 < 4 ? 'G4' : 'G#4'), type: 'tri', gain: 0.035, decay: 0.08, pan: i % 2 ? 0.5 : -0.5 });
    bell(tr, 3, 'D#6', 0.05, 0.4, 1.2); bell(tr, 11, 'D6', 0.05, -0.4, 1.2);
  })],

  'music/suspense_medium.wav': [0.68, () => loopCue(16, (tr) => {
    pad(tr, 0, 7.8, ['D2', 'A2', 'F3'], 0.12, 700, 1, 1);
    pad(tr, 8, 7.8, ['D2', 'A#2', 'F3'], 0.12, 700, 1, 1);
    const line = ['D2', 'D2', 'D3', 'D2', 'F2', 'D2', 'D#2', 'D2'];
    for (let i = 0; i < 64; i++) bass(tr, i * 0.25, 0.14, line[i % 8], i % 8 === 0 ? 0.24 : 0.14, 380);
    for (let i = 0; i < 20; i++) heartbeat(tr, i * 0.8, 0.32);
    for (let i = 0; i < 32; i++) tick(tr, i * 0.5, i % 2 === 0, 0.07);
    for (let i = 0; i < 4; i++) bell(tr, i * 4 + 2, ['A5', 'A#5', 'A5', 'F5'][i], 0.06, i % 2 ? 0.5 : -0.5, 1);
  })],

  'music/suspense_high.wav': [0.74, () => loopCue(12, (tr) => {
    pad(tr, 0, 5.8, ['E2', 'B2', 'G3'], 0.11, 900, 0.8, 0.8);
    pad(tr, 6, 5.8, ['E2', 'C3', 'G3'], 0.11, 900, 0.8, 0.8);
    tone(tr, { t: 0, dur: 6, freq: hz('B4'), type: 'saw', gain: 0.035, attack: 3, release: 0.5, voices: 3, detune: 14, cutoff: 2400, tremolo: 9 });
    tone(tr, { t: 6, dur: 6, freq: hz('C5'), type: 'saw', gain: 0.045, attack: 3, release: 0.5, voices: 3, detune: 14, cutoff: 2600, tremolo: 9 });
    for (let i = 0; i < 16; i++) heartbeat(tr, i * 0.75, 0.46);
    for (let i = 0; i < 64; i++) bass(tr, i * 0.1875, 0.09, i % 16 > 11 ? 'F2' : 'E2', i % 4 === 0 ? 0.2 : 0.1, 520);
    for (let i = 0; i < 32; i++) tick(tr, i * 0.375, i % 2 === 0, 0.05);
    swell(tr, 4.8, 1.2, 0.1); swell(tr, 10.8, 1.2, 0.14);
  })],

  'music/phone_countdown.wav': [0.7, () => loopCue(8, (tr) => {
    for (let i = 0; i < 8; i++) { tick(tr, i, true, 0.28); tick(tr, i + 0.5, false, 0.18); }
    for (let i = 0; i < 32; i++) bass(tr, i * 0.25, 0.12, i < 16 ? 'A1' : 'A#1', i % 4 === 0 ? 0.26 : 0.12, 450);
    pad(tr, 0, 3.8, ['A2', 'E3', 'C4'], 0.07, 900, 0.5, 0.5);
    pad(tr, 4, 3.8, ['A#2', 'F3', 'C#4'], 0.07, 900, 0.5, 0.5);
    for (let i = 0; i < 4; i++) kick(tr, i * 2, 0.3);
  }, 0.18)],

  'sfx/question_intro.wav': [0.8, () => cue(3.4, (tr) => {
    swell(tr, 0, 0.7, 0.22);
    boom(tr, 0.7, 0.55);
    brass(tr, 0.7, 0.35, ['D3', 'A3'], 0.1);
    pad(tr, 0.7, 1.4, ['D2', 'A2', 'E3'], 0.1, 1200, 0.05, 0.9);
    sparkle(tr, 0.75, ['A5', 'D6', 'E6', 'A6'], 0.08, 0.09);
  })],

  'sfx/option_reveal.wav': [0.45, () => cue(0.9, (tr) => {
    bell(tr, 0, 'A5', 0.2, 0, 0.18);
    bell(tr, 0.06, 'E6', 0.12, 0.2, 0.16);
    noise(tr, { t: 0, dur: 0.15, gain: 0.06, decay: 0.05, lp: 9000, hp: 2000 });
  }, 0.25)],

  'sfx/select.wav': [0.55, () => cue(1.1, (tr) => {
    tone(tr, { t: 0, dur: 0.14, freq: hz('D4'), type: 'tri', gain: 0.3, decay: 0.12 });
    tone(tr, { t: 0.11, dur: 0.35, freq: hz('A4'), type: 'tri', gain: 0.3, decay: 0.2 });
    kick(tr, 0, 0.25);
  }, 0.3)],

  'sfx/lock.wav': [0.9, () => cue(5.5, (tr) => {
    boom(tr, 0, 0.85);
    brass(tr, 0, 0.45, ['C2', 'G2', 'C3', 'C#3'], 0.11);
    pad(tr, 0.1, 4, ['C2', 'G2', 'C#3', 'F#3'], 0.1, 700, 0.8, 1.2);
    tone(tr, { t: 0.4, dur: 4, freq: 180, glideTo: 520, type: 'saw', gain: 0.035, attack: 3, release: 0.6, voices: 3, detune: 20, cutoff: 1800, tremolo: 8 });
    for (let i = 0; i < 5; i++) heartbeat(tr, 0.9 + i * 0.82, 0.36 + i * 0.03);
  })],

  'sfx/correct.wav': [0.89, () => cue(4, (tr) => {
    ['D4', 'F#4', 'A4', 'D5', 'F#5', 'A5'].forEach((n, i) => bell(tr, i * 0.07, n, 0.14, i % 2 ? 0.4 : -0.4, 0.6));
    brass(tr, 0.42, 1.4, ['D3', 'A3', 'D4', 'F#4'], 0.11);
    pad(tr, 0.42, 1.8, ['D2', 'A2', 'F#3'], 0.11, 2000, 0.03, 1);
    timpani(tr, 0.42, 'D2', 0.5);
    cymbal(tr, 0.42, 0.14, 0.7);
  })],

  'sfx/wrong.wav': [0.85, () => cue(4, (tr) => {
    brass(tr, 0, 0.5, ['C3', 'F#3', 'G3'], 0.13);
    brass(tr, 0.62, 1.6, ['B1', 'F2', 'C3'], 0.15);
    tone(tr, { t: 0.62, dur: 2, freq: 110, glideTo: 46, type: 'saw', gain: 0.14, release: 0.4, voices: 3, detune: 18, cutoff: 700 });
    boom(tr, 0.62, 0.65);
  })],

  'sfx/milestone.wav': [0.89, () => cue(6.5, (tr) => {
    swell(tr, 0, 0.6, 0.2);
    [['D4', 0.6], ['D4', 0.82], ['D4', 1.04]].forEach(([n, t]) => brass(tr, t, 0.12, [n, 'A3'], 0.13));
    brass(tr, 1.3, 0.6, ['A#3', 'D4', 'F4', 'A#4'], 0.11);
    brass(tr, 2.05, 0.5, ['C4', 'E4', 'G4', 'C5'], 0.11);
    brass(tr, 2.7, 2, ['D3', 'D4', 'F#4', 'A4', 'D5'], 0.11);
    [1.3, 2.05, 2.7].forEach((t, i) => timpani(tr, t, ['A#1', 'C2', 'D2'][i], 0.5));
    cymbal(tr, 2.7, 0.24, 1);
    sparkle(tr, 2.8, ['D5', 'A5', 'F#5', 'D6', 'A5', 'F#6', 'D6', 'A6'], 0.09, 0.11);
  })],

  'sfx/lifeline.wav': [0.7, () => cue(2.6, (tr) => {
    noise(tr, { t: 0, dur: 0.7, gain: 0.25, attack: 0.5, decay: 0.08, lp: 600, lpEnd: 8000, hp: 400 });
    sparkle(tr, 0.35, ['E5', 'G#5', 'B5', 'D#6', 'G#6'], 0.14, 0.085);
    pad(tr, 0.35, 0.8, ['E3', 'B3', 'G#4'], 0.08, 2000, 0.1, 0.8);
  })],

  // Double Dip switched on: two quick rising chimes, "twice".
  'sfx/double_dip.wav': [0.7, () => cue(2.4, (tr) => {
    [0, 0.2].forEach((t, i) => {
      bell(tr, t, i ? 'B5' : 'G5', 0.2, i ? 0.4 : -0.4, 0.5);
      brass(tr, t, 0.14, [i ? 'G3' : 'D3', i ? 'D4' : 'A3'], 0.1);
      timpani(tr, t, i ? 'G2' : 'D2', 0.3);
    });
    sparkle(tr, 0.5, ['D6', 'G6', 'B6', 'D7'], 0.09, 0.09);
    pad(tr, 0.4, 0.8, ['G3', 'D4', 'B4'], 0.07, 2200, 0.1, 0.8);
  })],

  // First Double Dip answer wrong: a soft falling stab, gentler than the real wrong-answer sting.
  'sfx/dip_miss.wav': [0.75, () => cue(2.2, (tr) => {
    brass(tr, 0, 0.16, ['E3', 'B3'], 0.14);
    brass(tr, 0.2, 0.5, ['D#3', 'A#3'], 0.14);
    boom(tr, 0.2, 0.4);
    bell(tr, 0.6, 'B4', 0.12, 0, 0.6);
    bell(tr, 0.8, 'E5', 0.1, 0.3, 0.6);
  })],

  'sfx/poll_result.wav': [0.7, () => cue(2.6, (tr) => {
    ['G4', 'B4', 'D5', 'G5'].forEach((n, i) => bell(tr, i * 0.13, n, 0.18, i % 2 ? 0.4 : -0.4, 0.5));
    timpani(tr, 0.52, 'G2', 0.35);
  })],

  'sfx/time_up.wav': [0.8, () => cue(2.6, (tr) => {
    brass(tr, 0, 0.18, ['A2', 'D#3'], 0.15);
    brass(tr, 0.28, 0.8, ['A2', 'D#3'], 0.15);
    boom(tr, 0.28, 0.4);
  })],

  'music/walk_away.wav': [0.75, () => cue(9, (tr) => {
    const chords = [['G2', 'B3', 'D4', 'G4'], ['C3', 'C4', 'E4', 'G4'], ['A2', 'C4', 'E4', 'A4'], ['D3', 'D4', 'F#4', 'A4'], ['G2', 'D4', 'G4', 'B4']];
    chords.forEach((chord, i) => {
      const t = i * 1.4;
      const last = i === chords.length - 1;
      pad(tr, t, last ? 2.2 : 1.35, chord, 0.09, 1500, 0.15, last ? 1 : 0.3);
      bell(tr, t, chord[3], 0.13, i % 2 ? 0.3 : -0.3, 0.8);
      bass(tr, t, 1, chord[0], 0.18, 300);
    });
    sparkle(tr, 5.8, ['D5', 'G5', 'B5', 'D6'], 0.08, 0.16);
  })],

  'music/game_over.wav': [0.75, () => cue(9, (tr) => {
    const chords = [['D2', 'F3', 'A3', 'D4'], ['A#1', 'F3', 'A#3', 'D4'], ['G1', 'D3', 'G3', 'A#3'], ['D2', 'D3', 'F3', 'A3']];
    chords.forEach((chord, i) => {
      const t = i * 1.8;
      pad(tr, t, i === 3 ? 2.6 : 1.75, chord, 0.11, 800, 0.3, i === 3 ? 1.2 : 0.4);
      timpani(tr, t, chord[0].replace('1', '2'), 0.3);
    });
    [['A4', 0], ['F4', 1.8], ['D4', 3.6], ['C#4', 4.8], ['D4', 5.4]].forEach(([n, t]) => bell(tr, t, n, 0.13, 0, 1.1));
  })],

  'music/grand_prize.wav': [0.92, () => cue(26, (tr) => {
    for (let i = 0; i < 16; i++) timpani(tr, i * 0.1, i % 2 ? 'A2' : 'D2', 0.12 + i * 0.022);
    swell(tr, 0, 1.6, 0.32);
    boom(tr, 1.6, 0.8); cymbal(tr, 1.6, 0.3, 1.5);
    brass(tr, 1.6, 2, ['D3', 'D4', 'F#4', 'A4', 'D5'], 0.11);
    const prog = [['D3', 'F#3', 'A3', 'D4'], ['G3', 'B3', 'D4', 'G4'], ['A3', 'C#4', 'E4', 'A4'], ['B2', 'D3', 'F#3', 'B3'],
      ['G3', 'B3', 'D4', 'G4'], ['D3', 'F#3', 'A3', 'D4'], ['A2', 'C#3', 'E3', 'A3'], ['D3', 'F#3', 'A3', 'D4']];
    prog.forEach((chord, b) => {
      const t = 4 + b * 2;
      pad(tr, t, 1.9, chord, 0.09, 2200, 0.08, 0.4);
      brass(tr, t, 0.35, chord, 0.07);
      brass(tr, t + 0.5, 0.2, chord, 0.05);
      brass(tr, t + 1.5, 0.3, chord, 0.06);
      timpani(tr, t, chord[0].replace(/\d/, '2'), 0.4);
      for (let i = 0; i < 8; i++) bass(tr, t + i * 0.25, 0.16, chord[0].replace(/\d/, '2'), 0.16, 700);
      for (let i = 1; i < 8; i += 2) noise(tr, { t: t + i * 0.25, dur: 0.14, gain: 0.08, decay: 0.04, lp: 7000, hp: 1500 });
      kick(tr, t, 0.45); kick(tr, t + 1, 0.45);
      if (b % 2 === 0) cymbal(tr, t, 0.14, 0.8);
      sparkle(tr, t + 1, [chord[1], chord[2], chord[3]].map((n) => n.replace(/\d/, (d) => String(Number(d) + 2))), 0.055, 0.14);
    });
    motif(tr, 4, 0.5, 0.11, 5);
    motif(tr, 8, 0.5, 0.11, 5);
    motif(tr, 12, 0.5, 0.11, 5);
    swell(tr, 18.6, 1.4, 0.3);
    boom(tr, 20, 0.85); cymbal(tr, 20, 0.32, 1.8);
    brass(tr, 20, 4, ['D2', 'A2', 'D3', 'A3', 'D4', 'F#4', 'A4', 'D5'], 0.09);
    sparkle(tr, 20.2, ['D5', 'F#5', 'A5', 'D6', 'F#6', 'A6', 'D7', 'A6', 'F#6', 'D6'], 0.09, 0.16);
  })]
};

function generate({ force = false } = {}) {
  const made = [];
  for (const [file, [peak, render]] of Object.entries(CUES)) {
    const target = path.join(ASSETS, file);
    if (!force && fs.existsSync(target)) continue;
    seed = 12345;
    writeWav(target, render(), peak);
    made.push(file);
  }
  return made;
}

module.exports = { generate };

if (require.main === module) {
  const made = generate({ force: process.argv.includes('--force') });
  console.log(made.length ? `Generated:\n  ${made.join('\n  ')}` : 'All audio files already exist (use --force to regenerate).');
}
