(() => {
  'use strict';

  const CACHE_KEY = 'tco-preload-cache';
  const SCHEME_CACHE_KEY = 'tco-color-scheme';
  const html = document.documentElement;

  let cached = {
    enabled: true,
    disguiseTab: true,
    tabTitle: 'Inbox - Mail',
    uiLang: 'en',
    colorScheme: 'light'
  };

  function resolvePreloadDark(cacheObj) {
    let rawScheme = cacheObj?.colorScheme;
    if (!rawScheme) {
      try {
        rawScheme = localStorage.getItem(SCHEME_CACHE_KEY);
      } catch (_) {}
    }
    const mode = String(rawScheme || 'light').trim().toLowerCase();
    if (mode === 'dark') return true;
    if (mode === 'system') {
      try {
        return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) cached = { ...cached, ...JSON.parse(raw) };
  } catch (_) {}

  if (!cached.enabled) return;

  html.classList.add('tco-boot');
  html.classList.toggle('tco-dark', resolvePreloadDark(cached));
  if (cached.uiLang === 'zh-Hant') html.classList.add('tco-lang-zh');

  if (cached.disguiseTab) {
    const target = cached.tabTitle || (cached.uiLang === 'zh-Hant' ? '收件匣 - 郵件' : 'Inbox - Mail');
    const keepTitle = () => {
      if (document.title !== target) document.title = target;
    };
    const obs = new MutationObserver(() => {
      if (!html.classList.contains('tco-boot')) {
        obs.disconnect();
        return;
      }
      keepTitle();
    });
    obs.observe(html, { childList: true, subtree: true, characterData: true });
    keepTitle();
  }

  // Failsafe so the cover never traps the tab if content initialization fails.
  setTimeout(() => {
    if (!html.classList.contains('tco-ready')) {
      html.classList.remove('tco-boot', 'tco-lang-zh', 'tco-dark');
    }
  }, 10000);
})();
