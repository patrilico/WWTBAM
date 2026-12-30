'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');
const { createApp } = require('./src/app');

async function main() {
  if (!fs.existsSync(path.join(__dirname, 'assets', 'music', 'theme.wav'))) {
    console.log('Generating audio assets (first run only)...');
    require('./scripts/generate-audio').generate();
  }

  const game = createApp();
  const port = Number(process.env.PORT) || game.config.port;

  game.server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\nPort ${port} is already in use. Close the other program (or an earlier copy of the game),`);
      console.error('or start on another port:  set PORT=3001 && npm start\n');
    } else {
      console.error(err);
    }
    process.exit(1);
  });

  // No host argument: every interface, IPv4 and IPv6, so "localhost" connects without a fallback delay.
  game.server.listen(port, async () => {
    const urls = game.urls();
    console.log(`\n  ${game.config.title.toUpperCase()}\n`);
    console.log(`  Main display (TV)   ${urls.display}      (this PC: http://localhost:${port})`);
    console.log(`  Quizmaster panel    ${urls.control}   (this PC: http://localhost:${port}/control)`);
    console.log(`  Audience voting     ${urls.vote}`);
    if (game.pin) {
      console.log('\n  The quizmaster panel is locked with a PIN (HOST_PIN or hostPin in config/game.json).\n');
    } else {
      console.log('\n  Anyone who can reach the quizmaster address can run the game; no PIN is set.\n');
    }
    for (const problem of game.library.problems) console.warn(`  Question bank warning - ${problem}`);
    console.log('  Press Ctrl+C to stop.\n');

    if (process.argv.includes('--open')) {
      const command = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
      exec(`${command} "http://localhost:${port}/control"`);
      exec(`${command} "http://localhost:${port}/"`);
    }
  });
}

main();
