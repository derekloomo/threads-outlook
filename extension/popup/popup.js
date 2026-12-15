(() => {
  'use strict';

  const DEFAULT_CONFIG = {
    enabled: true,
    blurMedia: true,
    hoverPeek: true,
    externalPrefix: true,
    disguiseTab: true,
    accountEmail: 'work@company.com',
    displayName: 'Current User',
    tabTitle: 'Inbox - Outlook',
    uiLang: 'en'
  };

  const THREADS_PATTERNS = [
    'https://www.threads.com/*',
    'https://threads.com/*',
    'https://www.threads.net/*',
    'https://threads.net/*'
  ];

  const STRINGS = {
    en: {
      appTitle: 'Threads Classic Outlook',
      appSubtitle: 'Microsoft 365 Desktop · Win11 Fluent',
      langSection: 'Display Language',
      privacySection: 'Privacy & Display',
      blurMedia: 'Blur images & videos by default',
      hoverPeek: 'Reveal blurred media on hover',
      externalPrefix: 'Prefix subjects with [EXT]',
      disguiseTab: 'Disguise browser tab title & icon',
      identitySection: 'Mailbox Identity',
      accountEmail: 'Account Email',
      displayName: 'Display Name',
      tabTitle: 'Custom Tab Title',
      workModeBtn: 'Switch to Work View (Esc)',
      workModeExit: 'Return to Threads Inbox (Esc)',
      shortcutHint: 'Shortcut: Alt+Shift+O',
      statusActive: 'Classic Outlook active on Threads',
      statusWork: 'Work Offline (Boss Key active)',
      statusPaused: 'Overlay paused on Threads',
      statusNoTab: 'Open threads.com to use mailbox view',
      badgeCount: (n) => `${n} items`
    },
    'zh-Hant': {
      appTitle: 'Threads 傳統版 Outlook',
      appSubtitle: 'Microsoft 365 桌面版 · Win11 Fluent',
      langSection: '顯示語言',
      privacySection: '私隱與顯示',
      blurMedia: '預設模糊圖片及影片',
      hoverPeek: '滑鼠懸停時預覽模糊媒體',
      externalPrefix: '主旨加上 [EXT] 前綴',
      disguiseTab: '偽裝分頁標題及圖示',
      identitySection: '信箱身分設定',
      accountEmail: '帳號電郵',
      displayName: '顯示名稱',
      tabTitle: '自訂分頁標題',
      workModeBtn: '切換至離線工作模式 (Esc)',
      workModeExit: '返回 Threads 收件匣 (Esc)',
      shortcutHint: '快速鍵：Alt+Shift+O',
      statusActive: '傳統版 Outlook 已於 Threads 啟用',
      statusWork: '離線工作中（老闆鍵已啟用）',
      statusPaused: '已暫停套用信箱介面',
      statusNoTab: '請開啟 threads.com 以使用信箱介面',
      badgeCount: (n) => `${n} 則項目`
    }
  };

  const els = {
    enabled: document.getElementById('opt-enabled'),
    blur: document.getElementById('opt-blur'),
    peek: document.getElementById('opt-peek'),
    ext: document.getElementById('opt-ext'),
    tab: document.getElementById('opt-tab'),
    email: document.getElementById('opt-email'),
    name: document.getElementById('opt-name'),
    title: document.getElementById('opt-title'),
    workBtn: document.getElementById('btn-work-mode'),
    statusStrip: document.getElementById('status-strip'),
    statusText: document.getElementById('status-text'),
    statusBadge: document.getElementById('status-badge'),
    versionTag: document.getElementById('version-tag'),
    langBtns: Array.from(document.querySelectorAll('.seg-btn[data-lang]'))
  };

  let state = { ...DEFAULT_CONFIG };
  let activeTabId = null;
  let liveState = { connected: false, workMode: false, itemCount: 0 };
  let textTimer = null;

  const langPack = () => STRINGS[state.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en'];

  function applyLocalization() {
    const t = langPack();
    document.documentElement.lang = state.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && typeof t[key] === 'string') {
        el.textContent = t[key];
      }
    });

    els.langBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.lang === state.uiLang);
    });

    renderStatus();
  }

  function renderStatus() {
    const t = langPack();
    els.statusStrip.classList.remove('is-active', 'is-work');
    els.workBtn.classList.remove('is-work');

    if (!liveState.connected) {
      els.statusText.textContent = t.statusNoTab;
      els.statusBadge.textContent = '';
      els.workBtn.disabled = true;
      els.workBtn.textContent = t.workModeBtn;
      return;
    }

    els.workBtn.disabled = false;

    if (!state.enabled) {
      els.statusText.textContent = t.statusPaused;
      els.statusBadge.textContent = '';
      els.workBtn.textContent = t.workModeBtn;
      return;
    }

    if (liveState.workMode) {
      els.statusStrip.classList.add('is-work');
      els.statusText.textContent = t.statusWork;
      els.statusBadge.textContent = '';
      els.workBtn.classList.add('is-work');
      els.workBtn.textContent = t.workModeExit;
      return;
    }

    els.statusStrip.classList.add('is-active');
    els.statusText.textContent = t.statusActive;
    els.statusBadge.textContent = liveState.itemCount > 0 ? t.badgeCount(liveState.itemCount) : '';
    els.workBtn.textContent = t.workModeBtn;
  }

  function syncInputs() {
    els.enabled.checked = Boolean(state.enabled);
    els.blur.checked = Boolean(state.blurMedia);
    els.peek.checked = Boolean(state.hoverPeek);
    els.ext.checked = Boolean(state.externalPrefix);
    els.tab.checked = Boolean(state.disguiseTab);
    els.email.value = state.accountEmail || '';
    els.name.value = state.displayName || '';
    els.title.value = state.tabTitle || '';
  }

  async function broadcastPatch(patch) {
    state = { ...state, ...patch };
    await chrome.storage.sync.set(patch);
    const tabs = await chrome.tabs.query({ url: THREADS_PATTERNS });
    await Promise.all(
      tabs.map((tab) =>
        tab.id
          ? chrome.tabs.sendMessage(tab.id, { type: 'TCO_PATCH_CONFIG', patch }).catch(() => {})
          : Promise.resolve()
      )
    );
  }

  async function probeActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const isThreads =
      tab?.id &&
      typeof tab.url === 'string' &&
      /^https:\/\/(www\.)?threads\.(com|net)\//i.test(tab.url);

    if (!isThreads) {
      activeTabId = null;
      liveState = { connected: false, workMode: false, itemCount: 0 };
      renderStatus();
      return;
    }

    activeTabId = tab.id;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'TCO_GET_STATE' });
      if (res) {
        liveState = {
          connected: true,
          workMode: Boolean(res.workMode),
          itemCount: Number(res.itemCount) || 0
        };
      }
    } catch (_) {
      liveState = { connected: false, workMode: false, itemCount: 0 };
    }
    renderStatus();
  }

  function bindEvents() {
    els.enabled.addEventListener('change', async () => {
      await broadcastPatch({ enabled: els.enabled.checked });
      renderStatus();
    });

    els.blur.addEventListener('change', () => broadcastPatch({ blurMedia: els.blur.checked }));
    els.peek.addEventListener('change', () => broadcastPatch({ hoverPeek: els.peek.checked }));
    els.ext.addEventListener('change', () => broadcastPatch({ externalPrefix: els.ext.checked }));
    els.tab.addEventListener('change', () => broadcastPatch({ disguiseTab: els.tab.checked }));

    els.langBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextLang = btn.dataset.lang === 'zh-Hant' ? 'zh-Hant' : 'en';
        if (nextLang === state.uiLang) return;
        await broadcastPatch({ uiLang: nextLang });
        applyLocalization();
      });
    });

    const bindText = (input, key, fallback) => {
      input.addEventListener('input', () => {
        clearTimeout(textTimer);
        textTimer = setTimeout(() => {
          const val = input.value.trim() || fallback;
          broadcastPatch({ [key]: val });
        }, 220);
      });
    };

    bindText(els.email, 'accountEmail', DEFAULT_CONFIG.accountEmail);
    bindText(els.name, 'displayName', DEFAULT_CONFIG.displayName);
    bindText(els.title, 'tabTitle', DEFAULT_CONFIG.tabTitle);

    els.workBtn.addEventListener('click', async () => {
      if (!activeTabId) return;
      try {
        const res = await chrome.tabs.sendMessage(activeTabId, { type: 'TCO_TOGGLE_WORK_VIEW' });
        if (res) {
          if (!state.enabled) {
            state.enabled = true;
            els.enabled.checked = true;
          }
          liveState.workMode = Boolean(res.workMode);
          renderStatus();
        }
      } catch (_) {
        await probeActiveTab();
      }
    });
  }

  async function init() {
    const manifest = chrome.runtime.getManifest();
    if (manifest?.version) {
      els.versionTag.textContent = `v${manifest.version}`;
    }

    const saved = await chrome.storage.sync.get(Object.keys(DEFAULT_CONFIG));
    state = { ...DEFAULT_CONFIG, ...(saved || {}) };
    syncInputs();
    applyLocalization();
    bindEvents();
    await probeActiveTab();
  }

  init();
})();
