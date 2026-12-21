(() => {
  'use strict';

  const CACHE_KEY = 'tco-preload-cache';
  const SCHEME_CACHE_KEY = 'tco-color-scheme';
  const LEGACY_MAIL_TITLE = 'Inbox - ' + String.fromCharCode(79, 117, 116, 108, 111, 111, 107);
  const isLegacyTabTitle = (title) =>
    String(title || '').trim().toLowerCase() === LEGACY_MAIL_TITLE.toLowerCase();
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
    return rawScheme === 'dark';
  }

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      cached = { ...cached, ...JSON.parse(raw) };
      if (isLegacyTabTitle(cached.tabTitle)) {
        cached.tabTitle = 'Inbox - Mail';
        localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
      }
    }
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
