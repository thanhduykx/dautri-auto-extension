// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
/**
 * Shared Nối Từ word normalization, out-degree calculation, and strategy ranking
 * for dautri.com (Vietnamese 2-syllable chaining & English 1/2-letter chaining).
 */
(function initDautriSolver(root) {
  'use strict';

  const OA_OE_MAP = [
    ['oà', 'òa'],
    ['oá', 'óa'],
    ['oả', 'ỏa'],
    ['oã', 'õa'],
    ['oạ', 'ọa'],
    ['oè', 'òe'],
    ['oé', 'óe'],
    ['oẻ', 'ỏe'],
    ['oẽ', 'õe'],
    ['oẹ', 'ọe'],
  ];

  const UY_MAP = [
    ['uỳ', 'ùy'],
    ['uý', 'úy'],
    ['uỷ', 'ủy'],
    ['uỹ', 'ũy'],
    ['uỵ', 'ụy'],
  ];

  const QUY_MAP = [
    ['qùy', 'quỳ'],
    ['qúy', 'quý'],
    ['qủy', 'quỷ'],
    ['qũy', 'quỹ'],
    ['qụy', 'quỵ'],
  ];

  function normalizeViTone(syllable) {
    if (!syllable) return '';
    let s = String(syllable).normalize('NFC').trim().toLowerCase();
    for (let i = 0; i < OA_OE_MAP.length; i++) {
      const [src, dst] = OA_OE_MAP[i];
      if (s.includes(src)) s = s.replaceAll(src, dst);
    }
    for (let i = 0; i < QUY_MAP.length; i++) {
      const [src, dst] = QUY_MAP[i];
      if (s.includes(src)) s = s.replaceAll(src, dst);
    }
    if (!s.startsWith('qu')) {
      for (let i = 0; i < UY_MAP.length; i++) {
        const [src, dst] = UY_MAP[i];
        if (s.includes(src)) s = s.replaceAll(src, dst);
      }
    }
    return s;
  }

  function normalizeFullWord(word, lang) {
    if (!word) return '';
    const cleaned = String(word).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
    if (lang === 'vi' || cleaned.includes(' ')) {
      return cleaned
        .split(' ')
        .map((part) => normalizeViTone(part))
        .join(' ');
    }
    return cleaned;
  }

  let cachedViRaw = null;
  let cachedViIndex = null;

  function getViIndex() {
    const raw = root.__DAUTRI_VI_DICT__;
    if (!raw) return null;
    if (cachedViIndex && cachedViRaw === raw) return cachedViIndex;
    const idx = new Map();
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const entry = raw[k];
      const t1 = entry[0] ? entry[0].split(' ') : [];
      const t2 = entry[1] ? entry[1].split(' ') : [];
      idx.set(k, { t1, t2 });
    }
    cachedViRaw = raw;
    cachedViIndex = idx;
    return idx;
  }

  let cachedEnRaw = null;
  let cachedEnIndex = null;
  let cachedEn2Counts = null;

  function ensureEnIndex() {
    const raw = root.__DAUTRI_EN_DICT__;
    if (!raw) return null;
    if (cachedEnIndex && cachedEnRaw === raw) {
      return { byLetter: cachedEnIndex, byPrefix2Counts: cachedEn2Counts };
    }
    const byLetter = new Map();
    const byPrefix2Counts = new Map();
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) {
      const ch = keys[i];
      const entry = raw[ch];
      const t1 = entry[0] ? entry[0].split(' ') : [];
      const t2 = entry[1] ? entry[1].split(' ') : [];
      byLetter.set(ch, { t1, t2 });
      for (let j = 0; j < t1.length; j++) {
        const w = t1[j];
        if (w.length >= 2) {
          const p2 = w.slice(0, 2);
          byPrefix2Counts.set(p2, (byPrefix2Counts.get(p2) || 0) + 1);
        }
      }
    }
    cachedEnRaw = raw;
    cachedEnIndex = byLetter;
    cachedEn2Counts = byPrefix2Counts;
    return { byLetter, byPrefix2Counts };
  }

  function getFollowUpCount(fullWord, lang, linkLen = 1) {
    if (lang === 'vi') {
      const idx = getViIndex();
      if (!idx) return 0;
      const parts = fullWord.trim().split(/\s+/);
      const lastSyllable = normalizeViTone(parts[parts.length - 1] || '');
      const bucket = idx.get(lastSyllable);
      return bucket ? bucket.t1.length : 0;
    }

    const en = ensureEnIndex();
    if (!en) return 0;
    const len = linkLen >= 2 ? 2 : 1;
    if (fullWord.length < len) return 0;
    const tail = fullWord.slice(-len).toLowerCase();
    if (len === 2) {
      return en.byPrefix2Counts.get(tail) || 0;
    }
    const bucket = en.byLetter.get(tail);
    return bucket ? bucket.t1.length : 0;
  }

  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function seededShuffle(arr, seedInt) {
    const copy = arr.slice();
    let s = seedInt || 1;
    for (let i = copy.length - 1; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = s % (i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function getCandidates({
    lang = 'vi',
    link = '',
    usedWordsSet = null,
    rejectedWordsSet = null,
    strategy = 'safe',
    blockDeadEnds = false,
    limit = 20,
    shuffleNonce = 0,
  }) {
    const cleanLink = String(link || '').normalize('NFC').trim().toLowerCase();
    if (!cleanLink) return [];

    const isBlocked = (fullWord) => {
      const norm = normalizeFullWord(fullWord, lang);
      if (usedWordsSet && (usedWordsSet.has(norm) || usedWordsSet.has(fullWord))) {
        return true;
      }
      if (rejectedWordsSet && (rejectedWordsSet.has(norm) || rejectedWordsSet.has(fullWord))) {
        return true;
      }
      return false;
    };

    const rawCandidates = [];

    if (lang === 'vi') {
      const idx = getViIndex();
      if (!idx) return [];
      const key = normalizeViTone(cleanLink);
      const bucket = idx.get(key);
      if (!bucket) return [];

      const pushList = (list, tier) => {
        for (let i = 0; i < list.length; i++) {
          const s2 = list[i];
          const fullWord = `${cleanLink} ${s2}`;
          if (isBlocked(fullWord)) continue;
          const followUps = getFollowUpCount(fullWord, 'vi', 1);
          rawCandidates.push({
            fullWord,
            remainder: s2,
            tier,
            followUps,
            order: i,
          });
        }
      };

      pushList(bucket.t1, 1);
      pushList(bucket.t2, 2);
    } else {
      const en = ensureEnIndex();
      if (!en) return [];
      const firstChar = cleanLink[0];
      const bucket = en.byLetter.get(firstChar);
      if (!bucket) return [];
      const linkLen = cleanLink.length >= 2 ? 2 : 1;

      const pushList = (list, tier) => {
        for (let i = 0; i < list.length; i++) {
          const word = list[i];
          if (word.length <= cleanLink.length || !word.startsWith(cleanLink)) {
            continue;
          }
          if (isBlocked(word)) continue;
          const followUps = getFollowUpCount(word, 'en', linkLen);
          rawCandidates.push({
            fullWord: word,
            remainder: word.slice(cleanLink.length),
            tier,
            followUps,
            order: i,
          });
        }
      };

      pushList(bucket.t1, 1);
      pushList(bucket.t2, 2);
    }

    if (rawCandidates.length === 0) return [];

    let pool = rawCandidates;
    if (blockDeadEnds) {
      const nonDead = rawCandidates.filter((c) => c.followUps > 0);
      if (nonDead.length > 0) {
        pool = nonDead;
      }
    }

    if (strategy === 'trap') {
      pool.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        const aViable = blockDeadEnds ? a.followUps > 0 : true;
        const bViable = blockDeadEnds ? b.followUps > 0 : true;
        if (aViable !== bViable) return aViable ? -1 : 1;
        if (a.followUps !== b.followUps) return a.followUps - b.followUps;
        return a.order - b.order;
      });
    } else if (strategy === 'long') {
      pool.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (b.fullWord.length !== a.fullWord.length) {
          return b.fullWord.length - a.fullWord.length;
        }
        return a.order - b.order;
      });
    } else {
      // 'safe' or 'natural': Tier 1 first, prefer words with >=3 follow-ups, preserve dictionary rank
      pool.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        const aHealthy = a.followUps >= 3 ? 0 : (a.followUps > 0 ? 1 : 2);
        const bHealthy = b.followUps >= 3 ? 0 : (b.followUps > 0 ? 1 : 2);
        if (aHealthy !== bHealthy) return aHealthy - bHealthy;
        return a.order - b.order;
      });

      if (strategy === 'natural') {
        const topSliceCount = Math.min(20, pool.length);
        const seed = hashSeed(`${lang}:${cleanLink}:${shuffleNonce}`);
        const shuffledTop = seededShuffle(pool.slice(0, topSliceCount), seed);
        pool = shuffledTop.concat(pool.slice(topSliceCount));
      }
    }

    return pool.slice(0, limit);
  }

  function getStats() {
    const vi = getViIndex();
    const en = ensureEnIndex();
    let viCount = 0;
    let enCount = 0;
    if (vi) {
      for (const v of vi.values()) viCount += v.t1.length + v.t2.length;
    }
    if (en) {
      for (const v of en.byLetter.values()) enCount += v.t1.length + v.t2.length;
    }
    return {
      viHeads: vi ? vi.size : 0,
      viWords: viCount,
      enWords: enCount,
    };
  }

  const api = {
    normalizeViTone,
    normalizeFullWord,
    getFollowUpCount,
    getCandidates,
    getStats,
  };

  root.DautriSolver = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
