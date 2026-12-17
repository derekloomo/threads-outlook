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

  function ingestDmBatch(payload, meta = null, activeOverride = null) {
    if (!payload || typeof payload !== 'object' || !TCO.RelayParser?.normalizeDmPayload) return null;
    const activeId = activeOverride !== null ? activeOverride : getDmThreadId();
    const batch = TCO.RelayParser.normalizeDmPayload(payload, meta, { activeThreadId: activeId });
    const threadsCount = Object.keys(batch.entities?.dmThreads || {}).length;
    const msgIdsByThread = batch.collections?.dmMessageIdsByThreadId || {};
    const messagesCount = Object.values(msgIdsByThread).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
    if (threadsCount > 0 || messagesCount > 0) {
      TCO.Store?.ingestBatch?.(batch, { commitFeed: false, activeThreadId: activeId || undefined });
    }
    return { batch, threadsCount, messagesCount };
  }

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function extractJsonScriptsFromHtml(html) {
    const texts = [];
    if (!html || typeof html !== 'string') return texts;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const attrs = m[1] || '';
      if (!/type\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (m[2]) texts.push(m[2]);
    }
    return texts;
  }

  let dmInboxInFlight = null;
  const dmThreadFetchInFlight = new Map();

  function fetchDmInbox() {
    if (dmInboxInFlight) return dmInboxInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const inboxUrl = `${getBaseOrigin()}/messages`;
    const task = fetch(inboxUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error' };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          const relevant = blocks.filter((raw) => {
            if (!raw || typeof raw !== 'string') return false;
            const hasSlideOrDm =
              raw.includes('get_slide_mailbox_') ||
              raw.includes('SlideThread') ||
              raw.includes('BarcelonaMessagesThreadListMailboxQuery') ||
              raw.includes('THMessagingViewerThread') ||
              raw.includes('threads_by_folder') ||
              raw.includes('direct_v2') ||
              raw.includes('thread_v2_id');
            if (!hasSlideOrDm) return false;
            if (
              raw.includes('SearchTypeaheadNullstate') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('SlideThread')
            ) {
              return false;
            }
            return true;
          });

          relevant.sort((a, b) => {
            const pa = (a.includes('BarcelonaMessagesThreadListMailboxQuery') || a.includes('get_slide_mailbox_')) ? 1 : 0;
            const pb = (b.includes('BarcelonaMessagesThreadListMailboxQuery') || b.includes('get_slide_mailbox_')) ? 1 : 0;
            return pb - pa;
          });

          let threadsCount = 0;
          let messagesCount = 0;
          for (const raw of relevant) {
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-inbox-sjs', url: finalUrl || inboxUrl });
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmInbox failed:', err);
        return { ok: false, reason: 'network_error' };
      })
      .finally(() => {
        dmInboxInFlight = null;
      });

    dmInboxInFlight = task;
    return task;
  }

  function fetchDmThreadMessages(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return Promise.resolve({ ok: false, reason: 'missing-id' });
    if (dmThreadFetchInFlight.has(tid)) return dmThreadFetchInFlight.get(tid);
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'unavailable' });

    const origin = getBaseOrigin();
    const candidates = [
      `${origin}/messages/t/${encodeURIComponent(tid)}/`,
      `${origin}/messages/${encodeURIComponent(tid)}`
    ];

    const tryUrl = (url) =>
      fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      }).then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired', messagesCount: 0 };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: 'http_error', messagesCount: 0 };
        }
        return resp.text().then((html) => {
          const blocks = extractJsonScriptsFromHtml(html);
          let messagesCount = 0;
          let threadsCount = 0;
          for (const raw of blocks) {
            if (!raw || typeof raw !== 'string') continue;
            if (
              !raw.includes('SlideMessage') &&
              !raw.includes('TH1To1Message') &&
              !raw.includes('SlideThread') &&
              !raw.includes('get_slide_mailbox_') &&
              !raw.includes('THMessaging') &&
              !raw.includes('messages') &&
              !raw.includes(tid)
            ) {
              continue;
            }
            try {
              const json = JSON.parse(raw);
              const res = ingestDmBatch(json, { source: 'dm-thread-sjs', url: finalUrl || url }, tid);
              if (res) {
                threadsCount += res.threadsCount;
                messagesCount += res.messagesCount;
              }
            } catch (_) {}
          }
          return { ok: true, threadsCount, messagesCount };
        });
      });

    const task = tryUrl(candidates[0])
      .then((firstRes) => {
        if (firstRes?.reason === 'session_expired') return firstRes;
        if (firstRes?.ok && firstRes.messagesCount > 0) return firstRes;
        return tryUrl(candidates[1]).then((secRes) => {
          if (secRes?.reason === 'session_expired') return secRes;
          if (secRes?.ok) {
            return {
              ok: true,
              threadsCount: (firstRes?.threadsCount || 0) + (secRes.threadsCount || 0),
              messagesCount: (firstRes?.messagesCount || 0) + (secRes.messagesCount || 0)
            };
          }
          return firstRes?.ok ? firstRes : secRes;
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchDmThreadMessages failed:', err);
        return { ok: false, reason: 'network_error', messagesCount: 0 };
      })
      .finally(() => {
        dmThreadFetchInFlight.delete(tid);
      });

    dmThreadFetchInFlight.set(tid, task);
    return task;
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      const payloads = TCO.RelayParser?.parseTapMessagePayloads
        ? TCO.RelayParser.parseTapMessagePayloads(event.data)
        : (event.data.payload ? [event.data.payload] : []);
      for (const payload of payloads) {
        try {
          ingestDmBatch(payload, event.data.meta || null);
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
  let dmPageNavInFlight = null;
  let dmThreadNavSeq = 0;

  const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function clickWithoutWindowScroll(el) {
    if (!el || typeof el.click !== 'function') return;
    const prevActive = (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement.closest?.('#tco-app-root')
    ) ? document.activeElement : null;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    try {
      el.click();
    } catch (_) {}
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(sx, sy);
    }
    const restore = () => {
      if (typeof window.scrollTo === 'function') {
        window.scrollTo(sx, sy);
      }
      if (prevActive && (!document.contains || document.contains(prevActive)) && typeof prevActive.focus === 'function') {
        try { prevActive.focus({ preventScroll: true }); } catch (_) {}
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(restore);
    } else {
      setTimeout(restore, 0);
    }
  }

  function extractAnchorPath(a) {
    const rawHref = (a?.getAttribute?.('href') || '').trim();
    if (!rawHref) return '';
    try {
      const base = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
      const u = new URL(rawHref, base);
      return u.pathname || '';
    } catch (_) {
      return rawHref.split('?')[0].split('#')[0];
    }
  }

  function isVisibleNavControl(el) {
    if (!el || isForeign(el) || el.closest('[hidden], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect?.();
    return Boolean(r && r.width > 0 && r.height > 0);
  }

  function findMessagesNavControl() {
    const anchors = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[data-pressable-container="true"], [role="dialog"]'))
      .filter((a) => /^\/messages(?:\/|$)/i.test(extractAnchorPath(a)));

    const exactLinks = anchors.filter((a) => /^\/messages\/?$/i.test(extractAnchorPath(a)));
    const visibleExact = exactLinks.filter(isVisibleNavControl);
    const inNav = (el) => Boolean(el.closest('nav, [role="navigation"], [role="tablist"], aside, header'));
    const pick =
      visibleExact.find(inNav) ||
      visibleExact[0] ||
      exactLinks.find(inNav) ||
      exactLinks[0] ||
      anchors.find((a) => isVisibleNavControl(a) && inNav(a)) ||
      anchors.find(isVisibleNavControl) ||
      anchors.find(inNav) ||
      anchors[0] ||
      null;
    if (pick) return pick;

    const msgLabelPat = /^(Messages|Direct|Chat|Inbox|訊息|私訊|聊天室)$/i;
    return Array.from(document.querySelectorAll('button, [role="button"], [role="link"]'))
      .filter((el) => isVisibleNavControl(el) && !el.closest('[data-pressable-container="true"], [role="dialog"]'))
      .find((el) => {
        const lbl = (controlLabel(el) || el.textContent || '').trim();
        return Boolean(lbl && msgLabelPat.test(lbl));
      }) || null;
  }

  function escapeRegex(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findNativeDmThreadEl(threadId) {
    const tid = String(threadId || '').trim();
    if (!tid) return null;

    const cached = dmThreadIndex.get(tid);
    if (cached && document.contains(cached) && !isForeign(cached)) {
      return cached;
    }

    const threadPathRe = new RegExp(`^/messages/t/${escapeRegex(tid)}(?:/|$)`, 'i');
    const links = Array.from(document.querySelectorAll('a[href]'))
      .filter((a) => !isForeign(a) && !a.closest('[hidden]'))
      .filter((a) => {
        const p = extractAnchorPath(a);
        return threadPathRe.test(p) || String(a.getAttribute('href') || '').includes(`/messages/t/${tid}`);
      });
    const freshLink =
      links.find((a) => {
        const r = a.getBoundingClientRect?.();
        return Boolean(r && r.width >= 120 && r.height > 0);
      }) ||
      links.find(isVisibleNavControl) ||
      links[0] ||
      null;
    if (freshLink) {
      dmThreadIndex.set(tid, freshLink);
      return freshLink;
    }

    const rowCached = dmRowIndex?.get?.(tid);
    if (rowCached && document.contains(rowCached) && !isForeign(rowCached)) {
      return rowCached;
    }

    const threads = TCO.Store?.getDmThreads?.() || [];
    const matched = threads.find((t) => String(t?.id || '') === tid);
    const nameTargets = [matched?.name, matched?.partnerUsername]
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 2 && !/^Thread\s+\S+$/i.test(s) && !/^Direct Message$/i.test(s));
    if (!nameTargets.length) return null;

    const scope = document.querySelector('[role="main"]') || document.body;
    const rows = Array.from(scope.querySelectorAll('[role="row"], [role="listitem"], [role="link"], [role="button"], a[href^="/messages"]'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden], [role="grid"]'));
    for (const targetName of nameTargets) {
      const lower = targetName.toLowerCase();
      const hit = rows.find((el) => {
        const txt = String(el.textContent || '').trim().toLowerCase();
        if (!txt) return false;
        return txt === lower || txt.startsWith(lower) || txt.includes(lower);
      });
      if (hit) {
        dmRowIndex?.set?.(tid, hit);
        return hit;
      }
    }
    return null;
  }

  function navigateMessages() {
    if (isOnMessagesPage()) return true;
    const pick = findMessagesNavControl();
    if (pick) {
      clickWithoutWindowScroll(pick);
      return true;
    }
    return false;
  }

  function openDmThread(threadId, _opts = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return false;
    if (getDmThreadId() === tid) return true;
    const el = findNativeDmThreadEl(tid);
    if (el) {
      clickWithoutWindowScroll(el);
      return true;
    }
    return false;
  }

  async function ensureNativeDmPage({ timeoutMs = 2500 } = {}) {
    if (isOnMessagesPage()) return true;
    if (dmPageNavInFlight) return dmPageNavInFlight;

    const task = (async () => {
      const deadline = Date.now() + timeoutMs;
      let clickedAt = 0;
      const tryClick = () => {
        const ctrl = findMessagesNavControl();
        if (ctrl) {
          clickWithoutWindowScroll(ctrl);
          clickedAt = Date.now();
          return true;
        }
        return false;
      };
      tryClick();

      while (Date.now() < deadline) {
        if (isOnMessagesPage()) return true;
        if (!clickedAt || Date.now() - clickedAt >= 450) {
          tryClick();
        }
        await waitMs(80);
      }
      return isOnMessagesPage();
    })().finally(() => {
      dmPageNavInFlight = null;
    });

    dmPageNavInFlight = task;
    return task;
  }

  async function ensureNativeDmThread(threadId, { timeoutMs = 3000 } = {}) {
    const tid = String(threadId || '').trim();
    if (!tid) return ensureNativeDmPage({ timeoutMs });

    const seq = ++dmThreadNavSeq;
    if (getDmThreadId() === tid && findDmScrollTargets().targets.length > 0) {
      return true;
    }

    const onDmPage = await ensureNativeDmPage({ timeoutMs: Math.min(2500, timeoutMs) });
    if (seq !== dmThreadNavSeq || !onDmPage) return false;

    const deadline = Date.now() + timeoutMs;
    let lastClickAt = 0;
    while (Date.now() < deadline) {
      if (seq !== dmThreadNavSeq || !isOnMessagesPage()) return false;
      const curTid = getDmThreadId();
      if (curTid === tid) {
        const { targets } = findDmScrollTargets();
        if (targets.length > 0) return true;
      } else if (!lastClickAt || Date.now() - lastClickAt >= 700) {
        const el = findNativeDmThreadEl(tid);
        if (el) {
          clickWithoutWindowScroll(el);
          lastClickAt = Date.now();
        }
      }
      await waitMs(100);
    }

    return Boolean(
      seq === dmThreadNavSeq &&
      isOnMessagesPage() &&
      getDmThreadId() === tid &&
      findDmScrollTargets().targets.length > 0
    );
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

  function findDmScrollTargets() {
    const grid = activeDmGrid();
    if (grid) {
      const fromGrid = dmScrollContainers(grid).filter((el) => el && el.scrollHeight > el.clientHeight + 10);
      if (fromGrid.length) return { grid, targets: fromGrid };
    }
    const scope = document.querySelector('[role="main"]') || document.body;
    const candidates = Array.from(scope.querySelectorAll('[role="log"], [role="grid"], div'))
      .filter((el) => !isForeign(el) && !el.closest('[hidden]'))
      .filter((el) => {
        if (el.scrollHeight <= el.clientHeight + 20) return false;
        const oy = getComputedStyle(el).overflowY;
        if (oy !== 'auto' && oy !== 'scroll') return false;
        const r = el.getBoundingClientRect();
        return r.height >= 120 && r.width >= 180;
      });
    candidates.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
    const targets = candidates.length ? [candidates[0]] : (grid ? dmScrollContainers(grid) : []);
    return { grid: grid || targets[0] || null, targets };
  }

  async function loadOlderDm(threadId) {
    const tid = String(
      threadId ||
      getDmThreadId() ||
      TCO.Store?.getActive?.()?.dmActiveThreadId ||
      ''
    ).trim();
    let { grid, targets } = findDmScrollTargets();
    if (!targets.length || (tid && getDmThreadId() !== tid)) {
      const ready = tid
        ? await ensureNativeDmThread(tid)
        : await ensureNativeDmPage();
      if (!ready) return false;
      ({ grid, targets } = findDmScrollTargets());
    }
    if (!targets.length) return false;

    const nudgeToOlderEdge = (el, toEdge) => {
      let colRev = false;
      try {
        const st = getComputedStyle(el);
        const childSt = el.firstElementChild ? getComputedStyle(el.firstElementChild) : null;
        colRev = st.flexDirection === 'column-reverse' || childSt?.flexDirection === 'column-reverse';
      } catch (_) {}

      if (colRev) {
        el.scrollTop = toEdge ? -el.scrollHeight : Math.min(0, -el.scrollHeight + 48);
      } else {
        el.scrollTop = toEdge ? 0 : Math.min(48, el.scrollHeight);
      }
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
      if (toEdge && typeof WheelEvent === 'function') {
        try {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true }));
        } catch (_) {}
      }
    };

    for (const el of targets) nudgeToOlderEdge(el, false);
    const triggerOlder = () => {
      for (const el of targets) nudgeToOlderEdge(el, true);
      const spinner = grid?.querySelector('[role="status"], [role="progressbar"]');
      if (spinner) {
        try { spinner.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (_) {}
      }
    };
    requestAnimationFrame(triggerOlder);
    setTimeout(triggerOlder, 240);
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
          try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); }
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

  const POLL_DM_ACTIVE_MS = 8000;
  const POLL_BG_VISIBLE_MS = 30000;
  const POLL_HIDDEN_MS = 60000;
  const VISIBILITY_RESYNC_GAP_MS = 5000;

  let pollActive = false;
  let isPolling = false;
  let pollTimer = null;
  let pollScheduledMs = 0;
  let lastPollAt = 0;
  let pollStateGetter = null;
  let pollVisBound = false;

  function getPollTarget() {
    const state = typeof pollStateGetter === 'function' ? (pollStateGetter() || {}) : {};
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    if (!visible) {
      return { intervalMs: POLL_HIDDEN_MS, fetchThread: false, activeThreadId: '' };
    }
    if (state.isDmView) {
      const tid = String(state.activeThreadId || '').trim();
      return { intervalMs: POLL_DM_ACTIVE_MS, fetchThread: Boolean(tid), activeThreadId: tid };
    }
    return { intervalMs: POLL_BG_VISIBLE_MS, fetchThread: false, activeThreadId: '' };
  }

  function scheduleNextPoll(delayOverride = null) {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!pollActive) {
      pollScheduledMs = 0;
      return;
    }
    const target = getPollTarget();
    const waitMs = typeof delayOverride === 'number' ? delayOverride : target.intervalMs;
    pollScheduledMs = waitMs;
    pollTimer = setTimeout(runPollTick, waitMs);
  }

  function isPollBetaEnabled() {
    if (typeof pollStateGetter === 'function') {
      const st = pollStateGetter();
      if (st && typeof st.betaActive === 'boolean') return st.betaActive;
    }
    return Boolean(TCO.isBetaActive?.(TCO.Store?.getActive?.()?.config));
  }

  function runPollTick() {
    pollTimer = null;
    if (!pollActive || !isPollBetaEnabled()) {
      stopDmPolling();
      return;
    }
    if (isPolling) {
      scheduleNextPoll();
      return;
    }

    const target = getPollTarget();
    isPolling = true;
    const tasks = [fetchDmInbox()];
    if (target.fetchThread && target.activeThreadId) {
      tasks.push(fetchDmThreadMessages(target.activeThreadId));
    }

    Promise.all(tasks.map((p) => Promise.resolve(p).catch(() => null)))
      .finally(() => {
        isPolling = false;
        lastPollAt = Date.now();
        if (pollActive) scheduleNextPoll();
      });
  }

  function onPollVisibilityChange() {
    if (!pollActive) return;
    if (document.visibilityState === 'visible') {
      if (Date.now() - lastPollAt > VISIBILITY_RESYNC_GAP_MS) {
        if (pollTimer !== null) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        runPollTick();
      } else {
        scheduleNextPoll();
      }
      return;
    }
    scheduleNextPoll();
  }

  function startDmPolling(getState) {
    pollStateGetter = typeof getState === 'function' ? getState : null;
    if (!isPollBetaEnabled()) return false;
    if (pollActive) {
      pokeDmPolling();
      return true;
    }
    pollActive = true;
    if (!pollVisBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = true;
    }
    scheduleNextPoll(1500);
    return true;
  }

  function pokeDmPolling() {
    if (!pollActive || isPolling) return;
    const { intervalMs } = getPollTarget();
    if (intervalMs !== pollScheduledMs) {
      scheduleNextPoll();
    }
  }

  function stopDmPolling() {
    pollActive = false;
    pollScheduledMs = 0;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (pollVisBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onPollVisibilityChange);
      pollVisBound = false;
    }
  }

  TCO.DmAdapter = {
    isOnMessagesPage,
    getDmThreadId,
    readDmSnapshot,
    normalizeDmRelayPayload: (payload, meta = null) => TCO.RelayParser?.normalizeDmPayload?.(payload, meta, { activeThreadId: getDmThreadId() }),
    fetchDmInbox,
    fetchDmThreadMessages,
    navigateMessages,
    ensureNativeDmPage,
    ensureNativeDmThread,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    unsendDm,
    startDmPolling,
    stopDmPolling,
    pokeDmPolling
  };
})();
