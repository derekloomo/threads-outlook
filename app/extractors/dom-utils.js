(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const ROOT_ID = '#tco-app-root';

  const postNodeIndex = new Map();
  const actionIndex = new Map();
  const expandBtnIndex = actionIndex;
  const videoNodeIndex = new Map();
  const sidebarNodeIndex = new Map();
  const dmThreadIndex = new Map();
  const dmRowIndex = new Map();

  const BLOCK_ELEMS = new Set([
    'DIV', 'P', 'BR', 'LI', 'SECTION', 'ARTICLE', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6'
  ]);

  const NOISE_ARIA = /^(Like|Unlike|Comment|Reply|Repost|Remove repost|Share|Save|Unsave|Bookmark|More|Audio|Mute|Unmute|Translate|See translation|See original|See more|View activity|讚|取消讚|留言|回覆|轉發|分享|儲存|已儲存|取消儲存|收藏|更多|翻譯|查看翻譯|顯示原文|顯示更多|查看動態)/i;
  const NOISE_LABEL = /^(Translate|翻譯|查看翻譯|顯示原文|儲存|已儲存|取消儲存|收藏|讚|留言|回覆|轉發|分享|更多|Audio is muted|已靜音|Follow|追蹤|Following|追蹤中|AI\s*內容|AI\s*info|\d+\s*\/\s*\d+|View activity|查看動態|Top|Recent|Most recent|熱門|最新)$/i;
  const EXPAND_REPLY_PAT = /^(顯示回覆|顯示更多回覆|查看回覆|顯示\s*\d+\s*則回覆|查看其他.*回覆|View replies|View more replies|Show replies|View \d+ more repl|Show \d+ more repl)/i;
  const MAIN_COL_PAT = /^(為你推薦|追蹤中|首頁|已讚好|說讚的內容|已儲存|For you|Following|Home|Liked|Saved)$/i;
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

  const MAX_CACHE_ENTRIES = 500;

  function enforceCacheCap(map, max = MAX_CACHE_ENTRIES) {
    while (map.size > max) {
      const first = map.keys().next();
      if (first.done) break;
      map.delete(first.value);
    }
  }

  function pruneNodeMap(map) {
    for (const [key, node] of map.entries()) {
      if (!node || !(node instanceof Node) || !node.isConnected) {
        map.delete(key);
      }
    }
    enforceCacheCap(map);
  }

  function pruneCaches() {
    pruneNodeMap(postNodeIndex);
    pruneNodeMap(actionIndex);
    pruneNodeMap(dmThreadIndex);
    pruneNodeMap(dmRowIndex);

    for (const [key, ref] of videoNodeIndex.entries()) {
      const videoAlive = Boolean(ref?.video?.isConnected);
      const containerAlive = Boolean(ref?.container?.isConnected);
      const postAlive = Boolean(ref?.postId && postNodeIndex.has(ref.postId));
      if (!videoAlive && !containerAlive && !postAlive) {
        videoNodeIndex.delete(key);
      }
    }
    enforceCacheCap(videoNodeIndex);

    for (const [key, ref] of sidebarNodeIndex.entries()) {
      const openAlive = Boolean(ref?.openEl?.isConnected);
      const followAlive = Boolean(ref?.followEl?.isConnected);
      if (!openAlive && !followAlive) {
        sidebarNodeIndex.delete(key);
      }
    }
    enforceCacheCap(sidebarNodeIndex);
  }

  function safeParseUrl(rawUrl, baseOrigin = location.origin) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
      return new URL(rawUrl, baseOrigin);
    } catch (_) {
      return null;
    }
  }

  function dedupeImageFiles(files) {
    if (!Array.isArray(files) || !files.length) return [];
    const out = [];
    const seenRefs = new Set();
    const seenSigs = new Set();
    for (const f of files) {
      if (!f || typeof f !== 'object') continue;
      if (typeof f.type === 'string' && f.type && !/^image\//i.test(f.type)) continue;
      if (seenRefs.has(f)) continue;
      seenRefs.add(f);
      const name = String(f.name || '');
      const size = Number(f.size || 0);
      if (size > 0 || name) {
        const sig = `${name}|${size}|${String(f.type || '')}|${Number(f.lastModified || 0)}`;
        if (seenSigs.has(sig)) continue;
        seenSigs.add(sig);
      }
      out.push(f);
    }
    return out;
  }

  TCO.ExtractUtils = {
    ROOT_ID,
    postNodeIndex,
    actionIndex,
    expandBtnIndex,
    videoNodeIndex,
    sidebarNodeIndex,
    dmThreadIndex,
    dmRowIndex,
    BLOCK_ELEMS,
    NOISE_ARIA,
    NOISE_LABEL,
    EXPAND_REPLY_PAT,
    MAIN_COL_PAT,
    SIDEBAR_PATS,
    TOPIC_COUNT_PAT,
    FOLLOW_PAT,
    FOLLOWING_PAT,
    FOLLOWERS_PAT,
    DM_TIME_PAT,
    DM_CHROME_PAT,
    isForeign,
    ownedBy,
    controlLabel,
    plainTextNoSvg,
    extractCount,
    walkVisibleText,
    mostlyOverlaps,
    isOnScreen,
    pruneCaches,
    safeParseUrl,
    dedupeImageFiles
  };
})();
