#!/usr/bin/env node
// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Exact joinWord logic from dautri.com's Screen-CB6zDonW.js / NoiTuGuide-OZzHbhHw.js
function dautriJoinWord(link, typed, language) {
  const r = String(typed || '').trim().replace(/\s+/g, ' ');
  if (!r) return '';
  return language === 'en'
    ? `${link}${r.replace(/ /g, '')}`
    : r.includes(' ')
      ? r
      : `${link} ${r}`;
}

function testManifestAndFiles() {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3, 'Must be MV3');
  assert(manifest.action && manifest.action.default_popup, 'Popup must be configured');
  assert(fs.existsSync(path.join(ROOT, manifest.action.default_popup)), 'Popup HTML must exist');

  for (const sz of Object.keys(manifest.icons || {})) {
    const p = path.join(ROOT, manifest.icons[sz]);
    assert(fs.existsSync(p), `Missing icon ${p}`);
    const header = fs.readFileSync(p).subarray(0, 8);
    assert(
      header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      `Invalid PNG header in ${p}`
    );
  }

  for (const cs of manifest.content_scripts || []) {
    for (const rel of cs.js || []) {
      const p = path.join(ROOT, rel);
      assert(fs.existsSync(p), `Missing content script ${p}`);
    }
  }
}

function runSolverTests() {
  const t0 = performance.now();
  require(path.join(ROOT, 'data/vi_dict.js'));
  require(path.join(ROOT, 'data/en_dict.js'));
  const Solver = require(path.join(ROOT, 'utils/solver.js'));
  const loadMs = performance.now() - t0;

  const stats = Solver.getStats();
  assert(stats.viHeads > 3000, `Expected >3000 viHeads, got ${stats.viHeads}`);
  assert(stats.viWords > 25000, `Expected >25000 viWords, got ${stats.viWords}`);
  assert(stats.enWords > 20000, `Expected >20000 enWords, got ${stats.enWords}`);
  assert(loadMs < 500, `Dictionary load took too long: ${loadMs.toFixed(1)}ms`);

  // Test 1: English 1-letter mode
  for (const link of ['e', 'y', 't', 'q', 'z']) {
    const cands = Solver.getCandidates({
      lang: 'en',
      link,
      usedWordsSet: new Set(),
      rejectedWordsSet: new Set(),
      strategy: 'safe',
      blockDeadEnds: false,
      limit: 10,
    });
    assert(cands.length > 0, `No English 1-letter candidates for "${link}"`);
    for (const c of cands) {
      assert(c.fullWord.startsWith(link), `${c.fullWord} must start with ${link}`);
      assert(c.fullWord.length > link.length, `${c.fullWord} must be longer than ${link}`);
      assert(!c.remainder.startsWith(link) || c.fullWord.startsWith(link + link), 'Remainder must strip link');
      assert.strictEqual(
        dautriJoinWord(link, c.remainder, 'en'),
        c.fullWord,
        `dautriJoinWord mismatch for ${link} + ${c.remainder}`
      );
    }
  }

  // Test 2: English 2-letter mode (including rare prefixes)
  for (const link of ['th', 'le', 'kn', 'xy', 'ps']) {
    const cands = Solver.getCandidates({
      lang: 'en',
      link,
      usedWordsSet: new Set(),
      rejectedWordsSet: new Set(),
      strategy: 'safe',
      blockDeadEnds: false,
      limit: 10,
    });
    assert(cands.length > 0, `No English 2-letter candidates for "${link}"`);
    for (const c of cands) {
      assert(c.fullWord.startsWith(link), `${c.fullWord} must start with ${link}`);
      assert(c.fullWord.length > 2, `${c.fullWord} must be >2 chars`);
      assert.strictEqual(dautriJoinWord(link, c.remainder, 'en'), c.fullWord);
    }
  }

  // Test 3: Vietnamese old/new tone equivalence & remainder format
  const tonePairs = [
    ['hoà', 'hòa'],
    ['thuỷ', 'thủy'],
    ['khoẻ', 'khỏe'],
    ['quý', 'qúy'],
  ];
  for (const [a, b] of tonePairs) {
    assert.strictEqual(
      Solver.normalizeViTone(a),
      Solver.normalizeViTone(b),
      `Tone normalization mismatch for ${a} vs ${b}`
    );
    const ca = Solver.getCandidates({ lang: 'vi', link: a, strategy: 'safe', limit: 5 });
    const cb = Solver.getCandidates({ lang: 'vi', link: b, strategy: 'safe', limit: 5 });
    assert(ca.length > 0, `No Vietnamese candidates for "${a}"`);
    assert.strictEqual(ca.length, cb.length, `Candidate count mismatch for ${a} vs ${b}`);
    assert.strictEqual(ca[0].remainder, cb[0].remainder);
    assert(!ca[0].remainder.includes(' '), 'Vietnamese remainder must be single 2nd syllable');
    assert.strictEqual(dautriJoinWord(a, ca[0].remainder, 'vi'), `${a} ${ca[0].remainder}`);
  }

  // Test 4: Used-word tone normalization & rejected-word filtering
  const sinhCands = Solver.getCandidates({ lang: 'vi', link: 'sinh', strategy: 'safe', limit: 5 });
  assert(sinhCands.length >= 2, 'Expected multiple candidates for "sinh"');
  const firstCand = sinhCands[0].fullWord;
  const filteredSinh = Solver.getCandidates({
    lang: 'vi',
    link: 'sinh',
    usedWordsSet: new Set([firstCand]),
    rejectedWordsSet: new Set([sinhCands[1].fullWord]),
    strategy: 'safe',
    limit: 5,
  });
  assert(
    !filteredSinh.some((c) => c.fullWord === firstCand || c.fullWord === sinhCands[1].fullWord),
    'Used and rejected words must be filtered out'
  );

  const hoaUsed = new Set([Solver.normalizeFullWord('hòa bình', 'vi')]);
  const hoaFiltered = Solver.getCandidates({
    lang: 'vi',
    link: 'hoà',
    usedWordsSet: hoaUsed,
    strategy: 'safe',
    limit: 200,
  });
  assert(
    !hoaFiltered.some((c) => Solver.normalizeFullWord(c.fullWord, 'vi') === Solver.normalizeFullWord('hoà bình', 'vi')),
    'Tone-variant used word must be blocked'
  );

  // Test 5: Strategies & blockDeadEnds
  const longCands = Solver.getCandidates({ lang: 'en', link: 's', strategy: 'long', limit: 5 });
  assert(longCands[0].fullWord.length >= longCands[longCands.length - 1].fullWord.length);

  const trapSafe = Solver.getCandidates({
    lang: 'vi',
    link: 'sinh',
    strategy: 'trap',
    blockDeadEnds: true,
    limit: 10,
  });
  assert(trapSafe.every((c) => c.followUps > 0), 'blockDeadEnds=true must avoid 0-follow-up words when alternatives exist');

  const queryT0 = performance.now();
  Solver.getCandidates({ lang: 'vi', link: 'học', strategy: 'safe', limit: 20 });
  Solver.getCandidates({ lang: 'en', link: 's', strategy: 'safe', limit: 20 });
  const queryMs = performance.now() - queryT0;
  assert(queryMs < 100, `Query took too long: ${queryMs.toFixed(1)}ms`);

  console.log(
    `ALL TESTS PASSED! Stats: ${stats.viHeads} vi heads (${stats.viWords} pairs), ${stats.enWords} en words. Load=${loadMs.toFixed(1)}ms, Query=${queryMs.toFixed(2)}ms`
  );
}

testManifestAndFiles();
runSolverTests();
