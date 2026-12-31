(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  TCO.CACHE_KEY = 'tco-preload-cache';
  TCO.UPDATE_PENDING_KEY = 'tco_pending_update_version';
  TCO.VERSION = '1.8.5.1';
  TCO.VERSION_DISPLAY = '1.8.5-dev.1 (1231-1657)';

  TCO.compareVersions = (a, b) => {
    const parse = (raw) => {
      const clean = String(raw || '').trim().replace(/^v/i, '').replace(/\s*\(.*\)\s*$/, '').trim();
      const dashIdx = clean.indexOf('-');
      const mainStr = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean;
      const preStr = dashIdx >= 0 ? clean.slice(dashIdx + 1) : '';
      const nums = mainStr ? mainStr.split('.').map((p) => {
        const n = parseInt(p, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      }) : [0];
      return { nums, pre: preStr };
    };
    const pa = parse(a);
    const pb = parse(b);
    const len = Math.max(pa.nums.length, pb.nums.length);
    for (let i = 0; i < len; i++) {
      const na = pa.nums[i] || 0;
      const nb = pb.nums[i] || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    if (!pa.pre && !pb.pre) return 0;
    if (pa.pre && !pb.pre) return -1;
    if (!pa.pre && pb.pre) return 1;
    const devA = pa.pre.match(/^(?:dev|alpha|beta|rc)\.(\d+)$/i);
    const devB = pb.pre.match(/^(?:dev|alpha|beta|rc)\.(\d+)$/i);
    if (devA && devB) {
      const na = parseInt(devA[1], 10);
      const nb = parseInt(devB[1], 10);
      if (na !== nb) return na > nb ? 1 : -1;
      return 0;
    }
    if (pa.pre === pb.pre) return 0;
    return pa.pre > pb.pre ? 1 : -1;
  };

  TCO.getBuildVersion = () => {
    try {
      const m = typeof chrome !== 'undefined' ? chrome.runtime?.getManifest?.() : null;
      if (m?.version_name) return String(m.version_name);
      if (m?.version) return String(m.version);
    } catch (_) {}
    return String(TCO.VERSION_DISPLAY || TCO.VERSION || '');
  };

  TCO.isDevBuild = () => {
    if (typeof TCO._forceDevBuild === 'boolean') return TCO._forceDevBuild;
    let manifestVer = '';
    try {
      manifestVer = typeof chrome !== 'undefined' ? String(chrome.runtime?.getManifest?.()?.version_name || '') : '';
    } catch (_) {}
    const v = String(TCO.VERSION_DISPLAY || TCO.VERSION || manifestVer || '');
    return /-dev\b/i.test(v);
  };

  TCO.isBetaActive = (cfg) => Boolean(cfg?.enableBetaFeatures);

  TCO.resolveColorScheme = (cfg) => (cfg?.colorScheme === 'dark' ? 'dark' : 'light');

  TCO.ERR = Object.freeze({
    SESSION_EXPIRED: 'session_expired',
    HTTP_ERROR: 'http_error',
    NETWORK_ERROR: 'network_error',
    GRAPHQL_ERROR: 'graphql_error',
    API_ERROR: 'api_error',
    ABORTED: 'aborted',
    NO_TOKENS: 'no_tokens',
    NO_FETCH: 'no_fetch',
    FETCH_FAILED: 'fetch_failed',
    MISSING_ID: 'missing_id',
    MISSING_PK: 'missing_pk',
    MISSING_MEDIA_ID: 'missing_media_id',
    MISSING_RECIPIENT: 'missing_recipient',
    MISSING_PK_OR_TOKEN: 'missing_pk_or_token',
    MISSING_NODE: 'missing_node',
    MISSING_BTN: 'missing_btn',
    MISSING_REPLY: 'missing_reply',
    NO_MORE: 'no_more',
    NO_MORE_BTN: 'no_more_btn',
    NO_INPUT: 'no_input',
    NO_FILE_INPUT: 'no_file_input',
    NO_REPLY_TARGET: 'no_reply_target',
    NO_UNSEND: 'no_unsend',
    NO_REPLY_BUTTON: 'no_reply_button',
    NO_COMPOSER: 'no_composer',
    NO_SUBMIT_BUTTON: 'no_submit_button',
    NO_CREATE_BUTTON: 'no_create_button',
    NO_REPLIES_FOUND: 'no_replies_found',
    NO_THREAD: 'no_thread',
    INSERT_FAILED: 'insert_failed',
    CLICK_FAILED: 'click_failed',
    DIALOG_NO_CONFIRM: 'dialog_no_confirm',
    WRONG_THREAD: 'wrong_thread',
    NOT_FOUND: 'not_found',
    UNKNOWN_KIND: 'unknown_kind',
    BUSY: 'busy',
    EMPTY: 'empty',
    DETACHED: 'detached',
    CANCELLED: 'cancelled',
    COOLDOWN: 'cooldown',
    UNAVAILABLE: 'unavailable',
    EXCEPTION: 'exception'
  });

  TCO.DEFAULT_CONFIG = {
    enabled: true,
    blurMedia: true,
    hoverPeek: true,
    disguiseTab: true,
    blankReadingOnStart: true,
    enableBetaFeatures: false,
    accountEmail: 'work@company.com',
    displayName: 'Current User',
    tabTitle: 'Inbox - Mail',
    uiLang: 'en',
    colorScheme: 'light',
    theme: 'classic-mail'
  };

  TCO.AVATAR_PALETTE = [
    '#0f548c', '#1c5d58', '#4f4685', '#7a3b2e',
    '#2d6a4f', '#3d5a80', '#6b4c7a', '#2b579a'
  ];

  TCO.hashColor = (seed) => {
    const str = String(seed || 'u');
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return TCO.AVATAR_PALETTE[Math.abs(h) % TCO.AVATAR_PALETTE.length];
  };

  TCO.escapeHtml = (value) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  TCO.linkify = (value) =>
    TCO.escapeHtml(value).replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );

  TCO.truncateText = (value, maxChars, suffix = '') => {
    const str = String(value ?? '');
    const limit = Number(maxChars);
    if (!str || !Number.isFinite(limit) || limit <= 0) return '';
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      const parts = [];
      let exceeded = false;
      for (const item of seg.segment(str)) {
        if (parts.length >= limit) {
          exceeded = true;
          break;
        }
        parts.push(item.segment);
      }
      return exceeded ? `${parts.join('')}${suffix}` : str;
    }
    const cps = Array.from(str);
    if (cps.length <= limit) return str;
    let out = cps.slice(0, limit).join('');
    while (out.length > 0) {
      const last = out.charCodeAt(out.length - 1);
      if (last === 0x200D || (last >= 0xD800 && last <= 0xDBFF)) {
        out = out.slice(0, -1);
      } else {
        break;
      }
    }
    return `${out}${suffix}`;
  };

  TCO.formatDuration = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const whole = Math.floor(seconds);
    const mins = Math.floor(whole / 60);
    const secs = String(whole % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  };

  TCO.parseCompactCount = (raw) => {
    if (!raw) return 0;
    const s = String(raw).replace(/,/g, '').trim();
    const m = s.match(/^([\d.]+)\s*([KkMm萬千]?)$/);
    if (!m) return parseInt(s, 10) || 0;
    const n = parseFloat(m[1]);
    const u = m[2].toUpperCase();
    if (u === 'K' || u === '千') return Math.round(n * 1000);
    if (u === '萬') return Math.round(n * 10000);
    if (u === 'M') return Math.round(n * 1000000);
    return Math.round(n);
  };

  TCO.computeBucket = (timestampMs) => {
    if (!timestampMs || Number.isNaN(timestampMs) || timestampMs <= 0) return 'older';
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 86400000;
    const startOfWeek = startOfToday - 6 * 86400000;
    if (timestampMs >= startOfToday) return 'today';
    if (timestampMs >= startOfYesterday) return 'yesterday';
    if (timestampMs >= startOfWeek) return 'week';
    return 'older';
  };

  TCO.formatTimestamp = (timestampMs, lang, fallback = '') => {
    if (!timestampMs || Number.isNaN(timestampMs)) {
      const def = fallback || (lang === 'zh-Hant' ? '剛剛' : 'Just now');
      return { short: def, full: def };
    }
    const d = new Date(timestampMs);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const sameYear = d.getFullYear() === now.getFullYear();

    if (lang === 'zh-Hant') {
      const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
      const h = d.getHours();
      const period = h < 12 ? '上午' : '下午';
      const hm = `${period} ${String(h % 12 || 12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
      const wd = weekdays[d.getDay()];
      return {
        short: isToday ? hm : (sameYear ? `${wd} ${hm}` : ymd),
        full: `${wd} ${ymd} ${hm}`
      };
    }

    const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const shortStr = isToday
      ? timeStr
      : sameYear
        ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })
        : d.toLocaleDateString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric' });
    const fullStr = d.toLocaleString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
    return { short: shortStr, full: fullStr };
  };

  TCO.deriveSubject = (post, cfg) => {
    const zh = cfg.uiLang === 'zh-Hant';
    const lines = String(post.content?.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
    let base = lines[0] || '';
    if (!base && post.content?.topicTag) {
      base = zh ? `${post.content.topicTag} 討論通知` : `${post.content.topicTag} discussion`;
    }
    const vidCount = (post.content?.media || []).filter((m) => m.type === 'video').length;
    const imgCount = (post.content?.media || []).filter((m) => m.type === 'image').length;
    const stickerCount = (post.content?.inlineSegments || []).filter((s) => s && s.type === 'sticker').length;
    if (!base && vidCount) base = zh ? `傳送了 ${vidCount} 段影片附件` : `Shared ${vidCount} video attachment(s)`;
    if (!base && imgCount) base = zh ? `傳送了 ${imgCount} 張圖片附件` : `Shared ${imgCount} image attachment(s)`;
    if (!base && stickerCount) {
      base = zh
        ? (stickerCount > 1 ? `貼圖 × ${stickerCount}` : '貼圖')
        : (stickerCount > 1 ? `${stickerCount} stickers` : 'Sticker');
    }
    if (!base && post.content?.quotedPost) {
      const qa = post.content.quotedPost.author?.username || 'user';
      base = zh ? `轉寄：${qa} 的訊息` : `FW: Message from ${qa}`;
    }
    if (!base && post.content?.repostedPost) {
      const rp = post.content.repostedPost;
      const rpFirst = String(rp.content?.text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
      const ra = rp.author?.username || 'user';
      base = rpFirst || (zh ? `轉發：${ra} 的貼文` : `Reposted from ${ra}`);
    }
    if (!base) base = zh ? `來自 ${post.author.username} 的新訊息` : `New message from ${post.author.username}`;
    const trimmed = TCO.truncateText(base, 72, '…');
    return trimmed;
  };

  TCO.derivePreview = (post, lang) => {
    const zh = lang === 'zh-Hant';
    const lines = String(post.content?.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
    const body = lines.slice(1).join(' ') || post.content?.text || '';
    if (body) return TCO.truncateText(body, 120);
    if (post.content?.quotedPost) {
      return TCO.truncateText(`FW: ${post.content.quotedPost.author?.username || ''}: ${post.content.quotedPost.content?.text || ''}`, 120);
    }
    if (post.content?.repostedPost) {
      const rp = post.content.repostedPost;
      return TCO.truncateText(`${rp.author?.username ? `@${rp.author.username}: ` : ''}${rp.content?.text || ''}`, 120);
    }
    if ((post.content?.media || []).length) {
      return zh ? '（此郵件包含多媒體附件）' : '(This message contains media attachments)';
    }
    const stickerCount = (post.content?.inlineSegments || []).filter((s) => s && s.type === 'sticker').length;
    if (stickerCount) {
      return zh ? `傳送了 ${stickerCount} 張貼圖` : `Shared ${stickerCount} sticker(s)`;
    }
    return zh ? '點擊以檢視完整內容' : 'Click to view full message';
  };

  TCO.I18N = {
    en: {
      enableBetaFeatures: 'Enable Beta Features (DM, Post, Reply, Drafts)',
      betaBadge: 'BETA',
      betaDisabledNotice: 'Beta features are off. Enable Beta Features in Settings to use Direct Messages, built-in post/reply composer, drafts folder, and R/N shortcuts.',
      betaEnableBtn: 'Enable Beta Features',
      searchPlaceholder: 'Search',
      modernBrand: 'Mail',
      modernSearchPlaceholder: 'Search in mail',
      clearSearch: 'Clear search',
      tabs: { file: 'File', home: 'Home', sendReceive: 'Send / Receive', folder: 'Folder', view: 'View', help: 'Help' },
      ribbon: {
        grpNew: 'New',
        newEmail: ['New', 'Email'],
        newItems: ['New', 'Items'],
        grpDelete: 'Delete',
        delete: 'Delete',
        archive: 'Archive',
        ignore: 'Ignore / Mark Read',
        cleanup: 'Clean Up',
        junk: 'Junk / Filter',
        grpRespond: 'Respond',
        reply: 'Reply',
        replyAll: ['Reply', 'All'],
        forward: 'Forward',
        grpQuickSteps: 'Quick Steps',
        quickSteps: ['Quick', 'Steps'],
        grpMove: 'Move',
        move: 'Move',
        grpTags: 'Tags',
        unreadRead: ['Unread /', 'Read'],
        followUp: 'Follow Up',
        grpFind: 'Find',
        find: 'Find',
        grpSpeech: 'Speech',
        readAloud: ['Read', 'Aloud'],
        grpLanguage: 'Language',
        translate: 'Translate',
        expandRibbon: 'Expand Ribbon',
        collapseRibbon: 'Collapse Ribbon'
      },
      rail: {
        mail: 'Mail',
        dm: 'Direct Messages',
        contacts: 'Contacts',
        todo: 'To Do (Flagged)',
        people: 'People',
        tasks: 'Tasks (Flagged)',
        more: 'More Apps'
      },
      railShort: {
        mail: 'Mail',
        dm: 'Chat',
        contacts: 'Contacts',
        todo: 'Tasks',
        more: 'More'
      },
      folders: {
        favorites: 'Favorites',
        inbox: 'Inbox',
        for_you: 'For You',
        following: 'Following',
        liked: 'Liked',
        saved: 'Saved',
        dm: 'Direct Messages',
        attachments: 'Attachments',
        priority: 'Priority',
        trending: 'Trending',
        suggested: 'Suggested',
        sent: 'Sent',
        drafts: 'Drafts',
        deleted: 'Deleted',
        flagged: 'Flagged Items',
        contacts: 'Contacts',
        expandPane: 'Expand Folder Pane',
        collapsePane: 'Collapse Folder Pane'
      },
      list: {
        all: 'All',
        unread: 'Unread',
        focused: 'Focused',
        other: 'Other',
        modernFocused: 'Primary',
        modernOther: 'Other',
        byDate: 'By Date',
        byLikes: 'By Likes',
        byReplies: 'By Replies',
        syncBtn: 'Send / Receive',
        filterBtn: 'Filter messages',
        sortBtn: 'Sort messages',
        subpageHint: 'Viewing single thread / sub-page',
        backInbox: 'Back to Inbox',
        loadMore: 'Load more messages',
        syncingMore: 'Syncing more messages…',
        returnInboxMore: 'Return to Inbox to load more',
        emptyInitial: 'Syncing messages from server…',
        emptyFolder: 'There are no items to show in this folder.',
        emptySidebar: 'No items synced yet. Return to Inbox and widen the window.',
        emptyContacts: 'No contacts synced yet.',
        emptyDm: 'No direct messages loaded yet.',
        loadingDm: 'Loading direct messages…',
        dmHint: 'Keep the browser window at desktop width so Threads loads the conversation list.',
        refreshDm: 'Refresh Messages',
        dmSub: 'Direct Message',
        dmClick: 'Click to view conversation',
        msgsUnit: 'msgs',
        following: 'Following'
      },
      buckets: { today: 'Today', yesterday: 'Yesterday', week: 'This Week', older: 'Older' },
      reading: {
        toLabel: 'To:',
        summarize: 'Summarize',
        likes: 'Likes',
        replies: 'Replies',
        reposts: 'Reposts',
        topic: 'Topic',
        openOriginalTab: 'Open original in new tab ↗',
        openOriginal: 'Open original ↗',
        noText: '(No message text)',
        blockedMsg: (parts) => `Some pictures were blocked (${parts}). Press Space or click to download.`,
        shownMsg: (parts) => `Attachments shown (${parts}).`,
        downloadPics: 'Download pictures',
        hideContent: 'Hide content',
        lightbox: 'Lightbox',
        imgUnit: (n) => `${n} image(s)`,
        vidUnit: (n) => `${n} video(s)`,
        extraMedia: 'external thumbnails / reply media',
        viewReplies: (n) => `View replies${n ? ` (${n})` : ''}`,
        hideReplies: (n) => `Hide replies (${n})`,
        loadingReplies: 'Loading replies…',
        noReplies: 'No replies available to display.',
        loadingRepliesCard: 'Retrieving conversation replies…',
        loadMoreReplies: 'Load more replies',
        loadingMoreReplies: 'Loading more…',
        replyTo: 'Reply to',
        authorBadge: 'Author',
        showSubReplies: 'Show replies',
        forwardedFrom: 'Forwarded from',
        quotedFallback: '(Quoted message)',
        repostedBy: (u) => `Reposted by @${u}`,
        replyingTo: (u) => `Replying to @${u}`,
        originalPost: 'Original post',
        viewOriginalPost: 'View original post',
        backToPreviousPost: '← Back to previous post',
        repostFallback: '(Reposted message)',
        imgBadge: (i) => `Image #${i} (Click to show)`,
        vidBadge: (i) => `Video #${i} (Muted)`,
        close: 'Close',
        minimizeCompose: 'Minimize',
        expandCompose: 'Expand',
        prevPost: 'Newer / Previous',
        nextPost: 'Older / Next',
        newMessage: 'New Message',
        replyMessage: 'Reply',
        replyAction: 'Reply',
        discard: 'Discard',
        sending: 'Sending…',
        attachImages: 'Attach images',
        removeImage: 'Remove image',
        saveDraft: 'Save Draft',
        toField: 'To',
        ccField: 'Cc',
        subjField: 'Subject',
        toPh: 'Enter recipients…',
        ccPh: 'Optional',
        subjPh: 'Add a subject',
        composePh: 'Type your message or work notes here…',
        composeReplyPh: 'Write your reply to Threads… (Ctrl+Enter to send)',
        composeNewPh: 'Write a new Threads post… (Ctrl+Enter to send)',
        loadRelated: 'Load related messages',
        viewSenderMsgs: 'View messages from sender',
        addContact: 'Add to Contacts (Follow)',
        followingCheck: 'Following ✓',
        trendingSender: 'Trending Digest',
        suggestedSub: (n) => `Suggested Contact: ${n}`,
        dmTitle: (n) => `Direct Message — ${n}`,
        loadOlder: 'Load older',
        dmLoadingOlder: 'Loading older messages…',
        dmBeginningOfThread: 'Beginning of conversation',
        sync: 'Sync',
        dmMediaBlocked: 'Pictures and media were blocked. Press Space or click to show.',
        dmMediaShown: 'Media attachments are shown.',
        showMedia: 'Show media',
        hideMedia: 'Hide media',
        dmLoading: 'Loading conversation…',
        dmEmpty: 'No messages visible in this conversation yet.',
        defaultRecipient: 'Current User',
        listSep: ', ',
        you: 'You',
        unsend: 'Unsend',
        confirmUnsend: 'Confirm Unsend?',
        sharedPost: 'Shared post',
        dmReplyPh: 'Type a reply… (Enter to send, Shift+Enter for new line)',
        dmReplyTo: 'Replying to',
        dmCancelReply: 'Cancel reply',
        dmAttachImage: 'Attach image',
        send: 'Send',
        composeBtn: 'Compose',
        backToList: 'Back to list',
        toggleStar: 'Star / Follow up',
        markRead: 'Mark as read',
        selectToRead: 'Select an item to read',
        selectToReadSub: 'Nothing is selected',
        markUnread: 'Mark as unread',
        savePost: 'Save to Threads',
        unsavePost: 'Remove from Saved',
        flagPost: 'Flag for follow up',
        forward: 'Forward',
        forwardTip: 'Forward post via Direct Message',
        shareMenuForward: 'Forward via DM',
        shareMenuCopyLink: 'Copy link',
        clickToViewImg: 'Click to view image (auto-hides when switching posts)',
        clickToHideImg: 'Re-blur',
        replySortBtn: 'Sort replies',
        replySortTop: 'Top',
        replySortRecent: 'Recent',
        replySortFailed: 'Could not switch reply order'
      },
      forward: {
        title: 'Forward Post',
        toLabel: 'To',
        searchPlaceholder: 'Search contacts or conversations…',
        notePlaceholder: 'Add an optional message…',
        send: 'Forward',
        sending: 'Sending…',
        cancel: 'Cancel',
        loadingContacts: 'Loading conversations…',
        noContacts: 'No DM conversations found yet.',
        noMatches: 'No matching contacts.',
        selectAtLeastOne: 'Select at least one recipient.',
        sentOne: 'Post forwarded via Direct Message.',
        sentMany: 'Post forwarded to {n} conversation(s).',
        partialFail: 'Sent to {ok}, failed {fail}.',
        failed: 'Could not forward post.',
        hint: 'Ctrl+Enter to send · Esc to cancel'
      },
      status: {
        items: (n) => `Items: ${n}`,
        unread: (n) => `Unread: ${n}`,
        upToDate: 'All folders are up to date.',
        updating: 'Updating this folder…',
        connected: 'Connected to: Mail Server',
        mediaUnlocked: 'Media temporarily unlocked',
        mediaReblurred: 'Media re-blurred'
      },
      menus: {
        syncAll: 'Send / Receive All Folders',
        loadMore: 'Load More Messages',
        switchNative: 'Return to Original Threads',
        optBlur: 'Blur Images & Videos by Default',
        optPeek: 'Hover to Peek Blurred Media',
        optBlankStart: 'Start with Blank Reading Pane',
        optBeta: 'Enable Beta Features (DM, Post, Reply, Drafts)',
        optFolders: 'Show Folder Pane',
        schemeLight: 'Appearance: Light',
        schemeDark: 'Appearance: Dark',
        newDraft: 'New E-mail Message (Draft)',
        nativeCompose: 'Switch to Original Threads Composer',
        qsSync: 'Sync / Load More Messages',
        qsBlur: 'Toggle Media Blur',
        qsDisable: 'Disable Classic Mail Mode',
        fAll: 'All Messages',
        fUnread: 'Unread Mail',
        fMedia: 'Has Attachments (Media)',
        sDate: 'By Date (Default)',
        sLikes: 'By Popularity (Likes)',
        sReplies: 'By Replies',
        themeClassic: 'Theme: Classic Mail',
        themeModern: 'Theme: Modern Inbox',
        shortcuts: 'Keyboard Shortcuts'
      },
      modal: {
        prev: '← Previous',
        next: 'Next →',
        closeEsc: 'Close (Esc)',
        helpTitle: 'Keyboard Shortcuts & Help',
        kNav: 'Previous / Next message (list & reading)',
        kSearch: 'Focus search box',
        kRefresh: 'Refresh current feed',
        kEsc: 'Clear search / close compose / back to list',
        kSpace: 'Reveal or hide images & videos',
        kLight: 'Previous / Next image in lightbox',
        kToggle: 'Toggle Classic Mail Mode globally',
        kReply: 'Reply to selected message',
        kNew: 'Compose new message',
        gotIt: 'Got it'
      },
      toasts: {
        synced: 'All folders synced',
        refreshing: 'Refreshing feed...',
        refreshedCount: 'Loaded {n} new post(s)',
        refreshedUpToDate: 'Feed is up to date',
        refreshFailed: 'Refresh failed, please try again',
        markedRead: 'Marked as read',
        markedUnread: 'Marked as unread',
        allRead: 'All visible items marked as read',
        deleted: 'Moved to Deleted Items',
        restored: 'Restored to Inbox',
        flagged: 'Flagged for follow up',
        unflagged: 'Flag cleared',
        liked: 'Like synced to Threads',
        likeFail: 'Sign in to Threads to interact',
        sessionExpired: 'Threads session expired — refresh tab (F5)',
        reposted: 'Repost triggered on Threads',
        repostFail: 'Open original post or sign in to Threads',
        saved: 'Saved to Threads',
        unsaved: 'Removed from Saved',
        saveFail: 'Could not update Saved — sign in or refresh (F5)',
        copied: 'Post link copied',
        draftSaved: 'Draft saved to Drafts folder',
        replySent: 'Reply posted to Threads',
        replyFail: 'Could not post reply — sync or press Alt+Shift+O',
        postSent: 'Post published to Threads',
        postFail: 'Could not publish post — sync or press Alt+Shift+O',
        composeEmpty: 'Enter text or attach an image before sending',
        maxImages: 'You can attach up to 10 images',
        selectPostFirst: 'Select a message to reply to first',
        loadingOlder: 'Loading older messages…',
        dmSent: 'Message sent',
        dmSendFail: 'Could not locate Threads reply box — sync or press Alt+Shift+O',
        dmOlderSyncFail: 'Could not load older messages — sync or press Alt+Shift+O',
        dmReplyNoTarget: 'Could not locate target message for reply',
        dmAttachFail: 'Could not attach image to native composer',
        dmWrongThread: 'Conversation changed; message was not sent',
        dmMaxImages: 'You can attach up to 10 images',
        unsending: 'Unsending message…',
        unsent: 'Message unsent',
        unsendFail: 'Could not unsend message — sync or press Alt+Shift+O',
        loadingHome: 'Returning to Inbox…',
        loadingReplies: 'Loading more replies…',
        videoMissing: 'Original video is no longer mounted — open original link',
        videoNoCapture: 'Browser does not support live stream mirroring'
      },
      feedback: {
        sending: 'Sending…',
        sent: 'Sent ✓',
        syncing: 'Syncing…',
        synced: 'Synced ✓',
        copied: 'Copied ✓',
        markedUnread: 'Marked unread ✓',
        markedRead: 'Marked read ✓',
        liked: 'Liked ✓',
        reposted: 'Reposted ✓',
        saved: 'Saved ✓',
        unsaved: 'Unsaved ✓',
        flagged: 'Flagged ✓',
        unflagged: 'Unflagged ✓',
        reblurred: 'Hidden ✓',
        revealed: 'Shown ✓',
        loadingReplies: 'Loading replies…'
      },
      update: {
        availableBanner: 'Extension v{ver} is ready to apply.',
        applyBtn: 'Apply update',
        applyingBtn: 'Applying…',
        badgeShort: 'Update',
        staleBanner: 'Extension was updated. Refresh this tab to restore all features.',
        refreshTabBtn: 'Refresh tab',
        dismissTitle: 'Dismiss',
        applyFailed: 'Could not reload extension. Please restart your browser or update manually.',
        popupTitle: 'Update available',
        popupApplied: 'Update applied — please refresh open tabs.'
      },
      dm: {
        reactBtn: 'Add reaction',
        reactRemove: 'Remove reaction',
        reactFail: 'Could not update reaction — try again',
        copyText: 'Copy text',
        copied: 'Message copied',
        copyFail: 'Could not copy message'
      }
    },
    'zh-Hant': {
      enableBetaFeatures: '啟用 Beta 功能（私訊、發文、回覆、草稿）',
      betaBadge: 'BETA',
      betaDisabledNotice: 'Beta 功能尚未開啟。請先於「設定」啟用，以使用私訊、內建發文與回覆編輯器、草稿資料夾及 R / N 快捷鍵。',
      betaEnableBtn: '啟用 Beta 功能',
      searchPlaceholder: '搜尋',
      modernBrand: '郵件',
      modernSearchPlaceholder: '搜尋郵件',
      clearSearch: '清除搜尋',
      tabs: { file: '檔案', home: '常用', sendReceive: '傳送/接收', folder: '資料夾', view: '檢視', help: '說明' },
      ribbon: {
        grpNew: '新增',
        newEmail: ['新增', '電子郵件'],
        newItems: ['新增', '項目'],
        grpDelete: '刪除',
        delete: '刪除',
        archive: '封存',
        ignore: '略過 / 標記已讀',
        cleanup: '清除',
        junk: '垃圾郵件 / 篩選',
        grpRespond: '回應',
        reply: '回覆',
        replyAll: ['全部', '回覆'],
        forward: '轉寄',
        grpQuickSteps: '快速步驟',
        quickSteps: ['快速', '步驟'],
        grpMove: '移動',
        move: '移動',
        grpTags: '標記',
        unreadRead: ['未讀取/', '已讀取'],
        followUp: '後續追蹤',
        grpFind: '尋找',
        find: '尋找',
        grpSpeech: '語音',
        readAloud: ['大聲', '朗讀'],
        grpLanguage: '語言',
        translate: '翻譯',
        expandRibbon: '展開功能區',
        collapseRibbon: '摺疊功能區'
      },
      rail: {
        mail: '郵件',
        dm: '私訊',
        contacts: '連絡人',
        todo: '待辦（已標記旗標）',
        people: '連絡人',
        tasks: '工作（已標記旗標）',
        more: '更多應用程式'
      },
      railShort: {
        mail: '郵件',
        dm: '私訊',
        contacts: '聯絡人',
        todo: '待辦',
        more: '更多'
      },
      folders: {
        favorites: '我的最愛',
        inbox: '收件匣',
        for_you: '為你推薦',
        following: '追蹤中',
        liked: '已讚好',
        saved: '已儲存',
        dm: '私訊',
        attachments: '含附件',
        priority: '重要追蹤',
        trending: '熱門趨勢',
        suggested: '推薦追蹤',
        sent: '已傳送',
        drafts: '草稿',
        deleted: '已刪除',
        flagged: '已標記旗標',
        contacts: '聯絡人清單',
        expandPane: '展開資料夾窗格',
        collapsePane: '摺疊資料夾窗格'
      },
      list: {
        all: '全部',
        unread: '未讀取',
        focused: '焦點',
        other: '其他',
        modernFocused: '主要',
        modernOther: '其他',
        byDate: '依日期',
        byLikes: '依讚數',
        byReplies: '依回覆數',
        syncBtn: '傳送/接收',
        filterBtn: '篩選郵件',
        sortBtn: '排序方式',
        subpageHint: '目前位於單一討論串／子頁面',
        backInbox: '返回收件匣',
        loadMore: '載入更多郵件',
        syncingMore: '正在同步更多郵件…',
        returnInboxMore: '返回「收件匣」載入更多',
        emptyInitial: '正在從伺服器同步郵件中…',
        emptyFolder: '此資料夾目前沒有可顯示的項目。',
        emptySidebar: '尚未同步到項目，請返回收件匣並放寬視窗。',
        emptyContacts: '尚未同步到聯絡人。',
        emptyDm: '尚未同步到私人訊息清單。',
        loadingDm: '正在載入私人訊息…',
        dmHint: '請保持桌面視窗寬度，讓 Threads 載入左側對話清單。',
        refreshDm: '重新同步私訊',
        dmSub: '私人訊息',
        dmClick: '點擊檢視對話內容',
        msgsUnit: '封',
        following: '追蹤中'
      },
      buckets: { today: '今天', yesterday: '昨天', week: '本週', older: '更早' },
      reading: {
        toLabel: '收件者:',
        summarize: '摘要此電子郵件',
        likes: '讚數',
        replies: '回覆',
        reposts: '轉發',
        topic: '分類',
        openOriginalTab: '在新分頁開啟原文 ↗',
        openOriginal: '開啟原文 ↗',
        noText: '（此貼文無文字內容）',
        blockedMsg: (parts) => `已封鎖影像和指令碼（含 ${parts}，按空白鍵或點擊顯示）。`,
        shownMsg: (parts) => `已顯示附件內容（${parts}）。`,
        downloadPics: '顯示內容',
        hideContent: '隱藏內容',
        lightbox: '燈箱檢視',
        imgUnit: (n) => `${n} 張圖片`,
        vidUnit: (n) => `${n} 段影片`,
        extraMedia: '外部縮圖／回覆附件',
        viewReplies: (n) => `檢視回覆串${n ? ` (${n} 則)` : ''}`,
        hideReplies: (n) => `收合回覆串 (${n} 則)`,
        loadingReplies: '正在載入回覆串…',
        noReplies: '目前尚無可顯示的回覆內容。',
        loadingRepliesCard: '正在擷取郵件回覆串…',
        loadMoreReplies: '載入更多回覆',
        loadingMoreReplies: '載入中…',
        replyTo: '回覆',
        authorBadge: '作者',
        showSubReplies: '顯示回覆',
        forwardedFrom: '轉寄自',
        quotedFallback: '（引用內容）',
        repostedBy: (u) => `由 @${u} 轉發`,
        replyingTo: (u) => `回覆 @${u}`,
        originalPost: '原貼文',
        viewOriginalPost: '檢視原貼文',
        backToPreviousPost: '← 返回上一篇',
        repostFallback: '（轉發內容）',
        imgBadge: (i) => `圖片附件 #${i}（點擊顯示）`,
        vidBadge: (i) => `影片附件 #${i}（預設靜音）`,
        close: '關閉',
        minimizeCompose: '最小化',
        expandCompose: '展開',
        prevPost: '上一篇',
        nextPost: '下一篇',
        newMessage: '新郵件草稿',
        replyMessage: '回覆郵件',
        replyAction: '回覆',
        discard: '捨棄',
        sending: '傳送中…',
        attachImages: '附加圖片',
        removeImage: '移除圖片',
        saveDraft: '儲存草稿',
        toField: '收件者',
        ccField: '副本',
        subjField: '主旨',
        toPh: '輸入收件者信箱…',
        ccPh: '選填',
        subjPh: '新增主旨',
        composePh: '在此輸入郵件內容或工作筆記…',
        composeReplyPh: '在此輸入回覆內容…（Ctrl+Enter 傳送）',
        composeNewPh: '在此輸入新貼文內容…（Ctrl+Enter 傳送）',
        loadRelated: '載入相關郵件',
        viewSenderMsgs: '檢視此寄件者的郵件',
        addContact: '加入連絡人 (追蹤)',
        followingCheck: '追蹤中 ✓',
        trendingSender: '趨勢摘要通知',
        suggestedSub: (n) => `連絡人建議：${n}`,
        dmTitle: (n) => `私人訊息 — ${n}`,
        loadOlder: '載入較早訊息',
        dmLoadingOlder: '載入較早訊息中…',
        dmBeginningOfThread: '已達對話起點',
        sync: '同步',
        dmMediaBlocked: '已封鎖對話中的圖片與媒體（按空白鍵或點擊顯示）。',
        dmMediaShown: '已顯示對話中的圖片／影片附件。',
        showMedia: '顯示媒體',
        hideMedia: '隱藏媒體',
        dmLoading: '正在載入對話內容…',
        dmEmpty: '目前尚未載入到此對話的訊息。',
        defaultRecipient: '目前使用者',
        listSep: '、',
        you: '我',
        unsend: '收回',
        confirmUnsend: '確定收回？',
        sharedPost: '分享的貼文',
        dmReplyPh: '輸入回覆內容…（Enter 傳送，Shift+Enter 換行）',
        dmReplyTo: '回覆',
        dmCancelReply: '取消回覆',
        dmAttachImage: '附加圖片',
        send: '傳送',
        composeBtn: '撰寫',
        backToList: '返回列表',
        toggleStar: '加上星號／追蹤',
        markRead: '標示為已讀',
        selectToRead: '請選擇項目以進行閱讀',
        selectToReadSub: '尚未選取任何項目',
        markUnread: '標示為未讀',
        savePost: '儲存至 Threads',
        unsavePost: '取消儲存',
        flagPost: '加上後續追蹤旗標',
        forward: '轉寄',
        forwardTip: '透過私訊轉寄此貼文',
        shareMenuForward: '轉寄至私訊',
        shareMenuCopyLink: '複製貼文連結',
        clickToViewImg: '按一下檢視圖片（切換貼文時自動重新模糊）',
        clickToHideImg: '重新模糊',
        replySortBtn: '留言排序',
        replySortTop: '熱門（預設）',
        replySortRecent: '最新',
        replySortFailed: '切換留言排序失敗'
      },
      forward: {
        title: '轉寄貼文',
        toLabel: '收件者',
        searchPlaceholder: '搜尋聯絡人或對話…',
        notePlaceholder: '新增附言（選填）…',
        send: '轉寄',
        sending: '傳送中…',
        cancel: '取消',
        loadingContacts: '正在載入對話清單…',
        noContacts: '目前找不到私訊對話。',
        noMatches: '找不到符合的聯絡人。',
        selectAtLeastOne: '請至少選擇一位收件者。',
        sentOne: '已透過私訊轉寄貼文。',
        sentMany: '已轉寄貼文至 {n} 個對話。',
        partialFail: '成功 {ok} 筆，失敗 {fail} 筆。',
        failed: '轉寄貼文失敗。',
        hint: 'Ctrl+Enter 傳送 · Esc 取消'
      },
      status: {
        items: (n) => `項目: ${n}`,
        unread: (n) => `未讀取: ${n}`,
        upToDate: '所有資料夾均已更新。',
        updating: '正在更新此資料夾…',
        connected: '已連線至: 郵件伺服器',
        mediaUnlocked: '已暫時顯示媒體',
        mediaReblurred: '已重新模糊媒體'
      },
      menus: {
        syncAll: '傳送 / 接收所有資料夾',
        loadMore: '載入更多郵件',
        switchNative: '切換回原版 Threads 介面',
        optBlur: '預設模糊圖片與影片',
        optPeek: '滑鼠懸停微預覽圖片',
        optBlankStart: '啟動時保持閱讀窗空白',
        optBeta: '啟用 Beta 功能（私訊、發文、回覆、草稿）',
        optFolders: '顯示左側資料夾窗格',
        schemeLight: '外觀：淺色',
        schemeDark: '外觀：深色',
        newDraft: '開啟偽裝撰寫草稿（工作筆記）',
        nativeCompose: '切換至原版 Threads 發文',
        qsSync: '立即同步 / 載入更多貼文',
        qsBlur: '切換全部圖片模糊設定',
        qsDisable: '暫時關閉經典郵件模式',
        fAll: '全部郵件',
        fUnread: '僅顯示未讀取',
        fMedia: '僅顯示含附件 (圖片/影片)',
        sDate: '依原始時間順序',
        sLikes: '依熱門度 (讚數)',
        sReplies: '依討論度 (回覆數)',
        themeClassic: '主題：經典郵件',
        themeModern: '主題：現代收件匣',
        shortcuts: '鍵盤快速鍵說明'
      },
      modal: {
        prev: '← 上一張',
        next: '下一張 →',
        closeEsc: '關閉 (Esc)',
        helpTitle: '鍵盤快速鍵與操作說明',
        kNav: '上一篇 / 下一篇（支援列表與閱讀頁）',
        kSearch: '聚焦搜尋欄',
        kRefresh: '重新整理目前列表',
        kEsc: '清空搜尋／關閉撰寫視窗／返回列表',
        kSpace: '顯示或隱藏目前郵件的圖片與影片',
        kLight: '燈箱內切換上下張圖片',
        kToggle: '全站開關經典郵件模式',
        kReply: '回覆目前選取的郵件',
        kNew: '撰寫新貼文',
        gotIt: '知道了'
      },
      toasts: {
        synced: '已同步最新郵件',
        refreshing: '正在重新整理列表...',
        refreshedCount: '已載入 {n} 則新貼文',
        refreshedUpToDate: '目前已是最新內容',
        refreshFailed: '重新整理失敗，請稍後再試',
        markedRead: '已標記為已讀取',
        markedUnread: '已標記為未讀取',
        allRead: '已將目前清單全部標記為已讀取',
        deleted: '已移至「已刪除的項目」',
        restored: '已還原至收件匣',
        flagged: '已加上後續追蹤旗標',
        unflagged: '已取消旗標',
        liked: '已同步讚狀態至 Threads',
        likeFail: '請確認已在 Threads 登入後再互動',
        sessionExpired: 'Threads 登入狀態已過期，請按 F5 重新整理分頁',
        reposted: '已觸發 Threads 轉發',
        repostFail: '請先開啟原始貼文或登入 Threads',
        saved: '已儲存至 Threads 收藏',
        unsaved: '已從 Threads 收藏移除',
        saveFail: '無法更新收藏狀態，請確認已登入或按 F5 重新整理',
        copied: '已複製貼文連結',
        draftSaved: '已將草稿儲存至「草稿」資料夾',
        replySent: '已發佈回覆至 Threads',
        replyFail: '無法發佈回覆，請重新同步或按 Alt+Shift+O',
        postSent: '已發佈新貼文至 Threads',
        postFail: '無法發佈貼文，請重新同步或按 Alt+Shift+O',
        composeEmpty: '請先輸入內容或附加圖片再傳送',
        maxImages: '最多可附加 10 張圖片',
        selectPostFirst: '請先選取要回覆的郵件',
        loadingOlder: '正在載入較早訊息…',
        dmSent: '已傳送私人訊息',
        dmSendFail: '找不到原始回覆輸入框，請重新同步或按 Alt+Shift+O',
        dmOlderSyncFail: '無法同步原對話以載入較早訊息 — 請按「同步」或 Alt+Shift+O',
        dmReplyNoTarget: '找不到可回覆的原始訊息',
        dmAttachFail: '無法將圖片附加至原生輸入框',
        dmWrongThread: '對話已切換，訊息未送出',
        dmMaxImages: '最多可附加 10 張圖片',
        unsending: '正在收回訊息…',
        unsent: '已收回訊息',
        unsendFail: '無法收回此訊息，請重新同步或按 Alt+Shift+O',
        loadingHome: '正在返回收件匣…',
        loadingReplies: '正在載入更多回覆…',
        videoMissing: '原始影片已不在目前頁面，請點擊原文觀看',
        videoNoCapture: '瀏覽器不支援串流鏡像播放'
      },
      feedback: {
        sending: '傳送中…',
        sent: '已傳送 ✓',
        syncing: '同步中…',
        synced: '已同步 ✓',
        copied: '已複製 ✓',
        markedUnread: '已標示未讀 ✓',
        markedRead: '已標示已讀 ✓',
        liked: '已讚好 ✓',
        reposted: '已轉發 ✓',
        saved: '已儲存 ✓',
        unsaved: '已取消儲存 ✓',
        flagged: '已加上旗標 ✓',
        unflagged: '已取消旗標 ✓',
        reblurred: '已隱藏 ✓',
        revealed: '已顯示 ✓',
        loadingReplies: '載入回覆中…'
      },
      update: {
        availableBanner: '擴充功能 v{ver} 已就緒，套用後即可使用最新功能。',
        applyBtn: '立即套用',
        applyingBtn: '套用中…',
        badgeShort: '可更新',
        staleBanner: '擴充功能已更新，請重新整理此分頁以套用新版並恢復完整功能。',
        refreshTabBtn: '重新整理分頁',
        dismissTitle: '暫時關閉',
        applyFailed: '無法自動套用更新，請稍後重開瀏覽器或手動更新。',
        popupTitle: '有新版本可套用',
        popupApplied: '已套用更新，請重新整理已開啟的分頁。'
      },
      dm: {
        reactBtn: '加上表情反應',
        reactRemove: '取消表情反應',
        reactFail: '無法更新表情反應，請稍後再試',
        copyText: '複製文字',
        copied: '已複製訊息文字',
        copyFail: '無法複製訊息文字'
      }
    }
  };

  TCO.I18N.register = (ns, dictByLang) => {
    if (!ns || !dictByLang || typeof dictByLang !== 'object') return;
    for (const [lang, entries] of Object.entries(dictByLang)) {
      if (!entries || typeof entries !== 'object') continue;
      if (!TCO.I18N[lang]) TCO.I18N[lang] = {};
      const existing = TCO.I18N[lang][ns];
      TCO.I18N[lang][ns] = existing && typeof existing === 'object'
        ? { ...existing, ...entries }
        : { ...entries };
    }
  };
})();
