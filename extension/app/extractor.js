(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const ROOT_ID = '#tco-app-root';

  const postNodeIndex = new Map();
  const expandBtnIndex = new Map();
  const videoNodeIndex = new Map();
  const sidebarNodeIndex = new Map();
  const dmThreadIndex = new Map();
  const dmRowIndex = new Map();

  const BLOCK_ELEMS = new Set([
    'DIV', 'P', 'BR', 'LI', 'SECTION', 'ARTICLE', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6'
  ]);

  const NOISE_ARIA = /^(Like|Unlike|Comment|Reply|Repost|Remove repost|Share|Save|Unsave|Bookmark|More|Audio|Mute|Unmute|Translate|See translation|See original|See more|讚|取消讚|留言|回覆|轉發|分享|儲存|已儲存|取消儲存|收藏|更多|翻譯|查看翻譯|顯示原文|顯示更多)/i;
  const NOISE_LABEL = /^(Translate|翻譯|查看翻譯|顯示原文|儲存|已儲存|取消儲存|收藏|讚|留言|回覆|轉發|分享|更多|Audio is muted|已靜音|Follow|追蹤|Following|追蹤中|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+)$/i;
  const EXPAND_REPLY_PAT = /^(顯示回覆|顯示更多回覆|查看回覆|顯示\s*\d+\s*則回覆|查看其他.*回覆|View replies|View more replies|Show replies|View \d+ more repl|Show \d+ more repl)/i;
  const MAIN_COL_PAT = /^(為你推薦|追蹤中|首頁|For you|Following|Home)$/i;
  const SIDEBAR_PATS = {
    trending: /^(最新趨勢話題|趨勢話題|熱門話題|Trending( now| topics)?)$/i,
    suggested: /^(追蹤建議|推薦追蹤|Suggested for you|Suggestions for you|Follow suggestions|Who to follow)$/i
  };
  const TOPIC_COUNT_PAT = /^[\d,.]+\s*(萬|千|K|M)?\s*(則貼文|篇貼文|posts?)$/i;
  const FOLLOW_PAT = /^(追蹤|Follow|追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWING_PAT = /^(追蹤中|Following|已追蹤|已要求|Requested)$/i;
  const FOLLOWERS_PAT = /(位粉絲|粉絲|followers?)$/i;
  const DM_TIME_PAT = /^(\d+\s*[smhdwy]|剛剛|現在|Just now|Yesterday|昨天|\d+\s*(秒|分鐘|小時|天|週|個月|年))$/i;
  const DM_CHROME_PAT = /^(Go to original message|More options|Add a reaction|React|Reply|Forward|Unsend|More|Send|Like|Audio|Mute|Unmute|前往原始訊息|更多選項|新增表情符號|回覆|轉寄|收回|更多|傳送|讚)$/i;

  const isForeign = (el) => Boolean(el && el.closest(ROOT_ID));
  const ownedBy = (node, host) => node.closest('[data-pressable-container="true"]') === host;

  function controlLabel(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const svg = el.querySelector('svg');
    if (!svg) return '';
    return (svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent || '').trim();
  }

  function plainTextNoSvg(el) {
    let acc = '';
    const visit = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        acc += n.nodeValue || '';
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const tag = n.tagName.toUpperCase();
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
      if (n !== el && n.getAttribute('data-pressable-container') === 'true') return;
      for (const child of n.childNodes) visit(child);
    };
    visit(el);
    return acc.trim();
  }

  function extractCount(btn) {
    const text = plainTextNoSvg(btn);
    const m = text.match(/[\d,.]+\s*[KkMm萬千]?/);
    return m ? m[0].replace(/\s+/g, '') : '';
  }

  function walkVisibleText(root, skipFn) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        out += n.nodeValue || '';
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      if (n !== root && skipFn && skipFn(n)) return;
      const tag = n.tagName.toUpperCase();
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT' || tag === 'VIDEO' || tag === 'AUDIO') return;
      if (tag === 'BR') {
        out += '\n';
        return;
      }
      const block = BLOCK_ELEMS.has(tag);
      if (block && out && !out.endsWith('\n')) out += '\n';
      for (const c of n.childNodes) walk(c);
      if (block && out && !out.endsWith('\n')) out += '\n';
    };
    walk(root);
    return out;
  }

  function mostlyOverlaps(a, b) {
    if (!a || !b || !a.width || !a.height || !b.width || !b.height) return false;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const minArea = Math.min(a.width * a.height, b.width * b.height);
    return minArea > 0 && (x * y) / minArea > 0.65;
  }

  function isOnScreen(el) {
    if (!el || !document.contains(el) || el.closest('[hidden]')) return false;
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 100 && r.height >= 20;
  }

  function readActions(container) {
    const out = {
      likesLabel: '',
      repliesLabel: '',
      repostsLabel: '',
      sharesLabel: '',
      isLiked: false,
      likeBtn: null,
      replyBtn: null,
      repostBtn: null
    };
    const btns = Array.from(container.querySelectorAll('button, [role="button"]')).filter((b) => ownedBy(b, container));
    for (const b of btns) {
      const lbl = controlLabel(b);
      if (!lbl) continue;
      const num = extractCount(b);
      if (/^(Like|Unlike|讚|取消讚|喜歡|收回讚)/i.test(lbl)) {
        out.likeBtn = b;
        out.likesLabel = num;
        const svg = b.querySelector('svg');
        const col = svg ? getComputedStyle(svg).color : '';
        out.isLiked = /^(Unlike|取消讚|收回讚)/i.test(lbl) || /255,\s*(0|48),\s*(52|64)/.test(col);
      } else if (/^(Comment|Reply|留言|回覆)/i.test(lbl)) {
        out.replyBtn = b;
        out.repliesLabel = num;
      } else if (/^(Repost|Remove repost|轉發|移除轉發)/i.test(lbl)) {
        out.repostBtn = b;
        out.repostsLabel = num;
      } else if (/^(Share|分享)/i.test(lbl)) {
        out.sharesLabel = num;
      }
    }
    return out;
  }

  function readMedia(container, avatarUrl, postId, nested) {
    const media = [];
    const seen = new Set();
    const posterSrcs = new Set();
    const vidRects = [];

    const vids = Array.from(container.querySelectorAll('video')).filter((v) => ownedBy(v, container));
    vids.forEach((v, idx) => {
      const src = v.currentSrc || v.src || v.querySelector('source')?.src || '';
      const isBlob = /^blob:/i.test(src);
      const vr = v.getBoundingClientRect();
      const hasBox = vr.width > 20 && vr.height > 20;
      if (hasBox) vidRects.push(vr);

      let poster = v.poster || '';
      const wrap = v.closest('[role="button"]') || v.parentElement?.parentElement || v.parentElement;
      if (wrap && container.contains(wrap)) {
        wrap.querySelectorAll('img').forEach((im) => {
          if (im.src) {
            posterSrcs.add(im.src);
            if (!poster) poster = im.src;
          }
        });
      }

      const liveKey = `${nested ? 'q:' : ''}${postId}:v:${idx}`;
      if (src || isBlob || poster || hasBox) {
        videoNodeIndex.set(liveKey, { video: v, container, idx, postId: nested ? '' : postId });
        media.push({
          type: 'video',
          url: isBlob ? '' : src,
          poster,
          liveKey,
          isLiveStream: isBlob || !src
        });
      }
    });

    const imgs = Array.from(container.querySelectorAll('img')).filter((im) => ownedBy(im, container));
    for (const im of imgs) {
      const src = im.src || '';
      if (!src || seen.has(src) || posterSrcs.has(src) || (avatarUrl && src === avatarUrl)) continue;
      const alt = (im.alt || '').toLowerCase();
      if (alt.includes('profile picture') || alt.includes('大頭貼') || alt.includes('頭像')) continue;

      const anchor = im.closest('a');
      if (anchor) {
        const href = anchor.getAttribute('href') || '';
        if (/^\/@[^/]+\/?$/.test(href) || href.startsWith('http')) continue;
      }

      if (vidRects.length && vidRects.some((vr) => mostlyOverlaps(im.getBoundingClientRect(), vr))) continue;

      const w = im.naturalWidth || im.width || 0;
      const h = im.naturalHeight || im.height || 0;
      if (w > 0 && w < 44 && h > 0 && h < 44) continue;

      seen.add(src);
      media.push({ type: 'image', url: src, alt: im.alt || '' });
    }

    return media;
  }

  function readLinkCards(container) {
    const cards = [];
    const seen = new Set();
    const anchors = Array.from(container.querySelectorAll('a[href]')).filter((a) => ownedBy(a, container));
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) continue;
      if (href.includes('threads.com/@') || href.includes('threads.net/@')) continue;

      let thumb = a.querySelector('img')?.src || '';
      if (!thumb) {
        const bgEl = a.querySelector('[style*="background-image"]');
        const m = bgEl?.style?.backgroundImage?.match(/url\(["']?([^"')]+)["']?\)/);
        if (m) thumb = m[1];
      }

      const lines = (a.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      if (!thumb && lines.length < 2) continue;

      let target = href;
      try {
        const u = new URL(href);
        if (u.hostname === 'l.threads.com' && u.searchParams.get('u')) {
          target = u.searchParams.get('u');
        }
      } catch (_) {}

      if (seen.has(target)) continue;
      seen.add(target);

      let fallbackHost = target;
      try { fallbackHost = new URL(target).hostname.replace(/^www\./, ''); } catch (_) {}

      const startsWithDomain = lines[0] && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(lines[0]);
      const domain = startsWithDomain ? lines[0] : fallbackHost;
      const bodyLines = startsWithDomain ? lines.slice(1) : lines;

      cards.push({
        url: target,
        domain,
        title: bodyLines[0] || target,
        subtitle: bodyLines.slice(1).join(' · '),
        thumb
      });
    }
    return cards;
  }

  function readBodyText(container, username, topicTag, actions) {
    const skip = (node) => {
      if (node.getAttribute('data-pressable-container') === 'true') return true;
      const tag = node.tagName.toUpperCase();
      if (tag === 'SVG' || tag === 'VIDEO' || tag === 'AUDIO') return true;
      const aria = (node.getAttribute('aria-label') || '').trim();
      if (aria === 'Video player' || aria === '影片播放器') return true;
      if (tag === 'A') {
        if (node.querySelector('img') || node.querySelector('time')) return true;
        const href = node.getAttribute('href') || '';
        if (href.includes('tag_id=') || href.includes('serp_type=tags')) return true;
        if (/^\/@[^/]+\/?$/.test(href)) {
          const txt = plainTextNoSvg(node);
          if (!txt || txt === username || txt === `@${username}`) return true;
        }
      }
      if (tag === 'BUTTON' || node.getAttribute('role') === 'button') {
        if (NOISE_ARIA.test(aria)) return true;
        if (NOISE_LABEL.test(plainTextNoSvg(node))) return true;
      }
      return false;
    };

    const raw = walkVisibleText(container, skip).replace(/\u00A0/g, ' ');
    let lines = raw.split('\n').map((s) => s.trim()).filter(Boolean);

    const headSkip = new Set([
      username, `@${username}`, topicTag, '·', '•',
      'Author', '作者', 'Verified', '已驗證', 'Pinned', '已置頂', 'Follow', '追蹤'
    ].filter(Boolean));

    while (lines.length && headSkip.has(lines[0])) lines.shift();
    if (lines.length && /^\d+[smhdw]$|^剛剛$|^\d+\s*(秒|分鐘|小時|天|週)/.test(lines[0])) lines.shift();
    while (lines.length && headSkip.has(lines[0])) lines.shift();

    const countSet = new Set([actions.likesLabel, actions.repliesLabel, actions.repostsLabel, actions.sharesLabel].filter(Boolean));
    lines = lines.filter((l) => !/^(儲存|已儲存|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+|Translate|查看翻譯|翻譯)$/i.test(l));
    while (lines.length && countSet.has(lines[lines.length - 1])) lines.pop();

    return lines
      .map((l) => l.replace(/\s*(Translate|查看翻譯|翻譯|儲存|AI\s*內容)$/i, '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  function parsePostNode(container, nested = false) {
    const links = Array.from(container.querySelectorAll('a[href]')).filter((a) => ownedBy(a, container));
    const timeAnchor = links.find((a) => a.querySelector('time'));
    const timeEl = timeAnchor?.querySelector('time') ||
      Array.from(container.querySelectorAll('time')).find((t) => ownedBy(t, container));

    const postHref = timeAnchor?.getAttribute('href') || '';
    const postMatch = postHref.match(/\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);
    const authorAnchor = links.find((a) => /^\/@[^/]+\/?$/.test(a.getAttribute('href') || ''));

    const username =
      postMatch?.[1] ||
      (authorAnchor?.getAttribute('href') || '').replace(/^\/@/, '').replace(/\/$/, '') ||
      '';
    if (!username && !postMatch) return null;

    const id = postMatch?.[2] || `post-${username}-${(container.innerText || '').slice(0, 32).replace(/\W+/g, '')}`;
    const origin = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
    const url = postHref ? new URL(postHref, origin).href : `${origin}/@${username}`;

    const avatarUrl =
      links
        .filter((a) => /^\/@[^/]+\/?$/.test(a.getAttribute('href') || ''))
        .map((a) => a.querySelector('img')?.src)
        .find(Boolean) || '';

    const topicAnchor = links.find((a) => {
      const h = a.getAttribute('href') || '';
      return h.includes('tag_id=') || h.includes('serp_type=tags');
    });
    const topicTag = (topicAnchor?.innerText || '').trim();

    const dt = timeEl?.getAttribute('datetime');
    const parsedMs = dt ? Date.parse(dt) : NaN;
    const timestamp = Number.isNaN(parsedMs) ? Date.now() : parsedMs;
    const rawTime = (timeEl?.innerText || '').trim();

    const topLines = (container.innerText || '').split('\n').slice(0, 6).map((s) => s.trim());
    const isOp = topLines.some((l) => /^(Author|作者)$/i.test(l));

    const actions = readActions(container);
    const media = readMedia(container, avatarUrl, id, nested);
    const linkCards = readLinkCards(container);
    const text = readBodyText(container, username, topicTag, actions);

    let quotedPost = null;
    if (!nested) {
      const inner = container.querySelector('[data-pressable-container="true"]');
      if (inner) quotedPost = parsePostNode(inner, true);
      postNodeIndex.set(id, container);
    }

    return TCO.Schema.createPostRecord({
      id,
      username,
      avatarUrl,
      topicTag,
      url,
      postHref,
      timestamp,
      rawTime,
      text,
      media,
      linkCards,
      quotedPost,
      likesLabel: actions.likesLabel,
      repliesLabel: actions.repliesLabel,
      repostsLabel: actions.repostsLabel,
      isLiked: actions.isLiked,
      isOp
    });
  }

  // ---- Sidebar (Trending & Suggested) ----
  function locateSidebarRoots() {
    const found = {};
    for (const el of document.querySelectorAll('h1, h2, h3, [role="heading"], span')) {
      if (el.childElementCount > 1) continue;
      const txt = (el.textContent || '').trim();
      if (!txt || txt.length > 26) continue;
      for (const [kind, pat] of Object.entries(SIDEBAR_PATS)) {
        if (found[kind] || !pat.test(txt)) continue;
        if (isForeign(el) || el.closest('[hidden]')) continue;
        const r = el.getBoundingClientRect();
        if (el.offsetParent === null || !r.width || !r.height) continue;
        found[kind] = el;
      }
      if (found.trending && found.suggested) break;
    }

    const roots = {};
    for (const [kind, heading] of Object.entries(found)) {
      const sibling = Object.entries(found).find(([k]) => k !== kind)?.[1] || null;
      const hr = heading.getBoundingClientRect();
      let best = heading.parentElement;
      let cur = heading.parentElement;
      while (cur && cur !== document.body) {
        if (sibling && cur.contains(sibling)) break;
        const r = cur.getBoundingClientRect();
        if (r.left < hr.left - 48 || r.width > 520) break;
        best = cur;
        cur = cur.parentElement;
      }
      if (best) roots[kind] = best;
    }
    return roots;
  }

  function extractTrending(root) {
    const countNodes = Array.from(root.querySelectorAll('span, div')).filter(
      (el) => el.childElementCount === 0 && TOPIC_COUNT_PAT.test((el.textContent || '').trim())
    );
    const items = [];
    const seen = new Set();
    for (const leaf of countNodes) {
      let item = leaf;
      while (
        item.parentElement &&
        item.parentElement !== root &&
        countNodes.filter((c) => item.parentElement.contains(c)).length === 1
      ) {
        item = item.parentElement;
      }
      const lines = (item.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const countLabel = lines.find((l) => TOPIC_COUNT_PAT.test(l)) || '';
      const title = lines.find((l) => l !== countLabel) || '';
      if (!title) continue;
      const id = `tr:${title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const openEl = item.closest('a[href], [role="link"], [role="button"]') || item;
      sidebarNodeIndex.set(id, { openEl, followEl: null });
      items.push({
        id,
        kind: 'trending',
        title,
        summary: lines.filter((l) => l !== title && l !== countLabel).join(' '),
        countLabel
      });
    }
    return items;
  }

  function extractSuggested(root) {
    const handleOf = (a) => {
      const m = (a.getAttribute('href') || '').match(/^\/@([^/?#]+)\/?$/);
      return m ? m[1] : null;
    };
    const byHandle = new Map();
    for (const a of root.querySelectorAll('a[href^="/@"]')) {
      const u = handleOf(a);
      if (u && !byHandle.has(u)) byHandle.set(u, a);
    }

    const items = [];
    for (const [username, link] of byHandle.entries()) {
      let card = link;
      while (card.parentElement && card.parentElement !== root) {
        const users = new Set(Array.from(card.parentElement.querySelectorAll('a[href^="/@"]')).map(handleOf).filter(Boolean));
        if (users.size > 1) break;
        card = card.parentElement;
      }
      const followEl = Array.from(card.querySelectorAll('button, [role="button"]')).find((b) =>
        FOLLOW_PAT.test((b.innerText || b.textContent || '').trim())
      ) || null;
      const fText = followEl ? (followEl.innerText || followEl.textContent || '').trim() : '';
      const lines = (card.innerText || '').split('\n').map((s) => s.trim()).filter((l) => l && l !== fText && l !== username);
      const followersLabel = lines.find((l) => FOLLOWERS_PAT.test(l)) || '';
      const rest = lines.filter((l) => l !== followersLabel);
      const id = `sg:${username}`;
      sidebarNodeIndex.set(id, { openEl: link, followEl });
      items.push({
        id,
        kind: 'suggested',
        username,
        displayName: rest[0] || '',
        bio: rest.slice(1).join('\n'),
        followersLabel,
        isFollowing: FOLLOWING_PAT.test(fText),
        avatarLetter: (username[0] || 'U').toUpperCase(),
        avatarColor: TCO.hashColor(username)
      });
    }
    return items;
  }

  function readSidebar() {
    const roots = locateSidebarRoots();
    return {
      roots: Object.values(roots),
      data: {
        trending: roots.trending ? extractTrending(roots.trending) : [],
        suggested: roots.suggested ? extractSuggested(roots.suggested) : []
      }
    };
  }

  // ---- Multi-column feed discovery ----
  function isOnHomeFeed() {
    if (!/^https?:$/i.test(location.protocol)) return true;
    return location.pathname === '/' || /^\/(for_you|following)\/?$/i.test(location.pathname);
  }

  function getPostDetailId() {
    const m = location.pathname.match(/\/@[^/]+\/post\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function getFeedColumns() {
    const cols = new Set();
    for (const p of document.querySelectorAll('[data-pressable-container="true"]')) {
      if (isForeign(p)) continue;
      let cur = p.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const oy = getComputedStyle(cur).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 50) {
          cols.add(cur);
          break;
        }
        cur = cur.parentElement;
      }
    }
    const sideRoots = Object.values(locateSidebarRoots()).filter(Boolean);
    return Array.from(cols)
      .filter((el) => !sideRoots.some((r) => r.contains(el) || el.contains(r)))
      .map((el) => {
        let title = '';
        let a = el.parentElement;
        for (let d = 0; a && a !== document.body && d < 6; d++, a = a.parentElement) {
          const leaf = Array.from(a.querySelectorAll('span, div, h1, h2')).find((n) => {
            if (el.contains(n) || n.children.length) return false;
            const t = (n.textContent || '').trim();
            return t.length > 0 && t.length < 20;
          });
          if (leaf) { title = leaf.textContent.trim(); break; }
        }
        return { el, title };
      });
  }

  function pickMainColumn(cols = getFeedColumns()) {
    if (!cols.length) return null;
    const named = cols.find((c) => MAIN_COL_PAT.test(c.title));
    if (named) return named.el;
    return cols.sort((a, b) => a.el.getBoundingClientRect().left - b.el.getBoundingClientRect().left)[0].el;
  }

  function topLevelPostNodes() {
    const all = Array.from(document.querySelectorAll('[data-pressable-container="true"]'));
    const cols = isOnHomeFeed() ? getFeedColumns() : [];
    const mainCol = cols.length > 1 ? pickMainColumn(cols) : null;
    return all.filter((el) => {
      if (isForeign(el)) return false;
      if (mainCol && !mainCol.contains(el)) return false;
      if (!isOnScreen(el)) return false;
      return !el.parentElement?.closest('[data-pressable-container="true"]');
    });
  }

  function findExpandButton(scope, excluded) {
    if (!scope) return null;
    for (const el of scope.querySelectorAll('a, button, [role="button"]')) {
      if (isForeign(el) || excluded.some((c) => c.contains(el))) continue;
      const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
      if (txt && txt.length <= 40 && EXPAND_REPLY_PAT.test(txt)) {
        return { el, label: txt };
      }
    }
    return null;
  }

  function findReplyCluster(container, mainContainer) {
    let cur = container.parentElement;
    let best = container.parentElement;
    for (let d = 0; d < 3 && cur && cur !== document.body; d++) {
      if (mainContainer && cur.contains(mainContainer)) break;
      const inside = Array.from(cur.querySelectorAll('[data-pressable-container="true"]'))
        .filter((n) => !n.parentElement?.closest('[data-pressable-container="true"]'));
      if (inside.length >= 1 && inside.length <= 6) best = cur;
      else break;
      cur = cur.parentElement;
    }
    return best;
  }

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
      items.push({
        id,
        name,
        preview,
        timeLabel,
        unread,
        isActive: id === activeId,
        avatarUrl: a.querySelector('img')?.src || '',
        avatarLetter: (name[0] || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      });
    }
    return items;
  }

  function readDmRowShared(row) {
    const origin = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
    const els = Array.from(row.querySelectorAll('a[href*="/post/"]'));
    const cards = [];
    const seen = new Set();

    for (const a of els) {
      const m = (a.getAttribute('href') || '').match(/\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);
      if (!m) continue;
      const url = new URL(a.getAttribute('href'), origin).href;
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
      cards.push({ url, author, text: lines.slice(0, 6).join('\n'), thumb: thumbEl?.src || '' });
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

  function classifyDmAlignment(row, rowRect, hasMedia, hasShared, lineCount) {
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
      if (r.width >= 6 && r.height >= 10 && r.width < rowRect.width * 0.92) {
        box = r;
        break;
      }
    }
    if (!box) {
      for (const el of row.querySelectorAll('div, span')) {
        if (el.childElementCount > 2) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 10 && r.height >= 12 && r.width < rowRect.width * 0.85 && (el.innerText || '').trim()) {
          box = r;
          break;
        }
      }
    }
    if (!box) return { kind: 'message', isSelf: false };

    const leftGap = Math.max(0, box.left - rowRect.left);
    const rightGap = Math.max(0, rowRect.right - box.right);

    if (!hasMedia && !hasShared && lineCount === 1 && box.width < rowRect.width * 0.55 && Math.abs(leftGap - rightGap) < 48 && leftGap > 60) {
      return { kind: 'divider', isSelf: false };
    }
    return { kind: 'message', isSelf: rightGap < leftGap - 24 };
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

    if (grid) {
      const gr = grid.getBoundingClientRect();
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
        const lines = walkVisibleText(row, skip).replace(/\u00A0/g, ' ').split('\n').map((s) => s.trim()).filter((s) => s && !DM_CHROME_PAT.test(s));
        const hasMedia = media.length > 0;
        const hasShared = shared.cards.length > 0;
        if (!lines.length && !hasMedia && !hasShared) return;

        const { kind, isSelf } = classifyDmAlignment(row, rr, hasMedia, hasShared, lines.length);
        const id = `dm-${threadId || 'cur'}-${idx}`;
        dmRowIndex.set(id, row);

        messages.push({
          id,
          kind,
          isSelf,
          text: lines.join('\n').trim(),
          media,
          sharedPosts: shared.cards,
          hasMedia
        });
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

  function snapshotPage() {
    if (isOnMessagesPage()) {
      const activeThreadId = getDmThreadId();
      const threads = readDmThreads();
      const activeChat = activeThreadId ? readDmConversation(activeThreadId, threads) : null;
      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: 'dm',
        sidebar: { trending: [], suggested: [] },
        dm: { activeThreadId, threads, activeChat }
      };
    }

    const sidebar = readSidebar();
    const nodes = topLevelPostNodes().filter((c) => !sidebar.roots.some((r) => r.contains(c)));
    const entries = [];
    const seen = new Set();

    for (const c of nodes) {
      const post = parsePostNode(c, false);
      if (post && !seen.has(post.id)) {
        seen.add(post.id);
        entries.push({ post, node: c });
      }
    }

    const detailId = getPostDetailId();
    if (detailId) {
      const mainEntry = entries.find((e) => e.post.id === detailId) || null;
      if (!mainEntry) {
        return {
          schemaVersion: TCO.Schema.SCHEMA_VERSION,
          pageType: 'detail-loading',
          detailId,
          mainPost: null,
          replies: [],
          sidebar: sidebar.data
        };
      }

      const mainPost = mainEntry.post;
      const mainRect = mainEntry.node.getBoundingClientRect();
      const replyEntries = entries.filter((e) => {
        if (e.post.id === mainPost.id) return false;
        if (!(mainEntry.node.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const r = e.node.getBoundingClientRect();
        const overlapX = Math.min(mainRect.right, r.right) - Math.max(mainRect.left, r.left);
        return overlapX >= Math.min(mainRect.width, r.width) * 0.45;
      });

      const roots = new Map();
      const groups = new Map();
      for (const entry of replyEntries) {
        const anchor = findReplyCluster(entry.node, mainEntry.node);
        if (entry.post.author.username === mainPost.author.username) {
          entry.post.thread.isOp = true;
        }
        if (anchor && roots.has(anchor)) {
          entry.post.thread.depth = 1;
          entry.post.thread.parentAuthor = roots.get(anchor).author.username;
          groups.get(anchor).push(entry);
        } else {
          entry.post.thread.depth = 0;
          entry.post.thread.parentAuthor = '';
          if (anchor) {
            roots.set(anchor, entry.post);
            groups.set(anchor, [entry]);
          }
        }
      }

      for (const [anchor, list] of groups.entries()) {
        const last = list[list.length - 1];
        const hit = findExpandButton(anchor, list.map((g) => g.node));
        if (hit) {
          last.post.thread.hasExpandReplies = true;
          last.post.thread.expandRepliesLabel = hit.label;
          expandBtnIndex.set(last.post.id, hit.el);
        }
      }

      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: 'detail',
        detailId,
        mainPost,
        replies: replyEntries.map((e) => e.post),
        sidebar: sidebar.data
      };
    }

    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'feed',
      posts: entries.map((e) => e.post).filter((p) => Boolean(p.postHref)),
      sidebar: sidebar.data
    };
  }

  // ---- Action Drivers ----
  function triggerPostAction(postId, kind) {
    const node = postNodeIndex.get(postId);
    if (!node || !document.contains(node)) return { ok: false };
    const acts = readActions(node);
    const btn = kind === 'like' ? acts.likeBtn : kind === 'repost' ? acts.repostBtn : acts.replyBtn;
    if (!btn) return { ok: false };
    btn.click();
    return { ok: true };
  }

  function openPostDetail(post) {
    const node = postNodeIndex.get(post.id);
    if (node && document.contains(node)) {
      const link = Array.from(node.querySelectorAll('a[href*="/post/"]'))
        .find((a) => ownedBy(a, node) && a.querySelector('time'));
      if (link) { link.click(); return true; }
    }
    if (post.url) { location.href = post.url; return true; }
    return false;
  }

  function navigateHome() {
    const links = Array.from(document.querySelectorAll('nav a[href="/"], [role="navigation"] a[href="/"], a[href="/"]'))
      .filter((a) => !isForeign(a));
    const best = links.find((a) => /^(Home|For you|首頁|為你推薦)$/i.test((a.innerText || '').trim()) || /^(Home|For you|首頁|為你推薦)$/i.test(controlLabel(a)))
      || links.find((a) => a.closest('nav, [role="navigation"]'))
      || links[0];
    if (best) { best.click(); return true; }
    if (/^https?:$/i.test(location.protocol)) { location.href = '/'; return true; }
    return false;
  }

  function navigateBack() {
    const btn = Array.from(document.querySelectorAll('button, [role="button"]'))
      .find((b) => !isForeign(b) && /^(Back|返回)$/i.test(controlLabel(b)));
    if (btn) { btn.click(); return true; }
    if (history.length > 1) { history.back(); return true; }
    return navigateHome();
  }

  function scrollFeedDown() {
    const cols = getFeedColumns();
    const main = cols.length > 1 ? pickMainColumn(cols) : null;
    if (main) {
      main.scrollBy({ top: Math.max(main.clientHeight * 1.4, 900), behavior: 'auto' });
      return;
    }
    window.scrollBy({ top: Math.max(window.innerHeight * 1.4, 900), behavior: 'auto' });
  }

  function openNativeComposer() {
    const btn = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .find((el) => !isForeign(el) && /^(Create|建立|發文|新串文)$/i.test(controlLabel(el)));
    if (btn) { btn.click(); return true; }
    return false;
  }

  function expandSubReplies(replyId) {
    const cached = expandBtnIndex.get(replyId);
    if (cached && document.contains(cached)) { cached.click(); return { ok: true }; }
    const node = postNodeIndex.get(replyId);
    if (node && document.contains(node)) {
      const hit = findExpandButton(node.parentElement?.parentElement || node.parentElement, [node]);
      if (hit?.el) { hit.el.click(); return { ok: true }; }
    }
    return { ok: false };
  }

  function loadMoreReplies() {
    const more = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .filter((el) => !isForeign(el))
      .find((el) => /^(顯示更多回覆|查看其他回覆|View more replies|Show more replies|Load more replies)/i.test((el.innerText || el.textContent || '').trim()));
    if (more) more.click();
    scrollFeedDown();
    return true;
  }

  function openSidebarEntry(id) {
    const ref = sidebarNodeIndex.get(id);
    if (!ref?.openEl || !document.contains(ref.openEl)) return false;
    ref.openEl.click();
    return true;
  }

  function followSidebarEntry(id) {
    const ref = sidebarNodeIndex.get(id);
    if (!ref?.followEl || !document.contains(ref.followEl)) return false;
    ref.followEl.click();
    return true;
  }

  function getLiveVideo(key) {
    const ref = videoNodeIndex.get(key);
    if (!ref) return null;
    if (ref.video && document.contains(ref.video)) return ref.video;
    const host = (ref.container && document.contains(ref.container)) ? ref.container : (ref.postId ? postNodeIndex.get(ref.postId) : null);
    if (host && document.contains(host)) {
      const list = Array.from(host.querySelectorAll('video')).filter((v) => !ref.postId || ownedBy(v, host));
      const fresh = list[ref.idx] || list[0] || null;
      if (fresh) { ref.video = fresh; ref.container = host; return fresh; }
    }
    return null;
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
    setTimeout(() => { sendLocked = false; }, 450);

    try {
      setTimeout(() => {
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
            try { box.blur(); } catch (_) {}
            scrollDmLatest();
          }, 60);
        };

        // Wait for Lexical async DOM reconciliation before checking fallback paste.
        setTimeout(() => {
          if (!document.contains(box)) return;
          if (!(box.textContent || '').trim()) {
            try {
              const dt = new DataTransfer();
              dt.setData('text/plain', clean);
              box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
            } catch (_) {}
            setTimeout(submit, 60);
          } else {
            submit();
          }
        }, 55);
      }, 25);

      return { ok: true };
    } catch (_) {
      sendLocked = false;
      return { ok: false, reason: 'error' };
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

    return poll(() => pickControl(document, UNSEND_PAT, row), 750, 60).then((item) => {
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
        if (confirmBtn) confirmBtn.click();
        return { ok: true };
      });
    });
  }

  TCO.Extractor = {
    snapshotPage,
    isOnHomeFeed,
    isOnMessagesPage,
    getPostDetailId,
    getDmThreadId,
    triggerPostAction,
    openPostDetail,
    navigateHome,
    navigateBack,
    scrollFeedDown,
    openNativeComposer,
    expandSubReplies,
    loadMoreReplies,
    openSidebarEntry,
    followSidebarEntry,
    getLiveVideo,
    navigateMessages,
    openDmThread,
    loadOlderDm,
    scrollDmLatest,
    sendDm,
    unsendDm
  };
})();
