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
      shortcutHint: 'Shortcut: Alt+Shift+O',
      statusActive: 'Classic Outlook active on Threads',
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
      shortcutHint: '快速鍵：Alt+Shift+O',
      statusActive: '傳統版 Outlook 已於 Threads 啟用',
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
    statusStrip: document.getElementById('status-strip'),
    statusText: document.getElementById('status-text'),
    statusBadge: document.getElementById('status-badge'),
    versionTag: document.getElementById('version-tag'),
    langBtns: Array.from(document.querySelectorAll('.seg-btn[data-lang]'))
  };

  let state = { ...DEFAULT_CONFIG };
  let liveState = { connected: false, itemCount: 0 };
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
    els.statusStrip.classList.remove('is-active');

    if (!liveState.connected) {
      els.statusText.textContent = t.statusNoTab;
      els.statusBadge.textContent = '';
      return;
    }

    if (!state.enabled) {
      els.statusText.textContent = t.statusPaused;
      els.statusBadge.textContent = '';
      return;
    }

    els.statusStrip.classList.add('is-active');
    els.statusText.textContent = t.statusActive;
    els.statusBadge.textContent = liveState.itemCount > 0 ? t.badgeCount(liveState.itemCount) : '';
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
    try {
      await chrome.storage.sync.set(patch);
      const tabs = await chrome.tabs.query({ url: THREADS_PATTERNS });
      await Promise.all(
        tabs.map((tab) =>
          tab.id
            ? chrome.tabs.sendMessage(tab.id, { type: 'TCO_PATCH_CONFIG', patch }).catch(() => {})
            : Promise.resolve()
        )
      );
    } catch (err) {
      console.warn('[TCO popup]', err);
    }
  }

  async function probeActiveTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const isThreads =
        tab?.id &&
        typeof tab.url === 'string' &&
        /^https:\/\/(www\.)?threads\.(com|net)\//i.test(tab.url);

      if (!isThreads) {
        liveState = { connected: false, itemCount: 0 };
        renderStatus();
        return;
      }

      const res = await chrome.tabs.sendMessage(tab.id, { type: 'TCO_GET_STATE' });
      if (res) {
        if (typeof res.enabled === 'boolean') {
          state.enabled = res.enabled;
          els.enabled.checked = res.enabled;
        }
        liveState = {
          connected: true,
          itemCount: Number(res.itemCount) || 0
        };
      }
    } catch (err) {
      console.warn('[TCO popup]', err);
      liveState = { connected: false, itemCount: 0 };
    }
    renderStatus();
  }

  function bindEvents() {
    els.enabled.addEventListener('change', () => {
      broadcastPatch({ enabled: els.enabled.checked })
        .then(() => renderStatus())
        .catch((err) => console.warn('[TCO popup]', err));
    });

    els.blur.addEventListener('change', () =>
      broadcastPatch({ blurMedia: els.blur.checked }).catch((err) => console.warn('[TCO popup]', err))
    );
    els.peek.addEventListener('change', () =>
      broadcastPatch({ hoverPeek: els.peek.checked }).catch((err) => console.warn('[TCO popup]', err))
    );
    els.ext.addEventListener('change', () =>
      broadcastPatch({ externalPrefix: els.ext.checked }).catch((err) => console.warn('[TCO popup]', err))
    );
    els.tab.addEventListener('change', () =>
      broadcastPatch({ disguiseTab: els.tab.checked }).catch((err) => console.warn('[TCO popup]', err))
    );

    els.langBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.lang === 'zh-Hant' ? 'zh-Hant' : 'en';
        if (nextLang === state.uiLang) return;
        broadcastPatch({ uiLang: nextLang })
          .then(() => applyLocalization())
          .catch((err) => console.warn('[TCO popup]', err));
      });
    });

    const bindText = (input, key, fallback) => {
      input.addEventListener('input', () => {
        clearTimeout(textTimer);
        textTimer = setTimeout(() => {
          const val = input.value.trim() || fallback;
          broadcastPatch({ [key]: val }).catch((err) => console.warn('[TCO popup]', err));
        }, 220);
      });
    };

    bindText(els.email, 'accountEmail', DEFAULT_CONFIG.accountEmail);
    bindText(els.name, 'displayName', DEFAULT_CONFIG.displayName);
    bindText(els.title, 'tabTitle', DEFAULT_CONFIG.tabTitle);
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

  init().catch((err) => console.warn('[TCO popup]', err));
})();
