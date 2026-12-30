'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const compression = require('compression');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { loadConfig, merge, validate } = require('./config');
const { QuestionLibrary } = require('./library');
const { GameEngine, GameError } = require('./engine');
const { fetchOpenTdbGame } = require('./opentdb');
const { lanAddresses } = require('./network');

const ROOT = path.join(__dirname, '..');
const MAX_UPLOAD = 2 * 1024 * 1024;

const isLoopback = (address) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
const isLocalName = (host) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host || '');

/** Running behind a public host such as Render rather than on a home network. */
const publicUrl = () => String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const isHosted = () => !!(publicUrl() || process.env.RENDER);

/** Client address; behind a hosting proxy the real one is the last entry the proxy appended. */
function clientAddress(socket) {
  if (isHosted()) {
    const forwarded = String(socket.handshake.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return socket.handshake.address;
}

function createApp(options = {}) {
  const root = options.root || ROOT;
  let config = loadConfig(options.configFile || path.join(root, 'config', 'game.json'));
  if (options.config) config = validate(merge(config, options.config));
  const dataDir = options.dataDir || path.join(root, 'data');
  const library = new QuestionLibrary({
    dir: options.banksDir || path.join(root, 'question-banks'),
    historyFile: path.join(dataDir, 'history.json'),
    shuffleOptions: config.shuffleOptions
  });
  const engine = new GameEngine({ config, library });
  // No PIN by default. Set HOST_PIN (or hostPin in config/game.json) to lock the quizmaster panel again.
  const pin = String(options.pin || process.env.HOST_PIN || config.hostPin || '');

  const app = express();
  app.disable('x-powered-by');
  app.use(compression());
  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: MAX_UPLOAD + 65536,
    // Refuse sockets opened by other websites running in a browser on this network.
    allowRequest: (req, done) => {
      const origin = req.headers.origin;
      if (!origin) return done(null, true);
      try { done(null, new URL(origin).host === req.headers.host); }
      catch { done(null, false); }
    }
  });

  const addresses = () => lanAddresses();
  function baseUrl() {
    if (publicUrl()) return publicUrl();
    const port = server.address() ? server.address().port : config.port;
    const host = process.env.PUBLIC_HOST || config.publicHost || (addresses()[0] || {}).address || 'localhost';
    return `http://${host}:${port}`;
  }
  const urls = () => ({ display: baseUrl(), control: `${baseUrl()}/control`, vote: `${baseUrl()}/vote` });

  // ---------- HTTP ----------

  const staticOptions = { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') };
  const page = (name) => (req, res) => res.sendFile(path.join(root, 'public', name, 'index.html'));
  app.get('/', page('display'));
  app.get('/control', page('control'));
  app.get('/vote', page('vote'));
  app.use('/assets', express.static(path.join(root, 'assets'), staticOptions));
  app.use('/static', express.static(path.join(root, 'public'), staticOptions));

  app.get('/api/info', (req, res) => {
    const port = server.address().port;
    res.json({
      title: config.title,
      urls: urls(),
      alternatives: publicUrl() ? [] : addresses().slice(1).map((a) => `http://${a.address}:${port}`)
    });
  });

  app.get('/api/qr/:target', async (req, res) => {
    const url = urls()[req.params.target];
    if (!url) return res.status(404).end();
    const svg = await QRCode.toString(url, { type: 'svg', margin: 2, color: { dark: '#06101f', light: '#ffffff' } });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  });

  // ---------- sockets ----------

  const failures = new Map();

  io.use((socket, next) => {
    const auth = socket.handshake.auth || {};
    const role = ['display', 'host', 'audience'].includes(auth.role) ? auth.role : 'audience';
    socket.data.role = role;
    socket.data.voterId = String(auth.voterId || socket.id).slice(0, 64);
    if (role !== 'host' || !pin) return next();

    const address = clientAddress(socket);
    // Never trust "localhost" on a public host: every visitor arrives through the hosting proxy.
    const trusted = !isHosted() && config.trustLocalhost && isLoopback(address) && isLocalName(socket.handshake.headers.host);
    if (trusted) return next();

    const record = failures.get(address) || { count: 0, until: 0 };
    if (record.until > Date.now()) return next(new Error('locked'));
    const given = Buffer.from(String(auth.pin || ''));
    const expected = Buffer.from(pin);
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) {
      failures.delete(address);
      return next();
    }
    if (given.length) {
      record.count++;
      if (record.count >= 6) { record.count = 0; record.until = Date.now() + 60000; }
      failures.set(address, record);
    }
    return next(new Error('bad-pin'));
  });

  function presence() {
    const out = { displays: 0, displaysWithSound: 0, hosts: 0, audience: 0 };
    const voters = new Set();
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.role === 'display') {
        out.displays++;
        if (socket.data.sound) out.displaysWithSound++;
      } else if (socket.data.role === 'host') out.hosts++;
      else voters.add(socket.data.voterId);
    }
    out.audience = voters.size;
    return out;
  }

  let status = '';
  const hostState = () => ({
    ...engine.hostState(),
    banks: library.list(),
    bankProblems: library.problems,
    presence: presence(),
    urls: urls(),
    status
  });
  const sendHost = () => { if (io.sockets.adapter.rooms.has('host')) io.to('host').emit('state', hostState()); };
  const broadcast = () => {
    io.to('display').to('audience').emit('state', engine.publicState());
    sendHost();
  };

  // Picks up bank files added, edited or removed while the show is running.
  const bankWatch = setInterval(() => { if (library.reloadIfChanged()) sendHost(); }, options.bankScanMs || 3000);
  bankWatch.unref();

  engine.on('change', broadcast);
  engine.on('cue', (name) => io.to('display').emit('cue', name));

  let importing = false;

  io.on('connection', (socket) => {
    const role = socket.data.role;
    socket.join(role);
    socket.emit('state', role === 'host' ? hostState() : engine.publicState());
    sendHost();
    socket.on('disconnect', sendHost);

    const handle = (event, fn) => {
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          reply({ ok: true, ...(await fn(payload || {})) });
        } catch (e) {
          if (!(e instanceof GameError)) console.error(e);
          reply({ ok: false, error: e.message });
        }
      });
    };

    if (role === 'display') {
      handle('introEnded', () => { engine.introEnded(); });
      handle('soundStatus', ({ enabled }) => { socket.data.sound = !!enabled; sendHost(); });
    }
    if (role === 'audience') {
      handle('vote', ({ option }) => engine.vote(socket.data.voterId, option));
    }
    if (role !== 'host') return;

    handle('action', ({ type, payload }) => engine.action(type, payload));

    handle('reloadBanks', () => { library.load(); broadcast(); });
    handle('resetHistory', () => { library.resetHistory(); sendHost(); });

    handle('importBank', ({ filename, content, title }) => {
      if (typeof filename !== 'string' || typeof content !== 'string') throw new GameError('Choose a file to import');
      if (content.length > MAX_UPLOAD) throw new GameError('File is too large (2 MB maximum)');
      if (!/\.(json|csv)$/i.test(filename)) throw new GameError('Only .json and .csv files can be imported');
      let result;
      try { result = library.importBank(path.basename(filename), content, title); }
      catch (e) { throw new GameError(e.message); }
      sendHost();
      return result;
    });

    handle('openTdb', async ({ category }) => {
      if (importing) throw new GameError('An Open Trivia DB download is already running');
      importing = true;
      status = 'Downloading from Open Trivia DB (about 15 seconds)...';
      sendHost();
      try {
        const id = Number(category);
        const data = await (options.fetchOpenTdb || fetchOpenTdbGame)({ category: id >= 9 && id <= 32 ? id : undefined });
        const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '');
        return library.saveBank({
          title: `Open Trivia ${stamp}`,
          description: 'Downloaded from the Open Trivia Database',
          source: data.source,
          questions: data.questions
        });
      } catch (e) {
        throw new GameError(`Open Trivia DB import failed: ${e.message}`);
      } finally {
        importing = false;
        status = '';
        sendHost();
      }
    });
  });

  function close() {
    clearInterval(bankWatch);
    engine.destroy();
    return new Promise((resolve) => io.close(() => resolve()));
  }

  return { app, server, io, engine, library, config, pin, urls, close };
}

module.exports = { createApp };
