(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function formatDmUnreadBadge(count) {
    const n = Number(count || 0);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n > 9 ? '9+' : String(Math.floor(n));
  }

  class NavView {
    constructor(store) {
      this.store = store || null;
    }

    renderRail(el, store = this.store) {
      if (!el || !store) return;
      const esc = TCO.escapeHtml;
      const tr = store.t();
      const railDict = tr.rail || {};
      const railShort = tr.railShort || {};
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const dmUnread = betaEnabled && typeof store.getDmUnreadCount === 'function' ? store.getDmUnreadCount() : 0;
      const dmUnreadBadge = formatDmUnreadBadge(dmUnread);
      const buttons = (TCO.Nav.RAIL_ITEMS || [])
        .map((item) => {
          const active = typeof item.isActive === 'function' ? Boolean(item.isActive(store)) : false;
          const baseLabel = railDict[item.labelKey] || item.id;
          const label = item.id === 'dm' ? `${baseLabel} (${tr.betaBadge})` : baseLabel;
          const railBadge = item.id === 'dm' && dmUnreadBadge
            ? `<span class="tco-rail-badge" aria-label="${dmUnread} unread">${esc(dmUnreadBadge)}</span>`
            : '';
          return `
            <button type="button" class="tco-rail-btn ${active ? 'active' : ''}" data-act="rail" data-rail="${esc(item.id)}" title="${esc(label)}">
              <span class="tco-rail-icon">${TCO.Icons.get(item.icon)}${railBadge}</span>
              <span class="tco-modern-only tco-rail-label">${esc(railShort[item.id] || baseLabel)}</span>
            </button>
          `;
        }).join('');

      TCO.Dom.setHtml(el, `
        ${buttons}
        <div class="tco-rail-spacer"></div>
        <button type="button" class="tco-rail-btn" data-act="rail" data-rail="apps" data-dd="1" title="${esc(railDict.more || 'More Apps')}">
          <span class="tco-rail-icon">${TCO.Icons.get('railApps')}</span>
          <span class="tco-modern-only tco-rail-label">${esc(railShort.more || railDict.more || 'More')}</span>
        </button>
      `);
    }

    renderFolders(pane, store = this.store) {
      if (!pane || !store) return;
      pane.classList.toggle('collapsed', Boolean(store.folderCollapsed));

      const esc = TCO.escapeHtml;
      const tr = store.t();
      const f = tr.folders || {};
      const betaEnabled = Boolean(TCO.isBetaActive?.(store.config));
      const dmUnread = betaEnabled && typeof store.getDmUnreadCount === 'function' ? store.getDmUnreadCount() : 0;
      const dmUnreadBadge = formatDmUnreadBadge(dmUnread);
      const sections = TCO.Nav.FOLDER_SECTIONS || [];

      const sectionsHtml = sections.map((sec, idx) => {
        const collapsed = Boolean(sec.collapsible && store.collapsedSections?.has(sec.id));
        const label = typeof sec.getLabel === 'function'
          ? sec.getLabel(store)
          : (f[sec.labelKey] || sec.id);
        const chev = collapsed ? TCO.Icons.get('chevRight') : TCO.Icons.get('chevDown');

        const itemsHtml = collapsed
          ? ''
          : (sec.items || [])
              .filter((item) => betaEnabled || item.id !== 'drafts')
              .map((item) => {
              const isCompose = item.isOverlay === 'compose';
              const isBetaItem = item.id === 'dm' || isCompose;
              const active = item.isOverlay
                ? store.readingOverlay === item.isOverlay
                : (!store.readingOverlay && store.rail === 'mail' && store.folder === item.id);
              const rawBadge = (item.id === 'dm' && !betaEnabled)
                ? ''
                : (typeof item.getBadge === 'function' ? item.getBadge(store) : '');
              const badge = rawBadge === 0 || rawBadge === null || rawBadge === undefined ? '' : String(rawBadge);
              const rightBadgeHtml = (item.id === 'dm' && dmUnreadBadge)
                ? `<span class="tco-dm-unread-badge" aria-label="${dmUnread} unread">${esc(dmUnreadBadge)}</span>`
                : `<span class="tco-folder-badge ${item.mutedBadge ? 'muted' : ''}">${esc(badge)}</span>`;
              const itemLabel = TCO.Nav.getFolderLabel(item, store);
              const act = isCompose ? 'new-mail' : 'folder';

              return `
                <button type="button" class="tco-folder-btn ${active ? 'active' : ''}" data-act="${act}" data-folder="${esc(item.id)}">
                  ${TCO.Icons.get(item.icon)}
                  <span class="tco-folder-name">${esc(itemLabel)}</span>
                  ${isBetaItem ? `<span class="tco-beta-badge">${esc(tr.betaBadge)}</span>` : ''}
                  ${rightBadgeHtml}
                </button>
              `;
            }).join('');

        return `
          ${idx > 0 ? '<div class="tco-folder-sep"></div>' : ''}
          <button type="button" class="tco-folder-heading" data-act="toggle-section" data-section="${esc(sec.id)}" aria-expanded="${collapsed ? 'false' : 'true'}">
            ${chev}
            <span title="${esc(label)}">${esc(label)}</span>
          </button>
          ${itemsHtml}
        `;
      }).join('');

      const buildVer = TCO.getBuildVersion?.() || '';
      const upState = TCO.Runtime?.getUpdateState?.() || {};
      const up = tr.update || {};
      const showPill = Boolean(upState.pendingUpdateVersion && !upState.contextInvalidated);
      const pillHtml = showPill
        ? `<button type="button" class="tco-ver-update-pill" data-act="apply-update"${upState.applyingUpdate ? ' disabled' : ''}>${esc(upState.applyingUpdate ? (up.applyingBtn || '') : (up.badgeShort || ''))}</button>`
        : '';
      TCO.Dom.setHtml(pane, `
        <div class="tco-folder-top">
          <button type="button" class="tco-folder-collapse" data-act="toggle-folders" title="${esc(store.folderCollapsed ? f.expandPane : f.collapsePane)}">
            ${store.folderCollapsed ? TCO.Icons.get('chevRight') : TCO.Icons.get('chevLeft')}
          </button>
        </div>
        <div class="tco-modern-only tco-sidebar-compose-wrap">
          <button type="button" class="tco-modern-compose" data-act="new-mail" title="${esc(tr.reading?.composeBtn || 'Compose')}">
            ${TCO.Icons.get('modernPencil')}
            <span class="tco-modern-compose-label">${esc(tr.reading?.composeBtn || 'Compose')}</span>
          </button>
        </div>
        <div class="tco-folder-tree">
          ${sectionsHtml}
          ${buildVer ? `<div class="tco-folder-ver" title="Extension build version"><span>v${esc(buildVer)}</span>${pillHtml}</div>` : ''}
        </div>
      `);
    }
  }

  TCO.NavView = NavView;
})();
