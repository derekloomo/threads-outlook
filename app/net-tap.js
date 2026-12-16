(() => {
  'use strict';

  if (window.__tcoNetTapInstalled) return;
  window.__tcoNetTapInstalled = true;

  const SOURCE_TAG = 'tco-net-tap';
  const GRAPHQL_RE = /\/(?:api\/graphql|graphql\/query)(?:\/|\?|$)/i;
  const DIRECT_API_RE = /\/(?:api\/v1\/direct_v2|direct_v2)(?:\/|\?|$)/i;
  const seenScripts = new WeakSet();

  function hasInterestingToken(text) {
    return (
      text.includes('"thread_items"') ||
      text.includes('"taken_at"') ||
      text.includes('"direct_v2"') ||
      text.includes('"thread_v2_id"') ||
      text.includes('"inbox"') ||
      text.includes('"thread_title"') ||
      text.includes('"viewer_id"')
    );
  }

  function emitPayload(payload, meta = null) {
    if (!payload || typeof payload !== 'object') return;
    try {
      window.postMessage({ source: SOURCE_TAG, payload, meta }, '*');
    } catch (_) {}
  }

  function extractGraphqlMeta(body) {
    const empty = { friendlyName: '', docId: '', variables: null, lsd: '', fbDtsg: '' };
    if (!body) return empty;
    try {
      let getter = null;
      if (typeof FormData === 'function' && body instanceof FormData) {
        getter = (k) => body.get(k);
      } else if (typeof URLSearchParams === 'function' && body instanceof URLSearchParams) {
        getter = (k) => body.get(k);
      } else if (typeof body === 'string' && typeof URLSearchParams === 'function') {
        const params = new URLSearchParams(body);
        getter = (k) => params.get(k);
      }
      if (!getter) return empty;

      const friendlyName = String(getter('fb_api_req_friendly_name') || getter('fb_friendly_name') || '').trim();
      const docId = String(getter('doc_id') || '').trim();
      const lsd = String(getter('lsd') || '').trim();
      const fbDtsg = String(getter('fb_dtsg') || '').trim();
      let variables = null;
      const rawVars = getter('variables');
      if (typeof rawVars === 'string' && rawVars.trim()) {
        try {
          variables = JSON.parse(rawVars);
        } catch (_) {
          variables = null;
        }
      }
      return { friendlyName, docId, variables, lsd, fbDtsg };
    } catch (_) {
      return empty;
    }
  }

  function tryParseAndEmit(rawText, meta = null) {
    if (!rawText || typeof rawText !== 'string') {
      if (meta && !meta.ok) {
        emitPayload({ errors: [{ message: `HTTP ${meta.status || 0}` }] }, meta);
      }
      return;
    }
    if (!meta && !hasInterestingToken(rawText)) return;
    const cleaned = rawText.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) {
      if (meta && !meta.ok) {
        emitPayload({ errors: [{ message: `HTTP ${meta.status || 0}` }] }, meta);
      }
      return;
    }
    try {
      emitPayload(JSON.parse(cleaned), meta);
      return;
    } catch (_) {}

    let emitted = false;
    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const part = line.trim();
      if (!part) continue;
      if (!meta && !hasInterestingToken(part)) continue;
      try {
        emitPayload(JSON.parse(part), meta);
        emitted = true;
      } catch (_) {}
    }
    if (!emitted && meta && !meta.ok) {
      emitPayload({ errors: [{ message: `HTTP ${meta.status || 0}` }] }, meta);
    }
  }

  function scanScriptNode(el) {
    if (!el || seenScripts.has(el)) return;
    seenScripts.add(el);
    tryParseAndEmit(el.textContent || '', null);
  }

  function scanSjsScripts(root) {
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const scripts = scope.querySelectorAll('script[type="application/json"][data-sjs]');
    for (const el of scripts) {
      scanScriptNode(el);
    }
  }

  function isSameOriginTapUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const u = new URL(rawUrl, location.origin);
      return u.origin === location.origin && (GRAPHQL_RE.test(u.pathname) || DIRECT_API_RE.test(u.pathname));
    } catch (_) {
      return false;
    }
  }

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function tcoWrappedFetch(input, init) {
      let reqUrl = '';
      let reqMeta = null;
      try {
        reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        if (isSameOriginTapUrl(reqUrl)) {
          reqMeta = { ...extractGraphqlMeta(init?.body), url: reqUrl };
        }
      } catch (_) {}
      const promise = origFetch.apply(this, arguments);
      if (reqMeta && promise && typeof promise.then === 'function') {
        promise.then((resp) => {
          const meta = {
            ...reqMeta,
            ok: Boolean(resp?.ok),
            status: Number(resp?.status || 0)
          };
          if (!resp || typeof resp.clone !== 'function') {
            if (!meta.ok) emitPayload({ errors: [{ message: `HTTP ${meta.status}` }] }, meta);
            return;
          }
          resp.clone().text().then((txt) => tryParseAndEmit(txt, meta)).catch(() => {
            if (!meta.ok) emitPayload({ errors: [{ message: `HTTP ${meta.status}` }] }, meta);
          });
        }).catch(() => {
          emitPayload({ errors: [{ message: 'Network error' }] }, { ...reqMeta, ok: false, status: 0 });
        });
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

    XMLHttpRequest.prototype.send = function tcoWrappedSend(body) {
      try {
        if (isSameOriginTapUrl(this.__tcoUrl)) {
          this.__tcoMeta = { ...extractGraphqlMeta(body), url: this.__tcoUrl || '' };
          if (!this.__tcoHooked && typeof this.addEventListener === 'function') {
            this.__tcoHooked = true;
            this.addEventListener('load', () => {
              try {
                const status = Number(this.status || 0);
                const meta = {
                  ...(this.__tcoMeta || {}),
                  ok: status >= 200 && status < 300,
                  status
                };
                if (!this.responseType || this.responseType === 'text') {
                  tryParseAndEmit(this.responseText, meta);
                } else if (!meta.ok) {
                  emitPayload({ errors: [{ message: `HTTP ${status}` }] }, meta);
                }
              } catch (_) {}
            });
            const onFail = () => {
              try {
                emitPayload(
                  { errors: [{ message: 'XHR error' }] },
                  { ...(this.__tcoMeta || {}), ok: false, status: Number(this.status || 0) }
                );
              } catch (_) {}
            };
            this.addEventListener('error', onFail);
            this.addEventListener('timeout', onFail);
          }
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
