(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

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

  function ingestDmBatch(payload, meta = null) {
    if (!payload || typeof payload !== 'object' || !TCO.RelayParser?.normalizeDmPayload) return null;
    const batch = TCO.RelayParser.normalizeDmPayload(payload, meta, { activeThreadId: getDmThreadId() });
    const hasThreads = Object.keys(batch.entities?.dmThreads || {}).length > 0;
    const hasMsgs = Object.keys(batch.collections?.dmMessageIdsByThreadId || {}).length > 0;
    if (hasThreads || hasMsgs) {
      TCO.Store?.ingestBatch?.(batch, { activeThreadId: getDmThreadId() || undefined });
    }
    return batch;
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      if (event.data.payload) {
        try {
          ingestDmBatch(event.data.payload, event.data.meta || null);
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
        canReply: Boolean(findDmInput())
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
    let row = dmRowIndex.get(msgId);
    if (!row || !document.contains(row)) {
      const grid = activeDmGrid();
      const tid = getDmThreadId();
      const targetMsg = tid ? (TCO.Store?.getDmMessages?.(tid) || []).find((m) => m.id === msgId) : null;
      const needle = targetMsg?.text?.trim();
      if (grid && needle) {
        const host = grid.firstElementChild || grid;
        row = Array.from(host.children).find((el) => (el.innerText || el.textContent || '').includes(needle)) || null;
        if (row) dmRowIndex.set(msgId, row);
      }
    }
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
    readDmSnapshot,
    normalizeDmRelayPayload: (payload, meta = null) => TCO.RelayParser?.normalizeDmPayload?.(payload, meta, { activeThreadId: getDmThreadId() }),
    navigateMessages,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    unsendDm
  };
})();
