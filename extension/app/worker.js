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

chrome.runtime.onInstalled.addListener(async () => {
  const saved = await chrome.storage.sync.get(Object.keys(DEFAULT_CONFIG));
  await chrome.storage.sync.set({ ...DEFAULT_CONFIG, ...saved });
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-mailbox-view') return;
  const { enabled = true } = await chrome.storage.sync.get(['enabled']);
  const next = !enabled;
  await chrome.storage.sync.set({ enabled: next });

  const tabs = await chrome.tabs.query({ url: THREADS_PATTERNS });
  for (const tab of tabs) {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'TCO_PATCH_CONFIG', patch: { enabled: next } }).catch(() => {});
    }
  }
});
