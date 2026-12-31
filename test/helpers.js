'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/** Copies the shipped banks into a throwaway folder so tests never touch real data. */
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ascent-'));
  const banksDir = path.join(dir, 'banks');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(banksDir);
  for (const name of fs.readdirSync(path.join(ROOT, 'question-banks'))) {
    if (/^(game|italiano)[-_].*\.json$/.test(name)) fs.copyFileSync(path.join(ROOT, 'question-banks', name), path.join(banksDir, name));
  }
  return { dir, banksDir, dataDir, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const FAST = {
  timing: { introSeconds: 30, revealDelayMs: { low: 0, medium: 0, high: 0 }, simulatedPollMs: 20, victoryDelayMs: 20 },
  lifelines: { phone: { seconds: 0.2 }, audience: { voteSeconds: 30 } }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = { ROOT, sandbox, FAST, sleep };
