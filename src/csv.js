'use strict';

/** RFC 4180 style parser; auto-detects "," ";" or tab from the header line. */
function parseCsv(text) {
  const src = text.replace(/^﻿/, '');
  const header = src.split(/\r?\n/, 1)[0] || '';
  const delimiter = [',', ';', '\t']
    .map((d) => [d, header.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const ALIASES = {
  question: ['question', 'text', 'questiontext'],
  a: ['optiona', 'a', 'option1', 'answera', 'answer1'],
  b: ['optionb', 'b', 'option2', 'answerb', 'answer2'],
  c: ['optionc', 'c', 'option3', 'answerc', 'answer3'],
  d: ['optiond', 'd', 'option4', 'answerd', 'answer4'],
  correct: ['correct', 'correctanswer', 'answer', 'correctoption'],
  difficulty: ['difficulty', 'level'],
  category: ['category'],
  explanation: ['explanation'],
  source: ['source']
};

/** Turns CSV text into raw question objects understood by the question library. */
function csvToQuestions(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one question row');
  const names = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = {};
  for (const [key, aliases] of Object.entries(ALIASES)) {
    col[key] = names.findIndex((n) => aliases.includes(n));
  }
  const missing = ['question', 'a', 'b', 'c', 'd', 'correct'].filter((k) => col[k] < 0);
  if (missing.length) {
    throw new Error('CSV header must include: question, optionA, optionB, optionC, optionD, correct');
  }
  return rows.slice(1).map((r) => {
    const get = (k) => (col[k] >= 0 ? (r[col[k]] || '').trim() : '');
    let correct = get('correct');
    const options = [get('a'), get('b'), get('c'), get('d')];
    // In spreadsheets, 1-4 means "first to fourth option" unless it is literally an option.
    if (/^[1-4]$/.test(correct) && !options.includes(correct)) correct = 'ABCD'[Number(correct) - 1];
    return {
      question: get('question'),
      options,
      correct,
      difficulty: get('difficulty'),
      category: get('category'),
      explanation: get('explanation'),
      source: get('source')
    };
  });
}

module.exports = { parseCsv, csvToQuestions };
