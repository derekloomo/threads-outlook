(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    dmThreadIndex,
    dmRowIndex,
    isForeign,
    controlLabel
  } = U;

  // ---- Direct Messages (/messages & /messages/t/<ID>) ----
  function isOnMessagesPage() {
    return /^https?:$/i.test(location.protocol) && /^\/messages(\/|$)/i.test(location.pathname);
  }

  function getDmThreadId() {
    const m = location.pathname.match(/^\/messages\/t\/([^/?#]+)/i);
    return m ? m[1] : null;
  }

  function findDmInput() {
    const boxes = Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"]'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden]'));
    return boxes.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 10;
    }) || boxes[0] || null;
  }

  function ingestDmBatch(payload, meta = null, activeOverride = null, extraOpts = null) {
    if (!payload || typeof payload !== 'object' || !TCO.RelayParser?.normalizeDmPayload) return null;
    const activeId = activeOverride !== null ? activeOverride : getDmThreadId();
    const normOpts = {
      ...(extraOpts && typeof extraOpts === 'object' ? extraOpts : {}),
      source: extraOpts?.source || meta?.source || 'dm-relay',
      activeThreadId: activeId
    };
    const batch = TCO.RelayParser.normalizeDmPayload(payload, meta, normOpts);
    const threadsCount = Object.keys(batch.entities?.dmThreads || {}).length;
    const msgIdsByThread = batch.collections?.dmMessageIdsByThreadId || {};
    const messagesCount = Object.values(msgIdsByThread).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
    const pageInfoCount = Object.keys(batch.collections?.dmPageInfoByThreadId || {}).length;
    if (TCO.isDevBuild?.() && pageInfoCount > 0) {
      for (const [tid, pi] of Object.entries(batch.collections?.dmPageInfoByThreadId || {})) {
        if (!tid || !pi) continue;
        console.debug('[TCO-DM-PAGE]', {
          event: 'page_info',
          friendlyName: meta?.friendlyName || meta?.source || null,
          tid,
          hasPreviousPage: pi.hasPreviousPage,
          hasNextPage: pi.hasNextPage,
          hasStartCursor: Boolean(pi.startCursor),
          hasEndCursor: Boolean(pi.endCursor),
          fromInboxList: pi.fromInboxList,
          hasMore: pi.hasMore
        });
      }
    }
    if (threadsCount > 0 || messagesCount > 0 || pageInfoCount > 0) {
      TCO.Store?.ingestBatch?.(batch, {
        commitFeed: false,
        activeThreadId: activeId || undefined,
        preferPrepend: Boolean(extraOpts?.preferPrepend)
      });
    }
    return { batch, threadsCount, messagesCount, pageInfoCount };
  }

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function extractJsonScriptsFromHtml(html) {
    const texts = [];
    if (!html || typeof html !== 'string') return texts;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const attrs = m[1] || '';
      if (!/type\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (m[2]) texts.push(m[2]);
    }
    return texts;
  }

  let dmInboxInFlight = null;
  const dmThreadFetchInFlight = new Map();

  function fetchDmInbox() {
    if (dmInboxInFlight) return dmInboxInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const inboxUrl = `${getBaseOrigin()}/messages`;
    const task = fetch(inboxUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error' };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          const relevant = blocks.filter((raw) => {
            if (!raw || typeof raw !== 'string') return false;
            const hasSlideOrDm =
              raw.includes('get_slide_mailbox_') ||
              raw.includes('SlideThread') ||
              raw.includes('BarcelonaMessagesThreadListMailboxQuery') ||
              raw.includes('THMessagingViewerThread') ||
              raw.includes('threads_by_folder') ||
              raw.includes('direct_v2') ||
              raw.includes('thread_v2_id');
            if (!hasSlideOrDm) return false;
            if (
              raw.includes('SearchTypeaheadNullstate') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('SlideThread')
            ) {
              return false;
            }
            return true;
          });

          relevant.sort((a, b) => {
            const pa = (a.includes('BarcelonaMessagesThreadListMailboxQuery') || a.includes('get_slide_mailbox_')) ? 1 : 0;
            const pb = (b.includes('BarcelonaMessagesThreadListMailboxQuery') || b.includes('get_slide_mailbox_')) ? 1 : 0;
            return pb - pa;
          });

          let threadsCount = 0;
          let messagesCount = 0;
          for (const raw of relevant) {
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-inbox-sjs', url: finalUrl || inboxUrl });
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmInbox failed:', err);
        return { ok: false, reason: 'network_error' };
      })
      .finally(() => {
        dmInboxInFlight = null;
      });

    dmInboxInFlight = task;
    return task;
  }

  function fetchDmThreadMessages(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: 'missing-id' });
    if (dmThreadFetchInFlight.has(tid)) return dmThreadFetchInFlight.get(tid);
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const origin = getBaseOrigin();
    const candidates = [
      `${origin}/messages/t/${encodeURIComponent(tid)}/`,
      `${origin}/messages/${encodeURIComponent(tid)}`
    ];

    const tryUrl = (url) =>
      fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      }).then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired', messagesCount: 0 };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error', messagesCount: 0 };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          let messagesCount = 0;
          let threadsCount = 0;
          for (const raw of blocks) {
            if (!raw || typeof raw !== 'string') continue;
            if (
              !raw.includes('SlideMessage') &&
              !raw.includes('TH1To1Message') &&
              !raw.includes('SlideThread') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('THMessaging') &&
              !raw.includes('messages') &&
              !raw.includes(tid)
            ) {
              continue;
            }
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-thread-sjs', url: finalUrl || url }, tid);
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      });

    const task = tryUrl(candidates[0])
      .then((firstRes) => {
        if (firstRes?.reason === 'session_expired') return firstRes;
        if (firstRes?.ok && firstRes.messagesCount > 0) return firstRes;
        return tryUrl(candidates[1]).then((secRes) => {
          if (secRes?.reason === 'session_expired') return secRes;
          if (secRes?.ok) {
            return {
              ok: true,
              threadsCount: (firstRes?.threadsCount || 0) + (secRes.threadsCount || 0),
              messagesCount: (firstRes?.messagesCount || 0) + (secRes.messagesCount || 0)
            };
          }
          return firstRes?.ok ? firstRes : secRes;
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmThreadMessages failed:', err);
        return { ok: false, reason: 'network_error', messagesCount: 0 };
      })
      .finally(() => {
        dmThreadFetchInFlight.delete(tid);
      });

    dmThreadFetchInFlight.set(tid, task);
    return task;
  }

  const DM_QUERY_FRIENDLY_RE = /Slide.*Message|THMessaging.*Message|BarcelonaMessages|Direct.*Message|Thread.*Message|Message.*Pagination|MessageList/i;
  const DM_QUERY_BLACKLIST_RE = /ThreadList|Inbox|Mailbox|Folder|ThreadsByFolder|Pending|Request|Search/i;
  const DM_SEND_MUTATION_RE = /Send|Reply|Reaction|Unsend|Direct.*Mutation|Slide.*Mutation|THMessaging.*Mutation/i;
  const DM_SHARE_MUTATION_RE = /^WmiSlideThreadsPostShareMutation$/i;
  const DM_NON_TEXT_SEND_MUTATION_RE = /(?:PostShareMutation|Create1To1Mutation)/i;
  const REQUIRED_SHARE_POST_PV_FLAGS = {
    __relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider: true,
    __relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider: false
  };
  const DEFAULT_SHARE_POST_TO_DM_QUERY = {
    friendlyName: 'WmiSlideThreadsPostShareMutation',
    docId: '29652099357732624',
    pvFlags: { ...REQUIRED_SHARE_POST_PV_FLAGS }
  };
  const loggedDmSendShapes = new Set();
  const DM_THREAD_ID_KEYS = ['thread_id', 'threadId', 'threadID', 'thread_fbid', 'threadFbid', 'slide_thread_id', 'id'];
  const DM_CURSOR_KEYS = [
    'before',
    'after',
    'cursor',
    'start_cursor',
    'end_cursor',
    'prev_cursor',
    'oldest_cursor',
    'messages_before',
    'messages_after',
    'pagination_cursor'
  ];
  const DM_TS_KEYS = [
    'before_timestamp_ms',
    'max_timestamp_ms',
    'reference_timestamp_ms',
    'min_timestamp_ms',
    'timestamp_ms',
    'before_time_ms',
    'watermark_timestamp_ms'
  ];
  const DM_BACKWARD_CURSOR_RE = /^(?:before|start_cursor|prev_cursor|oldest_cursor|messages_before)$/i;
  const DM_FORWARD_CURSOR_RE = /^(?:after|end_cursor|messages_after)$/i;

  const dmRelaySessionCache = {
    lsd: '',
    fbDtsg: '',
    olderMessagesQuery: null,
    sharePostQuery: null,
    pvFlags: {}
  };
  const dmOlderInFlight = new Map();

  function harvestPvFlags(vars, target) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return {};
    const found = {};
    for (const [k, v] of Object.entries(vars)) {
      if (k.startsWith('__relay_internal__pv__') && (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string')) {
        found[k] = v;
        if (target) target[k] = v;
      }
    }
    return found;
  }

  function generateOfflineThreadingId() {
    try {
      if (typeof BigInt === 'function') {
        const ms = BigInt(Date.now());
        const rand = BigInt(Math.floor(Math.random() * 0x400000));
        return ((ms << 22n) | rand).toString();
      }
    } catch (_) {}
    const msPart = String(Date.now());
    const randPart = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
    return `${msPart}${randPart}`;
  }

  function ensureDmRelayTokens() {
    extractDmTokensFromDom();
    TCO.FeedAdapter?.ensureRelayTokens?.();
    const feedTokens = TCO.FeedAdapter?.getRelayTokens?.() || null;
    if (!dmRelaySessionCache.lsd && feedTokens?.lsd) {
      dmRelaySessionCache.lsd = String(feedTokens.lsd);
    }
    if (!dmRelaySessionCache.fbDtsg && feedTokens?.fbDtsg) {
      dmRelaySessionCache.fbDtsg = String(feedTokens.fbDtsg);
    }
  }

  function getCursorDirection(cursorKey) {
    const k = String(cursorKey || '').trim();
    if (DM_BACKWARD_CURSOR_RE.test(k)) return 'backward';
    if (DM_FORWARD_CURSOR_RE.test(k)) return 'forward';
    return 'generic';
  }

  function collectVarKeyNames(vars, maxDepth = 3) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return [];
    const keys = [];
    const seen = new WeakSet();
    const walk = (obj, prefix, depth) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) return;
      seen.add(obj);
      for (const [k, v] of Object.entries(obj)) {
        const path = prefix ? `${prefix}.${k}` : k;
        if (depth < maxDepth && v && typeof v === 'object' && !Array.isArray(v)) {
          walk(v, path, depth + 1);
        } else {
          keys.push(path);
        }
      }
    };
    walk(vars, '', 0);
    return keys;
  }

  function inspectDmResponsePayloads(payloads) {
    let hasThreadsByFolder = false;
    let hasMessages = false;
    const list = Array.isArray(payloads) ? payloads : (payloads ? [payloads] : []);
    for (const root of list) {
      if (!root || typeof root !== 'object') continue;
      const stack = [root];
      const visited = new WeakSet();
      let steps = 0;
      while (stack.length && steps < 4000) {
        steps++;
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
        visited.add(cur);
        if (Array.isArray(cur)) {
          for (let i = cur.length - 1; i >= 0; i--) {
            if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
          }
          continue;
        }
        if (cur.threads_by_folder || cur.direct_inbox || Array.isArray(cur.inbox?.threads)) {
          hasThreadsByFolder = true;
        }
        if (
          Array.isArray(cur.messages?.edges) ||
          Array.isArray(cur.messages?.nodes) ||
          cur.__typename === 'SlideMessage' ||
          cur.__typename === 'TH1To1Message'
        ) {
          hasMessages = true;
        } else if (Array.isArray(cur.items) && cur.items.some((it) => it && typeof it === 'object' && (it.item_id || it.message_id || it.timestamp_ms || it.timestamp))) {
          hasMessages = true;
        } else if (Array.isArray(cur.edges) && cur.edges.some((e) => {
          const n = e?.node || e;
          const mi = n?.as_micg_interface || n;
          return Boolean(mi && (mi.message_id || mi.item_id || n?.__typename === 'SlideMessage' || mi.__typename === 'TH1To1Message'));
        })) {
          hasMessages = true;
        } else if (Array.isArray(cur.nodes) && cur.nodes.some((n) => {
          const mi = n?.as_micg_interface || n;
          return Boolean(mi && (mi.message_id || mi.item_id || n?.__typename === 'SlideMessage' || mi.__typename === 'TH1To1Message'));
        })) {
          hasMessages = true;
        }
        if (hasThreadsByFolder && hasMessages) break;
        const vals = Object.values(cur);
        for (let i = vals.length - 1; i >= 0; i--) {
          if (vals[i] && typeof vals[i] === 'object' && !visited.has(vals[i])) {
            stack.push(vals[i]);
          }
        }
      }
      if (hasThreadsByFolder && hasMessages) break;
    }
    return { hasThreadsByFolder, hasMessages };
  }

  function extractDmTokensFromDom() {
    if (dmRelaySessionCache.lsd && dmRelaySessionCache.fbDtsg) return;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    try {
      const scripts = document.querySelectorAll('script');
      for (const el of scripts) {
        if (isForeign(el)) continue;
        const txt = el?.textContent || '';
        if (!txt) continue;
        if (!dmRelaySessionCache.lsd && txt.includes('LSD')) {
          const m =
            txt.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            txt.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
          if (m?.[1]) dmRelaySessionCache.lsd = String(m[1]);
        }
        if (!dmRelaySessionCache.fbDtsg && txt.includes('DTSGInitialData')) {
          const m =
            txt.match(/\["DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            txt.match(/"DTSGInitialData"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
          if (m?.[1]) dmRelaySessionCache.fbDtsg = String(m[1]);
        }
        if (dmRelaySessionCache.lsd && dmRelaySessionCache.fbDtsg) break;
      }
      if (!dmRelaySessionCache.fbDtsg && typeof document.querySelector === 'function') {
        const dtsgInput = document.querySelector('input[name="fb_dtsg"]');
        if (dtsgInput && !isForeign(dtsgInput) && dtsgInput.value) {
          dmRelaySessionCache.fbDtsg = String(dtsgInput.value);
        }
      }
    } catch (_) {}
  }

  const hasNonEmptyVarValue = (val) => val !== null && val !== undefined && String(val).trim() !== '';

  function findVarKey(vars, candidates, maxDepth = 3, opts = {}) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return null;
    const requireNonEmpty = Boolean(opts?.requireNonEmpty);
    const queue = [{ obj: vars, pathPrefix: [], depth: 0 }];
    const seen = new WeakSet();
    while (queue.length) {
      const { obj, pathPrefix, depth } = queue.shift();
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) continue;
      seen.add(obj);
      for (const k of candidates) {
        if (Object.prototype.hasOwnProperty.call(obj, k)) {
          if (requireNonEmpty && !hasNonEmptyVarValue(obj[k])) continue;
          return { key: k, path: [...pathPrefix, k] };
        }
      }
      if (depth < maxDepth) {
        for (const [k, v] of Object.entries(obj)) {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            queue.push({ obj: v, pathPrefix: [...pathPrefix, k], depth: depth + 1 });
          }
        }
      }
    }
    return null;
  }

  function inspectDmQueryVariables(vars, friendlyName = '') {
    const tidHit =
      findVarKey(vars, DM_THREAD_ID_KEYS, 3, { requireNonEmpty: true }) ||
      findVarKey(vars, DM_THREAD_ID_KEYS, 3);
    let curHit = findVarKey(vars, DM_CURSOR_KEYS, 3, { requireNonEmpty: true });
    const tsHit = findVarKey(vars, DM_TS_KEYS, 3, { requireNonEmpty: true });

    if (!curHit && !tsHit && /Pagination/i.test(String(friendlyName || '')) && vars && typeof vars === 'object') {
      const queue = [{ obj: vars, pathPrefix: [], depth: 0 }];
      const seen = new WeakSet();
      while (queue.length && !curHit) {
        const { obj, pathPrefix, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seen.has(obj)) continue;
        seen.add(obj);
        if (Object.prototype.hasOwnProperty.call(obj, 'after') && Number(obj.first) > 0 && obj.last == null) {
          curHit = { key: 'after', path: [...pathPrefix, 'after'] };
          break;
        }
        if (Object.prototype.hasOwnProperty.call(obj, 'before') && Number(obj.last) > 0 && obj.first == null) {
          curHit = { key: 'before', path: [...pathPrefix, 'before'] };
          break;
        }
        if (depth < 3) {
          for (const [k, v] of Object.entries(obj)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              queue.push({ obj: v, pathPrefix: [...pathPrefix, k], depth: depth + 1 });
            }
          }
        }
      }
    }

    return {
      threadIdKey: tidHit?.key || '',
      threadIdPath: tidHit?.path || null,
      cursorKey: curHit?.key || '',
      cursorPath: curHit?.path || null,
      timestampKey: tsHit?.key || '',
      timestampPath: tsHit?.path || null
    };
  }

  function cloneVarsWithDmParams(template, tid, cursor, oldestTs) {
    const vars = JSON.parse(JSON.stringify(template.variables || {}));
    const applyVal = (pathArr, fallbackKey, value) => {
      const path = Array.isArray(pathArr) && pathArr.length ? pathArr : (fallbackKey ? [fallbackKey] : null);
      if (!path || !path.length) return null;
      let target = vars;
      for (let i = 0; i < path.length - 1; i++) {
        const seg = path[i];
        if (!target || typeof target !== 'object') return null;
        target = target[seg];
      }
      const leaf = path[path.length - 1];
      if (!target || typeof target !== 'object') return null;
      const orig = target[leaf];
      if (typeof orig === 'number' && typeof value === 'number') {
        target[leaf] = value;
      } else if (typeof orig === 'number' && /^\d+$/.test(String(value))) {
        target[leaf] = Number(value);
      } else {
        target[leaf] = value;
      }
      return target;
    };
    applyVal(template.threadIdPath, template.threadIdKey, tid);
    if (template.cursorKey && cursor) {
      const curTarget = applyVal(template.cursorPath, template.cursorKey, cursor);
      if (curTarget) {
        if (DM_FORWARD_CURSOR_RE.test(template.cursorKey)) {
          for (const k of Object.keys(curTarget)) {
            if (DM_BACKWARD_CURSOR_RE.test(k)) curTarget[k] = null;
          }
        } else if (DM_BACKWARD_CURSOR_RE.test(template.cursorKey)) {
          for (const k of Object.keys(curTarget)) {
            if (DM_FORWARD_CURSOR_RE.test(k)) curTarget[k] = null;
          }
        }
      }
    }
    if (template.timestampKey && oldestTs > 0) {
      applyVal(template.timestampPath, template.timestampKey, oldestTs);
    }
    return vars;
  }

  function learnDmQueryFromMeta(meta, payloads = null) {
    if (!meta || typeof meta !== 'object') return false;
    if (typeof meta.lsd === 'string' && meta.lsd.trim()) {
      dmRelaySessionCache.lsd = meta.lsd.trim();
    }
    if (typeof meta.fbDtsg === 'string' && meta.fbDtsg.trim()) {
      dmRelaySessionCache.fbDtsg = meta.fbDtsg.trim();
    }
    const friendlyName = String(meta.friendlyName || '').trim();
    const docId = String(meta.docId || '').trim();
    const vars = meta.variables;
    const varKeys = collectVarKeyNames(vars);
    const harvestedPv = harvestPvFlags(vars, dmRelaySessionCache.pvFlags);
    const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(payloads);

    if (
      TCO.isDevBuild?.() &&
      friendlyName &&
      DM_SEND_MUTATION_RE.test(friendlyName)
    ) {
      const shapeKey = `${friendlyName}:${docId || ''}`;
      if (!loggedDmSendShapes.has(shapeKey) && loggedDmSendShapes.size < 10) {
        loggedDmSendShapes.add(shapeKey);
        console.debug('[TCO-DM-SEND-SHAPE]', {
          friendlyName,
          docId: docId || null,
          varKeys
        });
      }
    }

    if (friendlyName && DM_SHARE_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        let clonedVars = {};
        try {
          if (vars && typeof vars === 'object') {
            clonedVars = JSON.parse(JSON.stringify(vars));
          }
        } catch (_) {}
        dmRelaySessionCache.sharePostQuery = {
          friendlyName,
          docId,
          variables: clonedVars,
          pvFlags: { ...harvestedPv }
        };
      }
      return false;
    }

    if (friendlyName && DM_NON_TEXT_SEND_MUTATION_RE.test(friendlyName)) {
      return false;
    }

    if (
      TCO.isDevBuild?.() &&
      friendlyName &&
      (DM_QUERY_FRIENDLY_RE.test(friendlyName) || DM_QUERY_BLACKLIST_RE.test(friendlyName) || hasThreadsByFolder || hasMessages)
    ) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'seen',
        friendlyName,
        docId: docId || null,
        varKeys,
        hasThreadsByFolder,
        hasMessages
      });
    }

    if (!friendlyName || !docId || !vars || typeof vars !== 'object') return false;
    if (DM_QUERY_BLACKLIST_RE.test(friendlyName)) return false;
    if (hasThreadsByFolder || !hasMessages) return false;

    const info = inspectDmQueryVariables(vars, friendlyName);
    if (!info.threadIdKey || !(info.cursorKey || info.timestampKey)) return false;

    const prevQuery = dmRelaySessionCache.olderMessagesQuery;
    if (prevQuery && /Pagination/i.test(String(prevQuery.friendlyName || '')) && !/Pagination/i.test(friendlyName)) {
      return false;
    }

    try {
      dmRelaySessionCache.olderMessagesQuery = {
        friendlyName,
        docId,
        variables: JSON.parse(JSON.stringify(vars)),
        ...info
      };
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-PAGE]', {
          event: 'learn',
          friendlyName,
          docId,
          threadIdKey: info.threadIdKey,
          cursorKey: info.cursorKey || null,
          timestampKey: info.timestampKey || null
        });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function parseGraphqlResponseChunks(rawText) {
    if (typeof rawText !== 'string' || !rawText) return [];
    if (TCO.RelayParser?.parseTapMessagePayloads) {
      return TCO.RelayParser.parseTapMessagePayloads({ rawText });
    }
    const cleaned = rawText.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) return [];
    try {
      const obj = JSON.parse(cleaned);
      return obj && typeof obj === 'object' ? [obj] : [];
    } catch (_) {
      return [];
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      const payloads = TCO.RelayParser?.parseTapMessagePayloads
        ? TCO.RelayParser.parseTapMessagePayloads(event.data)
        : (event.data.payload ? [event.data.payload] : []);
      const meta = event.data.meta || null;
      if (meta) learnDmQueryFromMeta(meta, payloads);
      const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(payloads);
      const fname = String(meta?.friendlyName || '');
      const tapUrl = String(meta?.url || '');
      const isDmPacket = Boolean(
        hasMessages ||
        hasThreadsByFolder ||
        (fname && (DM_QUERY_FRIENDLY_RE.test(fname) || DM_QUERY_BLACKLIST_RE.test(fname))) ||
        /direct_v2|\/messages(?:\/|\?|$)/i.test(tapUrl)
      );
      if (!isDmPacket) return;
      for (const payload of payloads) {
        try {
          ingestDmBatch(payload, meta);
        } catch (err) {
          console.warn('[TCO] normalizeDmPayload error:', err);
        }
      }
    });
  }

  function readDmSnapshot() {
    const activeThreadId = getDmThreadId();
    const rawThreads = TCO.Store?.getDmThreads?.() || [];
    const threads = rawThreads.map((t) => ({ ...t, isActive: t.id === activeThreadId }));

    let activeChat = null;
    if (activeThreadId) {
      const msgs = TCO.Store?.getDmMessages?.(activeThreadId) || [];
      const matched = threads.find((t) => t.id === activeThreadId) || null;
      activeChat = {
        threadId: activeThreadId,
        partnerName: matched?.name || matched?.partnerUsername || 'Direct Message',
        partnerUsername: matched?.partnerUsername || '',
        messages: msgs,
        canReply: Boolean(activeThreadId && findDmInput())
      };
    }

    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'dm',
      feedKind: 'dm',
      sidebar: { trending: [], suggested: [] },
      dm: { activeThreadId, threads, activeChat }
    };
  }

  // ---- DM Action Drivers ----
  let dmPageNavInFlight = null;
  let dmThreadNavSeq = 0;

  const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function clickWithoutWindowScroll(el) {
    if (!el || typeof el.click !== 'function') return;
    const prevActive = (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement.closest?.('#tco-app-root')
    ) ? document.activeElement : null;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    try {
      el.click();
    } catch (_) {}
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(sx, sy);
    }
    const restore = () => {
      if (typeof window.scrollTo === 'function') {
        window.scrollTo(sx, sy);
      }
      if (prevActive && (!document.contains || document.contains(prevActive)) && typeof prevActive.focus === 'function') {
        try { prevActive.focus({ preventScroll: true }); } catch (_) {}
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(restore);
    } else {
      setTimeout(restore, 0);
    }
  }

  function extractAnchorPath(a) {
    const rawHref = (a?.getAttribute?.('href') || '').trim();
    if (!rawHref) return '';
    try {
      const base = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
      const u = new URL(rawHref, base);
      return u.pathname || '';
    } catch (_) {
      return rawHref.split('?')[0].split('#')[0];
    }
  }

  function isVisibleNavControl(el) {
    if (!el || isForeign(el) || el.closest('[hidden], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect?.();
    return Boolean(r && r.width > 0 && r.height > 0);
  }

  function findMessagesNavControl() {
    const anchors = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[data-pressable-container="true"], [role="dialog"]'))
      .filter((a) => /^\/messages(?:\/|$)/i.test(extractAnchorPath(a)));

    const exactLinks = anchors.filter((a) => /^\/messages\/?$/i.test(extractAnchorPath(a)));
    const visibleExact = exactLinks.filter(isVisibleNavControl);
    const inNav = (el) => Boolean(el.closest('nav, [role="navigation"], [role="tablist"], aside, header'));
    const pick =
      visibleExact.find(inNav) ||
      visibleExact[0] ||
      exactLinks.find(inNav) ||
      exactLinks[0] ||
      anchors.find((a) => isVisibleNavControl(a) && inNav(a)) ||
      anchors.find(isVisibleNavControl) ||
      anchors.find(inNav) ||
      anchors[0] ||
      null;
    if (pick) return pick;

    const msgLabelPat = /^(Messages|Direct|Chat|Inbox|訊息|私訊|聊天室)$/i;
    return Array.from(document.querySelectorAll('button, [role="button"], [role="link"]'))
      .filter((el) => isVisibleNavControl(el) && !el.closest('[data-pressable-container="true"], [role="dialog"]'))
      .find((el) => {
        const lbl = (controlLabel(el) || el.textContent || '').trim();
        return Boolean(lbl && msgLabelPat.test(lbl));
      }) || null;
  }

  function escapeRegex(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findNativeDmThreadEl(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return null;

    const cached = dmThreadIndex.get(tid);
    if (cached && document.contains(cached) && !isForeign(cached)) {
      return cached;
    }

    const threadPathRe = new RegExp(`^/messages/t/${escapeRegex(tid)}(?:/|$)`, 'i');
    const links = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[hidden]'))
      .filter((a) => {
        const p = extractAnchorPath(a);
        return threadPathRe.test(p) || String(a.getAttribute('href') || '').includes(`/messages/t/${tid}`);
      });
    const freshLink =
      links.find((a) => {
        const r = a.getBoundingClientRect?.();
        return Boolean(r && r.width >= 120 && r.height > 0);
      }) ||
      links.find(isVisibleNavControl) ||
      links[0] ||
      null;
    if (freshLink) {
      dmThreadIndex.set(tid, freshLink);
      return freshLink;
    }

    const rowCached = dmRowIndex?.get?.(tid);
    if (rowCached && document.contains(rowCached) && !isForeign(rowCached)) {
      return rowCached;
    }

    const threads = TCO.Store?.getDmThreads?.() || [];
    const matched = threads.find((t) => String(t?.id || '') === tid);
    const nameTargets = [matched?.name, matched?.partnerUsername]
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 2 && !/^Thread\s+\S+$/i.test(s) && !/^Direct Message$/i.test(s));
    if (!nameTargets.length) return null;

    const scope = document.querySelector('[role="main"]') || document.body;
    const rows = Array.from(scope.querySelectorAll('[role="row"], [role="listitem"], [role="link"], [role="button"], a[href^="/messages"]'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden], [role="grid"]'));
    for (const targetName of nameTargets) {
      const lower = targetName.toLowerCase();
      const hit = rows.find((el) => {
        const txt = String(el.textContent || '').trim().toLowerCase();
        if (!txt) return false;
        return txt === lower || txt.startsWith(lower) || txt.includes(lower);
      });
      if (hit) {
        dmRowIndex?.set?.(tid, hit);
        return hit;
      }
    }
    return null;
  }

  function navigateMessages() {
    if (isOnMessagesPage()) return true;
    const pick = findMessagesNavControl();
    if (pick) {
      clickWithoutWindowScroll(pick);
      return true;
    }
    return false;
  }

  function openDmThread(threadId, _opts = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return false;
    if (getDmThreadId() === tid) return true;
    const el = findNativeDmThreadEl(tid);
    if (el) {
      clickWithoutWindowScroll(el);
      return true;
    }
    return false;
  }

  async function ensureNativeDmPage({ timeoutMs = 2500 } = {}) {
    if (isOnMessagesPage()) return true;
    if (dmPageNavInFlight) return dmPageNavInFlight;

    const task = (async () => {
      const deadline = Date.now() + timeoutMs;
      let clickedAt = 0;
      const tryClick = () => {
        const ctrl = findMessagesNavControl();
        if (ctrl) {
          clickWithoutWindowScroll(ctrl);
          clickedAt = Date.now();
          return true;
        }
        return false;
      };
      tryClick();

      while (Date.now() < deadline) {
        if (isOnMessagesPage()) return true;
        if (!clickedAt || Date.now() - clickedAt >= 450) {
          tryClick();
        }
        await waitMs(80);
      }
      return isOnMessagesPage();
    })().finally(() => {
      dmPageNavInFlight = null;
    });

    dmPageNavInFlight = task;
    return task;
  }

  async function ensureNativeDmThread(threadId, { timeoutMs = 3000 } = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return ensureNativeDmPage({ timeoutMs });

    const seq = ++dmThreadNavSeq;
    if (getDmThreadId() === tid && findDmScrollTargets().targets.length > 0) {
      return true;
    }

    const onDmPage = await ensureNativeDmPage({ timeoutMs: Math.min(2500, timeoutMs) });
    if (seq !== dmThreadNavSeq || !onDmPage) return false;

    const deadline = Date.now() + timeoutMs;
    let lastClickAt = 0;
    while (Date.now() < deadline) {
      if (seq !== dmThreadNavSeq || !isOnMessagesPage()) return false;
      const curTid = getDmThreadId();
      if (curTid === tid) {
        const { targets } = findDmScrollTargets();
        if (targets.length > 0) return true;
      } else if (!lastClickAt || Date.now() - lastClickAt >= 700) {
        const el = findNativeDmThreadEl(tid);
        if (el) {
          clickWithoutWindowScroll(el);
          lastClickAt = Date.now();
        }
      }
      await waitMs(100);
    }

    return Boolean(
      seq === dmThreadNavSeq &&
      isOnMessagesPage() &&
      getDmThreadId() === tid &&
      findDmScrollTargets().targets.length > 0
    );
  }

  function dmScrollContainers(grid) {
    const list = [];
    if (!grid) return list;
    const probes = [grid, grid.firstElementChild];
    let cur = grid.parentElement;
    for (let i = 0; i < 5 && cur && cur !== document.body; i++, cur = cur.parentElement) probes.push(cur);
    for (const el of probes) {
      if (!el) continue;
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || el === grid) && el.scrollHeight > el.clientHeight + 10) {
        list.push(el);
      }
    }
    return list.length ? list : [grid];
  }

  function activeDmGrid() {
    return Array.from(document.querySelectorAll('[role="grid"]'))
      .filter((g) => !isForeign(g) && !g.closest('[hidden]'))
      .find((g) => g.getBoundingClientRect().height >= 80) || null;
  }

  function findDmScrollTargets() {
    const grid = activeDmGrid();
    if (grid) {
      const fromGrid = dmScrollContainers(grid).filter((el) => el && el.scrollHeight > el.clientHeight + 10);
      if (fromGrid.length) return { grid, targets: fromGrid };
    }
    const scope = document.querySelector('[role="main"]') || document.body;
    const candidates = Array.from(scope.querySelectorAll('[role="log"], [role="grid"], div'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden]'))
      .filter((el) => {
        if (el.scrollHeight <= el.clientHeight + 20) return false;
        const oy = getComputedStyle(el).overflowY;
        if (oy !== 'auto' && oy !== 'scroll') return false;
        const r = el.getBoundingClientRect();
        return r.height >= 120 && r.width >= 180;
      });
    candidates.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    const targets = candidates.length ? [candidates[0]] : (grid ? dmScrollContainers(grid) : []);
    return { grid: grid || targets[0] || null, targets };
  }

  async function loadOlderViaGraphql(tid, store, pageInfo) {
    extractDmTokensFromDom();
    const q = dmRelaySessionCache.olderMessagesQuery;
    const tokenReady = Boolean(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg);
    if (!q || !tokenReady || typeof fetch !== 'function') return null;

    const dir = getCursorDirection(q.cursorKey);
    if (dir === 'backward' && pageInfo?.hasPreviousPage === false && pageInfo?.fromInboxList === false && pageInfo?.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }
    if (dir === 'forward' && pageInfo?.hasNextPage === false && pageInfo?.fromInboxList === false && pageInfo?.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }

    const cursor = dir === 'backward'
      ? String(pageInfo?.startCursor || pageInfo?.cursor || '').trim()
      : (dir === 'forward'
        ? String(pageInfo?.endCursor || pageInfo?.cursor || '').trim()
        : String(pageInfo?.startCursor || pageInfo?.endCursor || pageInfo?.cursor || '').trim());
    const oldestTs = Number(pageInfo?.oldestTimestampMs || 0);
    const canUseCursor = Boolean(q.cursorKey && cursor);
    const canUseTs = Boolean(q.timestampKey && oldestTs > 0);
    if (!canUseCursor && !canUseTs) return null;

    const clearMismatchedQuery = (reason, extra = {}) => {
      dmRelaySessionCache.olderMessagesQuery = null;
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-PAGE]', {
          event: 'graphql-mismatch-fallback',
          reason,
          friendlyName: q.friendlyName,
          docId: q.docId,
          ...extra
        });
      }
    };

    const vars = cloneVarsWithDmParams(q, tid, canUseCursor ? cursor : '', canUseTs ? oldestTs : 0);
    const body = new URLSearchParams();
    body.set('doc_id', q.docId);
    body.set('fb_api_req_friendly_name', q.friendlyName);
    body.set('variables', JSON.stringify(vars));
    body.set('server_timestamps', 'true');
    body.set('fb_api_caller_class', 'RelayModern');
    if (dmRelaySessionCache.lsd) body.set('lsd', dmRelaySessionCache.lsd);
    if (dmRelaySessionCache.fbDtsg) body.set('fb_dtsg', dmRelaySessionCache.fbDtsg);

    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-FB-Friendly-Name': q.friendlyName,
      'X-IG-App-ID': '238260118697367'
    };
    if (dmRelaySessionCache.lsd) headers['X-FB-LSD'] = dmRelaySessionCache.lsd;
    if (typeof document !== 'undefined' && typeof document.cookie === 'string') {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      if (csrfMatch?.[1]) {
        try {
          headers['X-CSRFToken'] = decodeURIComponent(csrfMatch[1]);
        } catch (_) {
          headers['X-CSRFToken'] = csrfMatch[1];
        }
      }
    }

    const resp = await fetch(`${getBaseOrigin()}/api/graphql`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body.toString()
    });
    const finalUrl = String(resp?.url || '');
    if (resp?.status === 401 || resp?.status === 403 || /\/login(?:\/|\?|$)/i.test(finalUrl)) {
      return { ok: false, via: 'graphql', addedCount: 0, reason: 'session_expired' };
    }
    if (!resp || !resp.ok) {
      clearMismatchedQuery('http_error', { status: resp?.status || 0 });
      return null;
    }

    const rawText = await resp.text();
    const chunks = parseGraphqlResponseChunks(rawText);
    if (!chunks.length) {
      clearMismatchedQuery('empty_chunks');
      return null;
    }

    const hasGraphqlError = chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0);
    const { hasThreadsByFolder, hasMessages } = inspectDmResponsePayloads(chunks);
    if (hasThreadsByFolder || (!hasMessages && hasGraphqlError) || !hasMessages) {
      clearMismatchedQuery(hasGraphqlError ? 'graphql_errors' : (hasThreadsByFolder ? 'inbox_payload' : 'no_message_connection'), {
        hasThreadsByFolder,
        hasMessages
      });
      return null;
    }

    const reqMeta = {
      friendlyName: q.friendlyName,
      docId: q.docId,
      variables: vars,
      source: 'dm-graphql-older'
    };
    const beforeCount = (store?.getDmMessages?.(tid) || []).length;
    if (store) store.dmOlderWindowUntil = Date.now() + 4500;

    const pageDirection = (dir === 'backward' || dir === 'forward')
      ? dir
      : ((!canUseCursor && canUseTs) ? 'backward' : '');
    let gotThreadOutput = false;
    for (const chunk of chunks) {
      if (!chunk || typeof chunk !== 'object') continue;
      if (chunk.errors?.length && !chunk.data) continue;
      const res = ingestDmBatch(chunk, reqMeta, null, {
        targetThreadId: tid,
        source: 'dm-graphql-older',
        preferPrepend: true,
        pageDirection
      });
      const hasTidMsgs = Boolean(res?.batch?.collections?.dmMessageIdsByThreadId?.[tid]);
      const hasTidPageInfo = Boolean(res?.batch?.collections?.dmPageInfoByThreadId?.[tid]);
      if (hasTidMsgs || hasTidPageInfo) {
        gotThreadOutput = true;
      }
    }

    if (!gotThreadOutput) {
      clearMismatchedQuery('no_thread_output');
      return null;
    }

    const afterCount = (store?.getDmMessages?.(tid) || []).length;
    const addedCount = Math.max(0, afterCount - beforeCount);
    const nextPi = store?.getDmPageInfo?.(tid);
    if (TCO.isDevBuild?.()) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'load',
        via: 'graphql',
        friendlyName: q.friendlyName,
        docId: q.docId,
        threadIdKey: q.threadIdKey,
        cursorKey: q.cursorKey || null,
        timestampKey: q.timestampKey || null,
        addedCount,
        hasMore: nextPi?.hasMore
      });
    }
    return {
      ok: true,
      via: 'graphql',
      addedCount,
      hasMore: nextPi?.hasMore
    };
  }

  async function loadOlderViaSpaScroll(tid, store, beforeCount) {
    let { grid, targets } = findDmScrollTargets();
    if (!targets.length || (tid && getDmThreadId() !== tid)) {
      const ready = tid
        ? await ensureNativeDmThread(tid)
        : await ensureNativeDmPage();
      if (!ready) {
        return { ok: false, via: 'spa-scroll', addedCount: 0, hasMore: store?.getDmPageInfo?.(tid)?.hasMore };
      }
      ({ grid, targets } = findDmScrollTargets());
    }
    if (!targets.length) {
      return { ok: false, via: 'spa-scroll', addedCount: 0, hasMore: store?.getDmPageInfo?.(tid)?.hasMore };
    }

    const nudgeToOlderEdge = (el, toEdge) => {
      let colRev = false;
      try {
        const st = getComputedStyle(el);
        const childSt = el.firstElementChild ? getComputedStyle(el.firstElementChild) : null;
        colRev = st.flexDirection === 'column-reverse' || childSt?.flexDirection === 'column-reverse';
      } catch (_) {}

      const scrollable = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
      const awayDist = Math.min(360, Math.max(160, Math.floor(scrollable * 0.5)));

      if (colRev) {
        el.scrollTop = toEdge ? -el.scrollHeight : Math.min(0, -scrollable + awayDist);
      } else {
        el.scrollTop = toEdge ? 0 : Math.min(awayDist, scrollable);
      }
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
      if (toEdge && typeof WheelEvent === 'function') {
        try {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true }));
        } catch (_) {}
      }
    };

    if (store) store.dmOlderWindowUntil = Date.now() + 4500;
    for (const el of targets) nudgeToOlderEdge(el, false);
    const triggerOlder = () => {
      for (const el of targets) nudgeToOlderEdge(el, true);
      const spinner = grid?.querySelector('[role="status"], [role="progressbar"]');
      if (spinner) {
        try { spinner.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (_) {}
      }
    };
    await waitMs(90);
    triggerOlder();
    setTimeout(triggerOlder, 240);

    const pollDeadline = Date.now() + 2000;
    while (Date.now() < pollDeadline) {
      await waitMs(200);
      const curLen = (store?.getDmMessages?.(tid) || []).length;
      const curPi = store?.getDmPageInfo?.(tid);
      if (curLen > beforeCount || curPi?.hasMore === false) break;
    }

    const afterCount = (store?.getDmMessages?.(tid) || []).length;
    const addedCount = Math.max(0, afterCount - beforeCount);
    const nextPi = store?.getDmPageInfo?.(tid);
    if (TCO.isDevBuild?.()) {
      console.debug('[TCO-DM-PAGE]', {
        event: 'load',
        via: 'spa-scroll',
        addedCount,
        hasMore: nextPi?.hasMore
      });
    }
    return {
      ok: true,
      via: 'spa-scroll',
      addedCount,
      hasMore: nextPi?.hasMore
    };
  }

  async function loadOlderDm(threadId) {
    const store = TCO.Store?.getActive?.() || null;
    const tid = String(
      threadId ||
      store?.dmActiveThreadId ||
      getDmThreadId() ||
      ''
    ).trim();
    if (!tid) {
      return { ok: false, via: 'none', addedCount: 0, reason: 'no_thread' };
    }

    if (dmOlderInFlight.has(tid)) {
      return dmOlderInFlight.get(tid);
    }

    const pi = store?.getDmPageInfo?.(tid);
    if (pi && pi.hasMore === false) {
      return { ok: true, via: 'exhausted', addedCount: 0, hasMore: false };
    }

    const task = (async () => {
      const beforeCount = (store?.getDmMessages?.(tid) || []).length;
      store?.setDmPageLoading?.(tid, true);
      if (store) store.dmOlderWindowUntil = Date.now() + 4500;

      // Track 1: pure GraphQL pagination (zero background SPA switch)
      try {
        const gqlRes = await loadOlderViaGraphql(tid, store, pi);
        if (gqlRes) return gqlRes;
      } catch (err) {
        if (TCO.isDevBuild?.()) {
          console.debug('[TCO-DM-PAGE]', { event: 'graphql-fallback', error: String(err?.message || err) });
        }
      }

      // Track 2: SPA cold-start fallback (learns olderMessagesQuery via net-tap)
      return loadOlderViaSpaScroll(tid, store, beforeCount);
    })()
      .catch((err) => ({ ok: false, via: 'error', addedCount: 0, reason: String(err?.message || 'error') }))
      .finally(() => {
        dmOlderInFlight.delete(tid);
        store?.setDmPageLoading?.(tid, false);
      });

    dmOlderInFlight.set(tid, task);
    return task;
  }

  function scrollDmLatest() {
    const grid = activeDmGrid();
    if (!grid) return false;
    for (const el of dmScrollContainers(grid)) {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    return true;
  }

  let sendLocked = false;

  const normText = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function getAllBtnLabels(el) {
    if (!el) return [];
    const labels = new Set();
    const add = (val) => {
      const n = normText(val);
      if (n) labels.add(n);
    };
    add(controlLabel(el));
    add(el.getAttribute?.('aria-label'));
    add(el.getAttribute?.('title'));
    if (typeof el.querySelectorAll === 'function') {
      for (const svg of el.querySelectorAll('svg[aria-label]')) {
        add(svg.getAttribute?.('aria-label'));
      }
      for (const titleEl of el.querySelectorAll('svg title')) {
        add(titleEl.textContent);
      }
    }
    add(el.innerText);
    add(el.textContent);
    return Array.from(labels);
  }

  const REPLY_BTN_RE = /^(Reply|Reply to|Reply to message|回覆|回覆訊息|回复)$/i;
  const MORE_BTN_RE = /^(More|More options|更多|更多選項)$/i;
  const NON_REPLY_BTN_RE = /^(React|Emoji|Add reaction|Edit|Copy|Unsend|Delete|表情|心情|編輯|複製|收回|刪除)/i;
  const CANCEL_REPLY_RE = /^(Cancel reply|Remove reply|Cancel|Close|取消回覆|取消回复|移除回覆|取消|關閉|关闭)$/i;
  const REPLYING_TEXT_RE = /replying\s+to|正在回覆|回覆給|已選擇回覆/i;
  const PLACEHOLDER_MSG_RE = /^\[(Media|Attachment|Shared Post)\]$/i;

  function getVisibleSmallRowButtons(row) {
    if (!row || typeof row.querySelectorAll !== 'function') return [];
    return Array.from(row.querySelectorAll('button, [role="button"]'))
      .filter((b) => {
        if (isForeign(b) || b.closest?.('[hidden]')) return false;
        const r = b.getBoundingClientRect?.();
        return Boolean(r && r.width >= 16 && r.width <= 48 && r.height >= 16 && r.height <= 48);
      })
      .sort((a, b) => (a.getBoundingClientRect?.().left || 0) - (b.getBoundingClientRect?.().left || 0));
  }

  function hoverRowForToolbar(row) {
    if (!row) return;
    let bubble = row.querySelector?.('[dir="auto"]') || row.querySelector?.('a[href*="/post/"], a[href*="/t/"]') || null;
    if (!bubble && typeof row.querySelectorAll === 'function') {
      let bestArea = 0;
      for (const el of row.querySelectorAll('img, video')) {
        if (isForeign(el) || el.closest?.('[hidden]')) continue;
        const r = el.getBoundingClientRect?.();
        if (!r || r.width < 48 || r.height <= 0) continue;
        const area = r.width * r.height;
        if (area > bestArea) {
          bestArea = area;
          bubble = el;
        }
      }
    }
    if (!bubble) bubble = row;

    const hoverChain = [];
    let curHover = bubble;
    for (let depth = 0; depth < 10 && curHover; depth++) {
      hoverChain.push(curHover);
      if (curHover === row) break;
      curHover = curHover.parentElement;
    }
    if (!hoverChain.includes(row)) hoverChain.push(row);

    for (const node of hoverChain) {
      const rect = node.getBoundingClientRect?.();
      const clientX = rect ? rect.left + rect.width / 2 : 0;
      const clientY = rect ? rect.top + rect.height / 2 : 0;
      if (typeof PointerEvent === 'function') {
        for (const [evName, bubbles] of [['pointerover', true], ['pointerenter', false], ['pointermove', true]]) {
          try {
            node.dispatchEvent(new PointerEvent(evName, { bubbles, cancelable: true, clientX, clientY, pointerType: 'mouse' }));
          } catch (_) {}
        }
      }
      for (const [evName, bubbles] of [['mouseover', true], ['mouseenter', false], ['mousemove', true]]) {
        try {
          node.dispatchEvent(new MouseEvent(evName, { bubbles, cancelable: true, clientX, clientY }));
        } catch (_) {}
      }
    }
  }

  function pickRowMoreButton(row) {
    const smallBtns = getVisibleSmallRowButtons(row);
    if (!smallBtns.length) return null;

    const labeledHit = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)));
    if (labeledHit) return labeledHit;

    const structHit = smallBtns.find((b) => {
      const popup = String(b.getAttribute?.('aria-haspopup') || '').trim().toLowerCase();
      if (popup !== 'dialog') return false;
      const svg = b.querySelector?.('svg');
      if (!svg || typeof svg.querySelectorAll !== 'function') return false;
      return svg.querySelectorAll('path, circle, line, polyline, polygon, rect').length === 1;
    });
    return structHit || null;
  }

  function pickRowReplyButton(row) {
    const smallBtns = getVisibleSmallRowButtons(row);
    if (!smallBtns.length) return null;

    const labeledHit = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => REPLY_BTN_RE.test(lbl)));
    if (labeledHit) return labeledHit;

    const candidates = smallBtns.filter((b) => {
      const labels = getAllBtnLabels(b);
      if (labels.some((lbl) => MORE_BTN_RE.test(lbl) || NON_REPLY_BTN_RE.test(lbl))) return false;
      const popup = String(b.getAttribute?.('aria-haspopup') || '').trim().toLowerCase();
      if (popup === 'dialog' || popup === 'menu') return false;
      if (!b.querySelector?.('svg')) return false;
      return true;
    });
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0];

    const singlePrim = candidates.filter((b) => {
      const svg = b.querySelector?.('svg');
      if (!svg || typeof svg.querySelectorAll !== 'function') return false;
      return svg.querySelectorAll('path, circle, line, polyline, polygon, rect').length === 1;
    });
    let pool = singlePrim.length ? singlePrim : candidates;
    if (pool.length === 1) return pool[0];
    const moreBtn = pickRowMoreButton(row);
    if (moreBtn) {
      const shared = pool.filter((b) =>
        (moreBtn.parentElement && b.parentElement === moreBtn.parentElement) ||
        (moreBtn.parentElement?.parentElement && b.parentElement?.parentElement === moreBtn.parentElement.parentElement)
      );
      if (shared.length) pool = shared;
      if (pool.length === 1) return pool[0];
    }
    if (smallBtns.length === 3 && pool.includes(smallBtns[1])) return smallBtns[1];
    return pool[0];
  }

  function findNativeMsgRow(msgId, fallbackText = '') {
    const isValidRow = (el) => {
      if (!el || !document.contains(el) || isForeign(el) || el.closest?.('[hidden]')) return false;
      const r = el.getBoundingClientRect?.();
      return Boolean(r && r.height >= 16);
    };

    const cached = msgId ? dmRowIndex.get(msgId) : null;
    if (isValidRow(cached)) return cached;

    const grid = activeDmGrid();
    if (!grid) return null;

    let rawRows = grid.firstElementChild ? Array.from(grid.firstElementChild.children) : [];
    if (!rawRows.length && typeof grid.querySelectorAll === 'function') {
      rawRows = Array.from(grid.querySelectorAll('[role="row"]'));
    }
    const rows = rawRows.filter(isValidRow);
    if (!rows.length) return null;

    const tid = getDmThreadId();
    const targetMsg = tid && msgId ? (TCO.Store?.getDmMessages?.(tid) || []).find((m) => m.id === msgId) : null;
    const msgTextNorm = normText(targetMsg?.text);
    const fbNorm = normText(fallbackText);
    const needle = msgTextNorm || (fbNorm && !PLACEHOLDER_MSG_RE.test(fbNorm) ? fbNorm : '');

    let matched = null;
    if (needle) {
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        const autoNodes = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('[dir="auto"]')) : [];
        const hasExactAuto = autoNodes.some((n) => normText(n.innerText || n.textContent) === needle);
        if (hasExactAuto || normText(r.innerText || r.textContent) === needle) {
          matched = r;
          break;
        }
      }
      if (!matched) {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (normText(r.innerText || r.textContent).includes(needle)) {
            matched = r;
            break;
          }
        }
      }
    } else if (Array.isArray(targetMsg?.media) && targetMsg.media.length) {
      const mediaUrl = String(targetMsg.media[0]?.url || targetMsg.media[0]?.poster || '').trim();
      const basePath = mediaUrl.split(/[?#]/)[0];
      const token = basePath.split('/').pop() || '';
      if (token.length >= 10) {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          const mediaEls = typeof r.querySelectorAll === 'function'
            ? Array.from(r.querySelectorAll('img[src], video[src], video[poster]'))
            : [];
          const hit = mediaEls.some((el) => {
            const src = String(el.getAttribute?.('src') || el.src || '');
            const poster = String(el.getAttribute?.('poster') || el.poster || '');
            return src.includes(token) || poster.includes(token);
          });
          if (hit) {
            matched = r;
            break;
          }
        }
      }
    }

    if (!matched && Array.isArray(targetMsg?.sharedPosts) && targetMsg.sharedPosts.length) {
      const sharedList = targetMsg.sharedPosts;
      // (a) Post code link
      for (const sp of sharedList) {
        if (!sp?.url) continue;
        const m = String(sp.url).match(/\/(?:post|t)\/([A-Za-z0-9_-]+)/i);
        const code = m?.[1] || '';
        if (!code) continue;
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          const links = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('a[href]')) : [];
          if (links.some((a) => {
            const href = String(a.getAttribute?.('href') || a.href || '');
            return href.includes(`/post/${code}`) || href.includes(`/t/${code}`);
          })) {
            matched = r;
            break;
          }
        }
        if (matched) break;
      }
      // (b) Truncation-tolerant summary text
      if (!matched) {
        for (const sp of sharedList) {
          const cleanSummary = normText(sp?.text).replace(/(?:…|\.\.\.)+$/g, '').trim();
          if (cleanSummary.length < 4) continue;
          const prefix24 = cleanSummary.length > 28 ? cleanSummary.slice(0, 24) : '';
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const rowTxt = normText(r.innerText || r.textContent);
            if (rowTxt.includes(cleanSummary) || (prefix24 && rowTxt.includes(prefix24))) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
      // (c) Thumbnail filename token
      if (!matched) {
        for (const sp of sharedList) {
          const thumbUrl = String(sp?.thumb || '').trim();
          const token = thumbUrl.split(/[?#]/)[0].split('/').pop() || '';
          if (token.length < 10) continue;
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const imgs = typeof r.querySelectorAll === 'function' ? Array.from(r.querySelectorAll('img[src]')) : [];
            if (imgs.some((img) => String(img.getAttribute?.('src') || img.src || '').includes(token))) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
      // (d) Author fallback (only when a-c all miss)
      if (!matched) {
        for (const sp of sharedList) {
          const author = String(sp?.author || '').replace(/^@+/, '').trim();
          if (author.length < 3) continue;
          const wordRe = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegex(author)}(?:$|[^A-Za-z0-9_])`, 'i');
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            const rowTxt = normText(r.innerText || r.textContent);
            if (rowTxt.toLowerCase().includes(`@${author.toLowerCase()}`) || wordRe.test(rowTxt)) {
              matched = r;
              break;
            }
          }
          if (matched) break;
        }
      }
    }

    if (matched && msgId) dmRowIndex.set(msgId, matched);
    return matched;
  }

  async function armNativeReply(msgId, fallbackText = '') {
    const logDevDiag = (info) => {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-REPLY]', info);
      }
    };

    const row = findNativeMsgRow(msgId, fallbackText);
    if (!row) {
      logDevDiag({
        step: 'find-row',
        foundRow: false,
        smallBtnCount: 0,
        clickedMode: null,
        composerBtnsAfter: 0,
        newBtnCount: 0,
        textGrew: false
      });
      return { ok: false, reason: 'no-reply-target' };
    }

    const closeAnyMenu = () => {
      try {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true
        }));
      } catch (_) {}
    };

    const findComposerScope = () => {
      const box = findDmInput();
      if (!box) return null;
      let best = box.parentElement || box;
      let cur = box.parentElement;
      for (let depth = 0; depth < 7 && cur && cur !== document.body && !isForeign(cur); depth++) {
        if (typeof cur.querySelector === 'function' && cur.querySelector('[role="grid"]')) break;
        best = cur;
        cur = cur.parentElement;
      }
      return best;
    };

    hoverRowForToolbar(row);

    let replyBtn = null;
    const inlineStart = Date.now();
    while (Date.now() - inlineStart < 450) {
      replyBtn = pickRowReplyButton(row);
      if (replyBtn) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const scopeBefore = findComposerScope();
    const beforeBtns = new Set(
      scopeBefore && typeof scopeBefore.querySelectorAll === 'function'
        ? Array.from(scopeBefore.querySelectorAll('button, [role="button"]'))
        : []
    );
    const beforeText = scopeBefore ? normText(scopeBefore.innerText || scopeBefore.textContent) : '';

    let clickedMode = null;
    if (replyBtn) {
      try {
        replyBtn.click();
        clickedMode = 'inline';
      } catch (_) {}
    } else {
      const smallBtns = getVisibleSmallRowButtons(row);
      const moreBtn = smallBtns.find((b) => getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)))
        || Array.from(row.querySelectorAll('button, [role="button"]'))
          .find((b) => !isForeign(b) && !b.closest?.('[hidden]') && getAllBtnLabels(b).some((lbl) => MORE_BTN_RE.test(lbl)))
        || null;
      if (moreBtn) {
        try {
          moreBtn.click();
          const menuStart = Date.now();
          let menuReply = null;
          while (Date.now() - menuStart < 300) {
            menuReply = Array.from(document.querySelectorAll('[role="menuitem"], button, [role="button"]')).find((el) => {
              if (isForeign(el) || el.closest?.('[hidden]') || row.contains(el)) return false;
              const r = el.getBoundingClientRect?.();
              if (!r || !r.width || !r.height) return false;
              return getAllBtnLabels(el).some((lbl) => REPLY_BTN_RE.test(lbl));
            }) || null;
            if (menuReply) break;
            await new Promise((r) => setTimeout(r, 50));
          }
          if (menuReply) {
            menuReply.click();
            clickedMode = 'more-menu';
          } else {
            closeAnyMenu();
          }
        } catch (_) {}
      }
    }

    if (!clickedMode) {
      closeAnyMenu();
      logDevDiag({
        step: 'find-reply-btn',
        foundRow: true,
        smallBtnCount: getVisibleSmallRowButtons(row).length,
        clickedMode: null,
        composerBtnsAfter: 0,
        newBtnCount: 0,
        textGrew: false
      });
      return { ok: false, reason: 'no-reply-target' };
    }

    let lastAfterCount = 0;
    let lastNewCount = 0;
    let lastTextGrew = false;
    const confirmStart = Date.now();
    while (Date.now() - confirmStart < 900) {
      const scope = (scopeBefore && document.contains(scopeBefore)) ? scopeBefore : findComposerScope();
      if (scope && typeof scope.querySelectorAll === 'function') {
        const afterBtns = Array.from(scope.querySelectorAll('button, [role="button"]'))
          .filter((b) => !isForeign(b) && !b.closest?.('[hidden]'));
        lastAfterCount = afterBtns.length;
        const newBtns = afterBtns.filter((b) => !beforeBtns.has(b));
        lastNewCount = newBtns.length;
        const hasCancelBtn = afterBtns.some((b) => getAllBtnLabels(b).some((lbl) => CANCEL_REPLY_RE.test(lbl)));
        const afterText = normText(scope.innerText || scope.textContent);
        const textGrew = afterText.length > beforeText.length && REPLYING_TEXT_RE.test(afterText);
        lastTextGrew = textGrew;
        if (hasCancelBtn || newBtns.length > 0 || textGrew) {
          return { ok: true };
        }
      }
      await new Promise((r) => setTimeout(r, 60));
    }

    if (clickedMode === 'more-menu') closeAnyMenu();
    logDevDiag({
      step: 'confirm-reply',
      foundRow: true,
      smallBtnCount: getVisibleSmallRowButtons(row).length,
      clickedMode,
      composerBtnsAfter: lastAfterCount,
      newBtnCount: lastNewCount,
      textGrew: lastTextGrew
    });
    return { ok: false, reason: 'no-reply-target' };
  }

  function dedupeDmFiles(files) {
    if (!Array.isArray(files) || !files.length) return [];
    const out = [];
    const seenRefs = new Set();
    const seenSigs = new Set();
    for (const f of files) {
      if (!f) continue;
      if (typeof f.type === 'string' && f.type && !/^image\//i.test(f.type)) continue;
      if (seenRefs.has(f)) continue;
      seenRefs.add(f);
      const name = String(f.name || '');
      const size = Number(f.size || 0);
      if (size > 0 || name) {
        const sig = `${name}|${size}|${String(f.type || '')}|${Number(f.lastModified || 0)}`;
        if (seenSigs.has(sig)) continue;
        seenSigs.add(sig);
      }
      out.push(f);
    }
    return out;
  }

  async function attachFilesToNativeDm(files) {
    const validFiles = dedupeDmFiles(files);
    if (!validFiles.length) return { ok: false, reason: 'no-file-input' };

    let dt;
    try {
      dt = new DataTransfer();
      for (const f of validFiles) dt.items.add(f);
    } catch (_) {
      return { ok: false, reason: 'no-file-input' };
    }

    const box = findDmInput();
    const pickFileInput = (scope) => {
      if (!scope || isForeign(scope)) return null;
      const inputs = Array.from(scope.querySelectorAll('input[type="file"]')).filter((el) => !isForeign(el));
      if (!inputs.length) return null;
      return inputs.find((el) => /image/i.test(el.getAttribute('accept') || '')) || inputs[0];
    };

    let fileInput = null;
    if (box) {
      let cur = box.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body && !isForeign(cur); depth++) {
        fileInput = pickFileInput(cur);
        if (fileInput) break;
        cur = cur.parentElement;
      }
    }
    if (!fileInput) {
      const mainScope = document.querySelector('[role="main"]');
      if (mainScope && !isForeign(mainScope)) {
        fileInput = pickFileInput(mainScope);
      }
    }

    let triggered = false;
    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        triggered = true;
      } catch (_) {}
    }

    if (!triggered && box) {
      try {
        try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
        box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        triggered = true;
      } catch (_) {}
    }

    if (!triggered) return { ok: false, reason: 'no-file-input' };

    await new Promise((r) => setTimeout(r, 350));
    return { ok: true };
  }

  function insertAndSubmitDmBox(box, cleanText, opts = {}) {
    const allowEmpty = Boolean(opts?.allowEmpty);
    const timeoutMs = Number(opts?.timeoutMs) > 0 ? Number(opts.timeoutMs) : 450;
    const clean = String(cleanText || '').trim();

    if (!opts?.lockAlreadyHeld) {
      sendLocked = true;
    }
    let released = false;
    let submitted = false;
    let lockTimer = null;
    const unlock = () => {
      if (released) return;
      released = true;
      if (lockTimer) {
        clearTimeout(lockTimer);
        lockTimer = null;
      }
      sendLocked = false;
    };
    lockTimer = setTimeout(unlock, timeoutMs);

    let scheduled = false;
    try {
      setTimeout(() => {
        let handedOff = false;
        try {
          if (!document.contains(box)) return;
          try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
          if (clean) {
            const sel = window.getSelection();
            if (sel) {
              const range = document.createRange();
              range.selectNodeContents(box);
              sel.removeAllRanges();
              sel.addRange(range);
            }

            try { document.execCommand('insertText', false, clean); } catch (_) {}
          }

          const submit = () => {
            if (submitted) return;
            submitted = true;
            let blurScheduled = false;
            try {
              if (!document.contains(box)) return;
              if (!allowEmpty && !(box.textContent || '').trim()) return;
              const br = box.getBoundingClientRect();
              const sendBtn = Array.from(document.querySelectorAll('button, [role="button"]'))
                .filter((b) => !isForeign(b) && !b.closest('[hidden]'))
                .find((b) => {
                  const r = b.getBoundingClientRect();
                  if (!r.width || !r.height || Math.abs(r.top - br.top) > 60) return false;
                  const lbl = controlLabel(b);
                  const txt = (b.innerText || b.textContent || '').trim();
                  return /^(Send|傳送|發送)$/i.test(lbl) || /^(Send|傳送|發送)$/i.test(txt);
                });

              if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
                sendBtn.click();
              } else {
                box.dispatchEvent(new KeyboardEvent('keydown', {
                  key: 'Enter',
                  code: 'Enter',
                  keyCode: 13,
                  which: 13,
                  bubbles: true,
                  cancelable: true
                }));
              }

              setTimeout(() => {
                try {
                  try { box.blur(); } catch (_) {}
                  scrollDmLatest();
                } catch (err) {
                  console.warn('[TCO] sendDm error:', err);
                } finally {
                  unlock();
                }
              }, 60);
              blurScheduled = true;
            } catch (err) {
              console.warn('[TCO] sendDm error:', err);
            } finally {
              if (!blurScheduled) unlock();
            }
          };

          if (!clean && allowEmpty) {
            handedOff = true;
            submit();
          } else {
            // Wait for Lexical async DOM reconciliation before checking fallback paste.
            setTimeout(() => {
              let pasteHandedOff = false;
              try {
                if (!document.contains(box)) return;
                if (clean && !(box.textContent || '').trim()) {
                  try {
                    const dt = new DataTransfer();
                    dt.setData('text/plain', clean);
                    box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
                  } catch (_) {}
                  setTimeout(submit, 60);
                  pasteHandedOff = true;
                } else {
                  pasteHandedOff = true;
                  submit();
                }
              } catch (err) {
                console.warn('[TCO] sendDm error:', err);
              } finally {
                if (!pasteHandedOff) unlock();
              }
            }, 55);
            handedOff = true;
          }
        } catch (err) {
          console.warn('[TCO] sendDm error:', err);
        } finally {
          if (!handedOff) unlock();
        }
      }, 25);
      scheduled = true;

      return { ok: true };
    } catch (err) {
      console.warn('[TCO] sendDm error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      if (!scheduled) unlock();
    }
  }

  function sendDm(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, reason: 'empty' };
    if (opts && opts.threadId && isOnMessagesPage() && getDmThreadId() && getDmThreadId() !== String(opts.threadId)) {
      return { ok: false, reason: 'wrong_thread' };
    }
    if (sendLocked) return { ok: false, reason: 'busy' };
    const box = findDmInput();
    if (!box) return { ok: false, reason: 'no-input' };
    return insertAndSubmitDmBox(box, clean, { allowEmpty: false, timeoutMs: 450 });
  }

  async function sendDmMessage({ threadId, text = '', replyToId = '', replyToText = '', files = [] } = {}) {
    const clean = String(text || '').trim();
    const validFiles = dedupeDmFiles(Array.isArray(files) ? files.filter(Boolean) : []);
    if (!clean && !validFiles.length) return { ok: false, reason: 'empty' };
    if (sendLocked) return { ok: false, reason: 'busy' };

    sendLocked = true;
    let handedOffToSubmit = false;
    try {
      const targetTid = threadId ? String(threadId).trim() : '';
      if (targetTid && getDmThreadId() !== targetTid) {
        await ensureNativeDmThread(targetTid);
        if (getDmThreadId() !== targetTid) {
          return { ok: false, reason: 'wrong_thread' };
        }
      }

      const box = findDmInput();
      if (!box) return { ok: false, reason: 'no-input' };

      if (replyToId) {
        const armed = await armNativeReply(replyToId, replyToText);
        if (!armed?.ok) return { ok: false, reason: 'no-reply-target' };
      }

      if (validFiles.length) {
        const attached = await attachFilesToNativeDm(validFiles);
        if (!attached?.ok) return attached;
      }

      handedOffToSubmit = true;
      return insertAndSubmitDmBox(box, clean, {
        allowEmpty: validFiles.length > 0,
        timeoutMs: 2500,
        lockAlreadyHeld: true
      });
    } finally {
      if (!handedOffToSubmit) {
        sendLocked = false;
      }
    }
  }

  async function unsendDm(msgId, opts = {}) {
    const logUnsendDiag = (info) => {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO-DM-UNSEND]', info);
      }
    };
    const closeAnyMenu = () => {
      try {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true
        }));
      } catch (_) {}
    };

    const targetTid = opts?.threadId ? String(opts.threadId).trim() : '';
    if (targetTid && getDmThreadId() !== targetTid) {
      await ensureNativeDmThread(targetTid);
      if (getDmThreadId() !== targetTid) {
        return { ok: false, reason: 'wrong_thread' };
      }
    }

    const row = findNativeMsgRow(msgId, opts?.fallbackText || '');
    if (!row) {
      logUnsendDiag({
        step: 'find-row',
        foundRow: false,
        hasMoreBtn: false,
        menuItemLabels: [],
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'detached' };
    }

    hoverRowForToolbar(row);
    let moreBtn = null;
    const moreStart = Date.now();
    while (Date.now() - moreStart < 450) {
      moreBtn = pickRowMoreButton(row);
      if (moreBtn) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    if (!moreBtn) {
      logUnsendDiag({
        step: 'find-more',
        foundRow: true,
        hasMoreBtn: false,
        menuItemLabels: [],
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'no-more' };
    }

    const UNSEND_PAT = /^(Unsend|Unsend message|收回|收回訊息|取消傳送|撤回)$/i;
    const CONFIRM_PAT = /^(Unsend|Unsend message|Confirm|收回|收回訊息|確定|確認|取消傳送|撤回)$/i;

    const pickControl = (scope, pat, exclude) =>
      Array.from(scope.querySelectorAll('[role="menuitem"], [role="button"], button')).find((el) => {
        if (isForeign(el) || el.closest?.('[hidden]')) return false;
        if (exclude && (exclude === el || exclude.contains?.(el))) return false;
        const r = el.getBoundingClientRect?.();
        if (!r || !r.width || !r.height) return false;
        return getAllBtnLabels(el).some((lbl) => pat.test(lbl));
      }) || null;

    const collectVisibleLabels = (scope, exclude) =>
      Array.from(scope.querySelectorAll('[role="menuitem"], [role="button"], button'))
        .filter((el) => {
          if (isForeign(el) || el.closest?.('[hidden]')) return false;
          if (exclude && (exclude === el || exclude.contains?.(el))) return false;
          const r = el.getBoundingClientRect?.();
          return Boolean(r && r.width && r.height);
        })
        .slice(0, 12)
        .map((el) => getAllBtnLabels(el).slice(0, 2).join('/'))
        .filter(Boolean);

    try {
      moreBtn.click();
    } catch (_) {
      return { ok: false, reason: 'click-failed' };
    }

    let menuItem = null;
    const menuStart = Date.now();
    while (Date.now() - menuStart < 800) {
      menuItem = pickControl(document, UNSEND_PAT, row);
      if (menuItem) break;
      await new Promise((r) => setTimeout(r, 60));
    }

    if (!menuItem) {
      const menuItemLabels = collectVisibleLabels(document, row);
      closeAnyMenu();
      logUnsendDiag({
        step: 'find-unsend-item',
        foundRow: true,
        hasMoreBtn: true,
        menuItemLabels,
        dialogCount: 0,
        dialogBtnLabels: []
      });
      return { ok: false, reason: 'no-unsend' };
    }

    try {
      menuItem.click();
    } catch (err) {
      console.warn('[TCO] unsendDm error:', err);
      return { ok: false, reason: 'exception' };
    }

    let lastDialogs = [];
    const confirmStart = Date.now();
    while (Date.now() - confirmStart < 1200) {
      lastDialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
        .filter((d) => !isForeign(d) && !d.closest?.('[hidden]'));
      for (const d of lastDialogs) {
        const btn = pickControl(d, UNSEND_PAT, null) || pickControl(d, CONFIRM_PAT, null);
        if (btn) {
          try {
            btn.click();
            return { ok: true };
          } catch (err) {
            console.warn('[TCO] unsendDm error:', err);
            return { ok: false, reason: 'exception' };
          }
        }
      }
      await new Promise((r) => setTimeout(r, 75));
    }

    if (!document.contains(row)) {
      return { ok: true };
    }

    const dialogBtnLabels = lastDialogs.flatMap((d) => collectVisibleLabels(d, null)).slice(0, 12);
    logUnsendDiag({
      step: 'confirm-dialog',
      foundRow: true,
      hasMoreBtn: true,
      menuItemLabels: [],
      dialogCount: lastDialogs.length,
      dialogBtnLabels
    });
    return { ok: false, reason: 'dialog-no-confirm' };
  }

  const POLL_DM_ACTIVE_MS = 8000;
  const POLL_BG_VISIBLE_MS = 30000;
  const POLL_HIDDEN_MS = 60000;
  const VISIBILITY_RESYNC_GAP_MS = 5000;

  let pollActive = false;
  let isPolling = false;
  let pollTimer = null;
  let pollScheduledMs = 0;
  let lastPollAt = 0;
  let pollStateGetter = null;
  let pollVisBound = false;

  function getPollTarget() {
    const state = typeof pollStateGetter === 'function' ? (pollStateGetter() || {}) : {};
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    if (!visible) {
      return { intervalMs: POLL_HIDDEN_MS, fetchThread: false, activeThreadId: '' };
    }
    if (state.isDmView) {
      const tid = String(state.activeThreadId || '').trim();
      return { intervalMs: POLL_DM_ACTIVE_MS, fetchThread: Boolean(tid), activeThreadId: tid };
    }
    return { intervalMs: POLL_BG_VISIBLE_MS, fetchThread: false, activeThreadId: '' };
  }

  function scheduleNextPoll(delayOverride = null) {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!pollActive) {
      pollScheduledMs = 0;
      return;
    }
    const target = getPollTarget();
    const waitMs = typeof delayOverride === 'number' ? delayOverride : target.intervalMs;
    pollScheduledMs = waitMs;
    pollTimer = setTimeout(runPollTick, waitMs);
  }

  function isPollBetaEnabled() {
    if (typeof pollStateGetter === 'function') {
      const st = pollStateGetter();
      if (st && typeof st.betaActive === 'boolean') return st.betaActive;
    }
    return Boolean(TCO.isBetaActive?.(TCO.Store?.getActive?.()?.config));
  }

  function runPollTick() {
    pollTimer = null;
    if (!pollActive || !isPollBetaEnabled()) {
      stopDmPolling();
      return;
    }
    if (isPolling) {
      scheduleNextPoll();
      return;
    }

    const target = getPollTarget();
    isPolling = true;
    const tasks = [fetchDmInbox()];
    if (target.fetchThread && target.activeThreadId) {
      tasks.push(fetchDmThreadMessages(target.activeThreadId));
    }

    Promise.all(tasks.map((p) => Promise.resolve(p).catch(() => null)))
      .finally(() => {
        isPolling = false;
        lastPollAt = Date.now();
        if (pollActive) scheduleNextPoll();
      });
  }

  function onPollVisibilityChange() {
    if (!pollActive) return;
    if (document.visibilityState === 'visible') {
      if (Date.now() - lastPollAt > VISIBILITY_RESYNC_GAP_MS) {
        if (pollTimer !== null) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        runPollTick();
      } else {
        scheduleNextPoll();
      }
      return;
    }
    scheduleNextPoll();
  }

  function startDmPolling(getState) {
    pollStateGetter = typeof getState === 'function' ? getState : null;
    if (!isPollBetaEnabled()) return false;
    if (pollActive) {
      pokeDmPolling();
      return true;
    }
    pollActive = true;
    if (!pollVisBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = true;
    }
    scheduleNextPoll(1500);
    return true;
  }

  function pokeDmPolling() {
    if (!pollActive || isPolling) return;
    const { intervalMs } = getPollTarget();
    if (intervalMs !== pollScheduledMs) {
      scheduleNextPoll();
    }
  }

  function stopDmPolling() {
    pollActive = false;
    pollScheduledMs = 0;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (pollVisBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = false;
    }
  }

  function ensureDmThreadsLoaded() {
    const existing = TCO.Store?.getDmThreads?.() || [];
    if (existing.length > 0) {
      return Promise.resolve({ ok: true, cached: true, threads: existing });
    }
    return fetchDmInbox().then((res) => ({
      ...(res || { ok: false }),
      threads: TCO.Store?.getDmThreads?.() || []
    }));
  }

  function sharePostToDm({ postId, postPk, threadId, recipientFbid, textBody } = {}) {
    if (typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: 'unavailable' });
    }
    const rawPk = String(
      postPk ||
      TCO.Store?.getPost?.(postId)?.pk ||
      TCO.FeedAdapter?.getMediaPkByCode?.(postId) ||
      ''
    ).trim();
    const threadsPostIgid = rawPk.split('_')[0].trim();
    if (!/^\d+$/.test(threadsPostIgid)) {
      return Promise.resolve({ ok: false, reason: 'missing_media_id' });
    }

    const tid = String(threadId || '').trim();
    const rFbid = String(recipientFbid || '').trim();
    if (!tid && !rFbid) {
      return Promise.resolve({ ok: false, reason: 'missing_recipient' });
    }

    ensureDmRelayTokens();
    const cached = dmRelaySessionCache.sharePostQuery;
    const query = cached && cached.docId ? cached : DEFAULT_SHARE_POST_TO_DM_QUERY;
    const feedPv = TCO.FeedAdapter?.getRelayPvFlags?.() || {};
    const mergedPv = { ...REQUIRED_SHARE_POST_PV_FLAGS };
    for (const key of Object.keys(REQUIRED_SHARE_POST_PV_FLAGS)) {
      if (feedPv[key] !== undefined) mergedPv[key] = feedPv[key];
      if (dmRelaySessionCache.pvFlags && dmRelaySessionCache.pvFlags[key] !== undefined) {
        mergedPv[key] = dmRelaySessionCache.pvFlags[key];
      }
    }
    if (query.pvFlags && typeof query.pvFlags === 'object') {
      for (const [k, v] of Object.entries(query.pvFlags)) {
        if (v !== undefined) mergedPv[k] = v;
      }
    }
    for (const [k, defVal] of Object.entries(REQUIRED_SHARE_POST_PV_FLAGS)) {
      if (mergedPv[k] === undefined) mergedPv[k] = defVal;
    }
    const trimmedNote = (typeof textBody === 'string' && textBody.trim()) ? textBody.trim() : null;
    const otid = generateOfflineThreadingId();
    const variables = {
      ...mergedPv,
      threads_post_igid: threadsPostIgid,
      thread_fbid: tid || null,
      recipient_fbids: (!tid && rFbid) ? [rFbid] : null,
      text_body: trimmedNote,
      offline_threading_id: otid,
      forwarded_message_id: null,
      xma_context: null,
      logging_data: { nav_chain: 'BarcelonaHomeRoot:ig_text_feed_timeline:1:via_cold_start' }
    };

    const body = new URLSearchParams();
    body.set('fb_api_caller_class', 'RelayModern');
    body.set('fb_api_req_friendly_name', query.friendlyName || DEFAULT_SHARE_POST_TO_DM_QUERY.friendlyName);
    body.set('doc_id', query.docId || DEFAULT_SHARE_POST_TO_DM_QUERY.docId);
    body.set('variables', JSON.stringify(variables));
    if (dmRelaySessionCache.lsd) body.set('lsd', dmRelaySessionCache.lsd);
    if (dmRelaySessionCache.fbDtsg) body.set('fb_dtsg', dmRelaySessionCache.fbDtsg);

    const meta = {
      source: 'dm-share-post',
      friendlyName: query.friendlyName || DEFAULT_SHARE_POST_TO_DM_QUERY.friendlyName,
      docId: query.docId || DEFAULT_SHARE_POST_TO_DM_QUERY.docId,
      variables
    };

    try {
      return fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (finalUrl && /\/login(?:\/|\?|$)/i.test(finalUrl)) {
            return { __tcoShareError: 'session_expired' };
          }
          if (!resp || !resp.ok) {
            return { __tcoShareError: 'graphql_error' };
          }
          return resp.text();
        })
        .then((raw) => {
          if (raw && typeof raw === 'object' && raw.__tcoShareError) {
            return { ok: false, reason: raw.__tcoShareError };
          }
          const chunks = parseGraphqlResponseChunks(String(raw || ''));
          if (!chunks.length) {
            return { ok: false, reason: 'graphql_error' };
          }
          let sharePayload = null;
          let shareChunk = null;
          for (const chunk of chunks) {
            if (Array.isArray(chunk?.errors) && chunk.errors.length > 0) {
              return { ok: false, reason: 'graphql_error' };
            }
            if (chunk?.data && chunk.data.send_slide_threads_post_share) {
              sharePayload = chunk.data.send_slide_threads_post_share;
              shareChunk = chunk;
            }
          }
          if (!sharePayload || !shareChunk) {
            return { ok: false, reason: 'graphql_error' };
          }
          const msgNode =
            sharePayload.message ||
            sharePayload.slide_message ||
            sharePayload.node ||
            sharePayload;
          const miNode = (msgNode?.as_micg_interface && typeof msgNode.as_micg_interface === 'object')
            ? msgNode.as_micg_interface
            : msgNode;
          const messageId = String(
            miNode?.message_id ||
            miNode?.id ||
            msgNode?.id ||
            miNode?.offline_threading_id ||
            otid
          ).trim();
          const resolvedTid = String(
            sharePayload.thread_fbid ||
            sharePayload.thread_id ||
            sharePayload.thread?.id ||
            sharePayload.thread?.thread_fbid ||
            miNode?.thread_fbid ||
            miNode?.thread_id ||
            tid ||
            ''
          ).trim();

          try {
            ingestDmBatch(shareChunk, meta, null, {
              source: 'dm-share-post',
              targetThreadId: resolvedTid
            });
            if (resolvedTid && TCO.Store?.entities?.dmThreads?.[resolvedTid]) {
              const prevThread = TCO.Store.entities.dmThreads[resolvedTid];
              const now = Date.now();
              TCO.Store.upsertDmData({
                threads: [{
                  ...prevThread,
                  preview: trimmedNote || '[Shared Post]',
                  lastActivityAt: Math.max(Number(prevThread.lastActivityAt || 0), now),
                  unread: false
                }],
                silent: false
              });
            }
          } catch (_) {}

          return { ok: true, messageId, threadId: resolvedTid || tid };
        })
        .catch(() => ({ ok: false, reason: 'graphql_error' }));
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'graphql_error' });
    }
  }

  TCO.DmAdapter = {
    isOnMessagesPage,
    getDmThreadId,
    readDmSnapshot,
    normalizeDmRelayPayload: (payload, meta = null) => TCO.RelayParser?.normalizeDmPayload?.(payload, meta, { activeThreadId: getDmThreadId() }),
    fetchDmInbox,
    fetchDmThreadMessages,
    ensureDmThreadsLoaded,
    navigateMessages,
    ensureNativeDmPage,
    ensureNativeDmThread,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    sendDmMessage,
    attachFilesToNativeDm,
    dedupeDmFiles,
    sharePostToDm,
    unsendDm,
    startDmPolling,
    stopDmPolling,
    pokeDmPolling,
    _learnDmQueryFromMeta: learnDmQueryFromMeta,
    _generateOfflineThreadingId: generateOfflineThreadingId,
    _pickRowReplyButton: pickRowReplyButton,
    _pickRowMoreButton: pickRowMoreButton,
    _findNativeMsgRow: findNativeMsgRow,
    _inspectPaginationCache: () => ({
      lsd: dmRelaySessionCache.lsd,
      fbDtsg: dmRelaySessionCache.fbDtsg,
      olderMessagesQuery: dmRelaySessionCache.olderMessagesQuery
        ? { ...dmRelaySessionCache.olderMessagesQuery }
        : null,
      sharePostQuery: dmRelaySessionCache.sharePostQuery
        ? { ...dmRelaySessionCache.sharePostQuery }
        : null
    })
  };
})();
