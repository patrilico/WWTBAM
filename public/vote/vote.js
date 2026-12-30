/* Audience voting page. */
(function () {
  'use strict';

  var G = window.Game;
  var $ = G.$;
  var el = G.el;
  var LETTERS = ['A', 'B', 'C', 'D'];

  // crypto.randomUUID is unavailable over plain http on a LAN address.
  var voterId = G.storage('voterId') || G.storage('voterId', Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
  var socket = window.io({ auth: { role: 'audience', voterId: voterId } });
  var round = null;
  var mine = null;

  var choices = LETTERS.map(function (letter, i) {
    var button = el('button', 'choice');
    button.type = 'button';
    var fill = el('i', 'fill');
    var text = el('span');
    var share = el('em');
    button.appendChild(fill);
    button.appendChild(el('b', null, letter));
    button.appendChild(text);
    button.appendChild(share);
    button.addEventListener('click', function () {
      socket.emit('vote', { option: i }, function (result) {
        if (!result.ok) { $('#note').textContent = result.error; return; }
        mine = i;
        mark();
        $('#note').textContent = 'Vote received. You can change it until voting closes.';
      });
    });
    $('#choices').appendChild(button);
    return { button: button, fill: fill, text: text, share: share };
  });

  function mark() {
    choices.forEach(function (c, i) { c.button.classList.toggle('mine', mine === i); });
  }

  socket.on('state', function (s) {
    $('#title').textContent = s.title;
    var o = s.overlay && s.overlay.type === 'audience' ? s.overlay : null;
    var live = !!o && o.mode === 'live' && !!s.question;
    $('#choices').hidden = !live;
    $('#question').hidden = !live;
    if (!live) {
      $('#message').textContent = 'Stand by. Voting opens when the contestant asks the audience.';
      $('#note').textContent = '';
      return;
    }
    if (o.round !== round) {
      round = o.round;
      mine = null;
      $('#note').textContent = '';
    }
    var voting = o.status === 'voting' && !s.paused;
    $('#message').textContent = o.status === 'results' ? 'Voting closed. Here is how the room voted.'
      : voting ? 'Cast your vote now' : 'Voting is paused';
    $('#question').textContent = s.question.text;
    choices.forEach(function (c, i) {
      var removed = s.question.removed.indexOf(i) >= 0;
      var percent = o.status === 'results' ? o.percentages[i] : null;
      c.button.classList.toggle('removed', removed);
      c.button.disabled = !voting || removed;
      c.text.textContent = s.question.options[i] || '';
      c.share.textContent = percent === null ? '' : percent + '%';
      c.fill.style.width = (percent || 0) + '%';
    });
    mark();
  });

  socket.on('disconnect', function () { $('#message').textContent = 'Reconnecting…'; });
})();
