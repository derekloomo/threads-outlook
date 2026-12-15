(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function setMarkup(el, html) {
    if (!el || el.__tcoHtml === html) return false;
    el.__tcoHtml = html;
    el.innerHTML = html;
    return true;
  }

  function reconcileChildren(container, items) {
    container.__tcoHtml = null;
    const pool = new Map();
    for (const child of Array.from(container.children)) {
      const k = child.dataset?.tcoKey;
      if (k && !pool.has(k)) pool.set(k, child);
      else child.remove();
    }

    const createNode = (key, html) => {
      const tpl = document.createElement('template');
      tpl.innerHTML = html.trim();
      const node = tpl.content.firstElementChild;
      if (node) {
        node.dataset.tcoKey = key;
        node.__tcoHtml = html;
      }
      return node;
    };

    let cursor = container.firstElementChild;
    for (const { key, html } of items) {
      let node = pool.get(key);
      if (node) {
        pool.delete(key);
        if (node.__tcoHtml !== html) {
          const updated = createNode(key, html);
          if (!updated) continue;
          node.replaceWith(updated);
          if (cursor === node) cursor = updated;
          node = updated;
        }
      } else {
        node = createNode(key, html);
        if (!node) continue;
      }
      if (node === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        container.insertBefore(node, cursor);
      }
    }
    for (const stale of pool.values()) stale.remove();
  }

  const SVG = {
    app: `<svg width="18" height="18" viewBox="0 0 24 24"><rect x="7" y="4" width="15" height="16" rx="1.8" fill="#28a8ea"/><path d="M7 9l7.5 5L22 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 7 18.5V9z" fill="#1490df"/><rect x="2" y="6" width="12" height="12" rx="1.8" fill="#0f6cbd"/><circle cx="8" cy="12" r="3.1" fill="none" stroke="#ffffff" stroke-width="1.9"/></svg>`,
    sync: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#107c10" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 6.5A5 5 0 0 0 4.2 4.5M13 3v3.5H9.5"/><path d="M3 9.5a5 5 0 0 0 8.8 2M3 13V9.5h3.5"/></svg>`,
    undo: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8a8886" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4.5L3 7.2 6 10"/><path d="M3.5 7.2h5.2a3.3 3.3 0 0 1 0 6.6H7"/></svg>`,
    qatReply: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8764b8" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.2L2.8 7.5l3.7 3.3"/><path d="M3.2 7.5h6.1a3.8 3.8 0 0 1 3.8 3.8v1.2"/></svg>`,
    qatReplyAll: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#8764b8" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.2L2 7.5l3.5 3.3M8.8 4.2L5.3 7.5l3.5 3.3"/><path d="M5.8 7.5h4.4a3.5 3.5 0 0 1 3.5 3.5v1.3"/></svg>`,
    qatMore: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#424242" stroke-width="1.2"><path d="M2.5 3h7M3.5 6l2.5 2.5L8.5 6"/></svg>`,
    search: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg>`,
    winMin: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1"><path d="M2 6h8"/></svg>`,
    winMax: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1"><rect x="2" y="3.5" width="6.5" height="6.5"/><path d="M3.8 3.5V2H10v6.2H8.5"/></svg>`,
    winClose: `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.15"><path d="M2.2 2.2l7.6 7.6M9.8 2.2l-7.6 7.6"/></svg>`,
    newMail: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#323130" stroke-width="1.3" stroke-linejoin="round"><rect x="3" y="6" width="22" height="16" rx="1.2" fill="#ffffff"/><path d="M3.5 7l10.5 7.5L24.5 7"/></svg>`,
    newItems: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#323130" stroke-width="1.25" stroke-linejoin="round"><rect x="3" y="4" width="13" height="12" rx="1" fill="#ffffff"/><path d="M3 7.5h13M6.5 2.5v3M12.5 2.5v3"/><rect x="8" y="10" width="17" height="13" rx="1" fill="#ffffff"/><path d="M8.5 11l8 5.6 8-5.6"/></svg>`,
    miniIgnore: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#424242" stroke-width="1.2"><rect x="1.5" y="3" width="10.5" height="8" rx="0.8"/><path d="M1.8 3.5l5 3.6 5-3.6"/><circle cx="11.8" cy="10.8" r="3" fill="#ffffff" stroke="#c42b1c" stroke-width="1.3"/><path d="M10 9l3.6 3.6" stroke="#c42b1c" stroke-width="1.3"/></svg>`,
    miniClean: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#424242" stroke-width="1.2"><rect x="1.5" y="3" width="10.5" height="8" rx="0.8"/><path d="M1.8 3.5l5 3.6 5-3.6"/><path d="M10.2 9.5l3.6 3.6M13.8 9.5l-3.6 3.6" stroke="#c42b1c" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    miniJunk: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#424242" stroke-width="1.2"><circle cx="6.5" cy="5.2" r="2.5"/><path d="M2.2 13c0-2.2 1.9-3.6 4.3-3.6 1.2 0 2.3.4 3 1"/><circle cx="11.8" cy="11" r="2.8" fill="#ffffff" stroke="#c42b1c" stroke-width="1.3"/><path d="M10.2 9.4l3.2 3.2" stroke="#c42b1c" stroke-width="1.3"/></svg>`,
    delBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#424242" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 7.5h16M10.5 7.5V5h7v2.5M8 7.5l1.1 16h9.8L20 7.5M11.5 11.5v8.5M14 11.5v8.5M16.5 11.5v8.5"/></svg>`,
    archiveBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#424242" stroke-width="1.3" stroke-linejoin="round"><rect x="4.5" y="6" width="19" height="4.8" rx="0.8" fill="#e6f4ea" stroke="#107c10"/><path d="M6 10.8v11.7h16V10.8M11 15h6" stroke="#424242"/></svg>`,
    replyBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#8764b8" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 7.5L5.5 13l6 5.5"/><path d="M6.2 13h9.8a6.5 6.5 0 0 1 6.5 6.5V22"/></svg>`,
    replyAllBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#8764b8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 7.5L4.5 13l5.5 5.5M14.8 7.5L9.3 13l5.5 5.5"/><path d="M10 13h7.2a5.8 5.8 0 0 1 5.8 5.8V22"/></svg>`,
    forwardBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#0f6cbd" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 7.5L22.5 13l-6 5.5"/><path d="M21.8 13H12a6.5 6.5 0 0 0-6.5 6.5V22"/></svg>`,
    quickSteps: `<svg width="26" height="26" viewBox="0 0 28 28" fill="#f7b731" stroke="#c87d14" stroke-width="1.2" stroke-linejoin="round"><path d="M16.2 3.5L7.5 15.2h6.3L11.8 24.5l8.7-11.7h-6.3l2-9.3z"/></svg>`,
    moveBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke-linejoin="round"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h5.2l2.2 2.2H22.5A1.5 1.5 0 0 1 24 10.7v11.8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 4 22.5v-14z" stroke="#424242" stroke-width="1.3" fill="#ffffff"/><path d="M16 4v10M12.5 10.8L16 14.3l3.5-3.5" stroke="#0f6cbd" stroke-width="1.6" stroke-linecap="round"/></svg>`,
    markReadBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#323130" stroke-width="1.3" stroke-linejoin="round"><path d="M4 10.5l10-6 10 6V22a1.2 1.2 0 0 1-1.2 1.2H5.2A1.2 1.2 0 0 1 4 22V10.5z" fill="#ffffff"/><path d="M4.5 11l9.5 6.2L23.5 11"/><path d="M9 12.2h10" stroke="#0f6cbd" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    tagsBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><path d="M8 5v18.5" stroke="#c42b1c" stroke-width="1.5" stroke-linecap="round"/><path d="M8 5.5h12.5v8.5H8z" fill="#f1707b" stroke="#c42b1c" stroke-width="1.3"/></svg>`,
    findBig: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#424242" stroke-width="1.4" stroke-linecap="round"><circle cx="15.5" cy="11.5" r="6.8"/><path d="M10.5 16.5L5.5 22.5"/></svg>`,
    readAloud: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><text x="10.5" y="21" font-size="18" font-family="'Segoe UI', Arial, sans-serif" text-anchor="middle" fill="#323130">A</text><path d="M17.5 10.5a4 4 0 0 1 0 6M19.8 8.2a7 7 0 0 1 0 10.6M22 6a10 10 0 0 1 0 15" stroke="#0f6cbd" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    translate: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none"><rect x="4" y="9" width="11" height="12" rx="1.2" fill="#eff6fc" stroke="#0f6cbd" stroke-width="1.2"/><text x="9.5" y="18.2" font-size="10" font-family="'Segoe UI', Arial, sans-serif" font-weight="600" text-anchor="middle" fill="#0f6cbd">a</text><rect x="13" y="5" width="11" height="11" rx="1.2" fill="#e6f4ea" stroke="#107c10" stroke-width="1.2"/><text x="18.5" y="13.8" font-size="9.5" font-family="'Segoe UI', Arial, sans-serif" font-weight="600" text-anchor="middle" fill="#107c10">文</text></svg>`,
    workOffline: `<svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="#424242" stroke-width="1.3"><circle cx="13" cy="13" r="8.2" fill="#ffffff"/><path d="M5.2 13h15.6M13 4.8c2.6 2.2 2.6 14.2 0 16.4M13 4.8c-2.6 2.2-2.6 14.2 0 16.4" opacity="0.7"/><circle cx="20.5" cy="20.5" r="4.5" fill="#ffffff" stroke="#c42b1c" stroke-width="1.4"/><path d="M18.6 18.6l3.8 3.8M22.4 18.6l-3.8 3.8" stroke="#c42b1c" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    launcher: `<svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1"><path d="M1.5 1.5h6.5v6.5h-6.5z" opacity="0.5"/><path d="M4.5 4.5l4 4M8.5 5.5v3h-3"/></svg>`,
    chevDown: `<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 4.2L6 7.8l3.5-3.6"/></svg>`,
    chevUp: `<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 7.8L6 4.2l3.5 3.6"/></svg>`,
    chevLeft: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M7.5 2.5L4 6l3.5 3.5"/></svg>`,
    chevRight: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>`,
    railMail: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="4.2" width="15" height="11.6" rx="1.4"/><path d="M3 5.2l7 5 7-5"/></svg>`,
    railCal: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="4" width="14" height="13" rx="1.5"/><path d="M3 8h14M6.5 2.5v3M13.5 2.5v3"/></svg>`,
    railPeople: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="7" r="2.7"/><path d="M3.2 15.5c0-2.4 2.1-4 4.8-4s4.8 1.6 4.8 4"/><circle cx="14" cy="8" r="2"/><path d="M13.5 11.4c1.9.2 3.3 1.4 3.3 3.4"/></svg>`,
    railTasks: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5l4.2 4.2 8.8-9.2"/></svg>`,
    railNotes: `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="4" y="3" width="12" height="14" rx="1.5"/><path d="M7 7h6M7 10.5h6M7 14h4"/></svg>`,
    railApps: `<svg width="17" height="17" viewBox="0 0 18 18" fill="currentColor"><rect x="2" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="2" width="3.5" height="3.5" rx="0.8"/><rect x="2" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="7.2" width="3.5" height="3.5" rx="0.8"/><rect x="2" y="12.5" width="3.5" height="3.5" rx="0.8"/><rect x="7.2" y="12.5" width="3.5" height="3.5" rx="0.8"/><rect x="12.5" y="12.5" width="3.5" height="3.5" rx="0.8"/></svg>`,
    inbox: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 9h3.4l1.2 1.8h2.8L10.6 9H14"/></svg>`,
    dm: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6.2L3 14v-2H2.5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M4.8 6.8h6.4M4.8 9.2h4.2" stroke-linecap="round"/></svg>`,
    sent: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.2 3l11.6 5-11.6 5 2.2-5-2.2-5zM4.4 8h4.5"/></svg>`,
    trash: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.8 4.2h10.4M6 4.2V2.8h4v1.4M4.3 4.2l.6 9h6.2l.6-9"/></svg>`,
    draft: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M11.2 2.6l2.2 2.2-6.8 6.8-2.8.6.6-2.8 6.8-6.8z"/><path d="M2.5 13.5h11"/></svg>`,
    folder: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3.2l1.4 1.5h5A1.2 1.2 0 0 1 14 5.7v6.6a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12.3V4.2z"/></svg>`,
    folderAccent: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="#c239b3" stroke-width="1.35"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3.2l1.4 1.5h5A1.2 1.2 0 0 1 14 5.7v6.6a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12.3V4.2z"/></svg>`,
    refresh: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M13 8a5 5 0 1 1-1.4-3.5M13 2.8v2.7h-2.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    filter: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 4h11M4.5 8h7M6.5 12h3" stroke-linecap="round"/></svg>`,
    clip: `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><path d="M11.8 4.8L6.2 10.4a1.8 1.8 0 0 1-2.5-2.5l6.2-6.2a3 3 0 0 1 4.2 4.2l-6.4 6.4a4.2 4.2 0 0 1-5.9-5.9l5.5-5.5"/></svg>`,
    flag: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#c42b1c" stroke-width="1.35"><path d="M3.5 2.5v11M3.5 3h8.5l-1.8 2.8 1.8 2.8H3.5"/></svg>`,
    flagOn: `<svg width="14" height="14" viewBox="0 0 16 16" fill="#c42b1c"><path d="M3.5 2.5v11M3.5 3h8.5l-1.8 2.8 1.8 2.8H3.5"/></svg>`,
    smile: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6"/><circle cx="6" cy="6.6" r="0.7" fill="currentColor"/><circle cx="10" cy="6.6" r="0.7" fill="currentColor"/><path d="M5.4 9.7c.7 1.1 1.6 1.6 2.6 1.6s1.9-.5 2.6-1.6" stroke-linecap="round"/></svg>`,
    reply: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="#8764b8" stroke-width="1.4"><path d="M6.5 4L2.5 7.5 6.5 11M3 7.5h6.5a4 4 0 0 1 4 4v1"/></svg>`,
    forward: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="#0f6cbd" stroke-width="1.4"><path d="M9.5 4l4 3.5-4 3.5M13 7.5H6.5a4 4 0 0 0-4 4v1"/></svg>`,
    external: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M9.5 2.5h4v4M13.5 2.5L7 9M6.5 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" stroke-linecap="round"/></svg>`,
    close: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round"/></svg>`,
    info: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v3.6M8 5v.4" stroke-linecap="round"/></svg>`,
    summary: `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M5 6h6M5 8.5h6M5 11h3.8"/></svg>`,
    play: `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M4.2 2.8l9.2 5.2-9.2 5.2V2.8z"/></svg>`,
    pause: `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="2.8" width="3.2" height="10.4" rx="0.8"/><rect x="9.3" y="2.8" width="3.2" height="10.4" rx="0.8"/></svg>`,
    volOn: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 6h2.8l3.4-2.8v9.6L5.3 10H2.5V6z" fill="currentColor" stroke="none"/><path d="M11 5.6a3.5 3.5 0 0 1 0 4.8M12.8 3.8a6 6 0 0 1 0 8.4"/></svg>`,
    volOff: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 6h2.8l3.4-2.8v9.6L5.3 10H2.5V6z" fill="currentColor" stroke="none"/><path d="M11 6l3.4 4M14.4 6L11 10"/></svg>`,
    full: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>`
  };

  class MailboxView {
    constructor(config) {
      this.config = { ...config };
      this.root = null;
      this.toastTimer = null;

      this.feedMap = new Map();
      this.feedOrder = [];
      this.repliesMap = new Map();
      this.trending = [];
      this.suggested = [];
      this.selectedSideId = null;
      this.topicScope = null;

      this.dmThreads = [];
      this.dmThreadId = null;
      this.dmChat = null;
      this.dmHistory = new Map();
      this.dmDrafts = new Map();
      this.dmBusy = false;
      this.confirmUnsendId = null;
      this.unsendTimer = null;
      this.lastOlderPull = 0;
      this.olderWindowUntil = 0;

      this.selectedId = null;
      this.workSelectedId = 'work-1';
      this.workMode = false;
      this.folderCollapsed = false;
      this.ribbonCollapsed = false;
      this.folder = 'inbox';
      this.rail = 'mail';
      this.filterMode = 'all';
      this.sortMode = 'default';
      this.query = '';
      this.authorScope = '';

      this.readSet = new Set();
      this.flagSet = new Set();
      this.deletedSet = new Set();
      this.revealedSet = new Set();
      this.summarySet = new Set();
      this.repliesOpenSet = new Set();

      this.loadingMore = false;
      this.loadingReplyId = null;
      this.openedDetailFromFeed = false;
      this.lightbox = null;
      this.helpOpen = false;
      this.menu = null;
      this.liveVideo = null;

      this.lastPageType = '';
      this.lastReadingFp = '';
      this.lastRenderedId = null;
      this.lastScrollPull = 0;

      this._onKeydown = this.handleKeydown.bind(this);
      this._onDocClick = this.handleDocClick.bind(this);
    }

    lang() {
      return this.config.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    }

    t() {
      return TCO.I18N[this.lang()] || TCO.I18N.en;
    }

    isDm() {
      return !this.workMode && this.rail === 'mail' && this.folder === 'dm';
    }

    isSidebarFolder() {
      return !this.workMode && this.rail === 'mail' && (this.folder === 'trending' || this.folder === 'suggested');
    }

    mount() {
      if (this.root && document.contains(this.root)) return;
      const el = document.createElement('div');
      el.id = 'tco-app-root';
      el.innerHTML = this.skeletonMarkup();
      document.body.appendChild(el);
      this.root = el;

      this.wireEvents();
      document.addEventListener('keydown', this._onKeydown, true);
      document.addEventListener('click', this._onDocClick, true);
      this.renderAll();
    }

    unmount() {
      this.stopLiveVideo();
      document.removeEventListener('keydown', this._onKeydown, true);
      document.removeEventListener('click', this._onDocClick, true);
      if (this.root) {
        this.root.remove();
        this.root = null;
      }
    }

    applyConfig(next) {
      this.config = { ...this.config, ...next };
      if (this.root) this.renderAll();
    }

    skeletonMarkup() {
      return `
        <header class="tco-titlebar">
          <div class="tco-qat">
            <button class="tco-app-badge" data-act="home" title="Outlook">${SVG.app}</button>
            <button class="tco-qat-btn" data-act="sync" title="Send/Receive All Folders">${SVG.sync}</button>
            <button class="tco-qat-btn" data-act="close-reading" title="Undo">${SVG.undo}</button>
            <button class="tco-qat-btn" data-act="load-replies" title="Reply">${SVG.qatReply}</button>
            <button class="tco-qat-btn" data-act="repost" title="Reply All">${SVG.qatReplyAll}</button>
            <button class="tco-qat-btn narrow" data-act="menu-view" data-dd="1" title="Customize Quick Access Toolbar">${SVG.qatMore}</button>
          </div>
          <div class="tco-search-slot">
            <div class="tco-search-box">
              ${SVG.search}
              <input class="tco-search-input" type="text" placeholder="Search" />
              <button class="tco-search-clear" data-act="clear-search" style="display:none">✕</button>
            </div>
          </div>
          <div class="tco-win-controls">
            <button class="tco-profile-btn" id="tco-profile" data-act="menu-file" data-dd="1">C</button>
            <button class="tco-win-btn" data-act="work-toggle" title="Work Offline (Esc)">${SVG.winMin}</button>
            <button class="tco-win-btn" data-act="toggle-ribbon" title="Collapse / Expand Ribbon">${SVG.winMax}</button>
            <button class="tco-win-btn close" data-act="work-toggle" title="Work Offline (Esc)">${SVG.winClose}</button>
          </div>
        </header>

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
        <div id="tco-modal"></div>
        <div id="tco-menu-slot"></div>
        <div class="tco-toast" id="tco-toast"></div>
      `;
    }

    wireEvents() {
      const searchEl = this.root.querySelector('.tco-search-input');
      const clearEl = this.root.querySelector('.tco-search-clear');
      searchEl.addEventListener('input', (e) => {
        this.query = e.target.value.trim();
        clearEl.style.display = this.query ? 'inline-block' : 'none';
        this.renderList();
      });

      const listScroll = this.root.querySelector('#tco-list-scroll');
      listScroll.addEventListener('scroll', () => {
        if (this.workMode || this.rail !== 'mail' || this.isDm()) return;
        const nearEnd = listScroll.scrollTop + listScroll.clientHeight >= listScroll.scrollHeight - 260;
        const now = Date.now();
        if (nearEnd && now - this.lastScrollPull > 1600) {
          this.lastScrollPull = now;
          this.pullMoreFeed();
        }
      });

      this.root.addEventListener('click', (e) => {
        const target = e.target.closest('[data-act]');
        if (!target) return;
        this.dispatchAction(target.dataset.act, target, e);
      });

      this.root.addEventListener('input', (e) => {
        if (e.target?.id === 'tco-dm-input' && this.dmThreadId) {
          this.dmDrafts.set(this.dmThreadId, e.target.value);
        }
      });

      this.root.addEventListener('keydown', (e) => {
        if (e.target?.id === 'tco-dm-input' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          this.sendActiveDm();
        }
      });
    }

    handleDocClick(e) {
      if (this.menu && !e.target.closest('#tco-menu-slot') && !e.target.closest('[data-dd]')) {
        this.menu = null;
        this.renderMenu();
      }
    }

    handleKeydown(e) {
      if (!this.root) return;
      const inField = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);

      if (e.key === 'Escape') {
        if (document.fullscreenElement) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.lightbox) { this.lightbox = null; this.renderModal(); return; }
        if (this.helpOpen) { this.helpOpen = false; this.renderModal(); return; }
        if (this.menu) { this.menu = null; this.renderMenu(); return; }
        this.toggleWorkMode();
        return;
      }

      if (this.lightbox) {
        if (e.key === 'ArrowRight') { e.preventDefault(); this.stepLightbox(1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); this.stepLightbox(-1); }
        return;
      }

      if (inField) return;

      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        this.stepSelection(1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        this.stepSelection(-1);
      } else if (e.key === ' ' && !this.workMode) {
        if (this.isDm() && this.dmChat) {
          const hasDmVisual = (this.dmChat.messages || []).some((m) => m.hasMedia || (m.sharedPosts || []).some((s) => s.thumb));
          if (hasDmVisual) {
            e.preventDefault();
            this.toggleReveal(`dm:${this.dmChat.threadId}`);
          }
          return;
        }
        const post = this.activePost();
        if (post) {
          const replies = this.repliesMap.get(post.id) || [];
          const hasVisual =
            post.hasMedia ||
            post.content.linkCards.some((c) => c.thumb) ||
            replies.some((r) => r.hasMedia || r.content.linkCards.some((c) => c.thumb));
          if (hasVisual) {
            e.preventDefault();
            this.toggleReveal(post.id);
          }
        }
      }
    }

    ingestSnapshot(snap) {
      if (!snap || snap.pageType === 'detail-loading') return;

      if (snap.pageType === 'dm') {
        const dm = snap.dm || {};
        this.dmBusy = false;
        let listDirty = snap.pageType !== this.lastPageType;
        let chatDirty = false;
        this.lastPageType = snap.pageType;

        if (dm.threads?.length) {
          if (JSON.stringify(this.dmThreads) !== JSON.stringify(dm.threads)) {
            this.dmThreads = dm.threads;
            listDirty = true;
          }
        }
        if (dm.activeThreadId && dm.activeThreadId !== this.dmThreadId) {
          this.dmThreadId = dm.activeThreadId;
          listDirty = true;
          chatDirty = true;
        }
        if (dm.activeChat) {
          const tid = dm.activeChat.threadId;
          const prev = tid ? (this.dmHistory.get(tid) || []) : [];
          const preferPrepend = Date.now() < this.olderWindowUntil;
          const merged = TCO.Schema.mergeDmHistory(prev, dm.activeChat.messages || [], preferPrepend);
          if (tid) this.dmHistory.set(tid, merged);
          const nextChat = { ...dm.activeChat, messages: merged };
          if (JSON.stringify(this.dmChat) !== JSON.stringify(nextChat)) {
            this.dmChat = nextChat;
            chatDirty = true;
          }
        }
        if (!this.workMode && this.folder !== 'dm') {
          this.rail = 'mail';
          this.folder = 'dm';
          listDirty = true;
          chatDirty = true;
        }
        if (this.root) {
          if (listDirty) { this.renderFolders(); this.renderList(); this.renderRibbon(); }
          if (chatDirty) this.renderReading();
        }
        return;
      }

      let listDirty = snap.pageType !== this.lastPageType;
      let readingDirty = false;
      this.lastPageType = snap.pageType;

      if (snap.pageType === 'detail' && snap.mainPost) {
        const prev = this.feedMap.get(snap.mainPost.id);
        const main = TCO.Schema.preserveVideoPosters(prev, snap.mainPost);
        if (!prev || TCO.Schema.hasPostChanged(prev, main)) {
          this.feedMap.set(main.id, main);
          if (!this.feedOrder.includes(main.id)) this.feedOrder.unshift(main.id);
          listDirty = true;
          if (this.selectedId === main.id) readingDirty = true;
        }
        if (!this.selectedId || this.loadingReplyId === main.id) {
          if (this.selectedId !== main.id) readingDirty = true;
          this.selectedId = main.id;
          this.readSet.add(main.id);
        }
        const prevReplies = this.repliesMap.get(main.id) || [];
        const byId = new Map(prevReplies.map((r) => [r.id, r]));
        const nextReplies = (snap.replies || []).map((r) => TCO.Schema.preserveVideoPosters(byId.get(r.id), r));
        const changed =
          nextReplies.length !== prevReplies.length ||
          nextReplies.some((r, idx) => !prevReplies[idx] || prevReplies[idx].id !== r.id || TCO.Schema.hasPostChanged(prevReplies[idx], r));
        if (changed || this.loadingReplyId === main.id) {
          this.repliesMap.set(main.id, nextReplies);
          this.repliesOpenSet.add(main.id);
          if (this.loadingReplyId === main.id) this.loadingReplyId = null;
          readingDirty = true;
        }
      } else if (snap.pageType === 'feed') {
        for (const p of snap.posts || []) {
          const prev = this.feedMap.get(p.id);
          if (!prev) {
            this.feedMap.set(p.id, p);
            this.feedOrder.push(p.id);
            listDirty = true;
          } else {
            const merged = TCO.Schema.preserveVideoPosters(prev, p);
            if (TCO.Schema.hasPostChanged(prev, merged)) {
              this.feedMap.set(p.id, merged);
              listDirty = true;
              if (this.selectedId === p.id) readingDirty = true;
            }
          }
        }
        if (this.loadingMore && listDirty) this.loadingMore = false;
      }

      let sideDirty = false;
      if (snap.sidebar) {
        if (snap.sidebar.trending?.length && JSON.stringify(snap.sidebar.trending) !== JSON.stringify(this.trending)) {
          this.trending = snap.sidebar.trending;
          sideDirty = true;
        }
        if (snap.sidebar.suggested?.length && JSON.stringify(snap.sidebar.suggested) !== JSON.stringify(this.suggested)) {
          this.suggested = snap.sidebar.suggested;
          sideDirty = true;
        }
      }

      if (this.root) {
        if (listDirty || sideDirty) {
          this.renderFolders();
          this.renderList();
          this.renderRibbon();
        }
        if (readingDirty || (sideDirty && this.isSidebarFolder())) {
          this.renderReading();
        }
      }
    }

    workMocks() {
      return TCO.WorkData.buildWorkItems(this.lang());
    }

    visiblePosts() {
      if (this.workMode) {
        const list = this.workMocks();
        if (!this.query) return list;
        const q = this.query.toLowerCase();
        return list.filter((m) => `${m.author.username} ${m.mockSubject} ${m.mockPreview}`.toLowerCase().includes(q));
      }
      if (this.isSidebarFolder() || this.isDm()) return [];

      const ids = this.topicScope
        ? this.feedOrder.filter((id) => !this.topicScope.known.has(id))
        : this.feedOrder;
      let list = ids.map((id) => this.feedMap.get(id)).filter(Boolean);

      if (this.rail === 'todo') {
        list = list.filter((p) => this.flagSet.has(p.id) && !this.deletedSet.has(p.id));
      } else if (this.folder === 'deleted') {
        list = list.filter((p) => this.deletedSet.has(p.id));
      } else {
        list = list.filter((p) => !this.deletedSet.has(p.id));
        if (this.folder === 'attachments') list = list.filter((p) => p.hasMedia || p.content.linkCards.length > 0);
        else if (this.folder === 'priority') list = list.filter((p) => this.flagSet.has(p.id) || p.metrics.likes >= 100 || p.metrics.replies >= 20);
        else if (this.folder === 'sent') list = list.filter((p) => p.viewerState.isLiked);
      }

      if (this.authorScope) list = list.filter((p) => p.author.username === this.authorScope);
      if (this.filterMode === 'unread') list = list.filter((p) => !this.readSet.has(p.id));
      else if (this.filterMode === 'media') list = list.filter((p) => p.hasMedia);

      if (this.query) {
        const q = this.query.toLowerCase();
        list = list.filter((p) => `${p.author.username} ${p.content.topicTag} ${p.content.text}`.toLowerCase().includes(q));
      }

      if (this.sortMode === 'likes') list = [...list].sort((a, b) => b.metrics.likes - a.metrics.likes);
      else if (this.sortMode === 'replies') list = [...list].sort((a, b) => b.metrics.replies - a.metrics.replies);

      return list;
    }

    activePost() {
      if (this.workMode) return this.workMocks().find((m) => m.id === this.workSelectedId) || null;
      return this.selectedId ? (this.feedMap.get(this.selectedId) || null) : null;
    }

    stepSelection(delta) {
      const list = this.visiblePosts();
      if (!list.length) return;
      const cur = this.workMode ? this.workSelectedId : this.selectedId;
      const idx = list.findIndex((p) => p.id === cur);
      const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      this.selectPost(list[next].id);
    }

    selectPost(id) {
      if (this.workMode) {
        this.workSelectedId = id;
        this.renderList();
        this.renderReading();
        return;
      }
      if (this.openedDetailFromFeed && TCO.Extractor.getPostDetailId() && id !== this.selectedId) {
        this.openedDetailFromFeed = false;
        this.loadingReplyId = null;
        TCO.Extractor.navigateBack();
      }
      this.rail = 'mail';
      this.selectedId = id;
      this.readSet.add(id);
      this.renderRail();
      this.renderFolders();
      this.renderRibbon();
      this.renderList();
      this.renderReading();
    }

    toggleWorkMode(force) {
      this.workMode = typeof force === 'boolean' ? force : !this.workMode;
      if (this.workMode) this.stopLiveVideo();
      this.menu = null;
      this.renderAll();
      this.toast(this.workMode ? this.t().toasts.bossOn : this.t().toasts.bossOff);
    }

    toggleReveal(key) {
      if (this.revealedSet.has(key)) this.revealedSet.delete(key);
      else this.revealedSet.add(key);
      this.renderReading();
    }

    stepLightbox(delta) {
      if (!this.lightbox?.images?.length) return;
      const n = this.lightbox.images.length;
      this.lightbox.index = (this.lightbox.index + delta + n) % n;
      this.renderModal();
    }

    pullMoreFeed() {
      if (!TCO.Extractor.isOnHomeFeed()) { this.returnHome(); return; }
      if (this.loadingMore) return;
      this.loadingMore = true;
      this.renderList();
      TCO.Extractor.scrollFeedDown();
      setTimeout(() => {
        if (this.loadingMore) {
          this.loadingMore = false;
          if (this.root) this.renderList();
        }
      }, 3200);
    }

    returnHome() {
      this.workMode = false;
      this.openedDetailFromFeed = false;
      this.loadingReplyId = null;
      this.rail = 'mail';
      this.folder = 'inbox';
      this.authorScope = '';
      this.topicScope = null;
      this.loadingMore = true;
      this.renderAll();
      if (TCO.Extractor.navigateHome()) {
        this.toast(this.t().toasts.loadingHome);
        setTimeout(() => TCO.Runtime.resync(), 450);
        setTimeout(() => TCO.Runtime.resync(), 1300);
        setTimeout(() => {
          this.loadingMore = false;
          TCO.Runtime.resync();
          if (this.root) this.renderList();
        }, 2500);
      } else {
        this.loadingMore = false;
        this.renderList();
      }
    }

    pullOlderDm(silent = false) {
      const now = Date.now();
      if (silent && now - this.lastOlderPull < 1300) return;
      this.lastOlderPull = now;
      this.olderWindowUntil = now + 4500;
      TCO.Extractor.loadOlderDm();
      if (!silent) this.toast(this.t().toasts.loadingOlder);
      setTimeout(() => TCO.Runtime.resync(), 450);
      setTimeout(() => TCO.Runtime.resync(), 1100);
      setTimeout(() => TCO.Runtime.resync(), 2000);
    }

    sendActiveDm() {
      const input = this.root?.querySelector('#tco-dm-input');
      if (!input) return;
      const text = input.value.trim();
      if (!text) return;
      const res = TCO.Extractor.sendDm(text);
      if (res?.ok) {
        input.value = '';
        if (this.dmThreadId) this.dmDrafts.delete(this.dmThreadId);
        this.toast(this.t().toasts.dmSent);
        setTimeout(() => {
          const box = this.root?.querySelector('#tco-dm-input');
          if (box && document.contains(box)) box.focus();
        }, 180);
        setTimeout(() => TCO.Runtime.resync(), 380);
        setTimeout(() => TCO.Runtime.resync(), 1000);
        setTimeout(() => TCO.Runtime.resync(), 1900);
      } else if (res?.reason !== 'busy') {
        this.toast(this.t().toasts.dmSendFail);
      }
    }

    toast(msg) {
      const el = this.root?.querySelector('#tco-toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
    }

    openMenu(anchor, items) {
      const r = anchor.getBoundingClientRect();
      this.menu = {
        top: Math.min(window.innerHeight - 170, r.bottom + 4),
        left: Math.min(window.innerWidth - 220, Math.max(8, r.left)),
        items
      };
      this.renderMenu();
    }

    dispatchAction(act, el, e) {
      const tr = this.t();
      switch (act) {
        case 'toggle-folders':
          this.folderCollapsed = !this.folderCollapsed;
          this.renderFolders();
          break;
        case 'toggle-ribbon':
          this.ribbonCollapsed = !this.ribbonCollapsed;
          this.renderRibbon();
          break;
        case 'focus-search': {
          const inp = this.root.querySelector('.tco-search-input');
          if (inp) { inp.focus(); inp.select(); }
          break;
        }
        case 'clear-search': {
          this.query = '';
          const inp = this.root.querySelector('.tco-search-input');
          if (inp) inp.value = '';
          el.style.display = 'none';
          this.renderList();
          break;
        }
        case 'home':
          if (!this.workMode && !TCO.Extractor.isOnHomeFeed()) { this.returnHome(); return; }
          this.rail = 'mail';
          this.authorScope = '';
          this.renderAll();
          break;
        case 'go-home':
          this.returnHome();
          break;
        case 'sync':
          if (this.isDm()) {
            if (!TCO.Extractor.isOnMessagesPage()) TCO.Extractor.navigateMessages();
            TCO.Runtime.resync();
            setTimeout(() => TCO.Runtime.resync(), 700);
            this.toast(tr.toasts.synced);
            break;
          }
          this.pullMoreFeed();
          TCO.Runtime.resync();
          break;
        case 'work-toggle':
          this.toggleWorkMode();
          break;
        case 'menu-file':
          this.openMenu(el, [
            { label: tr.menus.syncAll, run: () => { TCO.Runtime.resync(); this.toast(tr.toasts.synced); } },
            { label: tr.menus.loadMore, run: () => this.pullMoreFeed() },
            { label: tr.menus.switchNative, run: () => TCO.Runtime.setEnabled(false) }
          ]);
          break;
        case 'menu-view':
          this.openMenu(el, [
            { label: `${this.config.blurMedia ? '✓ ' : ''}${tr.menus.optBlur}`, run: () => TCO.Runtime.setOption('blurMedia', !this.config.blurMedia) },
            { label: `${this.config.hoverPeek ? '✓ ' : ''}${tr.menus.optPeek}`, run: () => TCO.Runtime.setOption('hoverPeek', !this.config.hoverPeek) },
            { label: `${this.config.externalPrefix ? '✓ ' : ''}${tr.menus.optPrefix}`, run: () => TCO.Runtime.setOption('externalPrefix', !this.config.externalPrefix) },
            { label: `${this.folderCollapsed ? '' : '✓ '}${tr.menus.optFolders}`, run: () => { this.folderCollapsed = !this.folderCollapsed; this.renderFolders(); } }
          ]);
          break;
        case 'menu-help':
          this.helpOpen = true;
          this.renderModal();
          break;
        case 'new-mail':
          this.rail = 'compose';
          this.renderReading();
          break;
        case 'new-mail-menu':
          this.openMenu(el, [
            { label: tr.menus.newDraft, run: () => { this.rail = 'compose'; this.renderReading(); } },
            { label: tr.menus.nativeCompose, run: () => { TCO.Runtime.setEnabled(false); setTimeout(() => TCO.Extractor.openNativeComposer(), 200); } }
          ]);
          break;
        case 'quick-steps':
          this.openMenu(el, [
            { label: tr.menus.qsSync, run: () => this.pullMoreFeed() },
            { label: tr.menus.qsBoss, run: () => this.toggleWorkMode(true) },
            { label: tr.menus.qsBlur, run: () => TCO.Runtime.setOption('blurMedia', !this.config.blurMedia) },
            { label: tr.menus.qsDisable, run: () => TCO.Runtime.setEnabled(false) }
          ]);
          break;
        case 'rail': {
          const target = el.dataset.rail;
          if (target === 'apps') {
            this.openMenu(el, [
              { label: tr.menus.switchNative, run: () => TCO.Runtime.setEnabled(false) },
              { label: tr.menus.shortcuts, run: () => { this.helpOpen = true; this.renderModal(); } }
            ]);
            return;
          }
          this.rail = target;
          if (target === 'mail') {
            this.authorScope = '';
            if (!this.workMode && !TCO.Extractor.isOnHomeFeed()) { this.returnHome(); return; }
          }
          this.renderAll();
          break;
        }
        case 'folder': {
          const target = el.dataset.folder;
          this.rail = 'mail';
          this.folder = target;
          this.authorScope = '';
          this.topicScope = null;
          if (target === 'dm') {
            if (!this.workMode && !TCO.Extractor.isOnMessagesPage()) {
              this.dmBusy = true;
              this.renderAll();
              TCO.Extractor.navigateMessages();
              setTimeout(() => TCO.Runtime.resync(), 450);
              setTimeout(() => TCO.Runtime.resync(), 1200);
              setTimeout(() => TCO.Runtime.resync(), 2400);
              return;
            }
            TCO.Runtime.resync();
            this.renderAll();
            return;
          }
          if (!this.workMode && (TCO.Extractor.isOnMessagesPage() || (target === 'inbox' && !TCO.Extractor.isOnHomeFeed()))) {
            this.returnHome();
            return;
          }
          this.renderAll();
          break;
        }
        case 'set-filter':
          this.filterMode = el.dataset.filter || 'all';
          this.renderList();
          break;
        case 'list-filter':
          this.openMenu(el, [
            { label: `${this.filterMode === 'all' ? '✓ ' : ''}${tr.menus.fAll}`, run: () => { this.filterMode = 'all'; this.renderList(); } },
            { label: `${this.filterMode === 'unread' ? '✓ ' : ''}${tr.menus.fUnread}`, run: () => { this.filterMode = 'unread'; this.renderList(); } },
            { label: `${this.filterMode === 'media' ? '✓ ' : ''}${tr.menus.fMedia}`, run: () => { this.filterMode = 'media'; this.renderList(); } }
          ]);
          break;
        case 'list-sort':
          this.openMenu(el, [
            { label: `${this.sortMode === 'default' ? '✓ ' : ''}${tr.menus.sDate}`, run: () => { this.sortMode = 'default'; this.renderList(); } },
            { label: `${this.sortMode === 'likes' ? '✓ ' : ''}${tr.menus.sLikes}`, run: () => { this.sortMode = 'likes'; this.renderList(); } },
            { label: `${this.sortMode === 'replies' ? '✓ ' : ''}${tr.menus.sReplies}`, run: () => { this.sortMode = 'replies'; this.renderList(); } }
          ]);
          break;
        case 'select-mail':
          this.selectPost(el.dataset.id);
          break;
        case 'select-side':
          this.selectedSideId = el.dataset.sideId;
          this.renderList();
          this.renderReading();
          break;
        case 'side-open': {
          const item = (this.folder === 'trending' ? this.trending : this.suggested).find((i) => i.id === this.selectedSideId);
          if (!item || !TCO.Extractor.openSidebarEntry(item.id)) break;
          this.folder = 'inbox';
          if (item.kind === 'suggested') {
            this.topicScope = null;
            this.authorScope = item.username;
          } else {
            this.authorScope = '';
            this.topicScope = { label: item.title, known: new Set(this.feedOrder) };
          }
          this.renderAll();
          setTimeout(() => TCO.Runtime.resync(), 600);
          setTimeout(() => TCO.Runtime.resync(), 1600);
          break;
        }
        case 'side-follow': {
          const item = this.suggested.find((i) => i.id === this.selectedSideId);
          if (item && TCO.Extractor.followSidebarEntry(item.id)) {
            setTimeout(() => TCO.Runtime.resync(), 600);
          }
          break;
        }
        case 'select-dm': {
          const tid = el.dataset.tid;
          if (!tid) break;
          this.rail = 'mail';
          this.folder = 'dm';
          this.dmThreadId = tid;
          this.dmBusy = true;
          this.lastReadingFp = '';
          TCO.Extractor.openDmThread(tid);
          this.renderList();
          this.renderReading();
          setTimeout(() => TCO.Runtime.resync(), 350);
          setTimeout(() => TCO.Runtime.resync(), 1000);
          setTimeout(() => TCO.Runtime.resync(), 2100);
          break;
        }
        case 'dm-older':
          this.pullOlderDm(false);
          break;
        case 'dm-send':
          this.sendActiveDm();
          break;
        case 'dm-unsend': {
          const mid = el.dataset.mid;
          if (!mid) break;
          if (this.confirmUnsendId !== mid) {
            this.confirmUnsendId = mid;
            clearTimeout(this.unsendTimer);
            this.unsendTimer = setTimeout(() => {
              if (this.confirmUnsendId === mid) {
                this.confirmUnsendId = null;
                this.renderReading();
              }
            }, 3500);
            this.renderReading();
            break;
          }
          clearTimeout(this.unsendTimer);
          this.confirmUnsendId = null;
          this.renderReading();
          this.toast(tr.toasts.unsending);
          Promise.resolve(TCO.Extractor.unsendDm(mid)).then((res) => {
            if (res?.ok) {
              this.toast(tr.toasts.unsent);
              setTimeout(() => TCO.Runtime.resync(), 350);
              setTimeout(() => TCO.Runtime.resync(), 1000);
              setTimeout(() => TCO.Runtime.resync(), 2000);
            } else {
              this.toast(tr.toasts.unsendFail);
            }
          });
          break;
        }
        case 'close-reading':
          if (this.isDm()) {
            this.dmThreadId = null;
            this.dmChat = null;
            this.lastReadingFp = '';
            this.renderList();
            this.renderReading();
            break;
          }
          if (this.openedDetailFromFeed && TCO.Extractor.getPostDetailId()) {
            this.openedDetailFromFeed = false;
            TCO.Extractor.navigateBack();
          }
          if (this.workMode) this.workSelectedId = null;
          else this.selectedId = null;
          this.renderRibbon();
          this.renderList();
          this.renderReading();
          break;
        case 'mark-read': {
          const sel = this.activePost();
          if (this.workMode) { this.toast(tr.toasts.markedRead); break; }
          if (sel) {
            if (this.readSet.has(sel.id)) { this.readSet.delete(sel.id); this.toast(tr.toasts.markedUnread); }
            else { this.readSet.add(sel.id); this.toast(tr.toasts.markedRead); }
          } else {
            this.visiblePosts().forEach((p) => this.readSet.add(p.id));
            this.toast(tr.toasts.allRead);
          }
          this.renderFolders();
          this.renderList();
          break;
        }
        case 'delete-sel': {
          const sel = this.activePost();
          if (!sel || this.workMode) break;
          if (this.folder === 'deleted') {
            this.deletedSet.delete(sel.id);
            this.toast(tr.toasts.restored);
          } else {
            this.deletedSet.add(sel.id);
            this.selectedId = null;
            this.toast(tr.toasts.deleted);
          }
          this.renderAll();
          break;
        }
        case 'flag': {
          const id = el.dataset.id || this.selectedId;
          if (!id || this.workMode) break;
          if (this.flagSet.has(id)) { this.flagSet.delete(id); this.toast(tr.toasts.unflagged); }
          else { this.flagSet.add(id); this.toast(tr.toasts.flagged); }
          this.renderFolders();
          this.renderList();
          this.renderReading();
          break;
        }
        case 'summary': {
          const id = el.dataset.id;
          if (this.summarySet.has(id)) this.summarySet.delete(id);
          else this.summarySet.add(id);
          this.renderReading();
          break;
        }
        case 'reveal':
          this.toggleReveal(el.dataset.key);
          break;
        case 'lightbox': {
          const id = el.dataset.id;
          const idx = Number(el.dataset.idx || 0);
          const src =
            this.feedMap.get(id) ||
            Array.from(this.repliesMap.values()).flat().find((r) => r.id === id) ||
            (this.dmChat?.messages || []).find((m) => m.id === id);
          const imgs = (src?.content?.media || src?.media || []).filter((m) => m.type === 'image');
          if (imgs.length) {
            this.lightbox = { images: imgs, index: idx };
            this.renderModal();
          }
          break;
        }
        case 'lb-prev': e.stopPropagation(); this.stepLightbox(-1); break;
        case 'lb-next': e.stopPropagation(); this.stepLightbox(1); break;
        case 'close-modal':
          if (el.classList.contains('tco-backdrop') && e.target !== el) return;
          this.helpOpen = false;
          this.lightbox = null;
          this.renderModal();
          break;
        case 'like': {
          if (this.workMode) break;
          const res = TCO.Extractor.triggerPostAction(el.dataset.id, 'like');
          this.toast(res?.ok ? tr.toasts.liked : tr.toasts.likeFail);
          if (res?.ok) setTimeout(() => TCO.Runtime.resync(), 350);
          break;
        }
        case 'repost': {
          const id = el.dataset.id || this.selectedId;
          if (!id || this.workMode) break;
          const res = TCO.Extractor.triggerPostAction(id, 'repost');
          this.toast(res?.ok ? tr.toasts.reposted : tr.toasts.repostFail);
          if (res?.ok) setTimeout(() => TCO.Runtime.resync(), 400);
          break;
        }
        case 'copy-link': {
          const url = el.dataset.url || this.activePost()?.url;
          if (url && navigator.clipboard) {
            navigator.clipboard.writeText(url).then(() => this.toast(tr.toasts.copied)).catch(() => {});
          }
          break;
        }
        case 'load-replies': {
          const id = el.dataset.id || this.selectedId;
          const post = id ? this.feedMap.get(id) : null;
          if (!post) break;
          if (this.repliesOpenSet.has(id) && this.repliesMap.has(id)) {
            this.repliesOpenSet.delete(id);
            if (this.openedDetailFromFeed && TCO.Extractor.getPostDetailId() === id) {
              this.openedDetailFromFeed = false;
              TCO.Extractor.navigateBack();
            }
            this.renderReading();
            break;
          }
          this.repliesOpenSet.add(id);
          if (TCO.Extractor.getPostDetailId() === id) {
            TCO.Runtime.resync();
            this.renderReading();
            break;
          }
          this.loadingReplyId = id;
          this.openedDetailFromFeed = true;
          this.renderReading();
          TCO.Extractor.openPostDetail(post);
          setTimeout(() => {
            if (this.loadingReplyId === id) {
              this.loadingReplyId = null;
              TCO.Runtime.resync();
              this.renderReading();
            }
          }, 4200);
          break;
        }
        case 'expand-sub': {
          const rid = el.dataset.rid;
          const res = TCO.Extractor.expandSubReplies(rid);
          if (res?.ok) {
            setTimeout(() => TCO.Runtime.resync(), 450);
            setTimeout(() => TCO.Runtime.resync(), 1300);
          } else {
            const obj = Array.from(this.repliesMap.values()).flat().find((r) => r.id === rid);
            if (obj) {
              this.openedDetailFromFeed = true;
              this.loadingReplyId = obj.id;
              this.selectedId = obj.id;
              TCO.Extractor.openPostDetail(obj);
            }
          }
          break;
        }
        case 'more-replies':
          TCO.Extractor.loadMoreReplies();
          this.toast(tr.toasts.loadingReplies);
          setTimeout(() => TCO.Runtime.resync(), 700);
          setTimeout(() => TCO.Runtime.resync(), 1700);
          break;
        case 'filter-author': {
          const u = el.dataset.author;
          this.authorScope = this.authorScope === u ? '' : u;
          this.rail = 'mail';
          this.renderAll();
          break;
        }
        case 'clear-scope':
          this.authorScope = '';
          this.topicScope = null;
          this.renderList();
          break;
        case 'load-more':
          this.pullMoreFeed();
          break;
        case 'discard-compose':
          this.rail = 'mail';
          this.renderReading();
          break;
        case 'save-draft':
          this.toast(tr.toasts.draftSaved);
          break;
        case 'vid-toggle': {
          e.stopPropagation();
          const wrap = el.closest('.tco-live-video');
          if (el.dataset.vkey && wrap) this.toggleLiveVideo(el.dataset.vkey, wrap);
          break;
        }
        case 'vid-mute': {
          e.stopPropagation();
          const wrap = el.closest('.tco-live-video');
          if (el.dataset.vkey && wrap) this.toggleLiveMute(el.dataset.vkey, wrap);
          break;
        }
        case 'vid-full': {
          e.stopPropagation();
          const wrap = el.closest('.tco-live-video');
          if (wrap) {
            if (document.fullscreenElement === wrap) document.exitFullscreen?.().catch(() => {});
            else wrap.requestFullscreen?.().catch(() => {});
          }
          break;
        }
      }
    }

    // ---- Rendering ----
    renderAll() {
      if (!this.root) return;
      this.lastReadingFp = '';
      const tr = this.t();
      const inp = this.root.querySelector('.tco-search-input');
      if (inp) inp.placeholder = tr.searchPlaceholder;
      const clr = this.root.querySelector('.tco-search-clear');
      if (clr) clr.title = tr.clearSearch;

      const prof = this.root.querySelector('#tco-profile');
      if (prof) {
        const name = (this.config.displayName || '').trim();
        const acct = this.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail;
        const ch = /^[A-Za-z0-9]/.test(name) ? name[0] : (acct[0] || 'C');
        prof.textContent = ch.toUpperCase();
        prof.title = `${name || acct}\n${acct}`;
      }

      this.renderRail();
      this.renderRibbon();
      this.renderFolders();
      this.renderList();
      this.renderReading();
      this.renderStatus();
      this.renderModal();
      this.renderMenu();
    }

    renderStatus() {
      const bar = this.root?.querySelector('#tco-status');
      if (!bar) return;
      const tr = this.t().status;
      const items = this.workMode
        ? this.workMocks()
        : this.isDm()
          ? this.dmThreads
          : this.feedOrder.map((id) => this.feedMap.get(id)).filter((p) => p && !this.deletedSet.has(p.id));
      const unread = this.workMode || this.isDm()
        ? items.filter((m) => m.unread).length
        : items.filter((p) => !this.readSet.has(p.id)).length;
      setMarkup(bar, `
        <div class="tco-status-group">
          <span>${tr.items(items.length)}</span>
          <span>${tr.unread(unread)}</span>
        </div>
        <div class="tco-status-group">
          <span>${this.loadingMore ? tr.updating : tr.upToDate}</span>
          <span>${tr.connected}</span>
          <span class="tco-zoom"><span>-</span><span class="tco-zoom-track"><span class="tco-zoom-thumb"></span></span><span>+</span><span>100%</span></span>
        </div>
      `);
    }

    renderRail() {
      const el = this.root?.querySelector('#tco-rail');
      if (!el) return;
      const r = this.t().rail;
      setMarkup(el, `
        <button class="tco-rail-btn ${this.rail === 'mail' ? 'active' : ''}" data-act="rail" data-rail="mail" title="${r.mail}">${SVG.railMail}</button>
        <button class="tco-rail-btn ${this.rail === 'calendar' ? 'active' : ''}" data-act="rail" data-rail="calendar" title="${r.calendar}">${SVG.railCal}</button>
        <button class="tco-rail-btn ${this.rail === 'contacts' ? 'active' : ''}" data-act="rail" data-rail="contacts" title="${r.people}">${SVG.railPeople}</button>
        <button class="tco-rail-btn ${this.rail === 'todo' ? 'active' : ''}" data-act="rail" data-rail="todo" title="${r.tasks}">${SVG.railTasks}</button>
        <button class="tco-rail-btn" data-act="folder" data-folder="priority" title="${r.notes}">${SVG.railNotes}</button>
        <div class="tco-rail-spacer"></div>
        <button class="tco-rail-btn" data-act="rail" data-rail="apps" data-dd="1" title="${r.more}">${SVG.railApps}</button>
      `);
    }

    renderRibbon() {
      const host = this.root?.querySelector('#tco-ribbon');
      if (!host) return;
      const tr = this.t();
      const rb = tr.ribbon;
      const sel = this.activePost();
      const hasSel = Boolean(sel);
      const flagged = sel && !this.workMode && this.flagSet.has(sel.id);
      const esc = TCO.escapeHtml;

      setMarkup(host, `
        <div class="tco-tabbar">
          <button class="tco-tab" data-act="menu-file" data-dd="1">${tr.tabs.file}</button>
          <button class="tco-tab active" data-act="home">${tr.tabs.home}</button>
          <button class="tco-tab" data-act="sync">${tr.tabs.sendReceive}</button>
          <button class="tco-tab" data-act="toggle-folders">${tr.tabs.folder}</button>
          <button class="tco-tab" data-act="menu-view" data-dd="1">${tr.tabs.view}</button>
          <button class="tco-tab" data-act="menu-help">${tr.tabs.help}</button>
        </div>
        <div class="tco-ribbon-card ${this.ribbonCollapsed ? 'collapsed' : ''}">
          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="new-mail" title="${rb.newEmail.join(' ')}">
                <span class="tco-rbtn-icon">${SVG.newMail}</span>
                <span class="tco-rbtn-label"><span>${rb.newEmail[0]}</span><span>${rb.newEmail[1]}</span></span>
              </button>
              <button class="tco-rbtn" data-act="new-mail-menu" data-dd="1" title="${rb.newItems.join(' ')}">
                <span class="tco-rbtn-icon">${SVG.newItems}</span>
                <span class="tco-rbtn-label"><span>${rb.newItems[0]}</span><span class="tco-inline-caret">${rb.newItems[1]} ${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpNew}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <div class="tco-mini-stack">
                <button class="tco-mini-btn" data-act="mark-read" title="${rb.ignore}">${SVG.miniIgnore}</button>
                <button class="tco-mini-btn" data-act="delete-sel" title="${rb.cleanup}">${SVG.miniClean}${SVG.chevDown}</button>
                <button class="tco-mini-btn" data-act="list-filter" data-dd="1" title="${rb.junk}">${SVG.miniJunk}${SVG.chevDown}</button>
              </div>
              <button class="tco-rbtn" data-act="delete-sel" ${hasSel ? '' : 'disabled'} title="${rb.delete}">
                <span class="tco-rbtn-icon">${SVG.delBig}</span>
                <span class="tco-rbtn-label"><span>${rb.delete}</span></span>
              </button>
              <button class="tco-rbtn" data-act="delete-sel" ${hasSel ? '' : 'disabled'} title="${rb.archive}">
                <span class="tco-rbtn-icon">${SVG.archiveBig}</span>
                <span class="tco-rbtn-label"><span>${rb.archive}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpDelete}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="load-replies" data-id="${esc(sel?.id || '')}" ${hasSel && !this.workMode ? '' : 'disabled'} title="${rb.reply}">
                <span class="tco-rbtn-icon">${SVG.replyBig}</span>
                <span class="tco-rbtn-label"><span>${rb.reply}</span></span>
              </button>
              <button class="tco-rbtn" data-act="repost" data-id="${esc(sel?.id || '')}" ${hasSel && !this.workMode ? '' : 'disabled'} title="${rb.replyAll.join(' ')}">
                <span class="tco-rbtn-icon">${SVG.replyAllBig}</span>
                <span class="tco-rbtn-label"><span>${rb.replyAll[0]}</span><span>${rb.replyAll[1]}</span></span>
              </button>
              <button class="tco-rbtn" data-act="copy-link" data-url="${esc(sel?.url || '')}" ${hasSel && !this.workMode ? '' : 'disabled'} title="${rb.forward}">
                <span class="tco-rbtn-icon">${SVG.forwardBig}</span>
                <span class="tco-rbtn-label"><span>${rb.forward}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpRespond}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="quick-steps" data-dd="1" title="${rb.grpQuickSteps}">
                <span class="tco-rbtn-icon">${SVG.quickSteps}</span>
                <span class="tco-rbtn-label"><span>${rb.quickSteps[0]}</span><span class="tco-inline-caret">${rb.quickSteps[1]} ${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption"><span>${rb.grpQuickSteps}</span>${SVG.launcher}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-filter" data-dd="1" title="${rb.move}">
                <span class="tco-rbtn-icon">${SVG.moveBig}</span>
                <span class="tco-rbtn-label"><span>${rb.move}</span><span class="tco-rbtn-caret">${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpMove}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="mark-read" title="${rb.unreadRead.join(' ')}">
                <span class="tco-rbtn-icon">${SVG.markReadBig}</span>
                <span class="tco-rbtn-label"><span>${rb.unreadRead[0]}</span><span>${rb.unreadRead[1]}</span></span>
              </button>
              <button class="tco-rbtn ${flagged ? 'active' : ''}" data-act="flag" data-id="${esc(sel?.id || '')}" ${hasSel && !this.workMode ? '' : 'disabled'} title="${rb.followUp}">
                <span class="tco-rbtn-icon">${SVG.tagsBig}</span>
                <span class="tco-rbtn-label"><span>${rb.followUp}</span><span class="tco-rbtn-caret">${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpTags}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="focus-search" title="${rb.find}">
                <span class="tco-rbtn-icon">${SVG.findBig}</span>
                <span class="tco-rbtn-label"><span>${rb.find}</span><span class="tco-rbtn-caret">${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpFind}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="list-sort" data-dd="1" title="${rb.readAloud.join(' ')}">
                <span class="tco-rbtn-icon">${SVG.readAloud}</span>
                <span class="tco-rbtn-label"><span>${rb.readAloud[0]}</span><span>${rb.readAloud[1]}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpSpeech}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn" data-act="menu-view" data-dd="1" title="${rb.translate}">
                <span class="tco-rbtn-icon">${SVG.translate}</span>
                <span class="tco-rbtn-label"><span>${rb.translate}</span><span class="tco-rbtn-caret">${SVG.chevDown}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpLanguage}</div>
          </div>

          <div class="tco-group">
            <div class="tco-group-row">
              <button class="tco-rbtn ${this.workMode ? 'active' : ''}" data-act="work-toggle" title="${rb.workOffline.join(' ')} (Esc)">
                <span class="tco-rbtn-icon">${SVG.workOffline}</span>
                <span class="tco-rbtn-label"><span>${rb.workOffline[0]}</span><span>${rb.workOffline[1]}</span></span>
              </button>
            </div>
            <div class="tco-group-caption">${rb.grpPrefs}</div>
          </div>

          <button class="tco-ribbon-toggle" data-act="toggle-ribbon" title="${this.ribbonCollapsed ? rb.expandRibbon : rb.collapseRibbon}">
            ${this.ribbonCollapsed ? SVG.chevDown : SVG.chevUp}
          </button>
        </div>
      `);
    }

    renderFolders() {
      const pane = this.root?.querySelector('#tco-folders');
      if (!pane) return;
      pane.classList.toggle('collapsed', this.folderCollapsed);

      const f = this.t().folders;
      const active = this.feedOrder.map((id) => this.feedMap.get(id)).filter((p) => p && !this.deletedSet.has(p.id));
      const unread = this.workMode ? this.workMocks().filter((m) => m.unread).length : active.filter((p) => !this.readSet.has(p.id)).length;
      const prio = this.workMode ? 4 : active.filter((p) => this.flagSet.has(p.id) || p.metrics.likes >= 100 || p.metrics.replies >= 20).length;
      const att = this.workMode ? 12 : active.filter((p) => p.hasMedia || p.content.linkCards.length > 0).length;
      const del = this.workMode ? 2 : this.deletedSet.size;
      const dmUnread = this.workMode ? 0 : this.dmThreads.filter((t) => t.unread).length;
      const dmBadge = dmUnread || (this.workMode ? '' : this.dmThreads.length || '');
      const acct = TCO.escapeHtml(this.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail);

      const item = (id, icon, label, badge = '', muted = false) => `
        <button class="tco-folder-btn ${this.folder === id && this.rail === 'mail' ? 'active' : ''}" data-act="folder" data-folder="${id}">
          ${icon}
          <span class="tco-folder-name">${label}</span>
          <span class="tco-folder-badge ${muted ? 'muted' : ''}">${badge || ''}</span>
        </button>`;

      setMarkup(pane, `
        <div class="tco-folder-top">
          <button class="tco-folder-collapse" data-act="toggle-folders" title="${this.folderCollapsed ? f.expandPane : f.collapsePane}">
            ${this.folderCollapsed ? SVG.chevRight : SVG.chevLeft}
          </button>
        </div>
        <div class="tco-folder-tree">
          <div class="tco-folder-heading">${SVG.chevDown}<span>${f.favorites}</span></div>
          ${item('inbox', SVG.inbox, f.inbox, unread)}
          ${this.workMode ? '' : item('dm', SVG.dm, f.dm, dmBadge)}
          ${item('sent', SVG.sent, f.sent)}
          ${item('deleted', SVG.trash, f.deleted, del)}
          ${item('priority', SVG.folder, f.priority, prio)}
          ${item('attachments', SVG.folderAccent, f.attachments, att)}
          ${this.workMode ? '' : item('trending', SVG.folder, f.trending, this.trending.length)}
          ${this.workMode ? '' : item('suggested', SVG.folder, f.suggested, this.suggested.length)}

          <div class="tco-folder-sep"></div>

          <div class="tco-folder-heading">${SVG.chevDown}<span title="${acct}">${acct}</span></div>
          ${item('inbox', SVG.inbox, f.inbox, unread)}
          <button class="tco-folder-btn ${this.rail === 'compose' ? 'active' : ''}" data-act="new-mail">
            ${SVG.draft}<span class="tco-folder-name">${f.drafts}</span><span class="tco-folder-badge muted">[1]</span>
          </button>
          ${item('sent', SVG.sent, f.sent)}
          ${item('deleted', SVG.trash, f.deleted, del)}
          <button class="tco-folder-btn" data-act="work-toggle">
            ${SVG.folder}<span class="tco-folder-name">${f.notices}</span><span class="tco-folder-badge muted">3</span>
          </button>
        </div>
      `);
      this.renderStatus();
    }

    renderList() {
      const head = this.root?.querySelector('#tco-list-head');
      const scroll = this.root?.querySelector('#tco-list-scroll');
      if (!head || !scroll) return;

      const tr = this.t();
      const fl = tr.folders;
      const ls = tr.list;
      const esc = TCO.escapeHtml;

      const titles = {
        inbox: fl.inbox,
        dm: fl.dm,
        sent: fl.sent,
        deleted: fl.deleted,
        priority: fl.priority,
        attachments: fl.attachments,
        trending: fl.trending,
        suggested: fl.suggested
      };
      const title =
        this.rail === 'todo' ? fl.flagged :
        this.rail === 'contacts' ? fl.contacts :
        this.authorScope ? `@${this.authorScope}` :
        this.topicScope ? `# ${this.topicScope.label}` :
        titles[this.folder] || fl.inbox;

      const sortText = this.sortMode === 'likes' ? ls.byLikes : this.sortMode === 'replies' ? ls.byReplies : ls.byDate;
      const showTabs = this.folder === 'inbox' && this.rail === 'mail' && !this.authorScope && !this.topicScope;

      setMarkup(head, `
        <div class="tco-list-title-row">
          ${showTabs ? `
            <div class="tco-list-tabs">
              <button class="tco-list-tab ${this.filterMode !== 'unread' ? 'active' : ''}" data-act="set-filter" data-filter="all">${ls.all}</button>
              <button class="tco-list-tab ${this.filterMode === 'unread' ? 'active' : ''}" data-act="set-filter" data-filter="unread">${ls.unread}</button>
            </div>
          ` : `<span class="tco-list-title">${esc(title)}</span>`}
          ${this.authorScope || this.topicScope ? `<button class="tco-btn" data-act="clear-scope" style="height:22px;font-size:11px">${ls.all}</button>` : ''}
        </div>
        <div class="tco-list-tools">
          <button class="tco-sort-pill" data-act="list-sort" data-dd="1" title="${ls.sortBtn}"><span>${sortText}</span>${SVG.chevDown}</button>
          <button class="tco-icon-btn" data-act="sync" title="${ls.syncBtn}">${SVG.refresh}</button>
          <button class="tco-icon-btn ${this.filterMode !== 'all' ? 'active' : ''}" data-act="list-filter" data-dd="1" title="${ls.filterBtn}">${SVG.filter}</button>
        </div>
      `);

      // Direct Messages list
      if (this.isDm()) {
        let list = this.dmThreads;
        if (this.query) {
          const q = this.query.toLowerCase();
          list = list.filter((t) => `${t.name} ${t.preview}`.toLowerCase().includes(q));
        }
        if (!list.length) {
          setMarkup(scroll, `
            <div class="tco-empty">
              <div>${this.dmBusy ? ls.loadingDm : ls.emptyDm}</div>
              <div style="margin-top:8px;font-size:12px">${ls.dmHint}</div>
              <div style="margin-top:12px"><button class="tco-btn" data-act="sync">${ls.refreshDm}</button></div>
            </div>
          `);
          this.renderStatus();
          return;
        }
        reconcileChildren(scroll, list.map((t) => ({
          key: `dm:${t.id}`,
          html: `
            <div class="tco-row ${t.unread ? 'unread' : ''} ${t.id === this.dmThreadId ? 'selected' : ''}" data-act="select-dm" data-tid="${esc(t.id)}">
              <div class="tco-row-chev">${SVG.chevRight}</div>
              <div class="tco-row-main">
                <div class="tco-row-top">
                  <span class="tco-row-sender">${esc(t.name)}</span>
                  <span class="tco-row-time">${esc(t.timeLabel)}</span>
                </div>
                <div class="tco-row-mid"><span class="tco-row-subject">${ls.dmSub}</span></div>
                <div class="tco-row-preview">${esc(t.preview || ls.dmClick)}</div>
              </div>
            </div>
          `
        })));
        this.renderStatus();
        return;
      }

      // Sidebar folder (Trending / Suggested)
      if (this.isSidebarFolder()) {
        const items = this.folder === 'trending' ? this.trending : this.suggested;
        if (!items.length) {
          setMarkup(scroll, `<div class="tco-empty">${ls.emptySidebar}</div>`);
          return;
        }
        reconcileChildren(scroll, items.map((it) => ({
          key: it.id,
          html: `
            <div class="tco-row ${it.id === this.selectedSideId ? 'selected' : ''}" data-act="select-side" data-side-id="${esc(it.id)}">
              <div class="tco-row-chev">${SVG.chevRight}</div>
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
        return;
      }

      // Contacts rail
      if (this.rail === 'contacts' && !this.workMode) {
        const counts = new Map();
        for (const id of this.feedOrder) {
          const p = this.feedMap.get(id);
          if (p) counts.set(p.author.username, (counts.get(p.author.username) || 0) + 1);
        }
        const entries = Array.from(counts.entries());
        setMarkup(scroll, entries.length
          ? entries.map(([u, cnt]) => `
              <div class="tco-row" data-act="filter-author" data-author="${esc(u)}">
                <div class="tco-avatar sm" style="background:${TCO.hashColor(u)}">${esc((u[0] || 'U').toUpperCase())}</div>
                <div class="tco-row-main">
                  <div class="tco-row-top"><span class="tco-row-sender">${esc(u)}</span><span class="tco-row-time">${cnt} ${ls.msgsUnit}</span></div>
                  <div class="tco-row-preview">${esc(u)}@threads.mail</div>
                </div>
              </div>
            `).join('')
          : `<div class="tco-empty">${ls.emptyContacts}</div>`);
        return;
      }

      // Mail feed
      const posts = this.visiblePosts();
      if (!posts.length) {
        setMarkup(scroll, `
          <div class="tco-empty">
            <div>${this.feedOrder.length === 0 ? ls.emptyInitial : ls.emptyFolder}</div>
            <div style="margin-top:12px"><button class="tco-btn" data-act="load-more">${ls.loadMore}</button></div>
          </div>
        `);
        this.renderStatus();
        return;
      }

      const order = ['today', 'yesterday', 'week', 'older'];
      let groups = [];
      if (!this.workMode && this.sortMode === 'default') {
        for (const p of posts) {
          const b = TCO.computeBucket(p.timestamp);
          const last = groups[groups.length - 1];
          if (last && last.bucket === b) last.items.push(p);
          else groups.push({ bucket: b, items: [p] });
        }
      } else {
        const map = new Map(order.map((b) => [b, []]));
        for (const p of posts) map.get(TCO.computeBucket(p.timestamp)).push(p);
        groups = order.map((b) => ({ bucket: b, items: map.get(b) })).filter((g) => g.items.length);
      }

      const selId = this.workMode ? this.workSelectedId : this.selectedId;
      const offHome = !this.workMode && !TCO.Extractor.isOnHomeFeed();
      const blocks = [];

      if (offHome) {
        blocks.push({
          key: 'subpage',
          html: `
            <div class="tco-subpage-bar">
              <span>${ls.subpageHint}</span>
              <button class="tco-primary-sm" data-act="go-home">${ls.backInbox}</button>
            </div>
          `
        });
      }

      for (const { bucket, items } of groups) {
        blocks.push({
          key: `h:${bucket}:${items[0].id}`,
          html: `<div class="tco-bucket">${SVG.chevDown}<span>${tr.buckets[bucket] || bucket}</span></div>`
        });
        for (const p of items) {
          const unread = p.isWorkMock ? Boolean(p.unread) : !this.readSet.has(p.id);
          const flagged = !p.isWorkMock && this.flagSet.has(p.id);
          const subj = TCO.deriveSubject(p, this.config);
          const prev = TCO.derivePreview(p, this.lang());
          const ts = TCO.formatTimestamp(p.timestamp, this.lang(), p.rawTime);

          blocks.push({
            key: `p:${p.id}`,
            html: `
              <div class="tco-row ${unread ? 'unread' : ''} ${p.id === selId ? 'selected' : ''}" data-act="select-mail" data-id="${esc(p.id)}">
                <div class="tco-row-chev">${SVG.chevRight}</div>
                <div class="tco-row-main">
                  <div class="tco-row-top">
                    <span class="tco-row-sender">${esc(p.author.username)}</span>
                    <span class="tco-row-badges">${p.hasMedia ? SVG.clip : ''}${flagged ? SVG.flagOn : ''}</span>
                  </div>
                  <div class="tco-row-mid">
                    <span class="tco-row-subject">${esc(subj)}</span>
                    <span class="tco-row-time">${esc(ts.short)}</span>
                  </div>
                  <div class="tco-row-preview">${esc(prev)}</div>
                </div>
              </div>
            `
          });
        }
      }

      if (!this.workMode) {
        blocks.push({
          key: 'footer',
          html: `
            <div class="tco-list-footer">
              <button class="tco-btn" data-act="${offHome ? 'go-home' : 'load-more'}">
                ${this.loadingMore ? ls.syncingMore : offHome ? ls.returnInboxMore : ls.loadMore}
              </button>
            </div>
          `
        });
      }

      reconcileChildren(scroll, blocks);
      this.renderStatus();
    }

    renderReading() {
      const pane = this.root?.querySelector('#tco-reading');
      if (!pane) return;
      const rd = this.t().reading;
      const esc = TCO.escapeHtml;
      const lang = this.lang();

      if (this.rail === 'calendar') {
        const fp = `cal:${lang}`;
        if (this.lastReadingFp === fp) return;
        this.lastReadingFp = fp;
        this.stopLiveVideo();
        pane.classList.remove('empty');
        const dateStr = new Date().toLocaleDateString(lang === 'zh-Hant' ? 'zh-TW' : 'en-US', {
          year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
        });
        const events = TCO.WorkData.buildWorkCalendar(lang);
        pane.innerHTML = `
          <div class="tco-card">
            <div class="tco-subject-bar"><div class="tco-subject-text">${esc(rd.calendarTitle(dateStr))}</div></div>
            <div class="tco-cal-wrap">
              ${events.map((ev) => `
                <div class="tco-cal-card">
                  <div class="tco-cal-accent" style="background:${ev.color}"></div>
                  <div>
                    <div style="font-size:12px;color:var(--tco-ink-muted)">${esc(ev.time)}</div>
                    <div style="font-size:14px;font-weight:600;margin:2px 0">${esc(ev.title)}</div>
                    <div style="font-size:12.5px;color:var(--tco-ink-secondary)">${esc(ev.location)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        return;
      }

      if (this.rail === 'compose') {
        const fp = `compose:${lang}`;
        if (this.lastReadingFp === fp) return;
        this.lastReadingFp = fp;
        this.stopLiveVideo();
        pane.classList.remove('empty');
        pane.innerHTML = `
          <div class="tco-card">
            <div class="tco-subject-bar" style="display:flex;justify-content:space-between;align-items:center">
              <div class="tco-subject-text">${rd.newMessage}</div>
              <div style="display:flex;gap:8px">
                <button class="tco-btn" data-act="save-draft">${rd.saveDraft}</button>
                <button class="tco-btn" data-act="discard-compose">${rd.close}</button>
              </div>
            </div>
            <div class="tco-compose-wrap">
              <div class="tco-compose-row"><label>${rd.toField}</label><input type="text" placeholder="${rd.toPh}" /></div>
              <div class="tco-compose-row"><label>${rd.ccField}</label><input type="text" placeholder="${rd.ccPh}" /></div>
              <div class="tco-compose-row"><label>${rd.subjField}</label><input type="text" placeholder="${rd.subjPh}" /></div>
              <textarea class="tco-compose-area" placeholder="${rd.composePh}"></textarea>
            </div>
          </div>
        `;
        return;
      }

      // Direct Messages conversation view
      if (this.isDm()) {
        const tid = this.dmThreadId || this.dmChat?.threadId || '';
        if (!tid) {
          if (this.lastReadingFp === 'dm:empty') return;
          this.lastReadingFp = 'dm:empty';
          this.stopLiveVideo();
          pane.classList.add('empty');
          pane.innerHTML = '';
          return;
        }
        const revealKey = `dm:${tid}`;
        const revealed = !this.config.blurMedia || this.revealedSet.has(revealKey);
        const chat = this.dmChat && this.dmChat.threadId === tid ? this.dmChat : null;
        const msgs = chat?.messages || [];
        const partner = chat?.partnerName || this.dmThreads.find((t) => t.id === tid)?.name || 'Direct Message';
        const partnerHandle = chat?.partnerUsername || '';
        const canReply = Boolean(chat?.canReply);
        const hasDmMedia = msgs.some((m) => m.hasMedia || (m.sharedPosts || []).some((s) => s.thumb));

        const fp = [
          lang, tid, partner, partnerHandle, canReply, revealed, this.config.hoverPeek,
          this.dmBusy, this.confirmUnsendId || '',
          msgs.map((m) => `${m.id}:${m.isSelf}:${m.text.length}:${m.media.length}:${m.sharedPosts.length}`).join('|')
        ].join('§');
        if (this.lastReadingFp === fp) return;
        this.lastReadingFp = fp;
        pane.classList.remove('empty');

        const buildMsgs = () => {
          if (!msgs.length) return `<div class="tco-empty">${this.dmBusy ? rd.dmLoading : rd.dmEmpty}</div>`;
          const blurCls = revealed ? '' : `blurred ${this.config.hoverPeek ? 'peek' : ''}`;
          return msgs.map((m) => {
            if (m.kind === 'divider') return `<div class="tco-dm-divider"><span>${esc(m.text)}</span></div>`;
            const who = m.isSelf ? rd.you : partner;
            const shared = (m.sharedPosts || []).map((sp) => `
              <a class="tco-link-card" href="${esc(sp.url)}" target="_blank" rel="noopener noreferrer">
                ${sp.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(sp.thumb)}" alt="" loading="lazy" /></div>` : ''}
                <div class="tco-link-info">
                  <div class="tco-link-domain">@${esc(sp.author)} · Threads</div>
                  <div class="tco-link-title">${esc(sp.text || rd.sharedPost)}</div>
                </div>
              </a>
            `).join('');
            return `
              <div class="tco-dm-msg ${m.isSelf ? 'self' : 'other'}">
                <div class="tco-dm-msg-head">
                  <span class="tco-dm-sender">${esc(who)}</span>
                  ${m.isSelf ? `
                    <button class="tco-unsend-btn ${this.confirmUnsendId === m.id ? 'confirm' : ''}" data-act="dm-unsend" data-mid="${esc(m.id)}">
                      ${this.confirmUnsendId === m.id ? rd.confirmUnsend : rd.unsend}
                    </button>
                  ` : ''}
                </div>
                ${m.text ? `<div class="tco-dm-text">${TCO.linkify(m.text)}</div>` : ''}
                ${this.mediaHtml(m.media, m.id, revealed, revealKey)}
                ${shared}
              </div>
            `;
          }).join('');
        };

        const bannerHtml = hasDmMedia ? `
          <div class="tco-info-bar">
            <div class="tco-info-left">${SVG.info}<span>${revealed ? rd.dmMediaShown : rd.dmMediaBlocked}</span></div>
            <div class="tco-info-btns">
              <button class="tco-btn" data-act="reveal" data-key="${esc(revealKey)}">${revealed ? rd.hideMedia : rd.showMedia}</button>
            </div>
          </div>
        ` : '';

        const existing = pane.querySelector('.tco-dm-view');
        const listMarkup = buildMsgs();

        if (existing && existing.dataset.tid === tid) {
          const scroller = existing.querySelector('.tco-dm-scroll');
          const nearBottom = scroller ? (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 110 : true;
          const prevTop = scroller ? scroller.scrollTop : 0;
          const prevH = scroller ? scroller.scrollHeight : 0;
          const prepending = Date.now() < this.olderWindowUntil;

          const subj = existing.querySelector('.tco-subject-text');
          if (subj) subj.textContent = rd.dmTitle(partner);
          setMarkup(existing.querySelector('.tco-dm-banner'), bannerHtml);
          setMarkup(existing.querySelector('.tco-dm-list'), listMarkup);
          const sendBtn = existing.querySelector('.tco-dm-send');
          if (sendBtn) sendBtn.disabled = !canReply;

          if (scroller) {
            const dh = scroller.scrollHeight - prevH;
            if (prepending && dh > 0) scroller.scrollTop = prevTop + dh;
            else if (nearBottom && !prepending) scroller.scrollTop = scroller.scrollHeight;
            else scroller.scrollTop = prevTop;
          }
          return;
        }

        this.stopLiveVideo();
        const draft = this.dmDrafts.get(tid) || '';
        pane.innerHTML = `
          <div class="tco-card tco-dm-view" data-tid="${esc(tid)}">
            <div class="tco-subject-bar">
              <div class="tco-subject-line" style="justify-content:space-between">
                <div style="display:flex;align-items:center;gap:10px;min-width:0">
                  <span class="tco-subject-text">${esc(rd.dmTitle(partner))}</span>
                  ${partnerHandle ? `<span class="tco-sender-email">&lt;${esc(partnerHandle)}@threads.mail&gt;</span>` : ''}
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                  <button class="tco-btn" data-act="dm-older">${rd.loadOlder}</button>
                  <button class="tco-btn" data-act="sync">${rd.sync}</button>
                  <button class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${SVG.close}</button>
                </div>
              </div>
            </div>
            <div class="tco-dm-banner">${bannerHtml}</div>
            <div class="tco-reading-scroll tco-dm-scroll">
              <div class="tco-dm-list">${listMarkup}</div>
            </div>
            <div class="tco-dm-composer">
              <textarea id="tco-dm-input" class="tco-dm-input" rows="2" placeholder="${rd.dmReplyPh}">${esc(draft)}</textarea>
              <button class="tco-dm-send" data-act="dm-send" ${canReply ? '' : 'disabled'}>${rd.send}</button>
            </div>
          </div>
        `;
        const scroller = pane.querySelector('.tco-dm-scroll');
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
          scroller.addEventListener('scroll', () => {
            if (scroller.scrollTop < 60 && this.isDm() && this.dmThreadId) {
              this.pullOlderDm(true);
            }
          });
        }
        return;
      }

      // Sidebar folder preview
      if (this.isSidebarFolder()) {
        const item = (this.folder === 'trending' ? this.trending : this.suggested).find((i) => i.id === this.selectedSideId);
        const fp = item ? `side:${lang}:${JSON.stringify(item)}` : 'empty';
        if (this.lastReadingFp === fp) return;
        this.lastReadingFp = fp;
        this.stopLiveVideo();
        if (!item) { pane.classList.add('empty'); pane.innerHTML = ''; return; }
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
                    <button class="tco-btn" data-act="side-open">${isTopic ? rd.loadRelated : rd.viewSenderMsgs}</button>
                    ${isTopic ? '' : `<button class="tco-btn" data-act="side-follow">${item.isFollowing ? rd.followingCheck : rd.addContact}</button>`}
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
        return;
      }

      // Standard post / Work mock reading pane
      const post = this.activePost();
      if (!post) {
        if (this.lastReadingFp === 'empty') return;
        this.lastReadingFp = 'empty';
        this.stopLiveVideo();
        pane.classList.add('empty');
        pane.innerHTML = '';
        return;
      }

      const subject = TCO.deriveSubject(post, this.config);
      const ts = TCO.formatTimestamp(post.timestamp, lang, post.rawTime);
      const rawName = (this.config.displayName || '').trim();
      const recipient = esc(rawName || (lang === 'zh-Hant' ? '目前使用者' : 'Current User'));

      if (post.isWorkMock) {
        const fp = `work:${lang}:${post.id}:${recipient}`;
        if (this.lastReadingFp === fp) return;
        this.lastReadingFp = fp;
        this.stopLiveVideo();
        pane.classList.remove('empty');
        pane.innerHTML = `
          <div class="tco-card">
            <div class="tco-subject-bar">
              <div class="tco-subject-line">
                <span class="tco-subject-text">${esc(subject)}</span>
                <button class="tco-summary-btn" data-act="work-toggle">${SVG.summary}<span>${rd.summarize}</span></button>
              </div>
            </div>
            <div class="tco-reading-scroll">
              <div class="tco-msg-card">
                <div class="tco-sender-row">
                  <div class="tco-sender-left">
                    <div class="tco-avatar" style="background:${post.author.avatarColor}">${esc(post.author.avatarLetter)}</div>
                    <div>
                      <div class="tco-sender-name-row">
                        <span class="tco-sender-name">${esc(post.author.username)}</span>
                        <span class="tco-sender-email">&lt;${esc(post.author.email)}&gt;</span>
                      </div>
                      <div class="tco-recipient-line"><span>${rd.toLabel}</span><span class="tco-presence"></span><span>${recipient}</span></div>
                    </div>
                  </div>
                  <div class="tco-sender-right">
                    <div class="tco-actions-row">
                      <button class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${SVG.close}</button>
                    </div>
                    <div class="tco-date-text">${esc(ts.full)}</div>
                  </div>
                </div>
                ${post.blockedBanner ? `
                  <div class="tco-info-bar">
                    <div class="tco-info-left">${SVG.info}<span>${rd.dmMediaBlocked}</span></div>
                    <div class="tco-info-btns"><button class="tco-btn">${rd.downloadPics}</button></div>
                  </div>
                ` : ''}
                ${post.bodyHtml}
              </div>
            </div>
          </div>
        `;
        return;
      }

      const revealed = !this.config.blurMedia || this.revealedSet.has(post.id);
      const summaryOpen = this.summarySet.has(post.id);
      const flagged = this.flagSet.has(post.id);
      const replies = this.repliesMap.get(post.id) || [];
      const repliesOpen = this.repliesOpenSet.has(post.id);
      const loadingRep = this.loadingReplyId === post.id;

      const fp = [
        lang, post.id, subject, recipient, post.content.text,
        post.content.media.length, post.content.linkCards.length,
        post.metrics.likesLabel, post.metrics.repliesLabel, post.metrics.repostsLabel,
        post.viewerState.isLiked, revealed, this.config.hoverPeek,
        summaryOpen, flagged, repliesOpen, loadingRep,
        repliesOpen ? replies.map((r) => `${r.id}:${r.thread.depth}:${r.metrics.likesLabel}:${r.viewerState.isLiked}`).join('|') : ''
      ].join('§');
      if (this.lastReadingFp === fp) return;
      this.lastReadingFp = fp;
      pane.classList.remove('empty');

      const prevScroll = pane.querySelector('.tco-reading-scroll');
      const samePost = this.lastRenderedId === post.id;
      const savedTop = prevScroll && samePost ? prevScroll.scrollTop : 0;

      let resumeVid = null;
      if (this.liveVideo) {
        if (samePost && revealed) resumeVid = this.detachLiveVideo();
        else this.stopLiveVideo();
      }
      this.lastRenderedId = post.id;

      const imgs = post.content.media.filter((m) => m.type === 'image');
      const vids = post.content.media.filter((m) => m.type === 'video');
      const hasLinkThumbs = post.content.linkCards.some((c) => c.thumb);
      const replyHasVisual = replies.some((r) => r.hasMedia || r.content.linkCards.some((c) => c.thumb));
      const showInfo = post.hasMedia || hasLinkThumbs || (repliesOpen && replyHasVisual);

      const parts = [];
      if (imgs.length) parts.push(rd.imgUnit(imgs.length));
      if (vids.length) parts.push(rd.vidUnit(vids.length));
      if (hasLinkThumbs || (repliesOpen && replyHasVisual)) parts.push(rd.extraMedia);
      const sep = lang === 'zh-Hant' ? '、' : ', ';

      pane.innerHTML = `
        <div class="tco-card">
          <div class="tco-subject-bar">
            <div class="tco-subject-line">
              <span class="tco-subject-text">${esc(subject)}</span>
              <button class="tco-summary-btn" data-act="summary" data-id="${esc(post.id)}">${SVG.summary}<span>${rd.summarize}</span></button>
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
          </div>

          <div class="tco-reading-scroll">
            <div class="tco-msg-card">
              <div class="tco-sender-row">
                <div class="tco-sender-left">
                  <div class="tco-avatar" style="background:${post.author.avatarColor}">${esc(post.author.avatarLetter)}</div>
                  <div>
                    <div class="tco-sender-name-row">
                      <button class="tco-sender-name" data-act="filter-author" data-author="${esc(post.author.username)}">${esc(post.author.username)}</button>
                      <span class="tco-sender-email">&lt;${esc(post.author.email)}&gt;</span>
                    </div>
                    <div class="tco-recipient-line"><span>${rd.toLabel}</span><span class="tco-presence"></span><span>${recipient}</span></div>
                  </div>
                </div>
                <div class="tco-sender-right">
                  <div class="tco-actions-row">
                    <button class="tco-pill-btn ${post.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(post.id)}">${SVG.smile}${post.metrics.likesLabel ? `<span>${esc(post.metrics.likesLabel)}</span>` : ''}</button>
                    <button class="tco-pill-btn" data-act="load-replies" data-id="${esc(post.id)}">${SVG.reply}${post.metrics.repliesLabel ? `<span>${esc(post.metrics.repliesLabel)}</span>` : ''}</button>
                    <button class="tco-pill-btn" data-act="repost" data-id="${esc(post.id)}">${SVG.forward}${post.metrics.repostsLabel ? `<span>${esc(post.metrics.repostsLabel)}</span>` : ''}</button>
                    <button class="tco-pill-btn ${flagged ? 'flagged' : ''}" data-act="flag" data-id="${esc(post.id)}">${flagged ? SVG.flagOn : SVG.flag}</button>
                    <button class="tco-pill-btn" data-act="copy-link" data-url="${esc(post.url)}">${SVG.external}</button>
                    <button class="tco-pill-btn" data-act="close-reading" title="${rd.close}">${SVG.close}</button>
                  </div>
                  <div class="tco-date-text">${esc(ts.full)}</div>
                </div>
              </div>

              ${showInfo ? `
                <div class="tco-info-bar">
                  <div class="tco-info-left">${SVG.info}<span>${revealed ? rd.shownMsg(parts.join(sep)) : rd.blockedMsg(parts.join(sep))}</span></div>
                  <div class="tco-info-btns">
                    <button class="tco-btn" data-act="reveal" data-key="${esc(post.id)}">${revealed ? rd.hideContent : rd.downloadPics}</button>
                    ${imgs.length ? `<button class="tco-btn" data-act="lightbox" data-id="${esc(post.id)}" data-idx="0">${rd.lightbox}</button>` : ''}
                  </div>
                </div>
              ` : ''}

              <div class="tco-body-wrap">
                ${post.content.topicTag ? `<div><span class="tco-tag"># ${esc(post.content.topicTag)}</span></div>` : ''}
                <div class="tco-text">${post.content.text ? TCO.linkify(post.content.text) : `<span style="color:var(--tco-ink-muted)">${rd.noText}</span>`}</div>
                ${this.mediaHtml(post.content.media, post.id, revealed, post.id)}
                ${this.quotedHtml(post.content.quotedPost, revealed, post.id)}
                ${this.linkCardsHtml(post.content.linkCards, revealed)}

                <div class="tco-thread-bar">
                  <button class="tco-btn" data-act="load-replies" data-id="${esc(post.id)}">
                    ${SVG.reply}
                    <span>${loadingRep ? rd.loadingReplies : repliesOpen && replies.length ? rd.hideReplies(replies.length) : rd.viewReplies(post.metrics.repliesLabel)}</span>
                  </button>
                  <a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">${rd.openOriginal}</a>
                </div>
              </div>
            </div>

            ${repliesOpen ? this.repliesHtml(replies, loadingRep, revealed, post.id) : ''}
          </div>
        </div>
      `;

      const nextScroll = pane.querySelector('.tco-reading-scroll');
      if (nextScroll && savedTop > 0) nextScroll.scrollTop = savedTop;

      if (resumeVid) {
        const wrap = Array.from(pane.querySelectorAll('.tco-live-video')).find((n) => n.dataset.vkey === resumeVid.key);
        if (wrap) this.attachLiveVideo(resumeVid, wrap);
        else { this.liveVideo = resumeVid; this.stopLiveVideo(); }
      }
    }

    mediaHtml(mediaList, itemId, revealed, revealKey) {
      if (!mediaList?.length) return '';
      const rd = this.t().reading;
      const esc = TCO.escapeHtml;
      const blurCls = revealed ? '' : `blurred ${this.config.hoverPeek ? 'peek' : ''}`;
      let imgIdx = 0;
      let vidIdx = 0;

      const nodes = mediaList.map((m) => {
        if (m.type === 'image') {
          const i = imgIdx++;
          return `
            <div class="tco-media-box ${blurCls}" data-act="${revealed ? 'lightbox' : 'reveal'}" data-id="${esc(itemId)}" data-key="${esc(revealKey)}" data-idx="${i}">
              <img src="${esc(m.url)}" alt="${esc(m.alt || '')}" loading="lazy" />
              ${revealed ? '' : `<div class="tco-media-mask"><span>${rd.imgBadge(i + 1)}</span></div>`}
            </div>
          `;
        }
        const v = vidIdx++;
        if (m.url && !m.isLiveStream) {
          return `
            <div class="tco-media-box ${blurCls}" ${revealed ? '' : `data-act="reveal" data-key="${esc(revealKey)}"`}>
              <video src="${esc(m.url)}" ${m.poster ? `poster="${esc(m.poster)}"` : ''} controls muted playsinline preload="metadata"></video>
              ${revealed ? '' : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
            </div>
          `;
        }
        const vk = esc(m.liveKey || '');
        return `
          <div class="tco-media-box tco-live-video ${blurCls}" data-vkey="${vk}" ${revealed ? '' : `data-act="reveal" data-key="${esc(revealKey)}"`}>
            <video class="tco-live-video-el" autoplay muted playsinline ${m.poster ? `poster="${esc(m.poster)}"` : ''} ${revealed ? `data-act="vid-toggle" data-vkey="${vk}"` : ''}></video>
            ${revealed ? `
              <div class="tco-live-bar">
                <button class="tco-live-btn" data-act="vid-toggle" data-vkey="${vk}" data-role="play">${SVG.play}</button>
                <input class="tco-live-seek" type="range" min="0" max="1000" value="0" data-role="seek" disabled />
                <span class="tco-live-time" data-role="time">0:00</span>
                <button class="tco-live-btn" data-act="vid-mute" data-vkey="${vk}" data-role="mute">${SVG.volOff}</button>
                <button class="tco-live-btn" data-act="vid-full" data-vkey="${vk}">${SVG.full}</button>
              </div>
            ` : `<div class="tco-media-mask"><span>${rd.vidBadge(v + 1)}</span></div>`}
          </div>
        `;
      }).join('');

      return `<div class="tco-media-grid">${nodes}</div>`;
    }

    quotedHtml(q, revealed, revealKey) {
      if (!q) return '';
      const rd = this.t().reading;
      const esc = TCO.escapeHtml;
      const ts = TCO.formatTimestamp(q.timestamp, this.lang(), q.rawTime);
      return `
        <div class="tco-quoted">
          <div class="tco-quoted-meta">${rd.forwardedFrom} <strong>${esc(q.author.username)}</strong> &lt;${esc(q.author.email)}&gt; · ${esc(ts.full)}</div>
          <div class="tco-text">${TCO.linkify(q.content.text || rd.quotedFallback)}</div>
          ${this.mediaHtml(q.content.media, q.id, revealed, revealKey)}
        </div>
      `;
    }

    linkCardsHtml(cards, revealed) {
      if (!cards?.length) return '';
      const esc = TCO.escapeHtml;
      const blurCls = revealed ? '' : `blurred ${this.config.hoverPeek ? 'peek' : ''}`;
      return cards.map((c) => `
        <a class="tco-link-card" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">
          ${c.thumb ? `<div class="tco-link-thumb ${blurCls}"><img src="${esc(c.thumb)}" alt="" loading="lazy" /></div>` : ''}
          <div class="tco-link-info">
            <div class="tco-link-domain">${esc(c.domain)}</div>
            <div class="tco-link-title">${esc(c.title)}</div>
            ${c.subtitle ? `<div class="tco-link-sub">${esc(c.subtitle)}</div>` : ''}
          </div>
        </a>
      `).join('');
    }

    repliesHtml(replies, loading, revealed, rootId) {
      const rd = this.t().reading;
      const esc = TCO.escapeHtml;
      if (loading && !replies.length) return `<div class="tco-replies"><div class="tco-reply" style="color:var(--tco-ink-muted)">${rd.loadingRepliesCard}</div></div>`;
      if (!replies.length) return `<div class="tco-replies"><div class="tco-reply" style="color:var(--tco-ink-muted)">${rd.noReplies}</div></div>`;
      return `
        <div class="tco-replies">
          ${replies.map((r) => {
            const ts = TCO.formatTimestamp(r.timestamp, this.lang(), r.rawTime);
            return `
              <div class="tco-reply ${r.thread.depth > 0 ? 'nested' : ''}">
                ${r.thread.depth > 0 && r.thread.parentAuthor ? `<div class="tco-reply-hint">↳ ${rd.replyTo} @${esc(r.thread.parentAuthor)}</div>` : ''}
                <div class="tco-reply-head">
                  <div class="tco-reply-author">
                    <span class="tco-avatar sm" style="background:${r.author.avatarColor}">${esc(r.author.avatarLetter)}</span>
                    <span class="tco-sender-name" style="font-size:13px">${esc(r.author.username)}</span>
                    ${r.thread.isOp ? `<span class="tco-op-badge">${rd.authorBadge}</span>` : ''}
                    <span class="tco-sender-email">&lt;${esc(r.author.email)}&gt;</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px">
                    <button class="tco-pill-btn ${r.viewerState.isLiked ? 'liked' : ''}" data-act="like" data-id="${esc(r.id)}">${SVG.smile}${r.metrics.likesLabel ? `<span>${esc(r.metrics.likesLabel)}</span>` : ''}</button>
                    <span class="tco-date-text">${esc(ts.full)}</span>
                  </div>
                </div>
                <div class="tco-reply-body">
                  <div class="tco-text">${TCO.linkify(r.content.text || rd.noText)}</div>
                  ${this.mediaHtml(r.content.media, r.id, revealed, rootId)}
                  ${this.quotedHtml(r.content.quotedPost, revealed, rootId)}
                  ${this.linkCardsHtml(r.content.linkCards, revealed)}
                  ${r.thread.hasExpandReplies ? `<div><button class="tco-sub-btn" data-act="expand-sub" data-rid="${esc(r.id)}">↳ ${esc(r.thread.expandRepliesLabel || rd.showSubReplies)}</button></div>` : ''}
                </div>
              </div>
            `;
          }).join('')}
          <div style="text-align:center;padding:6px 0"><button class="tco-btn" data-act="more-replies">${rd.loadMoreReplies}</button></div>
        </div>
      `;
    }

    // ---- Live MSE Video Mirror ----
    toggleLiveVideo(key, wrap) {
      const cur = this.liveVideo;
      if (cur && cur.key === key && cur.wrap === wrap) {
        if (!cur.orig || !document.contains(cur.orig)) {
          this.stopLiveVideo();
        } else {
          if (cur.orig.paused || cur.orig.ended) {
            cur.wantPlay = true;
            try { cur.orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
            if (cur.orig.ended) { try { cur.orig.currentTime = 0; } catch (_) {} }
            cur.attach?.();
            cur.orig.play().catch(() => {});
            cur.mirror?.play().catch(() => {});
          } else {
            cur.wantPlay = false;
            cur.orig.pause();
          }
          cur.sync?.();
          return;
        }
      }
      this.stopLiveVideo();
      const orig = TCO.Extractor.getLiveVideo(key);
      if (!orig) { this.toast(this.t().toasts.videoMissing); return; }
      const cap = orig.captureStream || orig.mozCaptureStream;
      if (typeof cap !== 'function') { this.toast(this.t().toasts.videoNoCapture); return; }

      try { orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
      orig.muted = true;
      const session = { key, orig, cap, stream: null, mirror: null, wrap: null, wantPlay: true, seeking: false, attach: null, sync: null, off: null };
      if (!this.attachLiveVideo(session, wrap)) { this.stopLiveVideo(); return; }
      orig.play().catch(() => {});
      session.sync?.();
    }

    attachLiveVideo(s, wrap) {
      const mirror = wrap.querySelector('.tco-live-video-el');
      if (!mirror) return false;
      const playBtn = wrap.querySelector('[data-role="play"]');
      const muteBtn = wrap.querySelector('[data-role="mute"]');
      const seek = wrap.querySelector('[data-role="seek"]');
      const time = wrap.querySelector('[data-role="time"]');
      const { orig, cap } = s;

      s.wrap = wrap;
      s.mirror = mirror;
      this.liveVideo = s;

      const attach = () => {
        const live = s.stream && s.stream.getVideoTracks().some((t) => t.readyState === 'live');
        if (live && mirror.srcObject === s.stream) {
          if (mirror.paused) mirror.play().catch(() => {});
          return true;
        }
        try {
          if (s.stream && !live) { s.stream.getTracks().forEach((t) => t.stop()); s.stream = null; }
          if (!s.stream) {
            s.stream = cap.call(orig);
            s.stream.addEventListener?.('addtrack', () => s.mirror?.play().catch(() => {}));
          }
          mirror.muted = true;
          mirror.srcObject = s.stream;
          mirror.play().catch(() => {});
          return true;
        } catch (_) { return false; }
      };

      const sync = () => {
        if (playBtn) playBtn.innerHTML = !orig.paused && !orig.ended ? SVG.pause : SVG.play;
        if (muteBtn) muteBtn.innerHTML = orig.muted || orig.volume === 0 ? SVG.volOff : SVG.volOn;
        const dur = orig.duration;
        const cur = orig.currentTime || 0;
        const hasDur = Number.isFinite(dur) && dur > 0;
        if (seek) {
          seek.disabled = !hasDur;
          if (!s.seeking && hasDur) seek.value = String(Math.min(1000, Math.max(0, Math.round((cur / dur) * 1000))));
        }
        if (time) time.textContent = hasDur ? `${TCO.formatDuration(cur)} / ${TCO.formatDuration(dur)}` : TCO.formatDuration(cur);
      };

      const onReady = () => { attach(); if (s.wantPlay && orig.paused && !orig.ended) orig.play().catch(() => {}); sync(); };
      const onPlay = () => { attach(); sync(); };
      const onEnd = () => { if (!orig.loop) s.wantPlay = false; sync(); };
      const onSeekStart = () => { s.seeking = true; };
      const onSeekEnd = () => { s.seeking = false; };
      const onSeek = () => {
        if (Number.isFinite(orig.duration) && orig.duration > 0) {
          try { orig.currentTime = (Number(seek.value) / 1000) * orig.duration; } catch (_) {}
        }
      };

      ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.addEventListener(ev, onReady));
      ['playing', 'play'].forEach((ev) => orig.addEventListener(ev, onPlay));
      ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.addEventListener(ev, sync));
      orig.addEventListener('ended', onEnd);
      if (seek) {
        seek.addEventListener('pointerdown', onSeekStart);
        seek.addEventListener('pointerup', onSeekEnd);
        seek.addEventListener('input', onSeek);
        seek.addEventListener('change', onSeekEnd);
      }

      s.attach = attach;
      s.sync = sync;
      s.off = () => {
        ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.removeEventListener(ev, onReady));
        ['playing', 'play'].forEach((ev) => orig.removeEventListener(ev, onPlay));
        ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.removeEventListener(ev, sync));
        orig.removeEventListener('ended', onEnd);
        if (seek) {
          seek.removeEventListener('pointerdown', onSeekStart);
          seek.removeEventListener('pointerup', onSeekEnd);
          seek.removeEventListener('input', onSeek);
          seek.removeEventListener('change', onSeekEnd);
        }
      };
      const ok = attach();
      sync();
      return ok;
    }

    detachLiveVideo() {
      const s = this.liveVideo;
      if (!s) return null;
      this.liveVideo = null;
      try { s.off?.(); } catch (_) {}
      try { if (s.mirror) { s.mirror.pause(); s.mirror.srcObject = null; } } catch (_) {}
      s.off = null; s.mirror = null; s.wrap = null;
      return s;
    }

    stopLiveVideo() {
      const s = this.liveVideo;
      if (!s) return;
      this.liveVideo = null;
      try { s.off?.(); } catch (_) {}
      try { s.orig?.pause(); if (s.orig) s.orig.muted = true; } catch (_) {}
      try { s.stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
      try { if (s.mirror) { s.mirror.pause(); s.mirror.srcObject = null; } } catch (_) {}
    }

    toggleLiveMute(key, wrap) {
      if (!this.liveVideo || this.liveVideo.key !== key) this.toggleLiveVideo(key, wrap);
      const s = this.liveVideo;
      if (!s || s.key !== key || !s.orig) return;
      s.orig.muted = !s.orig.muted;
      if (!s.orig.muted && s.orig.volume === 0) s.orig.volume = 1;
      s.sync?.();
    }

    renderModal() {
      const slot = this.root?.querySelector('#tco-modal');
      if (!slot) return;
      const md = this.t().modal;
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
        slot.innerHTML = `
          <div class="tco-backdrop" data-act="close-modal">
            <div class="tco-dialog">
              <h3>${md.helpTitle}</h3>
              <div class="tco-shortcuts">
                <div class="tco-shortcut-row"><span>${md.kBoss}</span><span class="tco-kbd">Esc</span></div>
                <div class="tco-shortcut-row"><span>${md.kNav}</span><span class="tco-kbd">↑ / ↓</span></div>
                <div class="tco-shortcut-row"><span>${md.kSpace}</span><span class="tco-kbd">Space</span></div>
                <div class="tco-shortcut-row"><span>${md.kLight}</span><span class="tco-kbd">← / →</span></div>
                <div class="tco-shortcut-row"><span>${md.kToggle}</span><span class="tco-kbd">Alt + Shift + O</span></div>
              </div>
              <div style="text-align:right"><button class="tco-btn" data-act="close-modal">${md.gotIt}</button></div>
            </div>
          </div>
        `;
        return;
      }

      slot.innerHTML = '';
    }

    renderMenu() {
      const slot = this.root?.querySelector('#tco-menu-slot');
      if (!slot) return;
      if (!this.menu) { slot.innerHTML = ''; return; }
      const { top, left, items } = this.menu;
      const esc = TCO.escapeHtml;
      slot.innerHTML = `
        <div class="tco-menu" style="top:${top}px;left:${left}px">
          ${items.map((it, i) => `<button class="tco-menu-item" data-mi="${i}">${esc(it.label)}</button>`).join('')}
        </div>
      `;
      slot.querySelectorAll('[data-mi]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = items[Number(btn.dataset.mi)];
          this.menu = null;
          this.renderMenu();
          item?.run?.();
        });
      });
    }
  }

  TCO.MailboxView = MailboxView;
})();
