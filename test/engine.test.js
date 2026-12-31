'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadConfig, merge, validate } = require('../src/config');
const { QuestionLibrary } = require('../src/library');
const { GameEngine, toPercentages } = require('../src/engine');
const { ROOT, sandbox, FAST, sleep } = require('./helpers');

function setup(t, overrides = {}) {
  const box = sandbox();
  const config = validate(merge(merge(loadConfig(path.join(ROOT, 'config', 'game.json')), FAST), overrides));
  const library = new QuestionLibrary({ dir: box.banksDir, historyFile: path.join(box.dataDir, 'history.json') });
  const engine = new GameEngine({ config, library });
  const cues = [];
  engine.on('cue', (name) => cues.push(name));
  t.after(() => { engine.destroy(); box.remove(); });
  return { engine, library, config, cues, box };
}

function start(engine, bankId = 'game-01-opening-night') {
  engine.action('start', { bankId, contestant: 'Ada' });
  engine.action('continueIntro');
}

function show(engine) {
  engine.action('showQuestion');
  engine.action('revealAll');
}

/** Plays the current question; returns after the answer is revealed. */
function answer(engine, correctly) {
  show(engine);
  const right = engine.hostState().private.correct;
  engine.action('select', { option: correctly ? right : (right + 1) % 4 });
  engine.action('lock');
  engine.action('reveal');
}

function climb(engine, count) {
  for (let i = 0; i < count; i++) {
    answer(engine, true);
    engine.action('next');
  }
}

test('public state never carries the answer or unrevealed options before the host allows it', (t) => {
  const { engine } = setup(t);
  start(engine);
  assert.equal(engine.publicState().question, null, 'nothing on screen before the question is shown');
  assert.equal(engine.publicState().private, undefined);

  engine.action('showQuestion');
  let q = engine.publicState().question;
  assert.deepEqual(q.options, [null, null, null, null]);
  assert.equal(q.correct, null);
  assert.equal(q.explanation, null);

  engine.action('revealOption');
  q = engine.publicState().question;
  assert.equal(q.options.filter((o) => o !== null).length, 1);

  engine.action('revealAll');
  engine.action('select', { option: 0 });
  engine.action('lock');
  assert.equal(engine.publicState().question.correct, null);
  assert.ok(!JSON.stringify(engine.publicState()).includes(engine.hostState().private.explanation));

  engine.action('reveal');
  assert.equal(engine.publicState().question.correct, engine.hostState().private.correct);
  assert.equal(engine.publicState().question.explanation, null, 'explanation still needs its own authorization');
  engine.action('showExplanation', { show: true });
  assert.ok(engine.publicState().question.explanation);
});

test('a full climb pays every rung, holds milestones and wins the grand prize', async (t) => {
  const { engine, config } = setup(t);
  start(engine);
  for (let level = 1; level <= 15; level++) {
    assert.equal(engine.publicState().level, level);
    answer(engine, true);
    assert.equal(engine.publicState().winnings, config.prizes[level - 1]);
    if (level < 15) engine.action('next');
  }
  assert.equal(engine.can().next, false);
  await sleep(80);
  const state = engine.publicState();
  assert.equal(state.phase, 'ended');
  assert.equal(state.outcome, 'won');
  assert.equal(state.winnings, 1000000);
  assert.equal(state.music.cue, 'grand_prize');
});

test('milestone celebration appears after question 5', async (t) => {
  const { engine } = setup(t);
  start(engine);
  climb(engine, 4);
  answer(engine, true);
  assert.equal(engine.publicState().celebration, null);
  await sleep(1000);
  assert.equal(engine.publicState().celebration.amount, 1000);
  assert.equal(engine.publicState().music.cue, 'correct');
});

test('a wrong answer drops to the last milestone', (t) => {
  for (const [climbed, prize] of [[0, 0], [4, 0], [7, 1000], [12, 32000]]) {
    const { engine } = setup(t);
    start(engine);
    climb(engine, climbed);
    answer(engine, false);
    assert.equal(engine.publicState().winnings, prize, `after ${climbed} correct`);
    engine.action('next');
    assert.equal(engine.publicState().outcome, 'lost');
    assert.equal(engine.publicState().question, null);
  }
});

test('walking away keeps the winnings and can then reveal the answer', (t) => {
  const { engine } = setup(t);
  start(engine);
  climb(engine, 6);
  show(engine);
  engine.action('walkAway');
  let state = engine.publicState();
  assert.equal(state.outcome, 'walked');
  assert.equal(state.winnings, 2000);
  assert.equal(state.question, null);
  engine.action('revealAnswer');
  state = engine.publicState();
  assert.equal(state.question.correct, engine.hostState().private.correct);
});

test('50:50 removes two wrong answers, only once', (t) => {
  const { engine } = setup(t);
  start(engine);
  engine.action('showQuestion');
  assert.throws(() => engine.action('lifeline', { id: 'fifty' }), /not available/);
  engine.action('revealAll');
  engine.action('lifeline', { id: 'fifty' });
  const { removed, correct } = engine.hostState().private;
  assert.equal(removed.length, 2);
  assert.ok(!removed.includes(correct));
  assert.throws(() => engine.action('select', { option: removed[0] }), /not available/);
  assert.throws(() => engine.action('lifeline', { id: 'fifty' }), /not available/);
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'fifty').used, true);
});

test('phone a friend counts down, pauses and expires', async (t) => {
  const { engine, cues } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'phone' });
  engine.action('phoneStart');
  assert.equal(engine.publicState().music.cue, 'phone_countdown');
  engine.action('pause');
  const left = engine.publicState().overlay.remainingMs;
  await sleep(300);
  assert.equal(engine.publicState().overlay.status, 'running', 'no time passes while paused');
  assert.equal(engine.publicState().overlay.remainingMs, left);
  assert.throws(() => engine.action('select', { option: 0 }), /not available/);
  engine.action('resume');
  await sleep(300);
  assert.equal(engine.publicState().overlay.status, 'done');
  assert.ok(cues.includes('time_up'));
});

test('simulated audience poll totals 100 and ignores removed answers', async (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'fifty' });
  engine.action('lifeline', { id: 'audience', mode: 'simulated' });
  assert.equal(engine.publicState().overlay.percentages, null);
  await sleep(80);
  const { percentages } = engine.publicState().overlay;
  assert.equal(percentages.reduce((a, b) => a + b, 0), 100);
  for (const i of engine.hostState().private.removed) assert.equal(percentages[i], 0);
});

test('live voting counts one vote per device and hides the tally until closed', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  assert.throws(() => engine.vote('x', 0), /closed/);
  engine.action('lifeline', { id: 'audience', mode: 'live' });
  engine.vote('a', 0);
  engine.vote('b', 1);
  engine.vote('c', 1);
  engine.vote('a', 1);
  assert.equal(engine.publicState().overlay.votes, 3);
  assert.equal(engine.publicState().overlay.percentages, null);
  assert.throws(() => engine.vote('d', 7), /not available/);
  engine.action('closeVoting');
  assert.deepEqual(engine.publicState().overlay.percentages, [0, 100, 0, 0]);
  assert.throws(() => engine.vote('d', 0), /closed/);
});

test('percentages always add up to 100', () => {
  assert.equal(toPercentages([1, 1, 1, 0]).reduce((a, b) => a + b, 0), 100);
  assert.equal(toPercentages([1, 2, 3, 7]).reduce((a, b) => a + b, 0), 100);
});

test('unlock, swap, restart and reset behave', (t) => {
  const { engine } = setup(t);
  start(engine);
  const before = engine.hostState().private.text;
  engine.action('swapQuestion');
  assert.notEqual(engine.hostState().private.text, before);
  show(engine);
  engine.action('select', { option: 2 });
  engine.action('lock');
  assert.throws(() => engine.action('select', { option: 1 }), /not available/);
  engine.action('unlock');
  engine.action('select', { option: 1 });
  assert.equal(engine.publicState().question.selected, 1);
  engine.action('restart');
  assert.equal(engine.publicState().phase, 'intro');
  engine.action('reset');
  assert.equal(engine.publicState().phase, 'lobby');
  assert.equal(engine.hostState().private, null);
  assert.throws(() => engine.action('nonsense'), /Unknown action/);
  assert.throws(() => engine.action('__proto__'), /Unknown action/);
});

test('custom prizes, milestones and disabled lifelines are honoured', (t) => {
  const { engine } = setup(t, { prizes: [10, 20, 30, 40, 50], milestones: [2], lifelines: { phone: { enabled: false } } });
  start(engine);
  assert.deepEqual(engine.publicState().lifelines.map((l) => l.id), ['fifty', 'audience', 'doubleDip']);
  climb(engine, 3);
  answer(engine, false);
  assert.equal(engine.publicState().winnings, 20);
});

test('one music track follows the game from the opening video to the reveal', (t) => {
  const { engine } = setup(t);
  const cue = () => engine.publicState().music.cue;
  engine.action('start', { bankId: 'mix' });
  assert.equal(cue(), null, 'the video supplies the intro sound');
  engine.introEnded();
  assert.equal(engine.publicState().phase, 'ready');
  assert.equal(cue(), 'game_start');
  engine.action('showQuestion');
  assert.equal(cue(), 'question');
  for (let i = 0; i < 4; i++) engine.action('revealOption');
  assert.equal(cue(), 'suspense');
  const { correct } = engine.hostState().private;
  engine.action('select', { option: correct });
  assert.equal(cue(), 'suspense');
  engine.action('lock');
  assert.equal(cue(), 'final');
  engine.action('unlock');
  assert.equal(cue(), 'suspense');
  engine.action('lock');
  engine.action('reveal');
  assert.equal(cue(), 'correct');
  engine.action('next');
  assert.equal(cue(), null);
});

test('the quizmaster can pause, resume, skip and stop the audio and video', (t) => {
  const { engine } = setup(t);
  const music = () => engine.publicState().music;
  engine.action('start', { bankId: 'mix' });
  engine.action('audio', { command: 'pause' });
  assert.equal(music().paused, true);
  engine.introEnded();
  assert.equal(engine.publicState().phase, 'intro', 'a paused video cannot end the intro');
  engine.action('audio', { command: 'play' });
  assert.equal(music().paused, false);
  engine.action('audio', { command: 'skip' });
  assert.equal(engine.publicState().phase, 'ready');

  engine.action('showQuestion');
  engine.action('audio', { command: 'skip' });
  assert.equal(music().cue, 'suspense');
  const { seq } = music();
  engine.action('audio', { command: 'pause' });
  assert.deepEqual(music(), { cue: 'suspense', seq, paused: true });
  engine.action('audio', { command: 'play' });
  assert.deepEqual(music(), { cue: 'suspense', seq, paused: false }, 'resumes the same track');
  engine.action('audio', { command: 'stop' });
  assert.equal(music().cue, null);
  engine.action('audio', { command: 'play' });
  assert.equal(music().cue, 'suspense', 'play restarts the last track');
  engine.action('pause');
  assert.throws(() => engine.action('audio', { command: 'skip' }), /Resume the show/);
  engine.action('resume');
  assert.throws(() => engine.action('audio', { command: 'rewind' }), /Unknown/);
});

for (const bankId of ['game_001', 'game_002']) {
  test(`${bankId} plays from question 1 to the grand prize with all lifelines`, async (t) => {
    const { engine, config } = setup(t);
    const source = require(`../question-banks/${bankId}.json`).questions;
    engine.action('start', { bankId });
    engine.introEnded();
    for (let level = 1; level <= 15; level++) {
      const expected = source[level - 1];
      engine.action('showQuestion');
      engine.action('revealAll');
      const shown = engine.publicState();
      assert.equal(shown.question.text, expected.question);
      assert.deepEqual(shown.question.options, expected.options);
      assert.equal(shown.question.correct, null);
      assert.ok(!JSON.stringify(shown).includes(expected.explanation), 'explanation stays private');
      assert.equal(engine.hostState().private.correct, expected.correctAnswerIndex);
      assert.equal(engine.hostState().private.explanation, expected.explanation);
      if (level === 2) {
        engine.action('lifeline', { id: 'fifty' });
        assert.equal(engine.publicState().question.removed.length, 2);
        assert.ok(!engine.publicState().question.removed.includes(expected.correctAnswerIndex));
      }
      if (level === 3) { engine.action('lifeline', { id: 'phone' }); engine.action('dismissOverlay'); }
      if (level === 4) { engine.action('lifeline', { id: 'audience', mode: 'simulated' }); engine.action('dismissOverlay'); }
      engine.action('select', { option: expected.correctAnswerIndex });
      engine.action('lock');
      assert.equal(engine.publicState().question.correct, null);
      engine.action('reveal');
      assert.equal(engine.publicState().question.correct, expected.correctAnswerIndex);
      if (level < 15) engine.action('next');
    }
    await sleep(80);
    assert.equal(engine.publicState().outcome, 'won');
    assert.equal(engine.publicState().winnings, config.prizes[14]);
  });
}

test('a wrong answer is judged wrong, and only shown banks count as played', (t) => {
  const { engine, library } = setup(t);
  const played = () => library.list().filter((b) => b.played).map((b) => b.id);
  engine.action('start', { bankId: 'random' });
  engine.introEnded();
  assert.deepEqual(played(), [], 'starting alone does not use up a bank');
  engine.action('showQuestion');
  assert.equal(played().length, 1);
  engine.action('revealAll');
  const { correct } = engine.hostState().private;
  engine.action('select', { option: (correct + 1) % 4 });
  engine.action('lock');
  engine.action('reveal');
  engine.action('next');
  assert.equal(engine.publicState().outcome, 'lost');
  assert.equal(engine.publicState().winnings, 0);
});

test('Double Dip: a correct first answer progresses normally and the lifeline is spent', (t) => {
  const { engine, cues } = setup(t);
  start(engine);
  show(engine);
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'doubleDip').status, 'available');
  engine.action('lifeline', { id: 'doubleDip' });
  assert.ok(cues.includes('double_dip'));
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'doubleDip').status, 'active');
  engine.action('select', { option: engine.hostState().private.correct });
  engine.action('lock');
  engine.action('reveal');
  assert.equal(engine.publicState().phase, 'revealed');
  assert.equal(engine.publicState().correctCount, 1);
  engine.action('next');
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'doubleDip').status, 'used');
  show(engine);
  assert.equal(engine.can().doubleDip, false, 'once per game');
  assert.throws(() => engine.action('lifeline', { id: 'doubleDip' }), /not available/);
});

test('Double Dip: a wrong first answer is eliminated without revealing the answer, then a second try', (t) => {
  const { engine, cues } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'doubleDip' });
  const { correct } = engine.hostState().private;
  const wrong = (correct + 1) % 4;
  engine.action('select', { option: wrong });
  engine.action('lock');
  engine.action('reveal');
  const state = engine.publicState();
  assert.equal(state.phase, 'question');
  assert.deepEqual(state.question.removed, [wrong]);
  assert.equal(state.question.dip.stage, 'second');
  assert.equal(state.question.dip.out, wrong);
  assert.equal(state.question.correct, null, 'the answer is not revealed');
  assert.equal(state.question.selected, null);
  assert.equal(state.correctCount, 0);
  assert.ok(cues.includes('dip_miss'));
  assert.throws(() => engine.action('select', { option: wrong }), /not available/);
  assert.equal(engine.can().fifty, false);
  engine.action('select', { option: correct });
  engine.action('lock');
  engine.action('reveal');
  assert.equal(engine.publicState().correctCount, 1);
  assert.equal(engine.publicState().question.correct, correct);
  engine.action('next');
  assert.equal(engine.publicState().phase, 'ready');
});

test('Double Dip: a wrong second answer ends the game normally', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'doubleDip' });
  const { correct } = engine.hostState().private;
  const wrongs = [0, 1, 2, 3].filter((i) => i !== correct);
  for (const option of wrongs.slice(0, 2)) {
    engine.action('select', { option });
    engine.action('lock');
    engine.action('reveal');
  }
  assert.equal(engine.publicState().phase, 'revealed');
  assert.equal(engine.publicState().question.correct, correct);
  engine.action('next');
  assert.equal(engine.publicState().outcome, 'lost');
});

test('Double Dip cannot be combined with 50:50 on the same question, in either order', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'doubleDip' });
  assert.throws(() => engine.action('lifeline', { id: 'fifty' }), /not available/);
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'fifty').status, 'locked');
});

test('50:50 first locks Double Dip for that question only', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('lifeline', { id: 'fifty' });
  assert.throws(() => engine.action('lifeline', { id: 'doubleDip' }), /not available/);
  assert.equal(engine.publicState().lifelines.find((l) => l.id === 'doubleDip').status, 'locked');
  engine.action('select', { option: engine.hostState().private.correct });
  engine.action('lock');
  engine.action('reveal');
  engine.action('next');
  show(engine);
  assert.equal(engine.can().doubleDip, true, 'a later question is free again');
});

test('Double Dip must be activated before locking in', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('select', { option: 0 });
  engine.action('lock');
  assert.throws(() => engine.action('lifeline', { id: 'doubleDip' }), /not available/);
});

test('answer locks the chosen option in one step, with the final-answer music', (t) => {
  const { engine } = setup(t);
  start(engine);
  show(engine);
  engine.action('answer', { option: 2 });
  const state = engine.publicState();
  assert.equal(state.phase, 'locked');
  assert.equal(state.question.selected, 2);
  assert.equal(state.music.cue, 'final');
  engine.action('unlock');
  engine.action('lifeline', { id: 'fifty' });
  const removed = engine.hostState().private.removed;
  assert.throws(() => engine.action('answer', { option: removed[0] }), /not available/);
});

test('after a wrong answer the host can keep playing for fun without changing the banked prize', (t) => {
  const { engine } = setup(t);
  start(engine);
  climb(engine, 6);
  assert.equal(engine.can().continueForFun, false, 'only after a wrong answer');
  answer(engine, false);
  assert.equal(engine.can().continueForFun, true);
  assert.equal(engine.publicState().winnings, 1000, 'milestone 5 is banked');
  engine.action('continueForFun');
  let state = engine.publicState();
  assert.equal(state.phase, 'ready');
  assert.equal(state.level, 8);
  assert.equal(state.fun, true);
  assert.equal(state.winnings, 1000);
  assert.equal(engine.can().walkAway, false);
  answer(engine, true);
  engine.action('next');
  state = engine.publicState();
  assert.equal(state.winnings, 1000, 'nothing more can be won');
  assert.equal(state.correctCount, 6);
  assert.equal(state.ladderCount, 8);
  answer(engine, false);
  engine.action('next');
  assert.equal(engine.publicState().outcome, 'lost');
  assert.equal(engine.publicState().winnings, 1000);
});

test('playing for fun to the top ends with the banked prize, not the grand prize', async (t) => {
  const { engine } = setup(t);
  start(engine);
  answer(engine, false);
  engine.action('continueForFun');
  for (let i = 1; i < 15; i++) { answer(engine, true); if (i < 14) engine.action('next'); }
  await sleep(80);
  const state = engine.publicState();
  assert.equal(state.outcome, 'fun');
  assert.equal(state.winnings, 0);
});

test('a bank can play for its own currency, and other banks keep the default', (t) => {
  const { engine } = setup(t);
  assert.equal(engine.publicState().currency, '$');
  engine.action('start', { bankId: 'italiano_A2_quiz_1', contestant: 'Ada' });
  assert.equal(engine.publicState().currency, '€');
  engine.action('reset');
  assert.equal(engine.publicState().currency, '$');
  engine.action('start', { bankId: 'game_001', contestant: 'Ada' });
  assert.equal(engine.publicState().currency, '$');
});

test('the on-screen language follows the question bank', (t) => {
  const { engine } = setup(t);
  assert.equal(engine.publicState().language, 'en');
  engine.action('start', { bankId: 'italiano_A2_quiz_2', contestant: 'Ada' });
  assert.equal(engine.publicState().language, 'it');
  engine.action('reset');
  engine.action('start', { bankId: 'game_001', contestant: 'Ada' });
  assert.equal(engine.publicState().language, 'en');
});
