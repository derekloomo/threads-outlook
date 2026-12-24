(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  class ChromeView {
    constructor() {
      this.menu = null;
      this.lightbox = null;
      this.helpOpen = false;
      this.toastTimer = null;
    }

    titlebarMarkup() {
      const I = TCO.Icons;
      return `
        <header class="tco-titlebar">
          <div class="tco-qat">
            <button type="button" class="tco-modern-only tco-modern-icon-btn tco-modern-menu-btn" data-act="toggle-folders" title="Collapse / Expand Folder Pane"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg></button>
            <button class="tco-app-badge" data-act="home" title="Working with Threads"><span class="tco-classic-only">${I.get('app')}</span><span class="tco-modern-only">${I.get('modernApp')}</span></button>
            <span class="tco-modern-only tco-modern-brand">Mail</span>
            <button class="tco-qat-btn" data-act="sync" title="Send/Receive All Folders">${I.get('sync')}</button>
            <button class="tco-qat-btn" data-act="compose-reply" title="Reply">${I.get('qatReply')}</button>
            <button class="tco-qat-btn narrow" data-act="menu-view" data-dd="1" title="Customize Quick Access Toolbar">${I.get('qatMore')}</button>
          </div>
          <div class="tco-search-slot">
            <div class="tco-search-box">
              ${I.get('search')}
              <input class="tco-search-input" type="text" placeholder="Search" />
              <button class="tco-search-clear" data-act="clear-search" style="display:none">✕</button>
            </div>
          </div>
          <div class="tco-win-controls">
            <button class="tco-modern-only tco-modern-icon-btn" data-act="menu-view" data-dd="1" title="View">${I.get('filter')}</button>
            <button class="tco-modern-only tco-modern-icon-btn" data-act="menu-help" title="Help">${I.get('info')}</button>
            <button type="button" class="tco-modern-only tco-modern-icon-btn" data-act="disable-mode" title="Return to Original Threads">${I.get('winClose')}</button>
            <button class="tco-profile-btn" id="tco-profile" data-act="menu-file" data-dd="1">C</button>
            <button class="tco-win-btn" data-act="toggle-folders" title="Collapse / Expand Folder Pane">${I.get('winMin')}</button>
            <button class="tco-win-btn" data-act="toggle-ribbon" title="Collapse / Expand Ribbon">${I.get('winMax')}</button>
            <button class="tco-win-btn close" data-act="disable-mode" title="Return to Original Threads">${I.get('winClose')}</button>
          </div>
        </header>
      `;
    }

    updateTitlebar(store, root) {
      if (!root || !store) return;
      const tr = store.t();
      const inp = root.querySelector('.tco-search-input');
      if (inp) {
        const isModern = store.config?.theme === 'modern-inbox';
        inp.placeholder = isModern ? (tr.modernSearchPlaceholder || tr.searchPlaceholder) : tr.searchPlaceholder;
        if (inp.value !== store.searchQuery && document.activeElement !== inp) {
          inp.value = store.searchQuery || '';
        }
      }
      const modernBrand = root.querySelector('.tco-modern-brand');
      if (modernBrand) {
        modernBrand.textContent = tr.modernBrand || 'Mail';
      }
      const clr = root.querySelector('.tco-search-clear');
      if (clr) {
        clr.title = tr.clearSearch;
        clr.style.display = store.searchQuery ? 'inline-block' : 'none';
      }

      const prof = root.querySelector('#tco-profile');
      if (prof) {
        const name = (store.config.displayName || '').trim();
        const acct = store.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail;
        const ch = /^[A-Za-z0-9]/.test(name) ? name[0] : (acct[0] || 'C');
        prof.textContent = ch.toUpperCase();
        prof.title = `${name || acct}\n${acct}`;
      }

      const betaCompose = Boolean(TCO.isBetaActive?.(store.config));
      root.querySelectorAll('.tco-qat-btn[data-act="compose-reply"]').forEach((btn) => {
        btn.style.display = betaCompose ? '' : 'none';
      });

      const composeLabel = tr.reading?.composeBtn || 'Compose';
      const modernCompose = root.querySelector('.tco-modern-compose');
      if (modernCompose) {
        modernCompose.title = composeLabel;
        const lbl = modernCompose.querySelector('.tco-modern-compose-label');
        if (lbl) lbl.textContent = composeLabel;
      }
      const modernMenuBtn = root.querySelector('.tco-modern-menu-btn');
      if (modernMenuBtn) {
        modernMenuBtn.title = store.folderCollapsed
          ? (tr.folders?.expandPane || 'Expand Folder Pane')
          : (tr.folders?.collapsePane || 'Collapse Folder Pane');
      }
      const modernExitBtn = root.querySelector('.tco-modern-icon-btn[data-act="disable-mode"]');
      if (modernExitBtn) modernExitBtn.title = tr.menus?.switchNative || 'Return to Original Threads';
      const modernViewBtn = root.querySelector('.tco-modern-icon-btn[data-act="menu-view"]');
      if (modernViewBtn) modernViewBtn.title = tr.tabs?.view || 'View';
      const modernHelpBtn = root.querySelector('.tco-modern-icon-btn[data-act="menu-help"]');
      if (modernHelpBtn) modernHelpBtn.title = tr.modal?.helpTitle || tr.tabs?.help || 'Help';
    }

    renderRibbon(store, host) {
      if (!host || !store) return;
      const I = TCO.Icons;
      const tr = store.t();
      const rb = tr.ribbon;
      const sel = store.getSelectedPost();
      const hasSel = Boolean(sel);
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const canCompose = true;
      const canReply = betaEnabled && hasSel;
      const composeNewTitle = rb.newEmail.join(' ');
      const composeMenuTitle = rb.newItems.join(' ');
      const replyTitle = betaEnabled ? rb.reply : tr.betaDisabledNotice;
      const flagged = Boolean(sel && store.flaggedIds.has(sel.id));
      const esc = TCO.escapeHtml;
      const activeTab = store.activeRibbonTab || 'home';

      TCO.Dom.setHtml(host, `
        <div class="tco-tabbar">
          <button class="tco-tab ${activeTab === 'file' ? 'active' : ''}" data-act="menu-file" data-dd="1">${tr.tabs.file}</button>
          <button class="tco-tab ${activeTab === 'home' ? 'active' : ''}" data-act="home">${tr.tabs.home}</button>
          <button class="tco-tab ${activeTab === 'sendReceive' ? 'active' : ''}" data-act="sync">${tr.tabs.sendReceive}</button>
          <button class="tco-tab ${activeTab === 'folder' ? 'active' : ''}" data-act="toggle-folders">${tr.tabs.folder}</button>
          <button class="tco-tab ${activeTab === 'view' ? 'active' : ''}" data-act="menu-view" data-dd="1">${tr.tabs.view}</button>
          <button class="tco-tab ${activeTab === 'help' ? 'active' : ''}" data-act="menu-help">${tr.tabs.help}</button>
        </div>
        <div class="tco-ribbon-card ${store.ribbonCollapsed ? 'collapsed' : ''}">
          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="new-mail" ${canCompose ? '' : 'disabled'} title="${esc(composeNewTitle)}">
                <span class="tco-rbtn-icon">${I.get('newMail')}</span>
                <span class="tco-rbtn-label"><span>${rb.newEmail[0]}</span><span>${rb.newEmail[1]}</span></span>
              </button>
              ${betaEnabled ? `
              <button class="tco-rbtn" data-act="new-mail-menu" data-dd="1" ${canCompose ? '' : 'disabled'} title="${esc(composeMenuTitle)}">
                <span class="tco-rbtn-icon">${I.get('newItems')}</span>
                <span class="tco-rbtn-label"><span>${rb.newItems[0]}</span><span class="tco-inline-caret">${rb.newItems[1]} ${I.get('chevDown')}</span></span>
              </button>
              ` : ''}
            </div>
            <div class="tco-group-caption">${rb.grpNew}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="delete-sel" ${hasSel ? '' : 'disabled'} title="${rb.delete}">
                <span class="tco-rbtn-icon">${I.get('delBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.delete}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpDelete}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="compose-reply" data-id="${esc(sel?.id || '')}" ${canReply ? '' : 'disabled'} title="${esc(replyTitle)}">
                <span class="tco-rbtn-icon">${I.get('replyBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.reply}</span></span>
              </button>
              <button class="tco-rbtn" data-act="copy-link" data-url="${esc(sel?.url || '')}" ${hasSel ? '' : 'disabled'} title="${rb.forward}">
                <span class="tco-rbtn-icon">${I.get('forwardBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.forward}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpRespond}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="quick-steps" data-dd="1" title="${rb.grpQuickSteps}">
                <span class="tco-rbtn-icon">${I.get('quickSteps')}</span>
                <span class="tco-rbtn-label"><span>${rb.quickSteps[0]}</span><span class="tco-inline-caret">${rb.quickSteps[1]} ${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpQuickSteps}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-filter" data-dd="1" title="${rb.move}">
                <span class="tco-rbtn-icon">${I.get('moveBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.move}</span><span class="tco-rbtn-caret">${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpMove}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="mark-read" title="${rb.unreadRead.join(' ')}">
                <span class="tco-rbtn-icon">${I.get('markReadBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.unreadRead[0]}</span><span>${rb.unreadRead[1]}</span></span>
              </button>
              <button class="tco-rbtn ${flagged ? 'active' : ''}" data-act="flag" data-id="${esc(sel?.id || '')}" ${hasSel ? '' : 'disabled'} title="${rb.followUp}">
                <span class="tco-rbtn-icon">${I.get('tagsBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.followUp}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpTags}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="focus-search" title="${rb.find}">
                <span class="tco-rbtn-icon">${I.get('findBig')}</span>
                <span class="tco-rbtn-label"><span>${rb.find}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpFind}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-sort" data-dd="1" title="${rb.readAloud.join(' ')}">
                <span class="tco-rbtn-icon">${I.get('readAloud')}</span>
                <span class="tco-rbtn-label"><span>${rb.readAloud[0]}</span><span>${rb.readAloud[1]}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpSpeech}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="menu-view" data-dd="1" title="${rb.translate}">
                <span class="tco-rbtn-icon">${I.get('translate')}</span>
                <span class="tco-rbtn-label"><span>${rb.translate}</span><span class="tco-rbtn-caret">${I.get('chevDown')}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpLanguage}</div>
          </div>

          <button class="tco-ribbon-toggle" data-act="toggle-ribbon" title="${store.ribbonCollapsed ? rb.expandRibbon : rb.collapseRibbon}">
            ${store.ribbonCollapsed ? I.get('chevDown') : I.get('chevUp')}
          </button>
        </div>
      `);
    }

    renderStatus(store, activeView, ctx, bar) {
      if (!bar || !store) return;
      const tr = store.t().status;

      let summary = null;
      if (activeView && typeof activeView.getStatusSummary === 'function') {
        summary = activeView.getStatusSummary(ctx);
      }

      if (!summary) {
        const posts = TCO.Nav.getVisiblePosts(store, store.folder, { ignoreUiFilters: true });
        summary = {
          items: posts.length,
          unread: posts.filter((p) => !store.readIds.has(p.id)).length,
          updating: Boolean(store.loadingMore)
        };
      }

      const itemCount = Number(summary.items || 0);
      const unreadCount = Number(summary.unread || 0);
      const isUpdating = Boolean(summary.updating || store.loadingMore || store.dmBusy);
      const esc = TCO.escapeHtml;
      const folderDesc = TCO.Nav.getFolder(store.folder);
      const folderLabel = TCO.Nav.getFolderLabel(folderDesc, store);
      const statusMsg = isUpdating ? tr.updating : tr.upToDate;

      TCO.Dom.setHtml(bar, `
        <div class="tco-status-group">
          <span class="tco-status-msg">${esc(statusMsg)}</span>
          <span>${tr.items(itemCount)}</span>
          <span>${tr.unread(unreadCount)}</span>
        </div>
        <div class="tco-status-group">
          ${folderLabel ? `<span>${esc(folderLabel)}</span>` : ''}
          <span>${tr.connected}</span>
        </div>
      `);
    }

    openMenu(anchor, items, slot) {
      if (!anchor || !slot) return;
      const r = anchor.getBoundingClientRect();
      this.menu = {
        top: Math.min(window.innerHeight - 170, r.bottom + 4),
        left: Math.min(window.innerWidth - 220, Math.max(8, r.left)),
        items: Array.isArray(items) ? items : []
      };
      this.renderMenu(slot);
    }

    closeMenu(slot) {
      if (!this.menu) return false;
      this.menu = null;
      this.renderMenu(slot);
      return true;
    }

    renderMenu(slot) {
      if (!slot) return;
      if (!this.menu) {
        slot.innerHTML = '';
        return;
      }
      const { top, left, items } = this.menu;
      const esc = TCO.escapeHtml;
      slot.innerHTML = `
        <div class="tco-menu" style="top:${top}px;left:${left}px">
          ${items.map((it, i) => (it?.divider ? '<div class="tco-menu-sep" role="separator"></div>' : `<button class="tco-menu-item" data-mi="${i}">${esc(it.label)}</button>`)).join('')}
        </div>
      `;
      slot.querySelectorAll('[data-mi]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = items[Number(btn.dataset.mi)];
          this.menu = null;
          this.renderMenu(slot);
          item?.run?.();
        });
      });
    }

    openHelp(store, slot) {
      this.lightbox = null;
      this.helpOpen = true;
      this.renderModal(store, slot);
    }

    openLightbox(images, index, store, slot) {
      if (!Array.isArray(images) || !images.length) return;
      const safeIndex = ((Number(index) || 0) % images.length + images.length) % images.length;
      this.helpOpen = false;
      this.lightbox = { images, index: safeIndex };
      this.renderModal(store, slot);
    }

    stepLightbox(delta, store, slot) {
      if (!this.lightbox?.images?.length) return;
      const n = this.lightbox.images.length;
      this.lightbox.index = (this.lightbox.index + delta + n) % n;
      this.renderModal(store, slot);
    }

    closeModal(store, slot) {
      const had = Boolean(this.lightbox || this.helpOpen);
      this.lightbox = null;
      this.helpOpen = false;
      this.renderModal(store, slot);
      return had;
    }

    renderModal(store, slot) {
      if (!slot || !store) return;
      const md = store.t().modal;
      const esc = TCO.escapeHtml;

      if (this.lightbox) {
        const { images, index } = this.lightbox;
        const cur = images[index];
        slot.innerHTML = `
          <div class="tco-backdrop" data-act="close-modal">
            <div class="tco-lightbox">
              <img src="${esc(cur.url)}" alt="${esc(cur.alt || '')}" />
              <div class="tco-lightbox-bar">
                ${images.length > 1 ? `<button class="tco-btn" data-act="lb-prev">${md.prev}</button>` : ''}
                <span>${index + 1} / ${images.length}</span>
                ${images.length > 1 ? `<button class="tco-btn" data-act="lb-next">${md.next}</button>` : ''}
                <button class="tco-btn" data-act="close-modal">${md.closeEsc}</button>
              </div>
            </div>
          </div>
        `;
        return;
      }

      if (this.helpOpen) {
        const tr = store.t();
        const up = tr.update || {};
        const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
        const buildVer = TCO.getBuildVersion?.() || '';
        const upState = TCO.Runtime?.getUpdateState?.() || {};
        const showPill = Boolean(upState.pendingUpdateVersion && !upState.contextInvalidated);
        const pillHtml = showPill
          ? `<button type="button" class="tco-ver-update-pill" data-act="apply-update"${upState.applyingUpdate ? ' disabled' : ''}>${esc(upState.applyingUpdate ? (up.applyingBtn || '') : (up.badgeShort || ''))}</button>`
          : '';
        slot.innerHTML = `
          <div class="tco-backdrop" data-act="close-modal">
            <div class="tco-dialog">
              <h3>${md.helpTitle}</h3>
              <div class="tco-shortcuts">
                <div class="tco-shortcut-row"><span>${md.kNav}</span><span class="tco-kbd">↑ / ↓ / J / K</span></div>
                <div class="tco-shortcut-row"><span>${md.kSearch}</span><span class="tco-kbd">/</span></div>
                <div class="tco-shortcut-row"><span>${md.kRefresh}</span><span class="tco-kbd">Shift + R</span></div>
                <div class="tco-shortcut-row"><span>${md.kEsc}</span><span class="tco-kbd">Esc</span></div>
                ${betaEnabled ? `
                  <div class="tco-shortcut-row"><span>${md.kReply}</span><span class="tco-kbd">R</span></div>
                  <div class="tco-shortcut-row"><span>${md.kNew}</span><span class="tco-kbd">N</span></div>
                ` : ''}
                <div class="tco-shortcut-row"><span>${md.kSpace}</span><span class="tco-kbd">Space</span></div>
                <div class="tco-shortcut-row"><span>${md.kLight}</span><span class="tco-kbd">← / →</span></div>
                <div class="tco-shortcut-row"><span>${md.kToggle}</span><span class="tco-kbd">Alt + Shift + O</span></div>
              </div>
              <label class="tco-beta-setting">
                <input type="checkbox" data-act="toggle-beta" ${store.config.enableBetaFeatures ? 'checked' : ''} />
                <span>${esc(tr.enableBetaFeatures)}</span>
                <span class="tco-beta-badge">${esc(tr.betaBadge)}</span>
              </label>
              <div class="tco-dialog-foot">
                <span class="tco-ver-wrap"><span class="tco-build-ver" title="Extension build version">${buildVer ? `v${esc(buildVer)}` : ''}</span>${pillHtml}</span>
                <button class="tco-btn" data-act="close-modal">${md.gotIt}</button>
              </div>
            </div>
          </div>
        `;
        return;
      }

      slot.innerHTML = '';
    }

    renderUpdateBanner(store, slot) {
      if (!slot || !store) return;
      const esc = TCO.escapeHtml;
      const tr = store.t();
      const up = tr.update || {};
      const st = TCO.Runtime?.getUpdateState?.() || {};

      if (st.contextInvalidated && !st.staleDismissed) {
        TCO.Dom.setHtml(slot, `
          <div class="tco-update-banner is-stale" role="status">
            <span class="tco-update-text">${esc(up.staleBanner || '')}</span>
            <div class="tco-update-actions">
              <button type="button" class="tco-update-btn" data-act="refresh-tab">${esc(up.refreshTabBtn || '')}</button>
              <button type="button" class="tco-update-dismiss" data-act="dismiss-update-banner" title="${esc(up.dismissTitle || '')}" aria-label="${esc(up.dismissTitle || '')}">✕</button>
            </div>
          </div>
        `);
        return;
      }

      if (!st.contextInvalidated && st.pendingUpdateVersion && st.dismissedPendingVersion !== st.pendingUpdateVersion) {
        const msg = String(up.availableBanner || '').replace('{ver}', st.pendingUpdateVersion);
        const btnText = st.applyingUpdate ? (up.applyingBtn || '') : (up.applyBtn || '');
        TCO.Dom.setHtml(slot, `
          <div class="tco-update-banner is-available" role="status">
            <span class="tco-update-text">${esc(msg)}</span>
            <div class="tco-update-actions">
              <button type="button" class="tco-update-btn" data-act="apply-update"${st.applyingUpdate ? ' disabled' : ''}>${esc(btnText)}</button>
              <button type="button" class="tco-update-dismiss" data-act="dismiss-update-banner" title="${esc(up.dismissTitle || '')}" aria-label="${esc(up.dismissTitle || '')}">✕</button>
            </div>
          </div>
        `);
        return;
      }

      TCO.Dom.setHtml(slot, '');
    }

    toast(msg, toastEl) {
      if (!toastEl || !msg) return;
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
    }

    dispose() {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
      this.menu = null;
      this.lightbox = null;
      this.helpOpen = false;
    }
  }

  TCO.ChromeView = ChromeView;
})();
