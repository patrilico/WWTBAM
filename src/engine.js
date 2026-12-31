'use strict';
const { EventEmitter } = require('node:events');

class GameError extends Error {}

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

/**
 * Authoritative game state. Clients only ever see publicState() / hostState();
 * the correct answer is absent from publicState() until it has been revealed.
 */
class GameEngine extends EventEmitter {
  constructor({ config, library, random = Math.random }) {
    super();
    this.config = config;
    this.library = library;
    this.random = random;
    this.settings = { master: 0.8, music: 0.6, sfx: 0.9, muted: false, animations: true };
    this.musicSeq = 0;
    this.eventSeq = 0;
    this.timers = new Map();
    this.game = null;
    this._clearProgress();
    this.phase = 'lobby';
    this._setMusic('lobby');
  }

  _clearProgress() {
    this._stopAllTimers();
    this.phase = 'lobby';
    this.paused = false;
    this.outcome = null;
    this.index = 0;
    this.correctCount = 0;
    this.winnings = 0;
    this.fun = false; // playing on for fun after a wrong answer: nothing more can be won
    this.funCount = 0;
    this.used = { fifty: false, phone: false, audience: false, doubleDip: false };
    this.celebration = null;
    this.showLadder = false;
    this._clearQuestion();
  }

  _clearQuestion() {
    this.questionShown = false;
    this.revealedCount = 0;
    this.selected = null;
    this.removed = [];
    this.fiftyHere = false; // 50:50 and Double Dip cannot share a question
    this.dip = null; // null | { stage: 'armed' } | { stage: 'second', out: <first, wrong answer> }
    this.overlay = null;
    this.showExplanation = false;
    this.answerShown = false;
    this.endView = 'summary';
  }

  // ---------- timers (pausable) ----------

  _startTimer(name, ms, fn) {
    this._stopTimer(name);
    const timer = { remaining: ms, fn, handle: null, endsAt: 0 };
    this.timers.set(name, timer);
    this._armTimer(name, timer);
  }

  _armTimer(name, timer) {
    timer.endsAt = Date.now() + timer.remaining;
    timer.handle = setTimeout(() => {
      this.timers.delete(name);
      timer.fn();
      this.emit('change');
    }, timer.remaining);
  }

  _stopTimer(name) {
    const timer = this.timers.get(name);
    if (timer) clearTimeout(timer.handle);
    this.timers.delete(name);
  }

  _stopAllTimers() {
    for (const name of [...this.timers.keys()]) this._stopTimer(name);
  }

  _remaining(name) {
    const timer = this.timers.get(name);
    if (!timer) return 0;
    return this.paused ? timer.remaining : Math.max(0, timer.endsAt - Date.now());
  }

  destroy() { this._stopAllTimers(); }

  // ---------- helpers ----------

  get total() { return this.config.prizes.length; }
  get question() { return this.game ? this.game.questions[this.index] : null; }

  _prize(count) { return count > 0 ? this.config.prizes[count - 1] : 0; }

  _guaranteed(count) {
    const reached = this.config.milestones.filter((m) => m <= count);
    return reached.length ? this._prize(Math.max(...reached)) : 0;
  }

  /** low / medium / high, split at the first two milestones. Drives lighting and reveal delays. */
  _stakes(level = this.index + 1) {
    const marks = [...this.config.milestones].sort((a, b) => a - b);
    const low = marks[0] || Math.ceil(this.total / 3);
    const mid = marks[1] || Math.ceil((this.total * 2) / 3);
    if (level <= low) return 'low';
    return level <= mid ? 'medium' : 'high';
  }

  _setMusic(cue) {
    this.music = { cue, seq: ++this.musicSeq, paused: false };
    if (cue) this.lastCue = cue;
  }

  _cue(name) { this.emit('cue', name); }

  _suspense() {
    if (this.music.cue !== 'suspense') this._setMusic('suspense');
  }

  _lifelineEnabled(id) {
    const l = this.config.lifelines[id];
    return !!(l && l.enabled);
  }

  /** available | locked (blocked on this question) | active (Double Dip in play) | used */
  _lifelineStatus(id) {
    if (id === 'doubleDip' && this.dip) return 'active';
    if (this.used[id]) return 'used';
    if ((id === 'fifty' && this.dip) || (id === 'doubleDip' && this.fiftyHere)) return 'locked';
    return 'available';
  }

  /** Which host actions are legal right now; the control panel renders from this. */
  can() {
    const live = !this.paused;
    const asking = live && this.phase === 'question';
    const all = this.revealedCount === 4;
    const overlay = live ? this.overlay : null;
    const lifeline = (id) => asking && all && this._lifelineEnabled(id) && !this.used[id] &&
      !(id === 'fifty' && this.dip) && !(id === 'doubleDip' && this.fiftyHere);
    const answered = this.phase === 'revealed';
    return {
      start: this.phase === 'lobby' || this.phase === 'ended',
      restart: !!this.game && this.phase !== 'lobby',
      reset: this.phase !== 'lobby',
      pause: live && this.phase !== 'lobby' && this.phase !== 'ended',
      resume: this.paused,
      continueIntro: live && this.phase === 'intro',
      showQuestion: live && this.phase === 'ready',
      swapQuestion: live && this.phase === 'ready',
      revealOption: asking && !all,
      revealAll: asking && !all,
      select: asking && all,
      clearSelection: asking && this.selected !== null,
      lock: asking && all && this.selected !== null,
      unlock: live && this.phase === 'locked',
      reveal: live && this.phase === 'locked',
      next: live && answered && !this.timers.has('victory'),
      continueForFun: live && answered && this.selected !== this.question.correct && this.index < this.total - 1,
      walkAway: live && !this.fun && (this.phase === 'ready' || this.phase === 'question' ||
        (answered && this.selected === this.question.correct && this.index < this.total - 1)),
      fifty: lifeline('fifty'),
      phone: lifeline('phone'),
      audience: lifeline('audience'),
      doubleDip: lifeline('doubleDip'),
      phoneStart: !!overlay && overlay.type === 'phone' && overlay.status === 'ready',
      phoneStop: !!overlay && overlay.type === 'phone' && overlay.status === 'running',
      closeVoting: !!overlay && overlay.type === 'audience' && overlay.status === 'voting',
      simulatePoll: !!overlay && overlay.type === 'audience' && overlay.mode === 'live',
      dismissOverlay: !!overlay,
      toggleLadder: live && ['ready', 'question', 'revealed'].includes(this.phase),
      showExplanation: live && (answered || (this.phase === 'ended' && this.answerShown)),
      revealAnswer: this.phase === 'ended' && this.outcome === 'walked' && this.questionShown && this.selected === null
    };
  }

  _require(name) {
    if (!this.can()[name]) throw new GameError('That action is not available right now');
  }

  // ---------- actions ----------

  action(type, payload = {}) {
    const handler = Object.prototype.hasOwnProperty.call(ACTIONS, type) ? ACTIONS[type] : null;
    if (!handler) throw new GameError(`Unknown action: ${type}`);
    const result = handler.call(this, payload || {});
    this.emit('change');
    return result;
  }

  _begin() {
    this._clearProgress();
    this.phase = 'intro';
    this._setMusic(null); // the opening video carries its own sound
    this._startIntroTimer();
  }

  /** Safety limit only: the display normally ends the intro when the video finishes. */
  _startIntroTimer() {
    this._startTimer('intro', this.config.timing.introSeconds * 1000, () => this._toReady('game_start'));
  }

  _toReady(cue = null) {
    this._stopTimer('intro');
    this.phase = 'ready';
    this._setMusic(cue);
  }

  introEnded() {
    if (this.phase !== 'intro' || this.paused || this.music.paused) return;
    this._toReady('game_start');
    this.emit('change');
  }

  _resolve() {
    const q = this.question;
    const correct = this.selected === q.correct;
    const level = this.index + 1;
    if (!correct && this.dip && this.dip.stage === 'armed') {
      this._dipMiss();
      return;
    }
    this.phase = 'revealed';
    this.answerShown = true;
    this._setMusic(correct ? 'correct' : 'wrong');
    if (!correct) {
      if (!this.fun) this.winnings = this._guaranteed(this.correctCount);
      return;
    }
    if (this.fun) {
      this.funCount = level;
      if (level === this.total) this._startTimer('victory', this.config.timing.victoryDelayMs, () => this._end('fun'));
      return;
    }
    this.correctCount = level;
    this.winnings = this._prize(level);
    if (level === this.total) {
      this._startTimer('victory', this.config.timing.victoryDelayMs, () => this._end('won'));
    } else if (this.config.milestones.includes(level)) {
      this._startTimer('milestone', 900, () => {
        this.celebration = { seq: ++this.eventSeq, amount: this._prize(level) };
      });
    }
  }

  /** Double Dip: the first answer was wrong. Drop it and let the contestant choose again, answer unrevealed. */
  _dipMiss() {
    this.dip = { stage: 'second', out: this.selected };
    this.removed.push(this.selected);
    this.selected = null;
    this.phase = 'question';
    this.showLadder = false;
    this._suspense();
    this._cue('dip_miss');
  }

  _end(outcome) {
    this._stopAllTimers();
    this.phase = 'ended';
    this.outcome = outcome;
    this.overlay = null;
    this.showLadder = false;
    this.showExplanation = false;
    this.celebration = null;
    this.endView = 'summary';
    this._setMusic({ won: 'grand_prize', lost: 'game_over', walked: 'walk_away', fun: 'grand_prize' }[outcome]);
  }

  _closeOverlay() {
    if (!this.overlay) return;
    const wasPhone = this.overlay.type === 'phone';
    this._stopTimer('phone');
    this._stopTimer('poll');
    this.overlay = null;
    if (wasPhone && this.phase === 'question') this._suspense();
  }

  _openLifeline(id, cue = 'lifeline') {
    this._require(id);
    this._closeOverlay();
    this.used[id] = true;
    this.showLadder = false;
    this._cue(cue);
  }

  _simulatedPoll() {
    const q = this.question;
    const open = [0, 1, 2, 3].filter((i) => !this.removed.includes(i));
    const progress = this.total > 1 ? this.index / (this.total - 1) : 0;
    const wrong = open.filter((i) => i !== q.correct);
    let share = 0.82 - 0.48 * progress + (this.random() - 0.5) * 0.18;
    share = Math.min(0.94, Math.max(1 / open.length - 0.04, share));
    const weights = [0, 0, 0, 0];
    weights[q.correct] = share;
    let pool = 1 - share;
    // On hard questions the crowd is sometimes confidently wrong.
    if (progress > 0.6 && this.random() < 0.25) {
      const decoy = wrong[Math.floor(this.random() * wrong.length)];
      const pull = Math.max(pool * 0.7, Math.min(pool, share + 0.05));
      weights[decoy] += pull;
      pool -= pull;
    }
    const noise = wrong.map(() => 0.3 + this.random());
    const sum = noise.reduce((a, b) => a + b, 0);
    wrong.forEach((i, n) => { weights[i] += (pool * noise[n]) / sum; });
    return toPercentages(weights);
  }

  _startSimulatedPoll() {
    this._stopTimer('poll');
    this.overlay = { type: 'audience', mode: 'simulated', status: 'polling' };
    this._startTimer('poll', this.config.timing.simulatedPollMs, () => {
      this.overlay = { type: 'audience', mode: 'simulated', status: 'results', percentages: this._simulatedPoll(), total: null };
      this._cue('poll_result');
    });
  }

  _closeVoting() {
    const overlay = this.overlay;
    this._stopTimer('poll');
    const counts = [0, 0, 0, 0];
    for (const option of overlay.votes.values()) counts[option]++;
    overlay.status = 'results';
    overlay.total = overlay.votes.size;
    overlay.percentages = overlay.total ? toPercentages(counts) : [0, 0, 0, 0];
    this._cue('poll_result');
  }

  vote(voterId, option) {
    const overlay = this.overlay;
    if (this.paused || !overlay || overlay.type !== 'audience' || overlay.status !== 'voting') {
      throw new GameError('Voting is closed');
    }
    if (![0, 1, 2, 3].includes(option) || this.removed.includes(option)) {
      throw new GameError('That answer is not available');
    }
    overlay.votes.set(String(voterId), option);
    this.emit('change');
  }

  // ---------- views ----------

  _overlayView() {
    const o = this.overlay;
    if (!o) return null;
    if (o.type === 'phone') {
      const total = this.config.lifelines.phone.seconds * 1000;
      const remainingMs = o.status === 'running' ? this._remaining('phone') : o.remainingMs;
      return { type: 'phone', status: o.status, totalMs: total, remainingMs };
    }
    const voting = o.status === 'voting';
    return {
      type: 'audience',
      round: o.round || 0,
      mode: o.mode,
      status: o.status,
      remainingMs: voting ? this._remaining('poll') : 0,
      votes: o.votes ? o.votes.size : null,
      percentages: o.status === 'results' ? o.percentages : null,
      total: o.status === 'results' ? o.total : null
    };
  }

  _visibleQuestion() {
    const q = this.question;
    if (!q || !this.questionShown) return null;
    const onScreen = ['question', 'locked', 'revealing', 'revealed'].includes(this.phase) ||
      (this.phase === 'ended' && this.endView === 'question');
    if (!onScreen) return null;
    return {
      number: this.index + 1,
      text: q.question,
      category: q.category,
      options: q.options.map((o, i) => (i < this.revealedCount ? o : null)),
      removed: this.removed.slice(),
      selected: this.selected,
      locked: ['locked', 'revealing'].includes(this.phase),
      dip: this.dip ? { ...this.dip, out: this.dip.out === undefined ? null : this.dip.out } : null,
      correct: this.answerShown ? q.correct : null,
      explanation: this.answerShown && this.showExplanation ? q.explanation : null,
      source: this.answerShown && this.showExplanation ? q.source : null
    };
  }

  publicState() {
    const { prizes, milestones, title, tagline, lifelines } = this.config;
    // A question bank may play for its own currency (for example euros).
    const currency = (this.game && this.game.currency) || this.config.currency;
    return {
      title,
      tagline,
      currency,
      language: (this.game && this.game.language) || 'en',
      prizes,
      milestones,
      phase: this.phase,
      paused: this.paused,
      outcome: this.outcome,
      contestant: this.game ? this.game.contestant : '',
      level: Math.min(this.index + 1, this.total),
      stakes: this._stakes(),
      correctCount: this.correctCount,
      fun: this.fun,
      ladderCount: this.fun ? this.funCount : this.correctCount,
      winnings: this.winnings,
      guaranteed: this._guaranteed(this.correctCount),
      lifelines: Object.keys(this.used)
        .filter((id) => this._lifelineEnabled(id))
        .map((id) => ({ id, label: lifelines[id].label, used: this.used[id], status: this._lifelineStatus(id) })),
      question: this._visibleQuestion(),
      overlay: this._overlayView(),
      showLadder: this.showLadder,
      celebration: this.celebration,
      settings: { ...this.settings },
      music: { ...this.music }
    };
  }

  hostState() {
    const q = this.question;
    return {
      ...this.publicState(),
      can: this.can(),
      bankTitle: this.game ? this.game.title : '',
      notes: this.game ? this.game.notes : [],
      endView: this.endView,
      answerShown: this.answerShown,
      explanationShown: this.showExplanation,
      private: q && this.phase !== 'lobby'
        ? {
            text: q.question,
            options: q.options,
            correct: q.correct,
            explanation: q.explanation,
            source: q.source,
            category: q.category,
            difficulty: q.difficulty,
            selected: this.selected,
            removed: this.removed,
            dip: this.dip,
            revealedCount: this.revealedCount
          }
        : null,
      audienceDefaultMode: this.config.lifelines.audience.defaultMode,
      revealOptionNext: this.revealedCount < 4 ? 'ABCD'[this.revealedCount] : null
    };
  }
}

function toPercentages(weights) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (w / sum) * 100);
  const out = exact.map(Math.floor);
  const order = exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i++, left--) out[order[i % 4][1]]++;
  return out;
}

const ACTIONS = {
  start({ bankId, contestant, avoidRepeats = true }) {
    this._require('start');
    let built;
    try {
      const id = bankId === 'random' ? this.library.randomUnusedBank(this.total) : bankId;
      built = this.library.buildGame(id, this.total, { avoidRepeats });
    } catch (e) { throw new GameError(e.message); }
    this.game = { ...built, avoidRepeats, contestant: String(contestant || '').trim().slice(0, 40) };
    this._begin();
    return { notes: built.notes };
  },
  restart() {
    this._require('restart');
    this._begin();
  },
  reset() {
    this._require('reset');
    this._clearProgress();
    this.game = null;
    this._setMusic('lobby');
  },
  pause() {
    this._require('pause');
    for (const timer of this.timers.values()) {
      clearTimeout(timer.handle);
      timer.remaining = Math.max(0, timer.endsAt - Date.now());
    }
    this.paused = true;
  },
  resume() {
    this._require('resume');
    this.paused = false;
    for (const [name, timer] of this.timers) this._armTimer(name, timer);
  },
  continueIntro() {
    this._require('continueIntro');
    this._toReady('game_start');
  },
  showQuestion() {
    this._require('showQuestion');
    this.phase = 'question';
    this.questionShown = true;
    this.showLadder = false;
    this.celebration = null;
    this.library.markUsed(this.question.id);
    this.library.markBankPlayed(this.game.bankId);
    this._setMusic('question');
  },
  swapQuestion() {
    this._require('swapQuestion');
    const ids = this.game.questions.map((q) => q.id);
    const next = this.library.findReplacement(this.game.bankId, this.index, this.total, ids, this.game.avoidRepeats);
    if (!next) throw new GameError('No spare question is available');
    this.game.questions[this.index] = next;
  },
  revealOption() {
    this._require('revealOption');
    this.revealedCount++;
    this._cue('option_reveal');
    if (this.revealedCount === 4) this._suspense();
  },
  revealAll() {
    this._require('revealAll');
    this.revealedCount = 4;
    this._cue('option_reveal');
    this._suspense();
  },
  select({ option }) {
    this._require('select');
    if (![0, 1, 2, 3].includes(option) || this.removed.includes(option)) {
      throw new GameError('That answer is not available');
    }
    if (this.selected !== option) this._cue('select');
    this.selected = option;
    this.showLadder = false;
  },
  /** One tap by the host: choose the answer and lock it in, with the final-answer sound. */
  answer({ option }) {
    this._require('select');
    if (![0, 1, 2, 3].includes(option) || this.removed.includes(option)) {
      throw new GameError('That answer is not available');
    }
    this.selected = option;
    ACTIONS.lock.call(this);
  },
  clearSelection() {
    this._require('clearSelection');
    this.selected = null;
  },
  lock() {
    this._require('lock');
    this._closeOverlay();
    this.showLadder = false;
    this.phase = 'locked';
    this._setMusic('final');
  },
  unlock() {
    this._require('unlock');
    this.phase = 'question';
    this._suspense();
  },
  reveal() {
    this._require('reveal');
    this.phase = 'revealing';
    const delay = this.config.timing.revealDelayMs[this._stakes()] || 0;
    if (delay > 0) this._startTimer('reveal', delay, () => this._resolve());
    else this._resolve();
  },
  next() {
    this._require('next');
    this._stopTimer('milestone');
    if (this.selected !== this.question.correct) {
      this.endView = 'summary';
      this._end('lost');
      return;
    }
    this.index++;
    this.celebration = null;
    this._clearQuestion();
    this._toReady();
  },
  /** After a wrong answer: keep going for fun. The prize already banked is unchanged and nothing more can be won. */
  continueForFun() {
    this._require('continueForFun');
    if (!this.fun) this.funCount = this.correctCount;
    this.fun = true;
    this._stopTimer('milestone');
    this.index++;
    this.celebration = null;
    this._clearQuestion();
    this._toReady();
  },
  walkAway() {
    this._require('walkAway');
    this._cue('lifeline');
    this.winnings = this._prize(this.correctCount);
    // After a correct answer the current question is already settled.
    if (this.phase === 'revealed') this.questionShown = false;
    if (this.phase !== 'revealed') this.selected = null;
    this._end('walked');
  },
  revealAnswer() {
    this._require('revealAnswer');
    this.revealedCount = 4;
    this.answerShown = true;
    this.endView = 'question';
    this._setMusic('correct');
  },
  setEndView({ view }) {
    if (this.phase !== 'ended') throw new GameError('The game has not ended');
    this.endView = view === 'question' && this.answerShown && this.questionShown ? 'question' : 'summary';
  },
  showExplanation({ show }) {
    this._require('showExplanation');
    this.showExplanation = !!show;
    if (show) { this.showLadder = false; this.celebration = null; }
  },
  toggleLadder({ show }) {
    this._require('toggleLadder');
    this.showLadder = !!show;
  },
  lifeline({ id, mode }) {
    if (id === 'fifty') {
      this._openLifeline('fifty');
      this.fiftyHere = true;
      const q = this.question;
      const wrong = [0, 1, 2, 3].filter((i) => i !== q.correct);
      const keep = wrong[Math.floor(this.random() * wrong.length)];
      this.removed = wrong.filter((i) => i !== keep);
      if (this.removed.includes(this.selected)) this.selected = null;
    } else if (id === 'doubleDip') {
      this._openLifeline('doubleDip', 'double_dip');
      this.dip = { stage: 'armed' };
    } else if (id === 'phone') {
      this._openLifeline('phone');
      this.overlay = { type: 'phone', status: 'ready', remainingMs: this.config.lifelines.phone.seconds * 1000 };
    } else if (id === 'audience') {
      this._openLifeline('audience');
      const chosen = mode || this.config.lifelines.audience.defaultMode;
      if (chosen === 'live') {
        this.overlay = { type: 'audience', mode: 'live', status: 'voting', votes: new Map(), round: ++this.eventSeq };
        this._startTimer('poll', this.config.lifelines.audience.voteSeconds * 1000, () => this._closeVoting());
      } else {
        this._startSimulatedPoll();
      }
    } else {
      throw new GameError('Unknown lifeline');
    }
  },
  phoneStart() {
    this._require('phoneStart');
    this.overlay.status = 'running';
    this._setMusic('phone_countdown');
    this._startTimer('phone', this.config.lifelines.phone.seconds * 1000, () => {
      this.overlay.status = 'done';
      this.overlay.remainingMs = 0;
      this._cue('time_up');
      this._suspense();
    });
  },
  phoneStop() {
    this._require('phoneStop');
    this.overlay.remainingMs = this._remaining('phone');
    this.overlay.status = 'done';
    this._stopTimer('phone');
    this._suspense();
  },
  closeVoting() {
    this._require('closeVoting');
    this._closeVoting();
  },
  simulatePoll() {
    this._require('simulatePoll');
    this._startSimulatedPoll();
  },
  dismissOverlay() {
    this._require('dismissOverlay');
    this._closeOverlay();
  },
  audio({ command }) {
    if (this.paused) throw new GameError('Resume the show first');
    const intro = this.phase === 'intro';
    if (command === 'pause') {
      if (intro) this._stopTimer('intro');
      if (intro || this.music.cue) this.music = { ...this.music, paused: true };
    } else if (command === 'play') {
      if (this.music.paused) {
        this.music = { ...this.music, paused: false };
        if (intro) this._startIntroTimer();
      } else if (!intro && this.lastCue) {
        this._setMusic(this.lastCue);
      }
    } else if (command === 'stop') {
      if (intro) this._toReady();
      else this._setMusic(null);
    } else if (command === 'skip') {
      if (intro) this._toReady('game_start');
      else this._setMusic(this.music.cue === 'question' ? 'suspense' : null);
    } else {
      throw new GameError('Unknown audio command');
    }
  },
  setAudio({ master, music, sfx, muted }) {
    if (master !== undefined) this.settings.master = clamp01(master);
    if (music !== undefined) this.settings.music = clamp01(music);
    if (sfx !== undefined) this.settings.sfx = clamp01(sfx);
    if (muted !== undefined) this.settings.muted = !!muted;
  },
  setAnimations({ enabled }) {
    this.settings.animations = !!enabled;
  },
  playCue({ cue }) {
    if (!/^[a-z_]{1,32}$/.test(String(cue))) throw new GameError('Unknown sound');
    this._cue(cue);
  },
  playMusic({ cue }) {
    if (cue !== null && !/^[a-z_]{1,32}$/.test(String(cue))) throw new GameError('Unknown music');
    this._setMusic(cue);
  }
};

module.exports = { GameEngine, GameError, toPercentages };
