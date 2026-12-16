(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  let lastContactFp = '';
  const contactSliceStores = new WeakSet();
  let contactSliceCtx = null;
  let contactFlushTimer = null;

  function clearContactFlush() {
    if (contactFlushTimer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(contactFlushTimer);
      else clearTimeout(contactFlushTimer);
      contactFlushTimer = null;
    }
  }

  function ensureContactsSubscription(ctx) {
    if (!ctx?.store || typeof ctx.store.subscribe !== 'function') return;
    contactSliceCtx = ctx;
    if (contactSliceStores.has(ctx.store)) return;
    contactSliceStores.add(ctx.store);
    const onSlice = (store) => {
      if (contactFlushTimer !== null) return;
      const runFlush = () => {
        contactFlushTimer = null;
        const activeCtx = contactSliceCtx;
        if (!activeCtx?.root || !document.contains(activeCtx.root)) return;
        if (TCO.Nav?.getActiveViewId?.(store) !== 'contacts') return;
        renderParts(activeCtx, ['list', 'reading', 'status']);
      };
      if (typeof requestAnimationFrame === 'function') {
        contactFlushTimer = requestAnimationFrame(runFlush);
      } else {
        contactFlushTimer = setTimeout(runFlush, 16);
      }
    };
    ctx.store.subscribe('contacts', onSlice);
    ctx.store.subscribe('feed', onSlice);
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

  function buildContacts(store) {
    const map = new Map();
    const users = store.entities?.users || {};
    for (const [uname, u] of Object.entries(users)) {
      if (!uname || !u) continue;
      map.set(uname, {
        username: uname,
        fullName: u.fullName || '',
        email: u.email || `${uname}@threads.mail`,
        avatarUrl: u.avatarUrl || '',
        avatarColor: u.avatarColor || TCO.hashColor(uname),
        avatarLetter: u.avatarLetter || (uname[0] || 'U').toUpperCase(),
        count: 0,
        posts: []
      });
    }

    for (const p of store.getAllCachedPosts()) {
      if (!p || store.deletedIds.has(p.id)) continue;
      const username = p.author?.username;
      if (!username) continue;
      let entry = map.get(username);
      if (!entry) {
        entry = {
          username,
          fullName: users[username]?.fullName || '',
          email: p.author.email || `${username}@threads.mail`,
          avatarUrl: p.author.avatarUrl || users[username]?.avatarUrl || '',
          avatarColor: p.author.avatarColor || TCO.hashColor(username),
          avatarLetter: p.author.avatarLetter || (username[0] || 'U').toUpperCase(),
          count: 0,
          posts: []
        };
        map.set(username, entry);
      }
      entry.count += 1;
      entry.posts.push(p);
    }

    let entries = Array.from(map.values()).filter((c) => c.count > 0 || c.fullName || c.avatarUrl);
    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      entries = entries.filter((c) => `${c.username} ${c.fullName} ${c.email}`.toLowerCase().includes(q));
    }
    entries.sort((a, b) => (b.count - a.count) || a.username.localeCompare(b.username));
    return entries;
  }

  const ContactsViewModule = {
    id: 'contacts',

    getStatusSummary(ctx) {
      const list = buildContacts(ctx.store);
      return {
        items: list.length,
        unread: 0,
        updating: false
      };
    },

    renderList(ctx, el) {
      ensureContactsSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      const ls = tr.list;
      const esc = TCO.escapeHtml;

      if (head) {
        TCO.Dom.setHtml(head, `
          <div class="tco-list-title-row">
            <span class="tco-list-title">${esc(tr.folders.contacts)}</span>
          </div>
          <div class="tco-list-tools">
            <button type="button" class="tco-icon-btn" data-act="sync" title="${esc(ls.syncBtn)}">${TCO.Icons.get('refresh')}</button>
          </div>
        `);
      }

      if (!scroll) return;
      const entries = buildContacts(store);
      if (!entries.length) {
        TCO.Dom.setHtml(scroll, `<div class="tco-empty">${ls.emptyContacts}</div>`);
        return;
      }

      TCO.Dom.patchKeyedChildren(scroll, entries.map((c) => ({
        key: `contact:${c.username}`,
        html: `
          <div class="tco-row ${c.username === store.selectedContactHandle ? 'selected' : ''}" data-act="select-contact" data-author="${esc(c.username)}">
            <div class="tco-avatar sm" style="background:${c.avatarColor}">${esc(c.avatarLetter)}</div>
            <div class="tco-row-main">
              <div class="tco-row-top">
                <span class="tco-row-sender">${esc(c.username)}</span>
                <span class="tco-row-time">${c.count} ${ls.msgsUnit}</span>
              </div>
              <div class="tco-row-preview">${esc(c.email)}</div>
            </div>
          </div>
        `
      })));
    },

    renderReading(ctx, pane) {
      if (!pane) return;
      ensureContactsSubscription(ctx);
      const store = ctx.store;

      if (store.readingOverlay === 'compose' && TCO.FeedView?.renderCompose) {
        lastContactFp = '';
        TCO.FeedView.renderCompose(ctx, pane);
        return;
      }

      const handle = store.selectedContactHandle;
      const entry = handle ? buildContacts(store).find((c) => c.username === handle) : null;
      const lang = store.lang();
      const fp = entry ? `contact:${lang}:${entry.username}:${entry.count}` : 'contact:empty';

      if (lastContactFp === fp && (entry ? pane.querySelector('.tco-msg-card') : pane.classList.contains('empty'))) return;
      lastContactFp = fp;
      ctx.videoMirror?.stop?.();

      if (!entry) {
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      const tr = store.t();
      const rd = tr.reading;
      const ls = tr.list;
      const esc = TCO.escapeHtml;

      const recentHtml = entry.posts.slice(0, 12).map((p) => {
        const subj = TCO.deriveSubject(p, store.config);
        const ts = TCO.formatTimestamp(p.timestamp, lang, p.rawTime);
        return `
          <div class="tco-row" data-act="open-contact-post" data-id="${esc(p.id)}" style="border-radius:4px;margin-top:4px">
            <div class="tco-row-chev">${TCO.Icons.get('chevRight')}</div>
            <div class="tco-row-main">
              <div class="tco-row-mid">
                <span class="tco-row-subject">${esc(subj)}</span>
                <span class="tco-row-time">${esc(ts.short)}</span>
              </div>
              <div class="tco-row-preview">${esc(TCO.derivePreview(p, lang))}</div>
            </div>
          </div>
        `;
      }).join('');

      pane.classList.remove('empty');
      pane.innerHTML = `
        <div class="tco-card">
          <div class="tco-subject-bar">
            <div class="tco-subject-line" style="justify-content:space-between">
              <span class="tco-subject-text">${esc(entry.username)}</span>
              <button type="button" class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${TCO.Icons.get('close')}</button>
            </div>
          </div>
          <div class="tco-reading-scroll">
            <div class="tco-msg-card">
              <div class="tco-sender-row">
                <div class="tco-sender-left">
                  <div class="tco-avatar" style="background:${entry.avatarColor}">${esc(entry.avatarLetter)}</div>
                  <div>
                    <div class="tco-sender-name-row">
                      <span class="tco-sender-name">${esc(entry.username)}</span>
                      <span class="tco-sender-email">&lt;${esc(entry.email)}&gt;</span>
                    </div>
                    <div class="tco-recipient-line"><span>${entry.count} ${ls.msgsUnit}</span></div>
                  </div>
                </div>
                <div class="tco-sender-right">
                  <button type="button" class="tco-btn" data-act="filter-author" data-author="${esc(entry.username)}">${rd.viewSenderMsgs}</button>
                </div>
              </div>
              <div class="tco-body-wrap">
                ${recentHtml}
              </div>
            </div>
          </div>
        </div>
      `;
    },

    onKeydown(e, ctx) {
      if (e.key !== 'ArrowDown' && e.key !== 'j' && e.key !== 'ArrowUp' && e.key !== 'k') return false;
      const list = buildContacts(ctx.store);
      if (!list.length) return false;
      e.preventDefault();
      const delta = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1;
      const idx = list.findIndex((c) => c.username === ctx.store.selectedContactHandle);
      const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      ctx.store.selectedContactHandle = list[next].username;
      ctx.store.readingOverlay = null;
      renderParts(ctx, ['list', 'reading']);
      return true;
    },

    onLeave(ctx) {
      clearContactFlush();
      lastContactFp = '';
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-contact'(ctx, el) {
        const handle = el.dataset.author || null;
        ctx.store.selectedContactHandle = handle;
        ctx.store.readingOverlay = null;
        renderParts(ctx, ['list', 'reading']);
      },

      'open-contact-post'(ctx, el) {
        const id = el.dataset.id;
        if (!id) return;
        const store = ctx.store;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.authorScope = '';
        store.readingOverlay = null;
        store.selectedId = id;
        store.readIds.add(id);
        lastContactFp = '';
        renderParts(ctx, 'all');
      },

      'filter-author'(ctx, el) {
        const store = ctx.store;
        const u = el.dataset.author || '';
        store.authorScope = u;
        store.rail = 'mail';
        if (TCO.Nav.getFolder(store.folder)?.viewType !== 'feed') {
          store.folder = 'for_you';
        }
        store.readingOverlay = null;
        lastContactFp = '';
        renderParts(ctx, 'all');
      },

      'close-reading'(ctx) {
        ctx.store.selectedContactHandle = null;
        lastContactFp = '';
        renderParts(ctx, ['list', 'reading']);
      }
    }
  };

  const TodoViewModule = {
    id: 'todo',

    getStatusSummary(ctx) {
      const posts = TCO.Nav.getVisiblePosts(ctx.store, 'todo', { ignoreUiFilters: true });
      const unread = posts.filter((p) => !ctx.store.readIds.has(p.id)).length;
      return {
        items: posts.length,
        unread,
        updating: false
      };
    },

    renderList(ctx, el) {
      ensureContactsSubscription(ctx);
      const store = ctx.store;
      const { head, scroll } = resolveListNodes(ctx, el);
      const tr = store.t();
      TCO.FeedView?.renderListHeader?.(ctx, head, {
        title: tr.folders.flagged,
        hideTabs: true
      });
      const posts = TCO.Nav.getVisiblePosts(store, 'todo');
      TCO.FeedView?.renderPostList?.(ctx, scroll, posts, { allowLoadMore: false });
    },

    renderReading(ctx, pane) {
      TCO.FeedView?.renderPostReading?.(ctx, pane);
    },

    onKeydown(e, ctx) {
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        TCO.FeedView?.stepSelection?.(ctx, 1, 'todo');
        return true;
      }
      if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        TCO.FeedView?.stepSelection?.(ctx, -1, 'todo');
        return true;
      }
      return TCO.FeedView?.module?.onKeydown?.(e, ctx) || false;
    },

    onLeave(ctx) {
      TCO.FeedView?.resetReadingCache?.();
      ctx.videoMirror?.stop?.();
    },

    actions: {
      'select-mail'(ctx, el) {
        TCO.FeedView?.selectPost?.(ctx, el.dataset.id, { keepRail: true });
      },

      'close-reading'(ctx) {
        ctx.store.selectedId = null;
        TCO.FeedView?.resetReadingCache?.();
        renderParts(ctx, ['ribbon', 'list', 'reading', 'status']);
      }
    }
  };

  TCO.ViewRegistry.register(ContactsViewModule);
  TCO.ViewRegistry.register(TodoViewModule);

  TCO.ContactsView = {
    contacts: ContactsViewModule,
    todo: TodoViewModule,
    resetReadingCache() {
      lastContactFp = '';
    }
  };
})();
