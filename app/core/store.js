(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = ['for_you', 'following', 'liked', 'saved'];
  const SLICE_NAMES = ['feed', 'reading', 'chrome', 'dm', 'contacts'];
  const MAX_KNOWN_REPLY_IDS = 2000;
  const MAX_KNOWN_POST_IDS = 2000;
  const MAX_POSTS_CACHE = 600;
  const MAX_DM_MESSAGES_CACHE = 1000;
  const MAX_PROTECTED_FEED_HEAD = 80;
  const MAX_PROTECTED_DM_TAIL = 30;
  const MAX_READ_IDS = 500;
  const MAX_READING_HISTORY = 20;
  const MAX_EARLY_OPS = 100;
  const READ_IDS_STORAGE_KEY = 'tco-read-post-ids';

  const CANONICAL_FEED_KEYS = new Set(['for_you', 'following', 'liked', 'saved', 'search', 'profile']);

  function normalizeFeedKey(key) {
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  function feedKeyToBucket(key) {
    return normalizeFeedKey(key);
  }

  function extractCanonicalPk(postOrId) {
    if (!postOrId) return '';
    if (typeof postOrId === 'object') {
      const pkRaw = String(postOrId.pk || '').trim();
      if (/^\d+(?:_\d+)?$/.test(pkRaw)) return pkRaw.split('_')[0];
      const idRaw = String(postOrId.id || '').trim();
      if (/^\d+(?:_\d+)?$/.test(idRaw)) return idRaw.split('_')[0];
      return '';
    }
    const raw = String(postOrId).trim();
    return /^\d+(?:_\d+)?$/.test(raw) ? raw.split('_')[0] : '';
  }

  function canUseRaf() {
    return (
      typeof requestAnimationFrame === 'function' &&
      typeof cancelAnimationFrame === 'function' &&
      !/node-verify/i.test(String(typeof navigator !== 'undefined' ? navigator.userAgent : ''))
    );
  }

  let activeStore = null;
  const earlyRelayOps = [];

  function queueEarlyOp(type, args) {
    earlyRelayOps.push({ type, args });
    if (earlyRelayOps.length > MAX_EARLY_OPS) {
      earlyRelayOps.shift();
    }
  }

  function loadPersistedReadIds() {
    try {
      const raw = localStorage.getItem(READ_IDS_STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((v) => typeof v === 'string' && v).slice(-MAX_READ_IDS) : [];
    } catch (_) {
      return [];
    }
  }

  function savePersistedReadIds(set) {
    try {
      localStorage.setItem(READ_IDS_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-MAX_READ_IDS)));
    } catch (_) {}
  }

  const isFallbackThreadName = (s) => !s || /^Thread\s+\S{1,8}$/i.test(String(s).trim());

  function compareDmThreads(a, b) {
    return (Number(b?.lastActivityAt || 0) - Number(a?.lastActivityAt || 0)) || String(a?.id || '').localeCompare(String(b?.id || ''));
  }

  function compareDmMessages(a, b) {
    return (Number(a?.timestamp || 0) - Number(b?.timestamp || 0)) || String(a?.id || '').localeCompare(String(b?.id || ''));
  }

  function dmThreadChanged(prev, next) {
    if (!prev || !next) return true;
    return (
      prev.name !== next.name ||
      prev.partnerUsername !== next.partnerUsername ||
      prev.preview !== next.preview ||
      prev.timeLabel !== next.timeLabel ||
      Boolean(prev.unread) !== Boolean(next.unread) ||
      Boolean(prev.isActive) !== Boolean(next.isActive) ||
      prev.avatarUrl !== next.avatarUrl ||
      Number(prev.lastActivityAt || 0) !== Number(next.lastActivityAt || 0)
    );
  }

  function dmMessageChanged(prev, next) {
    if (!prev || !next) return true;
    if (prev.id !== next.id || Number(prev.timestamp || 0) !== Number(next.timestamp || 0)) return true;
    if (TCO.Schema?.dmMessageSignature) {
      return TCO.Schema.dmMessageSignature(prev) !== TCO.Schema.dmMessageSignature(next);
    }
    return prev.text !== next.text || Boolean(prev.isSelf) !== Boolean(next.isSelf);
  }

  function mergeMediaKeepingLiveKeys(prev, incoming) {
    const prevMedia = prev?.content?.media || [];
    const nextMedia = incoming?.content?.media || [];
    if (!prevMedia.some((m) => m?.liveKey)) return incoming;
    if (!nextMedia.length || nextMedia.some((m) => m?.liveKey)) {
      return TCO.Schema?.preserveVideoPosters ? TCO.Schema.preserveVideoPosters(prev, incoming) : incoming;
    }
    const mergedMedia = nextMedia.map((m, idx) => {
      const p = prevMedia[idx];
      if (p?.liveKey && m?.type === 'video') {
        return { ...m, liveKey: p.liveKey, poster: m.poster || p.poster || '' };
      }
      return m;
    });
    const out = {
      ...incoming,
      content: {
        ...incoming.content,
        media: mergedMedia
      }
    };
    return TCO.Schema?.preserveVideoPosters ? TCO.Schema.preserveVideoPosters(prev, out) : out;
  }

  class Store {
    constructor(config = {}) {
      this.config = { ...TCO.DEFAULT_CONFIG, ...(config || {}) };

      this.readIds = new Set(loadPersistedReadIds());
      this.readPostIds = this.readIds;
      this.unlockedMediaKeys = new Set();
      this.unlikedPostIds = new Set();
      this.unsavedPostIds = new Set();
      this.refreshingFeed = false;

      this.entities = {
        users: Object.create(null),
        posts: Object.create(null),
        dmThreads: Object.create(null),
        dmMessages: Object.create(null)
      };
      this.collections = {
        feedIds: [],
        feedsByKey: {
          for_you: [],
          following: [],
          liked: [],
          saved: [],
          search: [],
          profile: []
        },
        feedPageInfoByKey: Object.create(null),
        repliesByPostId: Object.create(null),
        ancestorsByPostId: Object.create(null),
        replyPageInfoByPostId: Object.create(null),
        dmThreadIds: [],
        dmMessageIdsByThreadId: Object.create(null),
        dmPageInfoByThreadId: Object.create(null)
      };
      this.feedPageInfoByKey = new Map();
      this._postOrder = new Set();
      this._postIdByPk = new Map();
      this._idAliasToCanonical = new Map();
      this._dmMsgOrder = new Set();
      this.pending = {
        likes: Object.create(null),
        reposts: Object.create(null),
        saves: Object.create(null),
        replies: Object.create(null)
      };
      this.ui = {
        selectedId: null,
        hasUserSelectedPost: false,
        loadingReplyId: null,
        loadingReplyStartedAt: 0,
        readingOverlay: null,
        activeFolder: 'for_you',
        activeFeedKey: 'for_you',
        readPostIds: this.readIds,
        unlockedMediaKeys: this.unlockedMediaKeys
      };

      this._sliceRevs = { feed: 0, reading: 0, chrome: 0, dm: 0, contacts: 0 };
      this._sliceListeners = {
        feed: new Set(),
        reading: new Set(),
        chrome: new Set(),
        dm: new Set(),
        contacts: new Set()
      };
      this._listenerLastRev = new WeakMap();
      this._listeners = new Set();
      this._pendingSlices = new Set();
      this._rafFlushId = null;

      this.rail = 'mail';
      this.composeMode = 'new';
      this.composeTargetId = null;
      this.composeSending = false;
      this.composeDraftByKey = new Map();
      this.inboxTab = 'focused';
      this.activeRibbonTab = 'home';
      this.folderCollapsed = false;
      this.ribbonCollapsed = false;
      this.collapsedSections = new Set();
      this.navGen = 0;

      this.activeFeedKind = 'for_you';
      this.feeds = {
        for_you: [],
        following: [],
        liked: [],
        saved: []
      };
      this.postsById = new Map();

      this.knownPostIds = new Set();
      this.flaggedIds = new Set();
      this.deletedIds = new Set();
      this.sentIds = new Set();
      this.revealedIds = new Set();
      this.summaryIds = new Set();
      this.repliesOpenIds = new Set();
      this.repliesById = new Map();
      this.knownReplyIds = new Set();
      this.knownReplyPks = new Set();

      this.detailPost = null;
      this.detailReplies = [];

      this.searchQuery = '';
      this.sortOrder = 'default';
      this.replySortByPostId = new Map();
      this.replySortLoadingId = null;
      this.replyCacheByPostAndSort = new Map();
      this.unreadOnly = false;
      this.filterMode = 'all';
      this.authorScope = '';
      this.topicScope = null;

      this.sidebarTrending = [];
      this.sidebarSuggested = [];
      this.selectedSidebarId = null;

      this.dmThreads = [];
      this.dmActiveThreadId = null;
      this.dmPartner = null;
      this.dmMessages = [];
      this.dmHistoryByThread = new Map();
      this.dmChat = null;
      this.dmHasMore = false;
      this.dmOlderWindowUntil = 0;
      this.dmLoadingOlder = false;
      this.dmSending = false;
      this.dmUnsendingId = null;
      this.dmDraftByThread = new Map();
      this._dmDeletedUntil = new Map();
      this.dmLastMsgCount = 0;
      this.dmBusy = false;

      this.selectedContactHandle = null;

      this.loadingMore = false;
      this.openedDetailFromFeed = false;
      this.lastPageType = '';
      this.readingHistory = [];

      activeStore = this;
      while (earlyRelayOps.length) {
        const op = earlyRelayOps.shift();
        if (op && typeof this[op.type] === 'function') {
          try {
            this[op.type](...op.args);
          } catch (_) {}
        }
      }
    }

    get selectedId() { return this.ui.selectedId; }
    set selectedId(v) { this.ui.selectedId = v || null; }

    get hasUserSelectedPost() { return this.ui.hasUserSelectedPost; }
    set hasUserSelectedPost(v) { this.ui.hasUserSelectedPost = Boolean(v); }

    get loadingReplyId() { return this.ui.loadingReplyId; }
    set loadingReplyId(v) { this.ui.loadingReplyId = v || null; }

    get loadingReplyStartedAt() { return this.ui.loadingReplyStartedAt; }
    set loadingReplyStartedAt(v) { this.ui.loadingReplyStartedAt = Number(v) || 0; }

    get readingOverlay() { return this.ui.readingOverlay; }
    set readingOverlay(v) { this.ui.readingOverlay = v || null; }

    get folder() { return this.ui.activeFolder; }
    set folder(v) { this.ui.activeFolder = v || 'for_you'; }

    getActiveFeedKey() {
      return normalizeFeedKey(this.ui.activeFeedKey || this.activeFeedKind || 'for_you');
    }

    setActiveFeedKey(feedKey, { silent = false } = {}) {
      const prevKey = this.getActiveFeedKey();
      const nextKey = normalizeFeedKey(feedKey);
      if (!Array.isArray(this.collections.feedsByKey[nextKey])) {
        this.collections.feedsByKey[nextKey] = [];
      }
      this.ui.activeFeedKey = nextKey;
      this.activeFeedKind = nextKey;
      if (prevKey !== nextKey) {
        this.readingHistory = [];
      }
      const nextIds = this.collections.feedsByKey[nextKey];
      this.collections.feedIds = nextIds.slice();
      if (this.ui.selectedId && !nextIds.includes(this.ui.selectedId)) {
        this.ui.selectedId = null;
        this.ui.hasUserSelectedPost = false;
        this.readingHistory = [];
        this.detailPost = null;
        this.detailReplies = [];
      }
      if (!silent) {
        this.notifySlices(['feed', 'reading'], { immediate: true });
      }
      return nextKey;
    }

    pushReadingPost(targetPostId) {
      const nextId = String(targetPostId || '').trim();
      if (!nextId) return false;
      const curId = this.ui.selectedId ? String(this.ui.selectedId) : '';
      if (curId === nextId) return false;
      if (curId && this.readingHistory[this.readingHistory.length - 1] !== curId) {
        this.readingHistory.push(curId);
        while (this.readingHistory.length > MAX_READING_HISTORY) {
          this.readingHistory.shift();
        }
      }
      this.ui.selectedId = nextId;
      this.ui.hasUserSelectedPost = true;
      this.ui.readingOverlay = null;
      this.notifySlices(['reading', 'chrome']);
      return true;
    }

    popReadingPost() {
      if (!this.readingHistory.length) return null;
      const prevId = this.readingHistory.pop();
      this.ui.selectedId = prevId || null;
      this.ui.hasUserSelectedPost = Boolean(prevId);
      this.ui.readingOverlay = null;
      this.notifySlices(['reading', 'chrome']);
      return prevId || null;
    }

    clearReadingHistory() {
      this.readingHistory = [];
    }

    applyConfig(patch) {
      this.config = { ...this.config, ...(patch || {}) };
    }

    lang() {
      return this.config.uiLang === 'zh-Hant' ? 'zh-Hant' : 'en';
    }

    t() {
      return TCO.I18N[this.lang()] || TCO.I18N.en;
    }

    nextNavGen() {
      this.navGen += 1;
      return this.navGen;
    }

    getSliceRevision(slice) {
      return this._sliceRevs[slice] || 0;
    }

    flushPendingSlices() {
      this._rafFlushId = null;
      if (!this._pendingSlices.size) return;
      const unique = Array.from(this._pendingSlices);
      this._pendingSlices.clear();
      for (const s of unique) {
        this._sliceRevs[s] = (this._sliceRevs[s] || 0) + 1;
      }
      for (const s of unique) {
        const rev = this._sliceRevs[s];
        const subs = this._sliceListeners[s];
        if (!subs) continue;
        for (const fn of subs) {
          if (this._listenerLastRev.get(fn) === rev) continue;
          this._listenerLastRev.set(fn, rev);
          try {
            fn(this, s, rev);
          } catch (_) {}
        }
      }
    }

    notifySlices(slices, { immediate = false } = {}) {
      const list = Array.isArray(slices) ? slices : [slices];
      let added = false;
      for (const s of list) {
        if (SLICE_NAMES.includes(s)) {
          this._pendingSlices.add(s);
          added = true;
        }
      }
      if (!added) return;
      if (immediate || !canUseRaf()) {
        if (this._rafFlushId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this._rafFlushId);
          this._rafFlushId = null;
        }
        this.flushPendingSlices();
        return;
      }
      if (this._rafFlushId === null) {
        this._rafFlushId = requestAnimationFrame(() => this.flushPendingSlices());
      }
    }

    applyPendingLikeToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.likes[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.likes[post.id];
        return post;
      }
      if (
        post.viewerState?.isLiked === lock.liked &&
        post.metrics?.likes === lock.likes &&
        post.metrics?.likesLabel === lock.likesLabel
      ) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isLiked: lock.liked
        },
        metrics: {
          ...post.metrics,
          likes: lock.likes,
          likesLabel: lock.likesLabel
        }
      };
    }

    applyPendingRepostToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.reposts[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.reposts[post.id];
        return post;
      }
      if (
        Boolean(post.viewerState?.isReposted) === lock.reposted &&
        post.metrics?.reposts === lock.reposts &&
        post.metrics?.repostsLabel === lock.repostsLabel
      ) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isReposted: lock.reposted
        },
        metrics: {
          ...post.metrics,
          reposts: lock.reposts,
          repostsLabel: lock.repostsLabel
        }
      };
    }

    applyPendingSaveToPost(post) {
      if (!post?.id) return post;
      const lock = this.pending.saves[post.id];
      if (!lock) return post;
      if (lock.expiresAt <= Date.now()) {
        delete this.pending.saves[post.id];
        return post;
      }
      if (Boolean(post.viewerState?.isSaved) === lock.isSaved) {
        return post;
      }
      return {
        ...post,
        viewerState: {
          ...post.viewerState,
          isSaved: lock.isSaved
        }
      };
    }

    resolvePost(idOrPost) {
      const raw = typeof idOrPost === 'string'
        ? (this.entities.posts[idOrPost] || this.postsById.get(idOrPost) || (this.detailPost?.id === idOrPost ? this.detailPost : null))
        : idOrPost;
      if (!raw || !raw.id) return null;
      let post = this.entities.posts[raw.id] || raw;
      const uname = post.author?.username;
      const user = uname ? this.entities.users[uname] : null;
      if (user && user.avatarUrl && !post.author?.avatarUrl) {
        post = {
          ...post,
          author: {
            ...post.author,
            avatarUrl: user.avatarUrl
          }
        };
      }
      const qid = post.quotedPostId || post.content?.quotedPostId || '';
      if (qid && qid !== post.id && this.entities.posts[qid]) {
        let qPost = this.entities.posts[qid];
        const qUser = qPost.author?.username ? this.entities.users[qPost.author.username] : null;
        if (qUser && qUser.avatarUrl && !qPost.author?.avatarUrl) {
          qPost = { ...qPost, author: { ...qPost.author, avatarUrl: qUser.avatarUrl } };
        }
        if (!post.content?.quotedPost || post.content.quotedPost !== qPost) {
          post = {
            ...post,
            quotedPostId: qid,
            content: {
              ...post.content,
              quotedPostId: qid,
              quotedPost: qPost
            }
          };
        }
      }
      const rid = post.repostedPostId || post.content?.repostedPostId || '';
      if (rid && rid !== post.id && this.entities.posts[rid]) {
        let rPost = this.entities.posts[rid];
        const rUser = rPost.author?.username ? this.entities.users[rPost.author.username] : null;
        if (rUser && rUser.avatarUrl && !rPost.author?.avatarUrl) {
          rPost = { ...rPost, author: { ...rPost.author, avatarUrl: rUser.avatarUrl } };
        }
        if (!post.content?.repostedPost || post.content.repostedPost !== rPost) {
          post = {
            ...post,
            repostedPostId: rid,
            hasMedia: Boolean(post.hasMedia || rPost.hasMedia),
            content: {
              ...post.content,
              repostedPostId: rid,
              repostedPost: rPost
            }
          };
        }
      }
      return this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(post)));
    }

    upsertEntities({ users, posts } = {}, { silent = false } = {}) {
      let changed = false;
      let readingChanged = false;
      let usersChanged = false;

      const touchPostOrder = (postId) => {
        if (!postId) return;
        if (this._postOrder.has(postId)) this._postOrder.delete(postId);
        this._postOrder.add(postId);
      };

      const recordAlias = (rawAliasId, canonicalId) => {
        if (!rawAliasId || !canonicalId || rawAliasId === canonicalId) return;
        if (this._idAliasToCanonical.has(rawAliasId)) this._idAliasToCanonical.delete(rawAliasId);
        this._idAliasToCanonical.set(rawAliasId, canonicalId);
        if (this._idAliasToCanonical.size > MAX_KNOWN_POST_IDS) {
          const oldest = this._idAliasToCanonical.keys().next();
          if (!oldest.done) this._idAliasToCanonical.delete(oldest.value);
        }
      };

      const userList = Array.isArray(users) ? users : Object.values(users || {});
      for (const u of userList) {
        if (!u || !u.username) continue;
        const uname = String(u.username).trim();
        if (!uname) continue;
        const prevUser = this.entities.users[uname];
        const nextUser = TCO.Schema?.createUserRecord
          ? TCO.Schema.createUserRecord({ ...(prevUser || {}), ...u, username: uname, avatarUrl: u.avatarUrl || prevUser?.avatarUrl || '', fullName: u.fullName || prevUser?.fullName || '' })
          : { ...(prevUser || {}), ...u, username: uname };
        if (!prevUser || prevUser.avatarUrl !== nextUser.avatarUrl || prevUser.fullName !== nextUser.fullName) {
          this.entities.users[uname] = nextUser;
          usersChanged = true;
        }
      }

      const postList = Array.isArray(posts) ? posts : Object.values(posts || {});
      const activeReplies = this.ui.selectedId ? (this.collections.repliesByPostId[this.ui.selectedId] || []) : [];
      const activeReplySet = new Set(activeReplies);

      for (const rawPost of postList) {
        if (!rawPost || !rawPost.id) continue;
        const rawId = String(rawPost.id);
        const incomingPk = extractCanonicalPk(rawPost);
        let id = rawId;
        const mappedAlias = this._idAliasToCanonical.get(rawId);
        if (mappedAlias && (this.entities.posts[mappedAlias] || this.postsById.has(mappedAlias))) {
          id = mappedAlias;
        } else if (incomingPk) {
          const mappedPk = this._postIdByPk.get(incomingPk);
          if (mappedPk && (this.entities.posts[mappedPk] || this.postsById.has(mappedPk))) {
            id = mappedPk;
          }
        }
        const isAliasMerge = id !== rawId;
        if (isAliasMerge) {
          recordAlias(rawId, id);
        }
        const normalizedIncoming = isAliasMerge
          ? { ...rawPost, id, pk: incomingPk || rawPost.pk || '' }
          : (incomingPk && !rawPost.pk ? { ...rawPost, pk: incomingPk } : rawPost);

        this.knownPostIds.add(id);
        if (this.knownPostIds.size > MAX_KNOWN_POST_IDS) {
          const oldest = this.knownPostIds.values().next();
          if (!oldest.done) this.knownPostIds.delete(oldest.value);
        }

        if (normalizedIncoming.author?.username) {
          const uname = normalizedIncoming.author.username;
          const prevUser = this.entities.users[uname];
          if (!prevUser || (normalizedIncoming.author.avatarUrl && !prevUser.avatarUrl)) {
            this.entities.users[uname] = TCO.Schema?.createUserRecord
              ? TCO.Schema.createUserRecord({ ...(prevUser || {}), ...normalizedIncoming.author })
              : { ...(prevUser || {}), ...normalizedIncoming.author };
            usersChanged = true;
          }
        }

        const upsertEmbedded = (ep) => {
          if (!ep || !ep.id || ep.id === id) return;
          if (ep.author?.username) {
            const eUname = ep.author.username;
            const prevEUser = this.entities.users[eUname];
            if (!prevEUser || (ep.author.avatarUrl && !prevEUser.avatarUrl)) {
              this.entities.users[eUname] = TCO.Schema?.createUserRecord
                ? TCO.Schema.createUserRecord({ ...(prevEUser || {}), ...ep.author })
                : { ...(prevEUser || {}), ...ep.author };
              usersChanged = true;
            }
          }
          const prevE = this.entities.posts[ep.id] || null;
          let mergedE = prevE ? mergeMediaKeepingLiveKeys(prevE, ep) : ep;
          if (prevE && !mergedE.pk && prevE.pk) {
            mergedE = { ...mergedE, pk: prevE.pk };
          }
          if (prevE && prevE.timestamp > 0 && (!mergedE.timestamp || mergedE.timestamp <= 0)) {
            mergedE = { ...mergedE, timestamp: prevE.timestamp, rawTime: mergedE.rawTime || prevE.rawTime };
          }
          const storedE = this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(mergedE)));
          this.entities.posts[ep.id] = storedE;
          this._indexPostPk(ep.id, storedE);
          touchPostOrder(ep.id);
        };

        const qp = normalizedIncoming.content?.quotedPost;
        upsertEmbedded(qp);
        const rp = normalizedIncoming.content?.repostedPost;
        upsertEmbedded(rp);

        const prev = this.entities.posts[id] || this.postsById.get(id) || null;
        let merged = prev ? mergeMediaKeepingLiveKeys(prev, normalizedIncoming) : normalizedIncoming;
        if (incomingPk && !merged.pk) {
          merged = { ...merged, pk: incomingPk };
        }
        if (prev && !merged.pk && prev.pk) {
          merged = { ...merged, pk: prev.pk };
        }
        if (prev && prev.url && prev.url.includes('/post/') && (!merged.url || !String(merged.url).includes('/post/'))) {
          merged = { ...merged, url: prev.url };
        }
        if (qp && qp.id && !merged.quotedPostId) {
          merged = {
            ...merged,
            quotedPostId: qp.id,
            content: { ...merged.content, quotedPostId: qp.id }
          };
        }
        if (rp && rp.id && !merged.repostedPostId) {
          merged = {
            ...merged,
            repostedPostId: rp.id,
            content: { ...merged.content, repostedPostId: rp.id }
          };
        }
        if (prev && prev.repostedPostId && !merged.repostedPostId) {
          merged = {
            ...merged,
            repostedPostId: prev.repostedPostId,
            repostedBy: merged.repostedBy || prev.repostedBy || '',
            content: {
              ...merged.content,
              repostedPostId: prev.repostedPostId,
              repostedBy: merged.content?.repostedBy || prev.repostedBy || '',
              repostedPost: merged.content?.repostedPost || prev.content?.repostedPost || null
            }
          };
        }
        if (prev && (prev.replyToAuthor || prev.replyToPostId) && (!merged.replyToAuthor || !merged.replyToPostId)) {
          const nextReplyAuthor = merged.replyToAuthor || prev.replyToAuthor || '';
          const nextReplyId = merged.replyToPostId || prev.replyToPostId || '';
          merged = {
            ...merged,
            replyToAuthor: nextReplyAuthor,
            replyToPostId: nextReplyId,
            thread: {
              ...merged.thread,
              replyToAuthor: nextReplyAuthor,
              replyToPostId: nextReplyId
            }
          };
        }
        if (prev?.thread) {
          const prevDepth = Number(prev.thread.depth ?? prev.depth ?? 0) || 0;
          const mergedDepth = Number(merged.thread?.depth ?? merged.depth ?? 0) || 0;
          const prevHasHierarchy = Boolean(
            prevDepth > 0 ||
            prev.thread.parentReplyId ||
            prev.thread.replyGroupId ||
            prev.thread.isSelfThread ||
            prev.thread.replyToUsername ||
            prev.thread.isOp
          );
          if (prevHasHierarchy && mergedDepth === 0 && !merged.thread?.parentReplyId) {
            const threadPatch = {
              depth: mergedDepth > 0 ? mergedDepth : prevDepth,
              parentReplyId: merged.thread?.parentReplyId || prev.thread.parentReplyId || null,
              replyGroupId: merged.thread?.replyGroupId || prev.thread.replyGroupId || null,
              parentAuthor: merged.thread?.parentAuthor || prev.thread.parentAuthor || '',
              replyToUsername: merged.thread?.replyToUsername || prev.thread.replyToUsername || '',
              isSelfThread: Boolean(merged.thread?.isSelfThread || prev.thread.isSelfThread),
              isOp: Boolean(merged.thread?.isOp || prev.thread.isOp)
            };
            merged = TCO.Schema?.withThreadMeta
              ? TCO.Schema.withThreadMeta(merged, threadPatch)
              : {
                  ...merged,
                  depth: threadPatch.depth,
                  parentReplyId: threadPatch.parentReplyId,
                  replyGroupId: threadPatch.replyGroupId,
                  isSelfThread: threadPatch.isSelfThread,
                  replyToUsername: threadPatch.replyToUsername,
                  thread: { ...(merged.thread || {}), ...threadPatch }
                };
          }
        }
        if (prev && prev.timestamp > 0 && (!merged.timestamp || merged.timestamp <= 0)) {
          merged = {
            ...merged,
            timestamp: prev.timestamp,
            rawTime: merged.rawTime || prev.rawTime
          };
        }
        const prevInline = Array.isArray(prev?.content?.inlineSegments) ? prev.content.inlineSegments : [];
        const mergedInline = Array.isArray(merged.content?.inlineSegments) ? merged.content.inlineSegments : [];
        const prevHasStickers = prevInline.some((s) => s && s.type === 'sticker');
        const mergedHasStickers = mergedInline.some((s) => s && s.type === 'sticker');
        if (prev && !merged.content?.text && prev.content?.text && !mergedHasStickers) {
          merged = {
            ...merged,
            content: { ...merged.content, text: prev.content.text }
          };
        }
        if (prev && prevHasStickers && !mergedHasStickers) {
          const incomingTxt = String(merged.content?.text || '');
          const canPreserveInline = !incomingTxt || incomingTxt === String(prev.content?.text || '') || /^[\u2591-\u2593\u25A1\s]+$/.test(incomingTxt);
          if (canPreserveInline) {
            merged = {
              ...merged,
              hasMedia: true,
              content: {
                ...merged.content,
                text: String(prev.content?.text || ''),
                inlineSegments: prevInline
              }
            };
          }
        }
        if (prev && !merged.author?.avatarUrl && prev.author?.avatarUrl) {
          merged = {
            ...merged,
            author: { ...merged.author, avatarUrl: prev.author.avatarUrl }
          };
        }
        if (prev && prev.viewerState?.isReposted !== undefined && merged.viewerState?.isReposted === undefined) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isReposted: prev.viewerState.isReposted }
          };
        }
        if (
          prev &&
          prev.viewerState?.isSaved === true &&
          !merged.viewerState?.isSaved &&
          !this.pending.saves[id] &&
          !this.unsavedPostIds.has(id) &&
          Array.isArray(this.collections.feedsByKey.saved) &&
          this.collections.feedsByKey.saved.includes(id)
        ) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isSaved: true }
          };
        }
        if (this.unlikedPostIds.has(id) && !this.pending.likes[id]) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isLiked: false }
          };
        }
        if (this.unsavedPostIds.has(id) && !this.pending.saves[id]) {
          merged = {
            ...merged,
            viewerState: { ...merged.viewerState, isSaved: false }
          };
        }
        merged = this.applyPendingSaveToPost(this.applyPendingRepostToPost(this.applyPendingLikeToPost(merged)));
        touchPostOrder(id);

        const isChanged = !prev ||
          (TCO.Schema?.hasPostChanged ? TCO.Schema.hasPostChanged(prev, merged) : prev !== merged) ||
          Boolean(prev.viewerState?.isReposted) !== Boolean(merged.viewerState?.isReposted) ||
          Boolean(prev.viewerState?.isSaved) !== Boolean(merged.viewerState?.isSaved);
        if (!prev || isChanged) {
          this.entities.posts[id] = merged;
          this._indexPostPk(id, merged);
          if (!this.isKnownReply(id, merged)) {
            this.postsById.set(id, merged);
            if (isChanged) changed = true;
          }
          if (this.ui.selectedId === id || activeReplySet.has(id)) {
            readingChanged = true;
          }
          if (this.detailPost?.id === id) {
            this.detailPost = merged;
          }
        } else {
          this._indexPostPk(id, merged);
        }
      }

      const slices = [];
      if (changed) slices.push('feed');
      if (readingChanged) slices.push('reading');
      if (usersChanged || changed) slices.push('contacts');
      if (!silent && slices.length) this.notifySlices(slices);

      return { changed, readingChanged, usersChanged };
    }

    upsertDmData({ threads, messagesByThreadId, activeThreadId, preferPrepend = false, silent = false } = {}) {
      let changed = false;
      const curActiveTid = activeThreadId ? String(activeThreadId) : String(this.dmActiveThreadId || '');
      const inDmView = TCO.Nav?.getActiveViewId?.(this) === 'dm';
      const isReadingThread = (tid) => Boolean(tid && inDmView && curActiveTid && String(tid) === curActiveTid);
      const prevActivityByTid = new Map();
      for (const [tid, t] of Object.entries(this.entities.dmThreads || {})) {
        if (t) prevActivityByTid.set(tid, Number(t.lastActivityAt || 0));
      }

      if (threads !== undefined && threads !== null) {
        const rawList = Array.isArray(threads) ? threads : Object.values(threads || {});
        const nextIds = [];
        const seenIds = new Set();

        for (const rawThread of rawList) {
          if (!rawThread || !rawThread.id) continue;
          const hasExplicitUnread = typeof rawThread.unread === 'boolean';
          const norm = TCO.Schema?.createDmThread ? TCO.Schema.createDmThread(rawThread) : { ...rawThread, id: String(rawThread.id) };
          if (!norm.id || seenIds.has(norm.id)) continue;
          seenIds.add(norm.id);
          nextIds.push(norm.id);

          const prev = this.entities.dmThreads[norm.id] || null;
          const readingThis = isReadingThread(norm.id);
          let mergedUnread;
          if (prev) {
            mergedUnread = prev.unread === true
              ? !readingThis
              : Boolean(hasExplicitUnread && rawThread.unread === true && !readingThis);
          } else {
            mergedUnread = Boolean(hasExplicitUnread && rawThread.unread === true && !readingThis);
          }

          let merged;
          if (prev) {
            const prevActivity = Number(prev.lastActivityAt || 0);
            const nextActivity = Number(norm.lastActivityAt || 0);
            const mergedActivity = Math.max(prevActivity, nextActivity);
            const isNewerOrEqual = nextActivity >= prevActivity;
            const isHandleOnlyName = (name, handle) => {
              const n = String(name || '').trim().replace(/^@/, '').toLowerCase();
              const h = String(handle || '').trim().replace(/^@/, '').toLowerCase();
              return Boolean(n && h && n === h);
            };
            const prevHandle = prev.partnerUsername || norm.partnerUsername || '';
            const nextHandle = norm.partnerUsername || prev.partnerUsername || '';
            const prevIsRich = Boolean(prev.name && !isFallbackThreadName(prev.name) && !isHandleOnlyName(prev.name, prevHandle));
            const nextIsWeak = !norm.name || isFallbackThreadName(norm.name) || isHandleOnlyName(norm.name, nextHandle);
            const mergedName = (prevIsRich && nextIsWeak)
              ? prev.name
              : ((!isFallbackThreadName(prev.name) && isFallbackThreadName(norm.name))
                ? prev.name
                : (norm.name || prev.name || ''));
            merged = {
              ...prev,
              ...norm,
              name: mergedName,
              unread: mergedUnread,
              avatarLetter: (mergedName[0] || prev.avatarLetter || norm.avatarLetter || 'M').toUpperCase(),
              avatarColor: typeof TCO.hashColor === 'function' ? TCO.hashColor(mergedName) : (prev.avatarColor || norm.avatarColor),
              partnerUsername: norm.partnerUsername || prev.partnerUsername || '',
              avatarUrl: norm.avatarUrl || prev.avatarUrl || '',
              preview: (isNewerOrEqual && norm.preview) ? norm.preview : (prev.preview || norm.preview || ''),
              timeLabel: (isNewerOrEqual && norm.timeLabel) ? norm.timeLabel : (prev.timeLabel || norm.timeLabel || ''),
              lastActivityAt: mergedActivity
            };
          } else {
            merged = { ...norm, unread: mergedUnread };
          }

          if (!prev || dmThreadChanged(prev, merged)) {
            this.entities.dmThreads[norm.id] = merged;
            changed = true;
          }
        }

        if (nextIds.length) {
          for (const existingId of this.collections.dmThreadIds) {
            if (!seenIds.has(existingId) && this.entities.dmThreads[existingId]) {
              seenIds.add(existingId);
              nextIds.push(existingId);
            }
          }
          nextIds.sort((a, b) => compareDmThreads(this.entities.dmThreads[a], this.entities.dmThreads[b]));
          const prevIds = this.collections.dmThreadIds;
          if (nextIds.length !== prevIds.length || nextIds.some((id, i) => prevIds[i] !== id)) {
            this.collections.dmThreadIds = nextIds;
            changed = true;
          }
          this.dmThreads = this.getDmThreads();
        }
      }

      if (messagesByThreadId && typeof messagesByThreadId === 'object') {
        const curActive = activeThreadId ? String(activeThreadId) : (this.dmActiveThreadId || '');
        for (const [rawTid, rawMsgs] of Object.entries(messagesByThreadId)) {
          const tid = rawTid ? String(rawTid) : '';
          if (!tid || !Array.isArray(rawMsgs)) continue;

          const nowDelCheck = Date.now();
          const incomingMsgs = [];
          for (let idx = 0; idx < rawMsgs.length; idx++) {
            const rawMsg = rawMsgs[idx];
            if (!rawMsg || typeof rawMsg !== 'object') continue;
            const id = String(rawMsg.id || `dm-${tid}-${idx}`);
            const delKey = `${tid}:${id}`;
            const delExp = this._dmDeletedUntil.get(delKey);
            if (delExp !== undefined) {
              if (delExp > nowDelCheck) continue;
              this._dmDeletedUntil.delete(delKey);
            }
            const norm = TCO.Schema?.createDmMessage
              ? TCO.Schema.createDmMessage({ ...rawMsg, id })
              : { ...rawMsg, id };
            incomingMsgs.push(norm);
          }

          const prevMsgs = this.getDmMessages(tid);
          const byId = new Map();
          for (const pm of prevMsgs) {
            if (pm && pm.id) byId.set(pm.id, pm);
          }

          const incomingRealSelf = [];
          for (const im of incomingMsgs) {
            if (!im || !im.id) continue;
            if (!String(im.id).startsWith('opt-') && im.isSelf) {
              incomingRealSelf.push(im);
            }
            const existing = byId.get(im.id);
            if (existing) {
              const incomingHasMedia = Boolean(im.media && im.media.length);
              const existingHasMedia = Boolean(existing.media && existing.media.length);
              const nextMedia = incomingHasMedia ? im.media : (existing.media || []);
              const isIncomingPlaceholder = /^\[(Media|Attachment)\]$/i.test(String(im.text || '').trim());
              const nextText = (!incomingHasMedia && existingHasMedia && isIncomingPlaceholder)
                ? (existing.text || '')
                : (im.text || existing.text || '');
              const nextShared = (im.sharedPosts && im.sharedPosts.length) ? im.sharedPosts : (existing.sharedPosts || []);
              byId.set(im.id, {
                ...existing,
                ...im,
                text: nextText,
                timestamp: Number(im.timestamp || 0) || Number(existing.timestamp || 0),
                media: nextMedia,
                sharedPosts: nextShared,
                hasMedia: Boolean(nextMedia.length > 0 || im.hasMedia || existing.hasMedia)
              });
            } else {
              byId.set(im.id, im);
            }
          }

          if (incomingRealSelf.length) {
            for (const [optId, optMsg] of Array.from(byId.entries())) {
              if (!String(optId).startsWith('opt-') || !optMsg?.isSelf) continue;
              const optText = String(optMsg.text || '').trim();
              const optTs = Number(optMsg.timestamp || 0);
              const optHasMedia = Boolean(optMsg.hasMedia || (optMsg.media && optMsg.media.length));
              const matchedReal = incomingRealSelf.some((real) => {
                const realText = String(real.text || '').trim();
                const realTs = Number(real.timestamp || 0);
                const realHasMedia = Boolean(real.hasMedia || (real.media && real.media.length));
                const withinWindow = !optTs || !realTs || Math.abs(realTs - optTs) <= 60000;
                if (!withinWindow) return false;
                if (optText && realText === optText) return true;
                if (optHasMedia && realHasMedia && realText === optText) return true;
                return false;
              });
              if (matchedReal) {
                byId.delete(optId);
                delete this.entities.dmMessages[optId];
                this._dmMsgOrder.delete(optId);
              }
            }
          }

          const merged = Array.from(byId.values());
          if (merged.length > 1) {
            merged.sort(compareDmMessages);
          }

          let msgsChanged = merged.length !== prevMsgs.length;
          if (!msgsChanged) {
            for (let i = 0; i < merged.length; i++) {
              if (dmMessageChanged(prevMsgs[i], merged[i])) {
                msgsChanged = true;
                break;
              }
            }
          }

          const nextMsgIds = [];
          const seenMsgIds = new Set();
          for (let i = 0; i < merged.length; i++) {
            const msg = merged[i];
            if (!msg || !msg.id || seenMsgIds.has(msg.id)) continue;
            seenMsgIds.add(msg.id);
            nextMsgIds.push(msg.id);
            if (this._dmMsgOrder.has(msg.id)) this._dmMsgOrder.delete(msg.id);
            this._dmMsgOrder.add(msg.id);
            const prevStored = this.entities.dmMessages[msg.id];
            if (!prevStored || dmMessageChanged(prevStored, msg)) {
              this.entities.dmMessages[msg.id] = msg;
              msgsChanged = true;
            }
          }

          const prevIds = this.collections.dmMessageIdsByThreadId[tid] || [];
          if (!msgsChanged && (nextMsgIds.length !== prevIds.length || nextMsgIds.some((id, i) => prevIds[i] !== id))) {
            msgsChanged = true;
          }

          if (msgsChanged) {
            this.collections.dmMessageIdsByThreadId[tid] = nextMsgIds;
            this.dmHistoryByThread.set(tid, merged);
            if (tid === curActive) {
              this.dmMessages = merged;
              this.dmLastMsgCount = merged.length;
              if (this.dmChat && this.dmChat.threadId === tid) {
                this.dmChat = { ...this.dmChat, messages: merged };
              }
            }
            let minTs = 0;
            for (const m of merged) {
              const ts = Number(m?.timestamp || 0);
              if (Number.isFinite(ts) && ts > 0 && (minTs === 0 || ts < minTs)) {
                minTs = ts;
              }
            }
            if (minTs > 0) {
              this.commitDmPageInfo(tid, { oldestTimestampMs: minTs }, { silent: true });
            }
            changed = true;
          }

          const existingThread = this.entities.dmThreads[tid];
          if (existingThread && !isReadingThread(tid)) {
            const prevActivity = prevActivityByTid.has(tid)
              ? prevActivityByTid.get(tid)
              : Number(existingThread.lastActivityAt || 0);
            if (prevActivity > 0) {
              let maxPartnerTs = 0;
              for (const im of incomingMsgs) {
                if (!im || im.isSelf) continue;
                const ts = Number(im.timestamp || 0);
                if (ts > prevActivity && ts > maxPartnerTs) maxPartnerTs = ts;
              }
              if (maxPartnerTs > 0) {
                const nextActivity = Math.max(Number(existingThread.lastActivityAt || 0), maxPartnerTs);
                if (!existingThread.unread || nextActivity !== Number(existingThread.lastActivityAt || 0)) {
                  this.entities.dmThreads[tid] = {
                    ...existingThread,
                    unread: true,
                    lastActivityAt: nextActivity
                  };
                  this.dmThreads = this.getDmThreads();
                  changed = true;
                }
              }
            }
          }
        }
      }

      if (activeThreadId !== undefined && activeThreadId !== null) {
        const nextActive = activeThreadId ? String(activeThreadId) : null;
        if (nextActive && nextActive !== this.dmActiveThreadId) {
          this.dmActiveThreadId = nextActive;
          changed = true;
        }
      }

      if (!silent && changed) {
        this.notifySlices(['dm']);
      }
      return { changed };
    }

    getDmThreads() {
      const ids = this.collections.dmThreadIds || [];
      let list;
      if (ids.length) {
        list = ids.map((id) => this.entities.dmThreads[id]).filter(Boolean);
      } else {
        const vals = Object.values(this.entities.dmThreads || {});
        list = vals.length ? vals.slice() : (this.dmThreads || []).slice();
      }
      return list.sort(compareDmThreads);
    }

    getDmMessages(threadId) {
      if (!threadId) return [];
      const tid = String(threadId);
      const ids = this.collections.dmMessageIdsByThreadId[tid];
      if (Array.isArray(ids)) {
        return ids.map((id) => this.entities.dmMessages[id]).filter(Boolean);
      }
      return this.dmHistoryByThread.get(tid) || [];
    }

    removeDmMessage(threadId, msgId, { ttlMs = 10000 } = {}) {
      const tid = String(threadId || '').trim();
      const mid = String(msgId || '').trim();
      if (!tid || !mid) return false;

      const ttl = Number(ttlMs) > 0 ? Number(ttlMs) : 10000;
      this._dmDeletedUntil.set(`${tid}:${mid}`, Date.now() + ttl);

      const prevMsgs = this.getDmMessages(tid);
      const wasLast = prevMsgs.length > 0 && prevMsgs[prevMsgs.length - 1]?.id === mid;

      let removed = false;
      if (Object.prototype.hasOwnProperty.call(this.entities.dmMessages, mid)) {
        delete this.entities.dmMessages[mid];
        removed = true;
      }
      if (this._dmMsgOrder.delete(mid)) {
        removed = true;
      }

      const ids = this.collections.dmMessageIdsByThreadId[tid];
      if (Array.isArray(ids)) {
        const nextIds = ids.filter((id) => id !== mid);
        if (nextIds.length !== ids.length) {
          this.collections.dmMessageIdsByThreadId[tid] = nextIds;
          removed = true;
        }
      }

      const hist = this.dmHistoryByThread.get(tid);
      if (Array.isArray(hist)) {
        const nextHist = hist.filter((m) => m?.id !== mid);
        if (nextHist.length !== hist.length) {
          this.dmHistoryByThread.set(tid, nextHist);
          removed = true;
        }
      }

      const remaining = this.getDmMessages(tid);
      if (tid === this.dmActiveThreadId) {
        this.dmMessages = remaining;
        this.dmLastMsgCount = remaining.length;
        if (this.dmChat && this.dmChat.threadId === tid) {
          this.dmChat = { ...this.dmChat, messages: remaining };
        }
      }

      if (wasLast && this.entities.dmThreads[tid]) {
        const lastMsg = remaining.length ? remaining[remaining.length - 1] : null;
        const nextPreview = lastMsg
          ? (lastMsg.text || lastMsg.sharedPosts?.[0]?.text || (lastMsg.sharedPosts?.length ? '[Shared Post]' : (lastMsg.hasMedia ? '[Media]' : '')))
          : '';
        this.entities.dmThreads[tid] = {
          ...this.entities.dmThreads[tid],
          preview: nextPreview
        };
        this.dmThreads = this.getDmThreads();
      }

      if (removed) {
        this.notifySlices(['dm']);
      }
      return removed;
    }

    getDmPageInfo(threadId) {
      const tid = String(threadId || '').trim();
      const stored = tid ? this.collections.dmPageInfoByThreadId?.[tid] : null;
      const hasMore = typeof stored?.hasMore === 'boolean' ? stored.hasMore : undefined;
      let oldestTimestampMs = Number(stored?.oldestTimestampMs || 0);
      if (oldestTimestampMs <= 0 && tid) {
        const msgs = this.getDmMessages(tid);
        for (const m of msgs) {
          const ts = Number(m?.timestamp || 0);
          if (Number.isFinite(ts) && ts > 0 && (oldestTimestampMs === 0 || ts < oldestTimestampMs)) {
            oldestTimestampMs = ts;
          }
        }
      }
      return {
        hasMore,
        cursor: String(stored?.cursor || ''),
        startCursor: String(stored?.startCursor || ''),
        endCursor: String(stored?.endCursor || ''),
        hasPreviousPage: typeof stored?.hasPreviousPage === 'boolean' ? stored.hasPreviousPage : undefined,
        hasNextPage: typeof stored?.hasNextPage === 'boolean' ? stored.hasNextPage : undefined,
        fromInboxList: typeof stored?.fromInboxList === 'boolean' ? stored.fromInboxList : undefined,
        oldestTimestampMs,
        loadingOlder: Boolean(stored?.loadingOlder),
        exhausted: Boolean(hasMore === false)
      };
    }

    commitDmPageInfo(threadId, patch, { silent = false, source = '' } = {}) {
      const tid = String(threadId || '').trim();
      if (!tid || !patch || typeof patch !== 'object') return { changed: false, info: null };
      if (!this.collections.dmPageInfoByThreadId) {
        this.collections.dmPageInfoByThreadId = Object.create(null);
      }
      const prev = this.collections.dmPageInfoByThreadId[tid] || {
        hasMore: undefined,
        cursor: '',
        startCursor: '',
        endCursor: '',
        hasPreviousPage: undefined,
        hasNextPage: undefined,
        fromInboxList: undefined,
        oldestTimestampMs: 0,
        loadingOlder: false,
        exhausted: false
      };
      const prevOldest = Number(prev.oldestTimestampMs || 0);
      const patchOldest = Number(patch.oldestTimestampMs || 0);
      if (
        (source === 'dm-thread-sjs' || source === 'dm-inbox-sjs') &&
        prevOldest > 0 &&
        patchOldest > prevOldest
      ) {
        return { changed: false, info: prev };
      }
      const isInboxPatch = Boolean(patch.fromInboxList);
      const nextStartCursor = (typeof patch.startCursor === 'string' && patch.startCursor.trim())
        ? patch.startCursor.trim()
        : String(prev.startCursor || '');
      const nextEndCursor = (typeof patch.endCursor === 'string' && patch.endCursor.trim())
        ? patch.endCursor.trim()
        : String(prev.endCursor || '');
      const fallbackCursor = (typeof patch.cursor === 'string' && patch.cursor.trim())
        ? patch.cursor.trim()
        : String(prev.cursor || '');
      const nextCursor = nextStartCursor || nextEndCursor || fallbackCursor;

      let nextHasPrev = prev.hasPreviousPage;
      if (typeof patch.hasPreviousPage === 'boolean' && (!isInboxPatch || prev.fromInboxList !== false)) {
        nextHasPrev = patch.hasPreviousPage;
      }
      let nextHasNext = prev.hasNextPage;
      if (typeof patch.hasNextPage === 'boolean' && (!isInboxPatch || prev.fromInboxList !== false)) {
        nextHasNext = patch.hasNextPage;
      }

      // Never downgrade hasMore to false from an inbox list preview snapshot.
      let nextHasMore = prev.hasMore;
      if (!isInboxPatch && typeof patch.hasMore === 'boolean') {
        nextHasMore = patch.hasMore;
      }
      const nextFromInboxList = (!isInboxPatch && (
        typeof patch.hasMore === 'boolean' ||
        typeof patch.hasPreviousPage === 'boolean' ||
        typeof patch.hasNextPage === 'boolean' ||
        Boolean(patch.startCursor || patch.endCursor || patch.cursor) ||
        patch.fromInboxList === false
      ))
        ? false
        : (prev.fromInboxList === false ? false : (typeof patch.fromInboxList === 'boolean' ? patch.fromInboxList : prev.fromInboxList));

      const nextLoading = typeof patch.loadingOlder === 'boolean'
        ? patch.loadingOlder
        : Boolean(prev.loadingOlder);
      const nextExhausted = Boolean(nextHasMore === false);
      const nextOldest = (prevOldest > 0 && patchOldest > 0)
        ? Math.min(prevOldest, patchOldest)
        : (patchOldest > 0 ? patchOldest : prevOldest);

      const changed =
        prev.cursor !== nextCursor ||
        String(prev.startCursor || '') !== nextStartCursor ||
        String(prev.endCursor || '') !== nextEndCursor ||
        prev.hasPreviousPage !== nextHasPrev ||
        prev.hasNextPage !== nextHasNext ||
        prev.hasMore !== nextHasMore ||
        prev.fromInboxList !== nextFromInboxList ||
        Boolean(prev.loadingOlder) !== nextLoading ||
        Boolean(prev.exhausted) !== nextExhausted ||
        prevOldest !== nextOldest;

      if (!changed) {
        return { changed: false, info: prev };
      }

      const nextInfo = {
        hasMore: nextHasMore,
        cursor: nextCursor,
        startCursor: nextStartCursor,
        endCursor: nextEndCursor,
        hasPreviousPage: nextHasPrev,
        hasNextPage: nextHasNext,
        fromInboxList: nextFromInboxList,
        oldestTimestampMs: nextOldest,
        loadingOlder: nextLoading,
        exhausted: nextExhausted
      };
      this.collections.dmPageInfoByThreadId[tid] = nextInfo;
      if (tid === this.dmActiveThreadId && typeof nextHasMore === 'boolean') {
        this.dmHasMore = nextHasMore;
      }
      if (!silent) {
        this.notifySlices(['dm']);
      }
      return { changed: true, info: nextInfo };
    }

    setDmPageLoading(threadId, loading) {
      const tid = String(threadId || '').trim();
      const val = Boolean(loading);
      this.dmLoadingOlder = val;
      if (!tid) return { changed: false };
      return this.commitDmPageInfo(tid, { loadingOlder: val });
    }

    getDmUnreadCount() {
      const list = this.getDmThreads();
      let count = 0;
      for (const t of list) {
        if (t && t.unread) count++;
      }
      return count;
    }

    markDmThreadRead(threadId) {
      const tid = String(threadId || '').trim();
      if (!tid) return false;
      const prev = this.entities.dmThreads[tid];
      if (!prev || !prev.unread) return false;
      this.entities.dmThreads[tid] = { ...prev, unread: false };
      this.dmThreads = this.getDmThreads();
      this.notifySlices(['dm']);
      return true;
    }

    commitFeed(orderedIds, { append = false, prepend = false, feedKind = null, silent = false } = {}) {
      const rawKey = feedKind || this.getActiveFeedKey();
      const normKey = normalizeFeedKey(rawKey);
      const bucketKind = feedKeyToBucket(normKey);
      if (!Array.isArray(this.collections.feedsByKey[normKey])) {
        this.collections.feedsByKey[normKey] = [];
      }
      const rawExistingList = this.collections.feedsByKey[normKey];
      const existingList = [];
      const existingSet = new Set();
      const existingKeySet = new Set();
      for (const rawExistingId of rawExistingList) {
        const eid = this.resolveCanonicalPostId(rawExistingId);
        if (!eid || this.isKnownReply(eid) || this.isKnownReply(rawExistingId)) continue;
        const ek = this.getCanonicalDedupeKey(eid);
        if (existingSet.has(eid) || (ek && existingKeySet.has(ek))) continue;
        existingSet.add(eid);
        if (ek) existingKeySet.add(ek);
        existingList.push(eid);
      }
      const cleanIds = [];
      const seenIncoming = new Set();
      const seenIncomingKeys = new Set();

      for (const rawId of orderedIds || []) {
        const id = this.resolveCanonicalPostId(rawId);
        if (!id || seenIncoming.has(id) || this.isKnownReply(id) || this.isKnownReply(rawId)) continue;
        if (normKey === 'liked' && (this.unlikedPostIds.has(id) || this.unlikedPostIds.has(String(rawId)))) continue;
        if (normKey === 'saved' && (this.unsavedPostIds.has(id) || this.unsavedPostIds.has(String(rawId)))) continue;
        const dk = this.getCanonicalDedupeKey(id);
        if (dk && seenIncomingKeys.has(dk)) continue;
        seenIncoming.add(id);
        if (dk) seenIncomingKeys.add(dk);
        cleanIds.push(id);
      }

      const isApiOrderFeed = normKey === 'saved' || normKey === 'liked';
      let changed = false;
      if (prepend) {
        const nextMerged = cleanIds.slice();
        for (const existingId of existingList) {
          const ek = this.getCanonicalDedupeKey(existingId);
          if (seenIncoming.has(existingId) || (ek && seenIncomingKeys.has(ek))) continue;
          if (normKey === 'liked' && this.unlikedPostIds.has(existingId)) continue;
          if (normKey === 'saved' && this.unsavedPostIds.has(existingId)) continue;
          nextMerged.push(existingId);
        }
        if (nextMerged.length !== rawExistingList.length || nextMerged.some((id, i) => rawExistingList[i] !== id)) {
          this.collections.feedsByKey[normKey] = nextMerged;
          changed = true;
        }
      } else if (append) {
        const nextMerged = existingList.slice();
        for (const id of cleanIds) {
          const dk = this.getCanonicalDedupeKey(id);
          if (!existingSet.has(id) && (!dk || !existingKeySet.has(dk))) {
            nextMerged.push(id);
            existingSet.add(id);
            if (dk) existingKeySet.add(dk);
          }
        }
        if (nextMerged.length !== rawExistingList.length || nextMerged.some((id, i) => rawExistingList[i] !== id)) {
          this.collections.feedsByKey[normKey] = nextMerged;
          changed = true;
        }
      } else {
        if (!isApiOrderFeed) {
          for (const existingId of existingList) {
            const ek = this.getCanonicalDedupeKey(existingId);
            if (!seenIncoming.has(existingId) && (!ek || !seenIncomingKeys.has(ek))) {
              cleanIds.push(existingId);
            }
          }
        }
        if (cleanIds.length !== rawExistingList.length || cleanIds.some((id, i) => rawExistingList[i] !== id)) {
          this.collections.feedsByKey[normKey] = cleanIds;
          changed = true;
        }
      }

      const nextList = this.collections.feedsByKey[normKey];
      if (Object.prototype.hasOwnProperty.call(this.feeds, bucketKind)) {
        this.feeds[bucketKind] = nextList.slice();
      }
      if (normKey === this.getActiveFeedKey()) {
        this.collections.feedIds = nextList.slice();
      }
      if (!silent && changed) {
        this.notifySlices(['feed', 'chrome', 'contacts']);
      }
      return { changed, feedKind: bucketKind, feedKey: normKey };
    }

    commitReplies(parentId, orderedReplyIds, { merge = true, pageInfo = null, silent = false } = {}) {
      if (!parentId) return { changed: false, replies: [] };
      const pid = String(parentId);
      const seen = new Set();
      const incomingIds = [];
      for (const rawId of orderedReplyIds || []) {
        const id = rawId ? String(rawId) : '';
        if (!id || id === pid || seen.has(id)) continue;
        seen.add(id);
        incomingIds.push(id);
      }

      this.registerReplyIds(incomingIds);

      const prevIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid] : [];
      let nextIds;
      if (merge && prevIds.length) {
        const existingSet = new Set(prevIds);
        nextIds = prevIds.slice();
        for (const id of incomingIds) {
          if (!existingSet.has(id)) {
            existingSet.add(id);
            nextIds.push(id);
          }
        }
      } else {
        nextIds = incomingIds;
      }

      const prevResolved = this.repliesById.get(pid) || [];
      const nextResolved = nextIds.map((id) => this.resolvePost(id)).filter(Boolean);
      const changed =
        nextResolved.length !== prevResolved.length ||
        nextResolved.some((r, idx) => {
          const p = prevResolved[idx];
          if (!p || p.id !== r.id) return true;
          return TCO.Schema?.hasPostChanged ? TCO.Schema.hasPostChanged(p, r) : p !== r;
        });

      this.collections.repliesByPostId[pid] = nextIds;

      let pageInfoChanged = false;
      if (pageInfo && typeof pageInfo === 'object') {
        const prevPage = this.collections.replyPageInfoByPostId[pid];
        const nextPage = {
          endCursor: pageInfo.endCursor ? String(pageInfo.endCursor) : '',
          hasNextPage: Boolean(pageInfo.hasNextPage && pageInfo.endCursor),
          loadingMore: false
        };
        if (
          !prevPage ||
          prevPage.endCursor !== nextPage.endCursor ||
          prevPage.hasNextPage !== nextPage.hasNextPage ||
          prevPage.loadingMore !== false
        ) {
          this.collections.replyPageInfoByPostId[pid] = nextPage;
          pageInfoChanged = true;
        }
      }

      const now = Date.now();
      for (const [tempId, pendingItem] of Object.entries(this.pending.replies)) {
        if (!pendingItem || pendingItem.expiresAt <= now || (pendingItem.parentId === pid && nextResolved.length > prevResolved.length)) {
          delete this.pending.replies[tempId];
        }
      }

      if (changed || pageInfoChanged || !this.repliesById.has(pid)) {
        this.repliesById.set(pid, nextResolved);
        if (this.ui.selectedId === pid) {
          this.detailReplies = nextResolved;
        }
        if (!silent && (changed || pageInfoChanged)) this.notifySlices(['reading']);
      }

      return { changed: Boolean(changed || pageInfoChanged), replies: nextResolved };
    }

    commitFeedPageInfo(feedKey, pageInfo, { silent = false } = {}) {
      const normKey = normalizeFeedKey(feedKey);
      if (!normKey || !pageInfo || typeof pageInfo !== 'object') {
        return { changed: false };
      }
      const prev = this.feedPageInfoByKey.get(normKey) || this.collections.feedPageInfoByKey[normKey] || null;
      const incomingCursor = pageInfo.endCursor ? String(pageInfo.endCursor) : '';
      const explicitFalse = pageInfo.hasNextPage === false;
      if (!incomingCursor && !explicitFalse && prev?.endCursor) {
        if (prev.loadingMore !== false) {
          const nextKept = { ...prev, loadingMore: false };
          this.feedPageInfoByKey.set(normKey, nextKept);
          this.collections.feedPageInfoByKey[normKey] = nextKept;
          if (!silent) this.notifySlices(['feed']);
          return { changed: true };
        }
        return { changed: false };
      }
      const nextPage = {
        endCursor: incomingCursor,
        hasNextPage: explicitFalse ? false : Boolean(pageInfo.hasNextPage && incomingCursor),
        loadingMore: false
      };
      const changed =
        !prev ||
        prev.endCursor !== nextPage.endCursor ||
        prev.hasNextPage !== nextPage.hasNextPage ||
        prev.loadingMore !== nextPage.loadingMore;
      this.feedPageInfoByKey.set(normKey, nextPage);
      this.collections.feedPageInfoByKey[normKey] = nextPage;
      if (!silent && changed) {
        this.notifySlices(['feed']);
      }
      return { changed };
    }

    getFeedPageInfo(feedKey) {
      const normKey = normalizeFeedKey(feedKey);
      return this.feedPageInfoByKey.get(normKey) || this.collections.feedPageInfoByKey[normKey] || null;
    }

    setFeedPageLoading(feedKey, loadingMore) {
      const normKey = normalizeFeedKey(feedKey);
      if (!normKey) return;
      const prev = this.feedPageInfoByKey.get(normKey) || this.collections.feedPageInfoByKey[normKey] || {
        endCursor: '',
        hasNextPage: false,
        loadingMore: false
      };
      const flag = Boolean(loadingMore);
      if (prev.loadingMore === flag) return;
      const next = { ...prev, loadingMore: flag };
      this.feedPageInfoByKey.set(normKey, next);
      this.collections.feedPageInfoByKey[normKey] = next;
      this.notifySlices(['feed']);
    }

    getReplyPageInfo(postId) {
      if (!postId) return null;
      return this.collections.replyPageInfoByPostId[String(postId)] || null;
    }

    setReplyPageLoading(postId, loadingMore) {
      if (!postId) return;
      const pid = String(postId);
      const prev = this.collections.replyPageInfoByPostId[pid] || {
        endCursor: '',
        hasNextPage: false,
        loadingMore: false
      };
      const flag = Boolean(loadingMore);
      if (prev.loadingMore === flag) return;
      this.collections.replyPageInfoByPostId[pid] = {
        ...prev,
        loadingMore: flag
      };
      this.notifySlices(['reading']);
    }

    commitAncestors(postId, orderedAncestorIds, { merge = true, silent = false } = {}) {
      if (!postId) return { changed: false, ancestors: [] };
      const pid = String(postId);
      const seen = new Set([pid]);
      const incomingIds = [];
      for (const rawId of orderedAncestorIds || []) {
        const id = rawId ? String(rawId) : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        incomingIds.push(id);
      }
      if (!incomingIds.length && merge) {
        return { changed: false, ancestors: this.getAncestors(pid) };
      }

      const prevIds = Array.isArray(this.collections.ancestorsByPostId[pid])
        ? this.collections.ancestorsByPostId[pid]
        : [];
      let nextIds = incomingIds;
      if (merge && prevIds.length) {
        if (incomingIds.every((id) => prevIds.includes(id))) {
          nextIds = prevIds.slice();
        } else {
          const merged = [];
          const mSeen = new Set([pid]);
          for (const id of prevIds) {
            if (!id || mSeen.has(id)) continue;
            mSeen.add(id);
            merged.push(id);
          }
          for (const id of incomingIds) {
            if (!id || mSeen.has(id)) continue;
            mSeen.add(id);
            merged.push(id);
          }
          nextIds = merged;
        }
      }

      const changed =
        nextIds.length !== prevIds.length ||
        nextIds.some((id, i) => prevIds[i] !== id);
      if (changed) {
        this.collections.ancestorsByPostId[pid] = nextIds;
        if (!silent) this.notifySlices(['reading']);
      }
      return { changed, ancestors: this.getAncestors(pid) };
    }

    _patchPostEverywhere(id, patchFn) {
      if (!id || typeof patchFn !== 'function') return;
      const sid = String(id);
      if (this.entities.posts[sid]) {
        this.entities.posts[sid] = patchFn(this.entities.posts[sid]);
      }
      if (this.postsById.has(sid)) {
        this.postsById.set(sid, patchFn(this.postsById.get(sid)));
      }
      if (this.detailPost?.id === sid) {
        this.detailPost = patchFn(this.detailPost);
      }
      for (const [k, list] of this.repliesById.entries()) {
        if (!Array.isArray(list) || !list.some((r) => r?.id === sid)) continue;
        const patched = list.map((r) => (r?.id === sid ? patchFn(r) : r));
        this.repliesById.set(k, patched);
        if (k === this.ui.selectedId) this.detailReplies = patched;
      }
      if (Array.isArray(this.detailReplies) && this.detailReplies.some((r) => r?.id === sid)) {
        this.detailReplies = this.detailReplies.map((r) => (r?.id === sid ? patchFn(r) : r));
      }
    }

    _matchesPostKey(candidateId, targetId, targetPk = '') {
      const cid = String(candidateId || '');
      const tid = String(targetId || '');
      if (!cid || !tid) return false;
      if (cid === tid) return true;
      const normPk = (val) => String(val || '').split('_')[0].trim();
      const tPk = normPk(targetPk);
      if (tPk && normPk(cid) === tPk) return true;
      const cEnt = this.entities.posts[cid] || this.postsById.get(cid);
      const cPk = normPk(cEnt?.pk);
      if (cPk && (cPk === tPk || cPk === normPk(tid))) return true;
      return false;
    }

    _syncLikedFeedMembership(postId, shouldInclude, insertIndex = 0) {
      const id = String(postId || '');
      if (!id) return;
      if (!Array.isArray(this.collections.feedsByKey.liked)) {
        this.collections.feedsByKey.liked = [];
      }
      const target = this.entities.posts[id] || this.postsById.get(id) || this.findPostById(id);
      const targetPk = target?.pk || '';
      const next = this.collections.feedsByKey.liked.filter((itemId) => !this._matchesPostKey(itemId, id, targetPk));
      if (shouldInclude) {
        const idx = Math.max(0, Math.min(Number(insertIndex) || 0, next.length));
        next.splice(idx, 0, id);
      }
      this.collections.feedsByKey.liked = next;
      if (Object.prototype.hasOwnProperty.call(this.feeds, 'liked')) {
        this.feeds.liked = next.slice();
      }
      if (this.getActiveFeedKey() === 'liked') {
        this.collections.feedIds = next.slice();
      }
    }

    applyOptimisticLike(postId, liked, likes, ttlMs = 4500, likesLabel = null) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.likes[id];
      const likedList = Array.isArray(this.collections.feedsByKey.liked) ? this.collections.feedsByKey.liked : [];
      const curIdx = likedList.findIndex((itemId) => this._matchesPostKey(itemId, id, target?.pk));
      const prevLiked = existingPending ? existingPending.prevLiked : Boolean(target?.viewerState?.isLiked);
      const prevLikes = existingPending ? existingPending.prevLikes : Number(target?.metrics?.likes || 0);
      const prevLikesLabel = existingPending ? existingPending.prevLikesLabel : String(target?.metrics?.likesLabel || '');
      const prevInLikedFeed = existingPending ? existingPending.prevInLikedFeed : curIdx !== -1;
      const prevLikedIndex = existingPending ? existingPending.prevLikedIndex : curIdx;
      const prevWasUnliked = existingPending ? existingPending.prevWasUnliked : this.unlikedPostIds.has(id);
      const nextLiked = Boolean(liked);
      const nextLikes = likes !== undefined && likes !== null
        ? Math.max(0, Number(likes) || 0)
        : Math.max(0, prevLikes + (nextLiked ? 1 : -1));
      let nextLabel = likesLabel !== null && likesLabel !== undefined ? String(likesLabel) : '';
      if (likesLabel === null || likesLabel === undefined) {
        const prevLabel = String(target?.metrics?.likesLabel || '').trim();
        if (prevLabel && !/^\d[\d,]*$/.test(prevLabel)) {
          nextLabel = prevLabel;
        } else {
          nextLabel = nextLikes > 0 ? String(nextLikes) : '';
        }
      }

      this.pending.likes[id] = {
        prevLiked,
        prevLikes,
        prevLikesLabel,
        prevInLikedFeed,
        prevLikedIndex,
        prevWasUnliked,
        liked: nextLiked,
        likes: nextLikes,
        likesLabel: nextLabel,
        expiresAt: Date.now() + ttlMs
      };

      if (nextLiked) {
        this.unlikedPostIds.delete(id);
      } else {
        this.unlikedPostIds.add(id);
      }

      this._patchPostEverywhere(id, (p) => this.applyPendingLikeToPost(p));
      this._syncLikedFeedMembership(id, nextLiked, 0);
      this.notifySlices(['feed', 'reading', 'chrome']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileLikeMutation(postId, { ok, liked, isLiked, likes, likesLabel } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.likes[id];
      delete this.pending.likes[id];
      const resolvedLiked = isLiked !== undefined ? isLiked : liked;

      if (!ok) {
        if (!lock) return { rolledBack: false };
        if (lock.prevWasUnliked) {
          this.unlikedPostIds.add(id);
        } else {
          this.unlikedPostIds.delete(id);
        }
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isLiked: lock.prevLiked },
          metrics: { ...p.metrics, likes: lock.prevLikes, likesLabel: lock.prevLikesLabel }
        }));
        this._syncLikedFeedMembership(id, lock.prevInLikedFeed, lock.prevLikedIndex >= 0 ? lock.prevLikedIndex : 0);
        this.notifySlices(['feed', 'reading', 'chrome']);
        return { rolledBack: true };
      }

      if (resolvedLiked !== undefined || likes !== undefined || likesLabel !== undefined) {
        this._patchPostEverywhere(id, (p) => {
          const nextLiked = resolvedLiked !== undefined ? Boolean(resolvedLiked) : Boolean(p.viewerState?.isLiked);
          const nextLikes = likes !== undefined ? Math.max(0, Number(likes) || 0) : Number(p.metrics?.likes || 0);
          const nextLbl = likesLabel !== undefined ? String(likesLabel) : String(p.metrics?.likesLabel || '');
          return {
            ...p,
            viewerState: { ...p.viewerState, isLiked: nextLiked },
            metrics: { ...p.metrics, likes: nextLikes, likesLabel: nextLbl }
          };
        });
      }
      const curEnt = this.entities.posts[id] || this.postsById.get(id);
      const finalLiked = resolvedLiked !== undefined
        ? Boolean(resolvedLiked)
        : (lock ? Boolean(lock.liked) : curEnt?.viewerState?.isLiked);
      if (finalLiked === false) {
        this.unlikedPostIds.add(id);
        this._syncLikedFeedMembership(id, false);
      } else if (resolvedLiked === true) {
        this.unlikedPostIds.delete(id);
        this._syncLikedFeedMembership(id, true, 0);
      }
      this.notifySlices(['feed', 'reading', 'chrome']);
      return { rolledBack: false };
    }

    applyOptimisticRepost(postId, reposted, reposts, ttlMs = 4500, repostsLabel = null) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.reposts[id];
      const prevReposted = existingPending ? existingPending.prevReposted : Boolean(target?.viewerState?.isReposted);
      const prevReposts = existingPending ? existingPending.prevReposts : Number(target?.metrics?.reposts || 0);
      const prevRepostsLabel = existingPending ? existingPending.prevRepostsLabel : String(target?.metrics?.repostsLabel || '');
      const nextReposted = Boolean(reposted);
      const nextReposts = Math.max(0, Number(reposts) || 0);
      let nextLabel = repostsLabel !== null && repostsLabel !== undefined ? String(repostsLabel) : '';
      if (repostsLabel === null || repostsLabel === undefined) {
        const prevLabel = String(target?.metrics?.repostsLabel || '').trim();
        if (prevLabel && !/^\d[\d,]*$/.test(prevLabel)) {
          nextLabel = prevLabel;
        } else {
          nextLabel = nextReposts > 0 ? String(nextReposts) : '';
        }
      }

      this.pending.reposts[id] = {
        prevReposted,
        prevReposts,
        prevRepostsLabel,
        reposted: nextReposted,
        reposts: nextReposts,
        repostsLabel: nextLabel,
        expiresAt: Date.now() + ttlMs
      };

      this._patchPostEverywhere(id, (p) => this.applyPendingRepostToPost(p));
      this.notifySlices(['feed', 'reading']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileRepostMutation(postId, { ok, reposted, reposts, repostsLabel } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.reposts[id];
      delete this.pending.reposts[id];

      if (!ok) {
        if (!lock) return { rolledBack: false };
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isReposted: lock.prevReposted },
          metrics: { ...p.metrics, reposts: lock.prevReposts, repostsLabel: lock.prevRepostsLabel }
        }));
        this.notifySlices(['feed', 'reading']);
        return { rolledBack: true };
      }

      if (reposted !== undefined || reposts !== undefined || repostsLabel !== undefined) {
        this._patchPostEverywhere(id, (p) => {
          const nextReposted = reposted !== undefined ? Boolean(reposted) : Boolean(p.viewerState?.isReposted);
          const nextReposts = reposts !== undefined ? Math.max(0, Number(reposts) || 0) : Number(p.metrics?.reposts || 0);
          const nextLbl = repostsLabel !== undefined ? String(repostsLabel) : String(p.metrics?.repostsLabel || '');
          return {
            ...p,
            viewerState: { ...p.viewerState, isReposted: nextReposted },
            metrics: { ...p.metrics, reposts: nextReposts, repostsLabel: nextLbl }
          };
        });
      }
      this.notifySlices(['feed', 'reading']);
      return { rolledBack: false };
    }

    _syncSavedFeedMembership(postId, shouldInclude, insertIndex = 0) {
      const id = String(postId || '');
      if (!id) return;
      if (!Array.isArray(this.collections.feedsByKey.saved)) {
        this.collections.feedsByKey.saved = [];
      }
      const target = this.entities.posts[id] || this.postsById.get(id) || this.findPostById(id);
      const targetPk = target?.pk || '';
      const next = this.collections.feedsByKey.saved.filter((itemId) => !this._matchesPostKey(itemId, id, targetPk));
      if (shouldInclude) {
        const idx = Math.max(0, Math.min(Number(insertIndex) || 0, next.length));
        next.splice(idx, 0, id);
      }
      this.collections.feedsByKey.saved = next;
      if (Object.prototype.hasOwnProperty.call(this.feeds, 'saved')) {
        this.feeds.saved = next.slice();
      }
      if (this.getActiveFeedKey() === 'saved') {
        this.collections.feedIds = next.slice();
      }
    }

    applyOptimisticSave(postId, isSaved, ttlMs = 5000) {
      if (!postId) return null;
      const id = String(postId);
      const target = this.getPost(id) || this.findPostById(id);
      const existingPending = this.pending.saves[id];
      const savedList = Array.isArray(this.collections.feedsByKey.saved) ? this.collections.feedsByKey.saved : [];
      const curIdx = savedList.findIndex((itemId) => this._matchesPostKey(itemId, id, target?.pk));
      const prevSaved = existingPending ? existingPending.prevSaved : Boolean(target?.viewerState?.isSaved);
      const prevInSavedFeed = existingPending ? existingPending.prevInSavedFeed : curIdx !== -1;
      const prevSavedIndex = existingPending ? existingPending.prevSavedIndex : curIdx;
      const prevWasUnsaved = existingPending ? existingPending.prevWasUnsaved : this.unsavedPostIds.has(id);
      const nextSaved = Boolean(isSaved);

      this.pending.saves[id] = {
        prevSaved,
        prevInSavedFeed,
        prevSavedIndex,
        prevWasUnsaved,
        isSaved: nextSaved,
        expiresAt: Date.now() + ttlMs
      };

      if (nextSaved) {
        this.unsavedPostIds.delete(id);
      } else {
        this.unsavedPostIds.add(id);
      }

      this._patchPostEverywhere(id, (p) => this.applyPendingSaveToPost(p));
      this._syncSavedFeedMembership(id, nextSaved, 0);
      this.notifySlices(['feed', 'reading', 'chrome']);
      return this.getPost(id) || this.findPostById(id);
    }

    reconcileSaveMutation(postId, { ok, isSaved } = {}) {
      if (!postId) return { rolledBack: false };
      const id = String(postId);
      const lock = this.pending.saves[id];
      delete this.pending.saves[id];

      if (!ok) {
        if (!lock) return { rolledBack: false };
        if (lock.prevWasUnsaved) {
          this.unsavedPostIds.add(id);
        } else {
          this.unsavedPostIds.delete(id);
        }
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isSaved: lock.prevSaved }
        }));
        this._syncSavedFeedMembership(id, lock.prevInSavedFeed, lock.prevSavedIndex >= 0 ? lock.prevSavedIndex : 0);
        this.notifySlices(['feed', 'reading', 'chrome']);
        return { rolledBack: true };
      }

      if (isSaved !== undefined) {
        const finalSaved = Boolean(isSaved);
        if (finalSaved) {
          this.unsavedPostIds.delete(id);
        } else {
          this.unsavedPostIds.add(id);
        }
        this._patchPostEverywhere(id, (p) => ({
          ...p,
          viewerState: { ...p.viewerState, isSaved: finalSaved }
        }));
        this._syncSavedFeedMembership(id, finalSaved, 0);
        this.notifySlices(['feed', 'reading', 'chrome']);
      } else if (lock && lock.isSaved === false) {
        this.unsavedPostIds.add(id);
        this._syncSavedFeedMembership(id, false);
        this.notifySlices(['feed', 'reading', 'chrome']);
      }
      return { rolledBack: false };
    }

    reconcileReplyMutation(parentId, realReplyPost, { ok } = {}) {
      if (!parentId) return { rolledBack: false };
      const pid = String(parentId);
      const tempIds = [];
      for (const [tempId, pendingItem] of Object.entries(this.pending.replies)) {
        if (pendingItem && pendingItem.parentId === pid) {
          tempIds.push(tempId);
        }
      }

      if (!ok) {
        for (const tid of tempIds) {
          delete this.pending.replies[tid];
        }
        const curIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid] : [];
        const tempSet = new Set(tempIds);
        const filteredIds = curIds.filter((id) => !tempSet.has(id));
        const removed = curIds.length - filteredIds.length;
        if (removed > 0) {
          this.collections.repliesByPostId[pid] = filteredIds;
          const resolved = filteredIds.map((id) => this.resolvePost(id)).filter(Boolean);
          this.repliesById.set(pid, resolved);
          if (this.ui.selectedId === pid) this.detailReplies = resolved;
          this._patchPostEverywhere(pid, (p) => {
            const nextCount = Math.max(0, Number(p.metrics?.replies || 0) - removed);
            const rawLbl = String(p.metrics?.repliesLabel || '').trim();
            const nextLbl = !rawLbl || /^\d+$/.test(rawLbl) ? (nextCount > 0 ? String(nextCount) : '') : rawLbl;
            return { ...p, metrics: { ...p.metrics, replies: nextCount, repliesLabel: nextLbl } };
          });
        }
        this.notifySlices(['reading', 'feed']);
        return { rolledBack: Boolean(removed > 0 || tempIds.length > 0) };
      }

      if (realReplyPost && realReplyPost.id) {
        const realPk = extractCanonicalPk(realReplyPost);
        if (realPk) this.knownReplyPks.add(realPk);
        this.registerReplyIds([realReplyPost.id]);
        this.upsertEntities({ posts: [realReplyPost] });
        const curIds = Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid].slice() : [];
        if (tempIds.length) {
          const replaceIdx = curIds.indexOf(tempIds[0]);
          if (replaceIdx !== -1) curIds[replaceIdx] = realReplyPost.id;
          else if (!curIds.includes(realReplyPost.id)) curIds.push(realReplyPost.id);
          for (const tid of tempIds) delete this.pending.replies[tid];
        } else if (!curIds.includes(realReplyPost.id)) {
          curIds.push(realReplyPost.id);
        }
        this.collections.repliesByPostId[pid] = curIds;
        const resolved = curIds.map((id) => this.resolvePost(id)).filter(Boolean);
        this.repliesById.set(pid, resolved);
        if (this.ui.selectedId === pid) this.detailReplies = resolved;
        this.notifySlices(['reading']);
      }
      return { rolledBack: false };
    }

    insertSubmittedReply(parentId, replyPost, { incrementCount = true } = {}) {
      if (!parentId || !replyPost || !replyPost.id) {
        return { ok: false, added: false, replies: [] };
      }
      const pid = this.resolveCanonicalPostId(parentId) || String(parentId);
      const normPost = TCO.Schema?.createPostRecord ? TCO.Schema.createPostRecord(replyPost) : { ...replyPost };
      const rid = String(normPost.id);
      const incomingPk = extractCanonicalPk(normPost);

      const curIds = Array.isArray(this.collections.repliesByPostId[pid])
        ? this.collections.repliesByPostId[pid].slice()
        : [];
      let dupIdx = curIds.indexOf(rid);
      if (dupIdx === -1 && incomingPk) {
        dupIdx = curIds.findIndex((existingId) => {
          const ex = this.resolvePost(existingId);
          const exPk = extractCanonicalPk(ex);
          return Boolean(exPk && exPk === incomingPk);
        });
      }

      if (incomingPk) {
        if (this.knownReplyPks.has(incomingPk)) this.knownReplyPks.delete(incomingPk);
        this.knownReplyPks.add(incomingPk);
      }
      this.registerReplyIds([rid]);
      this.upsertEntities({ posts: [normPost] }, { silent: true });

      const added = dupIdx === -1;
      if (!added) {
        if (curIds[dupIdx] !== rid) {
          curIds[dupIdx] = rid;
        }
      } else {
        const parentReplyId = normPost.thread?.parentReplyId ? String(normPost.thread.parentReplyId) : '';
        const parentIdx = parentReplyId ? curIds.indexOf(parentReplyId) : -1;
        if (parentIdx !== -1) {
          const parentRec = this.resolvePost(parentReplyId);
          const parentDepth = Number(parentRec?.thread?.depth || 0);
          let insertAt = parentIdx + 1;
          while (insertAt < curIds.length) {
            const sibRec = this.resolvePost(curIds[insertAt]);
            if (Number(sibRec?.thread?.depth || 0) <= parentDepth) break;
            insertAt += 1;
          }
          curIds.splice(insertAt, 0, rid);
        } else {
          curIds.unshift(rid);
        }
        if (incrementCount) {
          this._patchPostEverywhere(pid, (p) => {
            const nextCount = Math.max(0, Number(p.metrics?.replies || 0)) + 1;
            const rawLbl = String(p.metrics?.repliesLabel || '').trim();
            const nextLbl = !rawLbl || /^\d+$/.test(rawLbl) ? String(nextCount) : rawLbl;
            return { ...p, metrics: { ...p.metrics, replies: nextCount, repliesLabel: nextLbl } };
          });
        }
        this.sentIds.add(rid);
      }

      this.collections.repliesByPostId[pid] = curIds;
      const resolved = curIds.map((id) => this.resolvePost(id)).filter(Boolean);
      this.repliesById.set(pid, resolved);
      if (this.ui.selectedId === pid) this.detailReplies = resolved;
      this.saveReplySortCache(pid, this.getReplySort(pid));
      this.notifySlices(['reading', 'feed']);
      return { ok: true, added, reply: this.resolvePost(rid), replies: resolved };
    }

    markRead(id) {
      if (!id) return false;
      const strId = String(id);
      const had = this.readIds.has(strId);
      if (had) this.readIds.delete(strId);
      this.readIds.add(strId);
      while (this.readIds.size > MAX_READ_IDS) {
        const oldest = this.readIds.values().next();
        if (oldest.done) break;
        this.readIds.delete(oldest.value);
      }
      savePersistedReadIds(this.readIds);
      return !had;
    }

    markUnread(id) {
      if (!id) return false;
      const deleted = this.readIds.delete(String(id));
      if (deleted) savePersistedReadIds(this.readIds);
      return deleted;
    }

    clearUnlockedMedia() {
      const had = this.unlockedMediaKeys.size > 0;
      this.unlockedMediaKeys.clear();
      return had;
    }

    toggleSection(sectionId) {
      if (!sectionId) return false;
      if (this.collapsedSections.has(sectionId)) {
        this.collapsedSections.delete(sectionId);
        return false;
      }
      this.collapsedSections.add(sectionId);
      return true;
    }

    evictStaleEntities() {
      if (this._postOrder.size > MAX_POSTS_CACHE) {
        const protectedPosts = new Set();
        const protectId = (id) => {
          if (!id) return;
          protectedPosts.add(String(id));
          const ent = this.entities.posts[String(id)];
          if (ent?.quotedPostId) protectedPosts.add(String(ent.quotedPostId));
          if (ent?.repostedPostId) protectedPosts.add(String(ent.repostedPostId));
          if (ent?.replyToPostId) protectedPosts.add(String(ent.replyToPostId));
        };

        protectId(this.ui.selectedId);
        protectId(this.detailPost?.id);
        for (const aid of this.collections.ancestorsByPostId[this.ui.selectedId] || []) {
          protectId(aid);
        }
        for (const rid of this.collections.repliesByPostId[this.ui.selectedId] || []) {
          protectId(rid);
        }
        for (const list of Object.values(this.collections.feedsByKey || {})) {
          for (const fid of (list || []).slice(0, MAX_PROTECTED_FEED_HEAD)) {
            protectId(fid);
          }
        }
        for (const pid of Object.keys(this.pending.likes || {})) {
          protectId(pid);
        }
        for (const pid of Object.keys(this.pending.reposts || {})) {
          protectId(pid);
        }
        for (const [tid, item] of Object.entries(this.pending.replies || {})) {
          protectId(tid);
          if (item?.parentId) protectId(item.parentId);
        }

        const evictedIds = new Set();
        for (const id of Array.from(this._postOrder)) {
          if (this._postOrder.size <= MAX_POSTS_CACHE) break;
          if (protectedPosts.has(id)) continue;
          const evictedEnt = this.entities.posts[id];
          const evictedPk = extractCanonicalPk(evictedEnt) || extractCanonicalPk(id);
          if (evictedPk && this._postIdByPk.get(evictedPk) === id) {
            this._postIdByPk.delete(evictedPk);
          }
          this._postOrder.delete(id);
          delete this.entities.posts[id];
          this.postsById.delete(id);
          evictedIds.add(id);
        }
        if (evictedIds.size) {
          for (const [aliasKey, targetId] of Array.from(this._idAliasToCanonical.entries())) {
            if (evictedIds.has(aliasKey) || evictedIds.has(targetId)) {
              this._idAliasToCanonical.delete(aliasKey);
            }
          }
          for (const [fk, list] of Object.entries(this.collections.feedsByKey || {})) {
            if (Array.isArray(list) && list.length > MAX_PROTECTED_FEED_HEAD) {
              this.collections.feedsByKey[fk] = list.filter((id) => !evictedIds.has(id));
            }
          }
          for (const bk of FEED_KINDS) {
            const list = this.feeds[bk];
            if (Array.isArray(list) && list.length > MAX_PROTECTED_FEED_HEAD) {
              this.feeds[bk] = list.filter((id) => !evictedIds.has(id));
            }
          }
        }
      }

      if (this._dmMsgOrder.size > MAX_DM_MESSAGES_CACHE) {
        const protectedDm = new Set();
        if (this.dmActiveThreadId) {
          for (const mid of this.collections.dmMessageIdsByThreadId[this.dmActiveThreadId] || []) {
            protectedDm.add(String(mid));
          }
        }
        for (const list of Object.values(this.collections.dmMessageIdsByThreadId || {})) {
          if (!Array.isArray(list)) continue;
          for (const mid of list.slice(-MAX_PROTECTED_DM_TAIL)) {
            protectedDm.add(String(mid));
          }
        }
        for (const mid of Array.from(this._dmMsgOrder)) {
          if (this._dmMsgOrder.size <= MAX_DM_MESSAGES_CACHE) break;
          if (protectedDm.has(mid)) continue;
          this._dmMsgOrder.delete(mid);
          delete this.entities.dmMessages[mid];
        }
      }
    }

    ingestBatch(batch, options = {}) {
      const expectedVer = TCO.Schema?.SCHEMA_VERSION || '1.0';
      if (!batch || typeof batch !== 'object' || batch.schemaVersion !== expectedVer) {
        return { ok: false, changed: false, slices: [] };
      }

      const dirtySlices = new Set();
      const entities = batch.entities || {};
      const collections = batch.collections || {};

      if (entities.users || entities.posts) {
        const entRes = this.upsertEntities({ users: entities.users, posts: entities.posts }, { silent: true });
        if (entRes.changed) dirtySlices.add('feed');
        if (entRes.readingChanged) dirtySlices.add('reading');
        if (entRes.usersChanged || entRes.changed) dirtySlices.add('contacts');
      }

      const replyMap = collections.repliesByPostId || {};
      const pageInfoMap = collections.replyPageInfoByPostId || {};
      for (const [parentId, replyIds] of Object.entries(replyMap)) {
        if (!parentId || !Array.isArray(replyIds)) continue;
        const repRes = this.commitReplies(parentId, replyIds, {
          merge: options.mergeReplies !== false,
          pageInfo: pageInfoMap[parentId] || null,
          silent: true
        });
        if (repRes.changed) dirtySlices.add('reading');
      }
      for (const [parentId, pageInfo] of Object.entries(pageInfoMap)) {
        if (!parentId || Object.prototype.hasOwnProperty.call(replyMap, parentId)) continue;
        if (!pageInfo || typeof pageInfo !== 'object') continue;
        const repRes = this.commitReplies(parentId, [], {
          merge: true,
          pageInfo,
          silent: true
        });
        if (repRes.changed) dirtySlices.add('reading');
      }

      const ancestorMap = collections.ancestorsByPostId || {};
      for (const [postId, ancestorIds] of Object.entries(ancestorMap)) {
        if (!postId || !Array.isArray(ancestorIds) || !ancestorIds.length) continue;
        const ancRes = this.commitAncestors(postId, ancestorIds, {
          merge: true,
          silent: true
        });
        if (ancRes.changed) dirtySlices.add('reading');
      }

      if (options.commitFeed !== false) {
        const feedsMap = collections.feedsByKey || {};
        for (const [rawKey, ids] of Object.entries(feedsMap)) {
          if (!Array.isArray(ids) || !ids.length) continue;
          const usePrepend = Boolean(options.prepend);
          const fRes = this.commitFeed(ids, {
            append: usePrepend ? false : (options.append !== undefined ? Boolean(options.append) : true),
            prepend: usePrepend,
            feedKind: rawKey,
            silent: true
          });
          if (fRes.changed) {
            dirtySlices.add('feed');
            dirtySlices.add('chrome');
            dirtySlices.add('contacts');
          }
        }
      }

      const feedPageInfoMap = collections.feedPageInfoByKey || {};
      for (const [rawKey, info] of Object.entries(feedPageInfoMap)) {
        if (!rawKey || !info || typeof info !== 'object') continue;
        const fpRes = this.commitFeedPageInfo(rawKey, info, { silent: true });
        if (fpRes.changed) {
          dirtySlices.add('feed');
        }
      }

      const hasDmThreads = Boolean(entities.dmThreads && Object.keys(entities.dmThreads).length);
      const hasDmMsgs = Boolean(collections.dmMessageIdsByThreadId && Object.keys(collections.dmMessageIdsByThreadId).length);
      const dmPageInfoMap = collections.dmPageInfoByThreadId || {};
      const hasDmPageInfo = Boolean(Object.keys(dmPageInfoMap).length);
      if (hasDmThreads || hasDmMsgs || options.activeThreadId) {
        const messagesByThreadId = Object.create(null);
        for (const [tid, idList] of Object.entries(collections.dmMessageIdsByThreadId || {})) {
          if (!tid || !Array.isArray(idList)) continue;
          messagesByThreadId[tid] = idList
            .map((mid) => entities.dmMessages?.[mid])
            .filter(Boolean);
        }
        const dmRes = this.upsertDmData({
          threads: hasDmThreads ? Object.values(entities.dmThreads) : undefined,
          messagesByThreadId: Object.keys(messagesByThreadId).length ? messagesByThreadId : undefined,
          activeThreadId: options.activeThreadId,
          preferPrepend: Boolean(options.preferPrepend),
          silent: true
        });
        if (dmRes.changed) dirtySlices.add('dm');
      }
      if (hasDmPageInfo) {
        for (const [tid, info] of Object.entries(dmPageInfoMap)) {
          if (!tid || !info || typeof info !== 'object') continue;
          const pRes = this.commitDmPageInfo(tid, info, { silent: true, source: batch.source || '' });
          if (pRes.changed) dirtySlices.add('dm');
        }
      }

      this.evictStaleEntities();

      const slices = Array.from(dirtySlices);
      if (slices.length) {
        this.notifySlices(slices);
      }
      return { ok: true, changed: slices.length > 0, slices };
    }

    exportStandardJson() {
      const base = TCO.Schema?.createStandardBatch
        ? TCO.Schema.createStandardBatch('store-export', normalizeFeedKey(this.activeFeedKind))
        : {
            schemaVersion: '1.0',
            source: 'store-export',
            feedKey: normalizeFeedKey(this.activeFeedKind),
            capturedAt: Date.now(),
            entities: { users: {}, posts: {}, dmThreads: {}, dmMessages: {} },
            collections: { feedsByKey: {}, feedPageInfoByKey: {}, repliesByPostId: {}, ancestorsByPostId: {}, replyPageInfoByPostId: {}, dmMessageIdsByThreadId: {}, dmPageInfoByThreadId: {} }
          };

      const cloneJson = (obj) => JSON.parse(JSON.stringify(obj));
      base.entities.users = cloneJson(this.entities.users || {});
      base.entities.posts = cloneJson(this.entities.posts || {});
      base.entities.dmThreads = cloneJson(this.entities.dmThreads || {});
      base.entities.dmMessages = cloneJson(this.entities.dmMessages || {});
      base.collections.feedsByKey = cloneJson(this.collections.feedsByKey || {});
      base.collections.feedPageInfoByKey = cloneJson(this.collections.feedPageInfoByKey || {});
      base.collections.repliesByPostId = cloneJson(this.collections.repliesByPostId || {});
      base.collections.ancestorsByPostId = cloneJson(this.collections.ancestorsByPostId || {});
      base.collections.replyPageInfoByPostId = cloneJson(this.collections.replyPageInfoByPostId || {});
      base.collections.dmMessageIdsByThreadId = cloneJson(this.collections.dmMessageIdsByThreadId || {});
      base.collections.dmPageInfoByThreadId = cloneJson(this.collections.dmPageInfoByThreadId || {});
      return base;
    }

    _indexPostPk(id, post) {
      if (!id) return;
      const sid = String(id);
      const pk = extractCanonicalPk(post) || extractCanonicalPk(sid);
      if (!pk) return;
      const existing = this._postIdByPk.get(pk);
      if (!existing || (!this.entities.posts[existing] && !this.postsById.has(existing))) {
        this._postIdByPk.set(pk, sid);
      }
    }

    resolveCanonicalPostId(rawId) {
      if (!rawId) return '';
      const sid = String(rawId);
      const aliased = this._idAliasToCanonical.get(sid);
      if (aliased && (this.entities.posts[aliased] || this.postsById.has(aliased))) {
        return aliased;
      }
      const pk = extractCanonicalPk(this.entities.posts[sid] || this.postsById.get(sid) || sid);
      if (pk) {
        const byPk = this._postIdByPk.get(pk);
        if (byPk && (this.entities.posts[byPk] || this.postsById.has(byPk))) {
          return byPk;
        }
      }
      return sid;
    }

    getCanonicalDedupeKey(rawId) {
      const cid = this.resolveCanonicalPostId(rawId);
      if (!cid) return '';
      const ent = this.entities.posts[cid] || this.postsById.get(cid);
      const pk = extractCanonicalPk(ent) || extractCanonicalPk(cid);
      return pk ? `pk:${pk}` : `id:${cid}`;
    }

    isKnownReply(rawId, postObj = null) {
      const sid = rawId ? String(rawId) : '';
      if (sid && this.knownReplyIds.has(sid)) return true;
      const cid = sid ? this.resolveCanonicalPostId(sid) : '';
      if (cid && this.knownReplyIds.has(cid)) return true;
      const pk = extractCanonicalPk(postObj) || extractCanonicalPk(this.entities.posts[cid] || this.postsById.get(cid) || sid);
      return Boolean(pk && this.knownReplyPks.has(pk));
    }

    getPost(id) {
      if (!id) return null;
      const sid = String(id);
      const cid = this.resolveCanonicalPostId(sid);
      const found =
        this.entities.posts[cid] ||
        this.postsById.get(cid) ||
        (cid !== sid ? (this.entities.posts[sid] || this.postsById.get(sid)) : null) ||
        (this.detailPost?.id === cid || this.detailPost?.id === sid ? this.detailPost : null);
      return found ? this.resolvePost(found) : null;
    }

    getFeedIds(feedKey = null) {
      const normKey = feedKey ? normalizeFeedKey(feedKey) : this.getActiveFeedKey();
      const ids = Array.isArray(this.collections.feedsByKey[normKey])
        ? this.collections.feedsByKey[normKey]
        : [];
      const seenKeys = new Set();
      const out = [];
      for (const rawId of ids) {
        const id = this.resolveCanonicalPostId(rawId);
        if (!id || this.isKnownReply(id) || this.isKnownReply(rawId)) continue;
        if (normKey === 'liked' && this.unlikedPostIds.has(id)) continue;
        if (normKey === 'saved' && this.unsavedPostIds.has(id)) continue;
        const dk = this.getCanonicalDedupeKey(id);
        if (dk && seenKeys.has(dk)) continue;
        if (dk) seenKeys.add(dk);
        out.push(id);
      }
      return out;
    }

    getFeedPosts(feedKey = null) {
      const normKey = feedKey ? normalizeFeedKey(feedKey) : this.getActiveFeedKey();
      const ids = this.getFeedIds(normKey);
      return ids
        .map((id) => this.getPost(id))
        .filter((p) => {
          if (!p) return false;
          if (normKey === 'liked' && p.viewerState?.isLiked === false) return false;
          if (normKey === 'saved' && p.viewerState?.isSaved === false) return false;
          return true;
        });
    }

    getReplies(parentId) {
      if (!parentId) return [];
      const pid = String(parentId);
      const normIds = this.collections.repliesByPostId[pid];
      if (Array.isArray(normIds)) {
        return normIds.map((id) => this.resolvePost(id)).filter(Boolean);
      }
      return (this.repliesById.get(pid) || []).map((r) => this.resolvePost(r)).filter(Boolean);
    }

    getAncestors(postId) {
      if (!postId) return [];
      const pid = String(postId);
      const ancIds = this.collections.ancestorsByPostId?.[pid];
      if (Array.isArray(ancIds) && ancIds.length) {
        return ancIds
          .filter((id) => id && String(id) !== pid)
          .map((id) => this.resolvePost(id))
          .filter(Boolean);
      }
      const post = this.entities.posts[pid] || this.postsById.get(pid) || null;
      const replyRef = String(post?.replyToPostId || post?.thread?.replyToPostId || '').trim();
      if (!replyRef || replyRef === pid) return [];
      let parent = this.entities.posts[replyRef] || this.postsById.get(replyRef) || null;
      if (!parent) {
        for (const cand of Object.values(this.entities.posts)) {
          if (cand && cand.pk && String(cand.pk) === replyRef && cand.id !== pid) {
            parent = cand;
            break;
          }
        }
      }
      const resolved = parent ? this.resolvePost(parent) : null;
      return resolved ? [resolved] : [];
    }

    getSelectedPost() {
      return this.getPost(this.ui.selectedId);
    }

    findPostById(id) {
      if (!id) return null;
      const sid = String(id);
      const cid = this.resolveCanonicalPostId(sid);
      const ent = this.entities.posts[cid] || (cid !== sid ? this.entities.posts[sid] : null);
      if (ent) return this.resolvePost(ent);
      const direct = this.postsById.get(cid) || (cid !== sid ? this.postsById.get(sid) : null);
      if (direct) return this.resolvePost(direct);
      if (this.detailPost && (this.detailPost.id === cid || this.detailPost.id === sid)) return this.resolvePost(this.detailPost);
      const inDetail = this.detailReplies.find((r) => r && (r.id === cid || r.id === sid));
      if (inDetail) return this.resolvePost(inDetail);
      for (const list of this.repliesById.values()) {
        const hit = list?.find?.((r) => r && (r.id === cid || r.id === sid));
        if (hit) return this.resolvePost(hit);
      }
      return null;
    }

    getFolderFeedIds(folderId) {
      const rawFolder = String(folderId || '').trim().toLowerCase();
      const normKey = normalizeFeedKey(folderId);
      if (
        folderId &&
        folderId !== '__all__' &&
        CANONICAL_FEED_KEYS.has(normKey) &&
        (rawFolder === 'home' || rawFolder === 'foryou' || CANONICAL_FEED_KEYS.has(rawFolder))
      ) {
        const bucket = Array.isArray(this.collections.feedsByKey[normKey]) ? this.collections.feedsByKey[normKey] : [];
        const seenKeys = new Set();
        const out = [];
        for (const rawId of bucket) {
          const id = this.resolveCanonicalPostId(rawId);
          if (!id || this.isKnownReply(id) || this.isKnownReply(rawId)) continue;
          if (!this.entities.posts[id] && !this.postsById.has(id)) continue;
          if (normKey === 'liked') {
            if (this.unlikedPostIds.has(id)) continue;
            if (this.getPost(id)?.viewerState?.isLiked === false) continue;
          }
          if (normKey === 'saved') {
            if (this.unsavedPostIds.has(id)) continue;
            if (this.getPost(id)?.viewerState?.isSaved === false) continue;
          }
          const dk = this.getCanonicalDedupeKey(id);
          if (dk && seenKeys.has(dk)) continue;
          if (dk) seenKeys.add(dk);
          out.push(id);
        }
        return out;
      }
      const seen = new Set();
      const seenKeys = new Set();
      const combined = [];
      for (const list of Object.values(this.collections.feedsByKey || {})) {
        for (const rawId of list || []) {
          const id = this.resolveCanonicalPostId(rawId);
          if (!id || seen.has(id) || this.isKnownReply(id) || this.isKnownReply(rawId)) continue;
          if (!this.entities.posts[id] && !this.postsById.has(id)) continue;
          const dk = this.getCanonicalDedupeKey(id);
          if (dk && seenKeys.has(dk)) continue;
          seen.add(id);
          if (dk) seenKeys.add(dk);
          combined.push(id);
        }
      }
      for (const rawId of this.postsById.keys()) {
        const id = this.resolveCanonicalPostId(rawId);
        if (!id || this.isKnownReply(id) || this.isKnownReply(rawId) || seen.has(id)) continue;
        const dk = this.getCanonicalDedupeKey(id);
        if (dk && seenKeys.has(dk)) continue;
        seen.add(id);
        if (dk) seenKeys.add(dk);
        combined.push(id);
      }
      combined.sort((a, b) => {
        const pa = this.entities.posts[a] || this.postsById.get(a);
        const pb = this.entities.posts[b] || this.postsById.get(b);
        return (pb?.timestamp || 0) - (pa?.timestamp || 0);
      });
      return combined;
    }

    registerReplyIds(ids) {
      let removed = false;
      const purgePks = new Set();
      for (const rawId of ids || []) {
        const sid = rawId ? String(rawId) : '';
        if (!sid) continue;
        const cid = this.resolveCanonicalPostId(sid);
        const ent = this.entities.posts[cid] || this.postsById.get(cid) || this.entities.posts[sid] || this.postsById.get(sid);
        const pk = extractCanonicalPk(ent) || extractCanonicalPk(cid) || extractCanonicalPk(sid);
        if (pk) {
          purgePks.add(pk);
          if (this.knownReplyPks.has(pk)) this.knownReplyPks.delete(pk);
          this.knownReplyPks.add(pk);
        }
        for (const rid of [sid, cid]) {
          if (!rid) continue;
          if (this.knownReplyIds.has(rid)) this.knownReplyIds.delete(rid);
          this.knownReplyIds.add(rid);
          if (this.postsById.delete(rid)) removed = true;
        }
      }
      const matchesReply = (itemId) => {
        if (!itemId) return false;
        const str = String(itemId);
        if (this.knownReplyIds.has(str)) return true;
        if (purgePks.size) {
          const itemEnt = this.entities.posts[str] || this.postsById.get(str);
          const itemPk = extractCanonicalPk(itemEnt) || extractCanonicalPk(str);
          if (itemPk && purgePks.has(itemPk)) return true;
        }
        return false;
      };
      if (purgePks.size) {
        for (const postId of Array.from(this.postsById.keys())) {
          if (matchesReply(postId) && this.postsById.delete(postId)) removed = true;
        }
      }
      for (const list of Object.values(this.collections.feedsByKey || {})) {
        if (!Array.isArray(list)) continue;
        for (let i = list.length - 1; i >= 0; i--) {
          if (matchesReply(list[i])) {
            list.splice(i, 1);
            removed = true;
          }
        }
      }
      for (const kind of FEED_KINDS) {
        const list = this.feeds[kind];
        if (!list) continue;
        for (let i = list.length - 1; i >= 0; i--) {
          if (matchesReply(list[i])) {
            list.splice(i, 1);
            removed = true;
          }
        }
      }
      while (this.knownReplyIds.size > MAX_KNOWN_REPLY_IDS) {
        const oldest = this.knownReplyIds.values().next();
        if (oldest.done) break;
        this.knownReplyIds.delete(oldest.value);
      }
      while (this.knownReplyPks.size > MAX_KNOWN_REPLY_IDS) {
        const oldest = this.knownReplyPks.values().next();
        if (oldest.done) break;
        this.knownReplyPks.delete(oldest.value);
      }
      return removed;
    }

    _normalizeReplySort(sortOrder) {
      return String(sortOrder || '').trim().toUpperCase() === 'RECENT' ? 'RECENT' : 'TOP';
    }

    getReplySort(postId) {
      if (!postId) return 'TOP';
      return this.replySortByPostId.get(String(postId)) || 'TOP';
    }

    setReplySort(postId, sortOrder) {
      const norm = this._normalizeReplySort(sortOrder);
      if (!postId) return norm;
      this.replySortByPostId.set(String(postId), norm);
      return norm;
    }

    getCachedRepliesForSort(postId, sortOrder) {
      if (!postId) return null;
      const key = `${String(postId)}:${this._normalizeReplySort(sortOrder)}`;
      return this.replyCacheByPostAndSort.get(key) || null;
    }

    saveReplySortCache(postId, sortOrder = null, replyIds = null, pageInfo = null) {
      if (!postId) return;
      const pid = String(postId);
      const norm = this._normalizeReplySort(sortOrder || this.getReplySort(pid));
      const key = `${pid}:${norm}`;
      const ids = Array.isArray(replyIds)
        ? replyIds.map((id) => String(id)).filter(Boolean)
        : (Array.isArray(this.collections.repliesByPostId[pid]) ? this.collections.repliesByPostId[pid].slice() : []);
      const srcPage = pageInfo || this.getReplyPageInfo(pid);
      const normPage = {
        endCursor: srcPage?.endCursor ? String(srcPage.endCursor) : '',
        hasNextPage: Boolean(srcPage?.hasNextPage && srcPage?.endCursor),
        loadingMore: false
      };
      if (this.replyCacheByPostAndSort.has(key)) this.replyCacheByPostAndSort.delete(key);
      this.replyCacheByPostAndSort.set(key, { replyIds: ids, pageInfo: normPage });
      while (this.replyCacheByPostAndSort.size > 200) {
        const oldest = this.replyCacheByPostAndSort.keys().next();
        if (oldest.done) break;
        this.replyCacheByPostAndSort.delete(oldest.value);
      }
    }

    replaceDetailReplies(postId, replies, pageInfo = null, sortOrder = null) {
      if (!postId) return { replies: [], changed: false, pageInfo: null, sortOrder: 'TOP' };
      const pid = String(postId);
      const normSort = sortOrder ? this.setReplySort(pid, sortOrder) : this.getReplySort(pid);
      const list = (replies || []).filter((r) => r && r.id);
      if (list.length) {
        this.upsertEntities({ posts: list });
      }
      const nextPage = {
        endCursor: pageInfo?.endCursor ? String(pageInfo.endCursor) : '',
        hasNextPage: Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor),
        loadingMore: false
      };
      const res = this.commitReplies(pid, list.map((r) => r.id), { merge: false, pageInfo: nextPage });
      this.saveReplySortCache(pid, normSort, this.collections.repliesByPostId[pid] || [], nextPage);
      return { replies: res.replies, changed: res.changed, pageInfo: nextPage, sortOrder: normSort };
    }

    mergeDetailReplies(mainId, incoming) {
      const list = (incoming || []).filter((r) => r && r.id);
      if (list.length) {
        this.upsertEntities({ posts: list });
      }
      const res = this.commitReplies(mainId, list.map((r) => r.id), { merge: true });
      return { replies: res.replies, changed: res.changed };
    }

    ingestFeed(feedKind, posts) {
      const kind = Object.prototype.hasOwnProperty.call(this.feeds, feedKind) ? feedKind : 'for_you';
      const valid = [];
      let addedCount = 0;

      for (const post of posts || []) {
        if (!post || !post.id) continue;
        if (this.isKnownReply(post.id, post)) continue;
        const cid = this.resolveCanonicalPostId(post.id);
        const pk = extractCanonicalPk(post);
        const exists = this.postsById.has(cid) || Boolean(pk && this._postIdByPk.has(pk));
        if (!exists) {
          addedCount += 1;
        }
        valid.push(post);
      }

      const entRes = this.upsertEntities({ posts: valid });
      const feedRes = this.commitFeed(valid.map((p) => this.resolveCanonicalPostId(p.id)), { append: true, feedKind: kind });

      return {
        feedKind: kind,
        changed: Boolean(entRes.changed || feedRes.changed),
        readingChanged: Boolean(entRes.readingChanged),
        addedCount
      };
    }

    getAllCachedPosts() {
      return this.getFolderFeedIds('__all__')
        .map((id) => this.getPost(id))
        .filter(Boolean);
    }

    subscribe(sliceOrFn, maybeListener) {
      if (typeof sliceOrFn === 'string' && typeof maybeListener === 'function') {
        const set = this._sliceListeners[sliceOrFn];
        if (!set) return () => {};
        set.add(maybeListener);
        this._listenerLastRev.set(maybeListener, this._sliceRevs[sliceOrFn] || 0);
        return () => {
          set.delete(maybeListener);
        };
      }
      if (typeof sliceOrFn !== 'function') return () => {};
      this._listeners.add(sliceOrFn);
      return () => {
        this._listeners.delete(sliceOrFn);
      };
    }

    notify(dirtySet) {
      const dirty = dirtySet instanceof Set
        ? dirtySet
        : new Set(Array.isArray(dirtySet) ? dirtySet : (dirtySet ? [dirtySet] : []));
      for (const fn of this._listeners) {
        try {
          fn(dirty, this);
        } catch (_) {}
      }
    }
  }

  Store.normalizeFeedKey = normalizeFeedKey;
  Store.getActive = () => activeStore;
  Store.getActiveFeedKey = () => (activeStore ? activeStore.getActiveFeedKey() : 'for_you');
  Store.setActiveFeedKey = (feedKey, opts) => (activeStore ? activeStore.setActiveFeedKey(feedKey, opts) : 'for_you');
  Store.getPost = (id) => (activeStore ? activeStore.getPost(id) : null);
  Store.getFeedIds = (feedKey) => (activeStore ? activeStore.getFeedIds(feedKey) : []);
  Store.getFeedPosts = (feedKey) => (activeStore ? activeStore.getFeedPosts(feedKey) : []);
  Store.ingestBatch = (batch, opts) => (
    activeStore ? activeStore.ingestBatch(batch, opts) : queueEarlyOp('ingestBatch', [batch, opts])
  );
  Store.exportStandardJson = () => (
    activeStore ? activeStore.exportStandardJson() : null
  );
  Store.upsertEntities = (payload) => (
    activeStore ? activeStore.upsertEntities(payload) : queueEarlyOp('upsertEntities', [payload])
  );
  Store.upsertDmData = (payload) => (
    activeStore ? activeStore.upsertDmData(payload) : queueEarlyOp('upsertDmData', [payload])
  );
  Store.getDmThreads = () => (activeStore ? activeStore.getDmThreads() : []);
  Store.getDmMessages = (threadId) => (activeStore ? activeStore.getDmMessages(threadId) : []);
  Store.removeDmMessage = (threadId, msgId, opts) => (activeStore ? activeStore.removeDmMessage(threadId, msgId, opts) : false);
  Store.getDmUnreadCount = () => (activeStore ? activeStore.getDmUnreadCount() : 0);
  Store.markDmThreadRead = (threadId) => (activeStore ? activeStore.markDmThreadRead(threadId) : false);
  Store.commitFeed = (orderedIds, opts) => (
    activeStore ? activeStore.commitFeed(orderedIds, opts) : queueEarlyOp('commitFeed', [orderedIds, opts])
  );
  Store.commitReplies = (parentId, orderedReplyIds, opts) => (
    activeStore ? activeStore.commitReplies(parentId, orderedReplyIds, opts) : queueEarlyOp('commitReplies', [parentId, orderedReplyIds, opts])
  );
  Store.insertSubmittedReply = (parentId, replyPost, opts) => (
    activeStore ? activeStore.insertSubmittedReply(parentId, replyPost, opts) : { ok: false, added: false, replies: [] }
  );
  Store.applyOptimisticLike = (postId, liked, likes, ttlMs, likesLabel) => (
    activeStore ? activeStore.applyOptimisticLike(postId, liked, likes, ttlMs, likesLabel) : null
  );
  Store.reconcileLikeMutation = (postId, result) => (
    activeStore ? activeStore.reconcileLikeMutation(postId, result) : { rolledBack: false }
  );
  Store.applyOptimisticRepost = (postId, reposted, reposts, ttlMs, repostsLabel) => (
    activeStore ? activeStore.applyOptimisticRepost(postId, reposted, reposts, ttlMs, repostsLabel) : null
  );
  Store.reconcileRepostMutation = (postId, result) => (
    activeStore ? activeStore.reconcileRepostMutation(postId, result) : { rolledBack: false }
  );
  Store.applyOptimisticSave = (postId, isSaved, ttlMs) => (
    activeStore ? activeStore.applyOptimisticSave(postId, isSaved, ttlMs) : null
  );
  Store.reconcileSaveMutation = (postId, result) => (
    activeStore ? activeStore.reconcileSaveMutation(postId, result) : { rolledBack: false }
  );
  Store.reconcileReplyMutation = (parentId, realReplyPost, result) => (
    activeStore ? activeStore.reconcileReplyMutation(parentId, realReplyPost, result) : { rolledBack: false }
  );
  Store.getReplyPageInfo = (postId) => (
    activeStore ? activeStore.getReplyPageInfo(postId) : null
  );
  Store.setReplyPageLoading = (postId, loadingMore) => (
    activeStore ? activeStore.setReplyPageLoading(postId, loadingMore) : undefined
  );
  Store.getReplySort = (postId) => (
    activeStore ? activeStore.getReplySort(postId) : 'TOP'
  );
  Store.setReplySort = (postId, sortOrder) => (
    activeStore ? activeStore.setReplySort(postId, sortOrder) : 'TOP'
  );
  Store.saveReplySortCache = (postId, sortOrder, replyIds, pageInfo) => (
    activeStore ? activeStore.saveReplySortCache(postId, sortOrder, replyIds, pageInfo) : undefined
  );
  Store.replaceDetailReplies = (postId, replies, pageInfo, sortOrder) => (
    activeStore ? activeStore.replaceDetailReplies(postId, replies, pageInfo, sortOrder) : { replies: [], changed: false, pageInfo: null, sortOrder: 'TOP' }
  );
  Store.commitFeedPageInfo = (feedKey, pageInfo, opts) => (
    activeStore ? activeStore.commitFeedPageInfo(feedKey, pageInfo, opts) : { changed: false }
  );
  Store.getFeedPageInfo = (feedKey) => (
    activeStore ? activeStore.getFeedPageInfo(feedKey) : null
  );
  Store.setFeedPageLoading = (feedKey, loadingMore) => (
    activeStore ? activeStore.setFeedPageLoading(feedKey, loadingMore) : undefined
  );
  Store.subscribe = (sliceOrFn, listener) => (
    activeStore ? activeStore.subscribe(sliceOrFn, listener) : () => {}
  );

  TCO.Store = Store;
})();
