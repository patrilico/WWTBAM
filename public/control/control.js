/* Quizmaster panel: renders the host state and sends actions; the server decides what is legal. */
(function () {
  'use strict';

  var G = window.Game;
  var $ = G.$;
  var el = G.el;
  var LETTERS = ['A', 'B', 'C', 'D'];
  var PHASES = { lobby: 'Lobby', intro: 'Opening sequence', ready: 'Ready', question: 'Question in play', locked: 'Answer locked', revealing: 'Revealing', revealed: 'Answer revealed', ended: 'Game over' };
  var BOARD_EXCLUDE = { lobby: true };
  var cueLabels = {};

  var state = null;
  var socket = null;
  var busy = false;
  var primary = { key: '', run: null };
  var cooldownUntil = 0;
  var phoneClock = G.Countdown();
  var pollClock = G.Countdown();
  var toastTimer = null;
  var modeChosen = false;
  var bankSignature = '';

  function toast(message, isError) {
    var node = $('#toast');
    node.textContent = message;
    node.className = 'show' + (isError ? ' error' : '');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { node.className = ''; }, isError ? 4500 : 2500);
  }

  /** Emit with acknowledgement; taps are ignored until the server has answered. */
  function send(event, payload, done) {
    if (busy || !socket) return;
    busy = true;
    var release = window.setTimeout(function () { busy = false; }, event === 'openTdb' ? 1000 : 4000);
    socket.emit(event, payload, function (result) {
      busy = false;
      window.clearTimeout(release);
      if (!result.ok) toast(result.error, true);
      else if (done) done(result);
    });
    if (event === 'openTdb') busy = false; // long download must not freeze the show controls
  }

  function act(type, payload, done) {
    send('action', { type: type, payload: payload }, done);
  }

  function showTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) {
      b.classList.toggle('active', b.dataset.tab === name);
    });
    ['game', 'sound', 'setup'].forEach(function (tab) { $('#tab-' + tab).hidden = tab !== name; });
    window.scrollTo(0, 0);
  }

  // ---------- rendering ----------

  var answerButtons = LETTERS.map(function (letter, i) {
    var button = el('button', 'answer');
    button.type = 'button';
    button.appendChild(el('b', null, letter));
    var text = el('span');
    var tag = el('em');
    button.appendChild(text);
    button.appendChild(tag);
    button.addEventListener('click', function () { act('answer', { option: i }); });
    $('#answers').appendChild(button);
    return { button: button, text: text, tag: tag };
  });

  function renderHeader(s) {
    var label = PHASES[s.phase] || s.phase;
    if (s.phase !== 'lobby' && s.phase !== 'ended') label = 'Q' + s.level + ' · ' + label;
    if (s.phase === 'ended') label = { won: 'Grand prize won', lost: 'Game over', walked: 'Walked away', fun: 'Finished for fun' }[s.outcome];
    $('#phaseLabel').textContent = s.paused ? 'Paused' : label;
    var money = '';
    if (s.phase !== 'lobby') {
      money = (s.contestant ? s.contestant + ' · ' : '') +
        (s.phase === 'ended' ? 'Leaves with ' + G.money(s.currency, s.winnings)
          : 'For ' + G.money(s.currency, s.prizes[s.level - 1]) + ' · Banked ' +
            G.money(s.currency, s.correctCount ? s.prizes[s.correctCount - 1] : 0) + ' · Safe ' + G.money(s.currency, s.guaranteed));
    }
    $('#moneyLabel').textContent = money;

    var p = s.presence;
    var presence = $('#presence');
    var text = p.displays ? p.displays + ' display' + (p.displays > 1 ? 's' : '') : 'No main display connected';
    if (p.displays && !p.displaysWithSound) text += ' (sound off)';
    text += ' · ' + p.audience + ' audience phone' + (p.audience === 1 ? '' : 's');
    presence.textContent = text;
    presence.className = !p.displays || !p.displaysWithSound ? 'warn' : '';

    $('#pauseBtn').textContent = s.paused ? 'Resume' : 'Pause';
    $('#pauseBtn').disabled = !(s.can.pause || s.can.resume);
  }

  function renderQuestion(s) {
    var q = s['private'];
    var showQuestion = !!q && s.phase !== 'intro';
    $('#questionCard').hidden = !showQuestion;
    $('#idleCard').hidden = showQuestion;
    if (!showQuestion) {
      $('#idleTitle').textContent = s.phase === 'intro' ? 'The opening sequence is playing' : 'No game running';
      $('#idleText').textContent = s.phase === 'intro'
        ? 'Skip it below, or wait for it to finish.'
        : 'Choose a question bank on the Setup tab to begin.';
      return;
    }
    var hide = $('#hideAnswer').checked;
    var shown = !!s.question;
    var settled = s.phase === 'revealed' || (s.phase === 'ended' && s.answerShown);

    $('#qMeta').textContent = q.category + ' · difficulty ' + q.difficulty + ' of 15 · ' + s.bankTitle;
    $('#qText').textContent = q.text;
    $('#qVisibility').textContent = s.phase === 'ready' ? 'Not yet on screen. Read it through first.'
      : shown && q.revealedCount < 4 ? q.revealedCount + ' of 4 answers on screen' : '';

    answerButtons.forEach(function (node, i) {
      var removed = q.removed.indexOf(i) >= 0;
      var selected = q.selected === i;
      var classes = node.button.classList;
      node.text.textContent = q.options[i];
      classes.toggle('removed', removed);
      classes.toggle('correct', !hide && q.correct === i);
      classes.toggle('selected', selected && !settled);
      classes.toggle('wrong', settled && selected && q.correct !== i);
      classes.toggle('hiddenOnScreen', i >= q.revealedCount && s.phase === 'question');
      node.tag.textContent = selected ? (s.phase === 'locked' || s.phase === 'revealing' || settled ? 'Final answer' : 'Chosen')
        : removed ? (s['private'].dip && s['private'].dip.out === i ? 'First try (wrong)' : 'Removed') : !hide && q.correct === i ? 'Correct' : '';
      node.button.disabled = !s.can.select || removed;
    });

    $('#answerNotes').hidden = hide;
    $('#correctLine').textContent = LETTERS[q.correct] + ' - ' + q.options[q.correct];
    $('#qExplanation').textContent = q.explanation || '';
    $('#qSource').textContent = q.source ? 'Source: ' + q.source : '';
  }

  function renderLifelines(s) {
    var inPlay = s.phase !== 'lobby' && s.phase !== 'ended';
    $('#lifelineCard').hidden = !inPlay;
    Array.prototype.forEach.call(document.querySelectorAll('[data-lifeline]'), function (button) {
      var id = button.dataset.lifeline;
      var info = s.lifelines.filter(function (l) { return l.id === id; })[0];
      button.hidden = !info;
      if (!info) return;
      button.textContent = info.label;
      button.classList.toggle('used', info.status === 'used');
      button.classList.toggle('active', info.status === 'active');
      button.disabled = !s.can[id];
      button.title = info.status === 'locked' ? 'Not available while the other of 50:50 / Double Dip is in use on this question' : '';
    });
    var dip = s['private'] && s['private'].dip;
    $('#dipInfo').hidden = !dip;
    if (dip) {
      $('#dipInfo').textContent = dip.stage === 'second'
        ? 'Double Dip: ' + LETTERS[dip.out] + ' was wrong and is eliminated. The contestant chooses again; if this answer is wrong the game ends.'
        : 'Double Dip is active. If the first locked answer is wrong it is eliminated and the contestant gets a second try, with the answer not revealed.';
    }
    if (!modeChosen) $('#pollMode').value = s.audienceDefaultMode;

    var o = s.overlay;
    $('#overlayBox').hidden = !o;
    if (!o) return;
    if (o.type === 'phone') phoneClock.set(o.remainingMs, o.status === 'running' && !s.paused);
    else pollClock.set(o.remainingMs, o.status === 'voting' && !s.paused);
    tickOverlay();
  }

  function tickOverlay() {
    var o = state && state.overlay;
    if (!o) return;
    var text;
    if (o.type === 'phone') {
      var seconds = o.status === 'done' ? Math.ceil(o.remainingMs / 1000) : phoneClock.seconds();
      text = o.status === 'ready' ? 'Phone a Friend: start when the friend is on the line.'
        : o.status === 'running' ? 'Friend on the line: ' + seconds + 's left' : 'Phone a Friend finished';
    } else if (o.status === 'voting') {
      text = o.votes + ' votes · ' + pollClock.seconds() + 's left';
    } else if (o.status === 'polling') {
      text = 'Polling the audience…';
    } else {
      text = LETTERS.map(function (l, i) { return l + ' ' + o.percentages[i] + '%'; }).join('   ');
    }
    $('#overlayInfo').textContent = text;
  }

  function setPrimary(key, label, run, className) {
    var button = $('#primary');
    // A changed button stays inert briefly so a double tap cannot skip two steps.
    if (key !== primary.key) {
      cooldownUntil = Date.now() + 600;
      primary.key = key;
    }
    primary.run = run;
    button.textContent = label;
    button.disabled = !run;
    button.className = className || '';
  }

  function renderPrimary(s) {
    var q = s['private'];
    var simple = function (type) { return function () { act(type); }; };
    var setup = function () { showTab('setup'); };
    if (s.paused) return setPrimary('resume', 'Resume the show', simple('resume'));
    switch (s.phase) {
      case 'lobby': return setPrimary('setup', 'Set up a new game', setup);
      case 'intro': return setPrimary('intro', 'Skip intro', simple('continueIntro'));
      case 'ready': return setPrimary('show' + s.level, 'Show question ' + s.level, simple('showQuestion'));
      case 'question':
        if (q.revealedCount < 4) return setPrimary('reveal' + q.revealedCount, 'Reveal answer ' + s.revealOptionNext + ' on screen', simple('revealOption'));
        if (q.selected === null) return setPrimary('pick', 'Tap the contestant’s final answer above to lock it in', null);
        return setPrimary('lock', 'Lock in ' + LETTERS[q.selected] + ' as final answer', simple('lock'), 'lock');
      case 'locked': return setPrimary('doReveal', 'Reveal whether ' + LETTERS[q.selected] + ' is correct', simple('reveal'));
      case 'revealing': return setPrimary('revealing', 'Revealing…', null);
      case 'revealed':
        if (q.selected !== q.correct) return setPrimary('lost', 'Go to game over screen', simple('next'));
        if (s.level === s.prizes.length) return setPrimary('crown', 'Celebrating the grand prize…', null);
        return setPrimary('next', 'Next question', s.can.next ? simple('next') : null);
      default: return setPrimary('again', 'Set up a new game', setup);
    }
  }

  function renderTransport(s) {
    var intro = s.phase === 'intro';
    var cue = s.music.cue;
    var name = intro ? 'Opening video' : cue ? (cueLabels[cue] || cue) : '';
    var playing = !!name && !s.music.paused;
    var toggle = $('#audioToggle');
    toggle.textContent = playing ? 'Pause' : s.music.paused ? 'Resume' : 'Play';
    toggle.dataset.command = playing ? 'pause' : 'play';
    toggle.disabled = s.paused;
    $('#audioStop').disabled = s.paused || !name;
    $('#audioSkip').disabled = s.paused || !name;
    $('#nowPlaying').textContent = (name ? (s.music.paused ? 'Paused: ' : 'Now playing: ') + name : 'Nothing playing') +
      (s.settings.muted ? ' (muted)' : '');
  }

  function renderSound(s) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-volume]'), function (input) {
      if (document.activeElement !== input) input.value = Math.round(s.settings[input.dataset.volume] * 100);
    });
    $('#muteBtn').textContent = s.settings.muted ? 'Unmute' : 'Mute';
    $('#muteBtn').classList.toggle('on', s.settings.muted);
    $('#animBtn').textContent = 'Animations: ' + (s.settings.animations ? 'on' : 'off');
    Array.prototype.forEach.call(document.querySelectorAll('[data-music]'), function (b) {
      b.classList.toggle('on', b.dataset.music === String(s.music.cue));
    });
  }

  function unplayedBanks(s) {
    return s.banks.filter(function (b) { return b.id !== 'mix' && !b.played && b.total >= s.prizes.length; });
  }

  function describeBank() {
    var chosen = $('#bankSelect').value;
    if (chosen === 'random') {
      var left = unplayedBanks(state).length;
      $('#bankInfo').textContent = left ? left + (left === 1 ? ' bank has' : ' banks have') + ' not been played yet.'
        : 'Every bank has been played. Reset the history below, or pick a bank by name.';
      return;
    }
    var bank = state && state.banks.filter(function (b) { return b.id === chosen; })[0];
    $('#bankInfo').textContent = bank
      ? (bank.description ? bank.description + ' ' : '') + (bank.played ? 'Played before. ' : '') +
        bank.unused + ' of ' + bank.total + ' questions not yet shown.'
      : '';
  }

  function renderSetup(s) {
    var signature = JSON.stringify(s.banks);
    if (signature !== bankSignature) {
      bankSignature = signature;
      var select = $('#bankSelect');
      var chosen = select.value;
      G.clear(select);
      var random = el('option', null, 'Random unplayed bank');
      random.value = 'random';
      select.appendChild(random);
      s.banks.forEach(function (b) {
        var option = el('option', null, b.title + (b.played ? ' - played' : '') + (b.imported ? ' - imported' : ''));
        option.value = b.id;
        select.appendChild(option);
      });
      var keep = chosen === 'random' || s.banks.some(function (b) { return b.id === chosen; });
      select.value = keep && chosen ? chosen : 'random';
      describeBank();
    }
    $('#startForm button').disabled = !s.can.start;
    $('#startHint').textContent = s.can.start ? '' : 'A game is running. Reset to the lobby to start another.';
    $('#status').hidden = !s.status;
    $('#status').textContent = s.status;
    $('#tdbBtn').disabled = !!s.status;
    var problems = G.clear($('#problems'));
    (s.bankProblems || []).forEach(function (p) {
      problems.appendChild(el('li', null, typeof p === 'string' ? p : JSON.stringify(p)));
    });
    ['Display', 'Vote', 'Control'].forEach(function (name) { $('#url' + name).textContent = s.urls[name.toLowerCase()]; });
  }

  function render(s) {
    state = s;
    renderHeader(s);
    renderQuestion(s);
    renderLifelines(s);
    renderPrimary(s);
    renderSound(s);
    renderTransport(s);
    renderSetup(s);

    Array.prototype.forEach.call(document.querySelectorAll('[data-can]'), function (b) { b.disabled = !s.can[b.dataset.can]; });
    $('#ladderBtn').textContent = s.showLadder ? 'Hide ladder' : 'Show ladder';
    $('#explainBtn').textContent = s.explanationShown ? 'Hide explanation' : 'Explanation on screen';
    $('#endCard').hidden = s.phase !== 'ended';
    var canViewQuestion = s.answerShown && s.phase === 'ended';
    $('#endViewBtn').disabled = !canViewQuestion;
    $('#endViewBtn').textContent = s.endView === 'question' ? 'Show final summary' : 'Show final question';
    $('#walkBtn').hidden = s.phase === 'lobby' || s.phase === 'ended';
    $('#walkBtn').disabled = !s.can.walkAway;
    $('#funBtn').hidden = !s.can.continueForFun;
    $('#notes').hidden = !(s.notes && s.notes.length && s.phase !== 'lobby');
    $('#notes').textContent = (s.notes || []).join(' ');
  }

  // ---------- events ----------

  $('#primary').addEventListener('click', function () {
    if (Date.now() < cooldownUntil || !primary.run) return;
    primary.run();
  });
  $('#pauseBtn').addEventListener('click', function () { act(state.paused ? 'resume' : 'pause'); });

  Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-act]'), function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.confirm && !window.confirm(b.dataset.confirm)) return;
      act(b.dataset.act, undefined, function () {
        if (b.dataset.act === 'restart' || b.dataset.act === 'reset') showTab('game');
      });
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-lifeline]'), function (b) {
    b.addEventListener('click', function () {
      var id = b.dataset.lifeline;
      if (!window.confirm('Use the ' + b.textContent + ' lifeline now?')) return;
      act('lifeline', { id: id, mode: $('#pollMode').value });
    });
  });
  $('#pollMode').addEventListener('change', function () { modeChosen = true; });

  $('#ladderBtn').addEventListener('click', function () { act('toggleLadder', { show: !state.showLadder }); });
  $('#explainBtn').addEventListener('click', function () { act('showExplanation', { show: !state.explanationShown }); });
  $('#endViewBtn').addEventListener('click', function () { act('setEndView', { view: state.endView === 'question' ? 'summary' : 'question' }); });
  $('#walkBtn').addEventListener('click', function () {
    var amount = state.correctCount ? state.prizes[state.correctCount - 1] : 0;
    if (window.confirm('Walk away with ' + G.money(state.currency, amount) + '? This ends the game.')) act('walkAway');
  });

  $('#hideAnswer').checked = G.storage('hideAnswer') === '1';
  $('#hideAnswer').addEventListener('change', function () {
    G.storage('hideAnswer', this.checked ? '1' : '0');
    if (state) renderQuestion(state);
  });

  // sliders bypass the tap lock so dragging stays smooth
  Array.prototype.forEach.call(document.querySelectorAll('[data-volume]'), function (input) {
    var last = 0;
    var pending = null;
    function push() {
      var payload = {};
      payload[input.dataset.volume] = input.value / 100;
      last = Date.now();
      socket.emit('action', { type: 'setAudio', payload: payload });
    }
    input.addEventListener('input', function () {
      window.clearTimeout(pending);
      if (Date.now() - last > 100) push();
      else pending = window.setTimeout(push, 100);
    });
    input.addEventListener('change', function () { window.clearTimeout(pending); push(); input.blur(); });
  });
  $('#audioToggle').addEventListener('click', function () { act('audio', { command: this.dataset.command }); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-audio]'), function (b) {
    b.addEventListener('click', function () { act('audio', { command: b.dataset.audio }); });
  });
  $('#muteBtn').addEventListener('click', function () { act('setAudio', { muted: !state.settings.muted }); });
  $('#animBtn').addEventListener('click', function () { act('setAnimations', { enabled: !state.settings.animations }); });

  fetch('/assets/assets.json').then(function (r) { return r.json(); }).then(function (data) {
    Object.keys(data.cues).forEach(function (name) {
      var cue = data.cues[name];
      cueLabels[name] = cue.label || name;
      if (BOARD_EXCLUDE[name]) return;
      var isMusic = cue.bus === 'music';
      var button = el('button', 'btn small', cue.label || name);
      button.type = 'button';
      if (isMusic) button.dataset.music = name;
      button.addEventListener('click', function () { act(isMusic ? 'playMusic' : 'playCue', { cue: name }); });
      $(isMusic ? '#musicBoard' : '#sfxBoard').appendChild(button);
    });
    var stop = el('button', 'btn small danger', 'Stop music');
    stop.type = 'button';
    stop.addEventListener('click', function () { act('playMusic', { cue: null }); });
    $('#musicBoard').appendChild(stop);
    if (state) renderTransport(state);
  });

  $('#bankSelect').addEventListener('change', describeBank);
  $('#startForm').addEventListener('submit', function (event) {
    event.preventDefault();
    act('start', {
      bankId: $('#bankSelect').value,
      contestant: $('#contestantInput').value,
      avoidRepeats: $('#avoidRepeats').checked
    }, function () { showTab('game'); });
  });

  $('#importFile').addEventListener('change', function () {
    var input = this;
    var file = input.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('File is too large (2 MB maximum)', true); input.value = ''; return; }
    var reader = new FileReader();
    reader.onload = function () {
      send('importBank', { filename: file.name, content: reader.result }, function (result) {
        var message = 'Imported "' + result.title + '": ' + result.count + ' questions';
        if (result.skipped) message += ', ' + result.skipped + ' skipped';
        toast(message, false);
        if (result.errors && result.errors.length) window.alert(message + '\n\n' + result.errors.slice(0, 8).join('\n'));
      });
      input.value = '';
    };
    reader.readAsText(file);
  });
  $('#tdbBtn').addEventListener('click', function () {
    send('openTdb', { category: $('#tdbCategory').value }, function (result) {
      toast('Saved "' + result.title + '" with ' + result.count + ' questions');
    });
  });
  $('#reloadBtn').addEventListener('click', function () { send('reloadBanks', {}, function () { toast('Question banks reloaded'); }); });
  $('#historyBtn').addEventListener('click', function () {
    if (window.confirm('Forget which banks and questions have been played?')) {
      send('resetHistory', {}, function () { toast('Play history cleared'); });
    }
  });

  window.setInterval(tickOverlay, 200);

  // ---------- connection ----------

  function connect(pin) {
    if (socket) socket.close();
    socket = window.io({ auth: { role: 'host', pin: pin } });
    socket.on('connect', function () {
      busy = false;
      document.body.classList.remove('is-offline');
      $('#login').hidden = true;
      $('#panel').hidden = false;
      if (pin) G.storage('hostPin', pin);
    });
    socket.on('state', render);
    socket.on('disconnect', function () { document.body.classList.add('is-offline'); });
    socket.on('connect_error', function (error) {
      if (error.message !== 'bad-pin' && error.message !== 'locked') {
        document.body.classList.add('is-offline');
        return;
      }
      if (error.message === 'bad-pin') G.storage('hostPin', null);
      $('#panel').hidden = true;
      $('#login').hidden = false;
      $('#loginError').textContent = error.message === 'locked' ? 'Too many attempts. Wait one minute.'
        : pin ? 'That PIN is not correct.' : '';
    });
  }

  $('#login').addEventListener('submit', function (event) {
    event.preventDefault();
    connect($('#pin').value.trim());
  });

  // The server's terminal QR code carries the PIN in the fragment, which is never sent over HTTP.
  var fromLink = /[#&]pin=([^&]+)/.exec(window.location.hash);
  if (fromLink) window.history.replaceState(null, '', window.location.pathname);
  connect(fromLink ? decodeURIComponent(fromLink[1]) : G.storage('hostPin') || '');
})();
