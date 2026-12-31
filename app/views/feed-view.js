(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);

  let lastReadingFp = '';
  let lastMainFp = '';
  let lastRepliesFp = '';
  let lastRenderedReadingSig = '';
  const replyRenderCache = new Map();
  let lastRenderedId = null;
  let lastRenderedFeedKey = '';
  let lastRenderedPostIds = [];
  let lastScrollPull = 0;
  let readDelayTimer = null;
  let replySortReqSeq = 0;
  const folderScrollTops = new Map();
  let lastComposeDockFp = '';
  let composeDockMinimized = false;
  let shareMenuOpen = false;
  const FORWARD_MAX_RECIPIENTS = 5;
  const forwardModalState = {
    open: false,
    postId: '',
    query: '',
    selectedThreadIds: new Set(),
    note: '',
    loadingContacts: false,
    sending: false
  };

  function cancelReadTimer() {
    clearTimeout(readDelayTimer);
    readDelayTimer = null;
  }

  function resolveFeedRenderKey(store) {
    if (!store) return 'for_you';
    if (store.rail === 'todo') return 'todo';
    if (FEED_KINDS.has(store.folder)) {
      return store.getActiveFeedKey?.() || store.folder;
    }
    return store.folder || 'for_you';
  }

  function saveFolderScroll(ctx, keyOverride = '') {
    const store = ctx?.store;
    if (!store) return;
    if (store.config?.theme === 'modern-inbox' && ctx?.root?.dataset?.modernPane === 'reading') {
      return;
    }
    const scrollEl = ctx?.root?.querySelector?.('#tco-list-scroll');
    if (!scrollEl) return;
    const key = keyOverride || lastRenderedFeedKey || resolveFeedRenderKey(store);
    if (!key) return;
    folderScrollTops.set(key, Math.max(0, Number(scrollEl.scrollTop || 0)));
  }

  function getFolderScrollTop(key) {
    return folderScrollTops.get(key) || 0;
  }

  function highlightSearchText(rawText, query) {
    const text = String(rawText ?? '');
    const q = String(query || '').trim();
    if (!q || !text) return TCO.escapeHtml(text);
    const lowerText = text.toLowerCase();
    const lowerQ = q.toLowerCase();
    if (lowerText.length !== text.length || lowerQ.length !== q.length) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'gi');
      let out = '';
      let lastIdx = 0;
      let match;
      while ((match = re.exec(text)) !== null) {
        if (!match[0]) {
          re.lastIndex += 1;
          continue;
        }
        if (match.index > lastIdx) out += TCO.escapeHtml(text.slice(lastIdx, match.index));
        out += `<mark class="tco-search-hl">${TCO.escapeHtml(match[0])}</mark>`;
        lastIdx = match.index + match[0].length;
      }
      if (!lastIdx) return TCO.escapeHtml(text);
      if (lastIdx < text.length) out += TCO.escapeHtml(text.slice(lastIdx));
      return out;
    }
    const qLen = lowerQ.length;
    const isLowSurrogate = (pos) => {
      if (pos <= 0 || pos >= text.length) return false;
      const prev = text.charCodeAt(pos - 1);
      const cur = text.charCodeAt(pos);
      return prev >= 0xD800 && prev <= 0xDBFF && cur >= 0xDC00 && cur <= 0xDFFF;
    };
    let out = '';
    let idx = 0;
    let hit = lowerText.indexOf(lowerQ, idx);
    let matched = false;
    while (hit !== -1) {
      const end = hit + qLen;
      if (isLowSurrogate(hit) || isLowSurrogate(end)) {
        hit = lowerText.indexOf(lowerQ, hit + 1);
        continue;
      }
      matched = true;
      if (hit > idx) out += TCO.escapeHtml(text.slice(idx, hit));
      out += `<mark class="tco-search-hl">${TCO.escapeHtml(text.slice(hit, end))}</mark>`;
      idx = end;
      hit = lowerText.indexOf(lowerQ, idx);
    }
    if (!matched) return TCO.escapeHtml(text);
    if (idx < text.length) out += TCO.escapeHtml(text.slice(idx));
    return out;
  }

  function computeModernListPreview(subject, preview) {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const normSubj = norm(subject);
    const subjCmp = normSubj.replace(/^—\s*/, '').trim();
    let normPrev = norm(preview).replace(/^—\s*/, '').trim();
    if (!normPrev || normPrev === normSubj || normPrev === subjCmp) return '';
    if (subjCmp && normPrev.startsWith(subjCmp)) {
      const rest = normPrev.slice(subjCmp.length).trim().replace(/^—\s*/, '').trim();
      return rest || '';
    }
    if (subjCmp.endsWith('…')) {
      const subjBase = subjCmp.slice(0, -1).trim();
      if (subjBase.length >= 10 && normPrev.startsWith(subjBase)) {
        const rest = normPrev.slice(subjBase.length).trim().replace(/^—\s*/, '').trim();
        return rest || '';
      }
    }
    const isMediaSubj = /^(Shared \d+ (image|video) attachment\(s\)|傳送了 \d+ (張圖片|段影片)附件)$/i.test(normSubj);
    const isGenericMediaPrev = /^(\(This message contains media attachments\)|（此郵件包含多媒體附件）)$/i.test(normPrev);
    if (isMediaSubj && isGenericMediaPrev) return '';
    return normPrev;
  }

  function patchRowInPlace(ctx, postId) {
    if (!ctx?.root || !postId) return false;
    const store = ctx.store;
    const activeKey = resolveFeedRenderKey(store);
    if (!lastRenderedFeedKey || activeKey !== lastRenderedFeedKey) return false;
    const scroll = ctx.root.querySelector('#tco-list-scroll');
    if (!scroll) return false;
    const desc = TCO.Nav?.getFolder?.(store.folder);
    if (store.unreadOnly || store.filterMode === 'unread' || (desc?.showInboxTabs && store.inboxTab === 'other')) {
      return false;
    }
    const visible = TCO.Nav?.getVisiblePosts?.(store, activeKey) || [];
    if (
      visible.length !== lastRenderedPostIds.length ||
      visible.some((item, idx) => item.id !== lastRenderedPostIds[idx])
    ) {
      return false;
    }
    const sid = String(postId);
    const row = Array.from(scroll.querySelectorAll('.tco-row[data-post-id]'))
      .find((el) => el.dataset.postId === sid);
    if (!row) return false;
    const p = store.getPost(sid);
    if (!p) return false;

    const esc = TCO.escapeHtml;
    const unread = !store.readIds.has(p.id);
    const flagged = store.flaggedIds.has(p.id);
    row.classList.toggle('unread', unread);
    row.classList.toggle('selected', p.id === store.selectedId);

    const starEl = row.querySelector('.tco-row-star');
    if (starEl) {
      starEl.classList.toggle('is-starred', flagged);
      starEl.textContent = flagged ? '★' : '☆';
    }
    const readQbtn = row.querySelector('.tco-row-quick-actions [data-act="toggle-read-row"]');
    if (readQbtn) {
      const trRd = store.t().reading;
      readQbtn.title = unread ? trRd.markRead : trRd.markUnread;
    }

    const isModern = store.config?.theme === 'modern-inbox';
    const subj = TCO.deriveSubject(p, store.config);
    const rawPrev = TCO.derivePreview(p, store.lang());
    const modernPrev = isModern ? computeModernListPreview(subj, rawPrev) : rawPrev;

    const badgesEl = row.querySelector('.tco-row-badges');
    if (badgesEl) {
      badgesEl.innerHTML =
        `${unread ? '' : `<button type="button" class="tco-row-unread-btn" data-act="toggle-unread-row" data-id="${esc(p.id)}" title="${esc(store.t().reading.markUnread)}">${TCO.Icons.get('railMail')}</button>`}` +
        `${p.hasMedia ? TCO.Icons.get('clip') : ''}${flagged ? TCO.Icons.get('flagOn') : ''}`;
    }
    const metaEl = row.querySelector('.tco-row-meta');
    if (metaEl) {
      const ts = TCO.formatTimestamp(p.timestamp, store.lang(), p.rawTime);
      metaEl.innerHTML =
        `${p.hasMedia ? `<span class="tco-row-att" aria-hidden="true">${TCO.Icons.get('clip')}</span>` : ''}` +
        `<span class="tco-row-time">${esc(ts.short)}</span>`;
    }
    const senderEl = row.querySelector('.tco-row-sender');
    if (senderEl) {
      senderEl.innerHTML = highlightSearchText(p.author.username, store.searchQuery);
    }
    const subjEl = row.querySelector('.tco-row-subject');
    if (subjEl) {
      subjEl.innerHTML = highlightSearchText(subj, store.searchQuery);
    }
    const prevEl = row.querySelector('.tco-row-preview');
    if (prevEl) {
      if (isModern) {
        prevEl.classList.toggle('is-empty', !modernPrev);
        prevEl.innerHTML = modernPrev ? highlightSearchText(modernPrev, store.searchQuery) : '';
      } else {
        prevEl.classList.remove('is-empty');
        prevEl.innerHTML = highlightSearchText(rawPrev, store.searchQuery);
      }
    }
    row.__tcoHtml = null;
    return true;
  }

  function clearDetailCache(keepRenderedId = false) {
    shareMenuOpen = false;
    lastReadingFp = '';
    lastMainFp = '';
    lastRepliesFp = '';
    lastRenderedReadingSig = '';
    replyRenderCache.clear();
    if (!keepRenderedId) lastRenderedId = null;
  }

  function computeOptimisticLikes(post, nextLiked) {
    const rawLabel = String(post?.metrics?.likesLabel || '').trim();
    const curLikes = Number(post?.metrics?.likes || 0);
    if (!rawLabel || /^\d[\d,]*$/.test(rawLabel)) {
      const base = rawLabel ? parseInt(rawLabel.replace(/,/g, ''), 10) : curLikes;
      const likes = Math.max(0, base + (nextLiked ? 1 : -1));
      return {
        liked: nextLiked,
        likes,
        likesLabel: likes > 0 ? String(likes) : ''
      };
    }
    return {
      liked: nextLiked,
      likes: Math.max(0, curLikes + (nextLiked ? 1 : -1)),
      likesLabel: rawLabel
    };
  }

  function computeOptimisticReposts(post, nextReposted) {
    const rawLabel = String(post?.metrics?.repostsLabel || '').trim();
    const curReposts = Number(post?.metrics?.reposts || 0);
    if (!rawLabel || /^\d[\d,]*$/.test(rawLabel)) {
      const base = rawLabel ? parseInt(rawLabel.replace(/,/g, ''), 10) : curReposts;
      const reposts = Math.max(0, base + (nextReposted ? 1 : -1));
      return {
        reposted: nextReposted,
        reposts,
        repostsLabel: reposts > 0 ? String(reposts) : ''
      };
    }
    return {
      reposted: nextReposted,
      reposts: Math.max(0, curReposts + (nextReposted ? 1 : -1)),
      repostsLabel: rawLabel
    };
  }

  function hasInlineStickers(content) {
    return Array.isArray(content?.inlineSegments) && content.inlineSegments.some((s) => s && s.type === 'sticker');
  }

  function inlineSegmentsSig(content) {
    const segs = content?.inlineSegments;
    if (!Array.isArray(segs) || !segs.length) return '';
    return `${segs.length}:${segs.map((s) => (s.type === 'sticker' ? `s:${s.url}` : `t:${s.text}`)).join('\x1f')}`;
  }

  function renderRichTextHtml(content, itemId, revealed, store, fallbackHtml = '') {
    if (!hasInlineStickers(content)) {
      return `<div class="tco-text">${content?.text ? TCO.linkify(content.text) : fallbackHtml}</div>`;
    }
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const segs = content.inlineSegments;
    const stickerOnly = !segs.some((s) => s && s.type === 'text' && String(s.text || '').trim());
    const inner = segs.map((seg, segIdx) => {
      if (!seg || typeof seg !== 'object') return '';
      if (seg.type === 'text') {
        return seg.text ? TCO.linkify(seg.text) : '';
      }
      if (seg.type === 'sticker') {
        const url = String(seg.url || '').trim();
        if (!/^https?:\/\//i.test(url)) return '';
        const mKey = `${itemId}:is:${segIdx}`;
        const tempUnlocked = !revealed && Boolean(store.unlockedMediaKeys?.has(mKey));
        const itemRevealed = revealed || tempUnlocked;
        const blurCls = itemRevealed ? '' : `blurred${store.config.hoverPeek ? ' peek' : ''}`;
        const actionAttr = itemRevealed
          ? (tempUnlocked ? ` data-act="unlock-media" data-mkey="${esc(mKey)}" title="${esc(rd.clickToHideImg)}"` : ` data-mkey="${esc(mKey)}"`)
          : ` data-act="unlock-media" data-mkey="${esc(mKey)}" title="${esc(rd.clickToViewImg)}"`;
        return `<span class="tco-inline-sticker${blurCls ? ` ${blurCls}` : ''}"${actionAttr}><img src="${esc(url)}" alt="${esc(seg.alt || 'Sticker')}" referrerpolicy="no-referrer" loading="lazy" decoding="async" /></span>`;
      }
      return '';
    }).join('');
    return `<div class="tco-text${stickerOnly ? ' is-sticker-only' : ''}">${inner || fallbackHtml}</div>`;
  }

  function computeReadingSnapSig(store) {
    if (!store?.selectedId || (store.config?.theme !== 'modern-inbox' && store.readingOverlay === 'compose')) return '';
    const post = store.getPost(store.selectedId);
    if (!post) return '';
    const replies = store.getReplies(post.id);
    const ancestors = store.getAncestors?.(post.id) || [];
    const repost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
    const quote = post.content?.quotedPost || (post.quotedPostId ? store.getPost(post.quotedPostId) : null);
    const pageInfo = store.getReplyPageInfo?.(post.id);
    const replySig = replies
      .map((r) => [r.id, r.content?.text || '', inlineSegmentsSig(r.content), r.metrics?.likesLabel || '', r.viewerState?.isLiked ? '1' : '0'].join(':'))
      .join('|');
    const ancSig = ancestors
      .map((a) => [a.id, a.content?.text || '', inlineSegmentsSig(a.content), a.content?.media?.length || 0].join(':'))
      .join('|');
    return [
      post.id,
      post.content?.text || '',
      inlineSegmentsSig(post.content),
      store.readingHistory?.length || 0,
      post.replyToAuthor || '',
      post.replyToPostId || '',
      repost?.id || '',
      repost?.content?.text || '',
      inlineSegmentsSig(repost?.content),
      quote?.id || '',
      quote?.content?.text || '',
      inlineSegmentsSig(quote?.content),
      post.metrics?.likesLabel || '',
      post.metrics?.repostsLabel || '',
      post.viewerState?.isLiked ? '1' : '0',
      post.viewerState?.isReposted ? '1' : '0',
      post.viewerState?.isSaved ? '1' : '0',
      store.loadingReplyId || '',
      store.repliesOpenIds.has(post.id) ? '1' : '0',
      store.getReplySort?.(post.id) || 'TOP',
      store.replySortLoadingId === post.id ? '1' : '0',
      pageInfo?.hasNextPage ? '1' : '0',
      pageInfo?.endCursor || '',
      pageInfo?.loadingMore ? '1' : '0',
      ancSig,
      replySig
    ].join('§');
  }

  function renderParts(ctx, parts) {
    if (typeof ctx.render === 'function') {
      ctx.render(parts);
      return;
    }
    ctx.renderAll?.();
  }

  let readingScrollGuardDepth = 0;
  let pendingReadingRestoreRaf = 0;

  function bindReadingUserScrollTracker(scroller) {
    if (!scroller || scroller.__tcoUserScrollBound || typeof scroller.addEventListener !== 'function') return;
    scroller.__tcoUserScrollBound = true;
    const markUserScroll = () => {
      scroller.__tcoLastUserScrollAt = Date.now();
    };
    scroller.addEventListener('wheel', markUserScroll, { passive: true });
    scroller.addEventListener('touchstart', markUserScroll, { passive: true });
    scroller.addEventListener('pointerdown', markUserScroll, { passive: true });
  }

  function scheduleReadingScrollRestore(getScroller, savedTop, startUserScrollAt, isStillValid) {
    if (pendingReadingRestoreRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pendingReadingRestoreRaf);
      pendingReadingRestoreRaf = 0;
    }
    if (savedTop <= 0 || typeof requestAnimationFrame !== 'function') return;
    pendingReadingRestoreRaf = requestAnimationFrame(() => {
      pendingReadingRestoreRaf = 0;
      if (typeof isStillValid === 'function' && !isStillValid()) return;
      const curScroller = getScroller();
      if (!curScroller || !curScroller.isConnected) return;
      if ((curScroller.__tcoLastUserScrollAt || 0) !== startUserScrollAt) return;
      if (Math.abs((curScroller.scrollTop || 0) - savedTop) > 1) {
        curScroller.scrollTop = savedTop;
      }
    });
  }

  function preserveReadingScroll(ctx, postId, fn) {
    const prevScroller = ctx.root?.querySelector?.('.tco-reading-scroll, .tco-dm-scroll');
    bindReadingUserScrollTracker(prevScroller);
    const savedTop = prevScroller ? prevScroller.scrollTop : 0;
    const startUserScrollAt = prevScroller?.__tcoLastUserScrollAt || 0;
    let result;
    readingScrollGuardDepth++;
    try {
      result = typeof fn === 'function' ? fn() : undefined;
    } finally {
      readingScrollGuardDepth = Math.max(0, readingScrollGuardDepth - 1);
    }
    const getCurScroller = () => ctx.root?.querySelector?.('.tco-reading-scroll, .tco-dm-scroll') || prevScroller;
    const isValid = () => !postId || ctx.store?.selectedId === postId;
    if (isValid()) {
      const curScroller = getCurScroller();
      if (curScroller && curScroller.isConnected) {
        bindReadingUserScrollTracker(curScroller);
        if (Math.abs((curScroller.scrollTop || 0) - savedTop) > 1) {
          curScroller.scrollTop = savedTop;
        }
      }
    }
    scheduleReadingScrollRestore(getCurScroller, savedTop, startUserScrollAt, isValid);
    return result;
  }

  function preserveListAndReadingScroll(ctx, postId, fn) {
    const prevList = ctx.root?.querySelector('#tco-list-scroll');
    const savedListTop = prevList ? prevList.scrollTop : 0;
    const result = preserveReadingScroll(ctx, postId, fn);
    const restoreList = () => {
      const curList = ctx.root?.querySelector('#tco-list-scroll') || prevList;
      if (curList && curList.isConnected) {
        curList.scrollTop = savedListTop;
      }
    };
    restoreList();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(restoreList);
    }
    return result;
  }

  function ensureMediaImageFallback(container) {
    if (!container || container.__tcoMediaFallbackBound || typeof container.addEventListener !== 'function') return;
    container.__tcoMediaFallbackBound = true;
    container.addEventListener('error', (e) => {
      const img = e?.target;
      if (!img || img.tagName !== 'IMG') return;
      const step = Number(img.dataset?.tcoFallbackStep || (img.dataset?.tcoFallbackApplied === '1' ? 2 : 0));
      const curSrc = img.getAttribute?.('src') || img.src || '';
      const fallbackSrc = img.dataset?.fallbackSrc || '';
      const thumbSrc = img.dataset?.thumbSrc || '';
      if (step < 1 && fallbackSrc && fallbackSrc !== curSrc) {
        img.dataset.tcoFallbackStep = '1';
        img.setAttribute('src', fallbackSrc);
        return;
      }
      if (step < 2 && thumbSrc && thumbSrc !== curSrc) {
        img.dataset.tcoFallbackStep = '2';
        img.dataset.tcoFallbackApplied = '1';
        img.setAttribute('src', thumbSrc);
      }
    }, true);
  }

  function captureMediaBoxHeights(container) {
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

  function applyMediaBoxHeights(container, heightMap) {
    if (!container || !heightMap || !heightMap.size) return;
    container.querySelectorAll('.tco-media-box[data-mkey]').forEach((box) => {
      const mkey = box.dataset?.mkey;
      const h = mkey ? heightMap.get(mkey) : 0;
      if (!h) return;
      box.style.minHeight = `${h}px`;
      const clear = () => {
        if (box.isConnected) box.style.minHeight = '';
      };
      const img = box.querySelector('img');
      if (img) {
        if (img.complete) {
          box.style.minHeight = '';
          return;
        }
        img.addEventListener('load', clear, { once: true });
        img.addEventListener('error', clear, { once: true });
        setTimeout(clear, 1200);
        return;
      }
      const video = box.querySelector('video');
      if (video) {
        if (Number(video.readyState || 0) >= 1 && Number(video.videoHeight || 0) > 0) {
          box.style.minHeight = '';
          return;
        }
        video.addEventListener?.('loadedmetadata', clear, { once: true });
        video.addEventListener?.('error', clear, { once: true });
        setTimeout(clear, 800);
        return;
      }
      box.style.minHeight = '';
    });
  }

  function renderTagRow(content, esc) {
    const firstThread = content?.firstThread || '';
    const topicTag = content?.topicTag || '';
    if (!firstThread && !topicTag) return '';
    return `<div class="tco-tag-row">${firstThread ? `<span class="tco-tag"># ${esc(firstThread)}</span>` : ''}${topicTag ? `<span class="tco-tag"># ${esc(topicTag)}</span>` : ''}</div>`;
  }

  function resolveListNodes(ctx, el) {
    const pane = el?.classList?.contains('tco-list-pane') ? el : el?.closest?.('.tco-list-pane');
    const head = ctx.listHead || pane?.querySelector('#tco-list-head') || ctx.root?.querySelector('#tco-list-head');
    const scroll = el?.id === 'tco-list-scroll'
      ? el
      : (pane?.querySelector('#tco-list-scroll') || ctx.root?.querySelector('#tco-list-scroll') || el);
    return { head, scroll };
  }

  function isOffActiveFeed(store) {
    const kind = TCO.Extractor?.getPageFeedKind?.() || '';
    if (kind === 'detail' || kind === 'other') return true;
    const desc = TCO.Nav.getFolder(store.folder);
    if (desc?.feedKind && kind && kind !== 'dm' && kind !== desc.feedKind) {
      return true;
    }
    return false;
  }

  function pullMoreFeed(ctx) {
    const store = ctx.store;
    const activeKey = resolveFeedRenderKey(store);
    if (activeKey === 'for_you' || activeKey === 'following' || activeKey === 'saved' || activeKey === 'liked') {
      const pageInfo = store.getFeedPageInfo?.(activeKey);
      if (pageInfo && pageInfo.hasNextPage === false) {
        return;
      }
      if (store.loadingMore) return;
      const hasDirectCursor = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor);
      if (typeof TCO.Extractor?.fetchMoreFeed === 'function' && (hasDirectCursor || !isOffActiveFeed(store))) {
        store.loadingMore = true;
        renderParts(ctx, ['list', 'status']);
        Promise.resolve(TCO.Extractor.fetchMoreFeed(activeKey))
          .then((res) => {
            if (res?.via === 'scroll') {
              if (isOffActiveFeed(store)) {
                store.loadingMore = false;
                renderParts(ctx, ['list', 'status']);
                returnToActiveFeed(ctx);
                return;
              }
              setTimeout(() => {
                if (store.loadingMore) {
                  store.loadingMore = false;
                  renderParts(ctx, ['list', 'status']);
                }
              }, 3200);
              return;
            }
            store.loadingMore = false;
            if (res?.reason === 'session_expired') {
              ctx.toast?.(store.t().toasts.sessionExpired);
            }
            renderParts(ctx, ['folders', 'list', 'status']);
          })
          .catch(() => {
            store.loadingMore = false;
            renderParts(ctx, ['list', 'status']);
          });
        return;
      }
    }
    if (isOffActiveFeed(store)) {
      returnToActiveFeed(ctx);
      return;
    }
    if (store.loadingMore) return;
    store.loadingMore = true;
    renderParts(ctx, ['list', 'status']);
    TCO.Extractor?.scrollFeedDown?.();
    setTimeout(() => {
      if (store.loadingMore) {
        store.loadingMore = false;
        renderParts(ctx, ['list', 'status']);
      }
    }, 3200);
  }

  function triggerManualRefresh(ctx) {
    const store = ctx?.store;
    if (!store || store.refreshingFeed) return Promise.resolve({ ok: false, reason: 'busy', addedCount: 0 });
    const activeKey = resolveFeedRenderKey(store);
    const tr = store.t();
    store.refreshingFeed = true;
    renderParts(ctx, ['list', 'status']);
    const refreshFn = typeof TCO.Extractor?.refreshFeed === 'function'
      ? TCO.Extractor.refreshFeed
      : (typeof TCO.FeedAdapter?.refreshFeed === 'function' ? TCO.FeedAdapter.refreshFeed : null);
    if (!refreshFn) {
      store.refreshingFeed = false;
      renderParts(ctx, ['folders', 'list', 'status']);
      ctx.toast?.(tr.toasts.refreshFailed);
      return Promise.resolve({ ok: false, reason: 'unavailable', addedCount: 0 });
    }
    return Promise.resolve(refreshFn(activeKey))
      .then((res) => {
        if (res?.reason === 'session_expired') {
          ctx.toast?.(tr.toasts.sessionExpired);
        } else if (res?.ok && Number(res.addedCount) > 0) {
          folderScrollTops.set(activeKey, 0);
          const scrollEl = ctx.root?.querySelector?.('#tco-list-scroll');
          if (scrollEl) scrollEl.scrollTop = 0;
          ctx.toast?.(String(tr.toasts.refreshedCount || 'Loaded {n} new post(s)').replace('{n}', String(res.addedCount)));
        } else if (res?.ok) {
          ctx.toast?.(tr.toasts.refreshedUpToDate);
        } else {
          ctx.toast?.(tr.toasts.refreshFailed);
        }
        return res;
      })
      .catch(() => {
        ctx.toast?.(tr.toasts.refreshFailed);
        return { ok: false, reason: 'network_error', addedCount: 0 };
      })
      .finally(() => {
        store.refreshingFeed = false;
        renderParts(ctx, ['folders', 'list', 'status']);
      });
  }

  function returnToActiveFeed(ctx, targetFolderId) {
    const store = ctx.store;
    const desc = TCO.Nav.getFolder(targetFolderId || store.folder);
    const feedKind = desc?.feedKind || 'for_you';
    const nextFolder = desc?.feedKind ? desc.id : 'for_you';

    store.openedDetailFromFeed = false;
    store.loadingReplyId = null;
    store.rail = 'mail';
    store.folder = nextFolder;
    store.activeFeedKind = feedKind;
    store.readingOverlay = null;
    store.authorScope = '';
    store.topicScope = null;
    store.loadingMore = true;
    store.nextNavGen();
    renderParts(ctx, 'all');

    if (TCO.Extractor?.navigateFeed?.(feedKind)) {
      ctx.toast?.(store.t().toasts.loadingHome);
      setTimeout(() => TCO.Runtime?.resync?.(), 450);
      setTimeout(() => TCO.Runtime?.resync?.(), 1300);
      setTimeout(() => {
        store.loadingMore = false;
        TCO.Runtime?.resync?.();
        renderParts(ctx, ['list', 'status']);
      }, 2500);
    } else {
      store.loadingMore = false;
      renderParts(ctx, ['list', 'status']);
    }
  }

  function selectPost(ctx, id, opts = {}) {
    const store = ctx.store;
    if (!id) return;
    closeShareMenu(ctx);
    saveFolderScroll(ctx, resolveFeedRenderKey(store));
    if (id !== store.selectedId) {
      store.clearUnlockedMedia?.();
    }
    cancelReadTimer();
    if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.() && id !== store.selectedId) {
      store.openedDetailFromFeed = false;
      store.loadingReplyId = null;
      TCO.Extractor.navigateBack();
    }
    if (!opts.keepRail) store.rail = 'mail';
    if (!opts.preserveHistory) store.clearReadingHistory?.();
    store.readingOverlay = null;
    store.hasUserSelectedPost = true;
    store.selectedId = id;
    const selectedPost = store.getPost(id);
    if (selectedPost) {
      TCO.FeedAdapter?.hydratePostContext?.(selectedPost);
    }
    if (!store.readIds.has(id)) {
      readDelayTimer = setTimeout(() => {
        readDelayTimer = null;
        if (store.selectedId === id && store.hasUserSelectedPost) {
          store.markRead?.(id);
          const patched = patchRowInPlace(ctx, id);
          renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        }
      }, 900);
    }
    renderParts(ctx, ['rail', 'folders', 'ribbon', 'list', 'reading', 'status']);
  }

  function stepSelection(ctx, delta, folderId) {
    const store = ctx.store;
    const list = TCO.Nav.getVisiblePosts(store, folderId || resolveFeedRenderKey(store));
    if (!list.length) return false;
    const cur = store.selectedId;
    const idx = list.findIndex((p) => p.id === cur);
    const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
    selectPost(ctx, list[next].id, { keepRail: store.rail === 'todo' });
    return true;
  }

  function renderMediaHtml(mediaList, itemId, revealed, revealKey, store) {
    if (!mediaList?.length) return '';
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    let imgIdx = 0;
    let vidIdx = 0;

    const nodes = mediaList.map((m, mediaIdx) => {
      const mKey = `${itemId}:${mediaIdx}`;
      const tempUnlocked = !revealed && Boolean(store.unlockedMediaKeys?.has(mKey));
      const itemRevealed = revealed || tempUnlocked;
      const blurCls = itemRevealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
      const blurPart = blurCls ? ` ${blurCls}` : '';
      const mw = Math.round(Number(m.width || 0));
      const mh = Math.round(Number(m.height || 0));
      const dimAttrs = (mw > 0 && mh > 0) ? ` width="${mw}" height="${mh}" style="aspect-ratio:${mw}/${mh}"` : '';
      const reblurBtn = tempUnlocked
        ? `<button type="button" class="tco-media-reblur-btn" data-act="unlock-media" data-mkey="${esc(mKey)}" title="${esc(rd.clickToHideImg)}">${esc(rd.clickToHideImg)}</button>`
        : '';

      if (m.type === 'image') {
        const i = imgIdx++;
        const fullSrc = String(m.url || '');
        const thumbSrc = String(m.thumbUrl || m.url || '');
        const fallbackSrc = String(m.fallbackUrl || '');
        const activeSrc = itemRevealed ? fullSrc : thumbSrc;
        const kindCls = m.isSticker ? ' is-sticker' : (m.isGif ? ' is-gif' : '');
        const refAttr = (m.isGif || m.isSticker) ? ' referrerpolicy="no-referrer"' : '';
        return `
          <div class="tco-media-box${kindCls}${blurPart}" data-act="${itemRevealed ? 'lightbox' : 'unlock-media'}" data-id="${esc(itemId)}" data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}" data-idx="${i}">
            <img src="${esc(activeSrc)}" data-full-src="${esc(fullSrc)}" data-thumb-src="${esc(thumbSrc)}" data-fallback-src="${esc(fallbackSrc)}"${dimAttrs}${refAttr} alt="${esc(m.alt || '')}" loading="lazy" decoding="async" />
            ${itemRevealed ? reblurBtn : `<div class="tco-media-mask"><span>${esc(rd.clickToViewImg)}</span></div>`}
          </div>
        `;
      }
      const v = vidIdx++;
      if (m.url && !m.isLiveStream) {
        return `
          <div class="tco-media-box${blurPart}" ${itemRevealed ? '' : `data-act="unlock-media" `}data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}" data-vnum="${v + 1}">
            <video src="${esc(m.url)}" ${m.poster ? `poster="${esc(m.poster)}"` : ''}${dimAttrs} controls muted playsinline preload="metadata"></video>
            ${itemRevealed ? reblurBtn : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
          </div>
        `;
      }
      const vk = esc(m.liveKey || '');
      return `
        <div class="tco-media-box tco-live-video${blurPart}" data-vkey="${vk}" ${itemRevealed ? '' : `data-act="unlock-media" `}data-key="${esc(revealKey)}" data-mkey="${esc(mKey)}" data-vnum="${v + 1}">
          <video class="tco-live-video-el" autoplay muted playsinline ${m.poster ? `poster="${esc(m.poster)}"` : ''}${dimAttrs} ${itemRevealed ? `data-act="vid-toggle" data-vkey="${vk}"` : ''}></video>
          ${itemRevealed ? `
            ${reblurBtn}
            <div class="tco-live-bar">
              <button type="button" class="tco-live-btn" data-act="vid-toggle" data-vkey="${vk}" data-role="play">${TCO.Icons.get('play')}</button>
              <input class="tco-live-seek" type="range" min="0" max="1000" value="0" data-role="seek" disabled />
              <span class="tco-live-time" data-role="time">0:00</span>
              <button type="button" class="tco-live-btn" data-act="vid-mute" data-vkey="${vk}" data-role="mute">${TCO.Icons.get('volOff')}</button>
              <button type="button" class="tco-live-btn" data-act="vid-full" data-vkey="${vk}">${TCO.Icons.get('full')}</button>
            </div>
          ` : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
        </div>
      `;
    }).join('');

    return `<div class="tco-media-grid">${nodes}</div>`;
  }

  function renderQuotedHtml(q, revealed, revealKey, store, opts = {}) {
    if (!q) return '';
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const ts = TCO.formatTimestamp(q.timestamp, store.lang(), q.rawTime);
    const label = opts.label || rd.forwardedFrom;
    const fallbackText = opts.fallbackText || rd.quotedFallback;
    return `
      <div class="tco-quoted tco-clickable-card" data-act="open-related-post" data-id="${esc(q.id)}" data-url="${esc(q.url)}">
        <div class="tco-embedded-head">
          <div class="tco-quoted-meta">${esc(label)} <strong>@${esc(q.author.username)}</strong> &lt;${esc(q.author.email)}&gt; · ${esc(ts.full)}</div>
          <button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(q.id)}" data-url="${esc(q.url)}">${esc(rd.viewOriginalPost)} ↗</button>
        </div>
        ${renderTagRow(q.content, esc)}
        ${renderRichTextHtml(q.content, q.id, revealed, store, TCO.escapeHtml(fallbackText))}
        ${renderMediaHtml(q.content.media, q.id, revealed, revealKey, store)}
        ${renderLinkCardsHtml(q.content.linkCards, revealed, store)}
      </div>
    `;
  }

  function renderAncestorsHtml(ancestors, post, revealed, revealKey, store) {
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const lang = store.lang();
    if (Array.isArray(ancestors) && ancestors.length) {
      const items = ancestors.map((anc) => {
        const ts = TCO.formatTimestamp(anc.timestamp, lang, anc.rawTime);
        return `
          <div class="tco-ancestor-item">
            <div class="tco-ancestor-rail" aria-hidden="true">
              <span class="tco-ancestor-dot"></span>
              <span class="tco-ancestor-line"></span>
            </div>
            <div class="tco-ancestor-card tco-clickable-card" data-act="open-related-post" data-id="${esc(anc.id)}" data-url="${esc(anc.url)}">
              <div class="tco-ancestor-head">
                <div class="tco-ancestor-author">
                  <span class="tco-avatar sm" style="background:${anc.author.avatarColor}">${esc(anc.author.avatarLetter)}</span>
                  <strong>@${esc(anc.author.username)}</strong>
                  <span>${esc(ts.full)}</span>
                </div>
                <button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(anc.id)}" data-url="${esc(anc.url)}">${esc(rd.viewOriginalPost)} ↗</button>
              </div>
              ${renderTagRow(anc.content, esc)}
              ${renderRichTextHtml(anc.content, anc.id, revealed, store, `<span class="tco-muted-text">${rd.noText}</span>`)}
              ${renderMediaHtml(anc.content.media, anc.id, revealed, revealKey, store)}
              ${renderQuotedHtml(anc.content.quotedPost, revealed, revealKey, store)}
              ${renderLinkCardsHtml(anc.content.linkCards, revealed, store)}
            </div>
          </div>
        `;
      }).join('');
      return `<div class="tco-ancestors-wrap" aria-label="${esc(rd.originalPost)}">${items}</div>`;
    }

    const replyAuthor = post?.replyToAuthor || post?.thread?.replyToAuthor || '';
    const replyPostId = post?.replyToPostId || post?.thread?.replyToPostId || '';
    if (!replyAuthor && !replyPostId) return '';
    const targetUrl = replyPostId && replyAuthor
      ? `https://www.threads.com/@${replyAuthor}/post/${replyPostId}`
      : (replyPostId ? `https://www.threads.com/post/${replyPostId}` : post.url);
    return `
      <div class="tco-reply-context-bar">
        <span>↳ ${esc(rd.replyingTo(replyAuthor || 'Threads'))}</span>
        ${(replyPostId || post.url) ? `<button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(replyPostId)}" data-url="${esc(targetUrl)}">${esc(rd.viewOriginalPost)} ↗</button>` : ''}
      </div>
    `;
  }

  function renderLinkCardsHtml(cards, revealed, store) {
    if (!cards?.length) return '';
    const esc = TCO.escapeHtml;
    const blurCls = revealed ? '' : `blurred ${store.config.hoverPeek ? 'peek' : ''}`;
    return cards.map((c) => `
      <a class="tco-link-card" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">
        ${c.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(c.thumb)}" alt="" loading="lazy" decoding="async" /></div>` : ''}
        <div class="tco-link-info">
          <div class="tco-link-domain">${esc(c.domain)}</div>
          <div class="tco-link-title">${esc(c.title)}</div>
          ${c.subtitle ? `<div class="tco-link-sub">${esc(c.subtitle)}</div>` : ''}
        </div>
      </a>
    `).join('');
  }

  function isReplyByPostAuthor(reply, rootPost) {
    if (!reply) return false;
    if (rootPost) {
      const normUser = (u) => String(u || '').trim().replace(/^@+/, '').toLowerCase();
      const rUser = normUser(reply.author?.username);
      const pUser = normUser(rootPost.author?.username);
      if (rUser && pUser && rUser === pUser) return true;
      const rPk = String(reply.author?.pk || '').split('_')[0];
      const pPk = String(rootPost.author?.pk || '').split('_')[0];
      if (rPk && pPk && rPk === pPk) return true;
    }
    return Boolean(reply.thread?.isOp);
  }

  function renderSingleReplyHtml(r, revealed, rootId, store, rootPost = null) {
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const ts = TCO.formatTimestamp(r.timestamp, store.lang(), r.rawTime);
    const mainPost = rootPost || (rootId ? store.getPost?.(rootId) : null);
    const visualDepth = Math.max(0, Math.min(2, Math.floor(Number(r.depth ?? r.thread?.depth ?? 0) || 0)));
    const isNested = visualDepth > 0;
    const isSelfThread = Boolean(r.isSelfThread ?? r.thread?.isSelfThread);
    const isPostAuthor = isReplyByPostAuthor(r, mainPost);
    const hintTarget = r.replyToUsername || r.thread?.replyToUsername || r.thread?.parentAuthor || r.replyToAuthor || '';
    const classes = ['tco-reply'];
    if (isNested) classes.push('is-nested', 'nested');
    if (isSelfThread) classes.push('is-self-thread');
    if (isPostAuthor) classes.push('is-author-reply');
    return `
      <div class="${classes.join(' ')}" data-depth="${visualDepth}">
        ${isNested && !isSelfThread && hintTarget ? `<div class="tco-reply-hint">↳ ${rd.replyTo} @${esc(hintTarget)}</div>` : ''}
        <div class="tco-reply-head">
          <div class="tco-reply-author">
            <span class="tco-avatar sm" style="background:${r.author.avatarColor}">${esc(r.author.avatarLetter)}</span>
            <span class="tco-sender-name">${esc(r.author.username)}</span>
            ${isPostAuthor ? `<span class="tco-author-badge tco-op-badge">${esc(rd.authorBadge)}</span>` : ''}
            <span class="tco-sender-email">&lt;${esc(r.author.email)}&gt;</span>
          </div>
          <div class="tco-reply-actions">
            <button type="button" class="tco-pill-btn ${r.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(r.id)}">${r.viewerState.isLiked ? TCO.Icons.get('threadsHeartOn') : TCO.Icons.get('threadsHeart')}${r.metrics.likesLabel ? `<span>${esc(r.metrics.likesLabel)}</span>` : ''}</button>
            ${(TCO.isBetaActive?.(store.config)) ? `<button type="button" class="tco-pill-btn" data-act="compose-reply" data-id="${esc(r.id)}" title="${rd.replyAction}">${TCO.Icons.get('threadsComment')}</button>` : ''}
            <span class="tco-date-text">${esc(ts.full)}</span>
          </div>
        </div>
        <div class="tco-reply-body">
          ${renderTagRow(r.content, esc)}
          ${renderRichTextHtml(r.content, r.id, revealed, store, `<span class="tco-muted-text">${rd.noText}</span>`)}
          ${renderMediaHtml(r.content.media, r.id, revealed, rootId, store)}
          ${renderQuotedHtml(r.content.quotedPost, revealed, rootId, store)}
          ${renderLinkCardsHtml(r.content.linkCards, revealed, store)}
          ${r.thread.hasExpandReplies ? `<div><button type="button" class="tco-sub-btn" data-act="expand-sub" data-rid="${esc(r.id)}">↳ ${esc(r.thread.expandRepliesLabel || rd.showSubReplies)}</button></div>` : ''}
        </div>
      </div>
    `;
  }

  function renderRepliesHtml(replies, loading, revealed, rootId, store, rootPost = null) {
    const rd = store.t().reading;
    if (loading && !replies.length) {
      return `<div class="tco-replies"><div class="tco-reply tco-muted-text">${rd.loadingRepliesCard}</div></div>`;
    }
    if (!replies.length) {
      return `<div class="tco-replies"><div class="tco-reply tco-muted-text">${rd.noReplies}</div></div>`;
    }
    const mainPost = rootPost || (rootId ? store.getPost?.(rootId) : null);
    return `
      <div class="tco-replies">
        ${replies.map((r) => renderSingleReplyHtml(r, revealed, rootId, store, mainPost)).join('')}
        <div class="tco-replies-more"><button type="button" class="tco-btn" data-act="more-replies">${rd.loadMoreReplies}</button></div>
      </div>
    `;
  }

  const MAX_COMPOSE_IMAGES = 10;
  let composeFiles = [];
  let composeFilesKey = '';
  let composeFileSeq = 0;

  function clearComposeFiles() {
    for (const item of composeFiles) {
      if (item?.url) {
        try { URL.revokeObjectURL(item.url); } catch (_) {}
      }
    }
    composeFiles = [];
    composeFilesKey = '';
  }

  function syncComposeAttachments(container, store) {
    const scope = container || document;
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const attachBtn = scope.querySelector('#tco-compose-attach');
    if (attachBtn) {
      const count = composeFiles.length;
      const lbl = count > 0 ? `${rd.attachImages} (${count}/${MAX_COMPOSE_IMAGES})` : rd.attachImages;
      attachBtn.disabled = Boolean(store.composeSending) || count >= MAX_COMPOSE_IMAGES;
      const span = attachBtn.querySelector('span');
      if (span && span.textContent !== lbl) span.textContent = lbl;
    }

    const thumbs = scope.querySelector('#tco-compose-thumbs');
    if (!thumbs) return;
    if (!composeFiles.length) {
      thumbs.style.display = 'none';
      thumbs.innerHTML = '';
      return;
    }
    thumbs.style.display = 'flex';
    thumbs.innerHTML = composeFiles.map((item) => `
      <div class="tco-compose-thumb">
        <img src="${esc(item.url)}" alt="" loading="lazy" decoding="async" />
        <button type="button" class="tco-compose-thumb-rm" data-act="remove-compose-img" data-img-id="${esc(String(item.id))}" title="${esc(rd.removeImage)}">×</button>
      </div>
    `).join('');
  }

  function addComposeFiles(fileList, ctx) {
    const store = ctx.store;
    const tr = store.t();
    const incoming = Array.from(fileList || []).filter((f) => f && (!f.type || f.type.startsWith('image/')));
    if (!incoming.length) return;
    const room = Math.max(0, MAX_COMPOSE_IMAGES - composeFiles.length);
    if (incoming.length > room) {
      ctx.toast?.(tr.toasts.maxImages);
    }
    for (const f of incoming.slice(0, room)) {
      composeFiles.push({
        id: ++composeFileSeq,
        file: f,
        url: URL.createObjectURL(f)
      });
    }
    syncComposeAttachments(ctx.root, store);
  }

  function removeComposeFile(imgId, ctx) {
    const idx = composeFiles.findIndex((item) => String(item.id) === String(imgId));
    if (idx === -1) return;
    const [removed] = composeFiles.splice(idx, 1);
    if (removed?.url) {
      try { URL.revokeObjectURL(removed.url); } catch (_) {}
    }
    syncComposeAttachments(ctx.root, ctx.store);
  }

  function refreshThreadAfterRestReply(ctx, threadId, { submittedReplyPk = '', submittedReplyCode = '', attempt = 0 } = {}) {
    const store = ctx?.store;
    const pid = store?.resolveCanonicalPostId?.(threadId) || String(threadId || '').trim();
    if (!store || !pid || typeof TCO.Extractor?.fetchPostDetailReplies !== 'function') {
      return Promise.resolve({ ok: false });
    }
    store.repliesOpenIds.add(pid);
    const syncPost = store.findPostById?.(pid) || store.getPost?.(pid) || { id: pid };
    const sortOrder = store.getReplySort?.(pid) || 'TOP';
    const hasSubmittedReply = (replies) => {
      if (!submittedReplyPk && !submittedReplyCode) return true;
      return (replies || []).some((r) => {
        if (!r) return false;
        if (submittedReplyCode && String(r.id || '') === submittedReplyCode) return true;
        if (submittedReplyPk) {
          const rPk = String(r.pk || r.id || '').split('_')[0].trim();
          if (rPk && rPk === submittedReplyPk) return true;
        }
        return false;
      });
    };
    const scheduleRetry = () => {
      if (attempt < 1) {
        setTimeout(() => {
          refreshThreadAfterRestReply(ctx, pid, { submittedReplyPk, submittedReplyCode, attempt: attempt + 1 });
        }, 700);
      }
    };

    return Promise.resolve(TCO.Extractor.fetchPostDetailReplies(syncPost, { refresh: true, sortOrder }))
      .then((syncRes) => {
        if (!syncRes?.ok) {
          scheduleRetry();
          return { ok: false };
        }
        if (syncRes.mainPost && syncRes.mainPost.id) {
          store.upsertEntities?.({ posts: [syncRes.mainPost] }, { silent: true });
        }
        if (Array.isArray(syncRes.replies)) {
          store.replaceDetailReplies?.(pid, syncRes.replies, syncRes.pageInfo || null, sortOrder);
        }
        clearDetailCache(true);
        renderParts(ctx, ['reading', 'list', 'status']);
        if (!hasSubmittedReply(syncRes.replies || [])) {
          scheduleRetry();
        }
        return { ok: true, replies: syncRes.replies || [] };
      })
      .catch(() => {
        scheduleRetry();
        return { ok: false };
      });
  }

  function submitCompose(ctx) {
    const store = ctx.store;
    if (!store || store.composeSending) return;
    const tr = store.t();
    const rd = tr.reading;
    const isReply = store.composeMode === 'reply' && Boolean(store.composeTargetId);
    const targetId = isReply ? store.composeTargetId : null;
    const draftKey = isReply ? `reply:${targetId}` : 'new';

    const inputEl = ctx.root?.querySelector('#tco-compose-input');
    const raw = inputEl ? inputEl.value : (store.composeDraftByKey?.get(draftKey) || '');
    const clean = String(raw || '').trim();
    const files = composeFiles.map((item) => item.file);
    if (!clean && !files.length) {
      ctx.toast?.(tr.toasts.composeEmpty);
      return;
    }

    store.composeDraftByKey?.set(draftKey, raw);
    store.composeSending = true;

    const sendBtn = ctx.root?.querySelector('#tco-compose-send');
    const syncAttachBtn = (sending) => {
      const attachBtn = ctx.root?.querySelector('#tco-compose-attach');
      if (attachBtn) {
        attachBtn.disabled = sending || composeFiles.length >= MAX_COMPOSE_IMAGES;
      }
    };
    const syncSendBtn = (sending) => {
      if (sending) {
        TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sending, {
          sticky: true,
          disabled: true,
          variant: 'pending'
        });
      } else {
        TCO.Dom?.restoreButtonState?.(sendBtn);
        if (sendBtn) {
          sendBtn.disabled = false;
          sendBtn.textContent = rd.send;
        }
      }
      syncAttachBtn(sending);
    };
    syncSendBtn(true);

    Promise.resolve()
      .then(() => (isReply
        ? TCO.Extractor?.replyToPost?.(targetId, clean, files)
        : TCO.Extractor?.createNewPost?.(clean, files)))
      .then((res) => {
        if (res && res.ok) {
          const isRestReply = Boolean(isReply && res.via === 'rest');
          const restThreadId = isRestReply
            ? String(res.threadRootId || targetId || store.selectedId || '').trim()
            : '';
          clearComposeFiles();
          store.composeDraftByKey?.delete(draftKey);
          TCO.Dom?.flashButtonState?.(sendBtn, tr.feedback.sent, {
            variant: 'success',
            duration: 600,
            disabled: true
          });
          ctx.toast?.(isReply ? tr.toasts.replySent : tr.toasts.postSent);
          if (isRestReply && restThreadId) {
            refreshThreadAfterRestReply(ctx, restThreadId, {
              submittedReplyPk: res.submittedReplyPk || '',
              submittedReplyCode: res.submittedReplyCode || ''
            });
          } else {
            TCO.Runtime?.resync?.();
          }
          setTimeout(() => {
            store.composeSending = false;
            store.composeMode = 'new';
            store.composeTargetId = null;
            store.readingOverlay = null;
            composeDockMinimized = false;
            if (!isRestReply && store.config?.theme !== 'modern-inbox') {
              clearDetailCache(true);
            }
            renderParts(ctx, ['folders', 'list', 'reading', 'compose', 'status']);
          }, 420);
          if (!isRestReply) {
            setTimeout(() => TCO.Runtime?.resync?.(), 800);
            setTimeout(() => TCO.Runtime?.resync?.(), 2000);
          }
        } else {
          store.composeSending = false;
          syncSendBtn(false);
          ctx.toast?.(isReply ? tr.toasts.replyFail : tr.toasts.postFail);
        }
      })
      .catch((err) => {
        console.warn('[TCO] submitCompose failed:', err);
        store.composeSending = false;
        syncSendBtn(false);
        ctx.toast?.(isReply ? tr.toasts.replyFail : tr.toasts.postFail);
      });
  }

  function renderCompose(ctx, pane) {
    const store = ctx.store;
    if (!(TCO.isBetaActive?.(store.config))) {
      store.readingOverlay = null;
      renderPostReading(ctx, pane);
      return;
    }
    const lang = store.lang();
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const isReply = store.composeMode === 'reply' && Boolean(store.composeTargetId);
    const target = isReply ? (store.findPostById?.(store.composeTargetId) || store.getSelectedPost()) : null;
    const activeReply = Boolean(isReply && target);
    const draftKey = activeReply ? `reply:${target.id}` : 'new';
    const fp = `compose:${lang}:${draftKey}`;

    if (composeFilesKey && composeFilesKey !== draftKey) {
      clearComposeFiles();
    }
    composeFilesKey = draftKey;

    if (lastReadingFp === fp && pane.querySelector('.tco-compose-wrap')) {
      const sendBtn = pane.querySelector('#tco-compose-send');
      if (sendBtn) {
        sendBtn.disabled = Boolean(store.composeSending);
        sendBtn.textContent = store.composeSending ? rd.sending : rd.send;
      }
      syncComposeAttachments(pane, store);
      return;
    }

    clearDetailCache();
    lastReadingFp = fp;
    ctx.videoMirror?.stop?.();
    pane.classList.remove('empty');

    const title = activeReply ? rd.replyMessage : rd.newMessage;
    const toValue = activeReply
      ? `@${target.author.username} <${target.author.email}>`
      : 'Threads <feed@threads.mail>';
    const rawSubj = activeReply
      ? (target.content?.subject || TCO.deriveSubject(target, store.config))
      : '';
    const replySubject = activeReply ? `Re: ${rawSubj}` : '';
    const rawText = activeReply ? String(target.content?.text || '').replace(/\s+/g, ' ').trim() : '';
    const snippet = rawText ? TCO.truncateText(rawText, 180, '…') : rd.noText;
    const draftVal = store.composeDraftByKey?.get(draftKey) || '';

    pane.innerHTML = `
      <div class="tco-card">
        <div class="tco-subject-bar tco-subject-bar--split">
          <div class="tco-subject-text">${esc(title)}</div>
          <div class="tco-compose-actions">
            <button type="button" class="tco-btn tco-btn-primary" id="tco-compose-send" data-act="send-compose" ${store.composeSending ? 'disabled' : ''}>${store.composeSending ? rd.sending : rd.send}</button>
            <button type="button" class="tco-btn" id="tco-compose-attach" data-act="attach-compose-img" ${store.composeSending || composeFiles.length >= MAX_COMPOSE_IMAGES ? 'disabled' : ''}>${TCO.Icons.get('clip')}<span>${esc(rd.attachImages)}</span></button>
            <button type="button" class="tco-btn" data-act="discard-compose" ${store.composeSending ? 'disabled' : ''}>${rd.discard}</button>
            <button type="button" class="tco-btn" data-act="close-compose">${rd.close}</button>
          </div>
        </div>
        <div class="tco-compose-wrap">
          <div class="tco-compose-row"><label>${rd.toField}</label><input type="text" readonly value="${esc(toValue)}" /></div>
          ${activeReply
            ? `<div class="tco-compose-row"><label>${rd.subjField}</label><input type="text" readonly value="${esc(replySubject)}" /></div>`
            : ''}
          ${activeReply ? `<div class="tco-compose-quote"><strong>@${esc(target.author.username)}</strong><span>${esc(snippet)}</span></div>` : ''}
          <textarea class="tco-compose-area" id="tco-compose-input" placeholder="${activeReply ? rd.composeReplyPh : rd.composeNewPh}">${esc(draftVal)}</textarea>
          <input type="file" id="tco-compose-file-input" accept="image/*" multiple hidden />
          <div class="tco-compose-thumbs" id="tco-compose-thumbs" style="display:none"></div>
        </div>
      </div>
    `;

    syncComposeAttachments(pane, store);

    const fileInp = pane.querySelector('#tco-compose-file-input');
    if (fileInp) {
      fileInp.addEventListener('change', () => {
        if (fileInp.files?.length) addComposeFiles(fileInp.files, ctx);
        fileInp.value = '';
      });
    }

    const ta = pane.querySelector('#tco-compose-input');
    if (ta) {
      ta.addEventListener('input', () => {
        store.composeDraftByKey?.set(draftKey, ta.value);
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          submitCompose(ctx);
        }
      });
      requestAnimationFrame(() => ta.focus());
    }
  }

  function setComposeMinimized(flag) {
    composeDockMinimized = Boolean(flag);
  }

  function toggleComposeMinimized(ctx) {
    composeDockMinimized = !composeDockMinimized;
    const dockEl = ctx?.root?.querySelector?.('#tco-compose-dock');
    if (dockEl) {
      renderComposeDock(ctx, dockEl);
    }
  }

  function renderComposeDock(ctx, dockEl) {
    if (!dockEl) return;
    const store = ctx?.store;
    const shouldShow = Boolean(
      store &&
      store.config?.theme === 'modern-inbox' &&
      store.readingOverlay === 'compose' &&
      TCO.isBetaActive?.(store.config)
    );
    if (!shouldShow) {
      if (lastComposeDockFp || dockEl.innerHTML) {
        dockEl.innerHTML = '';
      }
      lastComposeDockFp = '';
      composeDockMinimized = false;
      return;
    }

    const lang = store.lang();
    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const isReply = store.composeMode === 'reply' && Boolean(store.composeTargetId);
    const target = isReply ? (store.findPostById?.(store.composeTargetId) || store.getSelectedPost()) : null;
    const activeReply = Boolean(isReply && target);
    const draftKey = activeReply ? `reply:${target.id}` : 'new';
    const fp = `dock:${lang}:${draftKey}`;

    if (composeFilesKey && composeFilesKey !== draftKey) {
      clearComposeFiles();
    }
    composeFilesKey = draftKey;

    const existingCard = dockEl.querySelector?.('.tco-compose-dock');
    if (lastComposeDockFp === fp && existingCard) {
      existingCard.classList?.toggle?.('is-minimized', composeDockMinimized);
      const minBtn = existingCard.querySelector?.('[data-act="toggle-compose-min"]');
      if (minBtn) {
        minBtn.title = composeDockMinimized ? (rd.expandCompose || 'Expand') : (rd.minimizeCompose || 'Minimize');
        minBtn.innerHTML = composeDockMinimized
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
      }
      const sendBtn = existingCard.querySelector?.('#tco-compose-send');
      if (sendBtn) {
        sendBtn.disabled = Boolean(store.composeSending);
        sendBtn.textContent = store.composeSending ? rd.sending : rd.send;
      }
      syncComposeAttachments(dockEl, store);
      return;
    }

    lastComposeDockFp = fp;
    const title = activeReply ? rd.replyMessage : rd.newMessage;
    const toValue = activeReply
      ? `@${target.author.username} <${target.author.email}>`
      : 'Threads <feed@threads.mail>';
    const rawSubj = activeReply
      ? (target.content?.subject || TCO.deriveSubject(target, store.config))
      : '';
    const replySubject = activeReply ? `Re: ${rawSubj}` : '';
    const rawText = activeReply ? String(target.content?.text || '').replace(/\s+/g, ' ').trim() : '';
    const snippet = rawText ? TCO.truncateText(rawText, 140, '…') : rd.noText;
    const draftVal = store.composeDraftByKey?.get(draftKey) || '';
    const minLabel = composeDockMinimized ? (rd.expandCompose || 'Expand') : (rd.minimizeCompose || 'Minimize');
    const minSvg = composeDockMinimized
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>';

    dockEl.innerHTML = `
      <section class="tco-compose-dock ${composeDockMinimized ? 'is-minimized' : ''}" role="dialog" aria-label="${esc(title)}">
        <header class="tco-compose-dock-head">
          <button type="button" class="tco-compose-dock-title" data-act="toggle-compose-min">${esc(title)}</button>
          <div class="tco-compose-dock-controls">
            <button type="button" class="tco-compose-dock-ctrl" data-act="toggle-compose-min" title="${esc(minLabel)}">${minSvg}</button>
            <button type="button" class="tco-compose-dock-ctrl" data-act="close-compose" title="${esc(rd.close)}">${TCO.Icons.get('close')}</button>
          </div>
        </header>
        <div class="tco-compose-dock-body">
          <div class="tco-compose-row"><label>${esc(rd.toField)}</label><input type="text" readonly value="${esc(toValue)}" /></div>
          ${activeReply ? `<div class="tco-compose-row"><label>${esc(rd.subjField)}</label><input type="text" readonly value="${esc(replySubject)}" /></div>` : ''}
          ${activeReply ? `<div class="tco-compose-quote"><strong>@${esc(target.author.username)}</strong><span>${esc(snippet)}</span></div>` : ''}
          <textarea class="tco-compose-area tco-compose-dock-area" id="tco-compose-input" placeholder="${esc(activeReply ? rd.composeReplyPh : rd.composeNewPh)}">${esc(draftVal)}</textarea>
          <input type="file" id="tco-compose-file-input" accept="image/*" multiple hidden />
          <div class="tco-compose-thumbs" id="tco-compose-thumbs" style="display:none"></div>
        </div>
        <footer class="tco-compose-dock-foot">
          <div class="tco-compose-dock-foot-left">
            <button type="button" class="tco-btn tco-btn-primary tco-compose-dock-send" id="tco-compose-send" data-act="send-compose" ${store.composeSending ? 'disabled' : ''}>${esc(store.composeSending ? rd.sending : rd.send)}</button>
            <button type="button" class="tco-btn tco-compose-dock-attach" id="tco-compose-attach" data-act="attach-compose-img" title="${esc(rd.attachImages)}" ${store.composeSending || composeFiles.length >= MAX_COMPOSE_IMAGES ? 'disabled' : ''}>${TCO.Icons.get('clip')}<span>${esc(rd.attachImages)}</span></button>
          </div>
          <button type="button" class="tco-compose-dock-discard" data-act="discard-compose" title="${esc(rd.discard)}" ${store.composeSending ? 'disabled' : ''}>${TCO.Icons.get('delBig')}</button>
        </footer>
      </section>
    `;

    syncComposeAttachments(dockEl, store);

    const fileInp = dockEl.querySelector?.('#tco-compose-file-input');
    if (fileInp) {
      fileInp.addEventListener('change', () => {
        if (fileInp.files?.length) addComposeFiles(fileInp.files, ctx);
        fileInp.value = '';
      });
    }

    const ta = dockEl.querySelector?.('#tco-compose-input');
    if (ta) {
      ta.addEventListener('input', () => {
        store.composeDraftByKey?.set(draftKey, ta.value);
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          submitCompose(ctx);
        }
      });
      if (!composeDockMinimized && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => ta.focus?.());
      }
    }
  }

  function renderListHeader(ctx, head, opts = {}) {
    if (!head) return;
    const store = ctx.store;
    const tr = store.t();
    const ls = tr.list;
    const esc = TCO.escapeHtml;
    const folderDesc = opts.folderId ? TCO.Nav.getFolder(opts.folderId) : TCO.Nav.getFolder(store.folder);

    const title = opts.title
      || (store.authorScope ? `@${store.authorScope}` : '')
      || (store.topicScope ? `# ${store.topicScope.label}` : '')
      || TCO.Nav.getFolderLabel(folderDesc, store)
      || tr.folders.for_you;

    const showTabs = Boolean(
      !opts.hideTabs &&
      folderDesc?.showInboxTabs &&
      store.rail === 'mail' &&
      !store.authorScope &&
      !store.topicScope
    );
    const otherActive = store.inboxTab === 'other' || store.unreadOnly || store.filterMode === 'unread';
    const sortText = store.sortOrder === 'likes'
      ? ls.byLikes
      : store.sortOrder === 'replies'
        ? ls.byReplies
        : ls.byDate;
    const filterActive = store.unreadOnly || store.filterMode !== 'all';
    const unreadFilterOn = Boolean(store.unreadOnly || store.filterMode === 'unread' || (showTabs && store.inboxTab === 'other'));

    const isModern = store.config?.theme === 'modern-inbox';
    const focusedLabel = isModern ? (ls.modernFocused || ls.focused || ls.all) : (ls.focused || ls.all);
    const otherLabel = isModern ? (ls.modernOther || ls.other || ls.unread) : (ls.other || ls.unread);

    TCO.Dom.setHtml(head, `
      <div class="tco-list-title-row">
        ${showTabs ? `
          <div class="tco-list-tabs">
            <button type="button" class="tco-list-tab ${!otherActive ? 'active' : ''}" data-act="set-inbox-tab" data-tab="focused">${esc(focusedLabel)}</button>
            <button type="button" class="tco-list-tab ${otherActive ? 'active' : ''}" data-act="set-inbox-tab" data-tab="other">${esc(otherLabel)}</button>
          </div>
        ` : `<span class="tco-list-title">${esc(title)}</span>`}
        ${store.authorScope || store.topicScope ? `<button type="button" class="tco-btn tco-btn-xs" data-act="clear-scope">${esc(ls.all)}</button>` : ''}
      </div>
      <div class="tco-list-tools">
        <button type="button" class="tco-unread-pill ${unreadFilterOn ? 'active' : ''}" data-act="toggle-unread-filter" title="${esc(tr.menus.fUnread)}">${esc(ls.unread)}</button>
        <button type="button" class="tco-sort-pill" data-act="list-sort" data-dd="1" title="${esc(ls.sortBtn)}"><span>${esc(sortText)}</span>${TCO.Icons.get('chevDown')}</button>
        <button type="button" class="tco-icon-btn tco-refresh-btn${store.refreshingFeed ? ' is-spinning' : ''}" data-act="sync" title="${esc(store.refreshingFeed ? tr.toasts.refreshing : ls.syncBtn)}"${store.refreshingFeed ? ' disabled aria-busy="true"' : ''}>${TCO.Icons.get('refresh')}</button>
        <button type="button" class="tco-icon-btn ${filterActive ? 'active' : ''}" data-act="list-filter" data-dd="1" title="${esc(ls.filterBtn)}">${TCO.Icons.get('filter')}</button>
      </div>
    `);
  }

  function renderPostList(ctx, scroll, posts, opts = {}) {
    if (!scroll) return;
    const store = ctx.store;
    const tr = store.t();
    const ls = tr.list;
    const esc = TCO.escapeHtml;
    const allowLoadMore = opts.allowLoadMore !== false;
    const activeKey = opts.feedKey || resolveFeedRenderKey(store);
    const nextIds = posts.map((p) => p.id);
    const feedSwitched = activeKey !== lastRenderedFeedKey;

    if (feedSwitched) {
      if (lastRenderedFeedKey && !(store.config?.theme === 'modern-inbox' && ctx?.root?.dataset?.modernPane === 'reading')) {
        folderScrollTops.set(lastRenderedFeedKey, Math.max(0, Number(scroll.scrollTop || 0)));
      }
      scroll.__tcoHtml = null;
      scroll.innerHTML = '';
    }

    const restoreFolderScroll = () => {
      if (!feedSwitched) return;
      const targetTop = folderScrollTops.get(activeKey) || 0;
      scroll.scrollTop = targetTop;
      const syncLater = () => {
        if (lastRenderedFeedKey === activeKey && scroll.isConnected !== false) {
          scroll.scrollTop = targetTop;
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(syncLater);
      }
    };

    if (!posts.length) {
      lastRenderedFeedKey = activeKey;
      lastRenderedPostIds = [];
      const emptyText = store.loadingMore
        ? ls.syncingMore
        : (store.postsById.size === 0 ? ls.emptyInitial : ls.emptyFolder);
      TCO.Dom.setHtml(scroll, `
        <div class="tco-empty">
          <div>${emptyText}</div>
          ${allowLoadMore ? `<div class="tco-empty-actions"><button type="button" class="tco-btn" data-act="load-more">${ls.loadMore}</button></div>` : ''}
        </div>
      `);
      restoreFolderScroll();
      return;
    }

    const isApiOrderedFeed = activeKey === 'saved' || activeKey === 'liked';
    const skipDateBuckets = isApiOrderedFeed && (!store.sortOrder || store.sortOrder === 'default');
    const selId = store.selectedId;
    const offFeed = allowLoadMore && isOffActiveFeed(store);
    const blocks = [];

    if (offFeed) {
      blocks.push({
        key: 'subpage',
        html: `
          <div class="tco-subpage-bar">
            <span>${ls.subpageHint}</span>
            <button type="button" class="tco-primary-sm" data-act="go-home">${ls.backInbox}</button>
          </div>
        `
      });
    }

    const isModern = store.config?.theme === 'modern-inbox';
    const pushPostRow = (p) => {
      const unread = !store.readIds.has(p.id);
      const flagged = store.flaggedIds.has(p.id);
      const subj = TCO.deriveSubject(p, store.config);
      const rawPrev = TCO.derivePreview(p, store.lang());
      const ts = TCO.formatTimestamp(p.timestamp, store.lang(), p.rawTime);
      const q = store.searchQuery;

      if (isModern) {
        const modernPrev = computeModernListPreview(subj, rawPrev);
        blocks.push({
          key: `p:${p.id}`,
          html: `
          <div class="tco-row ${unread ? 'unread' : ''} ${p.id === selId ? 'selected' : ''}" data-act="select-mail" data-id="${esc(p.id)}" data-post-id="${esc(p.id)}">
            <button type="button" class="tco-modern-only tco-row-star ${flagged ? 'is-starred' : ''}" data-act="flag-row" data-id="${esc(p.id)}" title="${esc(store.t().reading.toggleStar)}">${flagged ? '★' : '☆'}</button>
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${highlightSearchText(p.author.username, q)}</span>
              </div>
              <div class="tco-row-content">
                <span class="tco-row-subject">${highlightSearchText(subj, q)}</span>
                <span class="tco-row-preview${modernPrev ? '' : ' is-empty'}">${modernPrev ? highlightSearchText(modernPrev, q) : ''}</span>
              </div>
              <div class="tco-row-right">
                <div class="tco-row-meta">
                  ${p.hasMedia ? `<span class="tco-row-att" aria-hidden="true">${TCO.Icons.get('clip')}</span>` : ''}
                  <span class="tco-row-time">${esc(ts.short)}</span>
                </div>
                <div class="tco-modern-only tco-row-quick-actions">
                  <button type="button" class="tco-row-qbtn" data-act="toggle-read-row" data-id="${esc(p.id)}" title="${esc(unread ? store.t().reading.markRead : store.t().reading.markUnread)}">${TCO.Icons.get('railMail')}</button>
                  <button type="button" class="tco-row-qbtn" data-act="delete-row" data-id="${esc(p.id)}" title="${esc(store.t().ribbon.delete)}">${TCO.Icons.get('delBig')}</button>
                </div>
              </div>
            </div>
          </div>
        `
        });
        return;
      }

      blocks.push({
        key: `p:${p.id}`,
        html: `
          <div class="tco-row ${unread ? 'unread' : ''} ${p.id === selId ? 'selected' : ''}" data-act="select-mail" data-id="${esc(p.id)}" data-post-id="${esc(p.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${highlightSearchText(p.author.username, q)}</span>
                <span class="tco-row-badges">
                  ${unread ? '' : `<button type="button" class="tco-row-unread-btn" data-act="toggle-unread-row" data-id="${esc(p.id)}" title="${esc(store.t().reading.markUnread)}">${TCO.Icons.get('railMail')}</button>`}
                  ${p.hasMedia ? TCO.Icons.get('clip') : ''}${flagged ? TCO.Icons.get('flagOn') : ''}
                </span>
              </div>
              <div class="tco-row-mid">
                <span class="tco-row-subject">${highlightSearchText(subj, q)}</span>
                <span class="tco-row-time">${esc(ts.short)}</span>
              </div>
              <div class="tco-row-preview">${highlightSearchText(rawPrev, q)}</div>
            </div>
          </div>
        `
      });
    };

    if (skipDateBuckets) {
      for (const p of posts) {
        pushPostRow(p);
      }
    } else {
      const order = ['today', 'yesterday', 'week', 'older'];
      const bucketMap = new Map(order.map((b) => [b, []]));
      for (const p of posts) {
        const b = TCO.computeBucket(p.timestamp);
        (bucketMap.get(b) || bucketMap.get('older')).push(p);
      }
      const groups = order
        .map((b) => ({ bucket: b, items: bucketMap.get(b) }))
        .filter((g) => g.items.length > 0);

      for (const { bucket, items } of groups) {
        blocks.push({
          key: `grp:${bucket}`,
          html: `<div class="tco-bucket"><span>${tr.buckets[bucket] || bucket}</span></div>`
        });
        for (const p of items) {
          pushPostRow(p);
        }
      }
    }

    const isPaginatedFeed = activeKey === 'for_you' || activeKey === 'following' || activeKey === 'saved' || activeKey === 'liked';
    const feedPageInfo = isPaginatedFeed ? store.getFeedPageInfo?.(activeKey) : null;
    const feedExhausted = Boolean(feedPageInfo && feedPageInfo.hasNextPage === false);
    const canDirectCursorMore = Boolean(isPaginatedFeed && feedPageInfo?.hasNextPage && feedPageInfo?.endCursor);
    const footerOffFeed = offFeed && !canDirectCursorMore;
    if (allowLoadMore && !feedExhausted) {
      blocks.push({
        key: 'footer',
        html: `
          <div class="tco-list-footer">
            <button type="button" class="tco-btn" data-act="${footerOffFeed ? 'go-home' : 'load-more'}">
              ${store.loadingMore ? ls.syncingMore : footerOffFeed ? ls.returnInboxMore : ls.loadMore}
            </button>
          </div>
        `
      });
    }

    lastRenderedFeedKey = activeKey;
    lastRenderedPostIds = nextIds;
    TCO.Dom.patchKeyedChildren(scroll, blocks);
    restoreFolderScroll();
  }

  function computeReplyFp(r, revealed, store, lang, rootPost = null) {
    return [
      lang,
      r.id,
      r.depth ?? r.thread?.depth ?? 0,
      r.parentReplyId ?? r.thread?.parentReplyId ?? '',
      r.replyGroupId ?? r.thread?.replyGroupId ?? '',
      Boolean(r.isSelfThread ?? r.thread?.isSelfThread),
      r.replyToUsername || r.thread?.replyToUsername || r.thread?.parentAuthor || '',
      isReplyByPostAuthor(r, rootPost),
      r.content.text,
      inlineSegmentsSig(r.content),
      r.content.firstThread,
      r.content.topicTag,
      r.content.media.length,
      r.content.linkCards.length,
      Boolean(r.content.quotedPost),
      r.metrics.likesLabel,
      r.viewerState.isLiked,
      r.thread.hasExpandReplies,
      r.thread.expandRepliesLabel,
      revealed,
      store.config.hoverPeek,
      Boolean(TCO.isBetaActive?.(store.config)),
      Array.from(store.unlockedMediaKeys || []).join(',')
    ].join('§');
  }

  function buildReadingMainContext(store, post, revealedOverride) {
    const lang = store.lang();
    const tr = store.t?.() || TCO.I18N[lang] || TCO.I18N.en;
    const subject = TCO.deriveSubject(post, store.config);
    const rawName = (store.config.displayName || '').trim();
    const recipient = TCO.escapeHtml(rawName || tr.reading.defaultRecipient);
    const revealed = typeof revealedOverride === 'boolean'
      ? revealedOverride
      : (!store.config.blurMedia || store.revealedIds.has(post.id));
    const summaryOpen = store.summaryIds.has(post.id);
    const flagged = store.flaggedIds.has(post.id);
    const isSaved = Boolean(post.viewerState?.isSaved);
    const replies = (store.selectedId && post.id === store.selectedId) ? store.getReplies(post.id) : [];
    const ancestors = store.getAncestors?.(post.id) || [];
    const repostedPost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
    const hasOuterBody = Boolean(
      String(post.content?.text || '').trim() ||
      hasInlineStickers(post.content) ||
      post.content?.media?.length ||
      post.content?.linkCards?.length
    );
    const isPureRepost = Boolean(repostedPost && !hasOuterBody);
    const displayPost = isPureRepost ? repostedPost : post;
    const repliesOpen = store.repliesOpenIds.has(post.id);
    const loadingRep = store.loadingReplyId === post.id;

    const visualMedia = [];
    const pushPost = (p) => {
      if (!p) return;
      for (const m of p.content?.media || []) visualMedia.push(m);
    };
    pushPost(displayPost);
    if (!isPureRepost && repostedPost) pushPost(repostedPost);
    pushPost(displayPost.content?.quotedPost);
    for (const anc of ancestors) {
      pushPost(anc);
      pushPost(anc.content?.quotedPost);
    }
    const imgs = visualMedia.filter((m) => m.type === 'image');
    const vids = visualMedia.filter((m) => m.type === 'video');
    const hasLinkThumbs =
      displayPost.content.linkCards.some((c) => c.thumb) ||
      Boolean(!isPureRepost && repostedPost?.content?.linkCards?.some((c) => c.thumb)) ||
      Boolean(displayPost.content.quotedPost?.content?.linkCards?.some((c) => c.thumb)) ||
      ancestors.some((a) => a.content?.linkCards?.some((c) => c.thumb));
    const hasInlineVisual =
      hasInlineStickers(displayPost.content) ||
      Boolean(!isPureRepost && hasInlineStickers(repostedPost?.content)) ||
      hasInlineStickers(displayPost.content?.quotedPost?.content) ||
      ancestors.some((a) => hasInlineStickers(a.content) || hasInlineStickers(a.content?.quotedPost?.content));
    const replyHasVisual = replies.some((r) => r.hasMedia || hasInlineStickers(r.content) || r.content.linkCards.some((c) => c.thumb));
    const showInfo = imgs.length > 0 || vids.length > 0 || hasInlineVisual || hasLinkThumbs || (repliesOpen && replyHasVisual);

    const replySort = store.getReplySort?.(post.id) || 'TOP';
    const isReplySorting = store.replySortLoadingId === post.id;
    const replyPageInfo = store.getReplyPageInfo?.(post.id);
    const showReplySort = Boolean(repliesOpen && (replies.length > 1 || Boolean(replyPageInfo?.hasNextPage) || replySort === 'RECENT'));
    const activeListKey = resolveFeedRenderKey(store);
    const visibleList = TCO.Nav?.getVisiblePosts?.(store, activeListKey) || [];
    const curIdx = visibleList.findIndex((p) => p.id === post.id);
    const mainFp = [
      lang, post.id, subject, recipient, post.content.text, inlineSegmentsSig(post.content), post.content.topicTag, post.content.firstThread,
      store.readingHistory?.length || 0,
      curIdx, visibleList.length,
      post.repostedPostId || '', post.repostedBy || '',
      repostedPost?.id || '', repostedPost?.content?.text || '', inlineSegmentsSig(repostedPost?.content),
      post.replyToAuthor || '', post.replyToPostId || '',
      ancestors.map((a) => `${a.id}:${a.content?.text || ''}:${inlineSegmentsSig(a.content)}:${a.content?.media?.length || 0}`).join('|'),
      post.content.media.length, post.content.linkCards.length,
      post.content.quotedPost?.id || '', post.content.quotedPost?.content?.text || '', inlineSegmentsSig(post.content.quotedPost?.content),
      post.metrics.likesLabel, post.metrics.repliesLabel, post.metrics.repostsLabel,
      post.viewerState.isLiked, Boolean(post.viewerState?.isReposted), isSaved, revealed, store.config.hoverPeek,
      summaryOpen, flagged, showInfo, Boolean(TCO.isBetaActive?.(store.config)),
      repliesOpen, showReplySort, replySort, isReplySorting,
      Array.from(store.unlockedMediaKeys || []).join(',')
    ].join('§');

    return {
      lang, subject, recipient, revealed, summaryOpen, flagged, isSaved,
      replies, ancestors, repostedPost, isPureRepost, displayPost,
      repliesOpen, loadingRep, imgs, vids, hasLinkThumbs, hasInlineVisual,
      replyHasVisual, showInfo, replySort, isReplySorting, showReplySort, visibleList, curIdx, mainFp
    };
  }

  function buildRepliesFingerprint(store, post, replies, revealed, replySort) {
    if (!replies.length) return '';
    const lang = store.lang();
    const rd = store.t().reading;
    const pageInfo = store.getReplyPageInfo?.(post.id);
    const hasCursorMore = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor);
    const isLoadingMoreReplies = Boolean(pageInfo?.loadingMore);
    const isReplySorting = store.replySortLoadingId === post.id;
    const onNativeDetail = TCO.Extractor?.getPostDetailId?.() === post.id;
    const fpParts = [
      post.id,
      lang,
      replySort,
      isReplySorting ? '1' : '0',
      revealed ? '1' : '0',
      store.config.hoverPeek ? '1' : '0',
      rd.loadMoreReplies,
      hasCursorMore ? '1' : '0',
      isLoadingMoreReplies ? '1' : '0',
      pageInfo?.endCursor || '',
      onNativeDetail ? '1' : '0'
    ];
    for (const r of replies) {
      fpParts.push(computeReplyFp(r, revealed, store, lang, post));
    }
    return {
      repliesFp: fpParts.join('\n'),
      sortedReplies: replies,
      hasCursorMore,
      isLoadingMoreReplies
    };
  }

  function applyRevealStateInPlace(ctx, postId, revealed) {
    const store = ctx?.store;
    if (!store) return false;
    const targetId = postId || store.selectedId;
    const pane = ctx.readingPane || ctx.root?.querySelector?.('#tco-reading') || ctx.root?.querySelector?.('.tco-reading-pane');
    const shell = pane?.querySelector?.('.tco-detail-shell');
    if (!shell || (targetId && shell.dataset?.postId !== targetId)) return false;

    const liveBox = shell.querySelector?.('.tco-live-video');
    if (revealed && liveBox && !liveBox.querySelector?.('.tco-live-bar')) {
      return false;
    }

    const rd = store.t().reading;
    const hoverPeek = Boolean(store.config?.hoverPeek);

    const mediaBoxes = Array.from(shell.querySelectorAll?.('.tco-media-box') || []);
    for (const box of mediaBoxes) {
      const mKey = box.dataset?.mkey || '';
      const tempUnlocked = !revealed && Boolean(mKey && store.unlockedMediaKeys?.has(mKey));
      const itemRevealed = revealed || tempUnlocked;
      box.classList?.toggle?.('blurred', !itemRevealed);
      box.classList?.toggle?.('peek', !itemRevealed && hoverPeek);

      const img = box.querySelector?.('img');
      const video = !img ? box.querySelector?.('video') : null;
      if (img) {
        const nextAct = itemRevealed ? 'lightbox' : 'unlock-media';
        box.setAttribute?.('data-act', nextAct);
        if (box.dataset) box.dataset.act = nextAct;
        const fullSrc = img.dataset?.fullSrc || img.getAttribute?.('data-full-src') || '';
        const thumbSrc = img.dataset?.thumbSrc || img.getAttribute?.('data-thumb-src') || fullSrc;
        if (fullSrc && thumbSrc && fullSrc !== thumbSrc) {
          const desiredSrc = itemRevealed ? fullSrc : thumbSrc;
          const curSrc = img.getAttribute?.('src') || img.src || '';
          if (curSrc !== desiredSrc) {
            img.setAttribute?.('src', desiredSrc);
            if (!img.setAttribute) img.src = desiredSrc;
          }
        }
      } else if (video) {
        if (itemRevealed) {
          box.removeAttribute?.('data-act');
          if (box.dataset) delete box.dataset.act;
        } else {
          box.setAttribute?.('data-act', 'unlock-media');
          if (box.dataset) box.dataset.act = 'unlock-media';
        }
      }

      const mask = box.querySelector?.('.tco-media-mask');
      const reblur = box.querySelector?.('.tco-media-reblur-btn');
      if (itemRevealed) {
        mask?.remove?.();
        if (tempUnlocked) {
          if (!reblur && typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof box.appendChild === 'function') {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tco-media-reblur-btn';
            btn.setAttribute('data-act', 'unlock-media');
            btn.setAttribute('data-mkey', mKey);
            btn.title = rd.clickToHideImg;
            btn.textContent = rd.clickToHideImg;
            box.appendChild(btn);
          }
        } else {
          reblur?.remove?.();
        }
      } else {
        reblur?.remove?.();
        if (!mask && typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof box.appendChild === 'function') {
          const maskEl = document.createElement('div');
          maskEl.className = 'tco-media-mask';
          const span = document.createElement('span');
          span.textContent = video ? rd.vidBadge(Number(box.dataset?.vnum || 1)) : rd.clickToViewImg;
          maskEl.appendChild(span);
          box.appendChild(maskEl);
        }
      }
    }

    const linkThumbs = Array.from(shell.querySelectorAll?.('.tco-link-thumb') || []);
    for (const thumb of linkThumbs) {
      thumb.classList?.toggle?.('blurred', !revealed);
      thumb.classList?.toggle?.('peek', !revealed && hoverPeek);
    }

    const inlineStickers = Array.from(shell.querySelectorAll?.('.tco-inline-sticker') || []);
    for (const st of inlineStickers) {
      const mKey = st.dataset?.mkey || '';
      const tempUnlocked = !revealed && Boolean(mKey && store.unlockedMediaKeys?.has(mKey));
      const itemRevealed = revealed || tempUnlocked;
      st.classList?.toggle?.('blurred', !itemRevealed);
      st.classList?.toggle?.('peek', !itemRevealed && hoverPeek);
      if (itemRevealed) {
        if (tempUnlocked) {
          st.setAttribute?.('data-act', 'unlock-media');
          if (st.dataset) st.dataset.act = 'unlock-media';
          st.setAttribute?.('title', rd.clickToHideImg);
          if ('title' in st) st.title = rd.clickToHideImg;
        } else {
          st.removeAttribute?.('data-act');
          if (st.dataset) delete st.dataset.act;
          st.removeAttribute?.('title');
          if ('title' in st) st.title = '';
        }
      } else {
        st.setAttribute?.('data-act', 'unlock-media');
        if (st.dataset) st.dataset.act = 'unlock-media';
        st.setAttribute?.('title', rd.clickToViewImg);
        if ('title' in st) st.title = rd.clickToViewImg;
      }
    }

    const infoBar = shell.querySelector?.('.tco-info-bar');
    if (infoBar) {
      const summary = infoBar.dataset?.mediaSummary || infoBar.getAttribute?.('data-media-summary') || '';
      const infoSpan = infoBar.querySelector?.('.tco-info-left span');
      if (infoSpan && summary) {
        infoSpan.textContent = revealed ? rd.shownMsg(summary) : rd.blockedMsg(summary);
      }
      const revealBtn = infoBar.querySelector?.('[data-act="reveal"]');
      if (revealBtn) {
        revealBtn.textContent = revealed ? rd.hideContent : rd.downloadPics;
      }
    }

    const post = targetId ? store.getPost?.(targetId) : null;
    if (post) {
      const meta = buildReadingMainContext(store, post, revealed);
      lastMainFp = meta.mainFp;
      lastRenderedId = post.id;
      if (meta.repliesOpen && meta.replies.length) {
        const repInfo = buildRepliesFingerprint(store, post, meta.replies, meta.revealed, meta.replySort);
        if (repInfo?.repliesFp) lastRepliesFp = repInfo.repliesFp;
      }
    }
    lastRenderedReadingSig = computeReadingSnapSig(store);
    return true;
  }

  function renderPostReading(ctx, pane) {
    if (!pane) return;
    ensureMediaImageFallback(pane);
    const store = ctx.store;

    if (store.config?.theme !== 'modern-inbox' && store.readingOverlay === 'compose') {
      renderCompose(ctx, pane);
      return;
    }

    const rd = store.t().reading;
    const esc = TCO.escapeHtml;
    const lang = store.lang();
    const post = store.getPost(store.selectedId);
    const forceBlank = store.config.blankReadingOnStart !== false && !store.hasUserSelectedPost && !store.selectedId;
    if (!post || forceBlank) {
      const emptyFp = `empty:${lang}`;
      if (lastReadingFp === emptyFp && pane.classList.contains('empty') && pane.querySelector('.tco-blank-state')) return;
      clearDetailCache();
      lastReadingFp = emptyFp;
      ctx.videoMirror?.stop?.();
      pane.classList.add('empty');
      pane.innerHTML = `
        <div class="tco-blank-state">
          <div class="tco-blank-icon">${TCO.Icons.get('newMail')}</div>
          <div class="tco-blank-title">${esc(rd.selectToRead)}</div>
          <div class="tco-blank-sub">${esc(rd.selectToReadSub)}</div>
        </div>
      `;
      return;
    }
    const ts = TCO.formatTimestamp(post.timestamp, lang, post.rawTime);
    const {
      subject, recipient, revealed, summaryOpen, flagged, isSaved,
      replies, ancestors, repostedPost, isPureRepost, displayPost,
      repliesOpen, loadingRep, imgs, vids, hasLinkThumbs, hasInlineVisual,
      replyHasVisual, showInfo, replySort, isReplySorting, showReplySort, visibleList, curIdx, mainFp
    } = buildReadingMainContext(store, post);
    const displayTs = isPureRepost
      ? TCO.formatTimestamp(repostedPost.timestamp, lang, repostedPost.rawTime)
      : ts;
    const replySortLabel = replySort === 'RECENT' ? rd.replySortRecent : rd.replySortTop;

    pane.classList.remove('empty');
    lastReadingFp = `detail:${post.id}`;

    const existing = pane.querySelector('.tco-detail-shell');
    const existingPostId = existing?.dataset?.postId || lastRenderedId || '';
    const samePost = Boolean(existing && existingPostId === post.id);
    const prevScroller = existing?.querySelector('.tco-reading-scroll') || pane.querySelector('.tco-reading-scroll');
    const prevScrollTop = samePost && prevScroller ? prevScroller.scrollTop : 0;
    const savedMediaHeights = samePost && prevScroller ? captureMediaBoxHeights(prevScroller) : null;

    let shell = existing;
    if (!shell) {
      pane.innerHTML = `
        <div class="tco-card tco-detail-shell" data-post-id="${esc(post.id)}">
          <div class="tco-modern-only tco-modern-read-toolbar"></div>
          <div class="tco-subject-bar"></div>
          <div class="tco-reading-scroll">
            <div class="tco-detail-main"></div>
            <div class="tco-replies tco-replies-list"></div>
          </div>
        </div>
      `;
      shell = pane.querySelector('.tco-detail-shell');
      lastMainFp = '';
      lastRepliesFp = '';
      replyRenderCache.clear();
    } else if (shell.dataset.postId !== post.id) {
      shell.dataset.postId = post.id;
    }

    const modernBarEl = shell.querySelector('.tco-modern-read-toolbar');
    const subjectEl = shell.querySelector('.tco-subject-bar');
    const scroller = shell.querySelector('.tco-reading-scroll');
    bindReadingUserScrollTracker(scroller);
    const startUserScrollAt = scroller?.__tcoLastUserScrollAt || 0;
    const mainEl = shell.querySelector('.tco-detail-main');
    const repliesEl = shell.querySelector('.tco-replies-list');
    const targetTop = samePost ? prevScrollTop : 0;
    const restoreReadingScroll = () => {
      if (readingScrollGuardDepth > 0 || !scroller) return;
      if (Math.abs((scroller.scrollTop || 0) - targetTop) > 1) {
        scroller.scrollTop = targetTop;
      }
      if (!samePost || targetTop <= 0) return;
      scheduleReadingScrollRestore(
        () => {
          const curShell = pane.querySelector('.tco-detail-shell');
          return curShell?.dataset?.postId === post.id ? curShell.querySelector('.tco-reading-scroll') : null;
        },
        targetTop,
        startUserScrollAt,
        () => ctx.store?.selectedId === post.id
      );
    };
    const threadLabel = loadingRep
      ? rd.loadingReplies
      : repliesOpen && replies.length
        ? rd.hideReplies(replies.length)
        : rd.viewReplies(post.metrics.repliesLabel);

    let mutatedDom = false;
    if (lastMainFp !== mainFp || !mainEl.querySelector('.tco-msg-card')) {
      mutatedDom = true;

      let detached = false;
      if (ctx.videoMirror?.isActive?.()) {
        if (samePost && revealed) {
          detached = Boolean(ctx.videoMirror.detach());
        } else {
          ctx.videoMirror.stop();
        }
      }
      lastRenderedId = post.id;
      lastMainFp = mainFp;

      const parts = [];
      if (imgs.length) parts.push(rd.imgUnit(imgs.length));
      if (vids.length) parts.push(rd.vidUnit(vids.length));
      if (hasLinkThumbs || (hasInlineVisual && !imgs.length && !vids.length) || (repliesOpen && replyHasVisual)) parts.push(rd.extraMedia);
      const sep = rd.listSep;

      if (modernBarEl) {
        const backSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>';
        const prevSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
        const nextSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
        const betaReplyOn = Boolean(TCO.isBetaActive?.(store.config));
        const origUrl = displayPost.url || post.url || '';
        const pagerHtml = (curIdx >= 0 && visibleList.length > 0)
          ? `
            <span class="tco-modern-rt-sep" aria-hidden="true"></span>
            <span class="tco-modern-pager-count">${curIdx + 1} / ${visibleList.length}</span>
            <button type="button" class="tco-modern-rt-btn" data-act="prev-post" title="${esc(rd.prevPost || 'Previous')}" ${curIdx <= 0 ? 'disabled' : ''}>${prevSvg}</button>
            <button type="button" class="tco-modern-rt-btn" data-act="next-post" title="${esc(rd.nextPost || 'Next')}" ${curIdx >= visibleList.length - 1 ? 'disabled' : ''}>${nextSvg}</button>
          `
          : '';
        TCO.Dom.setHtml(modernBarEl, `
          <div class="tco-modern-rt-group">
            <button type="button" class="tco-modern-rt-btn" data-act="close-reading" title="${esc(rd.backToList)}">${backSvg}</button>
            <span class="tco-modern-rt-sep" aria-hidden="true"></span>
            <button type="button" class="tco-modern-rt-btn" data-act="delete-sel" title="${esc(store.t().ribbon.delete)}">${TCO.Icons.get('delBig')}</button>
            <button type="button" class="tco-modern-rt-btn" data-act="mark-unread" data-id="${esc(post.id)}" title="${esc(rd.markUnread)}">${TCO.Icons.get('railMail')}</button>
            <button type="button" class="tco-modern-rt-btn ${isSaved ? 'saved' : ''}" data-act="save" data-id="${esc(post.id)}" title="${esc(isSaved ? rd.unsavePost : rd.savePost)}">${isSaved ? TCO.Icons.get('threadsBookmarkOn') : TCO.Icons.get('threadsBookmark')}</button>
            <button type="button" class="tco-modern-rt-btn tco-modern-rt-star ${flagged ? 'is-starred' : ''}" data-act="flag" data-id="${esc(post.id)}" title="${esc(rd.toggleStar)}">${flagged ? '★' : '☆'}</button>
          </div>
          <div class="tco-modern-rt-group">
            ${betaReplyOn ? `<button type="button" class="tco-modern-rt-btn" data-act="compose-reply" data-id="${esc(post.id)}" title="${esc(rd.replyAction)}">${TCO.Icons.get('reply')}</button>` : ''}
            ${renderShareMenuHtml(post, origUrl, 'tco-modern-rt-btn', store)}
            ${origUrl ? `<a class="tco-modern-rt-btn" href="${esc(origUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(rd.openOriginalTab)}">${TCO.Icons.get('external')}</a>` : ''}
            ${pagerHtml}
          </div>
        `);
      }

      TCO.Dom.setHtml(subjectEl, `
        <div class="tco-subject-line">
          <span class="tco-subject-text">${esc(subject)}</span>
          <button type="button" class="tco-summary-btn" data-act="summary" data-id="${esc(post.id)}">${TCO.Icons.get('summary')}<span>${rd.summarize}</span></button>
        </div>
        ${summaryOpen ? `
          <div class="tco-summary-strip">
            <span>${rd.likes}: <strong>${esc(post.metrics.likesLabel || '0')}</strong></span>
            <span>${rd.replies}: <strong>${esc(post.metrics.repliesLabel || '0')}</strong></span>
            <span>${rd.reposts}: <strong>${esc(post.metrics.repostsLabel || '0')}</strong></span>
            ${post.content.topicTag ? `<span>${rd.topic}: <strong>${esc(post.content.topicTag)}</strong></span>` : ''}
            <a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">${rd.openOriginalTab}</a>
          </div>
        ` : ''}
      `);

      const repostBannerHtml = (repostedPost || post.repostedBy)
        ? `
          <div class="tco-repost-banner">
            <span class="tco-repost-banner-left">${TCO.Icons.get('threadsRepost')}<span>${esc(rd.repostedBy(post.repostedBy || post.author.username))}</span></span>
            ${repostedPost ? `<button type="button" class="tco-embedded-open-btn" data-act="open-related-post" data-id="${esc(repostedPost.id)}" data-url="${esc(repostedPost.url)}">${esc(rd.viewOriginalPost)} ↗</button>` : ''}
          </div>
        `
        : '';

      const bodyMarkup = isPureRepost
        ? `
            ${renderTagRow(repostedPost.content, esc)}
            ${renderRichTextHtml(repostedPost.content, repostedPost.id, revealed, store, `<span class="tco-muted-text">${rd.repostFallback}</span>`)}
            ${renderMediaHtml(repostedPost.content.media, repostedPost.id, revealed, post.id, store)}
            ${renderQuotedHtml(repostedPost.content.quotedPost, revealed, post.id, store)}
            ${renderLinkCardsHtml(repostedPost.content.linkCards, revealed, store)}
          `
        : `
            ${renderTagRow(post.content, esc)}
            ${renderRichTextHtml(post.content, post.id, revealed, store, `<span class="tco-muted-text">${rd.noText}</span>`)}
            ${renderMediaHtml(post.content.media, post.id, revealed, post.id, store)}
            ${repostedPost ? renderQuotedHtml(repostedPost, revealed, post.id, store, { label: rd.originalPost, fallbackText: rd.repostFallback }) : ''}
            ${renderQuotedHtml(post.content.quotedPost, revealed, post.id, store)}
            ${renderLinkCardsHtml(post.content.linkCards, revealed, store)}
          `;

      const backBarHtml = (store.readingHistory?.length > 0)
        ? `<div class="tco-reading-backbar"><button type="button" class="tco-reading-back-btn" data-act="reading-back">${esc(rd.backToPreviousPost)}</button></div>`
        : '';

      TCO.Dom.setHtml(mainEl, `
        ${backBarHtml}
        ${renderAncestorsHtml(ancestors, post, revealed, post.id, store)}
        <div class="tco-msg-card">
          ${repostBannerHtml}
          <div class="tco-sender-row">
            <div class="tco-sender-left">
              <div class="tco-avatar" style="background:${displayPost.author.avatarColor}">${esc(displayPost.author.avatarLetter)}</div>
              <div>
                <div class="tco-sender-name-row">
                  <button type="button" class="tco-sender-name" data-act="filter-author" data-author="${esc(displayPost.author.username)}">${esc(displayPost.author.username)}</button>
                  <span class="tco-sender-email">&lt;${esc(displayPost.author.email)}&gt;</span>
                </div>
                <div class="tco-recipient-line"><span>${rd.toLabel}</span><span class="tco-presence"></span><span>${recipient}</span></div>
              </div>
            </div>
            <div class="tco-sender-right">
              <div class="tco-actions-row">
                <button type="button" class="tco-pill-btn ${post.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(post.id)}">${post.viewerState.isLiked ? TCO.Icons.get('threadsHeartOn') : TCO.Icons.get('threadsHeart')}${post.metrics.likesLabel ? `<span>${esc(post.metrics.likesLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn" data-act="load-replies" data-id="${esc(post.id)}">${TCO.Icons.get('threadsComment')}${post.metrics.repliesLabel ? `<span>${esc(post.metrics.repliesLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn ${post.viewerState?.isReposted ? 'flagged' : ''}" data-act="repost" data-id="${esc(post.id)}">${TCO.Icons.get('threadsRepost')}${post.metrics.repostsLabel ? `<span>${esc(post.metrics.repostsLabel)}</span>` : ''}</button>
                <button type="button" class="tco-pill-btn ${isSaved ? 'saved' : ''}" data-act="save" data-id="${esc(post.id)}" title="${esc(isSaved ? rd.unsavePost : rd.savePost)}">${isSaved ? TCO.Icons.get('threadsBookmarkOn') : TCO.Icons.get('threadsBookmark')}</button>
                <button type="button" class="tco-pill-btn ${flagged ? 'flagged' : ''}" data-act="flag" data-id="${esc(post.id)}" title="${esc(rd.flagPost)}">${flagged ? TCO.Icons.get('flagOn') : TCO.Icons.get('flagOff')}</button>
                ${renderShareMenuHtml(post, displayPost.url || post.url, 'tco-pill-btn', store)}
                <button type="button" class="tco-pill-btn" data-act="mark-unread" data-id="${esc(post.id)}" title="${esc(rd.markUnread)}">${TCO.Icons.get('railMail')}</button>
                <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
              </div>
              <div class="tco-date-text">${esc(displayTs.full)}</div>
            </div>
          </div>

          ${showInfo ? `
            <div class="tco-info-bar" data-media-summary="${esc(parts.join(sep))}">
              <div class="tco-info-left">${TCO.Icons.get('info')}<span>${revealed ? rd.shownMsg(parts.join(sep)) : rd.blockedMsg(parts.join(sep))}</span></div>
              <div class="tco-info-btns">
                <button type="button" class="tco-btn" data-act="reveal" data-key="${esc(post.id)}">${revealed ? rd.hideContent : rd.downloadPics}</button>
                ${imgs.length ? `<button type="button" class="tco-btn" data-act="lightbox" data-id="${esc(displayPost.id)}" data-idx="0">${rd.lightbox}</button>` : ''}
              </div>
            </div>
          ` : ''}

          <div class="tco-body-wrap">
            ${bodyMarkup}

            <div class="tco-thread-bar">
              <button type="button" class="tco-btn" data-act="load-replies" data-id="${esc(post.id)}">
                ${TCO.Icons.get('reply')}
                <span class="tco-thread-btn-label">${threadLabel}</span>
              </button>
              ${(TCO.isBetaActive?.(store.config)) ? `
                <button type="button" class="tco-btn" data-act="compose-reply" data-id="${esc(post.id)}">
                  ${TCO.Icons.get('threadsComment')}
                  <span>${rd.replyAction}</span>
                </button>
              ` : ''}
              ${showReplySort ? `
                <button type="button" class="tco-sort-pill tco-reply-sort-pill" data-act="reply-sort" data-dd="1" title="${esc(rd.replySortBtn)}" ${isReplySorting ? 'disabled' : ''}>
                  <span>${esc(replySortLabel)}</span>${TCO.Icons.get('chevDown')}
                </button>
              ` : ''}
              <a class="tco-thread-link" href="${esc(displayPost.url || post.url)}" target="_blank" rel="noopener noreferrer">${rd.openOriginal}</a>
            </div>
          </div>
        </div>
      `);

      if (samePost && savedMediaHeights?.size) {
        applyMediaBoxHeights(mainEl, savedMediaHeights);
      }
      if (detached) {
        ctx.videoMirror?.reattach?.(pane);
      }
    } else {
      lastRenderedId = post.id;
      const btnLabelEl = mainEl.querySelector('.tco-thread-btn-label');
      if (btnLabelEl && btnLabelEl.textContent !== threadLabel) {
        btnLabelEl.textContent = threadLabel;
      }
    }

    if (!repliesEl) {
      if (mutatedDom || !samePost) restoreReadingScroll();
      lastRenderedReadingSig = computeReadingSnapSig(store);
      return;
    }
    if (!repliesOpen) {
      repliesEl.style.display = 'none';
      if (lastRepliesFp !== 'closed' || repliesEl.childElementCount > 0) {
        TCO.Dom.patchKeyedChildren(repliesEl, []);
        lastRepliesFp = 'closed';
        replyRenderCache.clear();
        mutatedDom = true;
      }
      if (mutatedDom || !samePost) restoreReadingScroll();
      lastRenderedReadingSig = computeReadingSnapSig(store);
      return;
    }

    repliesEl.style.display = '';
    repliesEl.classList?.toggle?.('is-sorting', Boolean(isReplySorting));
    let repliesFp;
    let items;
    if (loadingRep && !replies.length) {
      repliesFp = `loading:${post.id}:${lang}`;
      items = [{
        key: '__loading__',
        html: `<div class="tco-reply tco-muted-text">${rd.loadingRepliesCard}</div>`
      }];
    } else if (!replies.length) {
      repliesFp = `empty:${post.id}:${lang}`;
      items = [{
        key: '__empty__',
        html: `<div class="tco-reply tco-muted-text">${rd.noReplies}</div>`
      }];
    } else {
      const nextKeys = new Set();
      const repInfo = buildRepliesFingerprint(store, post, replies, revealed, replySort);
      const { sortedReplies, hasCursorMore, isLoadingMoreReplies } = repInfo;
      items = sortedReplies.map((r) => {
        const rFp = computeReplyFp(r, revealed, store, lang, post);
        nextKeys.add(r.id);
        const cached = replyRenderCache.get(r.id);
        let html;
        if (cached && cached.fp === rFp) {
          html = cached.html;
        } else {
          html = renderSingleReplyHtml(r, revealed, post.id, store, post);
          replyRenderCache.set(r.id, { fp: rFp, html });
        }
        return { key: r.id, html };
      });
      for (const key of replyRenderCache.keys()) {
        if (!nextKeys.has(key)) replyRenderCache.delete(key);
      }
      if (hasCursorMore) {
        const moreLabel = isLoadingMoreReplies ? rd.loadingMoreReplies : rd.loadMoreReplies;
        items.push({
          key: '__more__',
          html: `<div class="tco-replies-more"><button type="button" class="tco-btn" data-act="load-more-replies" data-action="load-more-replies" data-id="${esc(post.id)}" ${isLoadingMoreReplies ? 'disabled' : ''}>${esc(moreLabel)}</button></div>`
        });
      }
      repliesFp = repInfo.repliesFp;
    }

    if (lastRepliesFp !== repliesFp) {
      mutatedDom = true;
      TCO.Dom.patchKeyedChildren(repliesEl, items);
      if (samePost && savedMediaHeights?.size) {
        applyMediaBoxHeights(repliesEl, savedMediaHeights);
      }
      lastRepliesFp = repliesFp;
    }
    if (mutatedDom || !samePost) {
      restoreReadingScroll();
    }
    lastRenderedReadingSig = computeReadingSnapSig(store);
  }

  function ensureInfiniteScroll(ctx, scroll) {
    if (!scroll || scroll.__tcoFeedScrollBound) return;
    scroll.__tcoFeedScrollBound = true;
    scroll.addEventListener('scroll', () => {
      const store = ctx.store;
      if (TCO.Nav.getActiveViewId(store) !== 'feed') return;
      saveFolderScroll(ctx, lastRenderedFeedKey || resolveFeedRenderKey(store));
      const nearEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 260;
      const now = Date.now();
      if (nearEnd && now - lastScrollPull > 1000) {
        lastScrollPull = now;
        pullMoreFeed(ctx);
      }
    });
  }

  function renderShareMenuHtml(post, shareUrl, btnClass, store) {
    const esc = TCO.escapeHtml;
    const rd = store.t().reading;
    const tip = store.t().ribbon.forward;
    return (
      `<span class="tco-share-menu-wrap">` +
        `<button type="button" class="${esc(btnClass)}" data-act="toggle-share-menu" data-id="${esc(post.id)}" data-url="${esc(shareUrl || '')}" aria-haspopup="menu" aria-expanded="false" title="${esc(tip)}">${TCO.Icons.get('threadsShare')}</button>` +
        `<div class="tco-share-menu" role="menu" hidden>` +
          `<button type="button" class="tco-share-menu-item" role="menuitem" data-act="forward-post" data-id="${esc(post.id)}">${TCO.Icons.get('forward')}<span>${esc(rd.shareMenuForward)}</span></button>` +
          `<button type="button" class="tco-share-menu-item" role="menuitem" data-act="copy-link" data-id="${esc(post.id)}" data-url="${esc(shareUrl || '')}">${TCO.Icons.get('threadsShare')}<span>${esc(rd.shareMenuCopyLink)}</span></button>` +
        `</div>` +
      `</span>`
    );
  }

  function isShareMenuOpen() {
    return Boolean(shareMenuOpen);
  }

  function closeShareMenu(ctx) {
    shareMenuOpen = false;
    const root = ctx?.root;
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('.tco-share-menu').forEach((menu) => {
      menu.classList?.remove?.('is-open');
      menu.hidden = true;
    });
    root.querySelectorAll('[data-act="toggle-share-menu"]').forEach((btn) => {
      btn.setAttribute?.('aria-expanded', 'false');
    });
  }

  function isForwardModalOpen() {
    return Boolean(forwardModalState.open);
  }

  function getForwardSlot(ctx) {
    return ctx?.root?.querySelector?.('#tco-forward-modal') || null;
  }

  function getForwardThreads(store) {
    const raw = store?.getDmThreads?.() || [];
    const q = String(forwardModalState.query || '').trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((t) => {
      const name = String(t?.name || '').toLowerCase();
      const uname = String(t?.partnerUsername || '').toLowerCase();
      return name.includes(q) || uname.includes(q) || (`@${uname}`).includes(q);
    });
  }

  function renderForwardChipsHtml(store) {
    const esc = TCO.escapeHtml;
    const all = store?.getDmThreads?.() || [];
    const byId = new Map(all.map((t) => [String(t.id), t]));
    const parts = [];
    for (const tid of forwardModalState.selectedThreadIds) {
      const t = byId.get(String(tid));
      const label = t?.name || t?.partnerUsername || String(tid).slice(-4);
      parts.push(
        `<span class="tco-forward-chip">` +
          `<span>${esc(label)}</span>` +
          `<button type="button" class="tco-forward-chip-rm" data-act="forward-remove-chip" data-tid="${esc(tid)}" aria-label="Remove">×</button>` +
        `</span>`
      );
    }
    return parts.join('');
  }

  function renderForwardListHtml(store) {
    const esc = TCO.escapeHtml;
    const tr = store.t().forward;
    if (forwardModalState.loadingContacts) {
      return `<div class="tco-forward-empty">${esc(tr.loadingContacts)}</div>`;
    }
    const all = store?.getDmThreads?.() || [];
    if (!all.length) {
      return `<div class="tco-forward-empty">${esc(tr.noContacts)}</div>`;
    }
    const list = getForwardThreads(store);
    if (!list.length) {
      return `<div class="tco-forward-empty">${esc(tr.noMatches)}</div>`;
    }
    return list.map((t) => {
      const tid = String(t.id);
      const selected = forwardModalState.selectedThreadIds.has(tid);
      const name = t.name || t.partnerUsername || `Thread ${tid.slice(-4)}`;
      const uname = t.partnerUsername ? `@${t.partnerUsername}` : '';
      const letter = (t.avatarLetter || name[0] || 'M').toUpperCase();
      const bg = t.avatarColor || TCO.hashColor?.(name) || 'var(--tco-accent)';
      const avatarHtml = t.avatarUrl
        ? `<img src="${esc(t.avatarUrl)}" alt="" class="tco-forward-avatar-img">`
        : esc(letter);
      return `
        <button type="button" class="tco-forward-row ${selected ? 'is-selected' : ''}" data-act="forward-toggle-contact" data-tid="${esc(tid)}" aria-pressed="${selected ? 'true' : 'false'}">
          <span class="tco-forward-avatar" style="background:${esc(bg)}">${avatarHtml}</span>
          <span class="tco-forward-meta">
            <span class="tco-forward-name">${esc(name)}</span>
            ${uname ? `<span class="tco-forward-handle">${esc(uname)}</span>` : ''}
          </span>
          <span class="tco-forward-check" aria-hidden="true">${selected ? '✓' : ''}</span>
        </button>
      `;
    }).join('');
  }

  function renderForwardFootHtml(store) {
    const esc = TCO.escapeHtml;
    const tr = store.t().forward;
    const count = forwardModalState.selectedThreadIds.size;
    const sendLabel = forwardModalState.sending
      ? tr.sending
      : (count > 0 ? `${tr.send} (${count})` : tr.send);
    const disabled = forwardModalState.sending || count === 0 ? 'disabled' : '';
    return `
      <span class="tco-forward-hint">${esc(tr.hint)}</span>
      <div class="tco-forward-actions">
        <button type="button" class="tco-btn" data-act="forward-close" ${forwardModalState.sending ? 'disabled' : ''}>${esc(tr.cancel)}</button>
        <button type="button" class="tco-btn tco-btn-primary" data-act="forward-submit" ${disabled}>${esc(sendLabel)}</button>
      </div>
    `;
  }

  function patchForwardModalDynamic(ctx) {
    const slot = getForwardSlot(ctx);
    if (!slot || !forwardModalState.open) return;
    const store = ctx.store;
    const chipsEl = slot.querySelector('#tco-forward-chips');
    if (chipsEl) TCO.Dom.setHtml(chipsEl, renderForwardChipsHtml(store));
    const listEl = slot.querySelector('#tco-forward-list');
    if (listEl) TCO.Dom.setHtml(listEl, renderForwardListHtml(store));
    const footEl = slot.querySelector('#tco-forward-foot');
    if (footEl) TCO.Dom.setHtml(footEl, renderForwardFootHtml(store));
  }

  function renderForwardModal(ctx) {
    const slot = getForwardSlot(ctx);
    if (!slot) return;
    if (!forwardModalState.open) {
      TCO.Dom.setHtml(slot, '');
      return;
    }
    const store = ctx.store;
    const esc = TCO.escapeHtml;
    const tr = store.t().forward;
    const post = store.getPost(forwardModalState.postId);
    const displayPost = (post?.content?.repostedPost && !post?.content?.text)
      ? post.content.repostedPost
      : post;
    const author = displayPost?.author?.username ? `@${displayPost.author.username}` : '';
    const rawSnippet = String(displayPost?.content?.text || '').replace(/\s+/g, ' ').trim();
    const mediaCount = Array.isArray(displayPost?.content?.media) ? displayPost.content.media.length : 0;
    const quoteText = rawSnippet || (mediaCount > 0 ? `[${mediaCount} media]` : '');

    TCO.Dom.setHtml(slot, `
      <div class="tco-backdrop tco-forward-backdrop" data-act="forward-close">
        <div class="tco-forward-modal" role="dialog" aria-modal="true" aria-label="${esc(tr.title)}">
          <div class="tco-forward-head">
            <h3>${esc(tr.title)}</h3>
            <button type="button" class="tco-pill-btn" data-act="forward-close" aria-label="${esc(tr.cancel)}">${TCO.Icons.get('close')}</button>
          </div>
          ${displayPost ? `
            <div class="tco-forward-quote">
              ${author ? `<span class="tco-forward-quote-author">${esc(author)}</span>` : ''}
              ${quoteText ? `<span class="tco-forward-quote-text">${esc(quoteText)}</span>` : ''}
            </div>
          ` : ''}
          <div class="tco-forward-to">
            <span class="tco-forward-to-label">${esc(tr.toLabel)}</span>
            <div class="tco-forward-chips-wrap">
              <div class="tco-forward-chips" id="tco-forward-chips">${renderForwardChipsHtml(store)}</div>
              <input type="text" class="tco-forward-search" id="tco-forward-search" value="${esc(forwardModalState.query)}" placeholder="${esc(tr.searchPlaceholder)}" autocomplete="off" spellcheck="false">
            </div>
          </div>
          <div class="tco-forward-list" id="tco-forward-list">${renderForwardListHtml(store)}</div>
          <textarea class="tco-forward-note" id="tco-forward-note" rows="2" placeholder="${esc(tr.notePlaceholder)}">${esc(forwardModalState.note)}</textarea>
          <div class="tco-forward-foot" id="tco-forward-foot">${renderForwardFootHtml(store)}</div>
        </div>
      </div>
    `);

    const searchInput = slot.querySelector('#tco-forward-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        forwardModalState.query = e.target.value || '';
        patchForwardModalDynamic(ctx);
      });
      if (typeof searchInput.focus === 'function') {
        try { searchInput.focus({ preventScroll: true }); } catch (_) {}
      }
    }
    const noteInput = slot.querySelector('#tco-forward-note');
    if (noteInput) {
      noteInput.addEventListener('input', (e) => {
        forwardModalState.note = e.target.value || '';
      });
      noteInput.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          submitForwardModal(ctx);
        }
      });
    }
  }

  function closeForwardModal(ctx, force = false) {
    if (!force && forwardModalState.sending) return;
    forwardModalState.open = false;
    forwardModalState.postId = '';
    forwardModalState.query = '';
    forwardModalState.selectedThreadIds.clear();
    forwardModalState.note = '';
    forwardModalState.loadingContacts = false;
    forwardModalState.sending = false;
    const slot = getForwardSlot(ctx);
    if (slot) TCO.Dom.setHtml(slot, '');
  }

  function openForwardModal(ctx, postId) {
    const store = ctx?.store;
    if (!store || !postId) return;
    forwardModalState.open = true;
    forwardModalState.postId = String(postId);
    forwardModalState.query = '';
    forwardModalState.selectedThreadIds.clear();
    forwardModalState.note = '';
    forwardModalState.sending = false;

    const cachedThreads = store.getDmThreads?.() || [];
    const loader = TCO.Extractor?.ensureDmThreadsLoaded || TCO.DmAdapter?.ensureDmThreadsLoaded;
    forwardModalState.loadingContacts = cachedThreads.length === 0 && typeof loader === 'function';
    renderForwardModal(ctx);

    if (forwardModalState.loadingContacts && typeof loader === 'function') {
      const targetPostId = forwardModalState.postId;
      Promise.resolve(loader())
        .then((res) => {
          if (!forwardModalState.open || forwardModalState.postId !== targetPostId) return;
          forwardModalState.loadingContacts = false;
          if (res?.reason === 'session_expired') {
            ctx.toast?.(store.t().toasts.sessionExpired);
          }
          patchForwardModalDynamic(ctx);
        })
        .catch(() => {
          if (!forwardModalState.open || forwardModalState.postId !== targetPostId) return;
          forwardModalState.loadingContacts = false;
          patchForwardModalDynamic(ctx);
        });
    }
  }

  function submitForwardModal(ctx) {
    const store = ctx?.store;
    if (!store || !forwardModalState.open || forwardModalState.sending) return;
    const tr = store.t().forward;
    const toasts = store.t().toasts;
    const targets = Array.from(forwardModalState.selectedThreadIds);
    if (!targets.length) {
      ctx.toast?.(tr.selectAtLeastOne);
      return;
    }
    const shareFn = TCO.Extractor?.sharePostToDm || TCO.DmAdapter?.sharePostToDm;
    if (typeof shareFn !== 'function') {
      ctx.toast?.(tr.failed);
      return;
    }

    const post = store.getPost(forwardModalState.postId);
    const postId = forwardModalState.postId;
    const postPk = post?.pk || '';
    const noteEl = getForwardSlot(ctx)?.querySelector?.('#tco-forward-note');
    const note = String(noteEl ? noteEl.value : forwardModalState.note || '').trim();
    forwardModalState.note = note;
    forwardModalState.sending = true;
    patchForwardModalDynamic(ctx);

    const waitGap = () => new Promise((r) => setTimeout(r, 150));

    (async () => {
      let okCount = 0;
      let failCount = 0;
      let expired = false;
      for (let i = 0; i < targets.length; i++) {
        if (i > 0) await waitGap();
        const tid = targets[i];
        let res = null;
        try {
          res = await shareFn({
            postId,
            postPk,
            threadId: tid,
            textBody: note || null
          });
        } catch (_) {
          res = { ok: false, reason: 'graphql_error' };
        }
        if (res?.ok) {
          okCount += 1;
        } else if (res?.reason === 'session_expired') {
          expired = true;
          break;
        } else {
          failCount += 1;
        }
      }

      forwardModalState.sending = false;
      if (expired) {
        closeForwardModal(ctx, true);
        ctx.toast?.(toasts.sessionExpired);
        return;
      }
      if (okCount === targets.length && okCount === 1) {
        closeForwardModal(ctx, true);
        ctx.toast?.(tr.sentOne);
      } else if (okCount === targets.length && okCount > 1) {
        closeForwardModal(ctx, true);
        ctx.toast?.(tr.sentMany.replace('{n}', String(okCount)));
      } else if (okCount > 0 && failCount > 0) {
        closeForwardModal(ctx, true);
        ctx.toast?.(tr.partialFail.replace('{ok}', String(okCount)).replace('{fail}', String(failCount)));
      } else {
        patchForwardModalDynamic(ctx);
        ctx.toast?.(tr.failed);
      }
    })();
  }

  const FeedViewModule = {
    id: 'feed',

    ingest(snap, ctx) {
      if (snap?.pageType === 'detail-leaving') {
        return { listDirty: false, readingDirty: false };
      }

      const store = ctx.store;
      let listDirty = snap.pageType !== store.lastPageType;
      let readingDirty = false;

      if (snap.pageType === 'detail' && snap.mainPost) {
        const urlDetailId = TCO.Extractor?.getPostDetailId?.() || '';
        const mainId = snap.mainPost.id;
        if (!mainId || !urlDetailId || mainId !== urlDetailId) {
          return { listDirty, readingDirty };
        }
        if (store.loadingReplyId && store.loadingReplyId !== mainId) {
          return { listDirty, readingDirty };
        }
        if (store.openedDetailFromFeed && store.selectedId && mainId !== store.selectedId) {
          return { listDirty, readingDirty };
        }
        if (store.registerReplyIds?.((snap.replies || []).map((r) => r.id))) {
          listDirty = true;
        }
        const isKnownReply = Boolean(store.knownReplyIds?.has(snap.mainPost.id));
        const prev = isKnownReply
          ? (store.detailPost?.id === snap.mainPost.id ? store.detailPost : null)
          : store.getPost(snap.mainPost.id);
        const authorMismatch = Boolean(
          prev && prev.author?.username && snap.mainPost.author?.username &&
          prev.author.username.toLowerCase() !== snap.mainPost.author.username.toLowerCase()
        );
        const candidateMain = authorMismatch ? prev : TCO.Schema.preserveVideoPosters(prev, snap.mainPost);
        if (!authorMismatch && candidateMain) {
          store.upsertEntities({ posts: [candidateMain] });
        }
        const main = store.resolvePost(candidateMain) || candidateMain;
        store.detailPost = main;
        const feedIds = store.getFolderFeedIds?.(store.folder) || [];
        if (isKnownReply) {
          if ((!prev || TCO.Schema.hasPostChanged(prev, main)) && store.selectedId === main.id) {
            readingDirty = true;
          }
        } else if (!authorMismatch && (!prev || TCO.Schema.hasPostChanged(prev, main) || !feedIds.includes(main.id))) {
          store.commitFeed([main.id], { append: false, feedKind: store.activeFeedKind });
          listDirty = true;
          if (store.selectedId === main.id) readingDirty = true;
        }
        const isDirectPermalink = !store.openedDetailFromFeed;
        if (store.loadingReplyId === main.id || !store.selectedId || (isDirectPermalink && store.selectedId !== main.id)) {
          if (store.selectedId !== main.id) readingDirty = true;
          store.selectedId = main.id;
          store.repliesOpenIds.add(main.id);
          if (store.hasUserSelectedPost) store.markRead?.(main.id);
        }
        const merged = store.mergeDetailReplies(main.id, snap.replies || []);
        const nextReplies = merged.replies;
        const changed = merged.changed;
        if (changed || store.loadingReplyId === main.id) {
          if (!store.selectedId || main.id === store.selectedId) {
            store.repliesOpenIds.add(main.id);
            readingDirty = true;
          }
          if (store.loadingReplyId === main.id) {
            const elapsed = Date.now() - (store.loadingReplyStartedAt || 0);
            if (nextReplies.length > 0 || elapsed >= 2400) {
              store.loadingReplyId = null;
              store.loadingReplyStartedAt = 0;
            }
          }
        }
      } else if (snap.pageType === 'feed') {
        const targetKind = FEED_KINDS.has(snap.feedKind)
          ? snap.feedKind
          : (store.getActiveFeedKey?.() || 'for_you');
        const res = Array.isArray(snap.posts) && snap.posts.length > 0
          ? store.ingestFeed(targetKind, snap.posts)
          : { changed: false, readingChanged: false };
        if (res.changed) listDirty = true;
        if (res.readingChanged) readingDirty = true;
        if (store.loadingMore && (listDirty || (snap.posts || []).length > 0)) {
          store.loadingMore = false;
          listDirty = true;
        }
        if (store.config.blankReadingOnStart === false && store.config.theme !== 'modern-inbox' && !store.selectedId && !store.readingOverlay) {
          const first = TCO.Nav.getVisiblePosts(store, store.folder)?.[0];
          if (first) {
            store.selectedId = first.id;
            readingDirty = true;
          }
        }
      }

      if (
        readingDirty &&
        store.selectedId &&
        store.readingOverlay !== 'compose' &&
        lastRenderedReadingSig &&
        computeReadingSnapSig(store) === lastRenderedReadingSig
      ) {
        readingDirty = false;
      }

      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      const store = ctx.store;
      const posts = TCO.Nav.getVisiblePosts(store, store.folder, { ignoreUiFilters: true });
      const unread = posts.filter((p) => !store.readIds.has(p.id)).length;
      return {
        items: posts.length,
        unread,
        updating: Boolean(store.loadingMore)
      };
    },

    renderList(ctx, el) {
      const { head, scroll } = resolveListNodes(ctx, el);
      ensureInfiniteScroll(ctx, scroll);
      renderListHeader(ctx, head);
      const targetFolder = FEED_KINDS.has(ctx.store.folder)
        ? (ctx.store.getActiveFeedKey?.() || ctx.store.folder)
        : ctx.store.folder;
      const posts = TCO.Nav.getVisiblePosts(ctx.store, targetFolder);
      renderPostList(ctx, scroll, posts, { allowLoadMore: true });
    },

    renderReading(ctx, el) {
      renderPostReading(ctx, el);
    },

    onKeydown(e, ctx) {
      const store = ctx.store;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        stepSelection(ctx, 1);
        return true;
      }
      if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        stepSelection(ctx, -1);
        return true;
      }
      if (e.key === ' ') {
        if (!store.config?.blurMedia) return false;
        const post = store.getSelectedPost();
        if (!post) return false;
        const replies = (store.selectedId && post.id === store.selectedId) ? store.getReplies(post.id) : [];
        const ancestors = store.getAncestors?.(post.id) || [];
        const repost = post.content?.repostedPost || (post.repostedPostId ? store.getPost(post.repostedPostId) : null);
        const quote = post.content?.quotedPost || (post.quotedPostId ? store.getPost(post.quotedPostId) : null);
        const hasVisual =
          post.hasMedia ||
          hasInlineStickers(post.content) ||
          post.content.linkCards.some((c) => c.thumb) ||
          Boolean(repost && (repost.hasMedia || hasInlineStickers(repost.content) || repost.content?.linkCards?.some((c) => c.thumb))) ||
          Boolean(quote && (quote.hasMedia || hasInlineStickers(quote.content) || quote.content?.linkCards?.some((c) => c.thumb))) ||
          ancestors.some((a) => a.hasMedia || hasInlineStickers(a.content) || a.content?.linkCards?.some((c) => c.thumb)) ||
          replies.some((r) => r.hasMedia || hasInlineStickers(r.content) || r.content.linkCards.some((c) => c.thumb));
        if (hasVisual) {
          e.preventDefault();
          const hasTempUnlocked = Boolean(store.unlockedMediaKeys?.size > 0);
          if (store.revealedIds.has(post.id) || hasTempUnlocked) {
            store.revealedIds.delete(post.id);
            if (typeof store.clearUnlockedMedia === 'function') store.clearUnlockedMedia();
            else store.unlockedMediaKeys?.clear?.();
          } else {
            store.revealedIds.add(post.id);
          }
          const nextRevealed = store.revealedIds.has(post.id);
          if (!applyRevealStateInPlace(ctx, post.id, nextRevealed)) {
            preserveReadingScroll(ctx, post.id, () => {
              renderParts(ctx, ['reading']);
            });
          }
          return true;
        }
      }
      return false;
    },

    onLeave(ctx) {
      closeShareMenu(ctx);
      cancelReadTimer();
      ctx.store.clearUnlockedMedia?.();
      ctx.store.clearReadingHistory?.();
      clearDetailCache();
      ctx.videoMirror?.stop?.();
      if (ctx.store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.()) {
        ctx.store.openedDetailFromFeed = false;
        ctx.store.loadingReplyId = null;
      }
    },

    actions: {
      'set-inbox-tab'(ctx, el) {
        const store = ctx.store;
        const tab = el.dataset.tab === 'other' ? 'other' : 'focused';
        store.inboxTab = tab;
        if (tab === 'focused') {
          store.unreadOnly = false;
          if (store.filterMode === 'unread') store.filterMode = 'all';
        }
        renderParts(ctx, ['list', 'status']);
      },

      'set-filter'(ctx, el) {
        const store = ctx.store;
        const mode = el.dataset.filter || 'all';
        store.filterMode = mode;
        store.unreadOnly = mode === 'unread';
        if (mode === 'all') store.inboxTab = 'focused';
        renderParts(ctx, ['list', 'status']);
      },

      'toggle-unread-filter'(ctx) {
        const store = ctx.store;
        const desc = TCO.Nav?.getFolder?.(store.folder);
        const isUnread = Boolean(store.unreadOnly || store.filterMode === 'unread' || (desc?.showInboxTabs && store.inboxTab === 'other'));
        if (isUnread) {
          store.unreadOnly = false;
          store.filterMode = 'all';
          if (desc?.showInboxTabs) store.inboxTab = 'focused';
        } else {
          store.unreadOnly = true;
          store.filterMode = 'unread';
          if (desc?.showInboxTabs) store.inboxTab = 'other';
        }
        renderParts(ctx, ['list', 'status']);
      },

      'prev-post'(ctx) {
        stepSelection(ctx, -1);
      },

      'next-post'(ctx) {
        stepSelection(ctx, 1);
      },

      'list-filter'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        ctx.openMenu?.(el, [
          {
            label: `${store.filterMode === 'all' && !store.unreadOnly ? '✓ ' : ''}${tr.menus.fAll}`,
            run: () => {
              store.filterMode = 'all';
              store.unreadOnly = false;
              store.inboxTab = 'focused';
              renderParts(ctx, ['list', 'status']);
            }
          },
          {
            label: `${store.filterMode === 'unread' || store.unreadOnly ? '✓ ' : ''}${tr.menus.fUnread}`,
            run: () => {
              store.filterMode = 'unread';
              store.unreadOnly = true;
              renderParts(ctx, ['list', 'status']);
            }
          },
          {
            label: `${store.filterMode === 'media' ? '✓ ' : ''}${tr.menus.fMedia}`,
            run: () => {
              store.filterMode = 'media';
              store.unreadOnly = false;
              renderParts(ctx, ['list', 'status']);
            }
          }
        ]);
      },

      'list-sort'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        ctx.openMenu?.(el, [
          {
            label: `${store.sortOrder === 'default' ? '✓ ' : ''}${tr.menus.sDate}`,
            run: () => { store.sortOrder = 'default'; renderParts(ctx, ['list']); }
          },
          {
            label: `${store.sortOrder === 'likes' ? '✓ ' : ''}${tr.menus.sLikes}`,
            run: () => { store.sortOrder = 'likes'; renderParts(ctx, ['list']); }
          },
          {
            label: `${store.sortOrder === 'replies' ? '✓ ' : ''}${tr.menus.sReplies}`,
            run: () => { store.sortOrder = 'replies'; renderParts(ctx, ['list']); }
          }
        ]);
      },

      'reply-sort'(ctx, el) {
        const store = ctx.store;
        const post = store.getSelectedPost?.();
        if (!post) return;
        const tr = store.t();
        const rd = tr.reading;
        const cur = store.getReplySort?.(post.id) || 'TOP';
        const switchSort = (nextSort) => {
          if (nextSort === cur || store.replySortLoadingId === post.id) return;
          const curReplies = store.getReplies?.(post.id) || [];
          if (curReplies.length > 0) {
            store.saveReplySortCache?.(post.id, cur);
          }
          const cached = store.getCachedRepliesForSort?.(post.id, nextSort);
          if (cached && Array.isArray(cached.replyIds)) {
            const cachedPosts = cached.replyIds.map((rid) => store.resolvePost?.(rid) || store.getPost?.(rid)).filter(Boolean);
            store.replaceDetailReplies?.(post.id, cachedPosts, cached.pageInfo || null, nextSort);
            preserveReadingScroll(ctx, post.id, () => {
              renderParts(ctx, ['reading']);
            });
            return;
          }
          const fetchSorted = TCO.Extractor?.fetchSortedPostReplies || TCO.FeedAdapter?.fetchSortedPostReplies;
          if (typeof fetchSorted !== 'function') {
            ctx.toast?.(rd.replySortFailed);
            return;
          }
          const seq = ++replySortReqSeq;
          store.replySortLoadingId = post.id;
          renderParts(ctx, ['reading']);
          Promise.resolve(fetchSorted(post, nextSort))
            .then((res) => {
              if (seq !== replySortReqSeq) return;
              if (store.replySortLoadingId === post.id) {
                store.replySortLoadingId = null;
              }
              if (store.selectedId && store.selectedId !== post.id) {
                renderParts(ctx, ['reading']);
                return;
              }
              if (res?.ok) {
                store.replaceDetailReplies?.(post.id, res.replies || [], res.pageInfo || null, nextSort);
                preserveReadingScroll(ctx, post.id, () => {
                  renderParts(ctx, ['reading', 'status']);
                });
                return;
              }
              renderParts(ctx, ['reading']);
              if (res?.reason === 'session_expired') {
                ctx.toast?.(tr.toasts.sessionExpired);
              } else {
                ctx.toast?.(rd.replySortFailed);
              }
            })
            .catch(() => {
              if (seq !== replySortReqSeq) return;
              if (store.replySortLoadingId === post.id) {
                store.replySortLoadingId = null;
              }
              renderParts(ctx, ['reading']);
              ctx.toast?.(rd.replySortFailed);
            });
        };
        ctx.openMenu?.(el, [
          { label: `${cur === 'TOP' ? '✓ ' : ''}${rd.replySortTop}`, run: () => switchSort('TOP') },
          { label: `${cur === 'RECENT' ? '✓ ' : ''}${rd.replySortRecent}`, run: () => switchSort('RECENT') }
        ]);
      },

      'select-mail'(ctx, el) {
        selectPost(ctx, el.dataset.id, { keepRail: false });
      },

      'close-reading'(ctx) {
        const store = ctx.store;
        cancelReadTimer();
        store.clearUnlockedMedia?.();
        if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.()) {
          store.openedDetailFromFeed = false;
          store.loadingReplyId = null;
          TCO.Extractor.navigateBack();
        }
        store.selectedId = null;
        store.hasUserSelectedPost = false;
        store.clearReadingHistory?.();
        clearDetailCache(true);
        renderParts(ctx, ['ribbon', 'list', 'reading', 'status']);
        if (store.config?.theme === 'modern-inbox') {
          const curKey = resolveFeedRenderKey(store);
          const top = folderScrollTops.get(curKey) || 0;
          const restore = () => {
            const sc = ctx.root?.querySelector('#tco-list-scroll');
            if (sc) sc.scrollTop = top;
          };
          restore();
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
        }
      },

      'mark-read'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        cancelReadTimer();
        const sel = store.getSelectedPost();
        let fbLabel = '';
        if (sel) {
          if (store.readIds.has(sel.id)) {
            store.markUnread?.(sel.id);
            fbLabel = tr.feedback.markedUnread;
            ctx.toast?.(tr.toasts.markedUnread);
          } else {
            store.markRead?.(sel.id);
            fbLabel = tr.feedback.markedRead;
            ctx.toast?.(tr.toasts.markedRead);
          }
          const patched = patchRowInPlace(ctx, sel.id);
          renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        } else {
          const targetId = store.rail === 'todo' ? 'todo' : store.folder;
          TCO.Nav.getVisiblePosts(store, targetId).forEach((p) => store.markRead?.(p.id));
          fbLabel = tr.feedback.markedRead;
          ctx.toast?.(tr.toasts.allRead);
          renderParts(ctx, ['folders', 'list', 'status']);
        }
        if (el?.isConnected && fbLabel) {
          TCO.Dom?.flashButtonState?.(el, fbLabel, { variant: 'success' });
        }
      },

      'mark-unread'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        cancelReadTimer();
        store.markUnread?.(id);
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'reading', 'status'] : ['folders', 'list', 'reading', 'status']);
        const btn = el?.isConnected ? el : ctx.root?.querySelector('[data-act="mark-unread"]');
        TCO.Dom?.flashButtonState?.(btn, tr.feedback.markedUnread, { variant: 'success' });
        ctx.toast?.(tr.toasts.markedUnread);
      },

      'flag-row'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id;
        if (!id) return;
        if (store.flaggedIds.has(id)) {
          store.flaggedIds.delete(id);
          ctx.toast?.(tr.toasts.unflagged);
        } else {
          store.flaggedIds.add(id);
          ctx.toast?.(tr.toasts.flagged);
        }
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
      },

      'toggle-read-row'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id;
        if (!id) return;
        cancelReadTimer();
        if (store.readIds.has(id)) {
          store.markUnread?.(id);
          ctx.toast?.(tr.toasts.markedUnread);
        } else {
          store.markRead?.(id);
          ctx.toast?.(tr.toasts.markedRead);
        }
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
      },

      'delete-row'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id;
        if (!id) return;
        cancelReadTimer();
        if (store.folder === 'deleted') {
          store.deletedIds.delete(id);
          ctx.toast?.(tr.toasts.restored);
        } else {
          store.deletedIds.add(id);
          if (store.selectedId === id) {
            store.selectedId = null;
            store.clearUnlockedMedia?.();
          }
          ctx.toast?.(tr.toasts.deleted);
        }
        clearDetailCache(true);
        renderParts(ctx, 'all');
      },

      'toggle-unread-row'(ctx, el, e) {
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id;
        if (!id) return;
        cancelReadTimer();
        store.markUnread?.(id);
        const patched = patchRowInPlace(ctx, id);
        renderParts(ctx, patched ? ['folders', 'status'] : ['folders', 'list', 'status']);
        const btn = el?.isConnected
          ? el
          : Array.from(ctx.root?.querySelectorAll('[data-act="toggle-unread-row"]') || [])
            .find((b) => b.dataset.id === id);
        TCO.Dom?.flashButtonState?.(btn, tr.feedback.markedUnread, { variant: 'success' });
        ctx.toast?.(tr.toasts.markedUnread);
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
        const targetPostId = store.selectedId;
        const effectiveRevealed = !store.config?.blurMedia || Boolean(targetPostId && store.revealedIds.has(targetPostId));
        if (!applyRevealStateInPlace(ctx, targetPostId, effectiveRevealed)) {
          preserveReadingScroll(ctx, targetPostId, () => {
            renderParts(ctx, ['reading']);
          });
        }
        ctx.toast?.(unlocked ? store.t().status.mediaUnlocked : store.t().status.mediaReblurred);
      },

      'delete-sel'(ctx) {
        const store = ctx.store;
        const tr = store.t();
        const sel = store.getSelectedPost();
        if (!sel) return;
        cancelReadTimer();
        if (store.folder === 'deleted') {
          store.deletedIds.delete(sel.id);
          ctx.toast?.(tr.toasts.restored);
        } else {
          store.deletedIds.add(sel.id);
          store.selectedId = null;
          store.clearUnlockedMedia?.();
          ctx.toast?.(tr.toasts.deleted);
        }
        clearDetailCache(true);
        renderParts(ctx, 'all');
      },

      'restore-sel'(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        store.deletedIds.delete(id);
        ctx.toast?.(store.t().toasts.restored);
        clearDetailCache(true);
        renderParts(ctx, 'all');
      },

      save(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextSaved = !Boolean(target?.viewerState?.isSaved);
        store.applyOptimisticSave?.(id, nextSaved);
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['folders', 'list', 'reading', 'status']);
        });

        const toggleSaveFn = typeof TCO.Extractor?.toggleSave === 'function'
          ? TCO.Extractor.toggleSave
          : (typeof TCO.FeedAdapter?.toggleSave === 'function' ? TCO.FeedAdapter.toggleSave : null);

        const rollback = (reason) => {
          store.reconcileSaveMutation?.(id, { ok: false });
          preserveReadingScroll(ctx, store.selectedId, () => {
            renderParts(ctx, ['folders', 'list', 'reading', 'status']);
          });
          ctx.toast?.(reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.saveFail);
        };

        if (!toggleSaveFn) {
          rollback('missing_fn');
          return;
        }

        Promise.resolve(toggleSaveFn(id, nextSaved))
          .then((res) => {
            if (res?.ok) {
              const btn = el?.isConnected ? el : ctx.root?.querySelector('#tco-reading [data-act="save"]');
              TCO.Dom?.flashButtonState?.(
                btn,
                nextSaved ? tr.feedback.saved : tr.feedback.unsaved,
                { variant: 'success' }
              );
              ctx.toast?.(nextSaved ? tr.toasts.saved : tr.toasts.unsaved);
            } else {
              rollback(res?.reason);
            }
          })
          .catch(() => rollback('graphql_failed'));
      },

      flag(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const wasInRibbon = Boolean(el?.closest?.('#tco-ribbon'));
        let nowFlagged = false;
        if (store.flaggedIds.has(id)) {
          store.flaggedIds.delete(id);
          ctx.toast?.(tr.toasts.unflagged);
        } else {
          store.flaggedIds.add(id);
          nowFlagged = true;
          ctx.toast?.(tr.toasts.flagged);
        }
        renderParts(ctx, ['folders', 'ribbon', 'list', 'reading', 'status']);
        const btn = el?.isConnected
          ? el
          : (wasInRibbon
            ? ctx.root?.querySelector('#tco-ribbon [data-act="flag"]')
            : ctx.root?.querySelector('#tco-reading [data-act="flag"]'));
        TCO.Dom?.flashButtonState?.(
          btn,
          nowFlagged ? tr.feedback.flagged : tr.feedback.unflagged,
          { variant: 'success' }
        );
      },

      summary(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id;
        if (!id) return;
        if (store.summaryIds.has(id)) store.summaryIds.delete(id);
        else store.summaryIds.add(id);
        renderParts(ctx, ['reading']);
      },

      reveal(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const key = el.dataset.key;
        if (!key) return;
        let isRevealed = false;
        if (store.revealedIds.has(key)) {
          store.revealedIds.delete(key);
          if (typeof store.clearUnlockedMedia === 'function') store.clearUnlockedMedia();
          else store.unlockedMediaKeys?.clear?.();
        } else {
          store.revealedIds.add(key);
          if (typeof store.clearUnlockedMedia === 'function') store.clearUnlockedMedia();
          else store.unlockedMediaKeys?.clear?.();
          isRevealed = true;
        }
        const targetPostId = store.selectedId || key;
        const effectiveRevealed = !store.config?.blurMedia || store.revealedIds.has(targetPostId);
        if (!applyRevealStateInPlace(ctx, targetPostId, effectiveRevealed)) {
          preserveReadingScroll(ctx, targetPostId, () => {
            renderParts(ctx, ['reading']);
          });
        }
        const btn = el?.isConnected ? el : ctx.root?.querySelector('[data-act="reveal"]');
        TCO.Dom?.flashButtonState?.(
          btn,
          isRevealed ? tr.feedback.revealed : tr.feedback.reblurred,
          { variant: 'success' }
        );
      },

      lightbox(ctx, el) {
        const store = ctx.store;
        const id = el.dataset.id;
        const idx = Number(el.dataset.idx || 0);
        const dmThreadMsgs = (store.dmActiveThreadId && typeof store.getDmMessages === 'function')
          ? (store.getDmMessages(store.dmActiveThreadId) || [])
          : [];
        const src =
          store.getPost?.(id) ||
          store.postsById.get(id) ||
          Array.from(store.repliesById.values()).flat().find((r) => r.id === id) ||
          (store.dmChat?.messages || []).find((m) => m.id === id) ||
          dmThreadMsgs.find((m) => m.id === id) ||
          store.entities?.dmMessages?.[id];
        const imgs = (src?.content?.media || src?.media || []).filter((m) => m.type === 'image');
        if (imgs.length) {
          ctx.openLightbox?.(imgs, idx);
        }
      },

      'reading-back'(ctx, _el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        if (!store.popReadingPost?.()) return;
        cancelReadTimer();
        store.clearUnlockedMedia?.();
        const curPost = store.getSelectedPost?.();
        if (curPost) {
          TCO.FeedAdapter?.hydratePostContext?.(curPost);
        }
        renderParts(ctx, ['reading', 'status']);
      },

      'open-related-post'(ctx, el, e) {
        if (
          el.classList?.contains('tco-clickable-card') &&
          e?.target?.closest?.('a[href], .tco-link-card, .tco-media-box, .tco-live-video, button:not([data-act="open-related-post"])')
        ) {
          return;
        }
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const targetId = el.dataset.id || '';
        const targetUrl = el.dataset.url || '';
        const openInPlace = (id, postObj) => {
          cancelReadTimer();
          store.clearUnlockedMedia?.();
          if (store.selectedId !== id) {
            store.pushReadingPost?.(id);
          }
          const target = postObj || store.getPost?.(id);
          if (target) {
            TCO.FeedAdapter?.openPostDetail?.(target);
            TCO.FeedAdapter?.hydratePostContext?.(target);
          }
          renderParts(ctx, ['reading', 'status']);
        };
        const existing = targetId ? store.getPost?.(targetId) : null;
        if (existing) {
          openInPlace(targetId, existing);
          return;
        }
        if (targetId && typeof TCO.FeedAdapter?.fetchPostDetailReplies === 'function') {
          TCO.FeedAdapter.fetchPostDetailReplies({ id: targetId, url: targetUrl }, { forAncestors: true })
            .then((res) => {
              const resolved = store.getPost?.(targetId) || res?.mainPost || null;
              if (resolved?.id) {
                openInPlace(resolved.id, resolved);
              } else if (targetUrl && typeof window.open === 'function') {
                window.open(targetUrl, '_blank', 'noopener,noreferrer');
              }
            })
            .catch(() => {
              if (targetUrl && typeof window.open === 'function') {
                window.open(targetUrl, '_blank', 'noopener,noreferrer');
              }
            });
          return;
        }
        if (targetUrl && typeof window.open === 'function') {
          window.open(targetUrl, '_blank', 'noopener,noreferrer');
        }
      },

      like(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextLiked = !Boolean(target?.viewerState?.isLiked);
        const opt = computeOptimisticLikes(target, nextLiked);
        store.applyOptimisticLike(id, opt.liked, opt.likes, 4500, opt.likesLabel);
        preserveListAndReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['folders', 'list', 'reading', 'status']);
        });

        Promise.resolve(
          typeof TCO.Extractor?.toggleLike === 'function'
            ? TCO.Extractor.toggleLike(id, nextLiked)
            : TCO.Extractor?.triggerPostAction?.(id, 'like')
        )
          .then((res) => {
            if (res?.ok) {
              ctx.toast?.(tr.toasts.liked);
              setTimeout(() => TCO.Runtime?.resync?.(), 500);
            } else {
              store.reconcileLikeMutation?.(id, { ok: false });
              preserveListAndReadingScroll(ctx, store.selectedId, () => {
                renderParts(ctx, ['folders', 'list', 'reading', 'status']);
              });
              ctx.toast?.(res?.reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.likeFail);
            }
          })
          .catch(() => {
            store.reconcileLikeMutation?.(id, { ok: false });
            preserveListAndReadingScroll(ctx, store.selectedId, () => {
              renderParts(ctx, ['folders', 'list', 'reading', 'status']);
            });
            ctx.toast?.(tr.toasts.likeFail);
          });
      },

      repost(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        if (!id) return;
        const target = store.getPost(id) || store.findPostById?.(id);
        const nextReposted = !Boolean(target?.viewerState?.isReposted);
        const opt = computeOptimisticReposts(target, nextReposted);
        store.applyOptimisticRepost?.(id, opt.reposted, opt.reposts, 4500, opt.repostsLabel);
        patchRowInPlace(ctx, id);
        preserveReadingScroll(ctx, store.selectedId, () => {
          renderParts(ctx, ['reading']);
        });

        const toggleRepostFn = typeof TCO.Extractor?.toggleRepost === 'function'
          ? TCO.Extractor.toggleRepost
          : (typeof TCO.FeedAdapter?.toggleRepost === 'function' ? TCO.FeedAdapter.toggleRepost : null);

        Promise.resolve(
          toggleRepostFn
            ? toggleRepostFn(id, nextReposted)
            : TCO.Extractor?.triggerPostAction?.(id, 'repost')
        )
          .then((res) => {
            if (res?.ok) {
              TCO.Dom?.flashButtonState?.(el, tr.feedback.reposted, { variant: 'success' });
              ctx.toast?.(tr.toasts.reposted);
              if (nextReposted) {
                store.sentIds.add(id);
                renderParts(ctx, ['folders']);
              }
              setTimeout(() => TCO.Runtime?.resync?.(), 500);
            } else {
              store.reconcileRepostMutation?.(id, { ok: false });
              patchRowInPlace(ctx, id);
              preserveReadingScroll(ctx, store.selectedId, () => {
                renderParts(ctx, ['reading']);
              });
              ctx.toast?.(res?.reason === 'session_expired' ? tr.toasts.sessionExpired : tr.toasts.repostFail);
            }
          })
          .catch(() => {
            store.reconcileRepostMutation?.(id, { ok: false });
            patchRowInPlace(ctx, id);
            preserveReadingScroll(ctx, store.selectedId, () => {
              renderParts(ctx, ['reading']);
            });
            ctx.toast?.(tr.toasts.repostFail);
          });
      },

      'toggle-share-menu'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const wrap = el.closest?.('.tco-share-menu-wrap');
        const menu = wrap?.querySelector?.('.tco-share-menu');
        if (!menu) return;
        const wasOpen = Boolean(menu.classList?.contains?.('is-open'));
        closeShareMenu(ctx);
        if (wasOpen) return;
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { bottom: 60, right: 200 };
        const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 720;
        menu.style.top = `${Math.min(vh - 96, Math.max(8, (r.bottom || 0) + 6))}px`;
        menu.style.left = `${Math.min(vw - 196, Math.max(8, (r.right || 196) - 184))}px`;
        menu.hidden = false;
        menu.classList?.add?.('is-open');
        el.setAttribute?.('aria-expanded', 'true');
        shareMenuOpen = true;
      },

      'copy-link'(ctx, el) {
        const store = ctx.store;
        const tr = store.t();
        const fromShareMenu = Boolean(el.closest?.('.tco-share-menu'));
        const url = el.dataset.url || (el.dataset.id ? store.getPost(el.dataset.id)?.url : '') || store.getSelectedPost()?.url;
        if (fromShareMenu) closeShareMenu(ctx);
        if (url && navigator.clipboard) {
          navigator.clipboard.writeText(url)
            .then(() => {
              if (!fromShareMenu) {
                TCO.Dom?.flashButtonState?.(el, tr.feedback.copied, { variant: 'success' });
              }
              ctx.toast?.(tr.toasts.copied);
            })
            .catch(() => {});
        }
      },

      'load-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const tr = store.t();
        const id = el.dataset.id || store.selectedId;
        const post = id ? store.getPost(id) : null;
        if (!post) return;
        const keepScroll = (fn) => preserveReadingScroll(ctx, id, fn);

        if (store.repliesOpenIds.has(id) && store.repliesById.has(id)) {
          store.repliesOpenIds.delete(id);
          if (store.openedDetailFromFeed && TCO.Extractor?.getPostDetailId?.() === id) {
            store.openedDetailFromFeed = false;
            keepScroll(() => { TCO.Extractor.navigateBack(); });
          }
          keepScroll(() => { renderParts(ctx, ['reading']); });
          return;
        }
        store.repliesOpenIds.add(id);

        if (TCO.Extractor?.getPostDetailId?.() === id) {
          const hasReplies = (store.repliesById.get(id) || []).length > 0;
          if (!hasReplies) {
            store.loadingReplyId = id;
            store.loadingReplyStartedAt = Date.now();
            setTimeout(() => {
              if (store.loadingReplyId === id) {
                store.loadingReplyId = null;
                store.loadingReplyStartedAt = 0;
                keepScroll(() => {
                  TCO.Runtime?.resync?.();
                  renderParts(ctx, ['reading']);
                });
              }
            }, 3500);
          }
          keepScroll(() => {
            renderParts(ctx, ['reading']);
            TCO.Runtime?.resync?.();
          });
          return;
        }

        if (typeof TCO.Extractor?.fetchPostDetailReplies === 'function') {
          TCO.Dom?.flashButtonState?.(el, tr.feedback.loadingReplies, {
            sticky: true,
            disabled: true,
            variant: 'pending'
          });
          store.loadingReplyId = id;
          store.loadingReplyStartedAt = Date.now();
          keepScroll(() => {
            renderParts(ctx, ['reading']);
          });
          TCO.Extractor.fetchPostDetailReplies(post, { refresh: !store.repliesById.has(id) })
            .then((res) => {
              if (!store.repliesOpenIds.has(id) || (store.selectedId && store.selectedId !== id)) return;
              if (res && res.ok) {
                const rawReplies = res.replies || [];
                store.registerReplyIds?.(rawReplies.map((r) => r.id));
                if (res.mainPost && !store.knownReplyIds?.has(id)) {
                  store.upsertEntities({ posts: [res.mainPost] });
                }
                const merged = store.mergeDetailReplies(id, rawReplies);
                store.saveReplySortCache?.(id, store.getReplySort?.(id) || 'TOP');
                store.detailReplies = merged.replies;
                if (store.loadingReplyId === id) {
                  store.loadingReplyId = null;
                  store.loadingReplyStartedAt = 0;
                }
                keepScroll(() => {
                  renderParts(ctx, ['reading', 'status']);
                });
                return;
              }
              if (!store.repliesById.has(id)) {
                store.repliesById.set(id, []);
              }
              if (res?.reason === 'session_expired') {
                ctx.toast?.(tr.toasts.sessionExpired);
              } else {
                ctx.toast?.(tr.reading.noReplies);
              }
            })
            .catch(() => {
              if (store.repliesOpenIds.has(id) && (!store.selectedId || store.selectedId === id)) {
                if (!store.repliesById.has(id)) {
                  store.repliesById.set(id, []);
                }
                ctx.toast?.(tr.reading.noReplies);
              }
            })
            .finally(() => {
              TCO.Dom?.restoreButtonState?.(el);
              if (store.loadingReplyId === id) {
                store.loadingReplyId = null;
                store.loadingReplyStartedAt = 0;
              }
              keepScroll(() => {
                renderParts(ctx, ['reading', 'status']);
              });
            });
          return;
        }

        if (!store.repliesById.has(id)) {
          store.repliesById.set(id, []);
        }
        ctx.toast?.(tr.reading.noReplies);
        keepScroll(() => {
          renderParts(ctx, ['reading']);
        });
      },

      'expand-sub'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const rid = el.dataset.rid;
        if (!rid) return;
        const postId = store.selectedId;
        Promise.resolve(TCO.Extractor?.expandSubReplies?.(rid))
          .then((res) => {
            if (res?.ok && res.replies?.length && postId) {
              store.registerReplyIds?.(res.replies.map((r) => r.id));
              const merged = store.mergeDetailReplies(postId, res.replies);
              store.detailReplies = merged.replies;
              preserveReadingScroll(ctx, postId, () => { renderParts(ctx, ['reading']); });
            } else if (res?.ok) {
              setTimeout(() => TCO.Runtime?.resync?.(), 450);
              setTimeout(() => TCO.Runtime?.resync?.(), 1300);
            } else {
              ctx.toast?.(store.t().reading.noReplies);
            }
          })
          .catch(() => ctx.toast?.(store.t().reading.noReplies));
      },

      'load-more-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const postId = el.dataset.id || store.selectedId;
        if (!postId) return;
        const tr = store.t();
        const rd = tr.reading;
        const pageInfo = store.getReplyPageInfo?.(postId);
        TCO.Dom?.flashButtonState?.(el, rd.loadingMoreReplies, {
          sticky: true,
          disabled: true,
          variant: 'pending'
        });
        store.loadingReplyId = postId;
        store.loadingReplyStartedAt = Date.now();
        const fetchMore = TCO.FeedAdapter?.fetchMorePostReplies || TCO.Extractor?.fetchMorePostReplies;
        Promise.resolve(typeof fetchMore === 'function' ? fetchMore(postId) : { ok: false, reason: 'no_replies_found' })
          .then((res) => {
            if (res?.reason === 'session_expired') {
              ctx.toast?.(tr.toasts.sessionExpired);
            } else if (!res?.ok) {
              const hasCursor = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor);
              const onNativeDetail = TCO.Extractor?.getPostDetailId?.() === postId;
              if (!hasCursor && onNativeDetail && preserveReadingScroll(ctx, postId, () => TCO.Extractor?.loadMoreReplies?.())) {
                ctx.toast?.(tr.toasts.loadingReplies);
                setTimeout(() => TCO.Runtime?.resync?.(), 700);
                setTimeout(() => TCO.Runtime?.resync?.(), 1700);
              } else {
                ctx.toast?.(rd.noReplies);
              }
            }
          })
          .finally(() => {
            if (el?.isConnected) {
              TCO.Dom?.restoreButtonState?.(el);
            }
            if (store.loadingReplyId === postId) {
              store.loadingReplyId = null;
              store.loadingReplyStartedAt = 0;
            }
            preserveReadingScroll(ctx, postId, () => {
              renderParts(ctx, ['reading']);
            });
          });
      },

      'more-replies'(ctx, el, e) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const store = ctx.store;
        const postId = store.selectedId;
        if (!postId) return;
        const pageInfo = store.getReplyPageInfo?.(postId);
        const fetchMore = TCO.FeedAdapter?.fetchMorePostReplies || TCO.Extractor?.fetchMorePostReplies;
        if (typeof fetchMore === 'function' && pageInfo?.hasNextPage && pageInfo?.endCursor) {
          actions['load-more-replies'](ctx, el, e);
          return;
        }
        if (TCO.Extractor?.getPostDetailId?.() === postId && preserveReadingScroll(ctx, postId, () => TCO.Extractor?.loadMoreReplies?.())) {
          ctx.toast?.(store.t().toasts.loadingReplies);
          setTimeout(() => TCO.Runtime?.resync?.(), 700);
          setTimeout(() => TCO.Runtime?.resync?.(), 1700);
          return;
        }
        ctx.toast?.(store.t().reading.noReplies);
      },

      'filter-author'(ctx, el) {
        const store = ctx.store;
        const u = el.dataset.author || '';
        store.authorScope = store.authorScope === u ? '' : u;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.readingOverlay = null;
        renderParts(ctx, 'all');
      },

      'clear-scope'(ctx) {
        const store = ctx.store;
        store.authorScope = '';
        store.topicScope = null;
        renderParts(ctx, ['list', 'status']);
      },

      'load-more'(ctx) {
        pullMoreFeed(ctx);
      },

      'go-home'(ctx) {
        returnToActiveFeed(ctx, 'for_you');
      },

      'send-compose'(ctx) {
        submitCompose(ctx);
      },

      'attach-compose-img'(ctx) {
        ctx.root?.querySelector('#tco-compose-file-input')?.click();
      },

      'remove-compose-img'(ctx, el) {
        removeComposeFile(el.dataset.imgId, ctx);
      },

      'toggle-compose-min'(ctx) {
        toggleComposeMinimized(ctx);
      },

      'discard-compose'(ctx) {
        const store = ctx.store;
        clearComposeFiles();
        const draftKey = store.composeMode === 'reply' && store.composeTargetId
          ? `reply:${store.composeTargetId}`
          : 'new';
        store.composeDraftByKey?.delete?.(draftKey);
        store.composeMode = 'new';
        store.composeTargetId = null;
        store.composeSending = false;
        store.readingOverlay = null;
        composeDockMinimized = false;
        if (store.config?.theme === 'modern-inbox') {
          renderParts(ctx, ['folders', 'compose']);
        } else {
          clearDetailCache(true);
          renderParts(ctx, ['folders', 'reading', 'compose']);
        }
      },

      'close-compose'(ctx) {
        const store = ctx.store;
        store.readingOverlay = null;
        composeDockMinimized = false;
        if (store.config?.theme === 'modern-inbox') {
          renderParts(ctx, ['folders', 'compose']);
        } else {
          clearDetailCache(true);
          renderParts(ctx, ['folders', 'reading', 'compose']);
        }
      },

      'vid-toggle'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (el.dataset.vkey && wrap) {
          ctx.videoMirror?.toggle?.(el.dataset.vkey, wrap, {
            toast: ctx.toast,
            strings: ctx.store.t()
          });
        }
      },

      'vid-mute'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (el.dataset.vkey && wrap) {
          ctx.videoMirror?.toggleMute?.(el.dataset.vkey, wrap, {
            toast: ctx.toast,
            strings: ctx.store.t()
          });
        }
      },

      'vid-full'(ctx, el, e) {
        e?.stopPropagation?.();
        const wrap = el.closest('.tco-live-video');
        if (wrap) ctx.videoMirror?.toggleFullscreen?.(wrap);
      },

      'forward-post'(ctx, el, e) {
        e?.stopPropagation?.();
        closeShareMenu(ctx);
        const pid = el.dataset.id || ctx.store?.selectedId || '';
        if (pid) openForwardModal(ctx, pid);
      },

      'forward-close'(ctx, el, e) {
        if (el?.classList?.contains('tco-forward-backdrop') && e?.target !== el) return;
        e?.stopPropagation?.();
        closeForwardModal(ctx);
      },

      'forward-toggle-contact'(ctx, el, e) {
        e?.stopPropagation?.();
        if (forwardModalState.sending) return;
        const tid = String(el.dataset.tid || '').trim();
        if (!tid) return;
        if (forwardModalState.selectedThreadIds.has(tid)) {
          forwardModalState.selectedThreadIds.delete(tid);
        } else if (forwardModalState.selectedThreadIds.size < FORWARD_MAX_RECIPIENTS) {
          forwardModalState.selectedThreadIds.add(tid);
        }
        patchForwardModalDynamic(ctx);
      },

      'forward-remove-chip'(ctx, el, e) {
        e?.stopPropagation?.();
        if (forwardModalState.sending) return;
        const tid = String(el.dataset.tid || '').trim();
        if (!tid) return;
        forwardModalState.selectedThreadIds.delete(tid);
        patchForwardModalDynamic(ctx);
      },

      'forward-submit'(ctx, el, e) {
        e?.stopPropagation?.();
        submitForwardModal(ctx);
      }
    }
  };

  TCO.ViewRegistry.register(FeedViewModule);

  TCO.FeedView = {
    module: FeedViewModule,
    renderMediaHtml,
    ensureMediaImageFallback,
    renderQuotedHtml,
    renderLinkCardsHtml,
    renderRepliesHtml,
    renderCompose,
    renderComposeDock,
    setComposeMinimized,
    toggleComposeMinimized,
    saveFolderScroll,
    getFolderScrollTop,
    highlightSearchText,
    computeModernListPreview,
    refreshThreadAfterRestReply,
    submitCompose,
    clearComposeFiles,
    removeComposeFile,
    renderListHeader,
    renderPostList,
    renderPostReading,
    applyRevealStateInPlace,
    selectPost,
    stepSelection,
    cancelReadTimer,
    pullMoreFeed,
    triggerManualRefresh,
    returnToActiveFeed,
    isShareMenuOpen,
    closeShareMenu,
    isForwardModalOpen,
    closeForwardModal,
    resetReadingCache() {
      clearDetailCache();
    }
  };
})();
