(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    postNodeIndex,
    expandBtnIndex,
    videoNodeIndex,
    sidebarNodeIndex,
    NOISE_ARIA,
    NOISE_LABEL,
    EXPAND_REPLY_PAT,
    MAIN_COL_PAT,
    SIDEBAR_PATS,
    TOPIC_COUNT_PAT,
    FOLLOW_PAT,
    FOLLOWING_PAT,
    FOLLOWERS_PAT,
    isForeign,
    ownedBy,
    controlLabel,
    plainTextNoSvg,
    extractCount,
    walkVisibleText,
    mostlyOverlaps,
    isOnScreen
  } = U;

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);
  const SIDEBAR_CACHE_TTL_MS = 2500;
  const BACK_TRANSITION_GRACE_MS = 1200;
  const MAX_DETAIL_REPLY_IDS = 500;
  const MAX_API_POST_CACHE = 800;
  const MAX_API_DETAIL_CACHE = 100;
  const API_DETAIL_TTL_MS = 60000;
  const STRICT_POST_PATH_RE = /\/@([^/]+)\/post\/([A-Za-z0-9_-]+)\/?(?:$|\?)/;
  const POST_SUBROUTE_RE = /\/(activity|likes|reposts|quotes)(?:\/|$|\?)/i;
  const FOLLOWER_CARD_RE = /(?:\b[\d,.]+\s*[KMB]?\s*followers?\b|位粉絲)/i;
  const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parsedPostCache = new WeakMap();
  const apiPostCache = new Map();
  const apiDetailRepliesCache = new Map();
  const apiMediaPkByCode = new Map();
  const apiCodeByMediaPk = new Map();
  const apiFetchInFlight = new Map();
  const relaySessionCache = {
    lsd: null,
    fbDtsg: null,
    replyPageQuery: null,
    likeQuery: null,
    unlikeQuery: null,
    viewerUsername: null
  };

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function findCursorKey(vars) {
    if (!vars || typeof vars !== 'object') return '';
    for (const k of ['after', 'cursor', 'end_cursor', 'paging_cursor']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return '';
  }

  function findLikeIdKey(vars) {
    if (!vars || typeof vars !== 'object') return 'mediaID';
    for (const k of ['mediaID', 'mediaId', 'media_id', 'post_id', 'postId']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return 'mediaID';
  }

  function updateRelaySessionCache(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (meta.lsd) relaySessionCache.lsd = String(meta.lsd);
    if (meta.fbDtsg) relaySessionCache.fbDtsg = String(meta.fbDtsg);
    if (
      meta.friendlyName &&
      /PostPage.*Refetchable|Replies|Thread/i.test(meta.friendlyName) &&
      meta.docId &&
      meta.variables &&
      typeof meta.variables === 'object'
    ) {
      const cursorKey = findCursorKey(meta.variables);
      if (cursorKey) {
        relaySessionCache.replyPageQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables,
          cursorKey
        };
      }
    }
    if (meta.ok !== false && meta.friendlyName && meta.docId) {
      if (/UnlikeMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unlikeQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/LikeMutation/i.test(meta.friendlyName)) {
        relaySessionCache.likeQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      }
    }
  }
  let lastDetailId = '';
  let lastDetailLeftAt = 0;
  const seenDetailReplyIds = new Set();
  let sidebarCache = {
    ts: 0,
    roots: [],
    data: { trending: [], suggested: [] }
  };

  function rememberDetailReplyId(id) {
    if (!id) return;
    if (seenDetailReplyIds.has(id)) seenDetailReplyIds.delete(id);
    seenDetailReplyIds.add(id);
    while (seenDetailReplyIds.size > MAX_DETAIL_REPLY_IDS) {
      const oldest = seenDetailReplyIds.values().next();
      if (oldest.done) break;
      seenDetailReplyIds.delete(oldest.value);
    }
  }

  const FEED_ROUTES = {
    for_you: {
      path: '/',
      pathPat: /^\/(for_you\/?)?$/i,
      labelPat: /^(Home|For you|首頁|為你推薦)$/i,
      colPat: /^(為你推薦|首頁|For you|Home)$/i
    },
    following: {
      path: '/following',
      pathPat: /^\/following\/?$/i,
      labelPat: /^(Following|追蹤中)$/i,
      colPat: /^(追蹤中|Following)$/i
    },
    liked: {
      path: '/liked',
      pathPat: /^\/liked\/?$/i,
      labelPat: /^(Liked|已讚好|說讚的內容|已按讚)$/i,
      colPat: /^(已讚好|說讚的內容|已按讚|Liked)$/i
    },
    saved: {
      path: '/saved',
      pathPat: /^\/saved\/?$/i,
      labelPat: /^(Saved|已儲存)$/i,
      colPat: /^(已儲存|Saved)$/i
    }
  };

  function getPageFeedKind() {
    const p = location.pathname || '/';
    if (/^\/messages(\/|$)/i.test(p)) return 'dm';
    if (/\/@[^/]+\/post\/[A-Za-z0-9_-]+/i.test(p)) return 'detail';
    if (/^\/following\/?$/i.test(p)) return 'following';
    if (/^\/liked\/?$/i.test(p)) return 'liked';
    if (/^\/saved\/?$/i.test(p)) return 'saved';
    if (p === '/' || /^\/for_you\/?$/i.test(p)) return 'for_you';
    if (!/^https?:$/i.test(location.protocol)) return 'for_you';
    return 'other';
  }

  function isOnHomeFeed() {
    return FEED_KINDS.has(getPageFeedKind());
  }

  function getPostDetailInfo() {
    const m = location.pathname.match(/^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)\/?$/);
    return m ? { detailAuthor: m[1], detailId: m[2] } : null;
  }

  function getPostDetailId() {
    return getPostDetailInfo()?.detailId || null;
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
      repostBtn: null,
      shareBtn: null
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
        out.shareBtn = b;
        out.sharesLabel = num;
      }
    }
    return out;
  }

  function findActionBarContainer(container, actions) {
    if (!container || !actions) return null;
    const btns = [actions.likeBtn, actions.replyBtn, actions.repostBtn]
      .filter((b) => b && ownedBy(b, container));
    if (btns.length < 2) return null;

    let cur = btns[0].parentElement;
    for (let depth = 0; depth < 4 && cur && cur !== container; depth++) {
      if (btns.every((b) => cur.contains(b))) {
        if (
          cur.querySelector('time') ||
          cur.querySelector('a[href*="/post/"]') ||
          cur.querySelector('a[href^="/@"]') ||
          plainTextNoSvg(cur).length > 120
        ) {
          return null;
        }
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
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

  const FIRST_THREAD_RE = /^(First thread|首則串文)$/i;
  const CAROUSEL_COUNTER_RE = /^\d+\s*[/／⁄]\s*\d+$/;

  function readFirstThread(container) {
    const nodes = container.querySelectorAll('span, div, a, h1, h2, h3, h4, label');
    for (const el of nodes) {
      if (!ownedBy(el, container)) continue;
      const tag = el.tagName;
      if (tag === 'P' || tag === 'BLOCKQUOTE' || tag === 'BUTTON') continue;
      if (el.getAttribute('role') === 'button') continue;
      if (el.closest('p, blockquote, button, [role="button"]')) continue;
      const text = (el.innerText || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
      if (FIRST_THREAD_RE.test(text)) return text;
    }
    return '';
  }

  function readBodyText(container, username, topicTag, actions) {
    const actionBarEl = findActionBarContainer(container, actions);
    const hasCarouselMedia = Boolean(container.querySelector('img, video'));
    const skip = (node) => {
      if (node.getAttribute('data-pressable-container') === 'true') return true;
      if (
        (actionBarEl && node === actionBarEl) ||
        node === actions.likeBtn ||
        node === actions.replyBtn ||
        node === actions.repostBtn
      ) {
        return true;
      }
      const tag = node.tagName.toUpperCase();
      if (
        tag === 'SVG' ||
        tag === 'VIDEO' ||
        tag === 'AUDIO' ||
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        node.isContentEditable ||
        node.getAttribute('contenteditable') === 'true'
      ) {
        return true;
      }
      const aria = (node.getAttribute('aria-label') || '').trim();
      if (aria === 'Video player' || aria === '影片播放器') return true;
      if (tag === 'A') {
        if (node.querySelector('img') || node.querySelector('time')) return true;
        const href = node.getAttribute('href') || '';
        if (href.includes('tag_id=') || href.includes('serp_type=tags')) return true;
        if (/\/activity\/?(?:[?#]|$)/i.test(href)) return true;
        if (NOISE_LABEL.test(plainTextNoSvg(node))) return true;
        if (/^\/@[^/]+\/?$/.test(href)) {
          const txt = plainTextNoSvg(node);
          if (!txt || txt === username || txt === `@${username}`) return true;
        }
      }
      if (tag === 'BUTTON' || node.getAttribute('role') === 'button') {
        const ctrlLbl = controlLabel(node);
        const btnTxt = plainTextNoSvg(node);
        if (
          NOISE_ARIA.test(aria) ||
          NOISE_ARIA.test(ctrlLbl) ||
          NOISE_LABEL.test(btnTxt) ||
          /^(Reply to|回覆)\s+/i.test(btnTxt)
        ) {
          return true;
        }
      }
      if (
        hasCarouselMedia &&
        node.tagName !== 'P' &&
        node.tagName !== 'BLOCKQUOTE' &&
        node.children.length <= 3 &&
        CAROUSEL_COUNTER_RE.test(plainTextNoSvg(node))
      ) {
        return true;
      }
      return false;
    };

    const raw = walkVisibleText(container, skip).replace(/\u00A0/g, ' ');
    let lines = raw.split('\n').map((s) => s.trim()).filter(Boolean);

    const headSkip = new Set([
      username, `@${username}`, topicTag, '·', '•',
      'Author', '作者', 'Verified', '已驗證', 'Pinned', '已置頂', 'Follow', '追蹤',
      'First thread', '首則串文'
    ].filter(Boolean));

    while (lines.length && headSkip.has(lines[0])) lines.shift();
    if (lines.length && /^\d+[smhdw]$|^剛剛$|^\d+\s*(秒|分鐘|小時|天|週)/.test(lines[0])) lines.shift();
    while (lines.length && headSkip.has(lines[0])) lines.shift();

    const countSet = new Set([actions.likesLabel, actions.repliesLabel, actions.repostsLabel, actions.sharesLabel].filter(Boolean));
    lines = lines.filter((l) => !/^(儲存|已儲存|AI\s*內容|AI\s*info|\d+\s*[/／⁄]\s*\d+|First thread|首則串文|Translate|查看翻譯|翻譯)$/i.test(l));
    if (hasCarouselMedia) {
      const collapsed = [];
      for (let i = 0; i < lines.length; i++) {
        if (
          i + 2 < lines.length &&
          /^\d{1,2}$/.test(lines[i]) &&
          /^[/／⁄]$/.test(lines[i + 1]) &&
          /^\d{1,2}$/.test(lines[i + 2])
        ) {
          i += 2;
          continue;
        }
        collapsed.push(lines[i]);
      }
      lines = collapsed;
    }
    while (lines.length) {
      const last = lines[lines.length - 1];
      if (
        countSet.has(last) ||
        /^[\d,.]+\s*[KkMm萬千]$/.test(last) ||
        /^(Top|Recent|Most recent|熱門|最新|View activity|查看動態)$/i.test(last) ||
        /^(Reply to|回覆)\s+\S.{0,80}$/i.test(last)
      ) {
        lines.pop();
      } else {
        break;
      }
    }

    return lines
      .map((l) => l.replace(/\s*(Translate|查看翻譯|翻譯|儲存|AI\s*內容)$/i, '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  function computePostNodeSig(container, nested, detailKey = '') {
    const txt = container.textContent || '';
    const len = txt.length;
    const head = txt.slice(0, 64);
    const tail = len > 64 ? txt.slice(-64) : '';
    const imgs = container.getElementsByTagName('img').length;
    const vids = container.getElementsByTagName('video');
    const links = container.getElementsByTagName('a').length;

    const btnParts = [];
    for (const b of container.querySelectorAll('button, [role="button"]')) {
      const aria = b.getAttribute('aria-label') || '';
      const btxt = (b.textContent || '').trim();
      const svg = b.querySelector('svg');
      const svgMeta = svg
        ? `${svg.getAttribute('aria-label') || ''}:${svg.getAttribute('color') || ''}:${svg.getAttribute('fill') || ''}:${svg.getAttribute('style') || ''}:${svg.getAttribute('class') || ''}`
        : '';
      if (aria || btxt || svgMeta) btnParts.push(`${aria}~${btxt}~${svgMeta}`);
    }

    const vidParts = [];
    for (const v of vids) {
      vidParts.push(`${v.currentSrc || v.src || ''}|${v.poster || ''}`);
    }

    return `${nested ? 1 : 0}|${detailKey}|${len}|${head}|${tail}|${imgs}|${vids.length}|${links}|${btnParts.join(';')}|${vidParts.join(';')}`;
  }

  const EN_MONTHS = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11
  };

  function buildYearInferredDate(monthIdx, day, explicitYear = null) {
    if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) return 0;
    if (!Number.isInteger(day) || day < 1 || day > 31) return 0;
    const now = new Date();
    const tryYear = (yr) => {
      const d = new Date(yr, monthIdx, day, 12, 0, 0);
      if (d.getFullYear() !== yr || d.getMonth() !== monthIdx || d.getDate() !== day) return 0;
      return d.getTime();
    };
    if (explicitYear !== null) return tryYear(explicitYear);
    const curYear = now.getFullYear();
    const candidate = tryYear(curYear);
    if (!candidate) return 0;
    if (candidate > Date.now() + 86400000) {
      return tryYear(curYear - 1);
    }
    return candidate;
  }

  function parsePostTimestamp(timeEl, rawTime) {
    const dt = timeEl?.getAttribute('datetime');
    if (dt) {
      const isoMs = Date.parse(dt);
      if (Number.isFinite(isoMs) && isoMs > 0) return isoMs;
    }

    const txt = String(rawTime || timeEl?.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
    if (!txt) return 0;

    const nowMs = Date.now();
    if (/^(?:just now|now|剛剛)$/i.test(txt)) return nowMs;
    if (/^(?:yesterday|昨天|昨日)$/i.test(txt)) {
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0).getTime();
    }

    let m = txt.match(/^(\d+)\s*(?:s|sec|secs|second|seconds|秒)(?:\s*(?:ago|前))?$/i);
    if (m) return Math.max(1, nowMs - Number(m[1]) * 1000);

    m = txt.match(/^(\d+)\s*(?:m|min|mins|minute|minutes|分|分鐘)(?:\s*(?:ago|前))?$/i);
    if (m) return Math.max(1, nowMs - Number(m[1]) * 60000);

    m = txt.match(/^(\d+)\s*(?:h|hr|hrs|hour|hours|時|小時)(?:\s*(?:ago|前))?$/i);
    if (m) return Math.max(1, nowMs - Number(m[1]) * 3600000);

    m = txt.match(/^(\d+)\s*(?:d|day|days|天|日)(?:\s*(?:ago|前))?$/i);
    if (m) return Math.max(1, nowMs - Number(m[1]) * 86400000);

    m = txt.match(/^(\d+)\s*(?:w|wk|wks|week|weeks|週|周)(?:\s*(?:ago|前))?$/i);
    if (m) return Math.max(1, nowMs - Number(m[1]) * 7 * 86400000);

    m = txt.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\b.*)?$/);
    if (m) return buildYearInferredDate(Number(m[2]) - 1, Number(m[3]), Number(m[1]));

    m = txt.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (m) return buildYearInferredDate(Number(m[2]) - 1, Number(m[3]), Number(m[1]));

    m = txt.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?$/);
    if (m) {
      const mo = EN_MONTHS[m[1].toLowerCase()];
      if (mo !== undefined) {
        return buildYearInferredDate(mo, Number(m[2]), m[3] ? Number(m[3]) : null);
      }
    }

    m = txt.match(/^(\d{1,2})\s+([A-Za-z]+)(?:,?\s+(\d{4}))?$/);
    if (m) {
      const mo = EN_MONTHS[m[2].toLowerCase()];
      if (mo !== undefined) {
        return buildYearInferredDate(mo, Number(m[1]), m[3] ? Number(m[3]) : null);
      }
    }

    m = txt.match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (m) return buildYearInferredDate(Number(m[1]) - 1, Number(m[2]), null);

    m = txt.match(/^(\d{1,2})[/-](\d{1,2})$/);
    if (m) return buildYearInferredDate(Number(m[1]) - 1, Number(m[2]), null);

    return 0;
  }

  function getExplicitPostId(container) {
    if (!container || container.closest('[role="dialog"], [role="tooltip"]')) return '';
    const isStrictPostHref = (h) => STRICT_POST_PATH_RE.test(h) && !POST_SUBROUTE_RE.test(h);
    const links = Array.from(container.querySelectorAll('a[href]')).filter((a) => ownedBy(a, container));
    const timeAnchor = links.find((a) => {
      const t = a.querySelector('time');
      return t && ownedBy(t, container);
    });
    const timeHref = timeAnchor?.getAttribute('href') || '';
    const postLinkAnchor = isStrictPostHref(timeHref)
      ? timeAnchor
      : links.find((a) => isStrictPostHref(a.getAttribute('href') || '')) || null;
    const postHref = postLinkAnchor?.getAttribute('href') || '';
    const m = postHref.match(STRICT_POST_PATH_RE);
    return m?.[2] || '';
  }

  const TRAILING_SECTION_RE = /^(More from|Related threads|Suggested for you|More threads|更多串文|相關串文|為你推薦)/i;

  function findTrailingSectionCutoff(mainEl) {
    if (!mainEl) return null;
    const els = document.querySelectorAll('h1, h2, h3, h4, [role="heading"], span, div');
    for (const el of els) {
      if (isForeign(el) || el.closest('[hidden]') || el.closest('[data-pressable-container="true"]')) continue;
      if (el.childElementCount > 1 || mainEl.contains(el)) continue;
      if ((mainEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
      const raw = el.textContent || '';
      if (raw.length > 80) continue;
      const txt = raw.trim();
      if (txt && TRAILING_SECTION_RE.test(txt)) return el;
    }
    return null;
  }

  function parsePostNode(container, nested = false, detailHint = null) {
    if (!container || container.closest('[role="dialog"], [role="tooltip"]')) return null;
    const detailKey = !nested && detailHint?.detailId
      ? `${detailHint.detailId}:${detailHint.allowFallbackId ? '1' : '0'}:${detailHint.isFocal ? '1' : '0'}`
      : '';
    const sig = computePostNodeSig(container, nested, detailKey);
    const cached = parsedPostCache.get(container);
    if (cached && cached.sig === sig) {
      if (!nested && cached.record?.id) {
        postNodeIndex.set(cached.record.id, container);
      }
      return cached.record;
    }

    const links = Array.from(container.querySelectorAll('a[href]')).filter((a) => ownedBy(a, container));
    const timeAnchor = links.find((a) => {
      const t = a.querySelector('time');
      return t && ownedBy(t, container);
    });
    const anchorTime = timeAnchor ? timeAnchor.querySelector('time') : null;
    const timeEl = (anchorTime && ownedBy(anchorTime, container))
      ? anchorTime
      : Array.from(container.querySelectorAll('time')).find((t) => ownedBy(t, container)) || null;

    const timeHref = timeAnchor?.getAttribute('href') || '';
    const isStrictPostHref = (h) => STRICT_POST_PATH_RE.test(h) && !POST_SUBROUTE_RE.test(h);
    const postLinkAnchor = isStrictPostHref(timeHref)
      ? timeAnchor
      : links.find((a) => isStrictPostHref(a.getAttribute('href') || '')) || null;

    let postHref = postLinkAnchor?.getAttribute('href') || '';
    const postMatch = postHref.match(STRICT_POST_PATH_RE);
    const authorAnchor = links.find((a) => /^\/@[^/]+\/?$/.test(a.getAttribute('href') || ''));

    const username =
      postMatch?.[1] ||
      (authorAnchor?.getAttribute('href') || '').replace(/^\/@/, '').replace(/\/$/, '') ||
      '';
    if (!username && !postMatch) return null;

    if (!postMatch) {
      if (!timeEl && FOLLOWER_CARD_RE.test((container.innerText || container.textContent || '').trim())) {
        return null;
      }
      if (!timeEl) return null;
    }

    const actions = readActions(container);
    const hasActionControl = Boolean(actions.likeBtn || actions.replyBtn || actions.repostBtn || actions.shareBtn);
    if (!postMatch && !(timeEl && hasActionControl)) return null;

    let id = postMatch?.[2] || '';
    if (!id && !nested && detailHint?.detailId && detailHint.allowFallbackId && detailHint.isFocal) {
      const sameAuthor = !username || !detailHint.detailAuthor ||
        username.toLowerCase() === detailHint.detailAuthor.toLowerCase();
      if (sameAuthor) {
        id = detailHint.detailId;
        if (!postHref) postHref = location.pathname;
      }
    }
    if (!id) {
      id = `post-${username}-${(container.innerText || '').slice(0, 32).replace(/\W+/g, '')}`;
    }
    const origin = /^https?:$/i.test(location.protocol) ? location.origin : 'https://www.threads.com';
    const parsedUrl = postHref ? U.safeParseUrl(postHref, origin) : null;
    const url = parsedUrl ? parsedUrl.href : `${origin}/@${username}`;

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
    const firstThread = readFirstThread(container);

    const rawTime = (timeEl?.innerText || timeEl?.textContent || '').trim();
    const timestamp = parsePostTimestamp(timeEl, rawTime);

    const topLines = (container.innerText || '').split('\n').slice(0, 6).map((s) => s.trim());
    const isOp = topLines.some((l) => /^(Author|作者)$/i.test(l));

    const media = readMedia(container, avatarUrl, id, nested);
    const linkCards = readLinkCards(container);
    const text = readBodyText(container, username, topicTag, actions);

    let quotedPost = null;
    if (!nested) {
      const inner = container.querySelector('[data-pressable-container="true"]');
      if (inner) quotedPost = parsePostNode(inner, true);
      postNodeIndex.set(id, container);
    }

    const record = TCO.Schema.createPostRecord({
      id,
      username,
      avatarUrl,
      topicTag,
      firstThread,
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
    parsedPostCache.set(container, { sig, record });
    return record;
  }

  // ---- Sidebar (Trending & Suggested) ----
  function locateSidebarRoots(mainCol = null) {
    const found = {};
    const entries = Object.entries(SIDEBAR_PATS);

    const tryCandidate = (el) => {
      if (el.childElementCount > 1) return;
      const txt = (el.textContent || '').trim();
      if (!txt || txt.length > 26) return;
      for (const [kind, pat] of entries) {
        if (found[kind] || !pat.test(txt)) continue;
        if (isForeign(el) || (mainCol && mainCol.contains(el)) || el.closest('[hidden]')) continue;
        if (el.offsetParent === null) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        found[kind] = el;
      }
    };

    for (const el of document.querySelectorAll('h1, h2, h3, [role="heading"]')) {
      tryCandidate(el);
      if (found.trending && found.suggested) break;
    }

    if (!found.trending || !found.suggested) {
      for (const rail of document.querySelectorAll('aside, [role="complementary"]')) {
        if (isForeign(rail) || rail.closest('[hidden]')) continue;
        if (mainCol && (mainCol.contains(rail) || rail.contains(mainCol))) continue;
        for (const el of rail.querySelectorAll('span')) {
          tryCandidate(el);
          if (found.trending && found.suggested) break;
        }
        if (found.trending && found.suggested) break;
      }
    }

    const roots = {};
    for (const [kind, heading] of Object.entries(found)) {
      const sibling = Object.entries(found).find(([k]) => k !== kind)?.[1] || null;
      const hr = heading.getBoundingClientRect();
      let best = heading.parentElement;
      let cur = heading.parentElement;
      while (cur && cur !== document.body) {
        if (sibling && cur.contains(sibling)) break;
        if (mainCol && cur.contains(mainCol)) break;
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
      items.push(TCO.Schema.createTrendingItem({
        id,
        kind: 'trending',
        title,
        summary: lines.filter((l) => l !== title && l !== countLabel).join(' '),
        countLabel
      }));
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
      items.push(TCO.Schema.createSuggestedItem({
        id,
        kind: 'suggested',
        username,
        displayName: rest[0] || '',
        bio: rest.slice(1).join('\n'),
        followersLabel,
        isFollowing: FOLLOWING_PAT.test(fText),
        avatarLetter: (username[0] || 'U').toUpperCase(),
        avatarColor: TCO.hashColor(username)
      }));
    }
    return items;
  }

  function hasSidebarData(data) {
    return Boolean(data && (data.trending?.length || data.suggested?.length));
  }

  function readSidebar(mainCol = null) {
    const now = Date.now();
    const cachedOk = hasSidebarData(sidebarCache.data);
    if (cachedOk && (Boolean(getPostDetailId()) || now - sidebarCache.ts < SIDEBAR_CACHE_TTL_MS)) {
      return {
        roots: sidebarCache.roots.filter((r) => r && r.isConnected),
        data: sidebarCache.data
      };
    }

    const roots = locateSidebarRoots(mainCol);
    const data = {
      trending: roots.trending ? extractTrending(roots.trending) : [],
      suggested: roots.suggested ? extractSuggested(roots.suggested) : []
    };
    sidebarCache.ts = now;
    sidebarCache.roots = Object.values(roots);
    if (hasSidebarData(data) || !cachedOk) {
      sidebarCache.data = data;
    }
    return {
      roots: sidebarCache.roots,
      data: sidebarCache.data
    };
  }

  // ---- Multi-column feed discovery & per-snapshot memoization ----
  function createSnapshotMemo() {
    return {
      scrollColCache: new WeakMap(),
      resolvedColCache: new WeakMap(),
      visibilityCache: new WeakMap(),
      sideRoots: null
    };
  }

  function isScrollableColumn(el, memo) {
    if (memo?.scrollColCache.has(el)) {
      return memo.scrollColCache.get(el);
    }
    const oy = getComputedStyle(el).overflowY;
    const ok = (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 50;
    memo?.scrollColCache.set(el, ok);
    return ok;
  }

  function findScrollColumnFor(el, memo) {
    const chain = [];
    let cur = el.parentElement;
    let found = null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (memo?.resolvedColCache.has(cur)) {
        found = memo.resolvedColCache.get(cur);
        break;
      }
      chain.push(cur);
      if (isScrollableColumn(cur, memo)) {
        found = cur;
        break;
      }
      cur = cur.parentElement;
    }
    if (memo) {
      for (const node of chain) {
        memo.resolvedColCache.set(node, found);
      }
    }
    return found;
  }

  function isNodeOnScreen(el, memo) {
    if (memo?.visibilityCache.has(el)) {
      return memo.visibilityCache.get(el);
    }
    const ok = isOnScreen(el);
    memo?.visibilityCache.set(el, ok);
    return ok;
  }

  function getFeedColumns(memo = null) {
    const cols = new Set();
    for (const p of document.querySelectorAll('[data-pressable-container="true"]')) {
      if (isForeign(p)) continue;
      const col = findScrollColumnFor(p, memo);
      if (col) cols.add(col);
    }
    const sideRoots = memo?.sideRoots
      ? memo.sideRoots.filter(Boolean)
      : Object.values(locateSidebarRoots()).filter(Boolean);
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
    const kind = getPageFeedKind();
    const activeColPat = FEED_ROUTES[kind]?.colPat;
    if (activeColPat) {
      const exact = cols.find((c) => activeColPat.test(c.title));
      if (exact) return exact.el;
    }
    const named = cols.find((c) => MAIN_COL_PAT.test(c.title));
    if (named) return named.el;
    return cols.sort((a, b) => a.el.getBoundingClientRect().left - b.el.getBoundingClientRect().left)[0].el;
  }

  function topLevelPostNodes(memo = null) {
    const all = Array.from(document.querySelectorAll('[data-pressable-container="true"]'));
    const cols = isOnHomeFeed() ? getFeedColumns(memo) : [];
    const mainCol = cols.length > 1 ? pickMainColumn(cols) : null;
    return all.filter((el) => {
      if (isForeign(el)) return false;
      if (mainCol && !mainCol.contains(el)) return false;
      if (!isNodeOnScreen(el, memo)) return false;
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

  function readFeedOrDetailSnapshot() {
    const feedKind = getPageFeedKind();
    const memo = createSnapshotMemo();
    const sidebar = readSidebar();
    memo.sideRoots = sidebar.roots;
    const nodes = topLevelPostNodes(memo).filter(
      (c) => !c.closest('[role="dialog"], [role="tooltip"]') && !sidebar.roots.some((r) => r.contains(c))
    );
    const entries = [];
    const seen = new Set();
    const detailInfo = getPostDetailInfo();
    const detailId = detailInfo?.detailId || null;
    const prevDetailId = lastDetailId;
    const exactDetailIdx = detailId ? nodes.findIndex((n) => getExplicitPostId(n) === detailId) : -1;
    const firstExplicitId = detailId && nodes[0] ? getExplicitPostId(nodes[0]) : '';
    const hasPrevDetailDom = Boolean(
      detailId && prevDetailId && prevDetailId !== detailId &&
      nodes.some((n) => getExplicitPostId(n) === prevDetailId)
    );
    if (detailId && exactDetailIdx === -1 && ((firstExplicitId && firstExplicitId !== detailId) || hasPrevDetailDom)) {
      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: 'detail-loading',
        feedKind,
        detailId,
        mainPost: null,
        replies: [],
        sidebar: sidebar.data
      };
    }

    for (let idx = 0; idx < nodes.length; idx++) {
      const c = nodes[idx];
      const detailHint = detailInfo
        ? {
          detailId,
          detailAuthor: detailInfo.detailAuthor,
          isFocal: idx === 0,
          allowFallbackId: exactDetailIdx === -1 && idx === 0 && !firstExplicitId && !hasPrevDetailDom && !seen.has(detailId)
        }
        : null;
      const post = parsePostNode(c, false, detailHint);
      if (post && !seen.has(post.id)) {
        seen.add(post.id);
        entries.push({ post, node: c });
      }
    }

    if (detailId) {
      const mainEntry =
        entries.find((e) => getExplicitPostId(e.node) === detailId) ||
        (exactDetailIdx === -1 && !firstExplicitId && !hasPrevDetailDom
          ? entries.find((e) => e.post.id === detailId)
          : null) ||
        null;
      if (!mainEntry) {
        return {
          schemaVersion: TCO.Schema.SCHEMA_VERSION,
          pageType: 'detail-loading',
          feedKind,
          detailId,
          mainPost: null,
          replies: [],
          sidebar: sidebar.data
        };
      }

      lastDetailId = detailId;
      lastDetailLeftAt = 0;

      const mainPost = mainEntry.post;
      const mainEl = mainEntry.node;
      const cutoffEl = findTrailingSectionCutoff(mainEl);
      const replyEntries = entries.filter((e) => {
        if (e.node === mainEl || e.post.id === mainPost.id) return false;
        if (e.node.contains(mainEl) || mainEl.contains(e.node)) return false;
        if ((mainEl.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return false;
        if (
          cutoffEl &&
          (e.node === cutoffEl || cutoffEl.contains(e.node) || (cutoffEl.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
        ) {
          return false;
        }
        return true;
      });
      for (const e of replyEntries) {
        rememberDetailReplyId(e.post.id);
      }
      for (const e of entries) {
        if (
          e.node !== mainEl &&
          e.post.id !== mainPost.id &&
          !mainEl.contains(e.node) &&
          !e.node.contains(mainEl) &&
          (e.node.compareDocumentPosition(mainEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          rememberDetailReplyId(e.post.id);
        }
      }

      const roots = new Map();
      const groups = new Map();
      for (const entry of replyEntries) {
        const anchor = findReplyCluster(entry.node, mainEntry.node);
        const isOp = entry.post.thread.isOp || entry.post.author.username === mainPost.author.username;
        if (anchor && roots.has(anchor)) {
          entry.post = TCO.Schema.withThreadMeta(entry.post, {
            isOp,
            depth: 1,
            parentAuthor: roots.get(anchor).author.username
          });
          groups.get(anchor).push(entry);
        } else {
          entry.post = TCO.Schema.withThreadMeta(entry.post, {
            isOp,
            depth: 0,
            parentAuthor: ''
          });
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
          last.post = TCO.Schema.withThreadMeta(last.post, {
            hasExpandReplies: true,
            expandRepliesLabel: hit.label
          });
          expandBtnIndex.set(last.post.id, hit.el);
        }
      }

      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: 'detail',
        feedKind,
        detailId,
        mainPost: mergeApiPostMeta(mainPost),
        replies: replyEntries.map((e) => mergeApiPostMeta(e.post)),
        sidebar: sidebar.data
      };
    }

    if (lastDetailId) {
      const now = Date.now();
      if (lastDetailLeftAt === 0) lastDetailLeftAt = now;
      const inGrace = (now - lastDetailLeftAt) < BACK_TRANSITION_GRACE_MS;
      const hasStaleDetailDom =
        entries.some((e) => e.post.id === lastDetailId) ||
        entries.some((e) => seenDetailReplyIds.has(e.post.id));
      if (inGrace && hasStaleDetailDom) {
        return {
          schemaVersion: TCO.Schema.SCHEMA_VERSION,
          pageType: 'detail-leaving',
          feedKind,
          posts: [],
          sidebar: sidebar.data
        };
      }
      if (!inGrace && !hasStaleDetailDom) {
        lastDetailId = '';
        lastDetailLeftAt = 0;
      }
    }

    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'feed',
      feedKind,
      posts: entries.map((e) => e.post).filter((p) => Boolean(p.postHref)).map(mergeApiPostMeta),
      sidebar: sidebar.data
    };
  }

  // ---- Relay JSON Ingestion & Direct Detail Fetch ----
  function setBoundedMap(map, key, val, limit) {
    if (!key) return;
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > limit) {
      const oldest = map.keys().next();
      if (oldest.done) break;
      map.delete(oldest.value);
    }
  }

  function formatApiCount(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '';
    if (num < 10000) return String(Math.round(num));
    if (num < 1000000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  }

  function extractMediaFromRelayPost(rawPost) {
    const items = Array.isArray(rawPost?.carousel_media) && rawPost.carousel_media.length
      ? rawPost.carousel_media
      : [rawPost];
    const media = [];
    const seen = new Set();

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item.video_versions) && item.video_versions.length) {
        const vidUrl = item.video_versions[0]?.url || '';
        const poster = item.image_versions2?.candidates?.[0]?.url || '';
        const key = vidUrl || poster;
        if (key && !seen.has(key)) {
          seen.add(key);
          media.push({
            type: 'video',
            url: vidUrl,
            poster,
            liveKey: '',
            isLiveStream: !vidUrl,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
        continue;
      }
      const candidates = item.image_versions2?.candidates;
      if (Array.isArray(candidates) && candidates.length) {
        const imgUrl = candidates[0]?.url || '';
        if (imgUrl && !seen.has(imgUrl)) {
          seen.add(imgUrl);
          media.push({
            type: 'image',
            url: imgUrl,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
      }
    }
    return media;
  }

  function extractTextFromRelayPost(rawPost) {
    const cap = rawPost?.caption?.text;
    if (typeof cap === 'string' && cap.trim()) return cap.trim();
    const frags = rawPost?.text_post_app_info?.text_fragments?.fragments;
    if (Array.isArray(frags) && frags.length) {
      return frags
        .map((f) => f?.plaintext || f?.text_fragment?.plaintext || '')
        .join('')
        .trim();
    }
    return '';
  }

  function extractLinkCardsFromRelayPost(rawPost) {
    const linkAtt = rawPost?.text_post_app_info?.link_preview_attachment;
    if (!linkAtt || typeof linkAtt !== 'object' || !linkAtt.url) return [];
    const parsed = U.safeParseUrl(linkAtt.url, location.origin);
    return [{
      url: linkAtt.url,
      domain: linkAtt.display_url || parsed?.hostname?.replace(/^www\./, '') || '',
      title: linkAtt.title || '',
      subtitle: '',
      thumb: linkAtt.image_url || ''
    }];
  }

  function relayPostToRecord(rawPost, depth = 0) {
    if (!rawPost || typeof rawPost !== 'object') return null;
    const code = typeof rawPost.code === 'string' ? rawPost.code.trim() : '';
    if (!code || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
    const takenAt = Number(rawPost.taken_at);
    if (!Number.isFinite(takenAt) || takenAt <= 1000000000) return null;
    const username = typeof rawPost.user?.username === 'string' ? rawPost.user.username.trim() : '';
    if (!username) return null;

    const origin = getBaseOrigin();
    const postHref = `/@${username}/post/${code}`;
    const url = `${origin}${postHref}`;
    const rawPk = String(rawPost.pk || rawPost.id || '').split('_')[0];
    if (rawPk && /^\d+$/.test(rawPk)) {
      setBoundedMap(apiMediaPkByCode, code, rawPk, MAX_API_POST_CACHE);
      setBoundedMap(apiCodeByMediaPk, rawPk, code, MAX_API_POST_CACHE);
    }
    const appInfo = rawPost.text_post_app_info || {};
    const quotedRaw = depth < 1 ? (appInfo.share_info?.quoted_post || rawPost.quoted_post) : null;
    const quotedPost = quotedRaw ? relayPostToRecord(quotedRaw, depth + 1) : null;

    return TCO.Schema.createPostRecord({
      id: code,
      pk: rawPk,
      username,
      avatarUrl: rawPost.user?.profile_pic_url || '',
      topicTag: appInfo.related_tags?.tag_name || '',
      url,
      postHref,
      timestamp: takenAt * 1000,
      rawTime: '',
      text: extractTextFromRelayPost(rawPost),
      media: extractMediaFromRelayPost(rawPost),
      linkCards: extractLinkCardsFromRelayPost(rawPost),
      quotedPostId: quotedPost?.id || '',
      quotedPost,
      likesLabel: formatApiCount(rawPost.like_count),
      repliesLabel: formatApiCount(appInfo.direct_reply_count),
      repostsLabel: formatApiCount(appInfo.repost_count),
      isLiked: Boolean(rawPost.has_liked)
    });
  }

  function normalizeRelayPayload(payload, focalPostId = '') {
    const empty = {
      users: Object.create(null),
      posts: Object.create(null),
      feedIds: [],
      repliesByPostId: Object.create(null),
      replyPageInfoByPostId: Object.create(null),
      mainPost: null,
      replies: [],
      count: 0
    };
    if (!payload || typeof payload !== 'object') return empty;

    const stack = [payload];
    const visited = new WeakSet();
    const chains = [];
    const replyChains = [];
    const orderedFeedIds = [];
    const quotedIds = new Set();
    let containingChain = null;
    let replyPageInfo = null;
    let totalCached = 0;
    let steps = 0;
    const MAX_NODES = 40000;

    const addUser = (rawUser) => {
      if (!rawUser || typeof rawUser !== 'object') return;
      const uname = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
      if (!uname) return;
      const prev = empty.users[uname];
      empty.users[uname] = TCO.Schema?.createUserRecord
        ? TCO.Schema.createUserRecord({
          ...(prev || {}),
          username: uname,
          fullName: rawUser.full_name || prev?.fullName || '',
          avatarUrl: rawUser.profile_pic_url || prev?.avatarUrl || ''
        })
        : { username: uname, fullName: rawUser.full_name || '', avatarUrl: rawUser.profile_pic_url || '' };
    };

    const recordPost = (rawPost) => {
      const rec = relayPostToRecord(rawPost);
      if (!rec) return null;
      addUser(rawPost?.user);
      const qRec = rec.content?.quotedPost;
      if (qRec && qRec.id && qRec.id !== rec.id) {
        const quotedRawUser = rawPost?.text_post_app_info?.share_info?.quoted_post?.user || rawPost?.quoted_post?.user;
        addUser(quotedRawUser);
        setBoundedMap(apiPostCache, qRec.id, qRec, MAX_API_POST_CACHE);
        empty.posts[qRec.id] = qRec;
        quotedIds.add(qRec.id);
      }
      setBoundedMap(apiPostCache, rec.id, rec, MAX_API_POST_CACHE);
      empty.posts[rec.id] = rec;
      totalCached++;
      return rec;
    };

    const parseThreadItems = (arr) => {
      const recs = [];
      for (const item of arr) {
        const rec = recordPost(item?.post || item);
        if (rec) recs.push(rec);
      }
      return recs;
    };

    const extractListContainer = (arr, isEdgeList = false) => {
      for (const entry of arr) {
        const item = isEdgeList ? (entry?.node || entry) : entry;
        if (!item || typeof item !== 'object') continue;
        if (Array.isArray(item.thread_items) && item.thread_items.length) {
          const recs = parseThreadItems(item.thread_items);
          if (recs.length) {
            chains.push(recs);
            if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
          }
        } else if (item.post && typeof item.post === 'object') {
          const rec = recordPost(item.post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (typeof item.code === 'string' && typeof item.taken_at === 'number' && item.user) {
          const rec = recordPost(item);
          if (rec?.id) orderedFeedIds.push(rec.id);
        }
      }
    };

    while (stack.length && steps < MAX_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      if (Array.isArray(cur.edges) && cur.edges.length) {
        extractListContainer(cur.edges, true);
      }
      if (Array.isArray(cur.items) && cur.items.length) {
        extractListContainer(cur.items, false);
      }
      if (Array.isArray(cur.results) && cur.results.length) {
        extractListContainer(cur.results, false);
      }

      if (Array.isArray(cur.thread_items) && cur.thread_items.length) {
        const recs = parseThreadItems(cur.thread_items);
        if (recs.length) {
          chains.push(recs);
          if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
        }
      }

      if (cur.containing_thread && Array.isArray(cur.containing_thread.thread_items)) {
        const recs = parseThreadItems(cur.containing_thread.thread_items);
        if (recs.length) containingChain = recs;
      }

      if (Array.isArray(cur.reply_threads) && cur.reply_threads.length) {
        if (cur.page_info && typeof cur.page_info.has_next_page === 'boolean') {
          replyPageInfo = cur.page_info;
        }
        for (const rt of cur.reply_threads) {
          if (Array.isArray(rt?.thread_items) && rt.thread_items.length) {
            const recs = parseThreadItems(rt.thread_items);
            if (recs.length) replyChains.push(recs);
          }
        }
      }

      if (cur.reply_threads_connection?.page_info && typeof cur.reply_threads_connection.page_info.has_next_page === 'boolean') {
        replyPageInfo = cur.reply_threads_connection.page_info;
      } else if (
        !replyPageInfo &&
        cur.page_info &&
        typeof cur.page_info.has_next_page === 'boolean' &&
        (Array.isArray(cur.edges) || Array.isArray(cur.reply_threads)) &&
        (focalPostId || containingChain || replyChains.length > 0)
      ) {
        replyPageInfo = cur.page_info;
      }

      if (cur.post && typeof cur.post === 'object') {
        recordPost(cur.post);
      } else if (typeof cur.code === 'string' && typeof cur.taken_at === 'number' && cur.user) {
        recordPost(cur);
      }

      const vals = Object.values(cur);
      for (let i = vals.length - 1; i >= 0; i--) {
        const val = vals[i];
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }

    const focalRec = (focalPostId && (empty.posts[focalPostId] || apiPostCache.get(focalPostId))) ||
      (containingChain ? containingChain[containingChain.length - 1] : null);
    const detailId = focalPostId || ((replyChains.length > 0 || containingChain) ? (focalRec?.id || '') : '');

    if (detailId && (replyChains.length > 0 || containingChain || (focalPostId && chains.length > 0))) {
      const mainPost = empty.posts[detailId] || apiPostCache.get(detailId) || focalRec || null;
      const opAuthor = mainPost?.author?.username || '';
      const targetChains = replyChains.length > 0
        ? replyChains
        : (focalPostId ? chains.filter((ch) => ch[0]?.id !== detailId && !ch.some((r) => r.id === detailId)) : []);

      const seenIds = new Set([detailId]);
      const focalChain = containingChain || (focalPostId ? chains.find((ch) => ch.some((r) => r.id === detailId)) : null);
      const focalIdx = focalChain ? focalChain.findIndex((c) => c?.id === detailId) : -1;
      if (focalChain && focalIdx >= 0) {
        for (let i = 0; i <= focalIdx; i++) {
          if (focalChain[i]?.id) seenIds.add(focalChain[i].id);
        }
      } else if (containingChain) {
        for (const c of containingChain) {
          if (c?.id) seenIds.add(c.id);
        }
      }

      const replies = [];
      if (focalChain && focalIdx >= 0 && focalIdx + 1 < focalChain.length) {
        for (let i = focalIdx + 1; i < focalChain.length; i++) {
          const item = focalChain[i];
          if (!item?.id || seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          const isOp = Boolean(opAuthor && item.author?.username === opAuthor);
          const replyRec = TCO.Schema.withThreadMeta(item, {
            isOp,
            depth: 0,
            parentAuthor: ''
          });
          empty.posts[replyRec.id] = replyRec;
          replies.push(replyRec);
        }
      }

      for (const chain of targetChains) {
        const rootAuthor = chain[0]?.author?.username || '';
        for (let i = 0; i < chain.length; i++) {
          const item = chain[i];
          if (!item?.id || seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          const isOp = Boolean(opAuthor && item.author?.username === opAuthor);
          const replyRec = TCO.Schema.withThreadMeta(item, {
            isOp,
            depth: i === 0 ? 0 : 1,
            parentAuthor: i === 0 ? '' : rootAuthor
          });
          empty.posts[replyRec.id] = replyRec;
          replies.push(replyRec);
        }
      }

      empty.mainPost = mainPost;
      empty.replies = replies;
      empty.repliesByPostId[detailId] = replies.map((r) => r.id);
      const normalizedPageInfo = replyPageInfo
        ? {
          endCursor: replyPageInfo.end_cursor ? String(replyPageInfo.end_cursor) : '',
          hasNextPage: Boolean(replyPageInfo.has_next_page && replyPageInfo.end_cursor)
        }
        : null;
      if (normalizedPageInfo) {
        empty.replyPageInfoByPostId[detailId] = normalizedPageInfo;
      }

      if (mainPost || replies.length > 0) {
        const prev = apiDetailRepliesCache.get(detailId);
        if (replies.length > 0 || !prev || prev.replies.length === 0) {
          setBoundedMap(apiDetailRepliesCache, detailId, {
            mainPost,
            replies,
            pageInfo: normalizedPageInfo || prev?.pageInfo || null,
            fetchedAt: Date.now()
          }, MAX_API_DETAIL_CACHE);
        }
      }
    } else if (!detailId && !focalPostId && (orderedFeedIds.length > 0 || chains.length > 0)) {
      const seenFeed = new Set();
      for (const id of orderedFeedIds) {
        if (id && !seenFeed.has(id) && !quotedIds.has(id)) {
          seenFeed.add(id);
          empty.feedIds.push(id);
        }
      }
      for (const chain of chains) {
        const root = chain[0];
        if (root?.id && !seenFeed.has(root.id) && !quotedIds.has(root.id)) {
          seenFeed.add(root.id);
          empty.feedIds.push(root.id);
        }
      }
    }

    empty.count = totalCached;
    return empty;
  }

  function commitNormalizedToStore(norm, { commitFeed = true } = {}) {
    if (!norm || !norm.count || !TCO.Store) return;
    TCO.Store.upsertEntities?.({ users: norm.users, posts: norm.posts });
    for (const [parentId, replyIds] of Object.entries(norm.repliesByPostId || {})) {
      if (parentId && Array.isArray(replyIds)) {
        const pageInfo = norm.replyPageInfoByPostId?.[parentId] || null;
        TCO.Store.commitReplies?.(parentId, replyIds, { merge: true, pageInfo });
      }
    }
    const isSearchPage = /^\/search(\/|$)/i.test(location.pathname);
    if (commitFeed && Array.isArray(norm.feedIds) && norm.feedIds.length && (isOnHomeFeed() || isSearchPage)) {
      TCO.Store.commitFeed?.(norm.feedIds, {
        append: true,
        feedKind: isOnHomeFeed() ? getPageFeedKind() : null
      });
    }
  }

  function mergeApiPostMeta(post) {
    if (!post?.id) return post;
    const api = apiPostCache.get(post.id);
    if (!api) return post;

    const timestamp = api.timestamp > 0 ? api.timestamp : post.timestamp;
    const avatarUrl = post.author?.avatarUrl || api.author?.avatarUrl || '';
    const text = post.content?.text || api.content?.text || '';
    const media = (post.content?.media?.length) ? post.content.media : (api.content?.media || []);
    const likesLabel = post.metrics?.likesLabel || api.metrics?.likesLabel || '';
    const repliesLabel = post.metrics?.repliesLabel || api.metrics?.repliesLabel || '';
    const repostsLabel = post.metrics?.repostsLabel || api.metrics?.repostsLabel || '';
    const likes = post.metrics?.likes || api.metrics?.likes || 0;
    const replies = post.metrics?.replies || api.metrics?.replies || 0;
    const reposts = post.metrics?.reposts || api.metrics?.reposts || 0;

    return {
      ...post,
      timestamp,
      author: {
        ...post.author,
        avatarUrl
      },
      content: {
        ...post.content,
        text,
        media
      },
      metrics: {
        ...post.metrics,
        likesLabel,
        repliesLabel,
        repostsLabel,
        likes,
        replies,
        reposts
      },
      hasMedia: media.length > 0
    };
  }

  function extractSjsScriptsFromHtml(html) {
    const texts = [];
    if (!html || typeof html !== 'string') return texts;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const attrs = m[1] || '';
      if (!/data-sjs\b/i.test(attrs)) continue;
      if (!/type\s*=\s*["']application\/json["']/i.test(attrs)) continue;
      if (m[2]) texts.push(m[2]);
    }
    return texts;
  }

  function fetchPostDetailReplies(post, opts = {}) {
    const id = post?.id;
    if (!id) return Promise.resolve({ ok: false, reason: 'missing-id' });

    const cached = apiDetailRepliesCache.get(id);
    if (!opts.refresh && cached && cached.replies.length > 0 && (Date.now() - cached.fetchedAt) < API_DETAIL_TTL_MS) {
      const cachedPosts = {};
      if (cached.mainPost?.id) cachedPosts[cached.mainPost.id] = cached.mainPost;
      for (const r of cached.replies) {
        if (r?.id) cachedPosts[r.id] = r;
      }
      commitNormalizedToStore({
        users: {},
        posts: cachedPosts,
        feedIds: [],
        repliesByPostId: { [id]: cached.replies.map((r) => r.id) },
        replyPageInfoByPostId: cached.pageInfo ? { [id]: cached.pageInfo } : {},
        count: Object.keys(cachedPosts).length
      }, { commitFeed: false });
      return Promise.resolve({ ok: true, mainPost: cached.mainPost, replies: cached.replies, fromCache: true });
    }

    if (apiFetchInFlight.has(id)) {
      return apiFetchInFlight.get(id);
    }

    const postUrl = buildCleanPostUrl(post.url, post.author?.username, id);
    if (!postUrl || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: 'unavailable' });
    }

    const task = fetch(postUrl, { credentials: 'include' })
      .then((resp) => {
        if (!resp || !resp.ok) return { ok: false, reason: `http-${resp?.status || 0}` };
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          let parsedCount = 0;
          for (const raw of blocks) {
            if (!raw || (!raw.includes('thread_items') && !raw.includes(id))) continue;
            try {
              const json = JSON.parse(raw);
              const norm = normalizeRelayPayload(json, id);
              parsedCount += norm.count;
              if (norm.count) {
                commitNormalizedToStore(norm, { commitFeed: false });
              }
            } catch (_) {}
          }
          const hit = apiDetailRepliesCache.get(id);
          if (hit && (hit.mainPost || hit.replies.length > 0)) {
            return { ok: true, mainPost: hit.mainPost, replies: hit.replies };
          }
          return { ok: false, reason: parsedCount ? 'no-replies' : 'no-thread-items' };
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchPostDetailReplies failed:', err);
        return { ok: false, reason: 'fetch-error' };
      })
      .finally(() => {
        apiFetchInFlight.delete(id);
      });

    apiFetchInFlight.set(id, task);
    return task;
  }

  function fetchMorePostReplies(postId) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing-id' });
    const pageInfo = TCO.Store?.getReplyPageInfo?.(postId);
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) {
      return Promise.resolve({ ok: false, reason: 'no_more' });
    }

    TCO.Store?.setReplyPageLoading?.(postId, true);
    const q = relaySessionCache.replyPageQuery;
    if (q && relaySessionCache.lsd && typeof fetch === 'function' && typeof URLSearchParams === 'function') {
      try {
        const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
        nextVars[q.cursorKey] = pageInfo.endCursor;
        const body = new URLSearchParams();
        body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', q.docId);
        body.set('fb_api_req_friendly_name', q.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
            return resp.text();
          })
          .then((raw) => {
            const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            const json = JSON.parse(cleaned);
            const norm = normalizeRelayPayload(json, postId);
            if (!norm.count) throw new Error('empty-page');
            commitNormalizedToStore(norm, { commitFeed: false });
            return { ok: true };
          })
          .catch(() => {
            if (getPostDetailId() === postId) {
              loadMoreReplies();
              return { ok: true, fallback: true };
            }
            return { ok: false, reason: 'fetch-failed' };
          })
          .finally(() => {
            TCO.Store?.setReplyPageLoading?.(postId, false);
          });
      } catch (_) {}
    }

    if (getPostDetailId() === postId) {
      loadMoreReplies();
      setTimeout(() => TCO.Store?.setReplyPageLoading?.(postId, false), 900);
      return Promise.resolve({ ok: true, fallback: true });
    }
    TCO.Store?.setReplyPageLoading?.(postId, false);
    return Promise.resolve({ ok: false, reason: 'unavailable' });
  }

  function handleRelayTapMessage(data) {
    const payload = data?.payload;
    const meta = data?.meta || null;
    if (meta) updateRelaySessionCache(meta);

    const hasErrors = Boolean(Array.isArray(payload?.errors) && payload.errors.length > 0);
    const ok = meta ? (Boolean(meta.ok) && !hasErrors) : !hasErrors;
    const fname = String(meta?.friendlyName || '');

    if (/LikeMutation|UnlikeMutation/i.test(fname)) {
      const vars = meta?.variables || {};
      let targetId = String(vars.mediaID || vars.mediaId || vars.media_id || vars.postId || vars.post_id || vars.code || '');
      if (targetId && apiCodeByMediaPk.has(targetId)) {
        targetId = apiCodeByMediaPk.get(targetId);
      } else if (targetId) {
        const postsMap = TCO.Store?.getActive?.()?.entities?.posts;
        if (postsMap) {
          for (const rec of Object.values(postsMap)) {
            if (rec && rec.pk === targetId && rec.id) {
              targetId = rec.id;
              break;
            }
          }
        }
      }
      if (targetId && !/^[A-Za-z0-9_-]+$/.test(targetId)) targetId = '';
      if (!targetId) {
        const activeLikes = TCO.Store?.getActive?.()?.pending?.likes;
        const keys = activeLikes ? Object.keys(activeLikes) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const recRes = TCO.Store?.reconcileLikeMutation?.(targetId, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.likeFail || 'Like failed');
        }
      }
    }

    const createdRaw =
      payload?.data?.xdt_create_reply?.post ||
      payload?.data?.xdt_create_reply?.reply ||
      payload?.data?.xdt_create_reply ||
      null;
    if (/CreateReplyMutation|ReplyMutation/i.test(fname) || createdRaw) {
      const vars = meta?.variables || {};
      const createdPost = createdRaw && typeof createdRaw === 'object' ? relayPostToRecord(createdRaw) : null;
      const parentId = String(
        vars.reply_to_post_id ||
        vars.parent_post_id ||
        vars.postId ||
        vars.code ||
        TCO.Store?.getActive?.()?.selectedId ||
        ''
      );
      if ((!ok || createdPost) && parentId) {
        const recRes = TCO.Store?.reconcileReplyMutation?.(parentId, createdPost, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.replyFail || 'Reply failed');
        }
      }
    }

    if (payload && typeof payload === 'object') {
      const detailId = getPostDetailId() || '';
      const norm = normalizeRelayPayload(payload, detailId);
      if (norm.count) commitNormalizedToStore(norm);
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      if (event.data.payload) {
        try {
          handleRelayTapMessage(event.data);
        } catch (err) {
          console.warn('[TCO] normalizeRelayPayload error:', err);
        }
      }
    });
  }

  function dismissGuestSignInDialog() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'))
      .filter((d) => !isForeign(d) && !d.closest('[hidden]'));
    for (const dlg of dialogs) {
      const txt = dlg.textContent || '';
      if (!/(sign in|log in|登入)/i.test(txt)) continue;
      const closeBtn = dlg.querySelector(
        'button[aria-label*="Close" i], button[aria-label*="關閉"], [role="button"][aria-label*="Close" i], [role="button"][aria-label*="關閉"]'
      );
      if (closeBtn) {
        try { closeBtn.click(); } catch (_) {}
      }
      return true;
    }
    return false;
  }

  function toggleLike(postId, shouldLike) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    const q = shouldLike ? relaySessionCache.likeQuery : relaySessionCache.unlikeQuery;
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      q &&
      q.docId &&
      token &&
      typeof fetch === 'function' &&
      typeof URLSearchParams === 'function'
    ) {
      try {
        const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
        const targetMediaId = TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || postId;
        nextVars[q.idKey || 'mediaID'] = targetMediaId;
        for (const k of ['media_id', 'post_id', 'mediaID', 'mediaId']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
            nextVars[k] = targetMediaId;
          }
        }

        const body = new URLSearchParams();
        if (relaySessionCache.lsd) body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', q.docId);
        body.set('fb_api_req_friendly_name', q.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
            return resp.text();
          })
          .then((raw) => {
            const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            const json = cleaned ? JSON.parse(cleaned) : {};
            const ok = !Array.isArray(json?.errors) || json.errors.length === 0;
            TCO.Store?.reconcileLikeMutation?.(postId, { ok });
            return ok ? { ok: true, via: 'graphql' } : { ok: false, reason: 'graphql_error' };
          })
          .catch(() => {
            TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_failed' };
          });
      } catch (_) {}
    }

    const node = postNodeIndex.get(postId);
    if (!node || !document.body || !document.body.contains(node)) {
      return Promise.resolve({ ok: false, reason: 'missing_node' });
    }
    const acts = readActions(node);
    const btn = acts.likeBtn;
    if (
      !btn ||
      !ownedBy(btn, node) ||
      btn.tagName === 'A' ||
      btn.closest('a[href*="login"]') ||
      (btn.getAttribute('href') || '').includes('login')
    ) {
      return Promise.resolve({ ok: false, reason: 'missing_btn' });
    }
    clickWithoutWindowScroll(btn);

    return new Promise((resolve) => {
      setTimeout(() => {
        if (dismissGuestSignInDialog()) {
          TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.sessionExpired || 'Session expired');
          resolve({ ok: false, reason: 'session_expired' });
          return;
        }
        resolve({ ok: true, via: 'dom' });
      }, 250);
    });
  }

  // ---- Action Drivers ----
  function triggerPostAction(postId, kind) {
    const node = postNodeIndex.get(postId);
    if (!node || !document.contains(node)) return { ok: false };
    const acts = readActions(node);
    const btn = kind === 'like' ? acts.likeBtn : kind === 'repost' ? acts.repostBtn : acts.replyBtn;
    if (!btn || !ownedBy(btn, node)) return { ok: false };
    clickWithoutWindowScroll(btn);
    return { ok: true };
  }

  function clickWithoutWindowScroll(el) {
    const sx = window.scrollX, sy = window.scrollY;
    el.click();
    window.scrollTo(sx, sy);
    requestAnimationFrame(() => window.scrollTo(sx, sy));
  }

  function buildCleanPostUrl(rawUrl, fallbackAuthor, postId) {
    const origin = getBaseOrigin();
    const m = String(rawUrl || '').match(/\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);
    const author = m?.[1] || fallbackAuthor || '';
    const id = m?.[2] || postId || '';
    if (author && id) return `${origin}/@${author}/post/${id}`;
    if (rawUrl) {
      const parsed = U.safeParseUrl(rawUrl, origin);
      if (parsed) {
        const cleanedPath = parsed.pathname.replace(/\/(activity|likes|reposts|quotes)(?:\/.*)?$/i, '');
        return `${parsed.origin}${cleanedPath}`;
      }
    }
    return '';
  }

  function openPostDetail(post) {
    if (!post) return false;
    const scheduleNavFallback = (targetUrl) => {
      if (!targetUrl) return;
      setTimeout(() => {
        if (getPostDetailId() !== post.id) {
          location.assign(targetUrl);
        }
      }, 250);
    };
    const strictPostRe = new RegExp('/@[^/]+/post/' + escapeRegex(post.id) + '/?(?:$|\\?)');
    const matchesPostId = (a) => {
      const h = a.getAttribute('href') || '';
      return strictPostRe.test(h) && !POST_SUBROUTE_RE.test(h);
    };
    const node = postNodeIndex.get(post.id);
    if (node && document.contains(node)) {
      const ownedLinks = Array.from(node.querySelectorAll('a[href*="/post/"]'))
        .filter((a) => ownedBy(a, node));
      const link =
        ownedLinks.find((a) => matchesPostId(a) && a.querySelector('time'))
        || ownedLinks.find((a) => matchesPostId(a))
        || null;
      if (link) {
        clickWithoutWindowScroll(link);
        scheduleNavFallback(buildCleanPostUrl(link.href || post.url, post.author?.username, post.id));
        return true;
      }
    }
    const liveLinks = Array.from(document.querySelectorAll('a[href*="/post/"]'))
      .filter((a) => !isForeign(a) && !a.closest('[hidden]') && !a.closest('[role="dialog"], [role="tooltip"]') && matchesPostId(a));
    const liveLink = liveLinks.find((a) => a.querySelector('time')) || liveLinks[0] || null;
    if (liveLink) {
      clickWithoutWindowScroll(liveLink);
      scheduleNavFallback(buildCleanPostUrl(liveLink.href || post.url, post.author?.username, post.id));
      return true;
    }
    const cleanUrl = buildCleanPostUrl(post.url, post.author?.username, post.id);
    if (cleanUrl) { location.assign(cleanUrl); return true; }
    return false;
  }

  function extractAnchorPath(a) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href) return '';
    if (href.startsWith('/')) {
      return href.split(/[?#]/)[0] || '/';
    }
    if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        if (u.origin === location.origin) return u.pathname || '/';
      } catch (_) {}
    }
    return '';
  }

  function isVisibleControl(el) {
    if (!el || isForeign(el) || el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function matchesLabel(el, pat) {
    const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    return pat.test(txt) || pat.test(controlLabel(el));
  }

  function normalizePath(p) {
    const clean = String(p || '/').replace(/\/+$/, '');
    return clean || '/';
  }

  function navigateFeed(kind) {
    const route = FEED_ROUTES[kind];
    if (!route) return false;

    const visibleAnchors = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
      if (!isVisibleControl(a)) return false;
      const p = extractAnchorPath(a);
      return Boolean(p) && route.pathPat.test(p);
    });

    const bestAnchor =
      visibleAnchors.find((a) => matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => Boolean(a.closest('nav, [role="navigation"], [role="tablist"]'))) ||
      visibleAnchors[0] ||
      null;

    if (bestAnchor) {
      bestAnchor.click();
      return true;
    }

    const sideRoots = Object.values(locateSidebarRoots()).filter(Boolean);
    const tabPick = Array.from(document.querySelectorAll('[role="tab"], [role="link"], [role="menuitem"]'))
      .find((el) => {
        if (!isVisibleControl(el)) return false;
        if (el.closest('[data-pressable-container="true"]')) return false;
        if (sideRoots.some((r) => r.contains(el))) return false;
        return matchesLabel(el, route.labelPat);
      }) || null;

    if (tabPick) {
      tabPick.click();
      return true;
    }

    if (/^https?:$/i.test(location.protocol)) {
      if (normalizePath(location.pathname) !== normalizePath(route.path) && getPageFeedKind() !== kind) {
        location.href = route.path;
        return true;
      }
      return true;
    }
    return false;
  }

  function navigateHome() {
    return navigateFeed('for_you');
  }

  function navigateBack() {
    const curDetailId = getPostDetailId();
    if (curDetailId) {
      lastDetailId = curDetailId;
      lastDetailLeftAt = Date.now();
    }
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
    const controls = Array.from(document.querySelectorAll('a, button, [role="button"]'));
    const inlinePat = /^(What's new\??|Start a thread\.{0,3}|有什麼新鮮事[？?]?|開始發串文\.{0,3}|建立串文)$/i;
    const inlineTrigger = controls.find((el) => {
      if (isForeign(el) || !isVisibleControl(el)) return false;
      return inlinePat.test(plainTextNoSvg(el)) || inlinePat.test(controlLabel(el));
    });
    if (inlineTrigger) {
      clickWithoutWindowScroll(inlineTrigger);
      return true;
    }

    const createPat = /^(Create|New thread|建立|發文|新串文|發佈)$/i;
    const btn = controls.find((el) => {
      if (isForeign(el) || !isVisibleControl(el) || el.closest('[data-pressable-container="true"]')) return false;
      const svgLbl = (el.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '').trim();
      return createPat.test(controlLabel(el)) || createPat.test(svgLbl) || createPat.test(plainTextNoSvg(el));
    });
    if (btn) {
      clickWithoutWindowScroll(btn);
      return true;
    }
    return false;
  }

  let replyLocked = false;

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function findComposerTextbox(preferDialog = true) {
    const all = Array.from(document.querySelectorAll('[role="textbox"][contenteditable="true"], div[contenteditable="true"]'))
      .filter((el) => {
        if (isForeign(el) || el.closest('[hidden]')) return false;
        const lbl = controlLabel(el);
        if (lbl && /search|搜尋/i.test(lbl)) return false;
        const r = el.getBoundingClientRect();
        return (r.width > 0 && r.height > 0) || el === document.activeElement;
      });
    if (!all.length) return null;
    if (preferDialog) {
      const inDialog = all.filter((el) => Boolean(el.closest('[role="dialog"]')));
      if (inDialog.length) return inDialog[inDialog.length - 1];
    }
    if (document.activeElement && all.includes(document.activeElement)) {
      return document.activeElement;
    }
    return all[all.length - 1];
  }

  function findOpenDialogTextbox() {
    const inDialog = Array.from(document.querySelectorAll('[role="dialog"] [contenteditable="true"][role="textbox"], [role="dialog"] div[contenteditable="true"]'))
      .filter((el) => {
        if (isForeign(el) || el.closest('[hidden]')) return false;
        const lbl = controlLabel(el);
        if (lbl && /search|搜尋/i.test(lbl)) return false;
        const r = el.getBoundingClientRect();
        return (r.width > 0 && r.height > 0) || el === document.activeElement;
      });
    return inDialog.length ? inDialog[inDialog.length - 1] : null;
  }

  async function waitForComposerTextbox(preferDialog = true, timeoutMs = 1500, initialDelayMs = 180) {
    await waitMs(initialDelayMs);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const box = findComposerTextbox(preferDialog);
      if (box) return box;
      await waitMs(80);
    }
    return null;
  }

  async function injectLexicalText(box, text) {
    if (!box || !document.contains(box)) return false;
    box.focus();
    const sel = window.getSelection();
    if (sel) {
      try {
        const range = document.createRange();
        range.selectNodeContents(box);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_) {}
    }
    try { document.execCommand('insertText', false, text); } catch (_) {}
    await waitMs(70);

    if (!(box.textContent || '').trim() && typeof ClipboardEvent === 'function' && typeof DataTransfer === 'function') {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        }));
      } catch (_) {}
      await waitMs(60);
    }

    if (!(box.textContent || '').trim() && typeof InputEvent === 'function') {
      try {
        box.dispatchEvent(new InputEvent('beforeinput', {
          inputType: 'insertText',
          data: text,
          bubbles: true,
          cancelable: true
        }));
        box.dispatchEvent(new InputEvent('input', {
          inputType: 'insertText',
          data: text,
          bubbles: true
        }));
      } catch (_) {}
      await waitMs(60);
    }

    return Boolean((box.textContent || '').trim());
  }

  function findComposerSubmitButton(box, labelPat) {
    if (!box || !labelPat) return null;
    const matchIn = (scope) => {
      const matches = Array.from(scope.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (isForeign(b) || b === box || b.closest('[hidden]')) return false;
        if (!isVisibleControl(b)) return false;
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || b.getAttribute('tabindex') === '-1') return false;
        return labelPat.test(plainTextNoSvg(b)) || labelPat.test(controlLabel(b));
      });
      return matches.length ? matches[matches.length - 1] : null;
    };

    const dialog = box.closest('[role="dialog"]');
    if (dialog) return matchIn(dialog);

    let cur = box.parentElement;
    for (let i = 0; i < 6 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      const hit = matchIn(cur);
      if (hit) return hit;
    }
    return null;
  }

  async function waitForSubmitButton(box, primaryPat, fallbackPat, timeoutMs = 560, intervalMs = 80) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const btn = findComposerSubmitButton(box, primaryPat)
        || (fallbackPat ? findComposerSubmitButton(box, fallbackPat) : null);
      if (btn) return btn;
      await waitMs(intervalMs);
    }
    return null;
  }

  function resolveComposerRoot(box) {
    if (!box) return document.body;
    const dialog = box.closest('[role="dialog"]');
    if (dialog) return dialog;
    let cur = box.parentElement;
    for (let i = 0; i < 6 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      if (cur.querySelector('input[type="file"]') || findComposerSubmitButton(box, /^(Post|Reply|發佈|發布|回覆)$/i)) {
        return cur;
      }
    }
    return box.parentElement || document.body;
  }

  async function attachImagesToComposer(composerRoot, textbox, files) {
    const valid = Array.isArray(files) ? files.filter((f) => f && typeof f === 'object') : [];
    if (!valid.length) return true;

    const root = composerRoot || document.body;
    const dt = new DataTransfer();
    for (const f of valid) dt.items.add(f);

    const findFileInput = () => {
      const inputs = Array.from(root.querySelectorAll('input[type="file"]'))
        .filter((el) => !isForeign(el));
      return inputs.find((el) => /image/i.test(el.getAttribute('accept') || '')) || inputs[0] || null;
    };

    let fileInput = findFileInput();
    if (!fileInput) {
      const attachPat = /^(Attach media|Add photos|Media|附加媒體|新增相片|相片)/i;
      const mediaBtn = Array.from(root.querySelectorAll('button, [role="button"]')).find((b) => {
        if (isForeign(b) || b.closest('[hidden]') || !isVisibleControl(b)) return false;
        const svgLbl = (b.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '').trim();
        return attachPat.test(controlLabel(b)) || attachPat.test(svgLbl) || attachPat.test(plainTextNoSvg(b));
      });
      if (mediaBtn) {
        clickWithoutWindowScroll(mediaBtn);
        await waitMs(140);
        fileInput = findFileInput();
      }
    }

    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch (_) {}
    }

    if (textbox && document.contains(textbox) && typeof ClipboardEvent === 'function') {
      try {
        textbox.focus();
        textbox.dispatchEvent(new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        }));
        return true;
      } catch (_) {}
    }

    return false;
  }

  async function replyToPost(postId, text, files = []) {
    const clean = String(text || '').trim();
    const imgFiles = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!clean && !imgFiles.length) return { ok: false, reason: 'empty' };
    if (replyLocked) return { ok: false, reason: 'busy' };

    replyLocked = true;
    let released = false;
    const unlock = () => {
      if (released) return;
      released = true;
      replyLocked = false;
    };

    try {
      let node = postId ? postNodeIndex.get(postId) : null;
      if ((!node || !document.contains(node)) && getPostDetailId()) {
        node = topLevelPostNodes()[0] || null;
      }

      let replyBtn = null;
      if (node && document.contains(node)) {
        replyBtn = readActions(node).replyBtn
          || Array.from(node.querySelectorAll('button, [role="button"]'))
            .find((b) => ownedBy(b, node) && /^(Comment|Reply|留言|回覆)/i.test(controlLabel(b)))
          || null;
      }

      if (replyBtn) {
        clickWithoutWindowScroll(replyBtn);
      } else if (getPostDetailId()) {
        const inlineTrigger = Array.from(document.querySelectorAll('button, [role="button"]'))
          .find((b) => !isForeign(b) && isVisibleControl(b) && /^(Reply to|回覆)\s+/i.test(plainTextNoSvg(b)));
        if (inlineTrigger) {
          clickWithoutWindowScroll(inlineTrigger);
        } else if (!findComposerTextbox(false)) {
          return { ok: false, reason: 'no-reply-button' };
        }
      } else if (!findComposerTextbox(false)) {
        return { ok: false, reason: 'no-reply-button' };
      }

      const box = await waitForComposerTextbox(true, 1500);
      if (!box) return { ok: false, reason: 'no-composer' };

      if (clean) {
        const inserted = await injectLexicalText(box, clean);
        if (!inserted) return { ok: false, reason: 'insert-failed' };
      }

      if (imgFiles.length) {
        await attachImagesToComposer(resolveComposerRoot(box), box, imgFiles);
      }

      const submitBtn = await waitForSubmitButton(
        box,
        /^(Post|發佈|發布)$/i,
        /^(Reply|回覆)$/i,
        imgFiles.length ? 4500 : 560,
        imgFiles.length ? 150 : 80
      );
      if (!submitBtn) return { ok: false, reason: 'no-submit-button' };

      clickWithoutWindowScroll(submitBtn);
      await waitMs(120);
      return { ok: true };
    } catch (err) {
      console.warn('[TCO] replyToPost error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      unlock();
    }
  }

  async function createNewPost(text, files = []) {
    const clean = String(text || '').trim();
    const imgFiles = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!clean && !imgFiles.length) return { ok: false, reason: 'empty' };
    if (replyLocked) return { ok: false, reason: 'busy' };

    replyLocked = true;
    let released = false;
    const unlock = () => {
      if (released) return;
      released = true;
      replyLocked = false;
    };

    try {
      let box = findOpenDialogTextbox();
      if (!box) {
        const opened = openNativeComposer();
        if (!opened && !findComposerTextbox(true)) {
          return { ok: false, reason: 'no-create-button' };
        }
        box = await waitForComposerTextbox(true, 1500, 180);
      }
      if (!box) return { ok: false, reason: 'no-composer' };

      if (clean) {
        const inserted = await injectLexicalText(box, clean);
        if (!inserted) return { ok: false, reason: 'insert-failed' };
      }

      if (imgFiles.length) {
        await attachImagesToComposer(resolveComposerRoot(box), box, imgFiles);
      }

      const submitBtn = await waitForSubmitButton(
        box,
        /^(Post|發佈|發布)$/i,
        null,
        imgFiles.length ? 4500 : 560,
        imgFiles.length ? 150 : 80
      );
      if (!submitBtn) return { ok: false, reason: 'no-submit-button' };

      clickWithoutWindowScroll(submitBtn);
      await waitMs(120);
      return { ok: true };
    } catch (err) {
      console.warn('[TCO] createNewPost error:', err);
      return { ok: false, reason: 'exception' };
    } finally {
      unlock();
    }
  }

  function expandSubReplies(replyId) {
    const cached = expandBtnIndex.get(replyId);
    if (cached && document.contains(cached)) { clickWithoutWindowScroll(cached); return { ok: true }; }
    const node = postNodeIndex.get(replyId);
    if (node && document.contains(node)) {
      const hit = findExpandButton(node.parentElement?.parentElement || node.parentElement, [node]);
      if (hit?.el) { clickWithoutWindowScroll(hit.el); return { ok: true }; }
    }
    return { ok: false };
  }

  function loadMoreReplies() {
    const sx = window.scrollX, sy = window.scrollY;
    const more = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .filter((el) => !isForeign(el))
      .find((el) => /^(顯示更多回覆|查看其他回覆|View more replies|Show more replies|Load more replies)/i.test((el.innerText || el.textContent || '').trim()));
    if (more) {
      clickWithoutWindowScroll(more);
      requestAnimationFrame(() => {
        scrollFeedDown();
        window.scrollTo(sx, sy);
      });
    } else {
      scrollFeedDown();
      requestAnimationFrame(() => {
        if (window.scrollX !== sx || window.scrollY !== sy) {
          window.scrollTo(sx, sy);
        }
      });
    }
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

  TCO.FeedAdapter = {
    getPageFeedKind,
    isOnHomeFeed,
    getPostDetailId,
    readActions,
    readMedia,
    readLinkCards,
    readBodyText,
    parsePostNode,
    locateSidebarRoots,
    readSidebar,
    getFeedColumns,
    pickMainColumn,
    topLevelPostNodes,
    readFeedOrDetailSnapshot,
    triggerPostAction,
    toggleLike,
    normalizeRelayPayload,
    fetchPostDetailReplies,
    fetchMorePostReplies,
    openPostDetail,
    navigateFeed,
    navigateHome,
    navigateBack,
    scrollFeedDown,
    openNativeComposer,
    replyToPost,
    createNewPost,
    expandSubReplies,
    loadMoreReplies,
    openSidebarEntry,
    followSidebarEntry,
    getLiveVideo
  };
})();
