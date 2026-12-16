(() => {
  'use strict';

  const CACHE_KEY = 'tco-preload-cache';
  const html = document.documentElement;

  let cached = {
    enabled: true,
    disguiseTab: true,
    tabTitle: 'Inbox - Outlook',
    uiLang: 'en'
  };

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) cached = { ...cached, ...JSON.parse(raw) };
  } catch (_) {}

  if (!cached.enabled) return;

  html.classList.add('tco-boot');
  if (cached.uiLang === 'zh-Hant') html.classList.add('tco-lang-zh');

  if (cached.disguiseTab) {
    const target = cached.tabTitle || (cached.uiLang === 'zh-Hant' ? '收件匣 - Outlook' : 'Inbox - Outlook');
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
      html.classList.remove('tco-boot', 'tco-lang-zh');
    }
  }, 10000);
})();
