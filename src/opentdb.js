'use strict';
const { normaliseQuestions } = require('./library');

const ATTRIBUTION = 'Open Trivia Database (opentdb.com), licensed CC BY-SA 4.0';
// The public API allows one request per IP every 5 seconds.
const RATE_LIMIT_MS = 5200;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchBatch(difficulty, category, { fetchImpl, wait }) {
  const url = new URL('https://opentdb.com/api.php');
  url.searchParams.set('amount', '5');
  url.searchParams.set('difficulty', difficulty);
  url.searchParams.set('type', 'multiple');
  url.searchParams.set('encode', 'url3986');
  if (category) url.searchParams.set('category', String(category));

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
    if (res.status === 429) { await wait(RATE_LIMIT_MS); continue; }
    if (!res.ok) throw new Error(`Open Trivia DB returned HTTP ${res.status}`);
    const data = await res.json();
    if (data.response_code === 5) { await wait(RATE_LIMIT_MS); continue; }
    if (data.response_code !== 0) {
      throw new Error('Open Trivia DB does not have enough questions for that category');
    }
    return data.results;
  }
  throw new Error('Open Trivia DB is rate limiting requests; try again in a minute');
}

async function fetchOpenTdbGame({ category, fetchImpl = fetch, wait = sleep } = {}) {
  const raw = [];
  const difficulties = ['easy', 'medium', 'hard'];
  for (let i = 0; i < difficulties.length; i++) {
    if (i) await wait(RATE_LIMIT_MS);
    const results = await fetchBatch(difficulties[i], category, { fetchImpl, wait });
    for (const r of results) {
      const dec = (s) => decodeURIComponent(s).trim();
      const answer = dec(r.correct_answer);
      raw.push({
        question: dec(r.question),
        options: [answer, ...r.incorrect_answers.map(dec)],
        correct: 0,
        difficulty: difficulties[i],
        category: dec(r.category),
        explanation: `The correct answer is ${answer}. (Open Trivia DB supplies no further explanation.)`,
        source: ATTRIBUTION
      });
    }
  }
  return { questions: normaliseQuestions(raw).questions, source: ATTRIBUTION };
}

module.exports = { fetchOpenTdbGame, ATTRIBUTION };
