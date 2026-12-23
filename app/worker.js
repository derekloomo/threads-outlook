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

const UPDATE_PENDING_KEY = 'tco_pending_update_version';
const UPDATE_CHECK_AT_KEY = 'tco_last_update_check_at';
const UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

const LEGACY_MAIL_TITLE = 'Inbox - ' + String.fromCharCode(79, 117, 116, 108, 111, 111, 107);
const isLegacyTabTitle = (title) =>
  String(title || '').trim().toLowerCase() === LEGACY_MAIL_TITLE.toLowerCase();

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

const getLocalStorage = () => (typeof chrome !== 'undefined' ? chrome.storage?.local || null : null);
const getCurrentVersion = () => {
  try {
    return String(chrome?.runtime?.getManifest?.()?.version || '').trim();
  } catch (_) {
    return '';
  }
};
const isNewerThanCurrent = (ver) => {
  const clean = String(ver || '').trim();
  if (!clean) return false;
  const cur = getCurrentVersion();
  return !cur || compareVersions(clean, cur) > 0;
};

async function clearStalePendingUpdate() {
  const local = getLocalStorage();
  if (!local || typeof local.get !== 'function') return '';
  try {
    const data = await local.get([UPDATE_PENDING_KEY]);
    const pending = String(data?.[UPDATE_PENDING_KEY] || '').trim();
    if (!pending) return '';
    const cur = getCurrentVersion();
    if (cur && compareVersions(pending, cur) <= 0) {
      await local.remove?.([UPDATE_PENDING_KEY]);
      return '';
    }
    return pending;
  } catch (_) {
    return '';
  }
}

async function recordPendingUpdate(ver) {
  const clean = String(ver || '').trim();
  if (!isNewerThanCurrent(clean)) return '';
  const local = getLocalStorage();
  if (!local || typeof local.set !== 'function') return '';
  try {
    await local.set({ [UPDATE_PENDING_KEY]: clean });
    return clean;
  } catch (_) {
    return '';
  }
}

async function maybeRequestUpdateCheck({ force = false } = {}) {
  const local = getLocalStorage();
  let existingPending = '';
  let lastAt = 0;
  if (local && typeof local.get === 'function') {
    try {
      const data = await local.get([UPDATE_CHECK_AT_KEY, UPDATE_PENDING_KEY]);
      lastAt = Number(data?.[UPDATE_CHECK_AT_KEY] || 0);
      const rawPending = String(data?.[UPDATE_PENDING_KEY] || '').trim();
      if (rawPending && isNewerThanCurrent(rawPending)) {
        existingPending = rawPending;
      }
    } catch (_) {}
  }

  if (!force && lastAt > 0 && (Date.now() - lastAt) < UPDATE_CHECK_INTERVAL_MS) {
    return existingPending;
  }

  if (local && typeof local.set === 'function') {
    try {
      await local.set({ [UPDATE_CHECK_AT_KEY]: Date.now() });
    } catch (_) {}
  }

  if (typeof chrome === 'undefined' || typeof chrome.runtime?.requestUpdateCheck !== 'function') {
    return existingPending;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      chrome.runtime.requestUpdateCheck((status, details) => {
        try {
          if (chrome.runtime?.lastError) {
            finish(existingPending);
            return;
          }
          if (status === 'update_available' && details?.version) {
            recordPendingUpdate(details.version)
              .then((saved) => finish(saved || existingPending))
              .catch(() => finish(existingPending));
            return;
          }
          finish(existingPending);
        } catch (_) {
          finish(existingPending);
        }
      });
    } catch (_) {
      finish(existingPending);
    }
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const saved = await chrome.storage.sync.get(Object.keys(DEFAULT_CONFIG));
    const merged = { ...DEFAULT_CONFIG, ...(saved || {}) };
    if (isLegacyTabTitle(merged.tabTitle)) {
      merged.tabTitle = DEFAULT_CONFIG.tabTitle;
    }
    await chrome.storage.sync.set(merged);
  } catch (err) {
    console.warn('[TCO worker]', err);
  }
  clearStalePendingUpdate()
    .then(() => maybeRequestUpdateCheck({ force: false }))
    .catch(() => {});
});

chrome.runtime?.onStartup?.addListener?.(() => {
  clearStalePendingUpdate()
    .then(() => maybeRequestUpdateCheck({ force: false }))
    .catch(() => {});
});

chrome.runtime?.onUpdateAvailable?.addListener?.((details) => {
  recordPendingUpdate(details?.version).catch(() => {});
});

chrome.runtime?.onMessage?.addListener?.((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'TCO_CHECK_UPDATE') {
    clearStalePendingUpdate()
      .then(() => maybeRequestUpdateCheck({ force: false }))
      .then((pendingVersion) => {
        sendResponse?.({
          ok: true,
          pendingVersion: pendingVersion || '',
          currentVersion: getCurrentVersion()
        });
      })
      .catch(() => {
        sendResponse?.({
          ok: false,
          pendingVersion: '',
          currentVersion: getCurrentVersion()
        });
      });
    return true;
  }
  if (msg.type === 'TCO_APPLY_UPDATE') {
    if (typeof chrome.runtime?.reload !== 'function') {
      sendResponse?.({ ok: false, reason: 'unavailable' });
      return false;
    }
    sendResponse?.({ ok: true });
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        try { chrome.runtime.reload(); } catch (_) {}
      }, 150);
    } else {
      try { chrome.runtime.reload(); } catch (_) {}
    }
    return false;
  }
  return false;
});

clearStalePendingUpdate().catch(() => {});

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

globalThis.__TCO_WORKER__ = {
  UPDATE_PENDING_KEY,
  UPDATE_CHECK_AT_KEY,
  UPDATE_CHECK_INTERVAL_MS,
  compareVersions,
  clearStalePendingUpdate,
  maybeRequestUpdateCheck,
  recordPendingUpdate
};
