/* Main display: renders whatever public state the server sends. It never holds the answer early. */
(function () {
  'use strict';

  var G = window.Game;
  var $ = G.$;
  var el = G.el;
  var body = document.body;
  var LETTERS = ['A', 'B', 'C', 'D'];
  var ICONS = {
    lock: 'M12 22h22v18H12zM16 22v-6a7 7 0 0 1 14 0v6',
    tick: 'M8 25l10 10 21-22',
    cross: 'M12 12l22 22M34 12L12 34'
  };
  // Panel boxes inside #questionArea, in stage pixels.
  var QUESTION = { x: 150, y: 18, w: 1620, h: 204 };
  var ANSWERS = [{ x: 150, y: 244 }, { x: 990, y: 244 }, { x: 150, y: 362 }, { x: 990, y: 362 }]
    .map(function (p) { return { x: p.x, y: p.y, w: 780, h: 108 }; });

  var assets = { images: { lifelines: {} }, video: {} };
  var previous = null;
  var lang = 'en';
  var T = function (key) { return G.t(lang, key); };
  var lifelineKey = { fifty: 'fifty', phone: 'phone', audience: 'audience', doubleDip: 'doubleDip' };
  var state = null;
  var phoneClock = G.Countdown();
  var pollClock = G.Countdown();
  var milestoneTimer = null;
  var seenCelebration = null;
  var pollShuffle = null;
  var socket = window.io({ auth: { role: 'display' } });

  function svg(path, box, className) {
    var ns = 'http://www.w3.org/2000/svg';
    var node = document.createElementNS(ns, 'svg');
    var p = document.createElementNS(ns, 'path');
    node.setAttribute('viewBox', box || '0 0 56 56');
    if (className) node.setAttribute('class', className);
    p.setAttribute('d', path);
    node.appendChild(p);
    return node;
  }

  function fit() {
    var scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    $('#stage').style.transform = 'scale(' + scale + ')';
  }

  function restartAnimation(node, className) {
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
  }

  function flash(colour) {
    var node = $('#flash');
    node.className = colour;
    restartAnimation(node, 'go');
  }

  // ---------- static construction ----------

  function node(tag, attributes) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attributes).forEach(function (k) { n.setAttribute(k, attributes[k]); });
    return n;
  }

  /** Plain six-sided plate (pointed left and right), filling a w x h box. */
  function hexPath(w, h) {
    var p = Math.round(h * 0.4);
    var m = h / 2;
    return 'M0 ' + m + 'L' + p + ' 0L' + (w - p) + ' 0L' + w + ' ' + m + 'L' + (w - p) + ' ' + h + 'L' + p + ' ' + h + 'Z';
  }

  /** Upper half of the plate, for a soft studio-glass highlight. */
  function glossPath(w, h) {
    var p = Math.round(h * 0.4);
    var m = h / 2;
    return 'M' + Math.round(p * 0.5) + ' ' + Math.round(m * 0.5) + 'L' + p + ' 3L' + (w - p) + ' 3L' + (w - Math.round(p * 0.5)) + ' ' + Math.round(m * 0.5) + 'Z';
  }

  /** A panel: stacked state fills (crossfaded by CSS), a silver rim and a content box. */
  function panel(box, className, layers) {
    var root = el('div', className);
    root.style.left = box.x + 'px';
    root.style.top = box.y + 'px';
    root.style.width = box.w + 'px';
    root.style.height = box.h + 'px';
    var shape = node('svg', { width: box.w, height: box.h, viewBox: '0 0 ' + box.w + ' ' + box.h, 'class': 'shape' });
    var d = hexPath(box.w, box.h);
    layers.forEach(function (layer) { shape.appendChild(node('path', { d: d, 'class': 'fill ' + layer })); });
    shape.appendChild(node('path', { d: glossPath(box.w, box.h), 'class': 'gloss' }));
    shape.appendChild(node('path', { d: d, 'class': 'rim' }));
    shape.appendChild(node('path', { d: d, 'class': 'rim-inner' }));
    var content = el('div', 'content');
    root.appendChild(shape);
    root.appendChild(content);
    $('#questionArea').appendChild(root);
    return { root: root, content: content };
  }

  // The silver rails joining the panels to each other and to both screen edges.
  var rails = node('svg', { width: 1920, height: 480, 'class': 'rails' });
  function rail(y, from, to) {
    rails.appendChild(node('path', { d: 'M' + from + ' ' + y + 'H' + to, 'class': 'rim' }));
    rails.appendChild(node('path', { d: 'M' + from + ' ' + y + 'H' + to, 'class': 'rim-inner' }));
  }
  rail(QUESTION.y + QUESTION.h / 2, -2000, QUESTION.x);
  rail(QUESTION.y + QUESTION.h / 2, QUESTION.x + QUESTION.w, 3920);
  [0, 2].forEach(function (i) {
    var left = ANSWERS[i];
    var right = ANSWERS[i + 1];
    var y = left.y + left.h / 2;
    rail(y, -2000, left.x);
    rail(y, left.x + left.w, right.x);
    rail(y, right.x + right.w, 3920);
  });
  $('#questionArea').appendChild(rails);

  var questionPanel = panel(QUESTION, 'question-panel', ['base']);
  var questionText = el('p', 'question-text');
  questionPanel.content.appendChild(questionText);

  var optionNodes = LETTERS.map(function (letter, i) {
    var option = panel(ANSWERS[i], 'option', ['base', 'gold', 'green', 'red']);
    var label = el('span', 'label');
    var mark = svg(ICONS.tick, '0 0 46 46', 'mark');
    option.content.appendChild(el('span', 'diamond'));
    option.content.appendChild(el('span', 'letter', letter + ':'));
    option.content.appendChild(label);
    option.content.appendChild(mark);
    return { root: option.root, label: label, mark: mark.firstChild };
  });

  /** Shrinks text until it fits its panel. */
  function fitText(target, largest, smallest, height) {
    var size = largest;
    target.style.fontSize = size + 'px';
    while (size > smallest && target.scrollHeight > height) {
      size -= 2;
      target.style.fontSize = size + 'px';
    }
  }

  var bars = LETTERS.map(function (letter) {
    var bar = el('div', 'bar');
    var value = el('div', 'value');
    var column = el('div', 'column');
    var fill = el('div', 'fill');
    column.appendChild(fill);
    bar.appendChild(value);
    bar.appendChild(column);
    bar.appendChild(el('div', 'name', letter));
    $('#pollChart').appendChild(bar);
    return { root: bar, value: value, fill: fill };
  });

  // ---------- rendering ----------

  function renderHeader(s) {
    $('#contestant').textContent = s.contestant || '';
    $('#bankroll').textContent = T('banked') + ' ' + G.money(s.currency, s.winnings || (s.correctCount ? s.prizes[s.correctCount - 1] : 0));
    var holder = G.clear($('#lifelines'));
    s.lifelines.forEach(function (l) {
      var badge = el('div', 'lifeline ' + (l.status || (l.used ? 'used' : 'available')));
      var name = lifelineKey[l.id] ? T(lifelineKey[l.id]) : l.label;
      badge.title = name;
      var image = el('img');
      image.alt = name;
      if (assets.images.lifelines[l.id]) image.src = '/assets/' + assets.images.lifelines[l.id];
      badge.appendChild(image);
      var was = previous && previous.lifelines.filter(function (p) { return p.id === l.id; })[0];
      if (was && !was.used && l.used) badge.classList.add('fresh');
      if (l.status === 'locked') badge.title = name + ' (50:50 / Double Dip)';
      holder.appendChild(badge);
    });
  }

  function renderLadder(s) {
    var list = $('#ladder');
    if (list.children.length !== s.prizes.length || list.dataset.currency !== s.currency) {
      list.dataset.currency = s.currency;
      G.clear(list);
      s.prizes.forEach(function (amount, i) {
        var row = el('li');
        row.appendChild(el('span', null, i + 1));
        row.appendChild(el('b', null, G.money(s.currency, amount)));
        row.appendChild(el('i'));
        list.appendChild(row);
      });
    }
    Array.prototype.forEach.call(list.children, function (row, i) {
      var number = i + 1;
      row.classList.toggle('milestone', s.milestones.indexOf(number) >= 0 || number === s.prizes.length);
      var climbed = s.ladderCount === undefined ? s.correctCount : s.ladderCount;
      row.classList.toggle('done', number <= climbed);
      var current = s.phase !== 'lobby' && number === s.level && number > climbed;
      // straight after a correct answer the rung just won stays lit
      if (s.phase === 'revealed' && climbed === s.level) current = number === s.level;
      row.classList.toggle('current', current);
    });
  }

  function renderQuestion(s) {
    var q = s.question;
    body.classList.toggle('has-question', !!q);
    if (!q) return;
    var before = previous && previous.question;
    if (!before || before.text !== q.text) restartAnimation($('#questionArea'), 'enter');

    if (questionText.textContent !== q.text) {
      questionText.textContent = q.text;
      fitText(questionText, 60, 28, 180);
    }

    optionNodes.forEach(function (node, i) {
      var value = q.options[i];
      var removed = q.removed.indexOf(i) >= 0;
      var classes = node.root.classList;
      if (node.label.textContent !== (value || '')) {
        node.label.textContent = value || '';
        fitText(node.label, 50, 26, 96);
      }
      var right = q.correct === i;
      var missed = q.correct !== null && q.selected === i && !right;
      classes.toggle('shown', value !== null);
      classes.toggle('removed', removed);
      var dipOut = !!q.dip && q.dip.out === i;
      classes.toggle('dipout', dipOut);
      classes.toggle('diphit', dipOut && !(before && before.dip && before.dip.out === i));
      classes.toggle('selected', q.correct === null && !q.locked && q.selected === i);
      classes.toggle('locked', q.locked && q.selected === i);
      classes.toggle('correct', right);
      classes.toggle('wrong', missed);
      node.mark.setAttribute('d', right ? ICONS.tick : missed ? ICONS.cross : ICONS.lock);
    });
  }

  // ---------- opening video ----------

  var video = $('#introVideo');
  var introSeq = null;
  var fadeTimer = null;

  function videoLevel() {
    var cue = assets.video.intro || {};
    var s = state.settings;
    return Math.max(0, Math.min(1, s.master * s.music * (cue.volume === undefined ? 1 : cue.volume)));
  }

  function playVideo() {
    var result = video.play();
    if (!result || !result.catch) return;
    result.catch(function (error) {
      if (error.name !== 'NotAllowedError') return;
      // Autoplay with sound was refused; show the pictures anyway.
      video.muted = true;
      var silent = video.play();
      if (silent && silent.catch) silent.catch(function () {});
    });
  }

  function renderIntro(s) {
    if (s.phase === 'intro' && assets.video.intro) {
      if (introSeq !== s.music.seq) {
        introSeq = s.music.seq;
        window.clearInterval(fadeTimer);
        body.classList.remove('video-on');
        if (video.readyState > 0) video.currentTime = 0;
      }
      video.muted = !window.GameAudio.enabled || s.settings.muted;
      video.volume = videoLevel();
      if (s.paused || s.music.paused) video.pause();
      else if (video.paused && !video.ended) playVideo();
      return;
    }
    if (introSeq === null) return;
    introSeq = null;
    body.classList.remove('video-on');
    // Fade the soundtrack with the picture when the video is skipped.
    var step = video.volume / 10;
    window.clearInterval(fadeTimer);
    fadeTimer = window.setInterval(function () {
      if (step > 0 && video.volume > step) video.volume -= step;
      else { window.clearInterval(fadeTimer); video.pause(); }
    }, 60);
  }

  video.addEventListener('playing', function () { if (introSeq !== null) body.classList.add('video-on'); });
  video.addEventListener('ended', function () { if (introSeq !== null) socket.emit('introEnded', {}); });

  function renderPhone(o) {
    var panel = $('#phonePanel');
    var open = !!o && o.type === 'phone';
    panel.classList.toggle('open', open);
    if (!open) return;
    phoneClock.set(o.remainingMs, o.status === 'running' && !state.paused);
    $('#phoneStatus').textContent = o.status === 'ready' ? T('connecting')
      : o.status === 'running' ? T('clockRunning') : T('timeUp');
    tickPhone();
  }

  function tickPhone() {
    var o = state && state.overlay;
    if (!o || o.type !== 'phone') return;
    var ms = o.status === 'done' ? o.remainingMs : phoneClock.ms();
    $('#phoneSeconds').textContent = Math.ceil(ms / 1000);
    $('#phoneRing').style.strokeDashoffset = String(326.7 * (1 - ms / o.totalMs));
    $('#phonePanel').classList.toggle('urgent', o.status !== 'ready' && ms <= 10000);
  }

  function setBars(values, removed, labels) {
    bars.forEach(function (bar, i) {
      var gone = removed.indexOf(i) >= 0;
      bar.root.classList.toggle('gone', gone);
      bar.fill.style.height = (gone ? 0 : values[i]) + '%';
      bar.value.textContent = !labels || gone ? '' : values[i] + '%';
    });
  }

  function renderPoll(s) {
    var o = s.overlay;
    var panel = $('#pollPanel');
    var open = !!o && o.type === 'audience';
    panel.classList.toggle('open', open);
    var polling = open && o.status === 'polling';
    panel.classList.toggle('polling', polling);
    if (!polling && pollShuffle) { window.clearInterval(pollShuffle); pollShuffle = null; }
    if (!open) return;

    var removed = s.question ? s.question.removed : [];
    var voting = o.status === 'voting';
    $('#pollJoin').hidden = !voting;
    $('#pollChart').hidden = voting;
    if (voting) {
      pollClock.set(o.remainingMs, !s.paused);
      $('#pollVotes').textContent = o.votes;
      $('#pollStatus').textContent = '';
      tickPoll();
    } else if (polling) {
      $('#pollStatus').textContent = T('polling');
      if (!pollShuffle) {
        setBars([0, 0, 0, 0], removed);
        pollShuffle = window.setInterval(function () {
          setBars([0, 1, 2, 3].map(function () { return 10 + Math.random() * 60; }), removed);
        }, 280);
      }
    } else {
      setBars(o.percentages, removed, true);
      $('#pollStatus').textContent = o.total === null ? T('pollTitle')
        : o.total === 0 ? T('noVotes') : o.total + ' ' + (o.total === 1 ? T('vote') : T('votes'));
    }
  }

  function tickPoll() {
    $('#pollSeconds').textContent = pollClock.seconds();
  }

  function renderExplanation(s) {
    var q = s.question;
    var open = !!(q && q.explanation);
    $('#explainPanel').classList.toggle('open', open);
    if (!open) return;
    $('#explainText').textContent = q.explanation;
    $('#explainText').className = q.explanation.length > 220 ? 'long' : '';
    $('#explainSource').textContent = q.source ? T('source') + ' ' + q.source : '';
  }

  function renderReady(s) {
    var prize = s.prizes[s.level - 1];
    $('#readyNumber').textContent = s.level + ' ' + T('of') + ' ' + s.prizes.length;
    $('#readyPrize').textContent = G.money(s.currency, prize);
    if (s.fun) {
      $('#readyPrize').textContent = T('forFun');
      $('#readyNote').textContent = T('funNote');
      return;
    }
    var note = s.guaranteed ? G.money(s.currency, s.guaranteed) + ' ' + T('guaranteed') : T('noMilestone');
    if (s.level === s.prizes.length) note = T('finalQuestion');
    else if (s.milestones.indexOf(s.level) >= 0) note = T('milestoneQuestion');
    $('#readyNote').textContent = note;
  }

  function renderEnd(s) {
    var show = s.phase === 'ended' && !s.question;
    body.classList.toggle('show-end', show);
    ['won', 'lost', 'walked', 'fun'].forEach(function (o) { body.classList.toggle('outcome-' + o, s.outcome === o); });
    if (!show) return;
    var name = s.contestant || T('contestant');
    var copy = {
      won: [T('wonKicker'), name, T('wonSub')],
      lost: [T('lostKicker'), T('gameOver'), name + ' ' + T('lostSub')],
      walked: [T('walkedKicker'), name, T('walkedSub')],
      fun: [T('funKicker'), name, T('funSub')]
    }[s.outcome] || ['', '', ''];
    $('#endKicker').textContent = copy[0];
    $('#endHeadline').textContent = copy[1];
    $('#endSub').textContent = copy[2];
    $('#endAmount').textContent = G.money(s.currency, s.winnings);
  }

  function celebrate(s) {
    var c = s.celebration;
    var node = $('#milestone');
    var visible = !!c && s.phase === 'revealed' && !s.showLadder && !(s.question && s.question.explanation);
    if (!visible) {
      window.clearTimeout(milestoneTimer);
      node.classList.remove('open');
      return;
    }
    if (c.seq === seenCelebration) return;
    seenCelebration = c.seq;
    $('#milestoneAmount').textContent = G.money(s.currency, c.amount);
    node.classList.add('open');
    body.classList.add('has-panel');
    window.GameFX.confetti(220);
    milestoneTimer = window.setTimeout(function () {
      node.classList.remove('open');
      body.classList.remove('has-panel');
    }, 6000);
  }

  function moodFor(s) {
    if (s.phase === 'ended') return s.outcome === 'walked' ? 'idle' : s.outcome === 'won' || s.outcome === 'fun' ? 'won' : 'wrong';
    if (s.phase === 'locked' || s.phase === 'revealing') return 'locked';
    if (s.phase === 'revealed' && s.question) return s.question.correct === s.question.selected ? 'correct' : 'wrong';
    if (s.phase === 'question') return s.stakes;
    return 'idle';
  }

  /** Re-words every fixed label on the page for the current language. */
  function applyLanguage() {
    document.documentElement.lang = lang;
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (n) { n.textContent = T(n.dataset.i18n); });
  }

  function render(s) {
    previous = state;
    state = s;
    if (lang !== s.language) { lang = s.language; applyLanguage(); }
    body.dataset.phase = s.phase;
    body.dataset.mood = moodFor(s);
    body.classList.toggle('is-paused', s.paused);
    body.classList.toggle('no-anim', !s.settings.animations);
    window.GameFX.setEnabled(s.settings.animations && !s.paused);
    window.GameAudio.setSettings(s.settings);
    window.GameAudio.setPaused(s.paused);
    window.GameAudio.setMusic(s.music);

    document.title = s.title + ' - Main Display';

    renderHeader(s);
    renderLadder(s);
    renderReady(s);
    renderQuestion(s);
    renderPhone(s.overlay);
    renderPoll(s);
    renderExplanation(s);
    renderEnd(s);
    renderIntro(s);
    body.classList.toggle('spot-ladder', s.showLadder);
    body.classList.toggle('has-panel', !!(s.overlay || (s.question && s.question.explanation) || $('#milestone').classList.contains('open')));
    celebrate(s);

    if (previous) {
      if (previous.phase !== 'revealed' && s.phase === 'revealed' && s.question) {
        flash(s.question.correct === s.question.selected ? 'green' : 'red');
      }
      if (previous.phase !== 'question' && s.phase === 'question' && previous.phase === 'ready') flash('white');
      var dipBefore = previous.question && previous.question.dip;
      var dipNow = s.question && s.question.dip;
      if (dipNow && !dipBefore) flash('gold');
      if (dipNow && dipNow.stage === 'second' && !(dipBefore && dipBefore.stage === 'second')) flash('red');
      if (previous.phase !== 'ended' && s.phase === 'ended' && s.outcome === 'won') {
        flash('white');
        window.GameFX.confetti(500);
        window.GameFX.fireworks(24000);
      }
      if (previous.phase === 'ended' && s.phase !== 'ended') window.GameFX.stop();
    }
  }

  // ---------- connection ----------

  function loadInfo() {
    fetch('/api/info').then(function (r) { return r.json(); }).then(function (info) {
      var short = function (u) { return u.replace(/^https?:\/\//, ''); };
      $('#urlControl').textContent = short(info.urls.control);
      $('#urlVote').textContent = short(info.urls.vote);
      $('#urlDisplay').textContent = short(info.urls.display);
      $('#pollUrl').textContent = short(info.urls.vote);
      $('#qrControl').src = '/api/qr/control';
      $('#qrVote').src = '/api/qr/vote';
      $('#pollQr').src = '/api/qr/vote';
    });
  }

  function reportSound() {
    socket.emit('soundStatus', { enabled: window.GameAudio.enabled });
  }

  socket.on('connect', function () {
    body.classList.remove('is-offline');
    loadInfo();
    reportSound();
  });
  socket.on('disconnect', function () { body.classList.add('is-offline'); });
  socket.on('state', render);
  socket.on('cue', function (name) { window.GameAudio.play(name); });

  function enter(withSound) {
    $('#gate').hidden = true;
    var root = document.documentElement;
    var request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (request) {
      var result = request.call(root);
      if (result && result.catch) result.catch(function () {});
    }
    if (withSound) unlockSound();
  }

  function unlockSound() {
    window.GameAudio.unlock().then(function () {
      reportSound();
      if (state) renderIntro(state);
    });
  }

  $('#enter').addEventListener('click', function () { enter(true); });
  $('#silent').addEventListener('click', function () { enter(false); });
  // Clicking the stage later restores sound if it was skipped or suspended.
  $('#viewport').addEventListener('click', unlockSound);
  video.addEventListener('click', unlockSound);

  window.GameAudio.manifest.then(function (data) {
    var images = data.images || {};
    images.lifelines = images.lifelines || {};
    assets = { images: images, video: data.video || {} };
    if (images.background) $('#studio').style.backgroundImage = 'url("/assets/' + images.background + '")';
    Array.prototype.forEach.call(document.querySelectorAll('.logo-art'), function (n) {
      if (images.logo) n.src = '/assets/' + images.logo;
      n.classList.toggle('round', !!images.logoRound);
    });
    if (assets.video.intro) video.src = '/assets/' + assets.video.intro.file;
    if (state) { renderHeader(state); renderIntro(state); }
  });

  window.setInterval(function () { tickPhone(); if (state && state.overlay && state.overlay.status === 'voting') tickPoll(); }, 100);
  window.addEventListener('resize', fit);
  fit();
  $('#enter').focus();
})();
