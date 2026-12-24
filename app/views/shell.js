(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);

  class MailboxView {
    constructor(config) {
      this.store = new TCO.Store(config);
      this.videoMirror = new TCO.VideoMirror({
        onToast: (msg) => this.toast(msg),
        getStrings: () => this.store.t()
      });
      this.navView = new TCO.NavView(this.store);
      this.chromeView = new TCO.ChromeView();

      this.root = null;
      this._pendingNav = null;

      this._onKeydown = this.handleKeydown.bind(this);
      this._onDocClick = this.handleDocClick.bind(this);
      this._onFocusIn = this.handleFocusIn.bind(this);
    }

    get feedOrder() {
      const ids = this.store.getFolderFeedIds(this.store.folder);
      if (ids.length) return ids;
      return Array.from(this.store.postsById.keys());
    }

    activeViewId() {
      return TCO.Nav.getActiveViewId(this.store);
    }

    activeView() {
      return TCO.ViewRegistry.get(this.activeViewId());
    }

    buildCtx() {
      return {
        store: this.store,
        root: this.root,
        videoMirror: this.videoMirror,
        listHead: this.root?.querySelector('#tco-list-head') || null,
        toast: (msg) => this.toast(msg),
        notifyStatus: (msg) => this.toast(msg),
        flashButton: (btn, label, opts) => TCO.Dom?.flashButtonState?.(btn, label, opts),
        restoreButton: (btn) => TCO.Dom?.restoreButtonState?.(btn),
        openMenu: (anchorEl, items) => this.openMenu(anchorEl, items),
        openLightbox: (images, idx) => this.openLightbox(images, idx),
        render: (parts) => this.render(parts),
        renderAll: () => this.renderAll()
      };
    }

    skeletonMarkup() {
      return `
        ${this.chromeView.titlebarMarkup()}
        <div id="tco-update-banner-slot"></div>
        <div class="tco-body">
          <nav class="tco-rail" id="tco-rail"></nav>
          <div class="tco-stage">
            <div class="tco-ribbon-host" id="tco-ribbon"></div>
            <div class="tco-panes">
              <aside class="tco-folder-pane" id="tco-folders"></aside>
              <section class="tco-list-pane">
                <div class="tco-list-head" id="tco-list-head"></div>
                <div class="tco-list-scroll" id="tco-list-scroll"></div>
              </section>
              <main class="tco-reading empty" id="tco-reading"></main>
            </div>
          </div>
        </div>
        <footer class="tco-statusbar" id="tco-status"></footer>
        <div id="tco-compose-dock"></div>
        <div id="tco-modal"></div>
        <div id="tco-forward-modal"></div>
        <div id="tco-menu-slot"></div>
        <div class="tco-toast" id="tco-toast"></div>
      `;
    }

    resolveTheme() {
      return String(this.store?.config?.theme || 'classic-mail').trim() || 'classic-mail';
    }

    syncColorScheme() {
      const resolved = TCO.resolveColorScheme?.(this.store?.config) || 'light';
      if (this.root) this.root.dataset.colorScheme = resolved;
      try {
        document.documentElement?.classList?.toggle?.('tco-dark', resolved === 'dark');
      } catch (_) {}
      return resolved;
    }

    syncLayoutAttrs() {
      if (!this.root) return;
      const viewId = this.activeViewId();
      const theme = this.resolveTheme();
      this.root.dataset.view = viewId;
      let modernPane = 'split';
      if (theme === 'modern-inbox' && viewId === 'feed') {
        const hasDetail = Boolean(this.store.selectedId && this.store.getPost(this.store.selectedId));
        modernPane = hasDetail ? 'reading' : 'list';
      }
      this.root.dataset.modernPane = modernPane;
    }

    syncInitialRoute() {
      const kind = TCO.Extractor?.getPageFeedKind?.() || '';
      if (kind === 'dm') {
        if (!TCO.isBetaActive?.(this.store.config)) return;
        this.store.rail = 'mail';
        this.store.folder = 'dm';
      } else if (FEED_KINDS.has(kind)) {
        this.store.rail = 'mail';
        this.store.folder = kind;
        this.store.setActiveFeedKey?.(kind, { silent: true });
      }
    }

    syncDmPolling() {
      const betaActive = Boolean(TCO.isBetaActive?.(this.store.config));
      if (betaActive) {
        TCO.DmAdapter?.startDmPolling?.(() => ({
          betaActive: Boolean(TCO.isBetaActive?.(this.store.config)),
          isDmView: this.activeViewId() === 'dm',
          activeThreadId: this.store.dmActiveThreadId || ''
        }));
      } else {
        TCO.DmAdapter?.stopDmPolling?.();
      }
      TCO.Runtime?.syncUnreadTabTitle?.();
    }

    mount() {
      if (this.root && document.contains(this.root)) return;
      this.syncInitialRoute();

      const el = document.createElement('div');
      el.id = 'tco-app-root';
      el.dataset.theme = this.resolveTheme();
      el.innerHTML = this.skeletonMarkup();
      document.body.appendChild(el);
      this.root = el;
      this.syncColorScheme();
      this.syncLayoutAttrs();

      this.wireEvents();
      document.removeEventListener('keydown', this._onKeydown, { capture: true });
      document.removeEventListener('click', this._onDocClick, { capture: true });
      document.removeEventListener('focusin', this._onFocusIn, { capture: true });
      document.addEventListener('keydown', this._onKeydown, { capture: true });
      document.addEventListener('click', this._onDocClick, { capture: true });
      document.addEventListener('focusin', this._onFocusIn, { capture: true });
      this.syncDmPolling();
      this.renderAll();
    }

    unmount() {
      const ctx = this.buildCtx();
      TCO.DmAdapter?.stopDmPolling?.();
      this.activeView()?.onLeave?.(ctx);
      this.videoMirror.stop();
      this.chromeView.dispose();
      TCO.FeedView?.closeShareMenu?.(ctx);
      TCO.FeedView?.closeForwardModal?.(ctx, true);
      TCO.FeedView?.clearComposeFiles?.();
      document.removeEventListener('keydown', this._onKeydown, { capture: true });
      document.removeEventListener('click', this._onDocClick, { capture: true });
      document.removeEventListener('focusin', this._onFocusIn, { capture: true });
      if (this.root) {
        this.root.remove();
        this.root = null;
      }
    }

    applyConfig(next) {
      this.store.applyConfig(next);
      const theme = this.resolveTheme();
      if (this.root) this.root.dataset.theme = theme;
      if (theme === 'modern-inbox' && !this.store.hasUserSelectedPost) {
        this.store.selectedId = null;
      }
      this.syncColorScheme();
      this.syncLayoutAttrs();
      if (!TCO.isBetaActive?.(this.store.config) && this.store.readingOverlay === 'compose') {
        this.store.readingOverlay = null;
      }
      this.syncDmPolling();
      TCO.FeedView?.resetReadingCache?.();
      TCO.DmView?.resetReadingCache?.();
      if (this.root) this.renderAll();
    }

    wireEvents() {
      if (!this.root) return;
      const searchEl = this.root.querySelector('.tco-search-input');
      const clearEl = this.root.querySelector('.tco-search-clear');
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          this.store.searchQuery = e.target.value.trim();
          if (clearEl) clearEl.style.display = this.store.searchQuery ? 'inline-block' : 'none';
          this.render(['list', 'status']);
        });
        searchEl.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (this.store.searchQuery || searchEl.value) {
              this.store.searchQuery = '';
              searchEl.value = '';
              if (clearEl) clearEl.style.display = 'none';
              this.render(['list', 'status']);
            }
            searchEl.blur?.();
          }
        });
      }

      this.root.addEventListener('click', (e) => {
        const target = e.target?.closest?.('[data-act]');
        if (!target) return;
        this.dispatchAction(target.dataset.act, target, e);
      });
    }

    handleDocClick(e) {
      if (this.chromeView.menu && !e.target.closest('#tco-menu-slot') && !e.target.closest('[data-dd]')) {
        this.chromeView.closeMenu(this.root?.querySelector('#tco-menu-slot'));
      }
      if (TCO.FeedView?.isShareMenuOpen?.() && !e.target?.closest?.('.tco-share-menu-wrap')) {
        TCO.FeedView.closeShareMenu(this.buildCtx());
      }
    }

    handleFocusIn(e) {
      if (!this.root || !document.contains(this.root)) return;
      if (!document.documentElement.classList.contains('tco-ready')) return;
      const target = e?.target;
      if (!target || target === document || target === window || target === document.body || target === document.documentElement) {
        return;
      }
      if (this.root.contains(target)) return;
      const isSending = Boolean(this.store?.composeSending || this.store?.dmSending);
      const isNativeEditor = Boolean(
        target.isContentEditable ||
        target.getAttribute?.('contenteditable') === 'true' ||
        target.getAttribute?.('role') === 'textbox'
      );
      if (isSending && isNativeEditor) return;
      try {
        target.blur?.();
      } catch (_) {}
    }

    handleKeydown(e) {
      if (!this.root) return;
      const modalSlot = this.root.querySelector('#tco-modal');
      const menuSlot = this.root.querySelector('#tco-menu-slot');

      if (e.key === 'Escape') {
        if (document.fullscreenElement) return;
        if (TCO.FeedView?.isForwardModalOpen?.()) {
          e.preventDefault();
          e.stopPropagation();
          TCO.FeedView.closeForwardModal(this.buildCtx());
          return;
        }
        if (TCO.FeedView?.isShareMenuOpen?.()) {
          e.preventDefault();
          e.stopPropagation();
          TCO.FeedView.closeShareMenu(this.buildCtx());
          return;
        }
        if (this.chromeView.lightbox || this.chromeView.helpOpen) {
          e.preventDefault();
          e.stopPropagation();
          this.chromeView.closeModal(this.store, modalSlot);
          return;
        }
        if (this.chromeView.menu) {
          e.preventDefault();
          e.stopPropagation();
          this.chromeView.closeMenu(menuSlot);
          return;
        }
        const activeEl = document.activeElement;
        const insideRoot = Boolean(activeEl && this.root.contains(activeEl));
        const tag = insideRoot ? activeEl?.tagName : '';
        const inField = insideRoot && (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          Boolean(activeEl?.isContentEditable || activeEl?.getAttribute?.('contenteditable') === 'true')
        );
        if (!inField && this.resolveTheme() === 'modern-inbox') {
          if (this.store.readingOverlay === 'compose') {
            e.preventDefault();
            e.stopPropagation();
            this.dispatchAction('close-compose', { dataset: {} }, e);
            return;
          }
          if (this.activeViewId() !== 'dm' && this.store.selectedId) {
            e.preventDefault();
            e.stopPropagation();
            this.dispatchAction('close-reading', { dataset: {} }, e);
            return;
          }
        }
        return;
      }

      if (TCO.FeedView?.isForwardModalOpen?.()) {
        return;
      }

      if (this.chromeView.lightbox) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.chromeView.stepLightbox(1, this.store, modalSlot);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.chromeView.stepLightbox(-1, this.store, modalSlot);
        }
        return;
      }

      const activeEl = document.activeElement;
      const insideRoot = Boolean(activeEl && this.root.contains(activeEl));
      const tag = insideRoot ? activeEl?.tagName : '';
      const inField = insideRoot && (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(activeEl?.isContentEditable || activeEl?.getAttribute?.('contenteditable') === 'true')
      );
      if (inField || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '/') {
        const searchEl = this.root.querySelector('.tco-search-input');
        if (searchEl) {
          e.preventDefault();
          e.stopPropagation();
          searchEl.focus?.();
          searchEl.select?.();
          return;
        }
      }

      if (activeEl && !insideRoot && activeEl !== document.body && activeEl !== document.documentElement) {
        const isSending = Boolean(this.store?.composeSending || this.store?.dmSending);
        if (!isSending) {
          try { activeEl.blur?.(); } catch (_) {}
        }
      }

      const betaActive = Boolean(TCO.isBetaActive?.(this.store.config));

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        e.stopPropagation();
        if (this.activeViewId() === 'dm') {
          TCO.ViewRegistry.findActionHandler('dm-refresh', 'dm')?.(this.buildCtx(), null, e);
        } else {
          TCO.FeedView?.triggerManualRefresh?.(this.buildCtx());
        }
        return;
      }

      if (!e.shiftKey && (e.key === 'r' || e.key === 'R')) {
        if (!betaActive) {
          e.preventDefault();
          e.stopPropagation();
          this.toast(this.store.t().betaDisabledNotice);
          return;
        }
        if (this.store.getSelectedPost()) {
          e.preventDefault();
          e.stopPropagation();
          this.dispatchAction('compose-reply', { dataset: { id: this.store.selectedId || '' } }, e);
          return;
        }
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopPropagation();
        if (!betaActive) {
          TCO.Runtime?.setEnabled?.(false);
          setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
          return;
        }
        this.dispatchAction('new-mail', { dataset: {} }, e);
        return;
      }

      if (this.activeView()?.onKeydown?.(e, this.buildCtx())) {
        e.stopPropagation();
      }
    }

    toast(msg) {
      this.chromeView.toast(msg, this.root?.querySelector('#tco-toast'));
    }

    notifyStatus(msg) {
      this.toast(msg);
    }

    openMenu(anchor, items) {
      this.chromeView.openMenu(anchor, items, this.root?.querySelector('#tco-menu-slot'));
    }

    openLightbox(images, index) {
      this.chromeView.openLightbox(images, index, this.store, this.root?.querySelector('#tco-modal'));
    }

    leaveActiveView() {
      const ctx = this.buildCtx();
      this.activeView()?.onLeave?.(ctx);
      this.videoMirror.stop();
    }

    scheduleResyncs(delays) {
      for (const ms of delays) {
        setTimeout(() => TCO.Runtime?.resync?.(), ms);
      }
    }

    navigateToFolder(folderId) {
      const desc = TCO.Nav.getFolder(folderId);
      if (!desc) return;
      TCO.FeedView?.closeShareMenu?.(this.buildCtx());

      const store = this.store;
      const betaActive = Boolean(TCO.isBetaActive?.(store.config));
      if (
        FEED_KINDS.has(desc.id) &&
        store.rail === 'mail' &&
        store.folder === desc.id &&
        !store.authorScope &&
        !store.topicScope &&
        !store.readingOverlay &&
        !(this.resolveTheme() === 'modern-inbox' && store.selectedId)
      ) {
        TCO.FeedView?.triggerManualRefresh?.(this.buildCtx());
        return;
      }
      if (desc.isOverlay === 'compose') {
        if (!betaActive) {
          this.toast(store.t().betaDisabledNotice);
          return;
        }
        this.videoMirror.stop();
        store.composeMode = 'new';
        store.composeTargetId = null;
        store.readingOverlay = 'compose';
        TCO.FeedView?.setComposeMinimized?.(false);
        this.render(['folders', 'reading', 'compose']);
        return;
      }

      TCO.FeedView?.saveFolderScroll?.(this.buildCtx());
      this.leaveActiveView();
      TCO.FeedView?.cancelReadTimer?.();
      store.clearUnlockedMedia?.();
      store.rail = 'mail';
      store.folder = desc.id;
      store.readingOverlay = null;
      store.authorScope = '';
      store.topicScope = null;
      store.openedDetailFromFeed = false;
      store.loadingReplyId = null;
      if (this.resolveTheme() === 'modern-inbox' && desc.id !== 'dm') {
        store.selectedId = null;
        store.hasUserSelectedPost = false;
        store.readingOverlay = null;
      }

      const gen = store.nextNavGen();

      if (desc.id === 'dm') {
        if (!betaActive) {
          this._pendingNav = null;
          store.dmBusy = false;
          this.renderAll();
          return;
        }
        const needInboxFetch = (store.getDmThreads?.() || []).length === 0 && typeof TCO.DmAdapter?.fetchDmInbox === 'function';
        const activeTid = store.dmActiveThreadId || store.dmChat?.threadId || '';
        this._pendingNav = { targetKind: 'dm', navGen: gen, until: Date.now() + 4000 };
        if (!TCO.Extractor?.isOnMessagesPage?.()) {
          store.dmBusy = needInboxFetch;
          this.renderAll();
          const syncNav = activeTid && typeof TCO.DmAdapter?.ensureNativeDmThread === 'function'
            ? TCO.DmAdapter.ensureNativeDmThread(activeTid)
            : (typeof TCO.DmAdapter?.ensureNativeDmPage === 'function'
              ? TCO.DmAdapter.ensureNativeDmPage()
              : Promise.resolve(Boolean(TCO.Extractor?.navigateMessages?.())));
          Promise.resolve(syncNav)
            .then((ok) => {
              if (ok && store.navGen === gen) TCO.Runtime?.resync?.();
            })
            .catch(() => {});
          this.scheduleResyncs([450, 1200, 2400]);
        } else {
          store.dmBusy = needInboxFetch;
          this._pendingNav = null;
          if (activeTid && TCO.DmAdapter?.getDmThreadId?.() !== activeTid) {
            Promise.resolve(TCO.DmAdapter?.ensureNativeDmThread?.(activeTid))
              .then((ok) => {
                if (ok && store.navGen === gen) TCO.Runtime?.resync?.();
              })
              .catch(() => {});
          }
          TCO.Runtime?.resync?.();
          this.renderAll();
        }
        if (needInboxFetch) {
          Promise.resolve(TCO.DmAdapter.fetchDmInbox())
            .catch(() => {})
            .finally(() => {
              store.dmBusy = false;
              this.render(['rail', 'folders', 'list', 'reading', 'status']);
            });
        }
        return;
      }

      if (desc.feedKind && FEED_KINDS.has(desc.feedKind)) {
        const currentKind = TCO.Extractor?.getPageFeedKind?.() || '';
        const hasCached = (store.getFeedPosts?.(desc.feedKind) || []).length > 0;
        TCO.FeedView?.resetReadingCache?.();
        store.setActiveFeedKey?.(desc.feedKind);
        if (currentKind !== desc.feedKind) {
          this._pendingNav = { targetKind: desc.feedKind, navGen: gen, until: Date.now() + 4000 };
          store.loadingMore = !hasCached;
          this.renderAll();
          TCO.Extractor?.navigateFeed?.(desc.feedKind);
          this.scheduleResyncs([450, 1200, 2400]);
          setTimeout(() => {
            if (store.navGen === gen && store.loadingMore) {
              store.loadingMore = false;
              this.render(['list', 'status']);
            }
          }, 2600);
        } else {
          this._pendingNav = null;
          store.loadingMore = false;
          TCO.Runtime?.resync?.();
          this.renderAll();
        }
        return;
      }

      // Local mailbox filter or sidebar folder (attachments, priority, trending, suggested, sent, deleted)
      if (TCO.Extractor?.isOnMessagesPage?.()) {
        // Leave DM cleanly while preserving the user's chosen target folder
        const homeKind = 'for_you';
        store.setActiveFeedKey?.(homeKind, { silent: true });
        this._pendingNav = { targetKind: homeKind, preserveFolder: desc.id, navGen: gen, until: Date.now() + 4000 };
        this.renderAll();
        TCO.Extractor?.navigateFeed?.(homeKind);
        this.scheduleResyncs([450, 1200, 2400]);
        return;
      }

      this._pendingNav = null;
      this.renderAll();
    }

    ingestSnapshot(snap) {
      if (!snap || snap.pageType === 'detail-loading') return;
      const store = this.store;
      const ctx = this.buildCtx();

      if (this._pendingNav) {
        const p = this._pendingNav;
        if (Date.now() > p.until || p.navGen !== store.navGen) {
          this._pendingNav = null;
        } else {
          const snapKind = snap.pageType === 'dm' ? 'dm' : (snap.feedKind || '');
          if (p.targetKind === 'dm' && snap.pageType !== 'dm') return;
          if (p.targetKind !== 'dm' && snap.pageType === 'dm') return;
          if (
            p.targetKind !== 'dm' &&
            snap.pageType === 'feed' &&
            snapKind &&
            snapKind !== 'other' &&
            snapKind !== p.targetKind
          ) {
            return;
          }
          this._pendingNav = null;
        }
      }

      if (snap.pageType === 'dm') {
        if (!TCO.isBetaActive?.(store.config)) return;
        const dmView = TCO.ViewRegistry.get('dm');
        let res = { listDirty: false, readingDirty: false };
        try {
          res = dmView?.ingest?.(snap, ctx) || res;
        } catch (err) {
          console.warn('[TCO] ingestSnapshot error:', err);
        }
        store.lastPageType = snap.pageType;

        let listDirty = Boolean(res.listDirty);
        let readingDirty = Boolean(res.readingDirty);

        if (store.folder !== 'dm') {
          store.rail = 'mail';
          store.folder = 'dm';
          store.readingOverlay = null;
          listDirty = true;
          readingDirty = true;
        }

        if (this.root) {
          const dirty = [];
          if (listDirty) dirty.push('rail', 'folders', 'list', 'ribbon', 'status');
          if (readingDirty) dirty.push('reading');
          if (dirty.length) this.render(dirty);
        }
        return;
      }

      const feedView = TCO.ViewRegistry.get('feed');
      const sidebarView = TCO.ViewRegistry.get('sidebar');
      let feedRes = { listDirty: false, readingDirty: false };
      let sideRes = { listDirty: false, readingDirty: false };
      try {
        feedRes = feedView?.ingest?.(snap, ctx) || feedRes;
        sideRes = sidebarView?.ingest?.(snap, ctx) || sideRes;
      } catch (err) {
        console.warn('[TCO] ingestSnapshot error:', err);
      }
      store.lastPageType = snap.pageType;

      const activeId = this.activeViewId();
      const listDirty = Boolean(feedRes.listDirty || sideRes.listDirty);
      const readingDirty = Boolean(
        feedRes.readingDirty ||
        (sideRes.readingDirty && activeId === 'sidebar')
      );

      if (this.root) {
        const dirty = [];
        if (listDirty) dirty.push('folders', 'list', 'ribbon', 'status');
        if (readingDirty) dirty.push('reading');
        if (dirty.length) this.render(dirty);
      }
    }

    dispatchAction(act, el, e) {
      const store = this.store;
      const tr = store.t();
      const ctx = this.buildCtx();
      const modalSlot = this.root?.querySelector('#tco-modal');
      const betaActive = Boolean(TCO.isBetaActive?.(store.config));

      switch (act) {
        case 'rail': {
          const target = el.dataset.rail;
          if (target === 'apps') {
            this.openMenu(el, [
              { label: tr.menus.switchNative, run: () => TCO.Runtime?.setEnabled?.(false) },
              { label: tr.menus.shortcuts, run: () => this.chromeView.openHelp(store, modalSlot) }
            ]);
            return;
          }
          if (target === 'dm') {
            this.navigateToFolder('dm');
            return;
          }
          if (target === 'mail') {
            if (store.folder === 'dm') {
              const nextFeed = FEED_KINDS.has(store.activeFeedKind) ? store.activeFeedKind : 'for_you';
              this.navigateToFolder(nextFeed);
              return;
            }
            this.leaveActiveView();
            store.clearUnlockedMedia?.();
            store.rail = 'mail';
            store.readingOverlay = null;
            store.authorScope = '';
            if (TCO.Extractor?.isOnMessagesPage?.()) {
              this.navigateToFolder(store.folder || 'for_you');
              return;
            }
            this.renderAll();
            return;
          }
          if (target === 'contacts' || target === 'todo') {
            this.leaveActiveView();
            store.clearUnlockedMedia?.();
            store.rail = target;
            store.readingOverlay = null;
            this.renderAll();
            return;
          }
          return;
        }

        case 'folder':
          this.navigateToFolder(el.dataset.folder);
          return;

        case 'toggle-section':
          store.toggleSection(el.dataset.section);
          this.render(['folders']);
          return;

        case 'toggle-folders':
          store.folderCollapsed = !store.folderCollapsed;
          this.render(['folders']);
          return;

        case 'toggle-ribbon':
          store.ribbonCollapsed = !store.ribbonCollapsed;
          this.render(['ribbon']);
          return;

        case 'ribbon-tab':
          store.activeRibbonTab = el.dataset.tab || 'home';
          this.render(['ribbon']);
          return;

        case 'compose-reply': {
          if (!betaActive) {
            this.toast(tr.betaDisabledNotice);
            return;
          }
          const targetId = el.dataset.id || store.selectedId || store.detailPost?.id || '';
          const target = store.findPostById?.(targetId) || store.getSelectedPost();
          if (!target) {
            this.toast(tr.toasts.selectPostFirst);
            return;
          }
          this.videoMirror.stop();
          store.composeMode = 'reply';
          store.composeTargetId = target.id;
          store.readingOverlay = 'compose';
          TCO.FeedView?.setComposeMinimized?.(false);
          this.render(['folders', 'reading', 'compose']);
          return;
        }

        case 'new-mail':
          if (!betaActive) {
            TCO.Runtime?.setEnabled?.(false);
            setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
            return;
          }
          this.videoMirror.stop();
          store.composeMode = 'new';
          store.composeTargetId = null;
          store.readingOverlay = 'compose';
          TCO.FeedView?.setComposeMinimized?.(false);
          this.render(['folders', 'reading', 'compose']);
          return;

        case 'toggle-compose-min':
          TCO.FeedView?.toggleComposeMinimized?.(ctx);
          return;

        case 'discard-compose': {
          TCO.FeedView?.clearComposeFiles?.();
          const draftKey = store.composeMode === 'reply' && store.composeTargetId
            ? `reply:${store.composeTargetId}`
            : 'new';
          store.composeDraftByKey?.delete?.(draftKey);
          store.composeMode = 'new';
          store.composeTargetId = null;
          store.composeSending = false;
          store.readingOverlay = null;
          TCO.FeedView?.setComposeMinimized?.(false);
          if (this.resolveTheme() === 'modern-inbox') {
            this.render(['folders', 'compose']);
          } else {
            TCO.FeedView?.resetReadingCache?.();
            this.render(['folders', 'reading', 'compose']);
          }
          return;
        }

        case 'close-compose':
          store.readingOverlay = null;
          TCO.FeedView?.setComposeMinimized?.(false);
          if (this.resolveTheme() === 'modern-inbox') {
            this.render(['folders', 'compose']);
          } else {
            TCO.FeedView?.resetReadingCache?.();
            this.render(['folders', 'reading', 'compose']);
          }
          return;

        case 'send-compose':
          if (!betaActive) {
            this.toast(tr.betaDisabledNotice);
            return;
          }
          TCO.FeedView?.submitCompose?.(ctx);
          return;

        case 'attach-compose-img':
          this.root?.querySelector('#tco-compose-file-input')?.click();
          return;

        case 'remove-compose-img':
          TCO.FeedView?.removeComposeFile?.(el.dataset.imgId, ctx);
          return;

        case 'new-mail-menu':
          if (!betaActive) {
            TCO.Runtime?.setEnabled?.(false);
            setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
            return;
          }
          this.openMenu(el, [
            {
              label: tr.menus.newDraft,
              run: () => {
                this.videoMirror.stop();
                store.composeMode = 'new';
                store.composeTargetId = null;
                store.readingOverlay = 'compose';
                TCO.FeedView?.setComposeMinimized?.(false);
                this.render(['folders', 'reading', 'compose']);
              }
            },
            {
              label: tr.menus.nativeCompose,
              run: () => {
                TCO.Runtime?.setEnabled?.(false);
                setTimeout(() => TCO.Extractor?.openNativeComposer?.(), 200);
              }
            }
          ]);
          return;

        case 'home':
          store.activeRibbonTab = 'home';
          if (this.resolveTheme() === 'modern-inbox') {
            store.selectedId = null;
            store.hasUserSelectedPost = false;
            store.readingOverlay = null;
          }
          if (store.folder === 'for_you' && store.rail === 'mail' && TCO.Extractor?.getPageFeedKind?.() === 'for_you') {
            store.readingOverlay = null;
            store.authorScope = '';
            store.topicScope = null;
            this.renderAll();
          } else {
            this.navigateToFolder('for_you');
          }
          return;

        case 'sync': {
          if (this.activeViewId() === 'dm') {
            TCO.ViewRegistry.findActionHandler('dm-refresh', 'dm')?.(ctx, el, e);
            return;
          }
          TCO.FeedView?.triggerManualRefresh?.(ctx);
          return;
        }

        case 'disable-mode':
          TCO.Runtime?.setEnabled?.(false);
          return;

        case 'focus-search': {
          const inp = this.root?.querySelector('.tco-search-input');
          if (inp) { inp.focus(); inp.select(); }
          return;
        }

        case 'clear-search': {
          store.searchQuery = '';
          const inp = this.root?.querySelector('.tco-search-input');
          if (inp) inp.value = '';
          if (el) el.style.display = 'none';
          this.render(['list', 'status']);
          return;
        }

        case 'menu-file':
          this.openMenu(el, [
            { label: tr.menus.syncAll, run: () => { TCO.Runtime?.resync?.(); this.toast(tr.toasts.synced); } },
            { label: tr.menus.loadMore, run: () => TCO.FeedView?.pullMoreFeed?.(ctx) },
            { label: tr.menus.switchNative, run: () => TCO.Runtime?.setEnabled?.(false) }
          ]);
          return;

        case 'menu-view': {
          const curScheme = store.config.colorScheme === 'dark' ? 'dark' : 'light';
          const viewItems = [
            {
              label: `${store.config.blurMedia ? '✓ ' : ''}${tr.menus.optBlur}`,
              run: () => TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia)
            },
            {
              label: `${store.config.hoverPeek ? '✓ ' : ''}${tr.menus.optPeek}`,
              run: () => TCO.Runtime?.setOption?.('hoverPeek', !store.config.hoverPeek)
            },
            {
              label: `${store.config.blankReadingOnStart !== false ? '✓ ' : ''}${tr.menus.optBlankStart}`,
              run: () => TCO.Runtime?.setOption?.('blankReadingOnStart', !(store.config.blankReadingOnStart !== false))
            },
            {
              label: `${store.config.enableBetaFeatures ? '✓ ' : ''}${tr.menus.optBeta} [${tr.betaBadge}]`,
              run: () => TCO.Runtime?.setOption?.('enableBetaFeatures', !store.config.enableBetaFeatures)
            },
            {
              label: `${store.folderCollapsed ? '' : '✓ '}${tr.menus.optFolders}`,
              run: () => {
                store.folderCollapsed = !store.folderCollapsed;
                this.render(['folders']);
              }
            },
            { divider: true },
            {
              label: `${this.resolveTheme() === 'classic-mail' ? '✓ ' : ''}${tr.menus.themeClassic}`,
              run: () => TCO.Runtime?.setOption?.('theme', 'classic-mail')
            },
            {
              label: `${this.resolveTheme() === 'modern-inbox' ? '✓ ' : ''}${tr.menus.themeModern}`,
              run: () => TCO.Runtime?.setOption?.('theme', 'modern-inbox')
            },
            { divider: true },
            {
              label: `${curScheme === 'light' ? '✓ ' : ''}${tr.menus.schemeLight}`,
              run: () => TCO.Runtime?.setOption?.('colorScheme', 'light')
            },
            {
              label: `${curScheme === 'dark' ? '✓ ' : ''}${tr.menus.schemeDark}`,
              run: () => TCO.Runtime?.setOption?.('colorScheme', 'dark')
            }
          ];
          this.openMenu(el, viewItems);
          return;
        }

        case 'toggle-beta': {
          const nextBeta = !store.config.enableBetaFeatures;
          if (!nextBeta && store.readingOverlay === 'compose') {
            store.readingOverlay = null;
          }
          TCO.Runtime?.setOption?.('enableBetaFeatures', nextBeta);
          return;
        }

        case 'enable-beta':
          TCO.Runtime?.setOption?.('enableBetaFeatures', true);
          if (store.folder === 'dm') {
            this.navigateToFolder('dm');
          }
          return;

        case 'quick-steps':
          this.openMenu(el, [
            { label: tr.menus.qsSync, run: () => TCO.FeedView?.pullMoreFeed?.(ctx) },
            { label: tr.menus.qsBlur, run: () => TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia) },
            { label: tr.menus.qsDisable, run: () => TCO.Runtime?.setEnabled?.(false) }
          ]);
          return;

        case 'toggle-blur':
          TCO.Runtime?.setOption?.('blurMedia', !store.config.blurMedia);
          return;

        case 'toggle-peek':
          TCO.Runtime?.setOption?.('hoverPeek', !store.config.hoverPeek);
          return;

        case 'apply-update':
          TCO.Runtime?.applyPendingUpdate?.();
          return;

        case 'refresh-tab':
          try { location.reload(); } catch (_) {}
          return;

        case 'dismiss-update-banner':
          TCO.Runtime?.dismissUpdateBanner?.();
          return;

        case 'menu-help':
        case 'help':
          this.chromeView.openHelp(store, modalSlot);
          return;

        case 'lb-prev':
        case 'lightbox-prev':
          e?.stopPropagation?.();
          this.chromeView.stepLightbox(-1, store, modalSlot);
          return;

        case 'lb-next':
        case 'lightbox-next':
          e?.stopPropagation?.();
          this.chromeView.stepLightbox(1, store, modalSlot);
          return;

        case 'close-modal':
        case 'lightbox-close':
          if (el?.classList?.contains('tco-backdrop') && e?.target !== el) return;
          this.chromeView.closeModal(store, modalSlot);
          return;

        case 'close-reading':
          if (store.readingOverlay === 'compose') {
            store.readingOverlay = null;
            TCO.FeedView?.setComposeMinimized?.(false);
            if (this.resolveTheme() === 'modern-inbox') {
              this.render(['folders', 'compose']);
            } else {
              TCO.FeedView?.resetReadingCache?.();
              this.render(['folders', 'reading', 'compose']);
            }
            return;
          }
          break;
      }

      const handler = TCO.ViewRegistry.findActionHandler(act, this.activeViewId());
      if (handler) {
        handler(ctx, el, e);
      }
    }

    render(parts) {
      if (!this.root) return;
      if (!parts || parts === 'all') {
        this.renderAll();
        return;
      }

      const set = new Set(Array.isArray(parts) ? parts : [parts]);
      this.syncLayoutAttrs();
      const ctx = this.buildCtx();
      const view = this.activeView();

      if (set.has('titlebar')) {
        this.chromeView.updateTitlebar(this.store, this.root);
      }
      if (set.has('updateBanner')) {
        this.chromeView.renderUpdateBanner?.(this.store, this.root.querySelector('#tco-update-banner-slot'));
      }
      if (set.has('rail')) {
        this.navView.renderRail(this.root.querySelector('#tco-rail'), this.store);
      }
      if (set.has('ribbon')) {
        this.chromeView.renderRibbon(this.store, this.root.querySelector('#tco-ribbon'));
      }
      if (set.has('folders')) {
        this.navView.renderFolders(this.root.querySelector('#tco-folders'), this.store);
      }
      if (set.has('list')) {
        view?.renderList?.(ctx, this.root.querySelector('.tco-list-pane'));
      }
      if (set.has('reading')) {
        view?.renderReading?.(ctx, this.root.querySelector('#tco-reading'));
      }
      if (set.has('reading') || set.has('compose')) {
        TCO.FeedView?.renderComposeDock?.(ctx, this.root.querySelector('#tco-compose-dock'));
      }
      if (set.has('status') || set.has('folders') || set.has('list')) {
        this.chromeView.renderStatus(this.store, view, ctx, this.root.querySelector('#tco-status'));
      }
      if (set.has('modal')) {
        this.chromeView.renderModal(this.store, this.root.querySelector('#tco-modal'));
      }
      if (set.has('menu')) {
        this.chromeView.renderMenu(this.root.querySelector('#tco-menu-slot'));
      }
      if (set.has('rail') || set.has('folders') || set.has('list')) {
        TCO.DmAdapter?.pokeDmPolling?.();
      }
      if (set.has('folders') || set.has('list') || set.has('status') || set.has('titlebar') || set.has('rail')) {
        TCO.Runtime?.syncUnreadTabTitle?.();
      }
    }

    renderAll() {
      if (!this.root) return;
      TCO.FeedView?.resetReadingCache?.();
      TCO.DmView?.resetReadingCache?.();
      this.render(['titlebar', 'updateBanner', 'rail', 'ribbon', 'folders', 'list', 'reading', 'compose', 'status', 'modal', 'menu']);
    }
  }

  TCO.MailboxView = MailboxView;
})();
