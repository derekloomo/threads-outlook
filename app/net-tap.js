(() => {
  'use strict';

  if (window.__tcoNetTapInstalled) return;
  window.__tcoNetTapInstalled = true;

  const SOURCE_TAG = 'tco-net-tap';
  const READY_TAG = 'tco-net-tap-ready';
  const MAX_BUFFER_SIZE = 30;
  const GRAPHQL_RE = /\/(?:api\/graphql|graphql\/query)(?:\/|\?|$)/i;
  const DIRECT_API_RE = /\/(?:api\/v1\/direct_v2|direct_v2)(?:\/|\?|$)/i;
  const RELEVANT_FRIENDLY_RE = /LikeMutation|UnlikeMutation|CreateReplyMutation|ReplyMutation|Feed|Timeline|Following|Liked|BarcelonaLikedPageViewerQuery|LikedPageViewer|BarcelonaSavedPageViewerQuery|BarcelonaSaved|SavedPageViewer|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|Saved|PostPage|Thread|Replies|Search|Profile|Direct|Inbox|Message|BarcelonaMessages|SlideMailbox|SlideThread|SlideMessage|THMessaging|THViewer|Messaging/i;
  const NOISE_FRIENDLY_RE = /Logger|Logging|Telemetry|Analytics|QPL|Falco|Heartbeat|Presence|Typing|Experiment|Bootloader|WebBloks/i;
  const seenScripts = new WeakSet();
  const ringBuffer = [];
  let bridgeReady = false;

  function hasInterestingToken(text) {
    return (
      text.includes('"thread_items"') ||
      text.includes('"edges"') ||
      text.includes('"media"') ||
      text.includes('"taken_at"') ||
      text.includes('"direct_v2"') ||
      text.includes('"thread_v2_id"') ||
      text.includes('"inbox"') ||
      text.includes('"thread_title"') ||
      text.includes('"viewer_id"') ||
      text.includes('"reply_control"') ||
      text.includes('"text_post_app_info"') ||
      text.includes('"quoted_post"') ||
      text.includes('"xdt_create_reply"') ||
      text.includes('xdt_') ||
      text.includes('Following') ||
      text.includes('Liked') ||
      text.includes('BarcelonaLikedPageViewerQuery') ||
      text.includes('LikedPageViewer') ||
      text.includes('Saved') ||
      text.includes('saved_posts') ||
      text.includes('saved_media') ||
      text.includes('BarcelonaSaved') ||
      text.includes('SavedPageViewer') ||
      text.includes('SavedPosts') ||
      text.includes('xdt_api__v1__feed__saved') ||
      text.includes('ForYou') ||
      text.includes('Timeline') ||
      text.includes('BarcelonaMessages') ||
      text.includes('slide_mailbox') ||
      text.includes('SlideThread') ||
      text.includes('SlideMessage') ||
      text.includes('THMessaging') ||
      text.includes('THViewer') ||
      text.includes('threads_by_folder') ||
      text.includes('/messages')
    );
  }

  function hasSlidePayloadKeys(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const targets = [obj, obj.data];
    for (const target of targets) {
      if (!target || typeof target !== 'object') continue;
      if (target.threads_by_folder) return true;
      for (const k of Object.keys(target)) {
        if (k.startsWith('get_slide_mailbox_')) return true;
      }
    }
    return false;
  }

  function isRelevantTapPayload(payload, meta, rawText = '') {
    if (meta && meta.ok === false) return true;
    if (meta?.url && (DIRECT_API_RE.test(meta.url) || /\/messages(?:\/|\?|$)/i.test(meta.url))) return true;
    const fname = String(meta?.friendlyName || '');
    if (fname && RELEVANT_FRIENDLY_RE.test(fname)) return true;
    if (fname && NOISE_FRIENDLY_RE.test(fname)) {
      return Boolean(rawText && hasInterestingToken(rawText));
    }
    if (rawText) return hasInterestingToken(rawText);
    return Boolean(
      payload &&
      (
        payload.errors ||
        payload.inbox ||
        payload.direct_inbox ||
        payload.thread ||
        payload.direct_thread ||
        payload.thread_items ||
        hasSlidePayloadKeys(payload)
      )
    );
  }

  function emitRaw(rawText, meta = null) {
    if (typeof rawText !== 'string' || !rawText) return;
    if (!bridgeReady) {
      ringBuffer.push({ rawText, meta });
      if (ringBuffer.length > MAX_BUFFER_SIZE) {
        ringBuffer.shift();
      }
      return;
    }
    try {
      window.postMessage({ source: SOURCE_TAG, rawText, meta }, '*');
    } catch (_) {}
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== READY_TAG) return;
      bridgeReady = true;
      while (ringBuffer.length) {
        const item = ringBuffer.shift();
        if (!item || typeof item.rawText !== 'string') continue;
        try {
          window.postMessage({ source: SOURCE_TAG, rawText: item.rawText, meta: item.meta }, '*');
        } catch (_) {}
      }
    });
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

  function tryFilterAndEmit(rawText, meta = null) {
    if (!rawText || typeof rawText !== 'string') {
      if (meta && !meta.ok) {
        emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status || 0}` }] }), meta);
      }
      return;
    }
    if (!meta && !hasInterestingToken(rawText)) return;
    if (meta && meta.ok !== false && !isRelevantTapPayload(null, meta, rawText)) return;
    if (!rawText.trim()) {
      if (meta && !meta.ok) {
        emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status || 0}` }] }), meta);
      }
      return;
    }
    emitRaw(rawText, meta);
  }

  function scanScriptNode(el) {
    if (!el || seenScripts.has(el)) return;
    seenScripts.add(el);
    tryFilterAndEmit(el.textContent || '', null);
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
            if (!meta.ok) emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status}` }] }), meta);
            return;
          }
          resp.clone().text().then((txt) => tryFilterAndEmit(txt, meta)).catch(() => {
            if (!meta.ok) emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${meta.status}` }] }), meta);
          });
        }).catch(() => {
          emitRaw(JSON.stringify({ errors: [{ message: 'Network error' }] }), { ...reqMeta, ok: false, status: 0 });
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
                  tryFilterAndEmit(this.responseText, meta);
                } else if (!meta.ok) {
                  emitRaw(JSON.stringify({ errors: [{ message: `HTTP ${status}` }] }), meta);
                }
              } catch (_) {}
            });
            const onFail = () => {
              try {
                emitRaw(
                  JSON.stringify({ errors: [{ message: 'XHR error' }] }),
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
      let disconnectScheduled = false;
      const scheduleDisconnect = () => {
        if (disconnectScheduled || typeof setTimeout !== 'function') return;
        disconnectScheduled = true;
        setTimeout(() => {
          try { obs.disconnect(); } catch (_) {}
        }, 8000);
      };
      if (document.readyState === 'complete') {
        scheduleDisconnect();
      } else {
        if (typeof window.addEventListener === 'function') {
          window.addEventListener('load', scheduleDisconnect, { once: true });
        }
        if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
          document.addEventListener('DOMContentLoaded', scheduleDisconnect, { once: true });
        }
      }
    } catch (_) {}
  }
})();
