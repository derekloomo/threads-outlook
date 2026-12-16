(() => {
  'use strict';

  if (window.__tcoNetTapInstalled) return;
  window.__tcoNetTapInstalled = true;

  const SOURCE_TAG = 'tco-net-tap';
  const GRAPHQL_RE = /\/(?:api\/graphql|graphql\/query)(?:\/|\?|$)/i;
  const seenScripts = new WeakSet();

  function emitPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    try {
      window.postMessage({ source: SOURCE_TAG, payload }, '*');
    } catch (_) {}
  }

  function tryParseAndEmit(rawText) {
    if (!rawText || typeof rawText !== 'string') return;
    if (!rawText.includes('"thread_items"') && !rawText.includes('"taken_at"')) return;
    const cleaned = rawText.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) return;
    try {
      emitPayload(JSON.parse(cleaned));
      return;
    } catch (_) {}

    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const part = line.trim();
      if (!part || (!part.includes('"thread_items"') && !part.includes('"taken_at"'))) continue;
      try {
        emitPayload(JSON.parse(part));
      } catch (_) {}
    }
  }

  function scanScriptNode(el) {
    if (!el || seenScripts.has(el)) return;
    seenScripts.add(el);
    tryParseAndEmit(el.textContent || '');
  }

  function scanSjsScripts(root) {
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const scripts = scope.querySelectorAll('script[type="application/json"][data-sjs]');
    for (const el of scripts) {
      scanScriptNode(el);
    }
  }

  function isSameOriginGraphql(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const u = new URL(rawUrl, location.origin);
      return u.origin === location.origin && GRAPHQL_RE.test(u.pathname);
    } catch (_) {
      return false;
    }
  }

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function tcoWrappedFetch(input, init) {
      let reqUrl = '';
      try {
        reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      } catch (_) {}
      const promise = origFetch.apply(this, arguments);
      if (isSameOriginGraphql(reqUrl) && promise && typeof promise.then === 'function') {
        promise.then((resp) => {
          if (!resp || !resp.ok || typeof resp.clone !== 'function') return;
          resp.clone().text().then(tryParseAndEmit).catch(() => {});
        }).catch(() => {});
      }
      return promise;
    };
  }

  if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function tcoWrappedOpen(method, url) {
      try {
        this.__tcoUrl = typeof url === 'string' ? url : '';
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function tcoWrappedSend() {
      try {
        if (isSameOriginGraphql(this.__tcoUrl) && !this.__tcoHooked && typeof this.addEventListener === 'function') {
          this.__tcoHooked = true;
          this.addEventListener('load', () => {
            try {
              if (!this.responseType || this.responseType === 'text') {
                tryParseAndEmit(this.responseText);
              }
            } catch (_) {}
          });
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scanSjsScripts(document), { once: true });
  } else {
    scanSjsScripts(document);
  }

  if (typeof MutationObserver === 'function') {
    try {
      const obsTarget = document.documentElement || document;
      const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (!m.addedNodes || !m.addedNodes.length) continue;
          for (const node of m.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.tagName === 'SCRIPT') {
              if (
                typeof node.getAttribute === 'function' &&
                node.getAttribute('type') === 'application/json' &&
                typeof node.hasAttribute === 'function' &&
                node.hasAttribute('data-sjs')
              ) {
                scanScriptNode(node);
              }
            } else {
              scanSjsScripts(node);
            }
          }
        }
      });
      obs.observe(obsTarget, { childList: true, subtree: true });
    } catch (_) {}
  }
})();
