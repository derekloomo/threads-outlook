(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FAVICON_URI =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='9' y='5' width='20' height='22' rx='2' fill='%2328a8ea'/%3E%3Cpath d='M9 11l10 7 10-7v14a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V11z' fill='%231490df'/%3E%3Crect x='2' y='7' width='18' height='18' rx='2.5' fill='%230f6cbd'/%3E%3Ccircle cx='11' cy='16' r='4.8' fill='none' stroke='%23ffffff' stroke-width='2.6'/%3E%3C/svg%3E";
  const MODERN_FAVICON_URI =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='2' y='6' width='28' height='20' rx='3.8' fill='%23ffffff'/%3E%3Cpath d='M2 9.8A3.8 3.8 0 0 1 5.8 6H8v20H5.8A3.8 3.8 0 0 1 2 22.2V9.8z' fill='%234285f4'/%3E%3Cpath d='M24 6h2.2A3.8 3.8 0 0 1 30 9.8v12.4a3.8 3.8 0 0 1-3.8 3.8H24V6z' fill='%2334a853'/%3E%3Cpath d='M5.8 6H16v11.2L3.5 9A3.8 3.8 0 0 1 5.8 6z' fill='%23ea4335'/%3E%3Cpath d='M26.2 6H16v11.2L28.5 9A3.8 3.8 0 0 0 26.2 6z' fill='%23fbbc04'/%3E%3C/svg%3E";
  const activeFaviconUri = () => (config.theme === 'modern-inbox' ? MODERN_FAVICON_URI : FAVICON_URI);
  const STOCK_TITLES = new Set(['Inbox - Mail', '收件匣 - 郵件', '郵件 - 收件匣']);
  const LEGACY_MAIL_TITLE = 'Inbox - ' + String.fromCharCode(79, 117, 116, 108, 111, 111, 107);
  const isLegacyTabTitle = (title) =>
    String(title || '').trim().toLowerCase() === LEGACY_MAIL_TITLE.toLowerCase();
  const migrateLegacyTabTitle = (title) =>
    isLegacyTabTitle(title) ? TCO.DEFAULT_CONFIG.tabTitle : title;
  const isDefaultTabTitle = (raw) => {
    const trimmed = String(raw || '').trim();
    return !trimmed || STOCK_TITLES.has(trimmed) || isLegacyTabTitle(trimmed);
  };
  const SCHEME_CACHE_KEY = 'tco-color-scheme';
  const UNREAD_PREFIX_RE = /^\(\d+\+?\)\s*/;
  const UPDATE_PENDING_KEY = TCO.UPDATE_PENDING_KEY || 'tco_pending_update_version';
  const CONTEXT_INVALIDATED_RE = /extension context invalidated|cannot read properties of undefined.*(sendMessage|getURL|storage)/i;
  const hadChromeRuntime = typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string' && chrome.runtime.id.length > 0;

  let config = { ...TCO.DEFAULT_CONFIG };
  let view = null;
  let bodyObs = null;
  let headObs = null;
  let pollTimer = null;
  let hrefTimer = null;
  let visibilityBound = false;
  let globalErrBound = false;
  let contextInvalidated = false;
  let pendingUpdateVersion = '';
  let dismissedPendingVersion = '';
  let staleDismissed = false;
  let applyingUpdate = false;
  let sliceUnsubs = [];
  let sliceFlushTimer = null;
  const dirtySlices = new Set();
  const pendingSyncTimers = new Set();
  let origTitle = document.title;
  let lastAppliedBaseTitle = '';
  let origIcons = [];
  let lastHref = location.href;
  let lastPathname = location.pathname;
  let loggedBootVersion = false;
  let suspendedForMessages = false;

  const isMessagesPath = () => /^\/messages(\/|$)/i.test(location.pathname || '');
  const shouldSuspendForMessages = () => Boolean(config.enabled && !TCO.isBetaActive?.(config) && isMessagesPath());

  function isContextInvalidatedError(err) {
    const raw = String(err?.message || err?.reason?.message || err?.reason || err || '');
    return CONTEXT_INVALIDATED_RE.test(raw);
  }

  function isExtensionContextAlive() {
    if (contextInvalidated) return false;
    if (!hadChromeRuntime) return true;
    try {
      return typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string' && chrome.runtime.id.length > 0;
    } catch (_) {
      return false;
    }
  }

  function getCurrentManifestVersion() {
    if (isExtensionContextAlive()) {
      try {
        const mv = chrome?.runtime?.getManifest?.()?.version;
        if (mv) return String(mv).trim();
      } catch (_) {}
    }
    return String(TCO.VERSION || '').trim();
  }

  function markContextInvalidated() {
    if (contextInvalidated) return false;
    contextInvalidated = true;
    applyingUpdate = false;
    if (view?.root && document.contains(view.root)) {
      view.render(['updateBanner', 'folders', 'modal']);
    }
    return true;
  }

  function setPendingUpdateVersion(ver) {
    const clean = String(ver || '').trim();
    const cur = getCurrentManifestVersion();
    const next = clean && (!cur || !TCO.compareVersions || TCO.compareVersions(clean, cur) > 0) ? clean : '';
    if (next === pendingUpdateVersion) return false;
    pendingUpdateVersion = next;
    if (next && next !== dismissedPendingVersion) {
      dismissedPendingVersion = '';
    }
    if (view?.root && document.contains(view.root)) {
      view.render(['updateBanner', 'folders', 'modal']);
    }
    return true;
  }

  function safeSendMessage(msg) {
    if (contextInvalidated) return Promise.resolve(null);
    if (!isExtensionContextAlive()) {
      markContextInvalidated();
      return Promise.resolve(null);
    }
    if (typeof chrome === 'undefined' || typeof chrome.runtime?.sendMessage !== 'function') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        const maybePromise = chrome.runtime.sendMessage(msg, (resp) => {
          try {
            const le = chrome.runtime?.lastError;
            if (le) {
              if (isContextInvalidatedError(le)) markContextInvalidated();
              resolve(null);
              return;
            }
            resolve(resp ?? null);
          } catch (err) {
            if (isContextInvalidatedError(err)) markContextInvalidated();
            resolve(null);
          }
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise
            .then((resp) => resolve(resp ?? null))
            .catch((err) => {
              if (isContextInvalidatedError(err)) markContextInvalidated();
              resolve(null);
            });
        }
      } catch (err) {
        if (isContextInvalidatedError(err)) markContextInvalidated();
        resolve(null);
      }
    });
  }

  function readPendingUpdateFromLocal() {
    if (contextInvalidated || !isExtensionContextAlive()) return Promise.resolve('');
    if (typeof chrome === 'undefined' || typeof chrome.storage?.local?.get !== 'function') {
      return Promise.resolve('');
    }
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([UPDATE_PENDING_KEY], (data) => {
          try {
            const le = chrome.runtime?.lastError;
            if (le) {
              if (isContextInvalidatedError(le)) markContextInvalidated();
              resolve('');
              return;
            }
            const ver = String(data?.[UPDATE_PENDING_KEY] || '').trim();
            setPendingUpdateVersion(ver);
            resolve(pendingUpdateVersion);
          } catch (err) {
            if (isContextInvalidatedError(err)) markContextInvalidated();
            resolve('');
          }
        });
      } catch (err) {
        if (isContextInvalidatedError(err)) markContextInvalidated();
        resolve('');
      }
    });
  }

  function applyPendingUpdate() {
    if (applyingUpdate || contextInvalidated) return Promise.resolve(false);
    applyingUpdate = true;
    view?.render?.(['updateBanner', 'folders', 'modal']);
    return safeSendMessage({ type: 'TCO_APPLY_UPDATE' }).then((res) => {
      if (res?.ok === true) {
        markContextInvalidated();
        return true;
      }
      applyingUpdate = false;
      view?.render?.(['updateBanner', 'folders', 'modal']);
      const msg = view?.store?.t?.()?.update?.applyFailed;
      if (msg) view?.toast?.(msg);
      return false;
    });
  }

  function dismissUpdateBanner() {
    if (contextInvalidated) {
      staleDismissed = true;
    } else if (pendingUpdateVersion) {
      dismissedPendingVersion = pendingUpdateVersion;
    }
    view?.render?.(['updateBanner']);
  }

  function getUpdateState() {
    return {
      contextInvalidated,
      pendingUpdateVersion,
      dismissedPendingVersion,
      staleDismissed,
      applyingUpdate
    };
  }

  const hasSyncStorage = () => !contextInvalidated && isExtensionContextAlive() && typeof chrome !== 'undefined' && Boolean(chrome.storage?.sync);

  function readConfig() {
    return new Promise((resolve) => {
      if (!hasSyncStorage()) {
        resolve({ ...TCO.DEFAULT_CONFIG });
        return;
      }
      try {
        chrome.storage.sync.get(Object.keys(TCO.DEFAULT_CONFIG), (saved) => {
          const le = chrome.runtime?.lastError;
          if (le) {
            if (isContextInvalidatedError(le)) markContextInvalidated();
            else console.warn('[TCO] readConfig failed:', le);
            resolve({ ...TCO.DEFAULT_CONFIG });
            return;
          }
          const merged = { ...TCO.DEFAULT_CONFIG, ...(saved || {}) };
          if (isLegacyTabTitle(merged.tabTitle)) {
            merged.tabTitle = TCO.DEFAULT_CONFIG.tabTitle;
            try {
              const maybePromise = chrome.storage.sync.set({ tabTitle: TCO.DEFAULT_CONFIG.tabTitle }, () => {
                const setErr = chrome.runtime?.lastError;
                if (setErr) {
                  if (isContextInvalidatedError(setErr)) markContextInvalidated();
                  else console.warn('[TCO] legacy title migration failed:', setErr);
                }
              });
              if (maybePromise && typeof maybePromise.catch === 'function') {
                maybePromise.catch((err) => {
                  if (isContextInvalidatedError(err)) markContextInvalidated();
                  else console.warn('[TCO] legacy title migration failed:', err);
                });
              }
            } catch (err) {
              if (isContextInvalidatedError(err)) markContextInvalidated();
              else console.warn('[TCO] legacy title migration failed:', err);
            }
          }
          resolve(merged);
        });
      } catch (err) {
        if (isContextInvalidatedError(err)) markContextInvalidated();
        else console.warn('[TCO] readConfig failed:', err);
        resolve({ ...TCO.DEFAULT_CONFIG });
      }
    });
  }

  function getActiveFolderLabel(targetStore = view?.store, targetCfg = config) {
    const lang = targetCfg?.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    const folders = TCO.I18N?.[lang]?.folders || TCO.I18N?.en?.folders || {};
    const fallback = folders.inbox || (lang === 'zh-Hant' ? '收件匣' : 'Inbox');
    if (!targetStore) return fallback;
    if (targetStore.rail === 'contacts') {
      return folders.contacts || (lang === 'zh-Hant' ? '聯絡人清單' : 'Contacts');
    }
    if (targetStore.rail === 'todo') {
      return folders.flagged || (lang === 'zh-Hant' ? '已標記旗標' : 'Flagged Items');
    }
    const desc = TCO.Nav?.getFolder?.(targetStore.folder);
    return (desc?.labelKey && folders[desc.labelKey]) || TCO.Nav?.getFolderLabel?.(desc, targetStore) || fallback;
  }

  function computedTabTitle(targetCfg = config, targetStore = view?.store) {
    const raw = targetCfg?.tabTitle;
    if (isDefaultTabTitle(raw)) {
      const brand = targetCfg?.uiLang === 'zh-Hant' ? '郵件' : 'Mail';
      return `${getActiveFolderLabel(targetStore, targetCfg)} - ${brand}`;
    }
    return String(raw).trim();
  }

  function syncPreloadCache() {
    try {
      const colorScheme = config.colorScheme === 'dark' ? 'dark' : 'light';
      localStorage.setItem(
        TCO.CACHE_KEY,
        JSON.stringify({
          enabled: Boolean(config.enabled),
          disguiseTab: Boolean(config.disguiseTab),
          tabTitle: computedTabTitle(),
          uiLang: config.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en',
          colorScheme
        })
      );
      localStorage.setItem(SCHEME_CACHE_KEY, colorScheme);
    } catch (_) {}
  }

  function persistConfig(patch) {
    if (hasSyncStorage()) {
      try {
        const maybePromise = chrome.storage.sync.set(patch, () => {
          const le = chrome.runtime?.lastError;
          if (le) {
            if (isContextInvalidatedError(le)) markContextInvalidated();
            else console.warn('[TCO] persistConfig failed:', le);
          }
        });
        if (maybePromise && typeof maybePromise.catch === 'function') {
          maybePromise.catch((err) => {
            if (isContextInvalidatedError(err)) markContextInvalidated();
            else console.warn('[TCO] persistConfig failed:', err);
          });
        }
      } catch (err) {
        if (isContextInvalidatedError(err)) markContextInvalidated();
        else console.warn('[TCO] persistConfig failed:', err);
      }
    }
    syncPreloadCache();
  }

  function applyRootClasses(active) {
    const html = document.documentElement;
    html.classList.toggle('tco-ready', Boolean(active));
    html.classList.toggle('tco-lang-zh', Boolean(active) && config.uiLang === 'zh-Hant');
    if (active) {
      const isDark = TCO.resolveColorScheme?.(config) === 'dark';
      html.classList.toggle('tco-dark', isDark);
      html.classList.remove('tco-boot');
    } else {
      html.classList.remove('tco-dark', 'tco-boot');
    }
  }

  function getDmUnreadCount(targetCfg = config, targetStore = view?.store) {
    if (!TCO.isBetaActive?.(targetCfg)) return 0;
    const raw = targetStore?.getDmUnreadCount?.();
    const n = Number(raw || 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function getActiveFolderUnreadCount(targetStore = view?.store) {
    if (!targetStore) return 0;
    const viewId = TCO.Nav?.getActiveViewId?.(targetStore);
    if (viewId === 'dm') return 0;
    if (viewId === 'todo') {
      return (TCO.Nav?.getVisiblePosts?.(targetStore, 'todo', { ignoreUiFilters: true }) || [])
        .filter((p) => !targetStore.readIds.has(p.id)).length;
    }
    if (viewId === 'feed') {
      return (TCO.Nav?.getVisiblePosts?.(targetStore, targetStore.folder, { ignoreUiFilters: true }) || [])
        .filter((p) => !targetStore.readIds.has(p.id)).length;
    }
    return 0;
  }

  function getTitleUnreadCount(useDynamicUnread = false, targetCfg = config, targetStore = view?.store) {
    const dmUnread = getDmUnreadCount(targetCfg, targetStore);
    if (!useDynamicUnread) return dmUnread;
    const viewId = TCO.Nav?.getActiveViewId?.(targetStore);
    if (viewId === 'dm') return dmUnread;
    return getActiveFolderUnreadCount(targetStore) + dmUnread;
  }

  function withUnreadPrefix(title, useDynamicUnread = false, targetCfg = config, targetStore = view?.store) {
    const clean = String(title || '').replace(UNREAD_PREFIX_RE, '');
    const unread = getTitleUnreadCount(useDynamicUnread, targetCfg, targetStore);
    return unread > 0 ? `(${unread}) ${clean}` : clean;
  }

  function enforceTabIdentity() {
    const baseTitle = computedTabTitle();
    const title = withUnreadPrefix(baseTitle, isDefaultTabTitle(config.tabTitle));
    if (document.title !== title) {
      if (!origTitle || origTitle === baseTitle || origTitle === lastAppliedBaseTitle) origTitle = 'Threads';
      lastAppliedBaseTitle = baseTitle;
      document.title = title;
    }

    const targetFavicon = activeFaviconUri();
    const icons = Array.from(document.querySelectorAll('link[rel*="icon"]'));
    for (const el of icons) {
      const href = el.getAttribute('href');
      if (href === targetFavicon) continue;
      if (
        el.dataset.tcoInjected !== '1' &&
        href !== FAVICON_URI &&
        href !== MODERN_FAVICON_URI &&
        !origIcons.some((o) => o.el === el)
      ) {
        origIcons.push({ el, href });
      }
      el.setAttribute('href', targetFavicon);
    }
    if (!icons.length && document.head) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = targetFavicon;
      link.dataset.tcoInjected = '1';
      document.head.appendChild(link);
    }
  }

  function syncUnreadTabTitle() {
    if (!config.enabled || suspendedForMessages) return;
    if (config.disguiseTab) {
      enforceTabIdentity();
      return;
    }
    const next = withUnreadPrefix(document.title);
    if (document.title !== next) {
      document.title = next;
    }
  }

  function syncTabIdentity(active) {
    const shouldMask = Boolean(active) && Boolean(config.disguiseTab);
    if (shouldMask) {
      enforceTabIdentity();
      if (!headObs && document.head) {
        headObs = new MutationObserver(() => {
          if (config.enabled && config.disguiseTab) enforceTabIdentity();
        });
        headObs.observe(document.head, { childList: true, characterData: true, subtree: true });
      }
      return;
    }

    if (headObs) {
      headObs.disconnect();
      headObs = null;
    }
    const cleanTitle = String(document.title || '').replace(UNREAD_PREFIX_RE, '');
    if (origTitle && (cleanTitle === computedTabTitle() || (lastAppliedBaseTitle && cleanTitle === lastAppliedBaseTitle))) {
      document.title = active ? withUnreadPrefix(origTitle) : origTitle;
    } else if (!active && document.title !== cleanTitle) {
      document.title = cleanTitle;
    } else if (active) {
      syncUnreadTabTitle();
    }
    if (!active || !config.disguiseTab) {
      origIcons.forEach(({ el, href }) => {
        if (el && href) el.setAttribute('href', href);
      });
      document.querySelectorAll('link[data-tco-injected="1"]').forEach((el) => el.remove());
    }
  }

  function scheduleSync(delayMs = 200) {
    if (!config.enabled || suspendedForMessages || !view) return;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (!config.enabled || suspendedForMessages || !view || !TCO.Extractor) return;
      try {
        view.ingestSnapshot(TCO.Extractor.snapshotPage());
        TCO.VideoMirror?.pauseBackgroundVideos?.(view?.videoMirror?.session?.orig || null);
      } catch (err) {
        console.warn('[TCO] runtime error:', err);
      }
    }, delayMs);
  }

  function scheduleDelayedSync(delayMs) {
    const id = setTimeout(() => {
      pendingSyncTimers.delete(id);
      scheduleSync(0);
    }, delayMs);
    pendingSyncTimers.add(id);
    return id;
  }

  function clearDelayedSyncs() {
    for (const id of pendingSyncTimers) {
      clearTimeout(id);
    }
    pendingSyncTimers.clear();
  }

  function startHrefWatch() {
    if (hrefTimer) return;
    lastHref = location.href;
    lastPathname = location.pathname;
    hrefTimer = setInterval(() => {
      if (!config.enabled) return;
      if (location.href !== lastHref) {
        const nextPath = location.pathname;
        const pathnameChanged = nextPath !== lastPathname;
        lastHref = location.href;
        lastPathname = nextPath;

        if (shouldSuspendForMessages()) {
          if (!suspendedForMessages) suspendForMessages();
          return;
        }
        if (suspendedForMessages) {
          suspendedForMessages = false;
          enable();
          return;
        }

        if (pathnameChanged) {
          const pageKind = TCO.Extractor?.getPageFeedKind?.() || '';
          const pending = TCO.FeedAdapter?.getPendingFeedTarget?.() || null;
          if (pending && pending.key === pageKind) {
            TCO.FeedAdapter?.clearPendingFeedTarget?.(pageKind);
          }
          if (
            ['for_you', 'following', 'liked', 'saved'].includes(pageKind) &&
            view?.store &&
            (!pending || pending.key === pageKind)
          ) {
            if (
              view.store.rail === 'mail' &&
              (['for_you', 'following', 'liked', 'saved'].includes(view.store.folder) || view.store.folder === 'dm')
            ) {
              view.store.folder = pageKind;
            }
            view.store.setActiveFeedKey?.(pageKind);
          }
          if (pageKind === 'saved') {
            TCO.FeedAdapter?.ensureSavedFeedHydrated?.({ delayMs: 600 });
          }
          const detailId = TCO.Extractor?.getPostDetailId?.() || '';
          if (detailId) {
            TCO.FeedAdapter?.ensurePermalinkHydrated?.(detailId);
            scheduleSync(180);
            scheduleDelayedSync(900);
            return;
          }
        }
        scheduleSync(420);
        scheduleDelayedSync(1400);
      }
    }, 800);
  }

  function stopHrefWatch() {
    if (hrefTimer) {
      clearInterval(hrefTimer);
      hrefTimer = null;
    }
  }

  function flushSlices() {
    sliceFlushTimer = null;
    if (!config.enabled || !view || !view.root || !document.contains(view.root)) {
      dirtySlices.clear();
      return;
    }
    const parts = [];
    if (dirtySlices.has('feed')) parts.push('folders', 'list', 'status');
    if (dirtySlices.has('reading')) parts.push('reading');
    if (dirtySlices.has('chrome')) parts.push('ribbon', 'status');
    if (dirtySlices.has('contacts') && TCO.Nav?.getActiveViewId?.(view.store) === 'contacts') {
      parts.push('list', 'reading', 'status');
    }
    if (dirtySlices.has('dm')) {
      parts.push('rail', 'folders');
      if (TCO.Nav?.getActiveViewId?.(view.store) === 'dm') {
        parts.push('list', 'reading', 'status');
      }
    }
    dirtySlices.clear();
    if (parts.length) {
      view.render(Array.from(new Set(parts)));
    }
  }

  function scheduleSliceFlush(slice) {
    dirtySlices.add(slice);
    if (sliceFlushTimer !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      sliceFlushTimer = requestAnimationFrame(flushSlices);
    } else {
      sliceFlushTimer = setTimeout(flushSlices, 16);
    }
  }

  function stopSliceSubscriptions() {
    for (const unsub of sliceUnsubs) {
      try { unsub(); } catch (_) {}
    }
    sliceUnsubs = [];
    if (sliceFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(sliceFlushTimer);
      else clearTimeout(sliceFlushTimer);
      sliceFlushTimer = null;
    }
    dirtySlices.clear();
  }

  function startSliceSubscriptions() {
    stopSliceSubscriptions();
    if (!view?.store?.subscribe) return;
    sliceUnsubs.push(view.store.subscribe('feed', () => scheduleSliceFlush('feed')));
    sliceUnsubs.push(view.store.subscribe('reading', () => scheduleSliceFlush('reading')));
    sliceUnsubs.push(view.store.subscribe('chrome', () => scheduleSliceFlush('chrome')));
    sliceUnsubs.push(view.store.subscribe('contacts', () => scheduleSliceFlush('contacts')));
    sliceUnsubs.push(view.store.subscribe('dm', () => {
      syncUnreadTabTitle();
      scheduleSliceFlush('dm');
    }));
  }

  function startBodyWatch() {
    if (bodyObs) return;
    bodyObs = new MutationObserver(() => {
      try {
        if (!config.enabled) return;
        if (view && (!view.root || !document.contains(view.root))) {
          view.unmount();
          view.mount();
        }
      } catch (err) {
        console.warn('[TCO] runtime error:', err);
      }
    });
    bodyObs.observe(document.body, { childList: true });
  }

  function stopBodyWatch() {
    if (bodyObs) {
      bodyObs.disconnect();
      bodyObs = null;
    }
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      if (!isExtensionContextAlive()) markContextInvalidated();
      return;
    }
    if (!config.enabled) return;
    TCO.VideoMirror?.pauseBackgroundVideos?.(null);
  }

  function onWindowError(ev) {
    if (isContextInvalidatedError(ev?.error || ev?.message)) {
      markContextInvalidated();
    }
  }

  function onUnhandledRejection(ev) {
    if (isContextInvalidatedError(ev?.reason)) {
      markContextInvalidated();
    }
  }

  function bindGlobalErrorWatch() {
    if (globalErrBound || typeof window.addEventListener !== 'function') return;
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    globalErrBound = true;
  }

  function unbindGlobalErrorWatch() {
    if (!globalErrBound || typeof window.removeEventListener !== 'function') return;
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    globalErrBound = false;
  }

  function suspendForMessages() {
    suspendedForMessages = true;
    document.documentElement.classList.remove('tco-ready', 'tco-boot', 'tco-lang-zh', 'tco-dark');
    if (visibilityBound && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
    unbindGlobalErrorWatch();
    stopSliceSubscriptions();
    stopBodyWatch();
    clearDelayedSyncs();
    if (view) view.unmount();
    syncTabIdentity(false);
  }

  function enable() {
    if (shouldSuspendForMessages()) {
      suspendForMessages();
      startHrefWatch();
      return;
    }
    suspendedForMessages = false;
    applyRootClasses(true);
    if (!view) {
      view = new TCO.MailboxView(config);
    } else {
      view.applyConfig(config);
    }
    view.mount();
    startSliceSubscriptions();
    syncTabIdentity(true);
    startBodyWatch();
    startHrefWatch();
    bindGlobalErrorWatch();
    if (!visibilityBound && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = true;
    }
    if (typeof window.postMessage === 'function') {
      try {
        window.postMessage({ source: 'tco-net-tap-ready' }, '*');
      } catch (_) {}
    }
    const initialDetailId = TCO.Extractor?.getPostDetailId?.() || '';
    if (initialDetailId) {
      TCO.FeedAdapter?.ensurePermalinkHydrated?.(initialDetailId);
    } else if (TCO.Extractor?.getPageFeedKind?.() === 'saved') {
      TCO.FeedAdapter?.ensureSavedFeedHydrated?.({ delayMs: 350 });
    }
    scheduleSync(120);
  }

  function disable() {
    suspendedForMessages = false;
    document.documentElement.classList.remove('tco-ready', 'tco-boot', 'tco-lang-zh', 'tco-dark');
    if (visibilityBound && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
    unbindGlobalErrorWatch();
    stopSliceSubscriptions();
    stopBodyWatch();
    stopHrefWatch();
    clearDelayedSyncs();
    if (view) view.unmount();
    syncTabIdentity(false);
  }

  function applyPatch(patch) {
    if (!patch || typeof patch !== 'object') return;
    let nextPatch = patch;
    if (Object.prototype.hasOwnProperty.call(patch, 'tabTitle') && isLegacyTabTitle(patch.tabTitle)) {
      nextPatch = { ...patch, tabTitle: TCO.DEFAULT_CONFIG.tabTitle };
    }
    const keys = Object.keys(nextPatch);
    if (!keys.length || !keys.some((k) => config[k] !== nextPatch[k])) return;

    const wasOn = config.enabled;
    config = { ...config, ...nextPatch };
    syncPreloadCache();

    if (config.enabled) {
      if (shouldSuspendForMessages()) {
        suspendForMessages();
        startHrefWatch();
      } else if (!wasOn || suspendedForMessages || !document.documentElement.classList.contains('tco-ready')) {
        enable();
      } else {
        applyRootClasses(true);
        view?.applyConfig(config);
        syncTabIdentity(true);
        syncUnreadTabTitle();
      }
    } else if (wasOn || suspendedForMessages || document.documentElement.classList.contains('tco-ready')) {
      disable();
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (!msg) return;
      if (msg.type === 'TCO_PATCH_CONFIG') {
        applyPatch(msg.patch || {});
        reply?.({ ok: true });
      } else if (msg.type === 'TCO_GET_STATE') {
        reply?.({
          enabled: config.enabled,
          itemCount: view?.feedOrder?.length || 0
        });
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') {
        if (changes && Object.prototype.hasOwnProperty.call(changes, UPDATE_PENDING_KEY)) {
          setPendingUpdateVersion(changes[UPDATE_PENDING_KEY]?.newValue || '');
        }
        return;
      }
      if (area !== 'sync') return;
      const patch = {};
      for (const [k, v] of Object.entries(changes)) patch[k] = v.newValue;
      applyPatch(patch);
    });
  }

  TCO.Runtime = {
    setEnabled(flag) {
      const patch = { enabled: Boolean(flag) };
      applyPatch(patch);
      persistConfig(patch);
    },
    setOption(key, value) {
      const patch = { [key]: value };
      applyPatch(patch);
      persistConfig(patch);
    },
    resync() {
      scheduleSync(30);
    },
    syncUnreadTabTitle() {
      syncUnreadTabTitle();
    },
    migrateLegacyTabTitle(title) {
      return migrateLegacyTabTitle(title);
    },
    computeTabTitle(opts = {}) {
      const targetCfg = opts.config ? { ...config, ...opts.config } : config;
      const targetStore = Object.prototype.hasOwnProperty.call(opts, 'store') ? opts.store : view?.store;
      const base = computedTabTitle(targetCfg, targetStore);
      return withUnreadPrefix(base, isDefaultTabTitle(targetCfg.tabTitle), targetCfg, targetStore);
    },
    isExtensionContextAlive,
    isContextInvalidatedError,
    markContextInvalidated,
    safeSendMessage,
    getUpdateState,
    applyPendingUpdate,
    dismissUpdateBanner,
    _setPendingUpdateForTest(ver) {
      return setPendingUpdateVersion(ver);
    },
    _resetUpdateStateForTest() {
      contextInvalidated = false;
      pendingUpdateVersion = '';
      dismissedPendingVersion = '';
      staleDismissed = false;
      applyingUpdate = false;
    },
    getView() {
      return view;
    }
  };

  async function boot() {
    try {
      if (!loggedBootVersion) {
        loggedBootVersion = true;
        if (TCO.isDevBuild?.()) {
          console.info('[TCO] Loaded', TCO.getBuildVersion?.() || '');
        }
      }
      bindGlobalErrorWatch();
      config = await readConfig();
      syncPreloadCache();
      readPendingUpdateFromLocal().catch(() => {});
      safeSendMessage({ type: 'TCO_CHECK_UPDATE' })
        .then((res) => {
          if (res?.pendingVersion) setPendingUpdateVersion(res.pendingVersion);
        })
        .catch(() => {});
      if (config.enabled) {
        enable();
      } else {
        document.documentElement.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
      }
    } catch (err) {
      if (isContextInvalidatedError(err)) markContextInvalidated();
      else console.warn('[TCO] runtime error:', err);
      document.documentElement.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
