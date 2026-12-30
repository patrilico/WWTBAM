'use strict';
const fs = require('node:fs');

const DEFAULTS = {
  title: 'The Golden Ascent',
  tagline: '',
  currency: '$',
  port: 3000,
  publicHost: '',
  hostPin: '',
  trustLocalhost: true,
  prizes: [100, 200, 300, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000, 125000, 250000, 500000, 1000000],
  milestones: [5, 10],
  lifelines: {
    fifty: { enabled: true, label: '50:50' },
    phone: { enabled: true, label: 'Phone a Friend', seconds: 30 },
    audience: { enabled: true, label: 'Ask the Audience', voteSeconds: 30, defaultMode: 'simulated' },
    doubleDip: { enabled: true, label: 'Double Dip' }
  },
  timing: {
    introSeconds: 45,
    revealDelayMs: { low: 800, medium: 1800, high: 3200 },
    simulatedPollMs: 3500,
    victoryDelayMs: 3500
  },
  shuffleOptions: true
};

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) {
    return over === undefined ? base : over;
  }
  const out = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(over || {})])) {
    out[key] = key in base ? merge(base[key], over ? over[key] : undefined) : over[key];
  }
  return out;
}

function validate(config) {
  const fail = (msg) => { throw new Error(`Invalid config/game.json: ${msg}`); };
  const { prizes, milestones } = config;
  if (!Array.isArray(prizes) || prizes.length < 1) fail('"prizes" must be a non-empty list');
  prizes.forEach((p, i) => {
    if (typeof p !== 'number' || p <= (i ? prizes[i - 1] : 0)) fail('"prizes" must be positive, ascending numbers');
  });
  if (!Array.isArray(milestones) || milestones.some((m) => !Number.isInteger(m) || m < 1 || m > prizes.length)) {
    fail(`"milestones" must be question numbers between 1 and ${prizes.length}`);
  }
  return config;
}

function loadConfig(file) {
  let user = {};
  if (file && fs.existsSync(file)) {
    user = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  }
  return validate(merge(DEFAULTS, user));
}

module.exports = { loadConfig, merge, validate, DEFAULTS };
