'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { QuestionLibrary, parseBankContent, questionId } = require('../src/library');
const { fetchOpenTdbGame } = require('../src/opentdb');
const { ROOT, sandbox } = require('./helpers');

function makeLibrary(t) {
  const box = sandbox();
  t.after(box.remove);
  const options = { dir: box.banksDir, historyFile: path.join(box.dataDir, 'history.json') };
  return { box, options, library: new QuestionLibrary(options) };
}

test('the five shipped games are complete, valid and free of duplicates', () => {
  const dir = path.join(ROOT, 'question-banks');
  const files = fs.readdirSync(dir).filter((f) => /^game-.*\.json$/.test(f));
  assert.ok(files.length >= 5);
  const seen = new Map();
  for (const file of files) {
    const bank = parseBankContent(file, fs.readFileSync(path.join(dir, file), 'utf8'));
    assert.deepEqual(bank.errors, [], file);
    assert.equal(bank.questions.length, 15, file);
    assert.deepEqual(bank.questions.map((q) => q.difficulty), Array.from({ length: 15 }, (_, i) => i + 1), file);
    for (const q of bank.questions) {
      assert.ok(q.explanation, `${file}: missing explanation for ${q.question}`);
      assert.ok(!seen.has(q.id), `${file} repeats a question from ${seen.get(q.id)}`);
      seen.set(q.id, file);
    }
  }
});

test('successive mixed games do not repeat questions while unused ones remain', (t) => {
  const { library } = makeLibrary(t);
  const seen = new Set();
  for (let game = 0; game < 5; game++) {
    const built = library.buildGame('mix', 15);
    assert.equal(built.questions.length, 15);
    const levels = built.questions.map((q) => q.difficulty);
    assert.deepEqual(levels, [...levels].sort((a, b) => a - b), 'difficulty never goes down');
    for (const q of built.questions) {
      assert.ok(!seen.has(q.id), `game ${game + 1} repeated ${q.question}`);
      seen.add(q.id);
      library.markUsed(q.id);
    }
  }
  for (const q of library.allQuestions()) library.markUsed(q.id);
  assert.equal(library.buildGame('mix', 15).questions.length, 15, 'still playable once everything is used');
});

test('option shuffling keeps the correct answer correct', (t) => {
  const { library } = makeLibrary(t);
  const originals = new Map(library.allQuestions().map((q) => [q.id, q.options[q.correct]]));
  for (const q of library.buildGame('mix', 15).questions) assert.equal(q.options[q.correct], originals.get(q.id));
});

test('play history survives a restart and can be reset', (t) => {
  const { library, options } = makeLibrary(t);
  library.markUsed(library.banks[0].questions[0].id);
  const reopened = new QuestionLibrary(options);
  assert.equal(reopened.list()[0].unused, 14);
  reopened.resetHistory();
  assert.equal(reopened.list()[0].unused, 15);
});

test('CSV import handles quotes, semicolons, 1-4 answers and bad rows', (t) => {
  const { library } = makeLibrary(t);
  const csv = [
    'question;optionA;optionB;optionC;optionD;correct;difficulty',
    '"Which is ""first""; alphabetically?";Ant;Bee;Cat;Dog;1;easy',
    'Broken row;Only;Two;;;A;easy',
    'What is 2 + 2?;1;2;3;4;4;2'
  ].join('\r\n');
  const result = library.importBank('quiz night.csv', csv);
  assert.equal(result.count, 2);
  assert.equal(result.skipped, 1);
  const bank = library.getBank(result.id);
  assert.equal(bank.questions[0].question, 'Which is "first"; alphabetically?');
  assert.equal(bank.questions[0].options[bank.questions[0].correct], 'Ant');
  assert.equal(bank.questions[1].options[bank.questions[1].correct], '4');
});

test('JSON import never overwrites and rejects rubbish', (t) => {
  const { library } = makeLibrary(t);
  const json = JSON.stringify({ title: 'Extra', questions: [{ question: 'Q?', options: ['a1', 'b1', 'c1', 'd1'], correct: 2, shuffle: false }] });
  const first = library.importBank('extra.json', json);
  const second = library.importBank('extra.json', json);
  assert.notEqual(first.id, second.id);
  assert.equal(library.getBank(first.id).questions[0].shuffle, false);
  assert.throws(() => library.importBank('bad.json', '{oops'), /Not valid JSON/);
  assert.throws(() => library.importBank('empty.json', '[]'), /No valid questions/);
  assert.match(library.importBank('../../escape.json', json, '../../x').id, /^[a-z0-9-]+$/);
});

test('question ids ignore case and punctuation', () => {
  assert.equal(questionId('Who wrote Hamlet?'), questionId('who wrote hamlet'));
});

test('Open Trivia DB results are decoded, graded and attributed', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const difficulty = url.searchParams.get('difficulty');
    calls.push(difficulty);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        response_code: 0,
        results: Array.from({ length: 5 }, (_, i) => ({
          question: encodeURIComponent(`${difficulty} question ${i}: is it?`),
          correct_answer: 'Yes%20indeed',
          incorrect_answers: ['No', 'Maybe', 'Never'],
          category: 'History'
        }))
      })
    };
  };
  const data = await fetchOpenTdbGame({ fetchImpl, wait: async () => {} });
  assert.deepEqual(calls, ['easy', 'medium', 'hard']);
  assert.equal(data.questions.length, 15);
  assert.equal(data.questions[0].options[0], 'Yes indeed');
  assert.match(data.source, /CC BY-SA 4\.0/);
});

const supplied = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'question-banks', name), 'utf8'));

test('the supplied banks are played exactly as written, in level order', (t) => {
  const { library } = makeLibrary(t);
  assert.deepEqual(library.problems, []);
  for (const id of ['game_001', 'game_002', 'game_003', 'game_004', 'game_005']) {
    const source = supplied(`${id}.json`);
    const { questions } = library.buildGame(id, 15);
    assert.deepEqual(questions.map((q) => q.question), source.questions.map((q) => q.question));
    questions.forEach((q, i) => {
      const original = source.questions[i];
      if (i === 0) {
        // Question 1: three real options in A-C plus a joke in D.
        assert.equal(q.options[q.correct], original.options[original.correctAnswerIndex]);
        assert.ok(q.correct <= 2);
        q.options.slice(0, 3).forEach((o) => assert.ok(original.options.includes(o)));
        assert.ok(!original.options.includes(q.options[3]));
      } else {
        assert.deepEqual(q.options, original.options);
        assert.equal(q.correct, original.correctAnswerIndex);
      }
      assert.equal(q.explanation, original.explanation);
      assert.equal(q.difficulty, original.level);
    });
  }
});

test('random selection skips played banks until the history is reset', (t) => {
  const { library, options } = makeLibrary(t);
  const total = library.banks.length;
  const seen = new Set();
  for (let i = 0; i < total; i++) {
    const id = library.randomUnusedBank(15);
    assert.ok(!seen.has(id), 'repeated ' + id);
    seen.add(id);
    library.markBankPlayed(id);
  }
  const reopened = new QuestionLibrary(options);
  assert.throws(() => reopened.randomUnusedBank(15), /has been played/);
  assert.ok(reopened.list().filter((b) => b.id !== 'mix').every((b) => b.played));
  reopened.resetHistory();
  assert.ok(seen.has(reopened.randomUnusedBank(15)));
});

test('new, broken and removed bank files are noticed without a restart', (t) => {
  const { library, box } = makeLibrary(t);
  const file = path.join(box.banksDir, 'game_003.json');
  const data = supplied('game_001.json');
  const has = () => library.list().some((b) => b.id === 'game_003');
  assert.equal(library.reloadIfChanged(), false);

  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(library.reloadIfChanged(), true);
  assert.ok(has());

  data.questions[2].correctAnswerIndex = 4;
  data.questions[4].level = 4;
  fs.writeFileSync(file, JSON.stringify(data));
  library.reloadIfChanged();
  assert.ok(!has(), 'a faulty bank is not offered');
  assert.match(library.problems.join(), /game_003\.json: .*level 4 is used twice.*"correctAnswerIndex" must be/);

  fs.writeFileSync(file, '{ not json');
  library.reloadIfChanged();
  assert.match(library.problems.join(), /Not valid JSON/);

  fs.rmSync(file);
  assert.equal(library.reloadIfChanged(), true);
  assert.deepEqual(library.problems, []);
});

test('the first question of every game puts a joke answer in D and the real answer in A, B or C', (t) => {
  const { library } = makeLibrary(t);
  const ids = library.banks.map((b) => b.id).concat('mix');
  for (const id of ids) {
    for (let n = 0; n < 5; n++) {
      const [first, second] = library.buildGame(id, 15).questions;
      assert.ok(first.correct >= 0 && first.correct <= 2, id);
      assert.equal(first.joke, 3);
      assert.equal(new Set(first.options).size, 4);
      assert.equal(second.joke, undefined);
    }
  }
  const replacement = library.findReplacement('mix', 0, 15, []);
  assert.ok(replacement.correct <= 2 && replacement.joke === 3);
});
