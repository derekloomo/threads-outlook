(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;
  const ERR = TCO.ERR || {};
  const RC = () => TCO.RelayClient;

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
  let dmInboxMoreInFlight = null;
  let dmIrisDeviceId = '';
  const dmThreadFetchInFlight = new Map();

  function generateUuidV4() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch (_) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const r = Math.floor(Math.random() * 16);
      const v = ch === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
  }

  function getDmIrisDeviceId() {
    if (!dmIrisDeviceId) dmIrisDeviceId = generateUuidV4();
    return dmIrisDeviceId;
  }

  function pickKnownDmPvFlags(defaults, ...overrides) {
    const out = {};
    if (!defaults || typeof defaults !== 'object') return out;
    const prefix = '__relay_internal__pv__';
    for (const [k, v] of Object.entries(defaults)) {
      if (k.startsWith(prefix) && v !== undefined) out[k] = v;
    }
    const sessionFlags = dmRelaySessionCache.pvFlags || {};
    for (const k of Object.keys(out)) {
      if (sessionFlags[k] !== undefined) out[k] = sessionFlags[k];
    }
    for (const src of overrides) {
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      for (const k of Object.keys(out)) {
        if (src[k] !== undefined) out[k] = src[k];
      }
    }
    return out;
  }

  function extractMailboxMetaFromChunks(chunks) {
    const list = Array.isArray(chunks) ? chunks : (chunks ? [chunks] : []);
    let found = false;
    let mailboxObj = null;
    let mailboxId = '';
    let threadsByFolder = null;
    let endCursor = '';
    let hasMore = false;

    for (const chunk of list) {
      const data = chunk?.data;
      if (!data || typeof data !== 'object') continue;
      let candidate = null;
      if (data.get_slide_mailbox_for_iris_subscription && typeof data.get_slide_mailbox_for_iris_subscription === 'object') {
        candidate = data.get_slide_mailbox_for_iris_subscription;
      } else if (data.fetch__SlideMailbox && typeof data.fetch__SlideMailbox === 'object') {
        candidate = data.fetch__SlideMailbox;
      } else {
        for (const [k, val] of Object.entries(data)) {
          if (/^get_slide_mailbox_/i.test(k) && val && typeof val === 'object') {
            candidate = val;
            break;
          }
        }
      }
      if (!candidate) continue;
      found = true;
      mailboxObj = candidate;
      if (candidate.id !== undefined && candidate.id !== null && String(candidate.id).trim()) {
        mailboxId = String(candidate.id).trim();
      }
      const tbf = candidate.threads_by_folder;
      if (tbf && typeof tbf === 'object') {
        threadsByFolder = tbf;
        const pi = tbf.page_info && typeof tbf.page_info === 'object' ? tbf.page_info : null;
        if (pi) {
          endCursor = String(pi.end_cursor || '').trim();
          hasMore = typeof pi.has_next_page === 'boolean' ? pi.has_next_page : Boolean(endCursor);
        } else {
          endCursor = '';
          hasMore = false;
        }
      }
      if (threadsByFolder) break;
    }

    return { found, mailboxObj, mailboxId, threadsByFolder, endCursor, hasMore };
  }

  function extractSlideThreadMetaFromChunks(chunks) {
    const list = Array.isArray(chunks) ? chunks : (chunks ? [chunks] : []);
    let found = false;
    let slideThread = null;
    let readReceipts = [];
    let endCursor = '';
    let hasMore;
    let hasMessagesConn = false;

    for (const chunk of list) {
      const st = chunk?.data?.get_slide_thread;
      if (!st || typeof st !== 'object') continue;
      found = true;
      slideThread = st;
      if (Array.isArray(st.read_receipts)) {
        readReceipts = st.read_receipts;
      } else if (Array.isArray(st.read_receipts?.nodes)) {
        readReceipts = st.read_receipts.nodes;
      } else {
        readReceipts = [];
      }
      const msgConn = (st.messages && typeof st.messages === 'object')
        ? st.messages
        : ((st.as_micg_interface?.messages && typeof st.as_micg_interface.messages === 'object')
          ? st.as_micg_interface.messages
          : null);
      hasMessagesConn = Boolean(msgConn);
      const pi = msgConn?.page_info && typeof msgConn.page_info === 'object'
        ? msgConn.page_info
        : null;
      if (pi) {
        endCursor = String(pi.end_cursor || '').trim();
        hasMore = typeof pi.has_next_page === 'boolean' ? pi.has_next_page : Boolean(endCursor);
      }
      break;
    }

    return { found, slideThread, readReceipts, endCursor, hasMore, hasMessagesConn };
  }

  function fetchDmInboxFromHtml() {
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });

    const inboxUrl = `${getBaseOrigin()}/messages`;
    return fetch(inboxUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: ERR.SESSION_EXPIRED };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: ERR.HTTP_ERROR };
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
              const mbMeta = extractMailboxMetaFromChunks([json]);
              if (mbMeta.mailboxId) dmRelaySessionCache.mailboxId = mbMeta.mailboxId;
              if (mbMeta.threadsByFolder) {
                dmRelaySessionCache.inboxPageInfo = {
                  mailboxId: mbMeta.mailboxId || dmRelaySessionCache.mailboxId || '',
                  endCursor: mbMeta.endCursor,
                  hasMore: mbMeta.hasMore
                };
              }
              const res = ingestDmBatch(json, { source: 'dm-inbox-sjs', url: finalUrl || inboxUrl });
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, via: 'html', threadsCount, messagesCount };
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmInbox failed:', err);
        return { ok: false, reason: ERR.NETWORK_ERROR };
      });
  }

  function fetchDmInbox() {
    if (dmInboxInFlight) return dmInboxInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });

    ensureDmRelayTokens();
    const hasTokens = Boolean(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg);
    let settled = false;

    let task;
    if (!hasTokens) {
      task = fetchDmInboxFromHtml();
    } else {
      const q = (dmRelaySessionCache.mailboxQuery && dmRelaySessionCache.mailboxQuery.docId)
        ? dmRelaySessionCache.mailboxQuery
        : DEFAULT_DM_MAILBOX_QUERY;
      const friendlyName = q.friendlyName || DEFAULT_DM_MAILBOX_QUERY.friendlyName;
      const docId = q.docId || DEFAULT_DM_MAILBOX_QUERY.docId;
      const variables = {
        device_id_for_iris_subscription: getDmIrisDeviceId(),
        folder: 'INBOX',
        is_filtered: false,
        is_live_chats: false,
        is_unfiltered: true,
        live_chat_states: [],
        tags: [],
        ...pickKnownDmPvFlags(DEFAULT_DM_MAILBOX_PV_FLAGS, q.pvFlags)
      };

      task = RC().postGraphql({
        friendlyName,
        docId,
        variables,
        cacheMode: 'no-store'
      })
        .then((res) => {
          if (res?.reason === ERR.SESSION_EXPIRED) {
            return { ok: false, reason: ERR.SESSION_EXPIRED };
          }
          if (!res?.ok) {
            return fetchDmInboxFromHtml();
          }
          const chunks = Array.isArray(res.chunks) ? res.chunks : [];
          const mbMeta = extractMailboxMetaFromChunks(chunks);
          const hasErrors = chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0);
          if (!mbMeta.found || !mbMeta.threadsByFolder || (hasErrors && !mbMeta.threadsByFolder)) {
            return fetchDmInboxFromHtml();
          }

          let threadsCount = 0;
          let messagesCount = 0;
          for (const chunk of chunks) {
            if (!chunk || typeof chunk !== 'object') continue;
            const ingestRes = ingestDmBatch(chunk, {
              source: 'dm-inbox-graphql',
              friendlyName,
              docId,
              variables
            });
            if (ingestRes) {
              threadsCount += ingestRes.threadsCount;
              messagesCount += ingestRes.messagesCount;
            }
          }

          const nextMailboxId = mbMeta.mailboxId || dmRelaySessionCache.mailboxId || '';
          if (nextMailboxId) dmRelaySessionCache.mailboxId = nextMailboxId;
          dmRelaySessionCache.inboxPageInfo = {
            mailboxId: nextMailboxId,
            endCursor: mbMeta.endCursor,
            hasMore: mbMeta.hasMore
          };
          return {
            ok: true,
            via: 'graphql',
            threadsCount,
            messagesCount,
            mailboxId: nextMailboxId,
            endCursor: mbMeta.endCursor,
            hasMore: mbMeta.hasMore
          };
        })
        .catch(() => fetchDmInboxFromHtml());
    }

    const wrapped = task.finally(() => {
      settled = true;
      dmInboxInFlight = null;
    });
    if (!settled) dmInboxInFlight = wrapped;
    return wrapped;
  }

  function fetchMoreDmInbox(afterCursor, mailboxId) {
    const cursor = String(afterCursor || dmRelaySessionCache.inboxPageInfo?.endCursor || '').trim();
    const mbId = String(mailboxId || dmRelaySessionCache.mailboxId || dmRelaySessionCache.inboxPageInfo?.mailboxId || '').trim();
    if (!cursor || !mbId) return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    if (dmInboxMoreInFlight) return dmInboxMoreInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });

    ensureDmRelayTokens();
    if (!(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg)) {
      return Promise.resolve({ ok: false, reason: ERR.NO_TOKENS });
    }

    const q = (dmRelaySessionCache.mailboxPageQuery && dmRelaySessionCache.mailboxPageQuery.docId)
      ? dmRelaySessionCache.mailboxPageQuery
      : DEFAULT_DM_MAILBOX_PAGE_QUERY;
    const friendlyName = q.friendlyName || DEFAULT_DM_MAILBOX_PAGE_QUERY.friendlyName;
    const docId = q.docId || DEFAULT_DM_MAILBOX_PAGE_QUERY.docId;
    const variables = {
      after: cursor,
      before: null,
      first: 10,
      folder: 'INBOX',
      last: null,
      id: mbId,
      ...pickKnownDmPvFlags(DEFAULT_DM_MAILBOX_PV_FLAGS, q.pvFlags)
    };

    let settled = false;
    const task = RC().postGraphql({
      friendlyName,
      docId,
      variables,
      cacheMode: 'no-store'
    })
      .then((res) => {
        if (res?.reason === ERR.SESSION_EXPIRED) {
          return { ok: false, reason: ERR.SESSION_EXPIRED };
        }
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.NETWORK_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        const mbMeta = extractMailboxMetaFromChunks(chunks);
        const hasErrors = chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0);
        if (!mbMeta.found || !mbMeta.threadsByFolder || (hasErrors && !mbMeta.threadsByFolder)) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }

        let threadsCount = 0;
        let messagesCount = 0;
        for (const chunk of chunks) {
          if (!chunk || typeof chunk !== 'object') continue;
          const ingestRes = ingestDmBatch(chunk, {
            source: 'dm-inbox-more-graphql',
            friendlyName,
            docId,
            variables
          });
          if (ingestRes) {
            threadsCount += ingestRes.threadsCount;
            messagesCount += ingestRes.messagesCount;
          }
        }

        const nextMbId = mbMeta.mailboxId || mbId;
        dmRelaySessionCache.mailboxId = nextMbId;
        dmRelaySessionCache.inboxPageInfo = {
          mailboxId: nextMbId,
          endCursor: mbMeta.endCursor,
          hasMore: mbMeta.hasMore
        };
        return {
          ok: true,
          via: 'graphql',
          threadsCount,
          messagesCount,
          mailboxId: nextMbId,
          endCursor: mbMeta.endCursor,
          hasMore: mbMeta.hasMore
        };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }))
      .finally(() => {
        settled = true;
        dmInboxMoreInFlight = null;
      });

    if (!settled) dmInboxMoreInFlight = task;
    return task;
  }

  function fetchDmThreadMessagesFromHtml(tid) {
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE, messagesCount: 0 });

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
          return { ok: false, reason: ERR.SESSION_EXPIRED, messagesCount: 0 };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: ERR.HTTP_ERROR, messagesCount: 0 };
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
          return { ok: true, via: 'html', threadsCount, messagesCount };
        });
      });

    return tryUrl(candidates[0])
      .then((firstRes) => {
        if (firstRes?.reason === ERR.SESSION_EXPIRED) return firstRes;
        if (firstRes?.ok && firstRes.messagesCount > 0) return firstRes;
        return tryUrl(candidates[1]).then((secRes) => {
          if (secRes?.reason === ERR.SESSION_EXPIRED) return secRes;
          if (secRes?.ok) {
            return {
              ok: true,
              via: 'html',
              threadsCount: (firstRes?.threadsCount || 0) + (secRes.threadsCount || 0),
              messagesCount: (firstRes?.messagesCount || 0) + (secRes.messagesCount || 0)
            };
          }
          return firstRes?.ok ? firstRes : secRes;
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmThreadMessages failed:', err);
        return { ok: false, reason: ERR.NETWORK_ERROR, messagesCount: 0 };
      });
  }

  function fetchDmThreadMessages(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    if (dmThreadFetchInFlight.has(tid)) return dmThreadFetchInFlight.get(tid);
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });

    ensureDmRelayTokens();
    const hasTokens = Boolean(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg);
    let settled = false;

    let task;
    if (!hasTokens) {
      task = fetchDmThreadMessagesFromHtml(tid);
    } else {
      const q = (dmRelaySessionCache.containerQuery && dmRelaySessionCache.containerQuery.docId)
        ? dmRelaySessionCache.containerQuery
        : DEFAULT_DM_CONTAINER_QUERY;
      const friendlyName = q.friendlyName || DEFAULT_DM_CONTAINER_QUERY.friendlyName;
      const docId = q.docId || DEFAULT_DM_CONTAINER_QUERY.docId;
      const variables = {
        min_uq_seq_id: q.minUqSeqId !== undefined ? q.minUqSeqId : 0,
        thread_fbid: tid,
        ...pickKnownDmPvFlags(DEFAULT_DM_MESSAGE_LIST_PV_FLAGS, q.pvFlags)
      };

      task = RC().postGraphql({
        friendlyName,
        docId,
        variables,
        cacheMode: 'no-store'
      })
        .then((res) => {
          if (res?.reason === ERR.SESSION_EXPIRED) {
            return { ok: false, reason: ERR.SESSION_EXPIRED, messagesCount: 0 };
          }
          if (!res?.ok) {
            return fetchDmThreadMessagesFromHtml(tid);
          }
          const chunks = Array.isArray(res.chunks) ? res.chunks : [];
          const threadMeta = extractSlideThreadMetaFromChunks(chunks);
          const hasErrors = chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0);
          if (!threadMeta.found || (hasErrors && !threadMeta.slideThread)) {
            return fetchDmThreadMessagesFromHtml(tid);
          }

          let threadsCount = 0;
          let messagesCount = 0;
          for (const chunk of chunks) {
            if (!chunk || typeof chunk !== 'object') continue;
            const ingestRes = ingestDmBatch(
              chunk,
              { source: 'dm-thread-graphql', friendlyName, docId, variables },
              tid,
              { targetThreadId: tid }
            );
            if (ingestRes) {
              threadsCount += ingestRes.threadsCount;
              messagesCount += ingestRes.messagesCount;
            }
          }

          if (messagesCount === 0 && (hasErrors || !threadMeta.hasMessagesConn)) {
            return fetchDmThreadMessagesFromHtml(tid);
          }

          const storePi = TCO.Store?.getDmPageInfo?.(tid) || null;
          const endCursor = threadMeta.endCursor || storePi?.endCursor || '';
          const hasMore = typeof threadMeta.hasMore === 'boolean'
            ? threadMeta.hasMore
            : Boolean(storePi?.hasMore);
          return {
            ok: true,
            via: 'graphql',
            threadsCount,
            messagesCount,
            readReceipts: threadMeta.readReceipts,
            endCursor,
            hasMore
          };
        })
        .catch(() => fetchDmThreadMessagesFromHtml(tid));
    }

    const wrapped = task.finally(() => {
      settled = true;
      dmThreadFetchInFlight.delete(tid);
    });
    if (!settled) dmThreadFetchInFlight.set(tid, wrapped);
    return wrapped;
  }

  const DM_QUERY_FRIENDLY_RE = /Slide.*Message|THMessaging.*Message|BarcelonaMessages|Direct.*Message|Thread.*Message|Message.*Pagination|MessageList/i;
  const DM_QUERY_BLACKLIST_RE = /ThreadList|Inbox|Mailbox|Folder|ThreadsByFolder|Pending|Request|Search/i;
  const DM_SEND_MUTATION_RE = /Send|Reply|Reaction|Unsend|Direct.*Mutation|Slide.*Mutation|THMessaging.*Mutation/i;
  const DM_SHARE_MUTATION_RE = /^WmiSlideThreadsPostShareMutation$/i;
  const DM_TEXT_SEND_MUTATION_RE = /^WmiSlideTextMessageMutation$/i;
  const DM_UNSEND_MUTATION_RE = /^WmiSlideUnsendForEveryoneMessageMutation$/i;
  const DM_MARK_READ_MUTATION_RE = /^WmiSlideThreadMutationsMarkReadMutation$/i;
  const DM_SET_REACTION_MUTATION_RE = /^WmiSlideSetReactionMutation$/i;
  const DM_REMOVE_REACTION_MUTATION_RE = /^WmiSlideRemoveReactionMutation$/i;
  const DM_MAILBOX_QUERY_RE = /^BarcelonaMessagesThreadListMailboxQuery$/i;
  const DM_MAILBOX_PAGE_QUERY_RE = /^BarcelonaMessagesThreadListPaginationQuery$/i;
  const DM_CONTAINER_QUERY_RE = /^BarcelonaMessageListContainerQuery$/i;
  const DM_NON_TEXT_SEND_MUTATION_RE = /(?:PostShareMutation|Create1To1Mutation)/i;
  const DEFAULT_DM_MAILBOX_PV_FLAGS = {
    __relay_internal__pv__BarcelonaHasWebFaviconsrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatMessagingrelayprovider: true,
    __relay_internal__pv__BarcelonaHasInboxLiveChatCreationrelayprovider: true,
    __relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider: false,
    __relay_internal__pv__BarcelonaHasLiveChatsInboxTabrelayprovider: true,
    __relay_internal__pv__BarcelonaIsMicgThreadOffProxyEnabledrelayprovider: true,
    __relay_internal__pv__BarcelonaLiveChatHasHostingTipsrelayprovider: true,
    __relay_internal__pv__BarcelonaMessagesHasFastFollowsrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider: true,
    __relay_internal__pv__BarcelonaMessagesHasSnippetUnreadMessageCountrelayprovider: false,
    __relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider: false
  };
  const DEFAULT_DM_MESSAGE_LIST_PV_FLAGS = {
    __relay_internal__pv__BarcelonaHasWebFaviconsrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatMessagingrelayprovider: true,
    __relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasFastFollowsrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider: true,
    __relay_internal__pv__BarcelonaMessagingHasMetaAIBotrelayprovider: true,
    __relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider: false
  };
  const DEFAULT_DM_MAILBOX_QUERY = {
    friendlyName: 'BarcelonaMessagesThreadListMailboxQuery',
    docId: '30199686439643339',
    pvFlags: { ...DEFAULT_DM_MAILBOX_PV_FLAGS }
  };
  const DEFAULT_DM_MAILBOX_PAGE_QUERY = {
    friendlyName: 'BarcelonaMessagesThreadListPaginationQuery',
    docId: '29370363039281326',
    pvFlags: { ...DEFAULT_DM_MAILBOX_PV_FLAGS }
  };
  const DEFAULT_DM_CONTAINER_QUERY = {
    friendlyName: 'BarcelonaMessageListContainerQuery',
    docId: '30381779834772706',
    pvFlags: { ...DEFAULT_DM_MESSAGE_LIST_PV_FLAGS }
  };
  const DEFAULT_DM_OLD_MESSAGES_QUERY = {
    friendlyName: 'BarcelonaMessageListPaginationQuery',
    docId: '30080395308231162',
    threadIdKey: 'id',
    threadIdPath: ['id'],
    cursorKey: 'after',
    cursorPath: ['after'],
    timestampKey: '',
    timestampPath: null,
    variables: {
      after: null,
      before: null,
      first: 20,
      has_live_chats: true,
      last: null,
      id: '',
      ...DEFAULT_DM_MESSAGE_LIST_PV_FLAGS
    }
  };
  const DEFAULT_DM_MARK_READ_MUTATION = {
    friendlyName: 'WmiSlideThreadMutationsMarkReadMutation',
    docId: '28922846890740640'
  };
  const DEFAULT_DM_SET_REACTION_MUTATION = {
    friendlyName: 'WmiSlideSetReactionMutation',
    docId: '30181807461409156'
  };
  const DEFAULT_DM_REMOVE_REACTION_MUTATION = {
    friendlyName: 'WmiSlideRemoveReactionMutation',
    docId: '39784047317877706'
  };
  const REQUIRED_DM_SEND_PV_FLAGS = {
    __relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider: false,
    __relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider: true,
    __relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider: false
  };
  const DEFAULT_SHARE_POST_TO_DM_QUERY = {
    friendlyName: 'WmiSlideThreadsPostShareMutation',
    docId: '29652099357732624',
    pvFlags: { ...REQUIRED_DM_SEND_PV_FLAGS }
  };
  const DEFAULT_TEXT_MESSAGE_MUTATION = {
    friendlyName: 'WmiSlideTextMessageMutation',
    docId: '29519499080993582',
    pvFlags: { ...REQUIRED_DM_SEND_PV_FLAGS }
  };
  const DEFAULT_UNSEND_MESSAGE_MUTATION = {
    friendlyName: 'WmiSlideUnsendForEveryoneMessageMutation',
    docId: '29219538821013908'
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
    get lsd() {
      return RC()?.getTokens?.().lsd || '';
    },
    set lsd(val) {
      if (val) RC()?.setTokens?.({ lsd: String(val) });
    },
    get fbDtsg() {
      return RC()?.getTokens?.().fbDtsg || '';
    },
    set fbDtsg(val) {
      if (val) RC()?.setTokens?.({ fbDtsg: String(val) });
    },
    mailboxQuery: null,
    mailboxPageQuery: null,
    containerQuery: null,
    mailboxId: '',
    inboxPageInfo: null,
    olderMessagesQuery: null,
    sharePostQuery: null,
    textMessageQuery: null,
    unsendMessageQuery: null,
    markReadMutation: null,
    setReactionMutation: null,
    removeReactionMutation: null,
    get pvFlags() {
      return RC()?.getPvFlags?.() || Object.create(null);
    }
  };
  const dmOlderInFlight = new Map();

  function harvestPvFlags(vars, target) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return {};
    const found = RC()?.harvestPvFlags?.(vars) || {};
    if (target && target !== dmRelaySessionCache.pvFlags) {
      Object.assign(target, found);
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
    RC()?.ensureTokens?.();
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
    RC()?.extractTokensFromDom?.();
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

    if (friendlyName && DM_TEXT_SEND_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.textMessageQuery = {
          friendlyName,
          docId,
          pvFlags: { ...harvestedPv }
        };
      }
      return false;
    }

    if (friendlyName && DM_UNSEND_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.unsendMessageQuery = {
          friendlyName,
          docId
        };
      }
      return false;
    }

    if (friendlyName && DM_MARK_READ_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.markReadMutation = {
          friendlyName,
          docId
        };
      }
      return false;
    }

    if (friendlyName && DM_SET_REACTION_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.setReactionMutation = {
          friendlyName,
          docId
        };
      }
      return false;
    }

    if (friendlyName && DM_REMOVE_REACTION_MUTATION_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.removeReactionMutation = {
          friendlyName,
          docId
        };
      }
      return false;
    }

    if (friendlyName && DM_NON_TEXT_SEND_MUTATION_RE.test(friendlyName)) {
      return false;
    }

    if (friendlyName && DM_MAILBOX_QUERY_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.mailboxQuery = {
          friendlyName,
          docId,
          pvFlags: { ...harvestedPv }
        };
      }
      if (payloads) {
        const mbMeta = extractMailboxMetaFromChunks(payloads);
        if (mbMeta.mailboxId) dmRelaySessionCache.mailboxId = mbMeta.mailboxId;
        if (mbMeta.threadsByFolder) {
          dmRelaySessionCache.inboxPageInfo = {
            mailboxId: mbMeta.mailboxId || dmRelaySessionCache.mailboxId || '',
            endCursor: mbMeta.endCursor,
            hasMore: mbMeta.hasMore
          };
        }
      }
      return false;
    }

    if (friendlyName && DM_MAILBOX_PAGE_QUERY_RE.test(friendlyName)) {
      if (docId) {
        dmRelaySessionCache.mailboxPageQuery = {
          friendlyName,
          docId,
          pvFlags: { ...harvestedPv }
        };
      }
      if (vars && typeof vars === 'object' && vars.id !== undefined && vars.id !== null && String(vars.id).trim()) {
        dmRelaySessionCache.mailboxId = String(vars.id).trim();
      }
      return false;
    }

    if (friendlyName && DM_CONTAINER_QUERY_RE.test(friendlyName)) {
      if (docId) {
        const entry = {
          friendlyName,
          docId,
          pvFlags: { ...harvestedPv }
        };
        if (vars && typeof vars === 'object' && Object.prototype.hasOwnProperty.call(vars, 'min_uq_seq_id')) {
          entry.minUqSeqId = vars.min_uq_seq_id;
        }
        dmRelaySessionCache.containerQuery = entry;
      }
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
        canReply: Boolean(activeThreadId)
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
    const q = dmRelaySessionCache.olderMessagesQuery || DEFAULT_DM_OLD_MESSAGES_QUERY;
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
    if (!dmRelaySessionCache.olderMessagesQuery) {
      const pvPrefix = '__relay_internal__pv__';
      for (const k of Object.keys(vars)) {
        if (k.startsWith(pvPrefix)) delete vars[k];
      }
      Object.assign(vars, pickKnownDmPvFlags(DEFAULT_DM_MESSAGE_LIST_PV_FLAGS, q.variables));
    }
    const res = await RC().postGraphql({
      friendlyName: q.friendlyName,
      docId: q.docId,
      variables: vars,
      cacheMode: 'no-store'
    });
    if (res?.reason === ERR.SESSION_EXPIRED) {
      return { ok: false, via: 'graphql', addedCount: 0, reason: ERR.SESSION_EXPIRED };
    }
    if (!res?.ok) {
      clearMismatchedQuery(res?.reason === ERR.GRAPHQL_ERROR ? 'empty_chunks' : (res?.reason || ERR.HTTP_ERROR), {
        status: Number(res?.status || 0)
      });
      return null;
    }

    const chunks = Array.isArray(res.chunks) ? res.chunks : [];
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

  function buildRequiredDmSendPvFlags(queryPvFlags) {
    const allMergedPv = RC().mergePvFlags(REQUIRED_DM_SEND_PV_FLAGS, queryPvFlags);
    const mergedPv = { ...REQUIRED_DM_SEND_PV_FLAGS };
    for (const key of Object.keys(REQUIRED_DM_SEND_PV_FLAGS)) {
      if (allMergedPv[key] !== undefined) mergedPv[key] = allMergedPv[key];
    }
    if (queryPvFlags && typeof queryPvFlags === 'object') {
      for (const [k, v] of Object.entries(queryPvFlags)) {
        if (Object.prototype.hasOwnProperty.call(REQUIRED_DM_SEND_PV_FLAGS, k) && v !== undefined) {
          mergedPv[k] = v;
        }
      }
    }
    for (const [k, defVal] of Object.entries(REQUIRED_DM_SEND_PV_FLAGS)) {
      if (mergedPv[k] === undefined) mergedPv[k] = defVal;
    }
    return mergedPv;
  }

  function dedupeDmFiles(files) {
    return typeof U.dedupeImageFiles === 'function' ? U.dedupeImageFiles(files) : [];
  }

  async function attachFilesToNativeDm(files) {
    const validFiles = dedupeDmFiles(files);
    if (!validFiles.length) return { ok: false, reason: ERR.NO_FILE_INPUT };

    let dt;
    try {
      dt = new DataTransfer();
      for (const f of validFiles) dt.items.add(f);
    } catch (_) {
      return { ok: false, reason: ERR.NO_FILE_INPUT };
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

    if (!triggered) return { ok: false, reason: ERR.NO_FILE_INPUT };

    await new Promise((r) => setTimeout(r, 350));
    return { ok: true };
  }

  // Media attachment upload bridge only; text & reply sends use pure GraphQL.
  function submitNativeDmAttachment(box, cleanText, opts = {}) {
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

  function sendDmTextViaGraphql({ threadId, text, replyToId = '', replyTo = null } = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve({ ok: false, reason: ERR.EMPTY });
    ensureDmRelayTokens();
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });

    const cached = dmRelaySessionCache.textMessageQuery;
    const query = cached && cached.docId ? cached : DEFAULT_TEXT_MESSAGE_MUTATION;
    const mergedPv = buildRequiredDmSendPvFlags(query.pvFlags);
    const otid = generateOfflineThreadingId();
    const repId = String(replyToId || '').trim() || null;
    const variables = {
      ...mergedPv,
      text_body: { sensitive_string_value: clean },
      recipient_fbids: null,
      thread_fbid: tid,
      offline_threading_id: otid,
      replied_to_message_id: repId,
      forwarded_message_id: null,
      send_silently: false,
      mentioned_users: null,
      logging_data: { nav_chain: 'BarcelonaMessagesColumn:ig_text_feed_slide_chat:1:via_cold_start' }
    };
    const meta = {
      source: 'dm-send-text',
      friendlyName: query.friendlyName || DEFAULT_TEXT_MESSAGE_MUTATION.friendlyName,
      docId: query.docId || DEFAULT_TEXT_MESSAGE_MUTATION.docId,
      variables
    };

    return RC().postGraphql({
      friendlyName: meta.friendlyName,
      docId: meta.docId,
      variables,
      serverTimestamps: true
    })
      .then((res) => {
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.GRAPHQL_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        let sendPayload = null;
        let sendChunk = null;
        for (const chunk of chunks) {
          if (Array.isArray(chunk?.errors) && chunk.errors.length > 0) {
            return { ok: false, reason: ERR.GRAPHQL_ERROR };
          }
          if (chunk?.data && chunk.data.send_slide_text_message && typeof chunk.data.send_slide_text_message === 'object') {
            sendPayload = chunk.data.send_slide_text_message;
            sendChunk = chunk;
          }
        }
        if (!sendPayload || !sendChunk) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }
        const msgNode =
          sendPayload.message ||
          sendPayload.slide_message ||
          sendPayload.node ||
          sendPayload;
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
          sendPayload.thread_fbid ||
          sendPayload.thread_id ||
          sendPayload.thread?.id ||
          sendPayload.thread?.thread_fbid ||
          miNode?.thread_fbid ||
          miNode?.thread_id ||
          tid
        ).trim();
        const timestampMs = Number(miNode?.timestamp_ms || msgNode?.timestamp_ms || 0) || Date.now();
        try {
          ingestDmBatch(sendChunk, meta, null, {
            source: 'dm-send-text',
            targetThreadId: resolvedTid,
            fallbackText: clean,
            fallbackReplyTo: replyTo || null
          });
        } catch (_) {}
        return { ok: true, via: 'graphql', messageId, threadId: resolvedTid, timestampMs };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }));
  }

  function sendDm(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, reason: ERR.EMPTY };
    if (opts && opts.threadId && isOnMessagesPage() && getDmThreadId() && getDmThreadId() !== String(opts.threadId)) {
      return { ok: false, reason: ERR.WRONG_THREAD };
    }
    if (sendLocked) return { ok: false, reason: ERR.BUSY };
    const tid = String(opts?.threadId || TCO.Store?.getActive?.()?.dmActiveThreadId || getDmThreadId() || '').trim();
    if (!tid) return { ok: false, reason: ERR.MISSING_ID };
    sendLocked = true;
    return sendDmTextViaGraphql({
      threadId: tid,
      text: clean,
      replyToId: opts?.replyToId || '',
      replyTo: opts?.replyTo || null
    }).finally(() => {
      sendLocked = false;
    });
  }

  async function sendDmMessage({ threadId, text = '', replyToId = '', replyToText = '', replyTo = null, files = [] } = {}) {
    const clean = String(text || '').trim();
    const validFiles = dedupeDmFiles(Array.isArray(files) ? files.filter(Boolean) : []);
    if (!clean && !validFiles.length) return { ok: false, reason: ERR.EMPTY };
    if (sendLocked) return { ok: false, reason: ERR.BUSY };

    const targetTid = String(threadId || TCO.Store?.getActive?.()?.dmActiveThreadId || getDmThreadId() || '').trim();

    // Pure text / reply-to-message: pure native GraphQL (zero background DOM access)
    if (!validFiles.length) {
      if (!targetTid) return { ok: false, reason: ERR.MISSING_ID };
      sendLocked = true;
      try {
        return await sendDmTextViaGraphql({
          threadId: targetTid,
          text: clean,
          replyToId,
          replyTo: replyTo || (replyToId ? { id: replyToId, text: replyToText || '' } : null)
        });
      } finally {
        sendLocked = false;
      }
    }

    // Media attachments: preserve single <input type="file"> change bridge
    sendLocked = true;
    let handedOffToSubmit = false;
    try {
      if (targetTid && getDmThreadId() !== targetTid) {
        await ensureNativeDmThread(targetTid);
        if (getDmThreadId() !== targetTid) {
          return { ok: false, reason: ERR.WRONG_THREAD };
        }
      }

      const box = findDmInput();
      if (!box) return { ok: false, reason: ERR.NO_INPUT };

      const attached = await attachFilesToNativeDm(validFiles);
      if (!attached?.ok) return attached;

      handedOffToSubmit = true;
      return submitNativeDmAttachment(box, clean, {
        allowEmpty: true,
        timeoutMs: 2500,
        lockAlreadyHeld: true
      });
    } finally {
      if (!handedOffToSubmit) {
        sendLocked = false;
      }
    }
  }

  function unsendDm(msgId, opts = {}) {
    const mid = String(msgId || '').trim();
    if (!mid || mid.startsWith('opt-')) {
      return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    }
    ensureDmRelayTokens();
    if (typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: ERR.UNAVAILABLE });
    }
    const cached = dmRelaySessionCache.unsendMessageQuery;
    const query = cached && cached.docId ? cached : DEFAULT_UNSEND_MESSAGE_MUTATION;
    const variables = {
      message_id: mid,
      offline_threading_id: generateOfflineThreadingId()
    };
    return RC().postGraphql({
      friendlyName: query.friendlyName || DEFAULT_UNSEND_MESSAGE_MUTATION.friendlyName,
      docId: query.docId || DEFAULT_UNSEND_MESSAGE_MUTATION.docId,
      variables,
      serverTimestamps: true
    })
      .then((res) => {
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.GRAPHQL_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        if (chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0)) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }
        const unsentOk = chunks.some((c) => c?.data?.slide_unsend_message === true);
        return unsentOk
          ? { ok: true, via: 'graphql', messageId: mid }
          : { ok: false, reason: ERR.GRAPHQL_ERROR };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }));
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
    const mergedPv = buildRequiredDmSendPvFlags(query.pvFlags);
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

    const meta = {
      source: 'dm-share-post',
      friendlyName: query.friendlyName || DEFAULT_SHARE_POST_TO_DM_QUERY.friendlyName,
      docId: query.docId || DEFAULT_SHARE_POST_TO_DM_QUERY.docId,
      variables
    };

    try {
      return RC().postGraphql({
        friendlyName: query.friendlyName || DEFAULT_SHARE_POST_TO_DM_QUERY.friendlyName,
        docId: query.docId || DEFAULT_SHARE_POST_TO_DM_QUERY.docId,
        variables
      })
        .then((res) => {
          if (res?.reason === ERR.SESSION_EXPIRED) {
            return { ok: false, reason: ERR.SESSION_EXPIRED };
          }
          if (!res?.ok) {
            return { ok: false, reason: ERR.GRAPHQL_ERROR };
          }
          const chunks = Array.isArray(res.chunks) ? res.chunks : [];
          if (!chunks.length) {
            return { ok: false, reason: ERR.GRAPHQL_ERROR };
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

  function markDmThreadReadViaGraphql(threadId, timestampMs) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    ensureDmRelayTokens();
    if (!(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg) || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: ERR.NO_TOKENS });
    }
    const tsNum = Number(timestampMs);
    const tsStr = String(Number.isFinite(tsNum) && tsNum > 0 ? Math.floor(tsNum) : Date.now());
    const q = dmRelaySessionCache.markReadMutation || DEFAULT_DM_MARK_READ_MUTATION;
    return RC().postGraphql({
      friendlyName: q.friendlyName || DEFAULT_DM_MARK_READ_MUTATION.friendlyName,
      docId: q.docId || DEFAULT_DM_MARK_READ_MUTATION.docId,
      variables: {
        thread_fbid: tid,
        timestamp_ms: tsStr
      }
    })
      .then((res) => {
        if (res?.reason === ERR.SESSION_EXPIRED) {
          return { ok: false, reason: ERR.SESSION_EXPIRED };
        }
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.GRAPHQL_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        if (chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0)) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }
        return { ok: true, threadId: tid, timestampMs: tsStr };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }));
  }

  function setDmMessageReactionViaGraphql(messageId, emoji) {
    const mid = String(messageId || '').trim();
    if (!mid || mid.startsWith('opt-')) {
      return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    }
    const reaction = String(emoji || '').trim();
    if (!reaction) {
      return Promise.resolve({ ok: false, reason: ERR.EMPTY });
    }
    ensureDmRelayTokens();
    if (!(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg) || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: ERR.NO_TOKENS });
    }
    const q = dmRelaySessionCache.setReactionMutation || DEFAULT_DM_SET_REACTION_MUTATION;
    const otid = generateOfflineThreadingId();
    return RC().postGraphql({
      friendlyName: q.friendlyName || DEFAULT_DM_SET_REACTION_MUTATION.friendlyName,
      docId: q.docId || DEFAULT_DM_SET_REACTION_MUTATION.docId,
      variables: {
        message_id: mid,
        offline_threading_id: otid,
        reaction,
        logging_data: { nav_chain: 'BarcelonaMessagesColumn:ig_text_feed_slide_chat:2:entrypoint_inbox' }
      }
    })
      .then((res) => {
        if (res?.reason === ERR.SESSION_EXPIRED) {
          return { ok: false, reason: ERR.SESSION_EXPIRED };
        }
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.GRAPHQL_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        if (chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0)) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }
        let slideNode = null;
        for (const chunk of chunks) {
          if (chunk?.data?.slide_set_reaction && typeof chunk.data.slide_set_reaction === 'object') {
            slideNode = chunk.data.slide_set_reaction;
            break;
          }
        }
        const miNode = (slideNode?.as_micg_interface && typeof slideNode.as_micg_interface === 'object')
          ? slideNode.as_micg_interface
          : slideNode;
        const reactions = (slideNode && typeof TCO.RelayParser?.extractSlideReactions === 'function')
          ? TCO.RelayParser.extractSlideReactions(miNode, slideNode)
          : [];
        return { ok: true, messageId: mid, reaction, reactions };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }));
  }

  function removeDmMessageReactionViaGraphql(messageId) {
    const mid = String(messageId || '').trim();
    if (!mid || mid.startsWith('opt-')) {
      return Promise.resolve({ ok: false, reason: ERR.MISSING_ID });
    }
    ensureDmRelayTokens();
    if (!(dmRelaySessionCache.lsd || dmRelaySessionCache.fbDtsg) || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: ERR.NO_TOKENS });
    }
    const q = dmRelaySessionCache.removeReactionMutation || DEFAULT_DM_REMOVE_REACTION_MUTATION;
    const otid = generateOfflineThreadingId();
    return RC().postGraphql({
      friendlyName: q.friendlyName || DEFAULT_DM_REMOVE_REACTION_MUTATION.friendlyName,
      docId: q.docId || DEFAULT_DM_REMOVE_REACTION_MUTATION.docId,
      variables: {
        message_id: mid,
        offline_threading_id: otid
      }
    })
      .then((res) => {
        if (res?.reason === ERR.SESSION_EXPIRED) {
          return { ok: false, reason: ERR.SESSION_EXPIRED };
        }
        if (!res?.ok) {
          return { ok: false, reason: res?.reason || ERR.GRAPHQL_ERROR };
        }
        const chunks = Array.isArray(res.chunks) ? res.chunks : [];
        if (chunks.some((c) => Array.isArray(c?.errors) && c.errors.length > 0)) {
          return { ok: false, reason: ERR.GRAPHQL_ERROR };
        }
        let slideNode = null;
        for (const chunk of chunks) {
          if (chunk?.data?.slide_remove_reaction && typeof chunk.data.slide_remove_reaction === 'object') {
            slideNode = chunk.data.slide_remove_reaction;
            break;
          }
        }
        const miNode = (slideNode?.as_micg_interface && typeof slideNode.as_micg_interface === 'object')
          ? slideNode.as_micg_interface
          : slideNode;
        const reactions = (slideNode && typeof TCO.RelayParser?.extractSlideReactions === 'function')
          ? TCO.RelayParser.extractSlideReactions(miNode, slideNode)
          : [];
        return { ok: true, messageId: mid, reactions };
      })
      .catch(() => ({ ok: false, reason: ERR.NETWORK_ERROR }));
  }

  TCO.DmAdapter = {
    isOnMessagesPage,
    getDmThreadId,
    readDmSnapshot,
    normalizeDmRelayPayload: (payload, meta = null) => TCO.RelayParser?.normalizeDmPayload?.(payload, meta, { activeThreadId: getDmThreadId() }),
    fetchDmInbox,
    fetchMoreDmInbox,
    fetchDmThreadMessages,
    ensureDmThreadsLoaded,
    navigateMessages,
    ensureNativeDmPage,
    ensureNativeDmThread,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    sendDmTextViaGraphql,
    sendDmMessage,
    attachFilesToNativeDm,
    dedupeDmFiles,
    sharePostToDm,
    unsendDm,
    markDmThreadReadViaGraphql,
    setDmMessageReactionViaGraphql,
    removeDmMessageReactionViaGraphql,
    DEFAULT_DM_MAILBOX_QUERY,
    DEFAULT_DM_MAILBOX_PAGE_QUERY,
    DEFAULT_DM_CONTAINER_QUERY,
    DEFAULT_DM_OLD_MESSAGES_QUERY,
    DEFAULT_DM_MARK_READ_MUTATION,
    DEFAULT_DM_SET_REACTION_MUTATION,
    DEFAULT_DM_REMOVE_REACTION_MUTATION,
    startDmPolling,
    stopDmPolling,
    pokeDmPolling,
    _learnDmQueryFromMeta: learnDmQueryFromMeta,
    _generateOfflineThreadingId: generateOfflineThreadingId,
    _inspectPaginationCache: () => ({
      lsd: dmRelaySessionCache.lsd,
      fbDtsg: dmRelaySessionCache.fbDtsg,
      mailboxQuery: dmRelaySessionCache.mailboxQuery
        ? { ...dmRelaySessionCache.mailboxQuery }
        : null,
      mailboxPageQuery: dmRelaySessionCache.mailboxPageQuery
        ? { ...dmRelaySessionCache.mailboxPageQuery }
        : null,
      containerQuery: dmRelaySessionCache.containerQuery
        ? { ...dmRelaySessionCache.containerQuery }
        : null,
      mailboxId: dmRelaySessionCache.mailboxId || '',
      inboxPageInfo: dmRelaySessionCache.inboxPageInfo
        ? { ...dmRelaySessionCache.inboxPageInfo }
        : null,
      olderMessagesQuery: dmRelaySessionCache.olderMessagesQuery
        ? { ...dmRelaySessionCache.olderMessagesQuery }
        : null,
      sharePostQuery: dmRelaySessionCache.sharePostQuery
        ? { ...dmRelaySessionCache.sharePostQuery }
        : null,
      textMessageQuery: dmRelaySessionCache.textMessageQuery
        ? { ...dmRelaySessionCache.textMessageQuery }
        : null,
      unsendMessageQuery: dmRelaySessionCache.unsendMessageQuery
        ? { ...dmRelaySessionCache.unsendMessageQuery }
        : null,
      markReadMutation: dmRelaySessionCache.markReadMutation
        ? { ...dmRelaySessionCache.markReadMutation }
        : null,
      setReactionMutation: dmRelaySessionCache.setReactionMutation
        ? { ...dmRelaySessionCache.setReactionMutation }
        : null,
      removeReactionMutation: dmRelaySessionCache.removeReactionMutation
        ? { ...dmRelaySessionCache.removeReactionMutation }
        : null
    })
  };
})();
