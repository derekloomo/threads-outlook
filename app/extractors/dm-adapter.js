(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    videoNodeIndex,
    dmThreadIndex,
    dmRowIndex,
    DM_TIME_PAT,
    DM_CHROME_PAT,
    isForeign,
    controlLabel,
    plainTextNoSvg,
    walkVisibleText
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

  function readDmThreads() {
    const activeId = getDmThreadId();
    const items = [];
    const seen = new Set();

    for (const a of document.querySelectorAll('a[href*="/messages/t/"]')) {
      if (isForeign(a) || a.closest('[hidden]')) continue;
      const m = (a.getAttribute('href') || '').match(/\/messages\/t\/([^/?#]+)/i);
      if (!m || seen.has(m[1])) continue;
      const r = a.getBoundingClientRect();
      if (r.width < 150 || r.height < 42) continue;

      const id = m[1];
      seen.add(id);

      const rawLines = (a.innerText || '').split('\n').map((s) => s.trim()).filter((s) => s && s !== '·' && s !== '•');
      let unread = false;
      const lines = rawLines.filter((l) => {
        if (/^(Unread|未讀|未讀取)$/i.test(l)) { unread = true; return false; }
        return true;
      });

      const name = lines[0] || `Thread ${id.slice(-4)}`;
      let timeLabel = '';
      const previewParts = [];
      for (const l of lines.slice(1)) {
        if (!timeLabel && DM_TIME_PAT.test(l)) timeLabel = l;
        else previewParts.push(l);
      }
      const preview = previewParts.join(' ');

      if (!unread && preview) {
        for (const sp of a.querySelectorAll('span')) {
          if ((sp.textContent || '').trim() === preview) {
            if (parseInt(getComputedStyle(sp).fontWeight, 10) >= 600) unread = true;
            break;
          }
        }
      }

      dmThreadIndex.set(id, a);
      items.push(TCO.Schema.createDmThread({
        id,
        name,
        preview,
        timeLabel,
        unread,
        isActive: id === activeId,
        avatarUrl: a.querySelector('img')?.src || '',
        avatarLetter: (name[0] || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      }));
    }
    return items;
  }

  function readDmRowShared(row) {
    const origin = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
    const els = Array.from(row.querySelectorAll('a[href*="/post/"]'));
    const cards = [];
    const seen = new Set();

    for (const a of els) {
      const rawHref = a.getAttribute('href') || '';
      const m = rawHref.match(/\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);
      if (!m) continue;
      const parsedUrl = U.safeParseUrl(rawHref, origin);
      if (!parsedUrl) continue;
      const url = parsedUrl.href;
      if (seen.has(url)) continue;
      seen.add(url);

      const author = m[1];
      const lines = (a.innerText || '').split('\n').map((s) => s.trim())
        .filter((s) => s && s !== author && s !== `@${author}` && !/^\d+\s*\/\s*\d+$/.test(s));
      const thumbEl = Array.from(a.querySelectorAll('img')).find((im) => {
        const alt = (im.alt || '').toLowerCase();
        if (alt.includes('profile picture') || alt.includes('大頭貼') || alt.includes('頭像')) return false;
        const r = im.getBoundingClientRect();
        return (r.width || im.width || 0) > 42 || (r.height || im.height || 0) > 42;
      });
      cards.push(TCO.Schema.createDmSharedCard({
        url,
        author,
        text: lines.slice(0, 6).join('\n'),
        thumb: thumbEl?.src || ''
      }));
    }
    return { cards, els };
  }

  function readDmRowMedia(row, threadId, rowIdx, sharedEls) {
    const media = [];
    const seen = new Set();
    const posterSrcs = new Set();
    const inShared = (el) => sharedEls.some((sp) => sp.contains(el));

    Array.from(row.querySelectorAll('video')).filter((v) => !inShared(v)).forEach((v, idx) => {
      const src = v.currentSrc || v.src || v.querySelector('source')?.src || '';
      const isBlob = /^blob:/i.test(src);
      const vr = v.getBoundingClientRect();
      let poster = v.poster || '';
      const wrap = v.parentElement?.parentElement || v.parentElement;
      if (wrap && row.contains(wrap)) {
        wrap.querySelectorAll('img').forEach((im) => {
          if (im.src) { posterSrcs.add(im.src); if (!poster) poster = im.src; }
        });
      }
      const liveKey = `dm:${threadId}:${rowIdx}:v:${idx}`;
      if (src || isBlob || poster || (vr.width > 20 && vr.height > 20)) {
        videoNodeIndex.set(liveKey, { video: v, container: row, idx, postId: '' });
        media.push({ type: 'video', url: isBlob ? '' : src, poster, liveKey, isLiveStream: isBlob || !src });
      }
    });

    for (const im of row.querySelectorAll('img')) {
      if (inShared(im)) continue;
      const src = im.src || '';
      if (!src || seen.has(src) || posterSrcs.has(src)) continue;
      const alt = (im.alt || '').toLowerCase();
      if (alt.includes('profile picture') || alt.includes('大頭貼') || alt.includes('頭像')) continue;
      const r = im.getBoundingClientRect();
      const w = r.width || im.naturalWidth || im.width || 0;
      const h = r.height || im.naturalHeight || im.height || 0;
      if (w > 0 && w <= 42 && h > 0 && h <= 42) continue;
      seen.add(src);
      media.push({ type: 'image', url: src, alt: im.alt || '' });
    }
    return media;
  }

  const DM_SELF_CUE_PAT = /\bYou sent\b|你傳送了|你已傳送/i;
  const DM_SELF_TEXT_PAT = /^(You sent|你傳送了|你已傳送)$/i;

  function measureTextRect(el) {
    try {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!(node.nodeValue || '').trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect && rect.width >= 4 && rect.height >= 8) return rect;
      }
    } catch (_) {}
    return null;
  }

  function detectSelfCue(row) {
    if (DM_SELF_CUE_PAT.test(row.getAttribute('aria-label') || '')) return true;
    for (const el of row.querySelectorAll('[aria-label], [role="status"], h1, h2, h3, h4, h5, h6, span, div')) {
      const aria = el.getAttribute('aria-label') || '';
      if (aria && DM_SELF_CUE_PAT.test(aria)) return true;
      if (el.getAttribute('role') === 'status' && /^(Sent|已傳送)$/i.test((el.textContent || '').trim())) return true;
      const tag = el.tagName.toUpperCase();
      if (/^H[1-6]$/.test(tag) || el.childElementCount === 0) {
        const txt = (el.textContent || '').trim();
        if (txt && txt.length <= 32 && DM_SELF_TEXT_PAT.test(txt)) return true;
      }
    }
    return false;
  }

  function detectPartnerLeftAvatar(row, refRect, refWidth, sharedEls) {
    const inShared = (el) => sharedEls.some((sp) => sp === el || sp.contains(el));
    const maxLeft = refRect.left + Math.min(72, refWidth * 0.22);
    for (const im of row.querySelectorAll('img')) {
      if (inShared(im)) continue;
      const r = im.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const alt = (im.alt || '').toLowerCase();
      const isAvatarAlt = alt.includes('profile picture') || alt.includes('大頭貼') || alt.includes('頭像');
      const w = r.width || im.naturalWidth || im.width || 0;
      const h = r.height || im.naturalHeight || im.height || 0;
      const isSmallAvatar = w > 0 && w <= 46 && h > 0 && h <= 46;
      if ((isAvatarAlt || isSmallAvatar) && r.left < maxLeft) return true;
    }
    return false;
  }

  function classifyDmAlignment(row, rowRect, gridRect, hasMedia, hasShared, lineCount, sharedEls = []) {
    const refRect = gridRect && gridRect.width > 0 ? gridRect : rowRect;
    const refWidth = refRect.width || rowRect.width;
    const maxBubbleW = refWidth * 0.72;
    const isNarrowBox = (r) => Boolean(r && r.width >= 6 && r.height >= 10 && r.width <= maxBubbleW);

    const hasSelfCue = detectSelfCue(row);
    const hasPartnerLeftAvatar = detectPartnerLeftAvatar(row, refRect, refWidth, sharedEls);

    const probes = [
      ...row.querySelectorAll('a[href*="/post/"]'),
      ...row.querySelectorAll('video'),
      ...Array.from(row.querySelectorAll('img')).filter((im) => {
        const r = im.getBoundingClientRect();
        return r.width > 42 || r.height > 42;
      }),
      ...row.querySelectorAll('[dir="auto"]')
    ];

    let box = null;
    for (const el of probes) {
      const r = el.getBoundingClientRect();
      if (isNarrowBox(r)) {
        box = r;
        break;
      }
      if (el.getAttribute('dir') === 'auto' && r.width > maxBubbleW && r.height >= 10) {
        const innerRect = measureTextRect(el);
        if (isNarrowBox(innerRect)) {
          box = innerRect;
          break;
        }
      }
    }
    if (!box) {
      for (const el of row.querySelectorAll('div, span')) {
        if (el.childElementCount > 2) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 10 && r.height >= 12 && r.width <= maxBubbleW && (el.innerText || '').trim()) {
          box = r;
          break;
        }
      }
    }

    if (!box) {
      return { kind: 'message', isSelf: Boolean(hasSelfCue && !hasPartnerLeftAvatar) };
    }

    const leftGap = Math.max(0, box.left - refRect.left);
    const rightGap = Math.max(0, refRect.right - box.right);

    if (!hasMedia && !hasShared && !hasPartnerLeftAvatar && !hasSelfCue && lineCount === 1 && box.width < refWidth * 0.55 && Math.abs(leftGap - rightGap) < 48 && leftGap > 60) {
      return { kind: 'divider', isSelf: false };
    }
    if (hasSelfCue && !hasPartnerLeftAvatar) {
      return { kind: 'message', isSelf: true };
    }
    if (hasPartnerLeftAvatar) {
      return { kind: 'message', isSelf: false };
    }

    const bubbleCenterX = (box.left + box.right) / 2;
    const gridCenterX = (refRect.left + refRect.right) / 2;
    const isSelf = (rightGap + 8 < leftGap) || (bubbleCenterX > gridCenterX + 16);
    return { kind: 'message', isSelf };
  }

  function readDmConversation(threadId, threads) {
    const grids = Array.from(document.querySelectorAll('[role="grid"]')).filter((g) => !isForeign(g) && !g.closest('[hidden]'));
    const grid = grids.find((g) => {
      const r = g.getBoundingClientRect();
      return r.width >= 160 && r.height >= 80;
    }) || grids[0] || null;

    const matched = threads.find((t) => t.id === threadId) || null;
    let partnerName = matched?.name || '';
    let partnerUsername = '';

    let gridRect = null;
    if (grid) {
      const gr = grid.getBoundingClientRect();
      gridRect = gr;
      const hdr = Array.from(document.querySelectorAll('a[href^="/@"]'))
        .filter((a) => !isForeign(a) && !a.closest('[hidden]'))
        .find((a) => {
          if (!/^\/@[^/?#]+\/?$/.test(a.getAttribute('href') || '')) return false;
          const r = a.getBoundingClientRect();
          return r.width > 20 && r.height > 16 && r.top >= 0 && r.bottom <= gr.top + 24 && r.left >= gr.left - 80;
        });
      if (hdr) {
        partnerUsername = (hdr.getAttribute('href') || '').replace(/^\/@/, '').replace(/\/$/, '');
        const lines = (hdr.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        if (!partnerName && lines[0]) partnerName = lines[0];
      }
    }
    if (!partnerName) partnerName = partnerUsername || 'Direct Message';

    const messages = [];
    if (grid) {
      const host = grid.firstElementChild || grid;
      Array.from(host.children).forEach((row, idx) => {
        const rr = row.getBoundingClientRect();
        if (rr.height < 8 || rr.width < 40) return;

        const shared = readDmRowShared(row);
        const media = readDmRowMedia(row, threadId || 'dm', idx, shared.els);
        const skip = (node) => {
          if (shared.els.some((sp) => sp === node || sp.contains(node))) return true;
          const tag = node.tagName.toUpperCase();
          if (tag === 'SVG' || tag === 'VIDEO' || tag === 'AUDIO') return true;
          if (node.getAttribute('role') === 'status') return true;
          if (tag === 'BUTTON' || node.getAttribute('role') === 'button') {
            if (DM_CHROME_PAT.test((node.getAttribute('aria-label') || '').trim())) return true;
            if (DM_CHROME_PAT.test(plainTextNoSvg(node))) return true;
          }
          return false;
        };
        const lines = walkVisibleText(row, skip)
          .replace(/\u00A0/g, ' ')
          .split('\n')
          .map((s) => s.trim())
          .filter((s) => s && !DM_CHROME_PAT.test(s) && !DM_SELF_TEXT_PAT.test(s));
        const hasMedia = media.length > 0;
        const hasShared = shared.cards.length > 0;
        if (!lines.length && !hasMedia && !hasShared) return;

        const { kind, isSelf } = classifyDmAlignment(row, rr, gridRect, hasMedia, hasShared, lines.length, shared.els);
        const id = `dm-${threadId || 'cur'}-${idx}`;
        dmRowIndex.set(id, row);

        messages.push(TCO.Schema.createDmMessage({
          id,
          kind,
          isSelf,
          text: lines.join('\n').trim(),
          media,
          sharedPosts: shared.cards,
          hasMedia
        }));
      });
    }

    return {
      threadId,
      partnerName,
      partnerUsername,
      messages,
      canReply: Boolean(findDmInput())
    };
  }

  function readDmSnapshot() {
    const activeThreadId = getDmThreadId();
    const threads = readDmThreads();
    const activeChat = activeThreadId ? readDmConversation(activeThreadId, threads) : null;
    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'dm',
      feedKind: 'dm',
      sidebar: { trending: [], suggested: [] },
      dm: { activeThreadId, threads, activeChat }
    };
  }

  // ---- DM Action Drivers ----
  function navigateMessages() {
    const links = Array.from(document.querySelectorAll('a[href="/messages/"], a[href="/messages"], a[href^="/messages/t/"]'))
      .filter((a) => !isForeign(a) && !a.closest('[hidden]'));
    const pick =
      links.find((a) => /^\/messages\/?$/i.test(a.getAttribute('href') || '') && a.getBoundingClientRect().width > 0) ||
      links.find((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.width < 160 && r.height > 0; }) ||
      links[0];
    if (pick) { pick.click(); return true; }
    if (/^https?:$/i.test(location.protocol)) { location.href = '/messages/'; return true; }
    return false;
  }

  function openDmThread(threadId) {
    if (!threadId) return false;
    const cached = dmThreadIndex.get(threadId);
    if (cached && document.contains(cached)) { cached.click(); return true; }
    const fresh = Array.from(document.querySelectorAll(`a[href*="/messages/t/${threadId}"]`))
      .filter((a) => !isForeign(a))
      .find((a) => a.getBoundingClientRect().width >= 120);
    if (fresh) { dmThreadIndex.set(threadId, fresh); fresh.click(); return true; }
    if (/^https?:$/i.test(location.protocol)) { location.href = `/messages/t/${encodeURIComponent(threadId)}/`; return true; }
    return false;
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

  function loadOlderDm() {
    const grid = activeDmGrid();
    if (!grid) return false;
    const targets = dmScrollContainers(grid);
    for (const el of targets) {
      if (el.scrollTop === 0) el.scrollTop = Math.min(48, el.scrollHeight);
    }
    requestAnimationFrame(() => {
      for (const el of targets) {
        el.scrollTop = 0;
        el.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
      const spinner = grid.querySelector('[role="status"]');
      if (spinner) {
        try { spinner.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (_) {}
      }
    });
    return true;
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

  function sendDm(text) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, reason: 'empty' };
    if (sendLocked) return { ok: false, reason: 'busy' };
    const box = findDmInput();
    if (!box) return { ok: false, reason: 'no-input' };

    sendLocked = true;
    let released = false;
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
    lockTimer = setTimeout(unlock, 450);

    let scheduled = false;
    try {
      setTimeout(() => {
        let handedOff = false;
        try {
          if (!document.contains(box)) return;
          box.focus();
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(box);
            sel.removeAllRanges();
            sel.addRange(range);
          }

          try { document.execCommand('insertText', false, clean); } catch (_) {}

          const submit = () => {
            let blurScheduled = false;
            try {
              if (!document.contains(box) || !(box.textContent || '').trim()) return;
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

          // Wait for Lexical async DOM reconciliation before checking fallback paste.
          setTimeout(() => {
            let pasteHandedOff = false;
            try {
              if (!document.contains(box)) return;
              if (!(box.textContent || '').trim()) {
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

  function unsendDm(msgId) {
    const row = dmRowIndex.get(msgId);
    if (!row || !document.contains(row)) return Promise.resolve({ ok: false, reason: 'detached' });

    const moreBtn = Array.from(row.querySelectorAll('button, [role="button"]'))
      .find((b) => /^(More|More options|更多|更多選項)$/i.test(controlLabel(b)));
    if (!moreBtn) return Promise.resolve({ ok: false, reason: 'no-more' });

    const UNSEND_PAT = /^(Unsend|Unsend message|收回|收回訊息|取消傳送|撤回)$/i;
    const CONFIRM_PAT = /^(Unsend|Unsend message|Confirm|收回|收回訊息|確定|確認|取消傳送|撤回)$/i;

    const pickControl = (scope, pat, exclude) =>
      Array.from(scope.querySelectorAll('[role="menuitem"], [role="button"], button')).find((el) => {
        if (isForeign(el) || el.closest('[hidden]')) return false;
        if (exclude && (exclude === el || exclude.contains(el))) return false;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
        return pat.test(txt) || pat.test(controlLabel(el));
      }) || null;

    const poll = (fn, maxMs, stepMs) =>
      new Promise((resolve) => {
        const started = Date.now();
        const check = () => {
          const hit = fn();
          if (hit) { resolve(hit); return; }
          if (Date.now() - started >= maxMs) { resolve(null); return; }
          setTimeout(check, stepMs);
        };
        check();
      });

    try {
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      moreBtn.click();
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'click-failed' });
    }

    return poll(() => pickControl(document, UNSEND_PAT, row), 750, 60)
      .then((item) => {
        try {
          if (!item) {
            try { moreBtn.click(); } catch (_) {}
            return { ok: false, reason: 'no-unsend' };
          }
          item.click();
          return poll(() => {
            const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
              .filter((d) => !isForeign(d) && !d.closest('[hidden]'));
            for (const d of dialogs) {
              const btn = pickControl(d, UNSEND_PAT, null) || pickControl(d, CONFIRM_PAT, null);
              if (btn) return btn;
            }
            return null;
          }, 650, 75).then((confirmBtn) => {
            try {
              if (confirmBtn) confirmBtn.click();
              return { ok: true };
            } catch (err) {
              console.warn('[TCO] unsendDm error:', err);
              return { ok: false, reason: 'exception' };
            }
          });
        } catch (err) {
          console.warn('[TCO] unsendDm error:', err);
          return { ok: false, reason: 'exception' };
        }
      })
      .catch((err) => {
        console.warn('[TCO] unsendDm error:', err);
        return { ok: false, reason: 'exception' };
      });
  }

  TCO.DmAdapter = {
    isOnMessagesPage,
    getDmThreadId,
    readDmThreads,
    readDmConversation,
    readDmSnapshot,
    navigateMessages,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    unsendDm
  };
})();
