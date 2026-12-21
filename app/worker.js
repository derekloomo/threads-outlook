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

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const saved = await chrome.storage.sync.get(Object.keys(DEFAULT_CONFIG));
    await chrome.storage.sync.set({ ...DEFAULT_CONFIG, ...saved });
  } catch (err) {
    console.warn('[TCO worker]', err);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-mailbox-view') return;
  try {
    const { enabled = true } = await chrome.storage.sync.get(['enabled']);
    const next = !enabled;
    await chrome.storage.sync.set({ enabled: next });

    const tabs = await chrome.tabs.query({ url: THREADS_PATTERNS });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'TCO_PATCH_CONFIG', patch: { enabled: next } }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[TCO worker]', err);
  }
});
