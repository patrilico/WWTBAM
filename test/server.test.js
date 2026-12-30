'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { createApp } = require('../src/app');
const { sandbox, FAST, sleep } = require('./helpers');

const PIN = '135790';

async function launch(t, extra = {}) {
  const box = sandbox();
  const instance = createApp({
    banksDir: box.banksDir,
    dataDir: box.dataDir,
    pin: PIN,
    config: { ...FAST, trustLocalhost: false },
    ...extra
  });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${instance.server.address().port}`;
  const sockets = [];

  /** Connects a client and records everything it is sent. */
  const connect = (auth, options = {}) => new Promise((resolve, reject) => {
    const socket = io(url, { auth, transports: ['websocket'], reconnection: false, ...options });
    const client = { socket, states: [], cues: [], raw: [] };
    sockets.push(socket);
    socket.onAny((event, ...args) => client.raw.push(JSON.stringify([event, args])));
    socket.on('cue', (name) => client.cues.push(name));
    socket.on('state', (state) => { client.states.push(state); resolve(client); });
    socket.on('connect_error', reject);
    client.last = () => client.states[client.states.length - 1];
    client.send = (event, payload) => socket.timeout(2000).emitWithAck(event, payload);
    client.act = (type, payload) => client.send('action', { type, payload });
  });

  t.after(async () => {
    sockets.forEach((s) => s.close());
    await instance.close();
    box.remove();
  });
  return { ...instance, url, connect };
}

test('the control panel needs the PIN and locks out guessing', async (t) => {
  const { connect } = await launch(t);
  await assert.rejects(connect({ role: 'host' }), /bad-pin/);
  for (let i = 0; i < 6; i++) await assert.rejects(connect({ role: 'host', pin: '000000' }), /bad-pin/);
  await assert.rejects(connect({ role: 'host', pin: PIN }), /locked/);
});

test('other websites cannot open a socket', async (t) => {
  const { connect } = await launch(t);
  await assert.rejects(connect({ role: 'host', pin: PIN }, { extraHeaders: { origin: 'http://evil.example' } }));
});

test('display and control stay in sync and the answer stays private', async (t) => {
  const { connect } = await launch(t);
  const host = await connect({ role: 'host', pin: PIN });
  const display = await connect({ role: 'display' });
  const phone = await connect({ role: 'audience', voterId: 'phone-1' });

  assert.equal(host.last().banks.length, 11);
  assert.equal((await host.act('start', { bankId: 'game-02-crosswinds', contestant: 'Grace' })).ok, true);
  await host.act('continueIntro');
  await host.act('showQuestion');
  await host.act('revealAll');
  await sleep(50);

  const secret = host.last().private;
  assert.equal(display.last().question.text, secret.text);
  assert.deepEqual(display.last().question.options, secret.options);
  assert.equal(display.last().music.cue, 'suspense');
  assert.ok(display.cues.includes('option_reveal'));
  assert.equal(host.cues.length + phone.cues.length, 0, 'only the display is told to make sound');

  await host.act('lifeline', { id: 'audience', mode: 'live' });
  assert.equal((await phone.send('vote', { option: 1 })).ok, true);
  await sleep(50);
  assert.equal(host.last().overlay.votes, 1);
  assert.equal(host.last().presence.audience, 1);
  await host.act('closeVoting');
  await host.act('select', { option: secret.correct });
  await host.act('lock');
  await sleep(50);
  assert.equal(display.last().question.locked, true);

  for (const client of [display, phone]) {
    for (const state of client.states) {
      assert.equal(state.private, undefined);
      assert.equal(state.can, undefined);
      if (state.question) {
        assert.equal(state.question.correct, null);
        assert.equal(state.question.explanation, null);
      }
    }
    assert.ok(!client.raw.join('').includes(secret.explanation), 'explanation leaked before reveal');
  }

  await host.act('reveal');
  await sleep(50);
  assert.equal(display.last().question.correct, secret.correct);
  assert.equal(phone.last().question.correct, secret.correct);
});

test('viewers cannot drive the game', async (t) => {
  const { connect, engine } = await launch(t);
  const display = await connect({ role: 'display' });
  const phone = await connect({ role: 'audience' });
  for (const client of [display, phone]) client.socket.emit('action', { type: 'start', payload: { bankId: 'mix' } });
  await sleep(100);
  assert.equal(engine.publicState().phase, 'lobby');
});

test('a display that reconnects mid-game gets the current question', async (t) => {
  const { connect } = await launch(t);
  const host = await connect({ role: 'host', pin: PIN });
  await host.act('start', { bankId: 'mix' });
  await host.act('continueIntro');
  await host.act('showQuestion');
  const late = await connect({ role: 'display' });
  assert.equal(late.last().phase, 'question');
  assert.equal(late.last().question.text, host.last().private.text);
});

test('import and Open Trivia DB downloads work over the socket', async (t) => {
  const questions = Array.from({ length: 15 }, (_, i) => ({
    question: `Downloaded ${i}`, options: ['w', 'x', 'y', 'z'], correct: 0, difficulty: i + 1, category: 'Test', explanation: '', source: 'stub'
  }));
  const { connect } = await launch(t, { fetchOpenTdb: async () => ({ questions, source: 'stub' }) });
  const host = await connect({ role: 'host', pin: PIN });

  const csv = 'question,optionA,optionB,optionC,optionD,correct\nImported?,a,b,c,d,A';
  assert.equal((await host.send('importBank', { filename: 'mine.csv', content: csv })).count, 1);
  assert.equal((await host.send('importBank', { filename: 'mine.exe', content: csv })).ok, false);
  assert.equal((await host.send('openTdb', { category: '23' })).count, 15);
  await sleep(50);
  assert.equal(host.last().banks.filter((b) => b.imported).length, 2);
});

test('pages, assets and QR codes are served; question files are not', async (t) => {
  const { url } = await launch(t);
  const paths = ['/', '/control', '/vote', '/api/info', '/api/qr/control', '/socket.io/socket.io.js',
    '/static/display/display.js', '/static/display/display.css', '/static/display/fx.js',
    '/static/control/control.js', '/static/control/control.css', '/static/vote/vote.js', '/static/vote/vote.css',
    '/static/shared/common.js', '/static/shared/audio.js', '/static/shared/fonts.css',
    '/assets/graphics/theme.css', '/assets/graphics/emblem.svg', '/assets/graphics/background.svg', '/assets/assets.json'];
  for (const p of paths) assert.equal((await fetch(url + p)).status, 200, p);

  const config = await (await fetch(`${url}/assets/assets.json`)).json();
  const files = [config.images.background, config.images.logo, ...Object.values(config.images.lifelines),
    ...Object.values(config.video).map((v) => v.file), ...Object.values(config.cues).map((c) => c.file)];
  for (const file of files) assert.equal((await fetch(`${url}/assets/${file}`, { method: 'HEAD' })).status, 200, file);

  const fonts = await (await fetch(`${url}/static/shared/fonts.css`)).text();
  for (const [, file] of fonts.matchAll(/url\(([^)]+)\)/g)) assert.equal((await fetch(url + file, { method: 'HEAD' })).status, 200, file);

  for (const p of ['/question-banks/game-01-opening-night.json', '/data/host-pin.txt', '/config/game.json',
    '/assets/%2e%2e/question-banks/game-01-opening-night.json', '/static/..%2f..%2fdata/host-pin.txt', '/api/qr/nope']) {
    assert.notEqual((await fetch(url + p)).status, 200, p);
  }
});

test('with no PIN configured the quizmaster panel opens without one', async (t) => {
  const { connect } = await launch(t, { pin: '' });
  const host = await connect({ role: 'host' });
  assert.equal(host.last().can.start, true);
});
