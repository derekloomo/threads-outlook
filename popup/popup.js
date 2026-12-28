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
    colorScheme: 'light',
    theme: 'classic-mail'
  };

  const THREADS_PATTERNS = [
    'https://www.threads.com/*',
    'https://threads.com/*',
    'https://www.threads.net/*',
    'https://threads.net/*'
  ];

  const LEGACY_MAIL_TITLE = 'Inbox - ' + String.fromCharCode(79, 117, 116, 108, 111, 111, 107);
  const isLegacyTabTitle = (title) =>
    String(title || '').trim().toLowerCase() === LEGACY_MAIL_TITLE.toLowerCase();

  const STRINGS = {
    en: {
      appTitle: 'Working with Threads',
      appSubtitle: 'Classic Mail Workspace · Desktop Light',
      appSubtitleDark: 'Classic Mail Workspace · Desktop Dark',
      appSubtitleModern: 'Modern Inbox Workspace · Desktop Light',
      appSubtitleModernDark: 'Modern Inbox Workspace · Desktop Dark',
      langSection: 'Display Language',
      themeSection: 'Workspace Theme',
      themeClassic: 'Classic Mail',
      themeModern: 'Modern Inbox',
      schemeSection: 'Appearance',
      schemeLight: 'Light',
      schemeDark: 'Dark',
      privacySection: 'Privacy & Display',
      blurMedia: 'Blur images & videos by default',
      hoverPeek: 'Reveal blurred media on hover',
      disguiseTab: 'Disguise browser tab title & icon',
      blankReadingOnStart: 'Start with blank reading pane',
      enableBetaFeatures: 'Enable Beta Features (DM, Post, Reply, Drafts)',
      identitySection: 'Mailbox Identity',
      accountEmail: 'Account Email',
      displayName: 'Display Name',
      tabTitle: 'Custom Tab Title',
      shortcutHint: 'Shortcut: Alt+Shift+O',
      shortcutsTitle: 'Keyboard Shortcuts',
      scToggle: 'Toggle workspace overlay',
      scSearch: 'Focus search box',
      scRefresh: 'Refresh current feed',
      scNav: 'Previous / Next message (list & reading)',
      scEsc: 'Clear search / close compose / back to list',
      scSpace: 'Reveal or hide images & videos',
      scLight: 'Previous / Next image in lightbox',
      scReply: 'Reply to selected message',
      scNew: 'Compose new message',
      statusActive: 'Classic Mail active on Threads',
      statusActiveModern: 'Modern Inbox active on Threads',
      statusPaused: 'Overlay paused on Threads',
      statusNoTab: 'Open threads.com to use mailbox view',
      statusNeedRefresh: 'Refresh the Threads tab (F5) to apply',
      badgeCount: (n) => `${n} items`,
      updateAvailable: 'Update v{ver} ready',
      updateApplyBtn: 'Apply update',
      updateApplyingBtn: 'Applying…',
      updateApplied: 'Update applied — please refresh open tabs.',
      updateApplyFailed: 'Could not reload extension. Please restart your browser.'
    },
    'zh-Hant': {
      appTitle: 'Working with Threads',
      appSubtitle: '經典郵件介面 · 桌面淺色模式',
      appSubtitleDark: '經典郵件介面 · 桌面深色模式',
      appSubtitleModern: '現代收件匣介面 · 桌面淺色模式',
      appSubtitleModernDark: '現代收件匣介面 · 桌面深色模式',
      langSection: '顯示語言',
      themeSection: '介面主題',
      themeClassic: '經典郵件',
      themeModern: '現代收件匣',
      schemeSection: '外觀模式',
      schemeLight: '淺色',
      schemeDark: '深色',
      privacySection: '私隱與顯示',
      blurMedia: '預設模糊圖片及影片',
      hoverPeek: '滑鼠懸停時預覽模糊媒體',
      disguiseTab: '偽裝分頁標題及圖示',
      blankReadingOnStart: '啟動時保持閱讀窗空白',
      enableBetaFeatures: '啟用 Beta 功能（私訊、發文、回覆、草稿）',
      identitySection: '信箱身分設定',
      accountEmail: '帳號電郵',
      displayName: '顯示名稱',
      tabTitle: '自訂分頁標題',
      shortcutHint: '快速鍵：Alt+Shift+O',
      shortcutsTitle: '快捷鍵說明',
      scToggle: '全站開關工作區介面',
      scSearch: '聚焦搜尋欄',
      scRefresh: '重新整理目前列表',
      scNav: '上一篇／下一篇（支援列表與閱讀頁）',
      scEsc: '清空搜尋／關閉撰寫視窗／返回列表',
      scSpace: '顯示或隱藏圖片與影片',
      scLight: '燈箱內切換上下張圖片',
      scReply: '回覆目前貼文',
      scNew: '撰寫新貼文',
      statusActive: '經典郵件介面已於 Threads 啟用',
      statusActiveModern: '現代收件匣介面已於 Threads 啟用',
      statusPaused: '已暫停套用信箱介面',
      statusNoTab: '請開啟 threads.com 以使用信箱介面',
      statusNeedRefresh: '請重新整理 Threads 分頁（F5）以套用',
      badgeCount: (n) => `${n} 則項目`,
      updateAvailable: '新版本 v{ver} 已就緒',
      updateApplyBtn: '立即套用',
      updateApplyingBtn: '套用中…',
      updateApplied: '已套用更新，請重新整理已開啟的分頁。',
      updateApplyFailed: '無法自動套用更新，請稍後重開瀏覽器。'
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
    appSubtitle: document.getElementById('app-subtitle') || document.querySelector('.brand-sub'),
    langBtns: Array.from(document.querySelectorAll('.seg-btn[data-lang]')),
    themeBtns: Array.from(document.querySelectorAll('.seg-btn[data-theme-opt]')),
    schemeBtns: Array.from(document.querySelectorAll('.seg-btn[data-scheme]')),
    modernThemeBadge: document.getElementById('modern-theme-badge'),
    shortcutsDetails: document.getElementById('shortcuts-details'),
    shortcutsList: document.getElementById('shortcuts-list'),
    shortcutHint: document.getElementById('shortcut-hint'),
    updateStrip: document.getElementById('update-strip'),
    updateText: document.getElementById('update-text'),
    applyUpdateBtn: document.getElementById('btn-apply-update')
  };

  const SEEN_MODERN_THEME_KEY = 'tco_seen_modern_theme';
  const UPDATE_PENDING_KEY = 'tco_pending_update_version';
  let state = { ...DEFAULT_CONFIG };
  let liveState = { connected: false, needsRefresh: false, itemCount: 0 };
  let seenModernTheme = true;
  let pendingUpdateVersion = '';
  let updateApplying = false;
  let updateApplied = false;
  let updateFailed = false;
  let textTimer = null;

  function compareVersions(a, b) {
    const parse = (raw) => {
      const clean = String(raw || '').trim().replace(/^v/i, '').replace(/\s*\(.*\)\s*$/, '').trim();
      const dashIdx = clean.indexOf('-');
      const mainStr = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean;
      const preStr = dashIdx >= 0 ? clean.slice(dashIdx + 1) : '';
      const nums = mainStr ? mainStr.split('.').map((p) => {
        const n = parseInt(p, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      }) : [0];
      return { nums, pre: preStr };
    };
    const pa = parse(a);
    const pb = parse(b);
    const len = Math.max(pa.nums.length, pb.nums.length);
    for (let i = 0; i < len; i++) {
      const na = pa.nums[i] || 0;
      const nb = pb.nums[i] || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    if (!pa.pre && !pb.pre) return 0;
    if (pa.pre && !pb.pre) return -1;
    if (!pa.pre && pb.pre) return 1;
    const devA = pa.pre.match(/^(?:dev|alpha|beta|rc)\.(\d+)$/i);
    const devB = pb.pre.match(/^(?:dev|alpha|beta|rc)\.(\d+)$/i);
    if (devA && devB) {
      const na = parseInt(devA[1], 10);
      const nb = parseInt(devB[1], 10);
      if (na !== nb) return na > nb ? 1 : -1;
      return 0;
    }
    if (pa.pre === pb.pre) return 0;
    return pa.pre > pb.pre ? 1 : -1;
  }

  function renderUpdateStrip() {
    if (!els.updateStrip || !els.updateText || !els.applyUpdateBtn) return;
    const t = langPack();
    if (!pendingUpdateVersion && !updateApplied) {
      els.updateStrip.hidden = true;
      return;
    }
    els.updateStrip.hidden = false;
    if (updateApplied) {
      els.updateText.textContent = t.updateApplied;
      els.applyUpdateBtn.hidden = true;
      return;
    }
    els.updateText.textContent = updateFailed
      ? t.updateApplyFailed
      : t.updateAvailable.replace('{ver}', pendingUpdateVersion);
    els.applyUpdateBtn.hidden = false;
    els.applyUpdateBtn.disabled = updateApplying;
    els.applyUpdateBtn.textContent = updateApplying ? t.updateApplyingBtn : t.updateApplyBtn;
  }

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
    return mode === 'dark' ? 'dark' : 'light';
  }

  function applySubtitle() {
    if (!els.appSubtitle) return;
    const t = langPack();
    const activeTheme = state.theme === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';
    const resolved = resolveColorScheme(state.colorScheme);
    if (activeTheme === 'modern-inbox') {
      els.appSubtitle.textContent = resolved === 'dark' ? t.appSubtitleModernDark : t.appSubtitleModern;
    } else {
      els.appSubtitle.textContent = resolved === 'dark' ? t.appSubtitleDark : t.appSubtitle;
    }
  }

  function applyColorScheme() {
    const resolved = resolveColorScheme(state.colorScheme);
    document.documentElement.dataset.colorScheme = resolved;
    applySubtitle();
    els.schemeBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.scheme === resolved);
    });
  }

  function syncModernThemeBadge() {
    if (!els.modernThemeBadge) return;
    const activeTheme = state.theme === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';
    els.modernThemeBadge.hidden = !(activeTheme !== 'modern-inbox' && !seenModernTheme);
  }

  function renderShortcuts() {
    if (!els.shortcutsList) return;
    const t = langPack();
    const rows = [
      { desc: t.scToggle, keys: ['Alt', 'Shift', 'O'], sep: '+' },
      { desc: t.scSearch, keys: ['/'], sep: '' },
      { desc: t.scRefresh, keys: ['Shift', 'R'], sep: '+' },
      { desc: t.scNav, keys: ['J', 'K', '↓', '↑'], sep: '/' },
      { desc: t.scEsc, keys: ['Esc'], sep: '' },
      { desc: t.scSpace, keys: ['Space'], sep: '' },
      { desc: t.scLight, keys: ['←', '→'], sep: '/' }
    ];
    if (state.enableBetaFeatures) {
      rows.push(
        { desc: t.scReply, keys: ['R'], sep: '' },
        { desc: t.scNew, keys: ['N'], sep: '' }
      );
    }
    els.shortcutsList.textContent = '';
    for (const item of rows) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      const desc = document.createElement('span');
      desc.className = 'shortcut-desc';
      desc.textContent = item.desc;
      const keys = document.createElement('span');
      keys.className = 'shortcut-keys';
      item.keys.forEach((k, idx) => {
        if (idx > 0 && item.sep) {
          const sepEl = document.createElement('span');
          sepEl.textContent = item.sep;
          keys.appendChild(sepEl);
        }
        const kbd = document.createElement('kbd');
        kbd.className = 'kbd';
        kbd.textContent = k;
        keys.appendChild(kbd);
      });
      row.appendChild(desc);
      row.appendChild(keys);
      els.shortcutsList.appendChild(row);
    }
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

    const activeTheme = state.theme === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';

    els.langBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.lang === state.uiLang);
    });
    els.themeBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.themeOpt === activeTheme);
    });

    syncModernThemeBadge();
    renderShortcuts();
    applyColorScheme();
    renderStatus();
    renderUpdateStrip();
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
    const activeTheme = state.theme === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';
    els.statusText.textContent = activeTheme === 'modern-inbox' ? t.statusActiveModern : t.statusActive;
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
    els.beta?.addEventListener('change', () => {
      broadcastPatch({ enableBetaFeatures: els.beta.checked })
        .then(() => renderShortcuts())
        .catch((err) => console.warn('[TCO popup]', err));
    });

    const openShortcutsCard = () => {
      if (!els.shortcutsDetails) return;
      els.shortcutsDetails.open = true;
      els.shortcutsDetails.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    };
    els.shortcutHint?.addEventListener('click', openShortcutsCard);
    els.shortcutHint?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openShortcutsCard();
      }
    });

    els.langBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.lang === 'zh-Hant' ? 'zh-Hant' : 'en';
        if (nextLang === state.uiLang) return;
        broadcastPatch({ uiLang: nextLang })
          .then(() => applyLocalization())
          .catch((err) => console.warn('[TCO popup]', err));
      });
    });

    els.themeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTheme = btn.dataset.themeOpt === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';
        const curTheme = state.theme === 'modern-inbox' ? 'modern-inbox' : 'classic-mail';
        if (nextTheme === 'modern-inbox' && !seenModernTheme) {
          seenModernTheme = true;
          syncModernThemeBadge();
          try {
            chrome.storage.local?.set?.({ [SEEN_MODERN_THEME_KEY]: true });
          } catch (_) {}
        }
        if (nextTheme === curTheme) return;
        broadcastPatch({ theme: nextTheme })
          .then(() => applyLocalization())
          .catch((err) => console.warn('[TCO popup]', err));
      });
    });

    els.schemeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextScheme = btn.dataset.scheme === 'dark' ? 'dark' : 'light';
        if (nextScheme === state.colorScheme) return;
        broadcastPatch({ colorScheme: nextScheme })
          .then(() => applyColorScheme())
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

    els.applyUpdateBtn?.addEventListener('click', async () => {
      if (updateApplying || updateApplied) return;
      updateApplying = true;
      updateFailed = false;
      renderUpdateStrip();
      try {
        const res = await chrome.runtime.sendMessage({ type: 'TCO_APPLY_UPDATE' });
        if (res?.ok) {
          updateApplied = true;
        } else {
          updateFailed = true;
        }
      } catch (_) {
        updateFailed = true;
      } finally {
        updateApplying = false;
        renderUpdateStrip();
      }
    });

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
    try {
      const localSaved = await chrome.storage.local?.get?.([SEEN_MODERN_THEME_KEY, UPDATE_PENDING_KEY]);
      seenModernTheme = Boolean(localSaved?.[SEEN_MODERN_THEME_KEY]);
      const rawPending = String(localSaved?.[UPDATE_PENDING_KEY] || '').trim();
      const curVer = String(manifest?.version || '').trim();
      pendingUpdateVersion = (rawPending && (!curVer || compareVersions(rawPending, curVer) > 0)) ? rawPending : '';
    } catch (_) {
      seenModernTheme = true;
      pendingUpdateVersion = '';
    }
    if (isLegacyTabTitle(state.tabTitle)) {
      state.tabTitle = DEFAULT_CONFIG.tabTitle;
      try {
        await chrome.storage.sync.set({ tabTitle: DEFAULT_CONFIG.tabTitle });
      } catch (err) {
        console.warn('[TCO popup]', err);
      }
    }
    syncInputs();
    applyLocalization();
    bindEvents();
    await probeActiveTab();
  }

  init().catch((err) => console.warn('[TCO popup]', err));
})();
