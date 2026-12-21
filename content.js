// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
/**
 * dautri.com Nối Từ Auto-Fill & Auto-Chain Content Script
 * Uses Shadow DOM floating HUD + React controlled-input automation + MutationObserver retry loop.
 */
(function initDautriAutoExtension() {
  'use strict';

  if (window.__DAUTRI_AUTO_EXT_LOADED__) return;
  window.__DAUTRI_AUTO_EXT_LOADED__ = true;

  const Solver = globalThis.DautriSolver;
  if (!Solver) {
    console.warn('[DautriHelper] DautriSolver not loaded.');
    return;
  }

  const STORAGE_KEY = 'dautriAutoSettings';
  const DEFAULT_SETTINGS = {
    mode: 'auto_send', // 'auto_send' | 'auto_fill' | 'suggest_only'
    strategy: 'safe', // 'safe' | 'natural' | 'trap' | 'long'
    delayMs: 650,
    randomJitter: true,
    humanTyping: true,
    autoRetry: true,
    autoVote: 'off', // 'off' | 'reject' | 'accept'
    minimized: false,
    hidden: false,
    hudPos: null, // { left, top }
  };

  let settings = { ...DEFAULT_SETTINGS };

  // Match-scoped state
  const matchState = {
    roomKey: '',
    lastStarterSignature: '',
    lastCommittedCount: 0,
    lastKnownLang: 'vi',
    lastKnownEnLinkLen: 1,
    matchUsedWords: new Set(),
    rejectedWords: new Set(),
    turnTriedWords: new Set(),
    matchBlocksDeadEnds: false,
    shuffleNonce: 0,
    lastVotePromptEl: null,
    voteTimer: null,
  };

  // Turn-scoped automation state
  const turnState = {
    inputEl: null,
    link: '',
    lang: 'vi',
    status: 'idle', // 'idle' | 'scheduled' | 'typing' | 'filled' | 'submitted' | 'exhausted'
    lastSubmittedWord: '',
    submitSeq: 0,
    retryCount: 0,
    submittedAt: 0,
    scheduledTimer: null,
    typingTimers: [],
    statusNote: '',
  };

  // UI state refs
  const ui = {
    host: null,
    shadow: null,
    panel: null,
    badgeLang: null,
    badgeTurn: null,
    linkPreview: null,
    usedCount: null,
    noteEl: null,
    chipsWrap: null,
    modeBtns: [],
    strategySelect: null,
    delayRange: null,
    delayVal: null,
    humanTypingCb: null,
    autoRetryCb: null,
    autoVoteSelect: null,
    minBtn: null,
    bodyWrap: null,
    lastRenderKey: '',
  };

  function loadSettings(cb) {
    if (!chrome?.storage?.local) {
      cb();
      return;
    }
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      if (res && res[STORAGE_KEY]) {
        settings = { ...DEFAULT_SETTINGS, ...res[STORAGE_KEY] };
      }
      cb();
    });
  }

  function saveSettings(patch) {
    settings = { ...settings, ...patch };
    if (chrome?.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEY]: settings });
    }
    syncUiControls();
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      settings = { ...DEFAULT_SETTINGS, ...(changes[STORAGE_KEY].newValue || {}) };
      syncUiControls();
      ui.lastRenderKey = '';
      processGameTick();
    });
  }

  function isNoiTuActivePage() {
    return (
      location.pathname.startsWith('/noi-tu') ||
      Boolean(document.querySelector('.noi-tu-stage'))
    );
  }

  function clearTurnTimers() {
    if (turnState.scheduledTimer) {
      clearTimeout(turnState.scheduledTimer);
      turnState.scheduledTimer = null;
    }
    while (turnState.typingTimers.length > 0) {
      clearTimeout(turnState.typingTimers.pop());
    }
  }

  function resetMatchState(newRoomKey) {
    clearTurnTimers();
    matchState.roomKey = newRoomKey;
    matchState.lastStarterSignature = '';
    matchState.lastCommittedCount = 0;
    matchState.matchUsedWords.clear();
    matchState.rejectedWords.clear();
    matchState.turnTriedWords.clear();
    matchState.matchBlocksDeadEnds = false;
    matchState.lastVotePromptEl = null;
    if (matchState.voteTimer) {
      clearTimeout(matchState.voteTimer);
      matchState.voteTimer = null;
    }
    turnState.inputEl = null;
    turnState.link = '';
    turnState.status = 'idle';
    turnState.lastSubmittedWord = '';
    turnState.retryCount = 0;
    turnState.statusNote = '';
    ui.lastRenderKey = '';
  }

  function setReactInputValue(input, text) {
    if (!input || !input.isConnected) return false;
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (!descriptor || !descriptor.set) return false;
    descriptor.set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function isMyClockUrgent() {
    const urgentEl = document.querySelector(
      '.noi-tu-line[data-pending][data-mine="true"] .noi-tu-line-clock[data-urgent="true"]'
    );
    if (urgentEl) return true;
    const clockEl = document.querySelector(
      '.noi-tu-line[data-pending][data-mine="true"] .noi-tu-line-clock'
    );
    if (!clockEl) return false;
    const secs = parseInt(clockEl.textContent.trim(), 10);
    return !Number.isNaN(secs) && secs <= 3;
  }

  function computeEffectiveDelay() {
    if (isMyClockUrgent()) return 0;
    const base = Math.max(0, Number(settings.delayMs) || 0);
    if (!settings.randomJitter || base === 0) return base;
    const factor = 0.75 + Math.random() * 0.5; // +/- 25%
    return Math.round(base * factor);
  }

  function submitCurrentForm(expectedInput, seq) {
    const start = performance.now();
    const attempt = () => {
      if (!expectedInput.isConnected || turnState.submitSeq !== seq) return;
      const btn = document.querySelector('button.noi-tu-word-send');
      const form = document.querySelector('form.noi-tu-word-form');
      if (btn && !btn.disabled) {
        btn.click();
        return;
      }
      if (performance.now() - start < 280) {
        setTimeout(attempt, 15);
      } else if (form) {
        if (typeof form.requestSubmit === 'function') {
          try {
            form.requestSubmit(btn || undefined);
          } catch (_) {
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          }
        }
      }
    };
    requestAnimationFrame(attempt);
  }

  function executeCandidateFillOrSend(input, candidate, shouldSubmit) {
    if (!input || !input.isConnected) return;
    clearTurnTimers();
    turnState.submitSeq += 1;
    const seq = turnState.submitSeq;

    const remainder = candidate.remainder;
    const urgent = isMyClockUrgent();

    if (shouldSubmit) {
      const normWord = Solver.normalizeFullWord(candidate.fullWord, turnState.lang);
      matchState.turnTriedWords.add(normWord);
      turnState.lastSubmittedWord = normWord;
    }

    if (!settings.humanTyping || urgent || remainder.length <= 1) {
      turnState.status = shouldSubmit ? 'submitted' : 'filled';
      turnState.submittedAt = performance.now();
      turnState.statusNote = shouldSubmit
        ? `Đã gửi: ${candidate.fullWord}`
        : `Đã điền: ${candidate.fullWord}`;
      setReactInputValue(input, remainder);
      if (shouldSubmit) {
        submitCurrentForm(input, seq);
      }
      renderHud();
      return;
    }

    // Human-like character-by-character typing
    turnState.status = 'typing';
    turnState.statusNote = `Đang gõ: ${candidate.fullWord}...`;
    renderHud();

    let elapsed = 0;
    for (let i = 1; i <= remainder.length; i++) {
      elapsed += 32 + Math.floor(Math.random() * 28);
      const stepIdx = i;
      const timerId = setTimeout(() => {
        if (!input.isConnected || turnState.submitSeq !== seq) return;
        // If timer suddenly became urgent mid-typing, flush full word & submit immediately
        if (isMyClockUrgent()) {
          clearTurnTimers();
          setReactInputValue(input, remainder);
          turnState.status = shouldSubmit ? 'submitted' : 'filled';
          turnState.submittedAt = performance.now();
          turnState.statusNote = shouldSubmit
            ? `Gửi gấp: ${candidate.fullWord}`
            : `Đã điền: ${candidate.fullWord}`;
          if (shouldSubmit) submitCurrentForm(input, seq);
          renderHud();
          return;
        }
        // Respect manual user typing if user diverged
        const expectedPrev = remainder.slice(0, stepIdx - 1);
        if (stepIdx > 1 && input.value !== expectedPrev) {
          clearTurnTimers();
          turnState.status = 'idle';
          turnState.statusNote = 'Đã dừng tự gõ (bạn đang nhập tay)';
          renderHud();
          return;
        }
        setReactInputValue(input, remainder.slice(0, stepIdx));
        if (stepIdx === remainder.length) {
          turnState.status = shouldSubmit ? 'submitted' : 'filled';
          turnState.submittedAt = performance.now();
          turnState.statusNote = shouldSubmit
            ? `Đã gửi: ${candidate.fullWord}`
            : `Đã điền: ${candidate.fullWord}`;
          if (shouldSubmit) {
            submitCurrentForm(input, seq);
          }
          renderHud();
        }
      }, elapsed);
      turnState.typingTimers.push(timerId);
    }
  }

  function scrapeCommittedWords() {
    const nodes = document.querySelectorAll(
      'ol.noi-tu-feed > li.noi-tu-line:not([data-pending]):not([data-out]) .noi-tu-tiles:not([data-refused])'
    );
    const words = [];
    let hasSpace = false;
    for (let i = 0; i < nodes.length; i++) {
      const label = nodes[i].getAttribute('aria-label');
      if (!label) continue;
      const cleaned = label.trim().toLowerCase();
      if (!cleaned) continue;
      if (cleaned.includes(' ')) hasSpace = true;
      words.push(cleaned);
    }
    return { words, hasSpace };
  }

  function detectStarterSignature() {
    const firstSys = document.querySelector(
      'ol.noi-tu-feed > li.noi-tu-line[data-system="true"] .noi-tu-tiles:not([data-refused])'
    );
    if (!firstSys) return '';
    return firstSys.getAttribute('aria-label') || '';
  }

  function detectGameState() {
    const roomKey = location.pathname;
    if (roomKey !== matchState.roomKey) {
      resetMatchState(roomKey);
    }

    const lobbyMounted = Boolean(document.querySelector('.lobby-panel'));
    const feedEl = document.querySelector('ol.noi-tu-feed');
    if (lobbyMounted && !feedEl && matchState.matchUsedWords.size > 0) {
      resetMatchState(roomKey);
    }

    const { words: committedWords, hasSpace } = scrapeCommittedWords();
    const starterSig = detectStarterSignature();
    if (
      (matchState.lastCommittedCount > 2 && committedWords.length <= 1) ||
      (starterSig && matchState.lastStarterSignature && starterSig !== matchState.lastStarterSignature && committedWords.length <= 2)
    ) {
      resetMatchState(roomKey);
      if (starterSig) matchState.lastStarterSignature = starterSig;
    } else if (!matchState.lastStarterSignature && starterSig) {
      matchState.lastStarterSignature = starterSig;
    }
    matchState.lastCommittedCount = committedWords.length;

    const inputEl = document.querySelector('input.noi-tu-word-input');
    const isMyTurn = Boolean(inputEl);

    let lang = matchState.lastKnownLang;
    if (inputEl) {
      const attrLang = inputEl.getAttribute('lang');
      if (attrLang === 'en' || attrLang === 'vi') {
        lang = attrLang;
      }
    } else if (committedWords.length > 0) {
      lang = hasSpace || document.querySelector('ol.noi-tu-feed .noi-tu-tile-gap') ? 'vi' : 'en';
    }
    matchState.lastKnownLang = lang;

    for (let i = 0; i < committedWords.length; i++) {
      matchState.matchUsedWords.add(Solver.normalizeFullWord(committedWords[i], lang));
    }

    let link = '';
    if (inputEl) {
      const linkEl = document.querySelector('.noi-tu-word-link');
      link = linkEl ? linkEl.textContent.trim().toLowerCase() : '';
      if (lang === 'en' && link) {
        matchState.lastKnownEnLinkLen = link.length >= 2 ? 2 : 1;
      }
    } else {
      const pendingTiles = document.querySelectorAll(
        'ol.noi-tu-feed > li.noi-tu-line[data-pending] .noi-tu-tiles:not([data-refused]) .noi-tu-tile[data-kind="link"]'
      );
      if (pendingTiles.length > 0) {
        link = Array.from(pendingTiles, (el) => el.textContent.trim())
          .join('')
          .toLowerCase();
      } else {
        const latestTiles = document.querySelectorAll(
          'ol.noi-tu-feed > li.noi-tu-line[data-latest] .noi-tu-tiles:not([data-refused]) .noi-tu-tile[data-kind="link"]'
        );
        if (latestTiles.length > 0) {
          link = Array.from(latestTiles, (el) => el.textContent.trim())
            .join('')
            .toLowerCase();
        } else if (committedWords.length > 0) {
          const lastWord = committedWords[committedWords.length - 1];
          if (lang === 'vi') {
            const parts = lastWord.split(/\s+/);
            link = parts[parts.length - 1] || '';
          } else {
            link = lastWord.slice(-matchState.lastKnownEnLinkLen);
          }
        }
      }
      if (lang === 'en' && link) {
        matchState.lastKnownEnLinkLen = link.length >= 2 ? 2 : 1;
      }
    }

    const voteEl = document.querySelector('div.noi-tu-vote');
    const hintText = document.querySelector('.noi-tu-action-hint')?.textContent || '';
    const isVoting = Boolean(voteEl) || hintText.includes('bỏ phiếu');

    return {
      isMyTurn,
      isVoting,
      inputEl,
      lang,
      link,
      enLinkLen: lang === 'en' ? (link ? (link.length >= 2 ? 2 : 1) : matchState.lastKnownEnLinkLen) : 1,
      committedCount: committedWords.length,
    };
  }

  function getTurnCandidates(state) {
    if (!state.link) return [];
    // Combine matchUsedWords + turnTriedWords for filtering
    const combinedBlocked = new Set(matchState.rejectedWords);
    for (const w of matchState.turnTriedWords) combinedBlocked.add(w);

    return Solver.getCandidates({
      lang: state.lang,
      link: state.link,
      usedWordsSet: matchState.matchUsedWords,
      rejectedWordsSet: combinedBlocked,
      strategy: settings.strategy,
      blockDeadEnds: matchState.matchBlocksDeadEnds,
      limit: 16,
      shuffleNonce: matchState.shuffleNonce,
    });
  }

  function handleAutoVote() {
    if (settings.autoVote === 'off') return;
    const voteBox = document.querySelector('div.noi-tu-vote');
    if (!voteBox || voteBox === matchState.lastVotePromptEl) return;
    const buttons = Array.from(voteBox.querySelectorAll('button:not([disabled])'));
    if (buttons.length === 0) return;

    const targetLabel = settings.autoVote === 'accept' ? 'chấp nhận' : 'bác';
    const targetBtn = buttons.find((b) =>
      b.textContent.trim().toLowerCase().includes(targetLabel)
    );
    if (!targetBtn) return;

    matchState.lastVotePromptEl = voteBox;
    if (matchState.voteTimer) clearTimeout(matchState.voteTimer);
    matchState.voteTimer = setTimeout(() => {
      if (targetBtn.isConnected && !targetBtn.disabled) {
        targetBtn.click();
      }
    }, 420);
  }

  function handleTurnAutomation(state) {
    if (!state.isMyTurn || !state.inputEl || !state.link) {
      if (turnState.inputEl && (!state.inputEl || !turnState.inputEl.isConnected)) {
        clearTurnTimers();
        turnState.inputEl = null;
        turnState.status = 'idle';
      }
      return;
    }

    const isNewTurnMount =
      state.inputEl !== turnState.inputEl ||
      state.link !== turnState.link ||
      state.lang !== turnState.lang;

    if (isNewTurnMount) {
      clearTurnTimers();
      turnState.inputEl = state.inputEl;
      turnState.link = state.link;
      turnState.lang = state.lang;
      turnState.status = 'idle';
      turnState.lastSubmittedWord = '';
      turnState.retryCount = 0;
      turnState.submittedAt = 0;
      turnState.statusNote = '';
      matchState.turnTriedWords.clear();

      if (settings.mode === 'suggest_only') {
        return;
      }

      const candidates = getTurnCandidates(state);
      if (candidates.length === 0) {
        turnState.status = 'exhausted';
        turnState.statusNote = 'Không tìm thấy từ phù hợp trong từ điển';
        return;
      }

      const chosen = candidates[0];
      const shouldSubmit = settings.mode === 'auto_send';
      const delay = computeEffectiveDelay();

      if (delay <= 20) {
        if (state.inputEl.value.trim() === '') {
          executeCandidateFillOrSend(state.inputEl, chosen, shouldSubmit);
        }
      } else {
        turnState.status = 'scheduled';
        turnState.statusNote = shouldSubmit
          ? `Chuẩn bị nối (${delay}ms): ${chosen.fullWord}`
          : `Chuẩn bị điền (${delay}ms): ${chosen.fullWord}`;
        turnState.scheduledTimer = setTimeout(() => {
          turnState.scheduledTimer = null;
          if (!state.inputEl.isConnected || state.inputEl !== turnState.inputEl) return;
          if (state.inputEl.value.trim() !== '') {
            turnState.status = 'idle';
            turnState.statusNote = 'Bỏ qua tự điền (ô nhập đã có chữ)';
            renderHud();
            return;
          }
          executeCandidateFillOrSend(state.inputEl, chosen, shouldSubmit);
        }, delay);
      }
      return;
    }

    // Same mounted input: check for server rejection after auto-submit
    if (
      settings.mode === 'auto_send' &&
      settings.autoRetry &&
      turnState.status === 'submitted' &&
      performance.now() - turnState.submittedAt >= 85
    ) {
      const errorEl = document.querySelector('.noi-tu-action-error');
      const errorText = errorEl ? errorEl.textContent.trim() : '';
      const boxRefused = Boolean(
        document.querySelector('.noi-tu-word-box[data-refused="true"]')
      );

      if (errorText || boxRefused) {
        if (turnState.lastSubmittedWord) {
          matchState.rejectedWords.add(turnState.lastSubmittedWord);
        }
        if (errorText.includes('Từ cụt')) {
          matchState.matchBlocksDeadEnds = true;
        }
        if (turnState.retryCount >= 15) {
          turnState.status = 'exhausted';
          turnState.statusNote = `Đã thử ${turnState.retryCount} từ nhưng đều bị từ chối`;
          return;
        }

        const nextCandidates = getTurnCandidates(state);
        if (nextCandidates.length === 0) {
          turnState.status = 'exhausted';
          turnState.statusNote = errorText || 'Hết từ dự phòng hợp lệ';
          return;
        }

        turnState.retryCount += 1;
        const nextCand = nextCandidates[0];
        turnState.statusNote = `Bị từ chối (${errorText || 'lỗi'}), thử: ${nextCand.fullWord}`;
        // Instant retry (no human-typing delay on retry)
        clearTurnTimers();
        turnState.submitSeq += 1;
        const seq = turnState.submitSeq;
        const normWord = Solver.normalizeFullWord(nextCand.fullWord, state.lang);
        matchState.turnTriedWords.add(normWord);
        turnState.lastSubmittedWord = normWord;
        turnState.status = 'submitted';
        turnState.submittedAt = performance.now();
        setReactInputValue(state.inputEl, nextCand.remainder);
        submitCurrentForm(state.inputEl, seq);
      }
    }
  }

  function ensureHudMounted() {
    if (ui.host && ui.host.isConnected) return;
    if (!document.body) return;

    const host = document.createElement('div');
    host.id = 'dautri-helper-root';
    host.style.cssText =
      'position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
        .hud {
          position: fixed;
          right: 16px;
          bottom: 72px;
          width: 312px;
          background: rgba(15, 23, 34, 0.94);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(94, 200, 229, 0.35);
          border-radius: 12px;
          color: #f1f5f9;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
          pointer-events: auto;
          font-size: 12px;
          user-select: none;
          overflow: hidden;
        }
        .hud.hidden { display: none; }
        .hud.minimized .body { display: none; }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 10px;
          background: linear-gradient(90deg, rgba(21, 94, 117, 0.55), rgba(15, 23, 34, 0.7));
          border-bottom: 1px solid rgba(148, 163, 184, 0.16);
          cursor: move;
        }
        .title-row { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 12.5px; color: #f8fafc; }
        .badge {
          font-size: 10px;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 999px;
          background: rgba(94, 200, 229, 0.2);
          color: #7dd3fc;
          border: 1px solid rgba(94, 200, 229, 0.35);
        }
        .header-actions { display: flex; gap: 4px; }
        .icon-btn {
          background: rgba(255, 255, 255, 0.08);
          border: none;
          color: #cbd5e1;
          width: 22px;
          height: 22px;
          border-radius: 6px;
          cursor: pointer;
          font-weight: 700;
          line-height: 22px;
          text-align: center;
          padding: 0;
        }
        .icon-btn:hover { background: rgba(255, 255, 255, 0.18); color: #fff; }
        .body { padding: 10px; display: flex; flex-direction: column; gap: 9px; }
        .status-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          background: rgba(30, 41, 59, 0.75);
          padding: 6px 8px;
          border-radius: 8px;
          border: 1px solid rgba(148, 163, 184, 0.14);
        }
        .turn-pill { font-weight: 600; font-size: 11.5px; }
        .turn-pill.mine { color: #4ade80; }
        .turn-pill.wait { color: #94a3b8; }
        .turn-pill.vote { color: #facc15; }
        .link-preview { font-weight: 700; color: #fde047; font-size: 12px; }
        .mode-group {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 4px;
          background: rgba(2, 6, 23, 0.45);
          padding: 3px;
          border-radius: 8px;
        }
        .mode-btn {
          border: none;
          background: transparent;
          color: #94a3b8;
          padding: 5px 4px;
          border-radius: 6px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        .mode-btn.active { background: #0284c7; color: #fff; }
        .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .label { color: #cbd5e1; font-size: 11px; white-space: nowrap; }
        select, input[type="range"] { accent-color: #38bdf8; }
        select {
          flex: 1;
          background: #1e293b;
          color: #f1f5f9;
          border: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: 6px;
          padding: 4px 6px;
          font-size: 11px;
          outline: none;
        }
        .delay-val { min-width: 44px; text-align: right; color: #7dd3fc; font-weight: 600; font-variant-numeric: tabular-nums; }
        .checks { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: #cbd5e1; }
        .checks label { display: flex; align-items: center; gap: 4px; cursor: pointer; }
        .suggest-header { display: flex; align-items: center; justify-content: space-between; }
        .refresh-btn {
          background: rgba(56, 189, 248, 0.14);
          color: #7dd3fc;
          border: 1px solid rgba(56, 189, 248, 0.3);
          border-radius: 6px;
          padding: 2px 7px;
          font-size: 10.5px;
          cursor: pointer;
        }
        .refresh-btn:hover { background: rgba(56, 189, 248, 0.28); }
        .chips {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          max-height: 126px;
          overflow-y: auto;
        }
        .chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          background: rgba(30, 41, 59, 0.92);
          border: 1px solid rgba(148, 163, 184, 0.24);
          color: #f8fafc;
          border-radius: 6px;
          padding: 4px 7px;
          font-size: 11.5px;
          cursor: pointer;
          transition: border-color 0.12s, background 0.12s;
        }
        .chip:hover { border-color: #38bdf8; background: rgba(2, 132, 199, 0.28); }
        .chip .deg { font-size: 10px; color: #94a3b8; }
        .chip.dead .deg { color: #f87171; }
        .note { font-size: 10.5px; color: #94a3b8; min-height: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .footer { display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
      </style>
      <div class="hud" id="hud">
        <div class="header" id="drag-handle">
          <div class="title-row">
            <span>Đấu Trí Auto</span>
            <span class="badge" id="badge-lang">VI</span>
          </div>
          <div class="header-actions">
            <button class="icon-btn" id="min-btn" title="Thu gọn">–</button>
            <button class="icon-btn" id="hide-btn" title="Ẩn (Alt+H)">×</button>
          </div>
        </div>
        <div class="body" id="body-wrap">
          <div class="status-row">
            <span class="turn-pill wait" id="badge-turn">Đang chờ</span>
            <span class="link-preview" id="link-preview">—</span>
          </div>
          <div class="mode-group">
            <button class="mode-btn" data-mode="suggest_only">Gợi ý</button>
            <button class="mode-btn" data-mode="auto_fill">Tự điền</button>
            <button class="mode-btn" data-mode="auto_send">Tự nối</button>
          </div>
          <div class="row">
            <span class="label">Chiến thuật:</span>
            <select id="strategy-select">
              <option value="safe">🛡️ An toàn (Chuẩn từ điển)</option>
              <option value="natural">🎲 Ngẫu nhiên tự nhiên</option>
              <option value="trap">⚔️ Gài từ khó (Ít đường nối)</option>
              <option value="long">📏 Ưu tiên từ dài</option>
            </select>
          </div>
          <div class="row">
            <span class="label">Độ trễ:</span>
            <input type="range" id="delay-range" min="0" max="4000" step="50" style="flex:1;" />
            <span class="delay-val" id="delay-val">650ms</span>
          </div>
          <div class="checks">
            <label><input type="checkbox" id="human-typing-cb" /> Gõ tự nhiên</label>
            <label><input type="checkbox" id="auto-retry-cb" /> Tự đổi khi lỗi</label>
          </div>
          <div class="row">
            <span class="label">Tự bỏ phiếu:</span>
            <select id="auto-vote-select">
              <option value="off">Tắt (tự bấm)</option>
              <option value="reject">Bác từ lạ</option>
              <option value="accept">Chấp nhận</option>
            </select>
          </div>
          <div class="suggest-header">
            <span class="label" id="used-count">Đã dùng: 0 từ</span>
            <button class="refresh-btn" id="refresh-btn" title="Xáo trộn lại gợi ý">↻ Đổi</button>
          </div>
          <div class="chips" id="chips-wrap"></div>
          <div class="note" id="note-el">Alt+A: Bật/Tắt Tự nối · Alt+S: Gửi ngay</div>
        </div>
      </div>
    `;

    document.body.appendChild(host);
    ui.host = host;
    ui.shadow = shadow;
    ui.panel = shadow.getElementById('hud');
    ui.badgeLang = shadow.getElementById('badge-lang');
    ui.badgeTurn = shadow.getElementById('badge-turn');
    ui.linkPreview = shadow.getElementById('link-preview');
    ui.usedCount = shadow.getElementById('used-count');
    ui.noteEl = shadow.getElementById('note-el');
    ui.chipsWrap = shadow.getElementById('chips-wrap');
    ui.modeBtns = Array.from(shadow.querySelectorAll('.mode-btn'));
    ui.strategySelect = shadow.getElementById('strategy-select');
    ui.delayRange = shadow.getElementById('delay-range');
    ui.delayVal = shadow.getElementById('delay-val');
    ui.humanTypingCb = shadow.getElementById('human-typing-cb');
    ui.autoRetryCb = shadow.getElementById('auto-retry-cb');
    ui.autoVoteSelect = shadow.getElementById('auto-vote-select');
    ui.minBtn = shadow.getElementById('min-btn');
    ui.bodyWrap = shadow.getElementById('body-wrap');

    // Bind UI interactions
    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        saveSettings({ mode: btn.dataset.mode });
        turnState.inputEl = null; // allow immediate re-evaluation on turn
        processGameTick();
      });
    });

    ui.strategySelect.addEventListener('change', (e) => {
      saveSettings({ strategy: e.target.value });
      ui.lastRenderKey = '';
      processGameTick();
    });

    ui.delayRange.addEventListener('input', (e) => {
      const val = Number(e.target.value) || 0;
      ui.delayVal.textContent = `${val}ms`;
      saveSettings({ delayMs: val });
    });

    ui.humanTypingCb.addEventListener('change', (e) => {
      saveSettings({ humanTyping: e.target.checked });
    });

    ui.autoRetryCb.addEventListener('change', (e) => {
      saveSettings({ autoRetry: e.target.checked });
    });

    ui.autoVoteSelect.addEventListener('change', (e) => {
      saveSettings({ autoVote: e.target.value });
    });

    shadow.getElementById('refresh-btn').addEventListener('click', () => {
      matchState.shuffleNonce += 1;
      ui.lastRenderKey = '';
      processGameTick();
    });

    ui.minBtn.addEventListener('click', () => {
      saveSettings({ minimized: !settings.minimized });
    });

    shadow.getElementById('hide-btn').addEventListener('click', () => {
      saveSettings({ hidden: true });
    });

    // Draggable HUD
    const handle = shadow.getElementById('drag-handle');
    let dragInfo = null;
    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const rect = ui.panel.getBoundingClientRect();
      dragInfo = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
      };
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragInfo) return;
      const dx = e.clientX - dragInfo.startX;
      const dy = e.clientY - dragInfo.startY;
      const left = Math.max(4, Math.min(window.innerWidth - ui.panel.offsetWidth - 4, dragInfo.origLeft + dx));
      const top = Math.max(4, Math.min(window.innerHeight - 44, dragInfo.origTop + dy));
      ui.panel.style.left = `${left}px`;
      ui.panel.style.top = `${top}px`;
      ui.panel.style.right = 'auto';
      ui.panel.style.bottom = 'auto';
    });

    window.addEventListener('mouseup', () => {
      if (!dragInfo) return;
      const rect = ui.panel.getBoundingClientRect();
      dragInfo = null;
      saveSettings({ hudPos: { left: Math.round(rect.left), top: Math.round(rect.top) } });
    });

    syncUiControls();
  }

  function syncUiControls() {
    if (!ui.panel) return;
    const activePage = isNoiTuActivePage();
    ui.panel.classList.toggle('hidden', !activePage || Boolean(settings.hidden));
    ui.panel.classList.toggle('minimized', Boolean(settings.minimized));
    ui.minBtn.textContent = settings.minimized ? '+' : '–';

    if (settings.hudPos && typeof settings.hudPos.left === 'number') {
      const left = Math.max(4, Math.min(window.innerWidth - 160, settings.hudPos.left));
      const top = Math.max(4, Math.min(window.innerHeight - 44, settings.hudPos.top));
      ui.panel.style.left = `${left}px`;
      ui.panel.style.top = `${top}px`;
      ui.panel.style.right = 'auto';
      ui.panel.style.bottom = 'auto';
    }

    ui.modeBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === settings.mode);
    });
    ui.strategySelect.value = settings.strategy;
    ui.delayRange.value = String(settings.delayMs);
    ui.delayVal.textContent = `${settings.delayMs}ms`;
    ui.humanTypingCb.checked = Boolean(settings.humanTyping);
    ui.autoRetryCb.checked = Boolean(settings.autoRetry);
    ui.autoVoteSelect.value = settings.autoVote || 'off';
  }

  let latestGameState = null;
  let latestCandidates = [];

  function renderHud(state, candidates) {
    if (!ui.panel) return;
    const active = isNoiTuActivePage();
    ui.panel.classList.toggle('hidden', !active || Boolean(settings.hidden));
    if (!active || settings.hidden) return;

    const st = state || latestGameState;
    const cands = candidates || latestCandidates;
    if (!st) return;

    ui.badgeLang.textContent =
      st.lang === 'en' ? `EN-${st.enLinkLen}` : 'VI';

    if (st.isMyTurn) {
      ui.badgeTurn.textContent = '🟢 Lượt của bạn';
      ui.badgeTurn.className = 'turn-pill mine';
    } else if (st.isVoting) {
      ui.badgeTurn.textContent = '🗳️ Đang bỏ phiếu';
      ui.badgeTurn.className = 'turn-pill vote';
    } else {
      ui.badgeTurn.textContent = '⏳ Đang chờ lượt';
      ui.badgeTurn.className = 'turn-pill wait';
    }

    ui.linkPreview.textContent = st.link
      ? `Nối: "${st.link}"`
      : 'Chờ từ mở đầu';

    ui.usedCount.textContent = `Đã dùng: ${matchState.matchUsedWords.size} từ${
      matchState.matchBlocksDeadEnds ? ' · Chặn từ cụt' : ''
    }`;

    ui.noteEl.textContent =
      turnState.statusNote || 'Alt+A: Bật/Tắt Tự nối · Alt+S: Gửi ngay · Shift+Click: Chỉ điền';

    const renderKey = [
      st.lang,
      st.link,
      st.isMyTurn ? '1' : '0',
      settings.strategy,
      matchState.shuffleNonce,
      matchState.matchUsedWords.size,
      matchState.rejectedWords.size,
      cands.slice(0, 12).map((c) => c.fullWord).join('|'),
    ].join('::');

    if (renderKey === ui.lastRenderKey) return;
    ui.lastRenderKey = renderKey;

    ui.chipsWrap.innerHTML = '';
    const displayList = cands.slice(0, 12);
    if (displayList.length === 0) {
      const empty = document.createElement('span');
      empty.style.color = '#94a3b8';
      empty.style.fontSize = '11px';
      empty.textContent = st.link ? 'Không có gợi ý khả dụng.' : 'Chưa có từ để nối.';
      ui.chipsWrap.appendChild(empty);
      return;
    }

    for (let i = 0; i < displayList.length; i++) {
      const cand = displayList[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${cand.followUps === 0 ? ' dead' : ''}`;
      chip.title = st.isMyTurn
        ? `Click để gửi "${cand.fullWord}" (Shift+Click để chỉ điền)`
        : `${cand.fullWord} (${cand.followUps} từ nối tiếp)`;

      const wordSpan = document.createElement('span');
      wordSpan.textContent = cand.fullWord;
      const degSpan = document.createElement('span');
      degSpan.className = 'deg';
      degSpan.textContent = cand.followUps === 0 ? '·0!' : `·${cand.followUps}`;

      chip.appendChild(wordSpan);
      chip.appendChild(degSpan);

      chip.addEventListener('click', (ev) => {
        const currentInput = document.querySelector('input.noi-tu-word-input');
        if (!currentInput) return;
        const shouldSubmit = !ev.shiftKey;
        executeCandidateFillOrSend(currentInput, cand, shouldSubmit);
      });

      ui.chipsWrap.appendChild(chip);
    }
  }

  function processGameTick() {
    if (!isNoiTuActivePage()) {
      if (ui.panel) ui.panel.classList.add('hidden');
      return;
    }

    ensureHudMounted();
    const state = detectGameState();
    latestGameState = state;
    handleAutoVote();
    handleTurnAutomation(state);
    const candidates = getTurnCandidates(state);
    latestCandidates = candidates;
    renderHud(state, candidates);
  }

  // Hotkeys: Alt+A (toggle auto_send), Alt+S (send top candidate now), Alt+H (toggle HUD)
  window.addEventListener('keydown', (e) => {
    if (!e.altKey || !isNoiTuActivePage()) return;
    const k = e.key.toLowerCase();
    if (k === 'a') {
      e.preventDefault();
      const nextMode = settings.mode === 'auto_send' ? 'suggest_only' : 'auto_send';
      saveSettings({ mode: nextMode });
      turnState.inputEl = null;
      processGameTick();
    } else if (k === 's') {
      e.preventDefault();
      const state = detectGameState();
      if (state.isMyTurn && state.inputEl) {
        const cands = getTurnCandidates(state);
        if (cands.length > 0) {
          executeCandidateFillOrSend(state.inputEl, cands[0], true);
        }
      }
    } else if (k === 'h') {
      e.preventDefault();
      saveSettings({ hidden: !settings.hidden });
      renderHud();
    }
  });

  // Observe DOM mutations (debounced via rAF) + lightweight 250ms heartbeat
  let rafScheduled = false;
  function scheduleTick() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      processGameTick();
    });
  }

  loadSettings(() => {
    processGameTick();
    if (document.body) {
      const observer = new MutationObserver(scheduleTick);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-refused', 'data-pending', 'data-latest', 'data-urgent', 'disabled', 'lang'],
      });
    }
    setInterval(processGameTick, 250);
  });
})();
