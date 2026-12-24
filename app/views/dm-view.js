(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastReadingFp = '';
  let unsendTimer = null;
  let dmAutoFetchAttempted = false;
  const dmSliceStores = new WeakSet();
  let dmSliceCtx = null;
  let dmSliceFlushTimer = null;
  let dmPinToBottomUntil = 0;
  let dmSuppressScrollPull = false;
  let dmMediaToggleLock = false;
  let dmTopObserver = null;
  let dmAutoLoadReadyTid = '';
  let dmUserScrolledTid = '';
  let dmInitBackfillActiveTid = '';
  let dmInitBackfillGen = 0;
  let dmInitHideTid = '';
  let dmInitHideTimer = null;
  let dmScrollerCleanup = null;
  let dmLastAutoPullAt = 0;
  let dmSendInFlight = false;
  const dmZeroAddStreakByTid = new Map();
  const dmReplyTargetByThread = new Map();
  const dmPendingFilesByThread = new Map();
  const optBlobUrlsByThread = new Map();
  const MAX_DM_IMAGES = 10;
  const DM_QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];
  let dmReactionPickerMid = '';
  let dmContextMenuEl = null;
  let dmContextMenuMid = '';
  let dmDocPopoverCleanup = null;

  function extractCopyableMsgText(msg) {
    if (!msg || typeof msg !== 'object') return '';
    return String(msg.text || msg.sharedPosts?.[0]?.text || msg.sharedPosts?.[0]?.url || '').trim();
  }

  function copyTextToClipboard(text) {
    const clean = String(text || '');
    if (!clean) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator?.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        const res = navigator.clipboard.writeText(clean);
        const thenable = res && typeof res.then === 'function' ? res : Promise.resolve();
        return thenable.then(() => true).catch(() => false);
      } catch (_) {}
    }
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) {
        return Promise.resolve(false);
      }
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute?.('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select?.();
      const ok = Boolean(document.execCommand?.('copy'));
      ta.remove?.();
      return Promise.resolve(ok);
    } catch (_) {
      return Promise.resolve(false);
    }
  }

  function cleanupDocPopoverListener() {
    if (typeof dmDocPopoverCleanup === 'function') {
      try { dmDocPopoverCleanup(); } catch (_) {}
      dmDocPopoverCleanup = null;
    }
  }

  function closeDmContextMenu() {
    if (dmContextMenuEl) {
      try { dmContextMenuEl.remove?.(); } catch (_) {}
      dmContextMenuEl = null;
    }
    dmContextMenuMid = '';
    if (!dmReactionPickerMid) {
      cleanupDocPopoverListener();
    }
  }

  function closeAllDmPopovers(ctx, { rerender = false } = {}) {
    const hadPicker = Boolean(dmReactionPickerMid);
    closeDmContextMenu();
    dmReactionPickerMid = '';
    cleanupDocPopoverListener();
    if (hadPicker && rerender && ctx) {
      renderParts(ctx, ['reading']);
    }
  }

  function ensureOutsideClickDismiss(ctx) {
    if (dmDocPopoverCleanup) return;
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    const onDocPointerDown = (e) => {
      const target = e?.target;
      const inCtxMenu = Boolean(target?.closest?.('.tco-dm-ctx-menu'));
      const inPickerWrap = Boolean(target?.closest?.('.tco-dm-react-wrap'));
      if (dmContextMenuEl && !inCtxMenu) {
        closeDmContextMenu();
      }
      if (dmReactionPickerMid && !inPickerWrap) {
        dmReactionPickerMid = '';
        if (!dmContextMenuEl) cleanupDocPopoverListener();
        if (ctx) renderParts(ctx, ['reading']);
      }
    };
    document.addEventListener('mousedown', onDocPointerDown, true);
    dmDocPopoverCleanup = () => {
      try { document.removeEventListener('mousedown', onDocPointerDown, true); } catch (_) {}
    };
  }

  function findDmMsgById(store, mid) {
    const id = String(mid || '').trim();
    if (!store || !id) return null;
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    const msgs = getStoreMessages(store, tid);
    return (
      (msgs.length ? msgs : (store.dmChat?.messages || [])).find((m) => m && m.id === id) ||
      store.entities?.dmMessages?.[id] ||
      null
    );
  }

  function buildDmContextMenuHtml(ctx, msg) {
    if (!msg) return '';
    const store = ctx?.store;
    const tr = store?.t?.() || {};
    const rd = tr.reading || {};
    const dmTr = tr.dm || {};
    const esc = TCO.escapeHtml || ((s) => String(s || ''));
    const emojiRow = DM_QUICK_REACTIONS.map((emoji) => {
      const active = Boolean(Array.isArray(msg.reactions) && msg.reactions.some((r) => r && r.emoji === emoji && r.viewerReacted));
      return `<button type="button" class="tco-dm-ctx-emoji${active ? ' is-active' : ''}" role="menuitem" data-act="dm-ctx-react" data-mid="${esc(msg.id)}" data-emoji="${esc(emoji)}" aria-label="${esc(emoji)}">${esc(emoji)}</button>`;
    }).join('');
    const copyable = extractCopyableMsgText(msg);
    const canUnsend = Boolean(msg.isSelf && !String(msg.id || '').startsWith('opt-'));
    const replyIcon = TCO.Icons?.get?.('reply') || '';
    const copyIcon = TCO.Icons?.get?.('summary') || '';
    const trashIcon = TCO.Icons?.get?.('trash') || '';
    return (
      `<div class="tco-dm-ctx-emojis">${emojiRow}</div>` +
      `<div class="tco-dm-ctx-sep" role="separator"></div>` +
      `<button type="button" class="tco-dm-ctx-item" role="menuitem" data-act="dm-ctx-reply" data-mid="${esc(msg.id)}">${replyIcon}<span>${esc(rd.replyAction || 'Reply')}</span></button>` +
      (copyable ? `<button type="button" class="tco-dm-ctx-item" role="menuitem" data-act="dm-ctx-copy" data-mid="${esc(msg.id)}">${copyIcon}<span>${esc(dmTr.copyText || 'Copy text')}</span></button>` : '') +
      (canUnsend ? `<button type="button" class="tco-dm-ctx-item is-danger" role="menuitem" data-act="dm-ctx-unsend" data-mid="${esc(msg.id)}">${trashIcon}<span>${esc(rd.unsend || 'Unsend')}</span></button>` : '')
    );
  }

  function handleDmMsgContextMenu(ctx, e) {
    const store = ctx?.store;
    if (!store || !e) return null;
    try {
      const sel = typeof window !== 'undefined' ? window.getSelection?.()?.toString?.() : '';
      if (String(sel || '').trim().length > 0) return null;
    } catch (_) {}
    const bubble = e.target?.closest?.('.tco-dm-msg[data-mid]');
    if (!bubble || bubble.classList?.contains?.('is-unavailable')) return null;
    const mid = String(bubble.dataset?.mid || '').trim();
    if (!mid || mid.startsWith('opt-')) return null;
    const msg = findDmMsgById(store, mid);
    if (!msg) return null;

    e.preventDefault?.();
    e.stopPropagation?.();

    const hadPicker = Boolean(dmReactionPickerMid);
    closeDmContextMenu();
    if (hadPicker) {
      dmReactionPickerMid = '';
      renderParts(ctx, ['reading']);
    }

    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const menu = document.createElement('div');
    menu.className = 'tco-dm-ctx-menu';
    menu.setAttribute?.('role', 'menu');
    if (menu.dataset) menu.dataset.mid = mid;
    menu.innerHTML = buildDmContextMenuHtml(ctx, msg);
    const host = ctx.root || document.body;
    host?.appendChild?.(menu);

    const vw = (typeof window !== 'undefined' && Number(window.innerWidth)) || 1280;
    const vh = (typeof window !== 'undefined' && Number(window.innerHeight)) || 800;
    const rect = menu.getBoundingClientRect?.() || null;
    const mw = (rect && rect.width > 0) ? rect.width : 220;
    const mh = (rect && rect.height > 0) ? rect.height : 180;
    const margin = 8;
    const rawX = Number(e.clientX || 0);
    const rawY = Number(e.clientY || 0);
    const clampedX = Math.max(margin, Math.min(rawX, vw - mw - margin));
    const clampedY = Math.max(margin, Math.min(rawY, vh - mh - margin));
    if (menu.style) {
      menu.style.left = `${Math.round(clampedX)}px`;
      menu.style.top = `${Math.round(clampedY)}px`;
    }

    dmContextMenuEl = menu;
    dmContextMenuMid = mid;
    ensureOutsideClickDismiss(ctx);
    return menu;
  }

  function handleDmMsgDblclick(ctx, e) {
    if (!ctx?.store || !e) return null;
    if (e.target?.closest?.('button, a, input, textarea, audio, video, img, .tco-media-mask, .tco-video-overlay, .tco-dm-msg-actions, .tco-dm-react-picker, .tco-dm-reactions, .tco-dm-reply-ref')) {
      return null;
    }
    const bubble = e.target?.closest?.('.tco-dm-msg[data-mid]');
    if (!bubble || bubble.classList?.contains?.('is-unavailable')) return null;
    const mid = String(bubble.dataset?.mid || '').trim();
    if (!mid || mid.startsWith('opt-')) return null;
    try {
      if (typeof window !== 'undefined') window.getSelection?.()?.removeAllRanges?.();
    } catch (_) {}
    closeDmContextMenu();
    return toggleDmReaction(ctx, mid, '❤️');
  }

  function bindDmListInteractions(ctx, listEl, scroller) {
    if (listEl && !listEl.__tcoDmInteractBound && typeof listEl.addEventListener === 'function') {
      listEl.__tcoDmInteractBound = true;
      listEl.addEventListener('dblclick', (e) => {
        handleDmMsgDblclick(ctx, e);
      });
      listEl.addEventListener('contextmenu', (e) => {
        handleDmMsgContextMenu(ctx, e);
      });
    }
    if (scroller && !scroller.__tcoDmPopoverScrollBound && typeof scroller.addEventListener === 'function') {
      scroller.__tcoDmPopoverScrollBound = true;
      scroller.addEventListener('scroll', () => {
        if (dmContextMenuEl || dmReactionPickerMid) {
          closeAllDmPopovers(ctx, { rerender: true });
        }
      }, { passive: true });
    }
  }

  function cloneReactions(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(Boolean).map((r) => ({
      emoji: String(r.emoji || ''),
      count: Math.max(0, Number(r.count || 0)),
      senderNames: Array.isArray(r.senderNames) ? r.senderNames.slice() : [],
      viewerReacted: Boolean(r.viewerReacted)
    }));
  }

  function computeOptimisticReactions(prevReactions, mode, emoji, selfName) {
    const out = [];
    for (const r of cloneReactions(prevReactions)) {
      if (r.viewerReacted) {
        const nextCount = r.count - 1;
        const nextNames = selfName ? r.senderNames.filter((n) => n !== selfName) : r.senderNames.slice();
        if (nextCount > 0) {
          out.push({ emoji: r.emoji, count: nextCount, senderNames: nextNames, viewerReacted: false });
        }
      } else {
        out.push(r);
      }
    }
    if (mode === 'set' && emoji) {
      const existing = out.find((r) => r.emoji === emoji);
      if (existing) {
        existing.count += 1;
        existing.viewerReacted = true;
        if (selfName && !existing.senderNames.includes(selfName)) {
          existing.senderNames.push(selfName);
        }
      } else {
        out.push({
          emoji,
          count: 1,
          senderNames: selfName ? [selfName] : [],
          viewerReacted: true
        });
      }
    }
    return out;
  }

  function writeLocalMsgReactions(store, tid, mid, nextReactions) {
    if (!store || !mid) return;
    const cloned = cloneReactions(nextReactions);
    const updateArr = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] && arr[i].id === mid) {
          arr[i] = { ...arr[i], reactions: cloned };
        }
      }
    };
    if (store.entities?.dmMessages?.[mid]) {
      store.entities.dmMessages[mid] = { ...store.entities.dmMessages[mid], reactions: cloned };
    }
    if (tid && Array.isArray(store.collections?.dmMessagesByThreadId?.[tid])) {
      updateArr(store.collections.dmMessagesByThreadId[tid]);
    }
    if (Array.isArray(store.dmMessages)) {
      updateArr(store.dmMessages);
    }
    if (store.dmChat && Array.isArray(store.dmChat.messages)) {
      const nextMsgs = store.dmChat.messages.slice();
      updateArr(nextMsgs);
      store.dmChat = { ...store.dmChat, messages: nextMsgs };
    }
  }

  function toggleDmReaction(ctx, mid, emoji, { forceRemove = false } = {}) {
    const store = ctx?.store;
    const msgId = String(mid || '').trim();
    const targetEmoji = String(emoji || '').trim();
    dmReactionPickerMid = '';
    if (!store || !msgId || msgId.startsWith('opt-')) {
      return Promise.resolve({ ok: false, reason: (TCO.ERR && TCO.ERR.MISSING_ID) || 'missing_id' });
    }
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    const msgs = getStoreMessages(store, tid);
    const msg =
      (msgs.length ? msgs : (store.dmChat?.messages || [])).find((m) => m && m.id === msgId) ||
      store.entities?.dmMessages?.[msgId] ||
      null;
    if (!msg) {
      renderParts(ctx, ['reading']);
      return Promise.resolve({ ok: false, reason: (TCO.ERR && TCO.ERR.NOT_FOUND) || 'not_found' });
    }
    const alreadySame = Boolean(
      targetEmoji &&
      Array.isArray(msg.reactions) &&
      msg.reactions.some((r) => r && r.emoji === targetEmoji && r.viewerReacted)
    );
    if (forceRemove && !alreadySame) {
      renderParts(ctx, ['reading']);
      return Promise.resolve({ ok: false, skipped: true });
    }
    const shouldRemove = Boolean(forceRemove || alreadySame);
    if (!shouldRemove && !targetEmoji) {
      renderParts(ctx, ['reading']);
      return Promise.resolve({ ok: false, reason: (TCO.ERR && TCO.ERR.EMPTY) || 'empty' });
    }

    const tr = store.t();
    const selfLabel = (store.config?.displayName || '').trim() || tr.reading?.you || 'You';
    const prevReactions = cloneReactions(msg.reactions);
    const optimistic = computeOptimisticReactions(prevReactions, shouldRemove ? 'remove' : 'set', targetEmoji, selfLabel);
    writeLocalMsgReactions(store, tid, msgId, optimistic);
    renderParts(ctx, ['reading']);

    const req = shouldRemove
      ? (typeof TCO.DmAdapter?.removeDmMessageReactionViaGraphql === 'function'
        ? TCO.DmAdapter.removeDmMessageReactionViaGraphql(msgId)
        : Promise.resolve({ ok: false, reason: (TCO.ERR && TCO.ERR.UNAVAILABLE) || 'unavailable' }))
      : (typeof TCO.DmAdapter?.setDmMessageReactionViaGraphql === 'function'
        ? TCO.DmAdapter.setDmMessageReactionViaGraphql(msgId, targetEmoji)
        : Promise.resolve({ ok: false, reason: (TCO.ERR && TCO.ERR.UNAVAILABLE) || 'unavailable' }));

    const failToast = (reason) => {
      const expiredCode = (TCO.ERR && TCO.ERR.SESSION_EXPIRED) || 'session_expired';
      if (reason === expiredCode) {
        ctx.toast?.(tr.toasts?.sessionExpired);
      } else {
        ctx.toast?.(tr.dm?.reactFail || 'Could not update reaction');
      }
    };

    const reqThenable = req && typeof req.then === 'function' ? req : Promise.resolve(req);
    return reqThenable
      .then((res) => {
        if (!res?.ok) {
          writeLocalMsgReactions(store, tid, msgId, prevReactions);
          renderParts(ctx, ['reading']);
          failToast(res?.reason);
          return res || { ok: false, reason: (TCO.ERR && TCO.ERR.GRAPHQL_ERROR) || 'graphql_error' };
        }
        return res;
      })
      .catch(() => {
        writeLocalMsgReactions(store, tid, msgId, prevReactions);
        renderParts(ctx, ['reading']);
        failToast((TCO.ERR && TCO.ERR.NETWORK_ERROR) || 'network_error');
        return { ok: false, reason: (TCO.ERR && TCO.ERR.NETWORK_ERROR) || 'network_error' };
      });
  }

  function revokeUrlList(urls) {
    if (!Array.isArray(urls) || !urls.length) return;
    if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
    for (const u of urls) {
      if (typeof u === 'string' && u.startsWith('blob:')) {
        try { URL.revokeObjectURL(u); } catch (_) {}
      }
    }
  }

  function registerOptBlobUrls(tid, urls) {
    if (!tid || !Array.isArray(urls) || !urls.length) return;
    let set = optBlobUrlsByThread.get(tid);
    if (!set) {
      set = new Set();
      optBlobUrlsByThread.set(tid, set);
    }
    for (const u of urls) {
      if (typeof u === 'string' && u.startsWith('blob:')) set.add(u);
    }
  }

  function revokeOptBlobUrls(tid) {
    if (!tid) return;
    const set = optBlobUrlsByThread.get(tid);
    if (!set) return;
    revokeUrlList(Array.from(set));
    optBlobUrlsByThread.delete(tid);
  }

  function revokeAllOptBlobUrls() {
    for (const tid of Array.from(optBlobUrlsByThread.keys())) {
      revokeOptBlobUrls(tid);
    }
  }

  function revokeUnusedOptBlobUrls(tid, msgs) {
    if (!tid) return;
    const set = optBlobUrlsByThread.get(tid);
    if (!set || !set.size) return;
    const active = new Set();
    for (const m of msgs || []) {
      for (const item of m?.media || []) {
        if (item?.url) active.add(item.url);
        if (item?.thumbUrl) active.add(item.thumbUrl);
        if (item?.poster) active.add(item.poster);
      }
    }
    const stale = [];
    for (const u of Array.from(set)) {
      if (!active.has(u)) {
        stale.push(u);
        set.delete(u);
      }
    }
    if (!set.size) optBlobUrlsByThread.delete(tid);
    if (stale.length) revokeUrlList(stale);
  }

  function clearPendingFiles(tid, { revoke = true } = {}) {
    if (!tid) return;
    const list = dmPendingFilesByThread.get(tid);
    if (revoke && Array.isArray(list)) {
      revokeUrlList(list.map((item) => item?.url).filter(Boolean));
    }
    dmPendingFilesByThread.delete(tid);
  }

  function clearAllPendingFiles() {
    for (const tid of Array.from(dmPendingFilesByThread.keys())) {
      clearPendingFiles(tid);
    }
  }

  function clearReplyTarget(tid) {
    if (tid) dmReplyTargetByThread.delete(tid);
  }

  function clearAllReplyTargets() {
    dmReplyTargetByThread.clear();
  }

  function syncComposerExtras(ctx, rootEl, tid, canReplyOverride) {
    const viewEl = rootEl?.classList?.contains('tco-dm-view')
      ? rootEl
      : (rootEl?.querySelector?.('.tco-dm-view') || ctx.root?.querySelector('.tco-dm-view'));
    if (!viewEl) return;
    const store = ctx.store;
    const tr = store.t();
    const rd = tr.reading;
    const esc = TCO.escapeHtml;
    const activeTid = tid || viewEl.dataset.tid || store.dmActiveThreadId || '';
    const chat = store.dmChat && store.dmChat.threadId === activeTid ? store.dmChat : null;
    const canReply = typeof canReplyOverride === 'boolean' ? canReplyOverride : Boolean(chat?.canReply);

    const replySlot = viewEl.querySelector('.tco-dm-reply-slot');
    if (replySlot) {
      const replyTarget = activeTid ? dmReplyTargetByThread.get(activeTid) : null;
      if (replyTarget) {
        const prefix = rd.dmReplyTo || 'Replying to';
        const cancelTitle = rd.dmCancelReply || rd.close || 'Cancel reply';
        const snippet = String(replyTarget.text || '[Media]').replace(/\s+/g, ' ').trim();
        TCO.Dom.setHtml(replySlot, `
          <div class="tco-dm-reply-composer-bar">
            <div class="tco-dm-reply-composer-meta">
              <span class="tco-dm-reply-composer-who">${esc(prefix)} ${esc(replyTarget.senderName || '')}</span>
              <span class="tco-dm-reply-composer-snippet">${esc(snippet)}</span>
            </div>
            <button type="button" class="tco-pill-btn tco-dm-reply-composer-close" data-act="dm-reply-cancel" title="${esc(cancelTitle)}">${TCO.Icons.get('close')}</button>
          </div>
        `);
      } else {
        TCO.Dom.setHtml(replySlot, '');
      }
    }

    const filesSlot = viewEl.querySelector('.tco-dm-files-slot');
    const pendingFiles = activeTid ? (dmPendingFilesByThread.get(activeTid) || []) : [];
    if (filesSlot) {
      if (pendingFiles.length) {
        filesSlot.classList.add('has-files');
        const rmTitle = rd.removeImage || 'Remove image';
        const thumbsHtml = pendingFiles.map((item) => `
          <div class="tco-compose-thumb">
            <img src="${esc(item.url)}" alt="${esc(item.file?.name || 'Image')}" />
            <button type="button" class="tco-compose-thumb-rm" data-act="dm-attach-rm" data-fid="${esc(item.id)}" title="${esc(rmTitle)}">&times;</button>
          </div>
        `).join('');
        TCO.Dom.setHtml(filesSlot, `<div class="tco-compose-thumbs">${thumbsHtml}</div>`);
      } else {
        filesSlot.classList.remove('has-files');
        TCO.Dom.setHtml(filesSlot, '');
      }
    }

    const input = viewEl.querySelector('#tco-dm-input');
    const sendBtn = viewEl.querySelector('#tco-dm-send') || viewEl.querySelector('.tco-dm-send');
    if (sendBtn) {
      const hasText = Boolean(input && input.value.trim());
      sendBtn.disabled = !canReply || Boolean(store.dmSending) || (!hasText && !pendingFiles.length);
    }
  }

  function fileSignature(file) {
    if (!file) return '';
    return `${String(file.name || '')}|${Number(file.size || 0)}|${String(file.type || '')}|${Number(file.lastModified || 0)}`;
  }

  function addPendingImageFiles(ctx, rootEl, tid, rawFiles) {
    if (!tid || !rawFiles) return;
    const rawList = Array.from(rawFiles).filter((f) => f && /^image\//i.test(f.type || ''));
    if (!rawList.length) return;
    const existing = dmPendingFilesByThread.get(tid) || [];
    const seenRefs = new Set();
    const seenSigs = new Set();
    for (const item of existing) {
      if (!item?.file) continue;
      seenRefs.add(item.file);
      if (Number(item.file.size || 0) > 0 || item.file.name) {
        seenSigs.add(fileSignature(item.file));
      }
    }
    const incoming = [];
    for (const f of rawList) {
      if (seenRefs.has(f)) continue;
      const hasMeta = Number(f.size || 0) > 0 || Boolean(f.name);
      const sig = hasMeta ? fileSignature(f) : '';
      if (sig && seenSigs.has(sig)) continue;
      seenRefs.add(f);
      if (sig) seenSigs.add(sig);
      incoming.push(f);
    }
    if (!incoming.length) return;
    const tr = ctx.store.t();
    const remaining = MAX_DM_IMAGES - existing.length;
    if (remaining <= 0) {
      ctx.toast?.(tr.toasts.dmMaxImages || tr.toasts.maxImages);
      return;
    }
    const toAdd = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      ctx.toast?.(tr.toasts.dmMaxImages || tr.toasts.maxImages);
    }
    const next = existing.slice();
    for (const file of toAdd) {
      let url = '';
      try { url = URL.createObjectURL(file); } catch (_) {}
      if (!url) continue;
      next.push({
        id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        url
      });
    }
    dmPendingFilesByThread.set(tid, next);
    syncComposerExtras(ctx, rootEl, tid);
  }

  function disconnectTopObserver() {
    if (dmTopObserver) {
      try { dmTopObserver.disconnect(); } catch (_) {}
      dmTopObserver = null;
    }
    if (typeof dmScrollerCleanup === 'function') {
      try { dmScrollerCleanup(); } catch (_) {}
      dmScrollerCleanup = null;
    }
  }

  function buildOlderBarHtml(rd, pageInfo, isLoading) {
    if (isLoading) {
      const lbl = rd.dmLoadingOlder || 'Loading older messages…';
      return `<div class="tco-dm-older-bar is-loading"><span class="tco-dm-spinner" aria-hidden="true"></span><span>${TCO.escapeHtml(lbl)}</span></div>`;
    }
    if (pageInfo && pageInfo.hasMore === false) {
      const lbl = rd.dmBeginningOfThread || 'Beginning of conversation';
      return `<div class="tco-dm-older-bar is-beginning"><span class="tco-dm-beginning">${TCO.escapeHtml(lbl)}</span></div>`;
    }
    return `<div class="tco-dm-older-bar"><button type="button" class="tco-dm-older-btn" data-act="dm-load-older">${TCO.escapeHtml(rd.loadOlder)}</button></div>`;
  }

  function attachTopObserver(ctx, scroller, tid) {
    disconnectTopObserver();
    if (!scroller || !tid) return;
    const store = ctx.store;
    const sentinel = scroller.querySelector('.tco-dm-top-sentinel');
    let lastScrollTop = scroller.scrollTop || 0;
    let lastTouchY = null;

    const tryAutoPull = () => {
      if (dmInitBackfillActiveTid === tid || dmUserScrolledTid !== tid) return;
      if (dmAutoLoadReadyTid !== tid || dmSuppressScrollPull || Date.now() < dmPinToBottomUntil) return;
      if (TCO.Nav?.getActiveViewId?.(store) !== 'dm' || store.dmActiveThreadId !== tid) return;
      if (scroller.scrollHeight <= scroller.clientHeight + 40) return;
      if (scroller.scrollTop > 140) return;
      if (Date.now() - dmLastAutoPullAt < 800) return;
      if ((dmZeroAddStreakByTid.get(tid) || 0) >= 2) return;
      const pi = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
      if (pi?.loadingOlder || store.dmLoadingOlder) return;
      if (pi && pi.hasMore === false) return;
      dmLastAutoPullAt = Date.now();
      pullOlderDm(ctx, { trigger: 'auto' });
    };

    const onWheel = (e) => {
      if (!dmSuppressScrollPull && dmInitBackfillActiveTid !== tid && Number(e?.deltaY || 0) < 0) {
        dmUserScrolledTid = tid;
        if (scroller.scrollTop <= 140) tryAutoPull();
      }
    };
    const onTouchStart = (e) => {
      lastTouchY = e?.touches?.[0]?.clientY ?? null;
    };
    const onTouchMove = (e) => {
      const y = e?.touches?.[0]?.clientY;
      if (!dmSuppressScrollPull && dmInitBackfillActiveTid !== tid && lastTouchY !== null && typeof y === 'number' && y > lastTouchY) {
        dmUserScrolledTid = tid;
      }
      if (typeof y === 'number') lastTouchY = y;
    };
    let lastFallbackAt = 0;
    const hasIO = typeof IntersectionObserver === 'function' && Boolean(sentinel);
    const onScroll = () => {
      const curTop = scroller.scrollTop || 0;
      if (!dmSuppressScrollPull && dmInitBackfillActiveTid !== tid && curTop < lastScrollTop) {
        dmUserScrolledTid = tid;
      }
      lastScrollTop = curTop;
      if (!hasIO) {
        const now = Date.now();
        if (now - lastFallbackAt < 180) return;
        lastFallbackAt = now;
        tryAutoPull();
      }
    };

    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    dmScrollerCleanup = () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('scroll', onScroll);
    };

    if (hasIO) {
      dmTopObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              tryAutoPull();
              break;
            }
          }
        },
        { root: scroller, rootMargin: '120px 0px 0px 0px', threshold: 0 }
      );
      dmTopObserver.observe(sentinel);
    }
  }

  const isFallbackThreadName = (s) => !s || /^Thread\s+\S{1,8}$/i.test(String(s).trim());

  function resolveDmPartner(store, thread, chat) {
    const partnerHandle = String(thread?.partnerUsername || chat?.partnerUsername || '').trim();
    const isHandleOnly = (name) => {
      const n = String(name || '').trim().replace(/^@/, '').toLowerCase();
      const h = partnerHandle.replace(/^@/, '').toLowerCase();
      return Boolean(n && h && n === h);
    };
    const userRec = partnerHandle ? (store?.entities?.users?.[partnerHandle] || null) : null;
    const candidates = [
      thread?.displayName,
      thread?.fullName,
      thread?.name,
      chat?.displayName,
      chat?.fullName,
      chat?.partnerName,
      userRec?.fullName,
      userRec?.displayName
    ].map((v) => String(v || '').trim()).filter(Boolean);

    const isWeak = (c) => isFallbackThreadName(c) || /^Direct Message$/i.test(c);
    const rich = candidates.find((c) => !isWeak(c) && !isHandleOnly(c));
    const nonFallback = rich || candidates.find((c) => !isWeak(c));
    const partner = nonFallback || partnerHandle || 'Direct Message';
    return { partner, partnerHandle };
  }

  function safeStringify(val) {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return '';
    }
  }

  function getStoreThreads(store) {
    if (typeof store?.getDmThreads === 'function') return store.getDmThreads();
    if (typeof TCO.Store?.getDmThreads === 'function') return TCO.Store.getDmThreads();
    return store?.dmThreads || [];
  }

  function getStoreMessages(store, tid) {
    if (!tid) return [];
    if (typeof store?.getDmMessages === 'function') return store.getDmMessages(tid);
    if (typeof TCO.Store?.getDmMessages === 'function') return TCO.Store.getDmMessages(tid);
    return store?.dmHistoryByThread?.get?.(tid) || [];
  }

  function clearDmSliceFlush() {
    if (dmSliceFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(dmSliceFlushTimer);
      else clearTimeout(dmSliceFlushTimer);
      dmSliceFlushTimer = null;
    }
  }

  function captureDmMediaHeights(container) {
    const heights = new Map();
    if (!container) return heights;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      if (!mkey || heights.has(mkey)) return;
      const h = Math.round(box.getBoundingClientRect?.().height || box.offsetHeight || 0);
      if (h > 0) heights.set(mkey, h);
    });
    return heights;
  }

  const ERR = TCO.ERR || {};
  function applyDmMediaHeights(container, heightMap) {
    if (!container || !heightMap || !heightMap.size) return;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      const h = mkey ? heightMap.get(mkey) : 0;
      if (!h) return;
      box.style.minHeight = `${h}px`;
      const img = box.querySelector('img');
      if (img) {
        if (img.complete) {
          box.style.minHeight = '';
          return;
        }
        let done = false;
        const clear = () => {
          if (done) return;
          done = true;
          if (box.isConnected) box.style.minHeight = '';
        };
        img.addEventListener('load', clear, { once: true });
        img.addEventListener('error', clear, { once: true });
        setTimeout(clear, 1200);
        return;
      }
      const vid = box.querySelector('video');
      if (vid) {
        if (Number(vid.readyState || 0) >= 1 || Number(vid.videoHeight || 0) > 0) {
          box.style.minHeight = '';
          return;
        }
        let done = false;
        const clear = () => {
          if (done) return;
          done = true;
          if (box.isConnected) box.style.minHeight = '';
        };
        vid.addEventListener('loadedmetadata', clear, { once: true });
        vid.addEventListener('error', clear, { once: true });
        setTimeout(clear, 800);
        return;
      }
      box.style.minHeight = '';
    });
  }

  function ensureDmSliceSubscription(ctx) {
    if (!ctx?.store || typeof ctx.store.subscribe !== 'function') return;
    dmSliceCtx = ctx;
    if (dmSliceStores.has(ctx.store)) return;
    dmSliceStores.add(ctx.store);
    ctx.store.subscribe('dm', (store) => {
      if (dmSliceFlushTimer !== null) return;
      const runFlush = () => {
        dmSliceFlushTimer = null;
        TCO.Runtime?.syncUnreadTabTitle?.();
        const activeCtx = dmSliceCtx;
        if (!activeCtx?.root || !document.contains(activeCtx.root)) return;
        const parts = TCO.Nav?.getActiveViewId?.(store) === 'dm'
          ? ['rail', 'folders', 'list', 'reading', 'status']
          : ['rail', 'folders'];
        renderParts(activeCtx, parts);
      };
      if (typeof requestAnimationFrame === 'function') {
        dmSliceFlushTimer = requestAnimationFrame(runFlush);
      } else {
        dmSliceFlushTimer = setTimeout(runFlush, 16);
      }
    });
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function clearDmInitHideTimer() {
    if (dmInitHideTimer !== null) {
      clearTimeout(dmInitHideTimer);
      dmInitHideTimer = null;
    }
  }

  function findActiveDmScroller(ctx, tid) {
    if (!ctx?.root) return null;
    const viewEl = ctx.root.querySelector?.('.tco-dm-view');
    if (viewEl && (!tid || viewEl.dataset?.tid === tid)) {
      return viewEl.querySelector?.('.tco-dm-scroll') || null;
    }
    return ctx.root.querySelector?.('.tco-dm-scroll') || null;
  }

  function scrollDmToBottom(ctx, tid) {
    const store = ctx?.store;
    if (!store || store.dmActiveThreadId !== tid) return;
    const scroller = findActiveDmScroller(ctx, tid);
    if (!scroller) return;
    dmSuppressScrollPull = true;
    try {
      scroller.scrollTop = scroller.scrollHeight;
    } finally {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (store.dmActiveThreadId === tid && scroller && document.contains?.(scroller)) {
            scroller.scrollTop = scroller.scrollHeight;
          }
          dmSuppressScrollPull = false;
        });
      } else {
        dmSuppressScrollPull = false;
      }
    }
  }

  function revealInitializedThread(ctx, tid, gen) {
    clearDmInitHideTimer();
    const store = ctx?.store;
    if ((gen !== undefined && gen !== dmInitBackfillGen) || !store || store.dmActiveThreadId !== tid) {
      if (dmInitHideTid === tid) dmInitHideTid = '';
      const staleScroller = ctx?.root?.querySelector?.('.tco-dm-scroll.is-initializing');
      staleScroller?.classList?.remove?.('is-initializing');
      return;
    }
    store.dmOlderWindowUntil = 0;
    dmPinToBottomUntil = Date.now() + 800;
    renderParts(ctx, ['list', 'reading', 'status']);
    const scroller = findActiveDmScroller(ctx, tid);
    if (!scroller) {
      if (dmInitHideTid === tid) dmInitHideTid = '';
      return;
    }
    dmSuppressScrollPull = true;
    const finishReveal = () => {
      try {
        if (store.dmActiveThreadId === tid && scroller && (!document.contains || document.contains(scroller))) {
          scroller.scrollTop = scroller.scrollHeight;
        }
        if (dmInitHideTid === tid) dmInitHideTid = '';
        scroller.classList?.remove?.('is-initializing');
      } finally {
        dmSuppressScrollPull = false;
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if ((gen !== undefined && gen !== dmInitBackfillGen) || store.dmActiveThreadId !== tid) {
          if (dmInitHideTid === tid) dmInitHideTid = '';
          scroller.classList?.remove?.('is-initializing');
          dmSuppressScrollPull = false;
          return;
        }
        if (scroller && (!document.contains || document.contains(scroller))) {
          scroller.scrollTop = scroller.scrollHeight;
        }
        requestAnimationFrame(finishReveal);
      });
    } else {
      finishReveal();
    }
  }

  function pullOlderDm(ctx, optsOrSilent = false) {
    const store = ctx.store;
    const trigger = typeof optsOrSilent === 'object'
      ? String(optsOrSilent?.trigger || 'manual')
      : (optsOrSilent ? 'auto' : 'manual');
    const isInit = trigger === 'init';
    const isAuto = trigger === 'auto';
    const isSilent = isAuto || isInit;
    if (!TCO.isBetaActive?.(store.config)) {
      if (!isSilent) ctx.toast?.(store.t().betaDisabledNotice);
      return Promise.resolve(null);
    }
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    if (!tid) return Promise.resolve(null);
    const curInfo = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
    if (curInfo?.loadingOlder || store.dmLoadingOlder) return Promise.resolve(null);
    if (curInfo && curInfo.hasMore === false) return Promise.resolve(null);

    if (!isSilent) {
      dmZeroAddStreakByTid.set(tid, 0);
    }
    const now = Date.now();
    if (isInit) {
      store.dmOlderWindowUntil = 0;
      dmPinToBottomUntil = now + 800;
    } else {
      store.dmOlderWindowUntil = now + 4500;
    }
    if (typeof store.setDmPageLoading === 'function') {
      store.setDmPageLoading(tid, true);
    } else {
      store.dmLoadingOlder = true;
    }
    renderParts(ctx, ['reading', 'status']);

    return Promise.resolve(TCO.Extractor?.loadOlderDm?.(tid))
      .then((res) => {
        if (isInit) {
          store.dmOlderWindowUntil = 0;
          dmPinToBottomUntil = Date.now() + 800;
        }
        if (res?.reason === 'session_expired') {
          store.dmOlderWindowUntil = 0;
          ctx.toast?.(store.t().toasts.sessionExpired);
          return res;
        }
        const ok = res === true || res?.ok === true;
        if (!ok) {
          store.dmOlderWindowUntil = 0;
          if (!isSilent && res?.reason && res.reason !== ERR.NO_THREAD) {
            const tr = store.t?.() || TCO.I18N[store.lang()] || TCO.I18N.en;
            ctx.toast?.(tr.toasts.dmOlderSyncFail);
          }
          return res;
        }
        const added = Number(res?.addedCount || 0);
        if (isAuto) {
          if (added === 0 && res?.hasMore !== false) {
            dmZeroAddStreakByTid.set(tid, (dmZeroAddStreakByTid.get(tid) || 0) + 1);
          } else if (added > 0) {
            dmZeroAddStreakByTid.set(tid, 0);
          }
        } else if (added > 0) {
          dmZeroAddStreakByTid.set(tid, 0);
        }
        return res;
      })
      .catch(() => {
        store.dmOlderWindowUntil = 0;
        return null;
      })
      .finally(() => {
        if (typeof store.setDmPageLoading === 'function') {
          store.setDmPageLoading(tid, false);
        } else {
          store.dmLoadingOlder = false;
        }
        if (isInit) {
          store.dmOlderWindowUntil = 0;
          dmPinToBottomUntil = Date.now() + 800;
          renderParts(ctx, ['reading', 'status']);
          scrollDmToBottom(ctx, tid);
        } else {
          renderParts(ctx, ['reading', 'status']);
          store.dmOlderWindowUntil = 0;
        }
      });
  }

  async function runInitBackfill(ctx, tid, gen, maxRounds = 2) {
    const store = ctx.store;
    if (!store || gen !== dmInitBackfillGen || store.dmActiveThreadId !== tid) return;
    const initialMsgs = getStoreMessages(store, tid);
    const initialPi = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
    if (!initialMsgs.length || initialMsgs.length >= 10 || initialPi?.hasMore !== true || !initialPi?.endCursor) {
      return;
    }

    dmInitBackfillActiveTid = tid;
    store.dmOlderWindowUntil = 0;
    dmPinToBottomUntil = Date.now() + 800;
    try {
      for (let round = 0; round < maxRounds; round++) {
        if (gen !== dmInitBackfillGen || store.dmActiveThreadId !== tid) break;
        const curMsgs = getStoreMessages(store, tid);
        const curPi = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
        if (!curMsgs.length || curMsgs.length >= 10 || curPi?.hasMore !== true || !curPi?.endCursor) break;
        const res = await pullOlderDm(ctx, { trigger: 'init' });
        if (!res || !(res === true || res.ok === true)) break;
        if (Number(res.addedCount || 0) <= 0 || res.hasMore === false) break;
      }
    } finally {
      if (dmInitBackfillActiveTid === tid) {
        dmInitBackfillActiveTid = '';
      }
      if (gen === dmInitBackfillGen && store.dmActiveThreadId === tid && dmInitHideTid !== tid) {
        store.dmOlderWindowUntil = 0;
        dmPinToBottomUntil = Date.now() + 800;
        renderParts(ctx, ['reading', 'status']);
        scrollDmToBottom(ctx, tid);
      }
    }
  }

  function finalizeDmSendResult(ctx, { tid = '', text = '', replyTarget = null, previewItems = [], hadFiles = false, res = null, viewEl = null, input = null, sendBtn = null } = {}) {
    const store = ctx.store;
    const tr = store.t();
    const safeItems = Array.isArray(previewItems) ? previewItems : [];
    const safeHadFiles = Boolean(hadFiles || safeItems.length > 0);
    const previewUrls = safeItems.map((it) => it?.url).filter(Boolean);

    if (res?.ok) {
      const isDirectTextGraphql = !safeHadFiles && Boolean(res.messageId);
      const listPreview = text || '[Media]';
      if (input) input.value = '';
      dmPinToBottomUntil = Date.now() + 4500;
      store.dmOlderWindowUntil = 0;
      if (store.dmActiveThreadId) store.dmDraftByThread.delete(store.dmActiveThreadId);
      syncComposerExtras(ctx, viewEl, tid);

      if (tid) {
        const now = isDirectTextGraphql ? (Number(res.timestampMs) || Date.now()) : Date.now();
        const timeLabel = typeof TCO.formatTimestamp === 'function'
          ? (TCO.formatTimestamp(now, store.lang?.() || 'en')?.short || '')
          : '';
        const prevThread = getStoreThreads(store).find((t) => t.id === tid) || null;
        const threadPatch = {
          ...(prevThread || { id: tid }),
          id: tid,
          preview: listPreview,
          lastActivityAt: Math.max(Number(prevThread?.lastActivityAt || 0), now),
          timeLabel: timeLabel || prevThread?.timeLabel || ''
        };
        store.dmOlderWindowUntil = 0;
        const upsertTarget = typeof store.upsertDmData === 'function'
          ? store
          : (typeof TCO.Store?.upsertDmData === 'function' ? TCO.Store : null);

        if (isDirectTextGraphql) {
          // Pure native GraphQL send already committed the canonical SlideMessage to Store.
          if (upsertTarget) {
            upsertTarget.upsertDmData({
              threads: [threadPatch],
              activeThreadId: tid
            });
          }
          renderParts(ctx, ['list', 'reading', 'status']);
        } else {
          const optMedia = safeItems
            .filter((it) => it && it.url)
            .map((it) => ({
              type: 'image',
              url: it.url,
              thumbUrl: it.url,
              alt: it.file?.name || ''
            }));
          if (optMedia.length) {
            registerOptBlobUrls(tid, optMedia.map((m) => m.url));
          }
          const optReplyTo = replyTarget
            ? {
                id: replyTarget.id || '',
                senderName: replyTarget.senderName || '',
                isSelf: Boolean(replyTarget.isSelf),
                text: replyTarget.text || '',
                hasMedia: Boolean(replyTarget.hasMedia)
              }
            : null;
          const optPayload = {
            id: `opt-${now}`,
            kind: 'message',
            isSelf: true,
            text,
            timestamp: now,
            media: optMedia,
            sharedPosts: [],
            hasMedia: safeHadFiles,
            replyTo: optReplyTo
          };
          const optMsg = TCO.Schema?.createDmMessageRecord
            ? TCO.Schema.createDmMessageRecord(optPayload)
            : optPayload;
          if (upsertTarget) {
            upsertTarget.upsertDmData({
              threads: [threadPatch],
              messagesByThreadId: { [tid]: [optMsg] },
              activeThreadId: tid
            });
          }
          renderParts(ctx, ['list', 'reading', 'status']);
          if (!text && safeHadFiles) {
            setTimeout(() => TCO.DmAdapter?.fetchDmThreadMessages?.(tid), 900);
            setTimeout(() => TCO.DmAdapter?.fetchDmThreadMessages?.(tid), 1800);
            setTimeout(() => {
              if (store.dmActiveThreadId !== tid) return;
              const curMsgs = getStoreMessages(store, tid);
              const stillHasOptMedia = curMsgs.some((m) => String(m?.id || '').startsWith('opt-') && m?.hasMedia);
              if (stillHasOptMedia) {
                TCO.DmAdapter?.fetchDmThreadMessages?.(tid);
              }
            }, 3200);
          } else {
            setTimeout(() => {
              TCO.DmAdapter?.fetchDmThreadMessages?.(tid);
            }, 1200);
          }
        }
      } else if (previewUrls.length) {
        revokeUrlList(previewUrls);
      }

      setTimeout(() => {
        const liveBtn = sendBtn?.isConnected ? sendBtn : (ctx.root?.querySelector('#tco-dm-send') || ctx.root?.querySelector('.tco-dm-send'));
        TCO.Dom?.flashButtonState?.(liveBtn, tr.feedback.sent, {
          variant: 'success',
          duration: 1600,
          disabled: false
        });
        setTimeout(() => syncComposerExtras(ctx, ctx.root?.querySelector('.tco-dm-view'), tid), 1650);
      }, 160);
      ctx.toast?.(tr.toasts.dmSent);
      setTimeout(() => {
        const box = ctx.root?.querySelector('#tco-dm-input');
        if (box && document.contains(box)) {
          try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
        }
      }, 180);
      if (!isDirectTextGraphql) {
        setTimeout(() => TCO.Runtime?.resync?.(), 380);
        setTimeout(() => TCO.Runtime?.resync?.(), 1000);
        setTimeout(() => TCO.Runtime?.resync?.(), 1900);
      }
      return true;
    }

    if (previewUrls.length) {
      revokeUrlList(previewUrls);
    }
    if (!safeHadFiles && replyTarget && tid) {
      dmReplyTargetByThread.set(tid, replyTarget);
    }
    TCO.Dom?.restoreButtonState?.(sendBtn);
    syncComposerExtras(ctx, viewEl, tid);
    if (res?.reason === ERR.SESSION_EXPIRED) {
      ctx.toast?.(tr.toasts.sessionExpired);
    } else if (res?.reason === ERR.WRONG_THREAD) {
      ctx.toast?.(tr.toasts.dmWrongThread || tr.toasts.dmSendFail);
    } else if (res?.reason === ERR.NO_REPLY_TARGET) {
      ctx.toast?.(tr.toasts.dmReplyNoTarget || tr.toasts.dmSendFail);
    } else if (res?.reason === ERR.NO_FILE_INPUT) {
      ctx.toast?.(tr.toasts.dmAttachFail || tr.toasts.dmSendFail);
    } else if (res?.reason !== ERR.BUSY && res?.reason !== ERR.EMPTY) {
      ctx.toast?.(tr.toasts.dmSendFail);
    }
    return false;
  }

  async function sendActiveDm(ctx, btnEl) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (dmSendInFlight || store.dmSending) return;
    const tr = store.t();
    const viewEl = ctx.root?.querySelector('.tco-dm-view');
    const input = ctx.root?.querySelector('#tco-dm-input');
    if (!input) return;
    const tid = store.dmActiveThreadId || viewEl?.dataset?.tid || store.dmChat?.threadId || TCO.DmAdapter?.getDmThreadId?.() || '';
    const text = input.value.trim();
    const replyTarget = tid ? (dmReplyTargetByThread.get(tid) || null) : null;
    const pendingFiles = tid ? (dmPendingFilesByThread.get(tid) || []) : [];
    if (!text && !pendingFiles.length) return;

    const sendBtn = btnEl || ctx.root?.querySelector('#tco-dm-send') || ctx.root?.querySelector('.tco-dm-send');
    const previewItems = pendingFiles
      .map((x) => ({ id: x?.id || '', file: x?.file || null, url: x?.url || '' }))
      .filter((x) => x.file);
    const fileObjs = previewItems.map((x) => x.file);
    const hadFiles = fileObjs.length > 0;
    dmSendInFlight = true;
    store.dmSending = true;
    if (sendBtn) sendBtn.disabled = true;
    TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sending, {
      sticky: true,
      disabled: true,
      variant: 'pending'
    });

    if (tid) {
      clearReplyTarget(tid);
      clearPendingFiles(tid, { revoke: false });
    }
    const fileInputEl = viewEl?.querySelector?.('.tco-dm-file-input');
    if (fileInputEl) fileInputEl.value = '';
    syncComposerExtras(ctx, viewEl, tid);

    let res;
    try {
      res = await Promise.resolve(
        TCO.DmAdapter?.sendDmMessage
          ? TCO.DmAdapter.sendDmMessage({
              threadId: tid,
              text,
              replyToId: replyTarget?.id || '',
              replyToText: replyTarget?.text || '',
              replyTo: replyTarget,
              files: fileObjs
            })
          : TCO.Extractor?.sendDm?.(text)
      );
    } catch (err) {
      console.warn('[TCO] sendActiveDm error:', err);
      res = { ok: false, reason: 'exception' };
    } finally {
      dmSendInFlight = false;
      store.dmSending = false;
    }

    finalizeDmSendResult(ctx, { tid, text, replyTarget, previewItems, hadFiles, res, viewEl, input, sendBtn });
  }

  function openDmThread(ctx, tid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (!tid) return;
    if (store.dmActiveThreadId !== tid) {
      store.clearUnlockedMedia?.();
    }
    store.rail = 'mail';
    store.folder = 'dm';
    store.readingOverlay = null;
    store.dmActiveThreadId = tid;
    const initGen = ++dmInitBackfillGen;
    clearDmInitHideTimer();
    dmInitHideTid = '';
    dmInitBackfillActiveTid = '';
    dmUserScrolledTid = '';
    dmAutoLoadReadyTid = '';
    store.dmOlderWindowUntil = 0;
    dmPinToBottomUntil = Date.now() + 800;
    closeDmContextMenu();
    dmReactionPickerMid = '';
    cleanupDocPopoverListener();
    lastReadingFp = '';
    const prevThread = store.entities?.dmThreads?.[tid] || null;
    const wasUnread = Boolean(prevThread?.unread);
    if (typeof store.markDmThreadRead === 'function') store.markDmThreadRead(tid);
    else TCO.Store?.markDmThreadRead?.(tid);
    if (wasUnread && typeof TCO.DmAdapter?.markDmThreadReadViaGraphql === 'function') {
      Promise.resolve(TCO.DmAdapter.markDmThreadReadViaGraphql(tid, prevThread?.lastActivityAt || Date.now())).catch(() => {});
    }
    TCO.Runtime?.syncUnreadTabTitle?.();
    TCO.DmAdapter?.pokeDmPolling?.();
    const navigated = TCO.Extractor?.isOnMessagesPage?.()
      ? Boolean(TCO.Extractor?.openDmThread?.(tid))
      : false;
    if (typeof TCO.DmAdapter?.ensureNativeDmThread === 'function') {
      Promise.resolve(TCO.DmAdapter.ensureNativeDmThread(tid))
        .then((ok) => {
          if (ok && store.dmActiveThreadId === tid) {
            TCO.Runtime?.resync?.();
          }
        })
        .catch(() => {});
    }
    const existingMsgs = getStoreMessages(store, tid);
    const existingPi = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
    const needFetch = typeof TCO.DmAdapter?.fetchDmThreadMessages === 'function' &&
      (existingMsgs.length <= 1 || !navigated);
    const willNeedBackfill = existingMsgs.length > 0 && existingMsgs.length < 10 &&
      existingPi?.hasMore === true && Boolean(existingPi?.endCursor);
    const shouldHideInit = Boolean(needFetch || willNeedBackfill);
    if (shouldHideInit) {
      dmInitHideTid = tid;
      dmInitHideTimer = setTimeout(() => {
        dmInitHideTimer = null;
        if (dmInitHideTid === tid) {
          revealInitializedThread(ctx, tid, initGen);
        }
      }, 1500);
    }
    store.dmBusy = needFetch;
    if (navigated) {
      setTimeout(() => TCO.Runtime?.resync?.(), 350);
    }
    renderParts(ctx, ['rail', 'folders', 'list', 'reading', 'status']);
    if (needFetch) {
      Promise.resolve(TCO.DmAdapter.fetchDmThreadMessages(tid))
        .then((res) => {
          if (res?.reason === 'session_expired') {
            ctx.toast?.(store.t().toasts.sessionExpired);
          }
        })
        .catch(() => {})
        .finally(() => {
          store.dmBusy = false;
          if (initGen !== dmInitBackfillGen || store.dmActiveThreadId !== tid) {
            if (dmInitHideTid === tid) revealInitializedThread(ctx, tid, initGen);
            return;
          }
          runInitBackfill(ctx, tid, initGen, 2)
            .catch(() => {})
            .finally(() => {
              revealInitializedThread(ctx, tid, initGen);
            });
        });
    } else if (willNeedBackfill) {
      runInitBackfill(ctx, tid, initGen, 2)
        .catch(() => {})
        .finally(() => {
          revealInitializedThread(ctx, tid, initGen);
        });
    } else {
      scrollDmToBottom(ctx, tid);
    }
  }

  function armUnsend(ctx, mid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    if (!mid) return;
    store.dmUnsendingId = mid;
    clearTimeout(unsendTimer);
    unsendTimer = setTimeout(() => {
      if (store.dmUnsendingId === mid) {
        store.dmUnsendingId = null;
        renderParts(ctx, ['reading']);
      }
    }, 3500);
    renderParts(ctx, ['reading']);
  }

  function cancelUnsend(ctx) {
    clearTimeout(unsendTimer);
    unsendTimer = null;
    if (ctx.store.dmUnsendingId !== null) {
      ctx.store.dmUnsendingId = null;
      renderParts(ctx, ['reading']);
    }
  }

  function confirmUnsend(ctx, mid) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    const tr = store.t();
    if (!mid) return;
    const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';
    clearTimeout(unsendTimer);
    unsendTimer = null;
    store.dmUnsendingId = null;
    renderParts(ctx, ['reading']);
    ctx.toast?.(tr.toasts.unsending);
    Promise.resolve(
      TCO.DmAdapter?.unsendDm
        ? TCO.DmAdapter.unsendDm(mid, { threadId: tid })
        : TCO.Extractor?.unsendDm?.(mid)
    )
      .then((res) => {
        if (res?.ok) {
          if (tid) {
            if (typeof store.removeDmMessage === 'function') {
              store.removeDmMessage(tid, mid);
            } else {
              TCO.Store?.removeDmMessage?.(tid, mid);
            }
          }
          renderParts(ctx, ['list', 'reading', 'status']);
          ctx.toast?.(tr.toasts.unsent);
          Promise.resolve(TCO.DmAdapter?.fetchDmInbox?.()).catch(() => {});
        } else {
          const msg = res?.reason === ERR.SESSION_EXPIRED
            ? tr.toasts.sessionExpired
            : (res?.reason === ERR.WRONG_THREAD ? (tr.toasts.dmWrongThread || tr.toasts.unsendFail) : tr.toasts.unsendFail);
          ctx.toast?.(msg);
        }
      })
      .catch((err) => {
        console.warn('[TCO] dm-unsend failed:', err);
        clearTimeout(unsendTimer);
        unsendTimer = null;
        store.dmUnsendingId = null;
        store.dmBusy = false;
        renderParts(ctx, ['reading']);
        ctx.toast?.(tr.toasts.unsendFail);
      });
  }

  function refreshDm(ctx, btnEl) {
    const store = ctx.store;
    if (!TCO.isBetaActive?.(store.config)) {
      ctx.toast?.(store.t().betaDisabledNotice);
      return;
    }
    const tr = store.t();
    dmAutoFetchAttempted = false;
    const btn = btnEl || ctx.root?.querySelector('[data-act="dm-refresh"]');
    TCO.Dom?.flashButtonState?.(btn, tr.feedback.syncing, { sticky: true, variant: 'pending' });
    store.dmBusy = true;
    renderParts(ctx, ['list', 'status']);
    if (TCO.Extractor?.isOnMessagesPage?.()) {
      TCO.Runtime?.resync?.();
    }

    const tasks = [];
    if (typeof TCO.DmAdapter?.fetchDmInbox === 'function') {
      tasks.push(Promise.resolve(TCO.DmAdapter.fetchDmInbox()));
    }
    if (store.dmActiveThreadId && typeof TCO.DmAdapter?.fetchDmThreadMessages === 'function') {
      tasks.push(Promise.resolve(TCO.DmAdapter.fetchDmThreadMessages(store.dmActiveThreadId)));
    }

    Promise.all(tasks.map((p) => p.catch((err) => ({ ok: false, error: err }))))
      .then((results) => {
        const expired = results.some((r) => r?.reason === 'session_expired');
        const liveBtn = btn?.isConnected ? btn : ctx.root?.querySelector('[data-act="dm-refresh"]');
        if (expired) {
          TCO.Dom?.restoreButtonState?.(liveBtn);
          ctx.toast?.(tr.toasts.sessionExpired);
        } else {
          TCO.Dom?.flashButtonState?.(liveBtn, tr.feedback.synced, { variant: 'success', duration: 1600 });
          ctx.toast?.(tr.toasts.synced);
        }
      })
      .finally(() => {
        store.dmBusy = false;
        renderParts(ctx, ['folders', 'list', 'reading', 'status']);
      });
  }

  function filteredThreads(store) {
    let list = getStoreThreads(store).slice();
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter((t) => `${t.name || ''} ${t.preview || ''}`.toLowerCase().includes(q));
    }
    list.sort((a, b) => (Number(b?.lastActivityAt || 0) - Number(a?.lastActivityAt || 0)) || String(a?.id || '').localeCompare(String(b?.id || '')));
    return list;
  }

  const DmViewModule = {
    id: 'dm',

    ingest(snap, ctx) {
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const dm = snap?.dm || {};
      store.dmBusy = false;
      store.dmLoadingOlder = false;

      let listDirty = snap.pageType !== store.lastPageType;
      let readingDirty = false;
      const prevActiveTid = store.dmActiveThreadId;
      const tid = dm.activeChat?.threadId || dm.activeThreadId || '';
      const preferPrepend = Date.now() < store.dmOlderWindowUntil;
      const messagesByThreadId = dm.activeChat && tid
        ? { [tid]: dm.activeChat.messages || [] }
        : undefined;

      if (typeof store.upsertDmData === 'function') {
        const prevThreads = getStoreThreads(store);
        const prevMsgs = tid ? getStoreMessages(store, tid) : [];
        const res = store.upsertDmData({
          threads: dm.threads?.length ? dm.threads : undefined,
          messagesByThreadId,
          activeThreadId: dm.activeThreadId || undefined,
          preferPrepend
        });
        const nextThreads = getStoreThreads(store);
        if (res?.changed && safeStringify(prevThreads) !== safeStringify(nextThreads)) {
          listDirty = true;
        }
        if (dm.activeThreadId && dm.activeThreadId !== prevActiveTid) {
          listDirty = true;
          readingDirty = true;
        }
        if (dm.activeChat && tid) {
          const merged = getStoreMessages(store, tid);
          revokeUnusedOptBlobUrls(tid, merged);
          const nextChat = { ...dm.activeChat, messages: merged };
          if (safeStringify(store.dmChat) !== safeStringify(nextChat) || merged.length !== prevMsgs.length) {
            store.dmChat = nextChat;
            store.dmMessages = merged;
            store.dmPartner = nextChat.partnerName || '';
            store.dmLastMsgCount = merged.length;
            readingDirty = true;
          }
        }
      } else {
        if (dm.threads?.length) {
          if (safeStringify(store.dmThreads) !== safeStringify(dm.threads)) {
            store.dmThreads = dm.threads;
            listDirty = true;
          }
        }
        if (dm.activeThreadId && dm.activeThreadId !== store.dmActiveThreadId) {
          store.dmActiveThreadId = dm.activeThreadId;
          listDirty = true;
          readingDirty = true;
        }
        if (dm.activeChat) {
          const prev = tid ? (store.dmHistoryByThread.get(tid) || []) : [];
          const merged = TCO.Schema.mergeDmHistory(prev, dm.activeChat.messages || [], preferPrepend);
          if (tid) {
            store.dmHistoryByThread.set(tid, merged);
            revokeUnusedOptBlobUrls(tid, merged);
          }
          const nextChat = { ...dm.activeChat, messages: merged };
          if (safeStringify(store.dmChat) !== safeStringify(nextChat)) {
            store.dmChat = nextChat;
            store.dmMessages = merged;
            store.dmPartner = nextChat.partnerName || '';
            store.dmLastMsgCount = merged.length;
            readingDirty = true;
          }
        }
      }

      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      if (!TCO.isBetaActive?.(ctx.store.config)) {
        return { items: 0, unread: 0, updating: false };
      }
      const threads = getStoreThreads(ctx.store);
      return {
        items: threads.length,
        unread: threads.filter((t) => t.unread).length,
        updating: Boolean(ctx.store.dmBusy || ctx.store.dmLoadingOlder)
      };
    },

    renderList(ctx, el) {
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(tr.folders.dm)}</span>
            <span class="tco-beta-badge">${esc(tr.betaBadge)}</span>
          </div>
          <div class="tco-list-tools">
            ${betaEnabled ? `<button type="button" class="tco-icon-btn" data-act="dm-refresh" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>` : ''}
          </div>
        `);
      }

      if (!scroll) return;
      if (!betaEnabled) {
        TCO.Dom.setHtml(scroll, `
          <div class="tco-empty">
            <div>${esc(tr.betaDisabledNotice)}</div>
            <div style="margin-top:12px"><button type="button" class="tco-btn tco-btn-primary" data-act="enable-beta">${esc(tr.betaEnableBtn)}</button></div>
          </div>
        `);
        return;
      }
      const list = filteredThreads(store);
      if (!list.length) {
        if (!store.dmBusy && !dmAutoFetchAttempted && typeof TCO.DmAdapter?.fetchDmInbox === 'function') {
          dmAutoFetchAttempted = true;
          store.dmBusy = true;
          Promise.resolve(TCO.DmAdapter.fetchDmInbox())
            .catch(() => {})
            .finally(() => {
              store.dmBusy = false;
              renderParts(ctx, ['rail', 'folders', 'list', 'status']);
            });
        }
        TCO.Dom.setHtml(scroll, `
          <div class="tco-empty">
            <div>${store.dmBusy ? ls.loadingDm : ls.emptyDm}</div>
            <div style="margin-top:8px;font-size:12px">${ls.dmHint}</div>
            <div style="margin-top:12px"><button type="button" class="tco-btn" data-act="dm-refresh">${ls.refreshDm}</button></div>
          </div>
        `);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, list.map((t) => ({
        key: `dm:${t.id}`,
        html: `
          <div class="tco-row ${t.unread ? 'unread' : ''} ${t.id === store.dmActiveThreadId ? 'selected' : ''}" data-act="dm-open" data-tid="${esc(t.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${esc(resolveDmPartner(store, t, null).partner)}</span>
                <span class="tco-row-time">${esc(t.timeLabel)}</span>
              </div>
              <div class="tco-row-mid"><span class="tco-row-subject">${ls.dmSub}</span></div>
              <div class="tco-row-preview">${esc(t.preview || ls.dmClick)}</div>
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      TCO.FeedView?.ensureMediaImageFallback?.(pane);
      ensureDmSliceSubscription(ctx);
      const store = ctx.store;
      const tr = store.t();
      const esc = TCO.escapeHtml;
      const lang = store.lang();

      if (!TCO.isBetaActive?.(store.config)) {
        const betaFp = `dm:beta-disabled:${lang}`;
        if (lastReadingFp === betaFp && pane.classList.contains('empty') && pane.querySelector('.tco-beta-placeholder')) return;
        lastReadingFp = betaFp;
        ctx.videoMirror?.stop?.();
        pane.classList.add('empty');
        pane.innerHTML = `
          <div class="tco-blank-state tco-beta-placeholder">
            <div class="tco-blank-icon">${TCO.Icons.get('railDm')}</div>
            <div class="tco-blank-title">${esc(tr.folders.dm)} <span class="tco-beta-badge">${esc(tr.betaBadge)}</span></div>
            <div class="tco-blank-sub">${esc(tr.betaDisabledNotice)}</div>
            <button type="button" class="tco-btn tco-btn-primary" data-act="enable-beta">${esc(tr.betaEnableBtn)}</button>
          </div>
        `;
        return;
      }

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastReadingFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const rd = tr.reading;
      const tid = store.dmActiveThreadId || store.dmChat?.threadId || '';

      if (!tid) {
        if (lastReadingFp === 'dm:empty' && pane.classList.contains('empty')) return;
        lastReadingFp = 'dm:empty';
        ctx.videoMirror?.stop?.();
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      const revealKey = `dm:${tid}`;
      const revealed = !store.config.blurMedia || store.revealedIds.has(revealKey);
      const allThreads = getStoreThreads(store);
      const chat = store.dmChat && store.dmChat.threadId === tid ? store.dmChat : null;
      const storeMsgs = getStoreMessages(store, tid);
      const msgs = storeMsgs.length ? storeMsgs : (chat?.messages || []);
      const matchedThread = allThreads.find((t) => t.id === tid) || null;
      const { partner, partnerHandle } = resolveDmPartner(store, matchedThread, chat);
      const selfLabel = (store.config.displayName || '').trim() || tr.reading.you;
      const canReply = Boolean(chat?.canReply);
      const hasDmMedia = msgs.some((m) =>
        (m.media || []).some((x) => x && x.type !== 'audio') ||
        (m.sharedPosts || []).some((s) => s.thumb) ||
        (m.hasMedia && (!m.media || !m.media.length))
      );
      const pageInfo = typeof store.getDmPageInfo === 'function' ? store.getDmPageInfo(tid) : null;
      const isOlderLoading = Boolean(pageInfo?.loadingOlder || store.dmLoadingOlder);
      const olderBarHtml = buildOlderBarHtml(rd, pageInfo, isOlderLoading);

      const unlockedKeySig = Array.from(store.unlockedMediaKeys || []).sort().join(',');
      const fp = [
        lang, tid, partner, partnerHandle, selfLabel, canReply, revealed, store.config.hoverPeek,
        unlockedKeySig,
        store.dmBusy, isOlderLoading, String(pageInfo?.hasMore), Boolean(pageInfo?.exhausted), store.dmUnsendingId || '', dmReactionPickerMid,
        msgs.map((m) => {
          const replyKey = m.replyTo ? `${m.replyTo.id || ''}:${(m.replyTo.text || '').length}` : '';
          const reactKey = (m.reactions || []).map((r) => `${r.emoji}${r.count}${r.viewerReacted ? '*' : ''}`).join(',');
          const msgUnlocked = (m.media || []).map((_x, i) => (store.unlockedMediaKeys?.has(`${m.id}:${i}`) ? '1' : '0')).join('');
          const mediaUrlSig = (m.media || []).map((x) => x?.url || x?.poster || '').join(',');
          return `${m.id}:${m.isSelf}:${m.text.length}:${m.media.length}:${mediaUrlSig}:${m.sharedPosts.length}:${m.isUnavailable ? 1 : 0}:${replyKey}:${reactKey}:${msgUnlocked}`;
        }).join('|')
      ].join('§');
      revokeUnusedOptBlobUrls(tid, msgs);
      const existing = pane.querySelector('.tco-dm-view');
      if (lastReadingFp === fp && existing && existing.dataset.tid === tid) return;
      lastReadingFp = fp;
      pane.classList.remove('empty');

      const buildMsgItems = () => {
        if (!msgs.length) return [];
        const blurCls = revealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
        return msgs.map((m) => {
          if (m.kind === 'divider') {
            return {
              key: `msg:${m.id}`,
              html: `<div class="tco-dm-divider"><span>${esc(m.text)}</span></div>`
            };
          }
          const who = m.isSelf ? selfLabel : partner;
          const shared = (m.sharedPosts || []).map((sp) => `
            <a class="tco-link-card" href="${esc(sp.url)}" target="_blank" rel="noopener noreferrer">
              ${sp.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(sp.thumb)}" alt="" loading="lazy" /></div>` : ''}
              <div class="tco-link-info">
                <div class="tco-link-domain">@${esc(sp.author)} · Threads</div>
                <div class="tco-link-title">${esc(sp.text || rd.sharedPost)}</div>
              </div>
            </a>
          `).join('');

          const isUnavailable = Boolean(m.isUnavailable || m.text === 'This message is unavailable.');
          const canReplyMsg = Boolean(!isUnavailable && !String(m.id || '').startsWith('opt-'));
          const dmTr = tr.dm || {};
          const isPickerOpen = canReplyMsg && dmReactionPickerMid === m.id;
          const pickerHtml = isPickerOpen
            ? `<span class="tco-dm-react-picker" role="menu">${DM_QUICK_REACTIONS.map((emoji) => {
                const active = Boolean(Array.isArray(m.reactions) && m.reactions.some((r) => r && r.emoji === emoji && r.viewerReacted));
                return `<button type="button" class="tco-dm-react-opt${active ? ' is-active' : ''}" role="menuitem" data-act="dm-react-pick" data-mid="${esc(m.id)}" data-emoji="${esc(emoji)}" aria-label="${esc(emoji)}">${esc(emoji)}</button>`;
              }).join('')}</span>`
            : '';
          const reactWrapHtml = canReplyMsg
            ? `<span class="tco-dm-react-wrap${isPickerOpen ? ' is-open' : ''}"><button type="button" class="tco-dm-react-btn" data-act="dm-react-toggle" data-mid="${esc(m.id)}" aria-expanded="${isPickerOpen ? 'true' : 'false'}" title="${esc(dmTr.reactBtn || 'Add reaction')}">😊</button>${pickerHtml}</span>`
            : '';
          const replyBtnHtml = canReplyMsg
            ? `<button type="button" class="tco-dm-reply-btn" data-act="dm-reply-arm" data-mid="${esc(m.id)}" title="${esc(rd.replyAction || 'Reply')}">${TCO.Icons.get('reply')}</button>`
            : '';

          const isArmed = store.dmUnsendingId === m.id;
          const canUnsend = Boolean(m.isSelf && !String(m.id || '').startsWith('opt-'));
          const unsendHtml = canUnsend
            ? (isArmed
                ? `
                  <span class="tco-dm-unsend-confirm-wrap">
                    <button type="button" class="tco-unsend-btn confirm" data-act="dm-unsend-confirm" data-mid="${esc(m.id)}">${rd.confirmUnsend}</button>
                    <button type="button" class="tco-unsend-btn" data-act="dm-unsend-cancel" data-mid="${esc(m.id)}" title="${rd.close}">✕</button>
                  </span>
                `
                : `<button type="button" class="tco-unsend-btn" data-act="dm-unsend-arm" data-mid="${esc(m.id)}">${rd.unsend}</button>`)
            : '';
          const actionsHtml = (reactWrapHtml || replyBtnHtml || unsendHtml)
            ? `<span class="tco-dm-msg-actions${(isArmed || isPickerOpen) ? ' is-armed' : ''}">${reactWrapHtml}${replyBtnHtml}${unsendHtml}</span>`
            : '';

          const audioMedia = (m.media || []).filter((x) => x && x.type === 'audio' && x.url);
          const otherMedia = (m.media || []).filter((x) => x && x.type !== 'audio');
          const audioMarkup = audioMedia.map((a) => `
            <div class="tco-dm-audio-wrap">
              <audio class="tco-dm-audio" controls preload="metadata" src="${esc(a.url)}"></audio>
            </div>
          `).join('');
          const mediaMarkup = TCO.FeedView?.renderMediaHtml
            ? TCO.FeedView.renderMediaHtml(otherMedia, m.id, revealed, revealKey, store)
            : '';

          const hasRichContent = Boolean((m.media && m.media.length) || (m.sharedPosts && m.sharedPosts.length));
          const bodyHtml = isUnavailable && !hasRichContent
            ? `<div class="tco-dm-unavailable">${TCO.Icons?.get?.('info') || ''}<span>${esc(m.text || 'This message is unavailable.')}</span></div>`
            : (m.text ? `<div class="tco-dm-text">${TCO.linkify(m.text)}</div>` : '');

          let replyRefHtml = '';
          if (m.replyTo) {
            const replySender = m.replyTo.isSelf ? selfLabel : (m.replyTo.senderName || partner);
            const replySnippet = m.replyTo.text || (m.replyTo.hasMedia ? '[Media]' : '');
            replyRefHtml = `
              <button type="button" class="tco-dm-reply-ref" data-act="dm-jump-msg" data-mid="${esc(m.replyTo.id || '')}">
                <span class="tco-dm-reply-ref-head">${TCO.Icons?.get?.('reply') || '↩'}<span>${esc(replySender)}</span></span>
                <span class="tco-dm-reply-ref-text">${esc(replySnippet)}</span>
              </button>
            `;
          }

          let reactionsHtml = '';
          if (Array.isArray(m.reactions) && m.reactions.length) {
            const pills = m.reactions.map((r) => {
              const namesTip = (r.senderNames || []).join(', ');
              if (canReplyMsg && r.viewerReacted) {
                const removeTip = dmTr.reactRemove || 'Remove reaction';
                const pillTitle = namesTip ? `${namesTip} · ${removeTip}` : removeTip;
                return `
                  <button type="button" class="tco-dm-reaction-pill is-self" data-act="dm-react-pill" data-mid="${esc(m.id)}" data-emoji="${esc(r.emoji)}" title="${esc(pillTitle)}">
                    <span class="tco-dm-reaction-emoji">${esc(r.emoji)}</span>
                    ${r.count > 1 ? `<span class="tco-dm-reaction-count">${r.count}</span>` : ''}
                  </button>
                `;
              }
              return `
                <span class="tco-dm-reaction-pill${r.viewerReacted ? ' is-self' : ''}" title="${esc(namesTip)}">
                  <span class="tco-dm-reaction-emoji">${esc(r.emoji)}</span>
                  ${r.count > 1 ? `<span class="tco-dm-reaction-count">${r.count}</span>` : ''}
                </span>
              `;
            }).join('');
            reactionsHtml = `<div class="tco-dm-reactions">${pills}</div>`;
          }

          const bubbleHtml = `
            <div class="tco-dm-msg ${m.isSelf ? 'self' : 'other'}${isUnavailable ? ' is-unavailable' : ''}" data-mid="${esc(m.id)}">
              <div class="tco-dm-msg-head">
                <span class="tco-dm-sender">${esc(who)}</span>
              </div>
              ${replyRefHtml}
              ${bodyHtml}
              ${audioMarkup}
              ${mediaMarkup}
              ${shared}
              ${reactionsHtml}
            </div>
          `;
          const rowCls = `tco-dm-msg-row ${m.isSelf ? 'self' : 'other'}${isUnavailable ? ' is-unavailable' : ''}`;
          const wrapCls = `tco-dm-msg-wrap${(isArmed || isPickerOpen) ? ' is-armed' : ''}`;
          return {
            key: `msg:${m.id}`,
            html: `<div class="${rowCls}"><div class="${wrapCls}">${bubbleHtml}${actionsHtml}</div></div>`
          };
        });
      };

      const bannerHtml = hasDmMedia ? `
        <div class="tco-info-bar">
          <div class="tco-info-left">${TCO.Icons.get('info')}<span>${revealed ? rd.dmMediaShown : rd.dmMediaBlocked}</span></div>
          <div class="tco-info-btns">
            <button type="button" class="tco-btn" data-act="reveal" data-key="${esc(revealKey)}">${revealed ? rd.hideMedia : rd.showMedia}</button>
          </div>
        </div>
      ` : '';

      const msgItems = buildMsgItems();
      const emptyMarkup = `<div class="tco-empty">${store.dmBusy ? rd.dmLoading : rd.dmEmpty}</div>`;
      const patchListNode = (listEl) => {
        if (!listEl) return;
        if (msgs.length > 0 && typeof TCO.Dom?.patchKeyedChildren === 'function') {
          TCO.Dom.patchKeyedChildren(listEl, msgItems);
        } else if (msgs.length > 0) {
          TCO.Dom.setHtml(listEl, msgItems.map((it) => it.html).join(''));
        } else {
          TCO.Dom.setHtml(listEl, emptyMarkup);
        }
      };

      if (existing && existing.dataset.tid === tid) {
        const scroller = existing.querySelector('.tco-dm-scroll');
        const nearBottom = scroller ? (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 110 : true;
        const prevTop = scroller ? scroller.scrollTop : 0;
        const prevH = scroller ? scroller.scrollHeight : 0;
        let anchorId = '';
        let anchorOffset = 0;
        if (scroller) {
          for (const msgEl of scroller.querySelectorAll('.tco-dm-msg[data-mid]')) {
            if (msgEl.offsetTop + msgEl.offsetHeight > prevTop + 2) {
              anchorId = msgEl.dataset?.mid || '';
              anchorOffset = msgEl.offsetTop - prevTop;
              break;
            }
          }
        }
        const firstOldMsgId = existing.querySelector('.tco-dm-msg[data-mid]')?.dataset?.mid || '';
        const firstNewMsgId = String(msgs[0]?.id || '');
        const headChanged = Boolean(firstOldMsgId && firstNewMsgId && firstOldMsgId !== firstNewMsgId);
        const mediaToggle = dmMediaToggleLock;
        dmMediaToggleLock = false;
        const savedMediaHeights = scroller ? captureDmMediaHeights(scroller) : null;
        const isInitBackfill = dmInitBackfillActiveTid === tid;
        const prepending = !mediaToggle && !isInitBackfill && (Date.now() < store.dmOlderWindowUntil || headChanged);
        const pinBottom = !mediaToggle && (isInitBackfill || Date.now() < dmPinToBottomUntil);
        const shouldStickBottom = pinBottom || (nearBottom && !prepending);

        let detached = false;
        if (ctx.videoMirror?.isActive?.()) {
          if (revealed) detached = Boolean(ctx.videoMirror.detach());
          else ctx.videoMirror.stop();
        }

        const subj = existing.querySelector('.tco-subject-text');
        if (subj) subj.textContent = rd.dmTitle(partner);
        const subjLine = existing.querySelector('.tco-subject-line');
        const subjMeta = subjLine?.firstElementChild || subjLine;
        const emailEl = subjMeta?.querySelector?.('.tco-sender-email') || null;
        if (partnerHandle) {
          const emailText = `<${partnerHandle}@threads.mail>`;
          if (emailEl) {
            emailEl.textContent = emailText;
          } else if (subjMeta && typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const span = document.createElement('span');
            span.className = 'tco-sender-email';
            span.textContent = emailText;
            subjMeta.appendChild(span);
          }
        } else if (emailEl && typeof emailEl.remove === 'function') {
          emailEl.remove();
        }
        dmSuppressScrollPull = true;
        scroller?.classList?.toggle?.('is-initializing', dmInitHideTid === tid);
        const initLoadingText = existing.querySelector('.tco-dm-init-loading-text');
        if (initLoadingText) initLoadingText.textContent = rd.dmLoading || 'Loading messages…';
        TCO.Dom.setHtml(existing.querySelector('.tco-dm-banner'), bannerHtml);
        const olderSlot = existing.querySelector('.tco-dm-older-slot');
        if (olderSlot) TCO.Dom.setHtml(olderSlot, olderBarHtml);
        const listEl = existing.querySelector('.tco-dm-list');
        patchListNode(listEl);
        bindDmListInteractions(ctx, listEl, scroller);
        if (savedMediaHeights?.size) {
          applyDmMediaHeights(listEl, savedMediaHeights);
        }
        syncComposerExtras(ctx, existing, tid, canReply);

        if (detached) ctx.videoMirror?.reattach?.(existing);

        const computeLockedTop = () => {
          if (!scroller) return 0;
          if (shouldStickBottom) return scroller.scrollHeight;
          if (prepending && anchorId && !mediaToggle) {
            const anchoredEl = Array.from(scroller.querySelectorAll('.tco-dm-msg[data-mid]')).find((n) => n.dataset?.mid === anchorId);
            if (anchoredEl) {
              return Math.max(0, anchoredEl.offsetTop - anchorOffset);
            }
          }
          const dh = scroller.scrollHeight - prevH;
          if (prepending && dh > 0) return Math.max(0, prevTop + dh);
          return Math.max(0, prevTop);
        };

        if (scroller) {
          scroller.scrollTop = computeLockedTop();
        }
        const finalizeScroll = () => {
          try {
            if (scroller && document.contains(scroller)) {
              scroller.scrollTop = computeLockedTop();
            }
          } finally {
            dmSuppressScrollPull = false;
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(finalizeScroll);
        } else {
          setTimeout(finalizeScroll, 0);
        }
        if (pinBottom) {
          setTimeout(() => {
            if (Date.now() < dmPinToBottomUntil && scroller && document.contains(scroller)) {
              scroller.scrollTop = scroller.scrollHeight;
            }
          }, 120);
        }
        return;
      }

      disconnectTopObserver();
      dmAutoLoadReadyTid = '';
      dmUserScrolledTid = '';
      ctx.videoMirror?.stop?.();
      const draft = store.dmDraftByThread.get(tid) || '';
      pane.innerHTML = `
        <div class="tco-card tco-dm-view" data-tid="${esc(tid)}">
          <div class="tco-subject-bar">
            <div class="tco-subject-line" style="justify-content:space-between">
              <div style="display:flex;align-items:center;gap:10px;min-width:0">
                <span class="tco-subject-text">${esc(rd.dmTitle(partner))}</span>
                ${partnerHandle ? `<span class="tco-sender-email">&lt;${esc(partnerHandle)}@threads.mail&gt;</span>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                <button type="button" class="tco-btn" data-act="dm-refresh">${rd.sync}</button>
                <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
              </div>
            </div>
          </div>
          <div class="tco-dm-banner">${bannerHtml}</div>
          <div class="tco-reading-scroll tco-dm-scroll${dmInitHideTid === tid ? ' is-initializing' : ''}">
            <div class="tco-dm-init-loading" aria-live="polite"><span class="tco-dm-spinner" aria-hidden="true"></span><span class="tco-dm-init-loading-text">${esc(rd.dmLoading || 'Loading messages…')}</span></div>
            <div class="tco-dm-top-sentinel" aria-hidden="true"></div>
            <div class="tco-dm-older-slot">${olderBarHtml}</div>
            <div class="tco-dm-list"></div>
          </div>
          <div class="tco-dm-reply-slot"></div>
          <div class="tco-dm-files-slot"></div>
          <div class="tco-dm-composer">
            <button type="button" class="tco-pill-btn tco-dm-attach-btn" data-act="dm-attach-pick" title="${esc(rd.dmAttachImage || rd.attachImages || 'Attach image')}">${TCO.Icons.get('clip')}</button>
            <input type="file" class="tco-dm-file-input" accept="image/*" multiple />
            <textarea id="tco-dm-input" class="tco-dm-input" rows="2" placeholder="${rd.dmReplyPh}">${esc(draft)}</textarea>
            <button type="button" id="tco-dm-send" class="tco-dm-send" data-act="dm-send" ${canReply ? '' : 'disabled'}>${rd.send}</button>
          </div>
        </div>
      `;
      const listEl = pane.querySelector('.tco-dm-list');
      patchListNode(listEl);
      const viewEl = pane.querySelector('.tco-dm-view');
      syncComposerExtras(ctx, viewEl, tid, canReply);

      const scroller = pane.querySelector('.tco-dm-scroll');
      bindDmListInteractions(ctx, listEl, scroller);
      if (scroller) {
        dmSuppressScrollPull = true;
        scroller.scrollTop = scroller.scrollHeight;
        const enableAutoAfterBottom = () => {
          if (scroller && document.contains(scroller) && store.dmActiveThreadId === tid) {
            scroller.scrollTop = scroller.scrollHeight;
          }
          setTimeout(() => {
            dmSuppressScrollPull = false;
            if (scroller && document.contains(scroller) && store.dmActiveThreadId === tid) {
              dmAutoLoadReadyTid = tid;
              attachTopObserver(ctx, scroller, tid);
            }
          }, 80);
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(enableAutoAfterBottom);
        } else {
          enableAutoAfterBottom();
        }
      }

      const input = pane.querySelector('#tco-dm-input');
      const fileInput = pane.querySelector('.tco-dm-file-input');
      if (fileInput && !fileInput.__tcoDmFileBound) {
        fileInput.__tcoDmFileBound = true;
        fileInput.addEventListener('change', (e) => {
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          if (e.target.files?.length) {
            addPendingImageFiles(ctx, viewEl, activeTid, e.target.files);
          }
          e.target.value = '';
        });
      }
      if (viewEl && !viewEl.__tcoDmDropBound) {
        viewEl.__tcoDmDropBound = true;
        viewEl.addEventListener('dragover', (e) => {
          const types = e.dataTransfer?.types ? Array.from(e.dataTransfer.types) : [];
          if (!types.includes('Files')) return;
          e.preventDefault();
          e.stopPropagation();
          viewEl.classList.add('is-drop-target');
        });
        viewEl.addEventListener('dragleave', (e) => {
          if (e.relatedTarget && viewEl.contains(e.relatedTarget)) return;
          viewEl.classList.remove('is-drop-target');
        });
        viewEl.addEventListener('drop', (e) => {
          viewEl.classList.remove('is-drop-target');
          const files = e.dataTransfer?.files;
          if (!files || !files.length) return;
          const imgs = Array.from(files).filter((f) => f && /^image\//i.test(f.type || ''));
          if (!imgs.length) return;
          e.preventDefault();
          e.stopPropagation();
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          addPendingImageFiles(ctx, viewEl, activeTid, imgs);
        });
      }
      if (input && !input.__tcoDmInputBound) {
        input.__tcoDmInputBound = true;
        input.addEventListener('input', (e) => {
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          if (activeTid) {
            store.dmDraftByThread.set(activeTid, e.target.value);
          }
          syncComposerExtras(ctx, viewEl, activeTid);
        });
        input.addEventListener('paste', (e) => {
          const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
          let imgs = items
            .filter((it) => it && (!it.kind || it.kind === 'file') && /^image\//i.test(it.type || ''))
            .map((it) => it.getAsFile?.())
            .filter(Boolean);
          if (imgs.length > 1 && imgs.every((f) => !f.name || /^image\.\w+$/i.test(f.name))) {
            imgs = [imgs[0]];
          }
          if (!imgs.length && e.clipboardData?.files) {
            imgs = Array.from(e.clipboardData.files).filter((f) => f && /^image\//i.test(f.type || ''));
          }
          if (!imgs.length) return;
          e.preventDefault();
          e.stopPropagation();
          const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
          addPendingImageFiles(ctx, viewEl, activeTid, imgs);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            if (!dmSendInFlight && !store.dmSending) sendActiveDm(ctx);
          } else if (e.key === 'Escape') {
            const activeTid = store.dmActiveThreadId || viewEl?.dataset?.tid || '';
            if (activeTid && dmReplyTargetByThread.has(activeTid)) {
              e.preventDefault();
              e.stopPropagation();
              clearReplyTarget(activeTid);
              syncComposerExtras(ctx, viewEl, activeTid);
            }
          }
        });
      }
    },

    onKeydown(e, ctx) {
      const store = ctx.store;
      if (e.key === 'Escape' && (dmContextMenuEl || dmReactionPickerMid)) {
        e.preventDefault?.();
        closeAllDmPopovers(ctx, { rerender: true });
        return true;
      }
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowUp' || e.key === 'k') {
        const list = filteredThreads(store);
        if (!list.length) return false;
        e.preventDefault();
        const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
        const idx = list.findIndex((t) => t.id === store.dmActiveThreadId);
        const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
        openDmThread(ctx, list[next].id);
        return true;
      }
      const activeDmTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
      const activeDmMsgs = getStoreMessages(store, activeDmTid);
      if (e.key === ' ' && (activeDmMsgs.length || store.dmChat)) {
        const msgsToCheck = activeDmMsgs.length ? activeDmMsgs : (store.dmChat?.messages || []);
        const hasDmVisual = msgsToCheck.some(
          (m) => m.hasMedia || (m.sharedPosts || []).some((s) => s.thumb)
        );
        if (hasDmVisual) {
          e.preventDefault();
          const key = `dm:${activeDmTid}`;
          if (store.revealedIds.has(key)) store.revealedIds.delete(key);
          else store.revealedIds.add(key);
          dmPinToBottomUntil = 0;
          dmMediaToggleLock = true;
          try {
            renderParts(ctx, ['reading']);
          } finally {
            dmMediaToggleLock = false;
          }
          return true;
        }
      }
      return false;
    },

    onLeave(ctx) {
      clearTimeout(unsendTimer);
      unsendTimer = null;
      clearDmSliceFlush();
      disconnectTopObserver();
      dmInitBackfillGen++;
      clearDmInitHideTimer();
      dmInitHideTid = '';
      dmInitBackfillActiveTid = '';
      dmAutoLoadReadyTid = '';
      dmUserScrolledTid = '';
      dmAutoFetchAttempted = false;
      dmPinToBottomUntil = 0;
      dmSuppressScrollPull = false;
      dmMediaToggleLock = false;
      ctx.store.dmUnsendingId = null;
      closeAllDmPopovers(ctx, { rerender: false });
      ctx.store.clearUnlockedMedia?.();
      clearAllReplyTargets();
      clearAllPendingFiles();
      revokeAllOptBlobUrls();
      lastReadingFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'dm-open'(ctx, el) {
        openDmThread(ctx, el.dataset.tid);
      },

      'dm-jump-msg'(ctx, el) {
        const mid = el.dataset.mid;
        if (!mid) return;
        const scroller = ctx.root?.querySelector('.tco-dm-scroll');
        if (!scroller) return;
        const target = Array.from(scroller.querySelectorAll('.tco-dm-msg[data-mid]')).find((n) => n.dataset?.mid === mid);
        if (!target) return;
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (_) {
          try { target.scrollIntoView(); } catch (__) {}
        }
        clearTimeout(target.__tcoHighlightTimer);
        target.classList.add('is-highlight');
        target.__tcoHighlightTimer = setTimeout(() => {
          target.classList.remove('is-highlight');
          target.__tcoHighlightTimer = null;
        }, 1400);
      },

      'select-dm'(ctx, el) {
        openDmThread(ctx, el.dataset.tid);
      },

      'dm-load-older'(ctx) {
        pullOlderDm(ctx, { trigger: 'manual' });
      },

      'dm-older'(ctx) {
        pullOlderDm(ctx, { trigger: 'manual' });
      },

      'dm-send'(ctx, el) {
        sendActiveDm(ctx, el);
      },

      'dm-react-toggle'(ctx, el) {
        const mid = String(el?.dataset?.mid || '').trim();
        if (!mid) return;
        closeDmContextMenu();
        dmReactionPickerMid = dmReactionPickerMid === mid ? '' : mid;
        if (dmReactionPickerMid) ensureOutsideClickDismiss(ctx);
        else cleanupDocPopoverListener();
        renderParts(ctx, ['reading']);
      },

      'dm-ctx-react'(ctx, el) {
        closeDmContextMenu();
        toggleDmReaction(ctx, el?.dataset?.mid, el?.dataset?.emoji);
      },

      'dm-ctx-reply'(ctx, el) {
        closeDmContextMenu();
        DmViewModule.actions['dm-reply-arm'](ctx, el);
      },

      'dm-ctx-copy'(ctx, el) {
        closeDmContextMenu();
        const msg = findDmMsgById(ctx?.store, el?.dataset?.mid);
        const text = extractCopyableMsgText(msg);
        const dmTr = ctx?.store?.t?.()?.dm || {};
        if (!text) {
          ctx?.toast?.(dmTr.copyFail || 'Could not copy message');
          return;
        }
        return copyTextToClipboard(text).then((ok) => {
          ctx?.toast?.(ok ? (dmTr.copied || 'Message copied') : (dmTr.copyFail || 'Could not copy message'));
          return ok;
        });
      },

      'dm-ctx-unsend'(ctx, el) {
        closeDmContextMenu();
        armUnsend(ctx, el?.dataset?.mid);
      },

      'dm-react-pick'(ctx, el) {
        toggleDmReaction(ctx, el?.dataset?.mid, el?.dataset?.emoji);
      },

      'dm-react-pill'(ctx, el) {
        toggleDmReaction(ctx, el?.dataset?.mid, el?.dataset?.emoji, { forceRemove: true });
      },

      'dm-reply-arm'(ctx, el) {
        const mid = el.dataset.mid;
        const tid = ctx.store.dmActiveThreadId || ctx.store.dmChat?.threadId || '';
        if (!mid || !tid) return;
        const msgs = getStoreMessages(ctx.store, tid);
        const msg = (msgs.length ? msgs : (ctx.store.dmChat?.messages || [])).find((m) => m.id === mid);
        if (!msg) return;
        const tr = ctx.store.t();
        const selfLabel = (ctx.store.config.displayName || '').trim() || tr.reading.you;
        const thread = getStoreThreads(ctx.store).find((t) => t.id === tid) || null;
        const partner = ctx.store.dmChat?.partnerName || thread?.name || tr.list.dmSub;
        dmReplyTargetByThread.set(tid, {
          id: msg.id,
          isSelf: Boolean(msg.isSelf),
          senderName: msg.isSelf ? selfLabel : (msg.senderName || partner),
          text: msg.text || msg.sharedPosts?.[0]?.text || (msg.hasMedia ? '[Media]' : (msg.sharedPosts?.length ? '[Shared Post]' : '')),
          hasMedia: Boolean(!msg.text && msg.hasMedia),
          hasSharedPost: Boolean(!msg.text && !msg.hasMedia && msg.sharedPosts?.length)
        });
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        syncComposerExtras(ctx, viewEl, tid);
        const input = viewEl?.querySelector('#tco-dm-input');
        if (input) {
          try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
        }
      },

      'dm-reply-cancel'(ctx) {
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        const tid = ctx.store.dmActiveThreadId || viewEl?.dataset?.tid || '';
        clearReplyTarget(tid);
        syncComposerExtras(ctx, viewEl, tid);
      },

      'dm-attach-pick'(ctx) {
        const fileInput = ctx.root?.querySelector('.tco-dm-view .tco-dm-file-input');
        if (fileInput) fileInput.click();
      },

      'dm-attach-rm'(ctx, el) {
        const fid = el.dataset.fid;
        const viewEl = ctx.root?.querySelector('.tco-dm-view');
        const tid = ctx.store.dmActiveThreadId || viewEl?.dataset?.tid || '';
        if (!fid || !tid) return;
        const list = dmPendingFilesByThread.get(tid) || [];
        const removed = list.find((item) => item.id === fid);
        if (removed?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(removed.url); } catch (_) {}
        }
        const next = list.filter((item) => item.id !== fid);
        if (next.length) dmPendingFilesByThread.set(tid, next);
        else dmPendingFilesByThread.delete(tid);
        syncComposerExtras(ctx, viewEl, tid);
      },

      'dm-unsend-arm'(ctx, el) {
        armUnsend(ctx, el.dataset.mid);
      },

      'dm-unsend-confirm'(ctx, el) {
        confirmUnsend(ctx, el.dataset.mid);
      },

      'dm-unsend-cancel'(ctx) {
        cancelUnsend(ctx);
      },

      'dm-unsend'(ctx, el) {
        const mid = el.dataset.mid;
        if (!mid) return;
        if (ctx.store.dmUnsendingId !== mid) armUnsend(ctx, mid);
        else confirmUnsend(ctx, mid);
      },

      'dm-refresh'(ctx, el) {
        refreshDm(ctx, el);
      },

      'close-reading'(ctx) {
        const store = ctx.store;
        const closingTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
        disconnectTopObserver();
        dmInitBackfillGen++;
        clearDmInitHideTimer();
        dmInitHideTid = '';
        dmInitBackfillActiveTid = '';
        dmAutoLoadReadyTid = '';
        dmUserScrolledTid = '';
        clearReplyTarget(closingTid);
        clearPendingFiles(closingTid);
        revokeOptBlobUrls(closingTid);
        store.dmActiveThreadId = null;
        store.dmChat = null;
        store.dmMessages = [];
        store.dmPartner = null;
        store.dmUnsendingId = null;
        closeAllDmPopovers(ctx, { rerender: false });
        store.clearUnlockedMedia?.();
        clearTimeout(unsendTimer);
        unsendTimer = null;
        lastReadingFp = '';
        ctx.videoMirror?.stop?.();
        renderParts(ctx, ['list', 'reading', 'status']);
      },

      'unlock-media'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const mkey = el.dataset.mkey;
        if (!mkey || !store.unlockedMediaKeys) return;
        let unlocked = false;
        if (store.unlockedMediaKeys.has(mkey)) {
          store.unlockedMediaKeys.delete(mkey);
        } else {
          store.unlockedMediaKeys.add(mkey);
          unlocked = true;
        }
        dmPinToBottomUntil = 0;
        dmMediaToggleLock = true;
        try {
          renderParts(ctx, ['reading']);
        } finally {
          dmMediaToggleLock = false;
        }
        ctx.toast?.(unlocked ? store.t().status.mediaUnlocked : store.t().status.mediaReblurred);
      },

      reveal(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const key = el.dataset.key;
        if (!key) return;
        if (ctx.store.revealedIds.has(key)) ctx.store.revealedIds.delete(key);
        else ctx.store.revealedIds.add(key);
        dmPinToBottomUntil = 0;
        dmMediaToggleLock = true;
        try {
          renderParts(ctx, ['reading']);
        } finally {
          dmMediaToggleLock = false;
        }
      },

      lightbox(ctx, el) {
        const id = el.dataset.id;
        const idx = Number(el.dataset.idx || 0);
        const tid = ctx.store.dmActiveThreadId || ctx.store.dmChat?.threadId || '';
        const msgs = getStoreMessages(ctx.store, tid);
        const msg =
          (msgs.length ? msgs : (ctx.store.dmChat?.messages || [])).find((m) => m.id === id) ||
          ctx.store.entities?.dmMessages?.[id];
        const imgs = (msg?.media || []).filter((m) => m.type === 'image');
        if (imgs.length) ctx.openLightbox?.(imgs, idx);
      }
    }
  };

  TCO.ViewRegistry.register(DmViewModule);

  TCO.DmView = {
    module: DmViewModule,
    applyDmMediaHeights,
    addPendingImageFiles,
    sendActiveDm,
    finalizeDmSendResult,
    confirmUnsend,
    toggleDmReaction,
    _getReactionPickerMid: () => dmReactionPickerMid,
    _handleDmMsgDblclick: handleDmMsgDblclick,
    _handleDmMsgContextMenu: handleDmMsgContextMenu,
    _closeDmContextMenu: closeDmContextMenu,
    _getContextMenuState: () => ({ open: Boolean(dmContextMenuEl), mid: dmContextMenuMid, el: dmContextMenuEl }),
    _buildDmContextMenuHtml: buildDmContextMenuHtml,
    _getPendingFileCount: (tid) => (tid ? (dmPendingFilesByThread.get(tid) || []).length : 0),
    _getOptBlobUrlCount: (tid) => (tid ? (optBlobUrlsByThread.get(tid)?.size || 0) : 0),
    resetReadingCache() {
      closeDmContextMenu();
      dmReactionPickerMid = '';
      cleanupDocPopoverListener();
      lastReadingFp = '';
    }
  };
})();
