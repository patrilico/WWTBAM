# The Golden Ascent

A fifteen-question television-style trivia game for your home network: a main display for the TV, a quizmaster panel for a phone, and an optional audience voting page.

## Start the game

Requires [Node.js](https://nodejs.org) 18 or newer.

- **Windows:** double-click `start.bat`. It installs components on first run, starts the server and opens both screens.
- **Any system:** `npm install`, then `npm start`.

The server window prints the addresses. There is no PIN by default. If port 3000 is busy, set `port` in `config/game.json`.

## Connect devices

All devices must be on the same Wi-Fi network as the computer.

| Screen | Address | Notes |
|---|---|---|
| Main display | `http://<computer>:3000` | Press **Enter the studio** once to allow sound and full screen |
| Quizmaster | `http://<computer>:3000/control` | No PIN unless you set one |
| Audience voting | `http://<computer>:3000/vote` | Only used for a live audience poll |

- The contestant needs no device; they answer out loud.
- Sound comes only from the main display. Open one main display with sound; on any extra screen choose **Continue without sound**.
- If phones cannot connect, allow Node.js through Windows Firewall for **private** networks. Guest Wi-Fi often blocks devices from reaching each other.
- If the printed address is wrong (several network adapters), set `publicHost` in `config/game.json`.

## Running a show

1. On the quizmaster panel, open **Setup**, choose a question bank and press **Start the game**.
2. The opening video plays full screen on the display. It ends by itself, or press **Skip intro**.
3. The large button at the bottom always performs the next step: show the question, reveal A to D, lock in the answer, reveal the result.
4. The **Audio on the main display** card pauses, plays, stops or skips the current track and sets the volume. The **Sound** tab has separate music and effect levels, and can turn animations off for a slow TV.

## Settings

`config/game.json` holds the title, currency, port, optional PIN (`hostPin`; empty means none; the `HOST_PIN` environment variable also works), prize ladder, milestones, lifelines and timings. Restart the server after editing it.

## Images, video and sound

`assets/assets.json` lists every replaceable asset, with paths relative to `assets/`. Replace a file or point its entry at a new one, then reload the display.

| Entry | Current files |
|---|---|
| `images.background`, `images.logo` | `images/` (`logoRound: true` trims the logo to a circle; set `false` for other shapes) |
| `images.lifelines` | `images/` |
| `video.intro` | `video/intro_vid.mp4` (use H.264 MP4) |
| `cues` | `audio/` (supplied tracks), `music/` and `sfx/` (generated sounds) |

Each cue has a `volume` and `bus`. Only one `music` track plays at a time; `sfx` play over it. Looping tracks accept `loopStart` and `loopEnd` in seconds. A higher resolution background (1920 x 1080) will look sharper than the current one.

`npm run audio` regenerates the built-in sounds. Some generated files are no longer referenced and are kept as spares. Colors are in `assets/graphics/theme.css`.

## Questions

Banks live in `question-banks/` as JSON or CSV. Drop a file in that folder and it appears on the panel within a few seconds, or import one from the **Setup** tab (saved to `question-banks/imported/`). Files with errors are listed under **Add questions** on that tab.

- **Random unplayed bank** (the default) picks a full bank that has not been played. A bank counts as played once its first question is shown.
- A bank with exactly 15 questions is played as written, in difficulty order.
- **Reset played history** makes every bank available again.

A complete game, like `game_001.json`, declares `"schemaVersion": 1` and is accepted only if all of it is valid: exactly 15 questions, each `level` from 1 to 15 used once.

```json
{
  "schemaVersion": 1,
  "id": "game_003",
  "title": "General Knowledge - Game 03",
  "questions": [
    {
      "id": "game_003_q01",
      "level": 1,
      "difficulty": "easy",
      "category": "Science",
      "question": "Which planet is closest to the Sun?",
      "options": ["Venus", "Mercury", "Mars", "Earth"],
      "correctAnswerIndex": 1,
      "explanation": "Mercury orbits nearest to the Sun.",
      "source": null
    }
  ]
}
```

`correctAnswerIndex` is 0 = A, 1 = B, 2 = C, 3 = D, and answers stay in the order written.

A simpler format without `schemaVersion` also works, with any number of questions:

```json
{
  "title": "My bank",
  "questions": [
    {
      "question": "Which planet is closest to the Sun?",
      "options": ["Venus", "Mercury", "Mars", "Earth"],
      "correct": "B",
      "difficulty": 3,
      "category": "Science",
      "explanation": "Mercury orbits nearest to the Sun.",
      "source": "",
      "shuffle": true
    }
  ]
}
```

CSV needs the headers `question, optionA, optionB, optionC, optionD, correct`; `difficulty`, `category`, `explanation` and `source` are optional.

`correct` is A to D or the exact answer text. `difficulty` is 1 to 15, or `easy`, `medium`, `hard`. These answers are shuffled unless `shuffle` is `false`. A bank with fewer than 15 questions borrows the rest from other banks.

**Setup** can also download questions from the Open Trivia Database (needs internet, CC BY-SA 4.0). Check community questions before a show.

## Tests

`npm test`

## Hosting online (Render)

1. Push the project to GitHub. `.gitignore` keeps `node_modules`, the generated PIN and play history out of the repo.
2. In Render choose **New > Blueprint** (it reads `render.yaml`) or **New > Web Service** with build command `npm install --omit=dev` and start command `npm start`.
3. There is no PIN, so anyone who finds the `/control` address can run the game. Keep that address to yourself, or set a `HOST_PIN` environment variable to lock it.
4. Render supplies the public address itself (`RENDER_EXTERNAL_URL`); QR codes and links use it. Set `PUBLIC_URL` if you add a custom domain.

Things to know: the game state lives in memory, so run exactly one instance. Free services sleep after about 15 minutes of inactivity and wake slowly, so open the site a minute before the show or use a paid plan. Play history and uploaded banks on Render's disk are wiped on each deploy unless you add a persistent disk or commit banks into `question-banks/`.
