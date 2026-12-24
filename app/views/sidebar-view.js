(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastReadingFp = '';
  const followInFlight = new Set();

  function safeStringify(val) {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return '';
    }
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

  function currentItems(store) {
    const raw = store.folder === 'trending' ? (store.sidebarTrending || []) : (store.sidebarSuggested || []);
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((it) =>
      `${it.title || ''} ${it.summary || ''} ${it.username || ''} ${it.displayName || ''} ${it.bio || ''}`
        .toLowerCase()
        .includes(q)
    );
  }

  function openSelectedSidebar(ctx) {
    const store = ctx.store;
    const list = store.folder === 'trending' ? store.sidebarTrending : store.sidebarSuggested;
    const item = (list || []).find((i) => i.id === store.selectedSidebarId);
    if (!item || !TCO.Extractor?.openSidebarEntry?.(item.id)) return;

    store.rail = 'mail';
    store.folder = 'for_you';
    store.activeFeedKind = 'for_you';
    store.readingOverlay = null;
    if (item.kind === 'suggested') {
      store.topicScope = null;
      store.authorScope = item.username || '';
    } else {
      store.authorScope = '';
      store.topicScope = {
        label: item.title,
        known: new Set(store.getFolderFeedIds('for_you'))
      };
    }
    store.nextNavGen();
    lastReadingFp = '';
    renderParts(ctx, 'all');
    setTimeout(() => TCO.Runtime?.resync?.(), 600);
    setTimeout(() => TCO.Runtime?.resync?.(), 1600);
  }

  function followSelectedSidebar(ctx) {
    const store = ctx.store;
    const item = (store.sidebarSuggested || []).find((i) => i.id === store.selectedSidebarId);
    if (!item) return;

    const rawUid = String(item.userId ?? item.user_id ?? item.pk ?? '').trim();
    const numericUid = /^\d+$/.test(rawUid) ? rawUid : '';
    if (numericUid && typeof TCO.Extractor?.toggleFollowUser === 'function') {
      if (followInFlight.has(item.id)) return;
      const prevFollowing = Boolean(item.isFollowing);
      const shouldFollow = !prevFollowing;
      item.isFollowing = shouldFollow;
      lastReadingFp = '';
      renderParts(ctx, ['list', 'reading']);
      followInFlight.add(item.id);

      Promise.resolve(TCO.Extractor.toggleFollowUser(numericUid, shouldFollow, { containerModule: 'ig_text_feed_profile' }))
        .then((res) => {
          if (res?.ok) {
            item.isFollowing = typeof res.following === 'boolean' ? res.following : shouldFollow;
            lastReadingFp = '';
            renderParts(ctx, ['list', 'reading']);
          } else {
            item.isFollowing = prevFollowing;
            lastReadingFp = '';
            renderParts(ctx, ['list', 'reading']);
            if (res?.reason === TCO.ERR?.SESSION_EXPIRED) {
              ctx.toast?.(store.t?.()?.toasts?.sessionExpired || 'Session expired');
            }
          }
        })
        .catch(() => {
          item.isFollowing = prevFollowing;
          lastReadingFp = '';
          renderParts(ctx, ['list', 'reading']);
        })
        .finally(() => {
          followInFlight.delete(item.id);
        });
      return;
    }

    if (TCO.Extractor?.followSidebarEntry?.(item.id)) {
      setTimeout(() => TCO.Runtime?.resync?.(), 600);
    }
  }

  const SidebarViewModule = {
    id: 'sidebar',

    ingest(snap, ctx) {
      const store = ctx.store;
      let listDirty = false;
      let readingDirty = false;
      const sb = snap?.sidebar;
      if (!sb) return { listDirty, readingDirty };

      if (sb.trending?.length && safeStringify(sb.trending) !== safeStringify(store.sidebarTrending)) {
        store.sidebarTrending = sb.trending;
        listDirty = true;
        if (store.folder === 'trending') readingDirty = true;
      }
      if (sb.suggested?.length && safeStringify(sb.suggested) !== safeStringify(store.sidebarSuggested)) {
        store.sidebarSuggested = sb.suggested;
        listDirty = true;
        if (store.folder === 'suggested') readingDirty = true;
      }
      return { listDirty, readingDirty };
    },

    getStatusSummary(ctx) {
      const items = ctx.store.folder === 'trending'
        ? (ctx.store.sidebarTrending || [])
        : (ctx.store.sidebarSuggested || []);
      return {
        items: items.length,
        unread: 0,
        updating: false
      };
    },

    renderList(ctx, el) {
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;
      const desc = TCO.Nav.getFolder(store.folder);
      const title = TCO.Nav.getFolderLabel(desc, store);

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(title)}</span>
          </div>
          <div class="tco-list-tools">
            <button type="button" class="tco-icon-btn" data-act="sync" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>
          </div>
        `);
      }

      if (!scroll) return;
      const items = currentItems(store);
      if (!items.length) {
        TCO.Dom.setHtml(scroll, `<div class="tco-empty">${ls.emptySidebar}</div>`);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, items.map((it) => ({
        key: it.id,
        html: `
          <div class="tco-row ${it.id === store.selectedSidebarId ? 'selected' : ''}" data-act="select-side" data-side-id="${esc(it.id)}">
            <div class="tco-row-main">
              <div class="tco-row-top"><span class="tco-row-sender">${esc(it.kind === 'trending' ? it.title : it.username)}</span></div>
              <div class="tco-row-mid">
                <span class="tco-row-subject">${esc(it.kind === 'trending' ? it.summary : (it.displayName || it.username))}</span>
                <span class="tco-row-time">${esc(it.kind === 'trending' ? it.countLabel : (it.isFollowing ? ls.following : it.followersLabel))}</span>
              </div>
              ${it.bio ? `<div class="tco-row-preview">${esc(it.bio)}</div>` : ''}
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      const store = ctx.store;

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastReadingFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const rd = store.t().reading;
      const esc = TCO.escapeHtml;
      const lang = store.lang();
      const list = store.folder === 'trending' ? store.sidebarTrending : store.sidebarSuggested;
      const item = (list || []).find((i) => i.id === store.selectedSidebarId);
      const fp = item ? `side:${lang}:${safeStringify(item)}` : 'side:empty';

      if (lastReadingFp === fp && (item ? pane.querySelector('.tco-msg-card') : pane.classList.contains('empty'))) return;
      lastReadingFp = fp;
      ctx.videoMirror?.stop?.();

      if (!item) {
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      pane.classList.remove('empty');
      const isTopic = item.kind === 'trending';
      pane.innerHTML = `
        <div class="tco-card">
          <div class="tco-subject-bar"><div class="tco-subject-text">${esc(isTopic ? item.title : rd.suggestedSub(item.displayName || item.username))}</div></div>
          <div class="tco-reading-scroll">
            <div class="tco-msg-card">
              <div class="tco-sender-row">
                <div class="tco-sender-left">
                  <div class="tco-avatar" style="background:${isTopic ? '#0f548c' : item.avatarColor}">${esc(isTopic ? '#' : item.avatarLetter)}</div>
                  <div>
                    <div class="tco-sender-name-row">
                      <span class="tco-sender-name">${esc(isTopic ? rd.trendingSender : item.username)}</span>
                      ${isTopic ? '' : `<span class="tco-sender-email">&lt;${esc(item.username)}@threads.mail&gt;</span>`}
                    </div>
                  </div>
                </div>
              </div>
              <div class="tco-body-wrap">
                ${isTopic
                  ? `<p>${esc(item.summary)}</p><p style="color:var(--tco-ink-muted)">${esc(item.countLabel)}</p>`
                  : `<p><strong>${esc(item.displayName || item.username)}</strong> (@${esc(item.username)})</p>${item.bio ? `<p style="white-space:pre-line">${esc(item.bio)}</p>` : ''}${item.followersLabel ? `<p style="color:var(--tco-ink-muted)">${esc(item.followersLabel)}</p>` : ''}`}
                <div style="display:flex;gap:8px;margin-top:14px">
                  <button type="button" class="tco-btn" data-act="sidebar-open">${isTopic ? rd.loadRelated : rd.viewSenderMsgs}</button>
                  ${isTopic ? '' : `<button type="button" class="tco-btn" data-act="sidebar-follow">${item.isFollowing ? rd.followingCheck : rd.addContact}</button>`}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    },

    onKeydown(e, ctx) {
      if (e.key !== 'ArrowDown' && e.key !== 'j' && e.key !== 'ArrowUp' && e.key !== 'k') return false;
      const items = currentItems(ctx.store);
      if (!items.length) return false;
      e.preventDefault();
      const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
      const idx = items.findIndex((i) => i.id === ctx.store.selectedSidebarId);
      const next = idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + delta));
      ctx.store.selectedSidebarId = items[next].id;
      ctx.store.readingOverlay = null;
      renderParts(ctx, ['list', 'reading']);
      return true;
    },

    onLeave(ctx) {
      lastReadingFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-side'(ctx, el) {
        ctx.store.selectedSidebarId = el.dataset.sideId || null;
        ctx.store.readingOverlay = null;
        renderParts(ctx, ['list', 'reading']);
      },

      'sidebar-open'(ctx) {
        openSelectedSidebar(ctx);
      },

      'side-open'(ctx) {
        openSelectedSidebar(ctx);
      },

      'sidebar-follow'(ctx) {
        followSelectedSidebar(ctx);
      },

      'side-follow'(ctx) {
        followSelectedSidebar(ctx);
      },

      'close-reading'(ctx) {
        ctx.store.selectedSidebarId = null;
        lastReadingFp = '';
        renderParts(ctx, ['list', 'reading']);
      }
    }
  };

  TCO.ViewRegistry.register(SidebarViewModule);

  TCO.SidebarView = {
    module: SidebarViewModule,
    resetReadingCache() {
      lastReadingFp = '';
    }
  };
})();
