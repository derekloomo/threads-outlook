(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const ROOT_ID = 'tco-app-root';
  const IG_APP_ID = '238260118697367';
  const DEFAULT_ORIGIN = 'https://www.threads.com';
  const PV_PREFIX = '__relay_internal__pv__';

  const errCode = (key, fallback) => (TCO.ERR && TCO.ERR[key]) || fallback;

  const cache = {
    lsd: '',
    fbDtsg: '',
    pvFlags: Object.create(null)
  };

  function isForeignEl(el) {
    try {
      return Boolean(el && typeof el.closest === 'function' && el.closest(`#${ROOT_ID}`));
    } catch (_) {
      return false;
    }
  }

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return DEFAULT_ORIGIN;
  }

  function getCsrfToken() {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') return '';
    const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (!m?.[1]) return '';
    try {
      return decodeURIComponent(m[1]);
    } catch (_) {
      return m[1];
    }
  }

  function getJazoest() {
    try {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return '';
      const input = document.querySelector('input[name="jazoest"]');
      if (input && !isForeignEl(input) && input.value) {
        return String(input.value).trim();
      }
    } catch (_) {}
    return '';
  }

  function setTokens(tokens = {}) {
    if (!tokens || typeof tokens !== 'object') return getTokens();
    const lsd = typeof tokens.lsd === 'string' ? tokens.lsd.trim() : (tokens.lsd != null ? String(tokens.lsd).trim() : '');
    const fbDtsg = typeof tokens.fbDtsg === 'string' ? tokens.fbDtsg.trim() : (tokens.fbDtsg != null ? String(tokens.fbDtsg).trim() : '');
    if (lsd) cache.lsd = lsd;
    if (fbDtsg) cache.fbDtsg = fbDtsg;
    return getTokens();
  }

  function getTokens() {
    return { lsd: cache.lsd, fbDtsg: cache.fbDtsg };
  }

  function extractTokensFromDom() {
    if (typeof document === 'undefined') return getTokens();
    try {
      if (!cache.lsd && typeof document.querySelector === 'function') {
        const lsdInput = document.querySelector('input[name="lsd"]');
        if (lsdInput && !isForeignEl(lsdInput) && lsdInput.value) {
          cache.lsd = String(lsdInput.value).trim();
        }
      }
      if (!cache.fbDtsg && typeof document.querySelector === 'function') {
        const dtsgInput = document.querySelector('input[name="fb_dtsg"]');
        if (dtsgInput && !isForeignEl(dtsgInput) && dtsgInput.value) {
          cache.fbDtsg = String(dtsgInput.value).trim();
        }
      }
      if ((!cache.lsd || !cache.fbDtsg) && typeof document.querySelectorAll === 'function') {
        const scripts = document.querySelectorAll('script[type="application/json"], script:not([src])') || [];
        for (const sc of scripts) {
          if (isForeignEl(sc)) continue;
          const raw = sc?.textContent || '';
          if (!raw) continue;
          if (!cache.lsd) {
            const mLsd =
              raw.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
              raw.match(/"LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
              raw.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/) ||
              raw.match(/"lsd"\s*:\s*"([^"]+)"/) ||
              raw.match(/\blsd\b["']?\s*[:=]\s*["']([^"']+)["']/);
            if (mLsd?.[1]) cache.lsd = String(mLsd[1]).trim();
          }
          if (!cache.fbDtsg) {
            const mDtsg =
              raw.match(/\["DTSG(?:InitialData|InitData)"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
              raw.match(/"DTSG(?:InitialData|InitData)"[^}]{0,120}"token"\s*:\s*"([^"]+)"/) ||
              raw.match(/"fb_dtsg"\s*:\s*"([^"]+)"/);
            if (mDtsg?.[1]) cache.fbDtsg = String(mDtsg[1]).trim();
          }
          if (cache.lsd && cache.fbDtsg) break;
        }
      }
    } catch (_) {}
    return getTokens();
  }

  function ensureTokens() {
    if (!cache.lsd || !cache.fbDtsg) {
      extractTokensFromDom();
    }
    return getTokens();
  }

  function harvestPvFlags(vars) {
    const found = {};
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return found;
    for (const [k, v] of Object.entries(vars)) {
      if (k.startsWith(PV_PREFIX) && (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string')) {
        cache.pvFlags[k] = v;
        found[k] = v;
      }
    }
    return found;
  }

  function getPvFlags() {
    return { ...cache.pvFlags };
  }

  function mergePvFlags(defaults, ...overrides) {
    const out = {};
    if (defaults && typeof defaults === 'object' && !Array.isArray(defaults)) {
      for (const [k, v] of Object.entries(defaults)) {
        if (k.startsWith(PV_PREFIX) && v !== undefined) out[k] = v;
      }
    }
    for (const [k, v] of Object.entries(cache.pvFlags)) {
      if (k.startsWith(PV_PREFIX) && v !== undefined) out[k] = v;
    }
    for (const src of overrides) {
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      for (const [k, v] of Object.entries(src)) {
        if (k.startsWith(PV_PREFIX) && v !== undefined) out[k] = v;
      }
    }
    return out;
  }

  function parseStreamedJson(rawText) {
    const cleaned = String(rawText || '')
      .replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '')
      .trim();
    if (!cleaned) return [];
    try {
      const single = JSON.parse(cleaned);
      return single && typeof single === 'object' ? [single] : [];
    } catch (_) {}
    const chunks = [];
    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      try {
        const obj = JSON.parse(t);
        if (obj && typeof obj === 'object') chunks.push(obj);
      } catch (_) {}
    }
    return chunks;
  }

  function buildHeaders(friendlyName, extraHeaders) {
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-IG-App-ID': IG_APP_ID
    };
    const fn = String(friendlyName || '').trim();
    if (fn) headers['X-FB-Friendly-Name'] = fn;
    if (cache.lsd) headers['X-FB-LSD'] = cache.lsd;
    const csrf = getCsrfToken();
    if (csrf) headers['X-CSRFToken'] = csrf;
    if (extraHeaders && typeof extraHeaders === 'object') {
      for (const [k, v] of Object.entries(extraHeaders)) {
        if (v !== undefined && v !== null) headers[k] = v;
      }
    }
    return headers;
  }

  function postGraphql(opts = {}) {
    const {
      friendlyName = '',
      docId = '',
      variables = {},
      serverTimestamps = true,
      signal = null,
      timeoutMs = 0,
      extraHeaders = null,
      cacheMode = ''
    } = opts || {};

    ensureTokens();
    if (typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
      return Promise.resolve({
        ok: false,
        reason: errCode('NETWORK_ERROR', 'network_error'),
        status: 0,
        finalUrl: '',
        rawText: '',
        chunks: []
      });
    }

    const fn = String(friendlyName || '').trim();
    const body = new URLSearchParams();
    body.set('fb_api_caller_class', 'RelayModern');
    if (fn) body.set('fb_api_req_friendly_name', fn);
    body.set('doc_id', String(docId || ''));
    body.set('variables', typeof variables === 'string' ? variables : JSON.stringify(variables || {}));
    if (serverTimestamps !== false) body.set('server_timestamps', 'true');
    if (cache.lsd) body.set('lsd', cache.lsd);
    if (cache.fbDtsg) body.set('fb_dtsg', cache.fbDtsg);

    const fetchOpts = {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(fn, extraHeaders),
      body: body.toString()
    };
    if (cacheMode) fetchOpts.cache = cacheMode;

    let timer = null;
    let timedOut = false;
    let cleanupAbort = null;
    const ms = Number(timeoutMs || 0);
    if ((ms > 0 || signal) && typeof AbortController === 'function') {
      const controller = new AbortController();
      fetchOpts.signal = controller.signal;
      if (signal) {
        if (signal.aborted) {
          controller.abort();
        } else if (typeof signal.addEventListener === 'function') {
          const onExtAbort = () => controller.abort();
          signal.addEventListener('abort', onExtAbort, { once: true });
          cleanupAbort = () => {
            try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
          };
        }
      }
      if (ms > 0 && typeof setTimeout === 'function') {
        timer = setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch (_) {}
        }, ms);
      }
    } else if (signal) {
      fetchOpts.signal = signal;
    }

    const settleCleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (cleanupAbort) {
        cleanupAbort();
        cleanupAbort = null;
      }
    };

    try {
      return fetch(`${getBaseOrigin()}/api/graphql`, fetchOpts)
        .then((resp) => {
          const status = Number(resp?.status || 0);
          const finalUrl = String(resp?.url || '');
          if (status === 401 || status === 403 || /\/login(?:\/|\?|$)/i.test(finalUrl)) {
            settleCleanup();
            return {
              ok: false,
              reason: errCode('SESSION_EXPIRED', 'session_expired'),
              status,
              finalUrl,
              rawText: '',
              chunks: []
            };
          }
          if (!resp || !resp.ok) {
            settleCleanup();
            return {
              ok: false,
              reason: errCode('HTTP_ERROR', 'http_error'),
              status,
              finalUrl,
              rawText: '',
              chunks: []
            };
          }
          return resp.text().then((rawText) => {
            settleCleanup();
            const text = String(rawText || '');
            const chunks = parseStreamedJson(text);
            if (!chunks.length) {
              return {
                ok: false,
                reason: errCode('GRAPHQL_ERROR', 'graphql_error'),
                status,
                finalUrl,
                rawText: text,
                chunks: []
              };
            }
            return {
              ok: true,
              status,
              finalUrl,
              rawText: text,
              chunks
            };
          });
        })
        .catch((err) => {
          settleCleanup();
          const isAbort = timedOut || err?.name === 'AbortError' || err?.code === 20;
          return {
            ok: false,
            reason: isAbort
              ? errCode('ABORTED', 'aborted')
              : errCode('NETWORK_ERROR', 'network_error'),
            status: 0,
            finalUrl: '',
            rawText: '',
            chunks: []
          };
        });
    } catch (err) {
      settleCleanup();
      const isAbort = timedOut || err?.name === 'AbortError' || err?.code === 20;
      return Promise.resolve({
        ok: false,
        reason: isAbort
          ? errCode('ABORTED', 'aborted')
          : errCode('NETWORK_ERROR', 'network_error'),
        status: 0,
        finalUrl: '',
        rawText: '',
        chunks: []
      });
    }
  }

  function postRest(endpointPath, params, opts = {}) {
    ensureTokens();
    if (typeof fetch !== 'function') {
      return Promise.resolve({
        ok: false,
        reason: errCode('NETWORK_ERROR', 'network_error'),
        status: 0,
        finalUrl: '',
        rawText: '',
        json: null
      });
    }
    const pathStr = String(endpointPath || '');
    const url = /^https?:\/\//i.test(pathStr)
      ? pathStr
      : `${getBaseOrigin()}${pathStr.startsWith('/') ? pathStr : `/${pathStr}`}`;
    const headers = buildHeaders('', opts?.extraHeaders);
    const body = (params && typeof params.toString === 'function')
      ? params.toString()
      : (typeof params === 'string' ? params : '');
    const fetchOpts = {
      method: 'POST',
      credentials: 'include',
      headers,
      body
    };
    if (opts?.cacheMode) fetchOpts.cache = opts.cacheMode;

    try {
      return fetch(url, fetchOpts)
        .then((resp) => {
          const status = Number(resp?.status || 0);
          const finalUrl = String(resp?.url || '');
          if (status === 401 || status === 403 || /\/login(?:\/|\?|$)/i.test(finalUrl)) {
            return {
              ok: false,
              reason: errCode('SESSION_EXPIRED', 'session_expired'),
              status,
              finalUrl,
              rawText: '',
              json: null
            };
          }
          if (!resp || !resp.ok) {
            return {
              ok: false,
              reason: errCode('API_ERROR', 'api_error'),
              status,
              finalUrl,
              rawText: '',
              json: null
            };
          }
          return resp.text().then((rawText) => {
            const text = String(rawText || '');
            const cleaned = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            try {
              const parsed = cleaned ? JSON.parse(cleaned) : null;
              if (parsed && typeof parsed === 'object') {
                return { ok: true, status, finalUrl, rawText: text, json: parsed };
              }
            } catch (_) {}
            return {
              ok: false,
              reason: errCode('API_ERROR', 'api_error'),
              status,
              finalUrl,
              rawText: text,
              json: null
            };
          });
        })
        .catch(() => ({
          ok: false,
          reason: errCode('NETWORK_ERROR', 'network_error'),
          status: 0,
          finalUrl: '',
          rawText: '',
          json: null
        }));
    } catch (_) {
      return Promise.resolve({
        ok: false,
        reason: errCode('NETWORK_ERROR', 'network_error'),
        status: 0,
        finalUrl: '',
        rawText: '',
        json: null
      });
    }
  }

  function _resetForTest() {
    cache.lsd = '';
    cache.fbDtsg = '';
    cache.pvFlags = Object.create(null);
  }

  TCO.RelayClient = {
    getBaseOrigin,
    getCsrfToken,
    getJazoest,
    setTokens,
    getTokens,
    extractTokensFromDom,
    ensureTokens,
    harvestPvFlags,
    getPvFlags,
    mergePvFlags,
    parseStreamedJson,
    buildHeaders,
    postGraphql,
    postRest,
    _resetForTest
  };
})();
