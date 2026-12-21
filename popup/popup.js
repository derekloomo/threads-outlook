(() => {
  'use strict';

  const DEFAULT_CONFIG = {
    enabled: true,
    blurMedia: true,
    hoverPeek: true,
    disguiseTab: true,
    blankReadingOnStart: true,
    enableBetaFeatures: false,
    accountEmail: 'work@company.com',
    displayName: 'Current User',
    tabTitle: 'Inbox - Mail',
    uiLang: 'en',
    colorScheme: 'light'
  };

  const THREADS_PATTERNS = [
    'https://www.threads.com/*',
    'https://threads.com/*',
    'https://www.threads.net/*',
    'https://threads.net/*'
  ];

  const STRINGS = {
    en: {
      appTitle: 'Working with Threads',
      appSubtitle: 'Classic Mail Workspace · Desktop Light',
      appSubtitleDark: 'Classic Mail Workspace · Desktop Dark',
      langSection: 'Display Language',
      schemeSection: 'Appearance',
      schemeLight: 'Light',
      schemeDark: 'Dark',
      schemeSystem: 'System',
      privacySection: 'Privacy & Display',
      blurMedia: 'Blur images & videos by default',
      hoverPeek: 'Reveal blurred media on hover',
      disguiseTab: 'Disguise browser tab title & icon',
      blankReadingOnStart: 'Start with blank reading pane',
      enableBetaFeatures: 'Enable Direct Messages (Beta)',
      identitySection: 'Mailbox Identity',
      accountEmail: 'Account Email',
      displayName: 'Display Name',
      tabTitle: 'Custom Tab Title',
      shortcutHint: 'Shortcut: Alt+Shift+O',
      statusActive: 'Classic Mail active on Threads',
      statusPaused: 'Overlay paused on Threads',
      statusNoTab: 'Open threads.com to use mailbox view',
      statusNeedRefresh: 'Refresh the Threads tab (F5) to apply',
      badgeCount: (n) => `${n} items`
    },
    'zh-Hant': {
      appTitle: 'Working with Threads',
      appSubtitle: '經典郵件介面 · 桌面淺色模式',
      appSubtitleDark: '經典郵件介面 · 桌面深色模式',
      langSection: '顯示語言',
      schemeSection: '外觀主題',
      schemeLight: '淺色',
      schemeDark: '深色',
      schemeSystem: '跟隨系統',
      privacySection: '私隱與顯示',
      blurMedia: '預設模糊圖片及影片',
      hoverPeek: '滑鼠懸停時預覽模糊媒體',
      disguiseTab: '偽裝分頁標題及圖示',
      blankReadingOnStart: '啟動時保持閱讀窗空白',
      enableBetaFeatures: '啟用私訊 DM（Beta 實驗功能）',
      identitySection: '信箱身分設定',
      accountEmail: '帳號電郵',
      displayName: '顯示名稱',
      tabTitle: '自訂分頁標題',
      shortcutHint: '快速鍵：Alt+Shift+O',
      statusActive: '經典郵件介面已於 Threads 啟用',
      statusPaused: '已暫停套用信箱介面',
      statusNoTab: '請開啟 threads.com 以使用信箱介面',
      statusNeedRefresh: '請重新整理 Threads 分頁（F5）以套用',
      badgeCount: (n) => `${n} 則項目`
    }
  };

  const els = {
    enabled: document.getElementById('opt-enabled'),
    blur: document.getElementById('opt-blur'),
    peek: document.getElementById('opt-peek'),
    tab: document.getElementById('opt-tab'),
    blank: document.getElementById('opt-blank'),
    beta: document.getElementById('opt-beta'),
    email: document.getElementById('opt-email'),
    name: document.getElementById('opt-name'),
    title: document.getElementById('opt-title'),
    statusStrip: document.getElementById('status-strip'),
    statusText: document.getElementById('status-text'),
    statusBadge: document.getElementById('status-badge'),
    versionTag: document.getElementById('version-tag'),
    appSubtitle: document.querySelector('.brand-sub'),
    langBtns: Array.from(document.querySelectorAll('.seg-btn[data-lang]')),
    schemeBtns: Array.from(document.querySelectorAll('.seg-btn[data-scheme]'))
  };

  let state = { ...DEFAULT_CONFIG };
  let liveState = { connected: false, needsRefresh: false, itemCount: 0 };
  let textTimer = null;

  const THREADS_URL_RE = /^https:\/\/(www\.)?threads\.(com|net)(\/|$)/i;
  const isThreadsTab = (tab) => Boolean(tab?.id && typeof tab.url === 'string' && THREADS_URL_RE.test(tab.url));
  const isDisconnectedError = (err) =>
    /Receiving end does not exist|Could not establish connection|message port closed/i.test(
      String(err?.message || err || '')
    );

  async function safeSendTabMessage(tab, msg) {
    if (!isThreadsTab(tab)) {
      return { ok: false, disconnected: false, data: null };
    }
    try {
      const data = await chrome.tabs.sendMessage(tab.id, msg);
      return { ok: true, disconnected: false, data: data ?? null };
    } catch (err) {
      if (isDisconnectedError(err)) {
        return { ok: false, disconnected: true, data: null };
      }
      console.warn('[TCO popup]', err);
      return { ok: false, disconnected: false, data: null };
    }
  }

  const langPack = () => STRINGS[state.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en'];

  function resolveColorScheme(mode) {
    const m = String(mode || 'light').trim().toLowerCase();
    if (m === 'dark') return 'dark';
    if (m === 'system') {
      try {
        return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches
          ? 'dark'
          : 'light';
      } catch (_) {
        return 'light';
      }
    }
    return 'light';
  }

  function applyColorScheme() {
    const rawMode = String(state.colorScheme || 'light').trim().toLowerCase();
    const mode = rawMode === 'dark' || rawMode === 'system' ? rawMode : 'light';
    const resolved = resolveColorScheme(mode);
    document.documentElement.dataset.colorScheme = resolved;
    const t = langPack();
    if (els.appSubtitle) {
      els.appSubtitle.textContent = resolved === 'dark' ? t.appSubtitleDark : t.appSubtitle;
    }
    els.schemeBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.scheme === mode);
    });
  }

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

    applyColorScheme();
    renderStatus();
  }

  function renderStatus() {
    const t = langPack();
    els.statusStrip.classList.remove('is-active');

    if (liveState.needsRefresh) {
      els.statusText.textContent = t.statusNeedRefresh;
      els.statusBadge.textContent = '';
      return;
    }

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
    els.tab.checked = Boolean(state.disguiseTab);
    if (els.blank) els.blank.checked = state.blankReadingOnStart !== false;
    if (els.beta) els.beta.checked = Boolean(state.enableBetaFeatures);
    els.email.value = state.accountEmail || '';
    els.name.value = state.displayName || '';
    els.title.value = state.tabTitle || '';
  }

  async function broadcastPatch(patch) {
    state = { ...state, ...patch };
    try {
      await chrome.storage.sync.set(patch);
    } catch (err) {
      console.warn('[TCO popup]', err);
    }
    try {
      const tabs = await chrome.tabs.query({ url: THREADS_PATTERNS });
      await Promise.all(
        tabs.map((tab) => safeSendTabMessage(tab, { type: 'TCO_PATCH_CONFIG', patch }))
      );
    } catch (err) {
      console.warn('[TCO popup]', err);
    }
  }

  async function probeActiveTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!isThreadsTab(tab)) {
        liveState = { connected: false, needsRefresh: false, itemCount: 0 };
        renderStatus();
        return;
      }

      const res = await safeSendTabMessage(tab, { type: 'TCO_GET_STATE' });
      if (res.ok && res.data) {
        if (typeof res.data.enabled === 'boolean') {
          state.enabled = res.data.enabled;
          els.enabled.checked = res.data.enabled;
        }
        liveState = {
          connected: true,
          needsRefresh: false,
          itemCount: Number(res.data.itemCount) || 0
        };
      } else if (res.disconnected) {
        liveState = { connected: false, needsRefresh: true, itemCount: 0 };
      } else {
        liveState = { connected: false, needsRefresh: false, itemCount: 0 };
      }
    } catch (err) {
      console.warn('[TCO popup]', err);
      liveState = { connected: false, needsRefresh: false, itemCount: 0 };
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
    els.tab.addEventListener('change', () =>
      broadcastPatch({ disguiseTab: els.tab.checked }).catch((err) => console.warn('[TCO popup]', err))
    );
    els.blank?.addEventListener('change', () =>
      broadcastPatch({ blankReadingOnStart: els.blank.checked }).catch((err) => console.warn('[TCO popup]', err))
    );
    els.beta?.addEventListener('change', () =>
      broadcastPatch({ enableBetaFeatures: els.beta.checked }).catch((err) => console.warn('[TCO popup]', err))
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

    els.schemeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = String(btn.dataset.scheme || 'light').trim().toLowerCase();
        const nextScheme = raw === 'dark' || raw === 'system' ? raw : 'light';
        if (nextScheme === state.colorScheme) return;
        broadcastPatch({ colorScheme: nextScheme })
          .then(() => applyColorScheme())
          .catch((err) => console.warn('[TCO popup]', err));
      });
    });

    try {
      const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
      const onChange = () => {
        if (String(state.colorScheme || 'light').trim().toLowerCase() === 'system') {
          applyColorScheme();
        }
      };
      if (mql?.addEventListener) mql.addEventListener('change', onChange);
      else if (mql?.addListener) mql.addListener(onChange);
    } catch (_) {}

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
    const manifest = chrome.runtime?.getManifest?.();
    const displayVer = manifest?.version_name || manifest?.version || '';
    if (displayVer && els.versionTag) {
      els.versionTag.textContent = `v${displayVer}`;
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
