// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
(function initPopup() {
  'use strict';

  const STORAGE_KEY = 'dautriAutoSettings';
  const DEFAULT_SETTINGS = {
    mode: 'auto_send',
    strategy: 'safe',
    delayMs: 650,
    randomJitter: true,
    humanTyping: true,
    autoRetry: true,
    autoVote: 'off',
    minimized: false,
    hidden: false,
    hudPos: null,
  };

  let current = { ...DEFAULT_SETTINGS };

  const modeBtns = Array.from(document.querySelectorAll('#mode-seg .seg-btn'));
  const strategySelect = document.getElementById('strategy-select');
  const delayRange = document.getElementById('delay-range');
  const delayVal = document.getElementById('delay-val');
  const randomJitterCb = document.getElementById('random-jitter-cb');
  const humanTypingCb = document.getElementById('human-typing-cb');
  const autoRetryCb = document.getElementById('auto-retry-cb');
  const autoVoteSelect = document.getElementById('auto-vote-select');
  const showHudBtn = document.getElementById('show-hud-btn');
  const resetBtn = document.getElementById('reset-btn');

  function render() {
    modeBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === current.mode);
    });
    strategySelect.value = current.strategy;
    delayRange.value = String(current.delayMs);
    delayVal.textContent = `${current.delayMs} ms`;
    randomJitterCb.checked = Boolean(current.randomJitter);
    humanTypingCb.checked = Boolean(current.humanTyping);
    autoRetryCb.checked = Boolean(current.autoRetry);
    autoVoteSelect.value = current.autoVote || 'off';
  }

  function updateSettings(patch) {
    current = { ...current, ...patch };
    render();
    if (chrome?.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEY]: current });
    }
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => updateSettings({ mode: btn.dataset.mode }));
  });
  strategySelect.addEventListener('change', (e) => updateSettings({ strategy: e.target.value }));
  delayRange.addEventListener('input', (e) =>
    updateSettings({ delayMs: Number(e.target.value) || 0 })
  );
  randomJitterCb.addEventListener('change', (e) =>
    updateSettings({ randomJitter: e.target.checked })
  );
  humanTypingCb.addEventListener('change', (e) =>
    updateSettings({ humanTyping: e.target.checked })
  );
  autoRetryCb.addEventListener('change', (e) =>
    updateSettings({ autoRetry: e.target.checked })
  );
  autoVoteSelect.addEventListener('change', (e) =>
    updateSettings({ autoVote: e.target.value })
  );
  showHudBtn.addEventListener('click', () =>
    updateSettings({ hidden: false, minimized: false })
  );
  resetBtn.addEventListener('click', () =>
    updateSettings({ ...DEFAULT_SETTINGS, hudPos: current.hudPos })
  );

  if (chrome?.storage?.local) {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      if (res && res[STORAGE_KEY]) {
        current = { ...DEFAULT_SETTINGS, ...res[STORAGE_KEY] };
      }
      render();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE_KEY]) {
        current = { ...DEFAULT_SETTINGS, ...(changes[STORAGE_KEY].newValue || {}) };
        render();
      }
    });
  } else {
    render();
  }
})();
