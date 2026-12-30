'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { csvToQuestions } = require('./csv');

const MIX_ID = 'mix';
const RANDOM_ID = 'random';
const SCHEMA_LEVELS = 15;
const WORD_BANDS = { easy: [1, 5], medium: [6, 10], hard: [11, 15] };

const clean = (v) => (v === undefined || v === null ? '' : String(v).trim());

function questionId(text) {
  const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

function resolveCorrect(correct, options) {
  if (typeof correct === 'number') {
    return Number.isInteger(correct) && correct >= 0 && correct <= 3 ? correct : -1;
  }
  const value = clean(correct).toLowerCase();
  const byText = options.findIndex((o) => o.toLowerCase() === value);
  if (byText >= 0) return byText;
  return ['a', 'b', 'c', 'd'].indexOf(value);
}

/** A bank that declares a schemaVersion is a complete game, accepted whole or not at all. */
function schemaErrors(meta, raw) {
  const errors = [];
  if (meta.schemaVersion !== 1) errors.push(`Unsupported "schemaVersion" ${JSON.stringify(meta.schemaVersion)} (expected 1)`);
  if (raw.length !== SCHEMA_LEVELS) errors.push(`Needs exactly ${SCHEMA_LEVELS} questions, found ${raw.length}`);
  const levels = new Set();
  const ids = new Set();
  raw.forEach((q, i) => {
    if (!q || typeof q !== 'object') return;
    if (q.level === undefined) errors.push(`Question ${i + 1}: missing "level"`);
    else if (levels.has(q.level)) errors.push(`Question ${i + 1}: level ${q.level} is used twice`);
    levels.add(q.level);
    if (q.id !== undefined && ids.has(q.id)) errors.push(`Question ${i + 1}: id "${q.id}" is used twice`);
    ids.add(q.id);
  });
  return errors;
}

/** Validates raw questions. Words (easy/medium/hard) are spread across their level band. */
function normaliseQuestions(rawList) {
  const questions = [];
  const errors = [];
  const bandCount = {};
  rawList.forEach((raw, i) => {
    const where = `Question ${i + 1}`;
    if (!raw || typeof raw !== 'object') { errors.push(`${where}: not an object`); return; }
    const text = clean(raw.question);
    const options = Array.isArray(raw.options) ? raw.options.map(clean) : [];
    if (!text) { errors.push(`${where}: missing question text`); return; }
    if (options.length !== 4 || options.some((o) => !o)) { errors.push(`${where}: needs exactly 4 non-empty options`); return; }
    if (new Set(options.map((o) => o.toLowerCase())).size !== 4) { errors.push(`${where}: options must be different`); return; }
    const indexed = raw.correctAnswerIndex !== undefined;
    const correct = indexed
      ? (typeof raw.correctAnswerIndex === 'number' ? resolveCorrect(raw.correctAnswerIndex, options) : -1)
      : resolveCorrect(raw.correct, options);
    if (correct < 0) {
      errors.push(indexed ? `${where}: "correctAnswerIndex" must be the number 0, 1, 2 or 3` : `${where}: "correct" must be A-D, 0-3, or the exact answer text`);
      return;
    }
    if (raw.level !== undefined && !(Number.isInteger(raw.level) && raw.level >= 1 && raw.level <= SCHEMA_LEVELS)) {
      errors.push(`${where}: "level" must be a whole number from 1 to ${SCHEMA_LEVELS}`);
      return;
    }

    let difficulty = Number(raw.level !== undefined ? raw.level : raw.difficulty);
    if (!Number.isFinite(difficulty) || difficulty < 1) {
      const word = clean(raw.difficulty).toLowerCase() || 'medium';
      const band = WORD_BANDS[word];
      if (!band) { errors.push(`${where}: difficulty must be 1-15 or easy/medium/hard`); return; }
      bandCount[word] = (bandCount[word] || 0) + 1;
      difficulty = band[0] + ((bandCount[word] - 1) % 5);
    }
    questions.push({
      id: questionId(text),
      question: text,
      options,
      correct,
      difficulty: Math.min(15, Math.round(difficulty)),
      category: clean(raw.category) || 'General Knowledge',
      explanation: clean(raw.explanation),
      source: clean(raw.source),
      // Indexed banks keep the answer positions their author chose.
      shuffle: indexed ? raw.shuffle === true : raw.shuffle !== false
    });
  });
  return { questions, errors };
}

function parseBankContent(filename, content) {
  const ext = path.extname(filename).toLowerCase();
  const base = path.basename(filename, path.extname(filename));
  let meta = {};
  let raw;
  if (ext === '.csv') {
    raw = csvToQuestions(content);
  } else {
    let data;
    try { data = JSON.parse(content.replace(/^﻿/, '')); }
    catch (e) { throw new Error(`Not valid JSON: ${e.message}`); }
    raw = Array.isArray(data) ? data : data && data.questions;
    if (!Array.isArray(raw)) throw new Error('JSON must be a list of questions or an object with a "questions" list');
    if (!Array.isArray(data)) meta = data;
  }
  let { questions, errors } = normaliseQuestions(raw);
  if (meta.schemaVersion !== undefined) {
    errors = [...schemaErrors(meta, raw), ...errors];
    if (errors.length) questions = [];
  }
  return {
    title: clean(meta.title) || base.replace(/[-_]+/g, ' '),
    description: clean(meta.description),
    source: clean(meta.source),
    questions,
    errors
  };
}

const JOKE_ANSWERS = [
  'A very confused penguin', 'Whatever my cat says', 'A wizard named Gary', 'Seventeen sandwiches',
  'A sentient potato', 'The moon, probably', 'Pineapple on a skateboard', 'My uncle Dave',
  'Ask the Audience to dance', 'A suspiciously large duck', 'Nine angry hamsters', 'Wi-Fi',
  'Something with extra cheese', 'A llama in a tuxedo', 'Banana', 'Not sure, I was busy napping'
];

function shuffled(list, random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class QuestionLibrary {
  constructor({ dir, historyFile, shuffleOptions = true, random = Math.random }) {
    this.dir = dir;
    this.importDir = path.join(dir, 'imported');
    this.historyFile = historyFile;
    this.shuffleOptions = shuffleOptions;
    this.random = random;
    this.banks = [];
    this.problems = [];
    const saved = this._readHistory();
    this.history = saved.used || {};
    this.playedBanks = saved.banks || {};
    this.load();
  }

  _readHistory() {
    try { return JSON.parse(fs.readFileSync(this.historyFile, 'utf8')) || {}; }
    catch { return {}; }
  }

  _writeHistory() {
    fs.mkdirSync(path.dirname(this.historyFile), { recursive: true });
    fs.writeFileSync(this.historyFile, JSON.stringify({ used: this.history, banks: this.playedBanks }, null, 1));
  }

  /** Names, sizes and times of every bank file, used to notice changes in the folders. */
  _signature() {
    const parts = [];
    for (const dir of [this.dir, this.importDir]) {
      let names = [];
      try { names = fs.readdirSync(dir).sort(); } catch { /* folder removed; load() recreates it */ }
      for (const name of names) {
        if (!/\.(json|csv)$/i.test(name)) continue;
        try {
          const stat = fs.statSync(path.join(dir, name));
          parts.push(`${dir}/${name}:${stat.size}:${stat.mtimeMs}`);
        } catch { /* deleted while scanning */ }
      }
    }
    return parts.join('|');
  }

  reloadIfChanged() {
    if (this._signature() === this.signature) return false;
    this.load();
    return true;
  }

  load() {
    this.banks = [];
    this.problems = [];
    fs.mkdirSync(this.importDir, { recursive: true });
    this.signature = this._signature();
    for (const dir of [this.dir, this.importDir]) {
      for (const name of fs.readdirSync(dir).sort()) {
        if (!/\.(json|csv)$/i.test(name)) continue;
        const file = path.join(dir, name);
        try {
          const bank = parseBankContent(name, fs.readFileSync(file, 'utf8'));
          if (bank.errors.length) this.problems.push(`${name}: ${bank.errors.slice(0, 3).join('; ')}`);
          if (!bank.questions.length) continue;
          let id = path.basename(name, path.extname(name));
          while (id === MIX_ID || id === RANDOM_ID || this.banks.some((b) => b.id === id)) id += '-2';
          this.banks.push({ ...bank, id, imported: dir === this.importDir });
        } catch (e) {
          this.problems.push(`${name}: ${e.message}`);
        }
      }
    }
  }

  allQuestions() {
    const seen = new Map();
    for (const bank of this.banks) {
      for (const q of bank.questions) {
        if (!seen.has(q.id)) seen.set(q.id, { ...q, bankId: bank.id });
      }
    }
    return [...seen.values()];
  }

  getBank(id) {
    if (id === MIX_ID) {
      return { id: MIX_ID, title: 'Smart Mix (all banks)', questions: this.allQuestions() };
    }
    return this.banks.find((b) => b.id === id);
  }

  list() {
    const summary = (b) => ({
      id: b.id,
      title: b.title,
      description: b.description || '',
      imported: !!b.imported,
      total: b.questions.length,
      played: !!this.playedBanks[b.id],
      unused: b.questions.filter((q) => !this.history[q.id]).length
    });
    const out = this.banks.map(summary);
    if (this.banks.length > 1) out.push(summary(this.getBank(MIX_ID)));
    return out;
  }

  /** A random bank that holds a full game and has not been played. */
  randomUnusedBank(count) {
    const full = this.banks.filter((b) => b.questions.length >= count);
    if (!full.length) throw new Error(`No question bank has ${count} questions`);
    const fresh = full.filter((b) => !this.playedBanks[b.id]);
    if (!fresh.length) throw new Error('Every question bank has been played. Reset the history or choose one by name.');
    return fresh[Math.floor(this.random() * fresh.length)].id;
  }

  markBankPlayed(id) {
    if (id === MIX_ID) return;
    this.playedBanks[id] = Date.now();
    this._writeHistory();
  }

  /** Chooses one question near the target difficulty, preferring ones never shown before. */
  _pick(target, own, others, exclude, avoidRepeats) {
    const distance = (q) => Math.abs(q.difficulty - target);
    const near = (q) => distance(q) <= 2;
    const unused = (q) => !this.history[q.id];
    const free = (list) => list.filter((q) => !exclude.has(q.id));
    const mine = free(own);
    const rest = free(others);
    const tiers = avoidRepeats
      ? [
          mine.filter((q) => unused(q) && near(q)),
          rest.filter((q) => unused(q) && near(q)),
          mine.filter(near),
          [...mine, ...rest].filter(unused),
          mine,
          rest
        ]
      : [mine.filter(near), rest.filter(near), mine, rest];
    const tier = tiers.find((t) => t.length);
    if (!tier) return null;
    const rank = (q) => [distance(q), this.history[q.id] || 0];
    const best = tier.map(rank).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0];
    const ties = tier.filter((q) => rank(q)[0] === best[0] && rank(q)[1] === best[1]);
    return ties[Math.floor(this.random() * ties.length)];
  }

  /**
   * The first question of every game keeps three real options in A-C and always puts a ridiculous joke
   * answer in D, so the correct answer is never D. One of the original wrong answers makes room for it.
   */
  _prepare(q, isFirst = false) {
    let order = [0, 1, 2, 3];
    if (this.shuffleOptions && q.shuffle) order = shuffled(order, this.random);
    if (!isFirst) return { ...q, options: order.map((i) => q.options[i]), correct: order.indexOf(q.correct) };
    const taken = new Set(q.options.map((o) => o.toLowerCase()));
    const fresh = JOKE_ANSWERS.filter((j) => !taken.has(j.toLowerCase()));
    const joke = fresh[Math.floor(this.random() * fresh.length)];
    const kept = order.filter((i) => i === q.correct || order.filter((j) => j !== q.correct).slice(1).includes(i));
    return { ...q, options: [...kept.map((i) => q.options[i]), joke], correct: kept.indexOf(q.correct), joke: 3 };
  }

  _targetFor(index, count) {
    return count === 1 ? 1 : 1 + (index * 14) / (count - 1);
  }

  buildGame(bankId, count, { avoidRepeats = true } = {}) {
    const bank = this.getBank(bankId);
    if (!bank) throw new Error('That question bank no longer exists');
    // A bank holding exactly one game is played as written, in its own difficulty order.
    if (bank.id !== MIX_ID && bank.questions.length === count) {
      const fixed = bank.questions.slice().sort((a, b) => a.difficulty - b.difficulty);
      return {
        bankId: bank.id,
        title: bank.title,
        questions: fixed.map((q, i) => this._prepare({ ...q, bankId: bank.id }, i === 0)),
        notes: this.playedBanks[bank.id] ? ['This bank has been played before.'] : []
      };
    }
    const ownIds = new Set(bank.questions.map((q) => q.id));
    const own = bank.questions.map((q) => ({ ...q, bankId: q.bankId || bank.id }));
    const others = this.allQuestions().filter((q) => !ownIds.has(q.id));
    const exclude = new Set();
    const picked = [];
    for (let i = 0; i < count; i++) {
      const q = this._pick(this._targetFor(i, count), own, others, exclude, avoidRepeats);
      if (!q) throw new Error(`Not enough questions: ${count} are needed`);
      exclude.add(q.id);
      picked.push(q);
    }
    picked.sort((a, b) => a.difficulty - b.difficulty);
    const borrowed = bankId === MIX_ID ? 0 : picked.filter((q) => !ownIds.has(q.id)).length;
    const repeats = picked.filter((q) => this.history[q.id]).length;
    const notes = [];
    if (borrowed) notes.push(`${borrowed} question(s) borrowed from other banks to avoid repeats or fill gaps.`);
    if (repeats) notes.push(`${repeats} question(s) have been shown before.`);
    return { bankId: bank.id, title: bank.title, questions: picked.map((q, i) => this._prepare(q, i === 0)), notes };
  }

  findReplacement(bankId, index, count, excludeIds, avoidRepeats = true) {
    const bank = this.getBank(bankId) || this.getBank(MIX_ID);
    const ownIds = new Set(bank.questions.map((q) => q.id));
    const others = this.allQuestions().filter((q) => !ownIds.has(q.id));
    const q = this._pick(this._targetFor(index, count), bank.questions, others, new Set(excludeIds), avoidRepeats);
    return q ? this._prepare(q, index === 0) : null;
  }

  markUsed(id) {
    this.history[id] = Date.now();
    this._writeHistory();
  }

  resetHistory() {
    this.history = {};
    this.playedBanks = {};
    this._writeHistory();
  }

  /** Saves an uploaded JSON or CSV bank into question-banks/imported as normalised JSON. */
  importBank(filename, content, title) {
    const bank = parseBankContent(filename, content);
    if (!bank.questions.length) {
      throw new Error(`No valid questions found. ${bank.errors.slice(0, 3).join('; ')}`);
    }
    const saved = this.saveBank({ ...bank, title: clean(title) || bank.title });
    return { ...saved, skipped: bank.errors.length, errors: bank.errors.slice(0, 5) };
  }

  saveBank({ title, description = '', source = '', questions }) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'bank';
    fs.mkdirSync(this.importDir, { recursive: true });
    let name = slug;
    for (let n = 2; fs.existsSync(path.join(this.importDir, `${name}.json`)) || this.banks.some((b) => b.id === name); n++) {
      name = `${slug}-${n}`;
    }
    const data = {
      title,
      description,
      source,
      questions: questions.map((q) => ({
        question: q.question,
        options: q.options,
        correct: 'ABCD'[q.correct],
        difficulty: q.difficulty,
        category: q.category,
        explanation: q.explanation,
        source: q.source,
        ...(q.shuffle === false && { shuffle: false })
      }))
    };
    fs.writeFileSync(path.join(this.importDir, `${name}.json`), JSON.stringify(data, null, 2));
    this.load();
    return { id: name, title, count: questions.length };
  }
}

module.exports = { QuestionLibrary, parseBankContent, normaliseQuestions, questionId, MIX_ID, RANDOM_ID };
