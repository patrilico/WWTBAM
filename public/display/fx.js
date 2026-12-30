/* Canvas effects: ambient dust, confetti and fireworks. */
(function () {
  'use strict';

  var canvas = document.getElementById('fx');
  var ctx = canvas.getContext('2d');
  var W = 0;
  var H = 0;
  var dust = [];
  var bits = [];
  var fireworksUntil = 0;
  var nextRocket = 0;
  var enabled = true;
  var colours = ['#ffe39a', '#e9b949', '#7ef4ea', '#19c8c2', '#ffffff'];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
    dust = [];
    var count = Math.min(70, Math.floor(W / 24));
    for (var i = 0; i < count; i++) {
      dust.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.8 + 0.4, v: Math.random() * 0.25 + 0.05, p: Math.random() * 6 });
    }
  }

  function pick() { return colours[Math.floor(Math.random() * colours.length)]; }

  function confetti(amount) {
    if (!enabled) return;
    for (var i = 0; i < amount; i++) {
      bits.push({
        kind: 'paper', x: Math.random() * W, y: -20 - Math.random() * H * 0.4,
        vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3.5,
        a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3,
        size: 6 + Math.random() * 9, life: 420, colour: pick()
      });
    }
  }

  function burst() {
    var x = W * (0.12 + Math.random() * 0.76);
    var y = H * (0.12 + Math.random() * 0.4);
    var colour = pick();
    for (var i = 0; i < 70; i++) {
      var angle = (i / 70) * Math.PI * 2;
      var speed = 2 + Math.random() * 4.5;
      bits.push({ kind: 'spark', x: x, y: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 70 + Math.random() * 30, colour: colour });
    }
  }

  var lastDraw = 0;

  function frame(time) {
    // Drifting dust alone does not need full frame rate; redrawing a whole TV screen is costly.
    if (!bits.length && time >= fireworksUntil && time - lastDraw < 66) {
      window.requestAnimationFrame(frame);
      return;
    }
    var step = bits.length ? 1 : Math.min(4, (time - lastDraw) / 16.7);
    lastDraw = time;
    ctx.clearRect(0, 0, W, H);
    if (enabled) {
      ctx.fillStyle = '#9fe8ff';
      dust.forEach(function (d) {
        d.y -= d.v * step;
        if (d.y < -4) { d.y = H + 4; d.x = Math.random() * W; }
        ctx.globalAlpha = 0.18 + 0.18 * Math.sin(time / 900 + d.p);
        ctx.fillRect(d.x, d.y, d.r, d.r);
      });
      if (time < fireworksUntil && time > nextRocket) {
        burst();
        nextRocket = time + 420 + Math.random() * 500;
      }
      bits = bits.filter(function (b) {
        b.life--;
        b.x += b.vx;
        b.y += b.vy;
        if (b.kind === 'paper') {
          b.a += b.va;
          b.vx += Math.sin(b.a) * 0.04;
          ctx.globalAlpha = Math.min(1, b.life / 60);
          ctx.fillStyle = b.colour;
          ctx.save();
          ctx.translate(b.x, b.y);
          ctx.rotate(b.a);
          ctx.fillRect(-b.size / 2, -b.size / 4, b.size, (b.size / 2) * Math.abs(Math.cos(b.a * 2)) + 1);
          ctx.restore();
        } else {
          b.vy += 0.05;
          b.vx *= 0.975;
          b.vy *= 0.975;
          ctx.globalAlpha = Math.max(0, Math.min(1, b.life / 50));
          ctx.strokeStyle = b.colour;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - b.vx * 3, b.y - b.vy * 3);
          ctx.stroke();
        }
        return b.life > 0 && b.y < H + 40;
      });
      ctx.globalAlpha = 1;
    }
    window.requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  window.requestAnimationFrame(frame);

  window.GameFX = {
    confetti: confetti,
    fireworks: function (ms) { fireworksUntil = window.performance.now() + ms; nextRocket = 0; },
    stop: function () { fireworksUntil = 0; bits = []; },
    setEnabled: function (value) { enabled = value; if (!value) bits = []; }
  };
})();
