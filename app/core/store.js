(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const FEED_KINDS = ['for_you', 'following', 'liked', 'saved'];
  const MAX_KNOWN_REPLY_IDS = 2000;
  const MAX_KNOWN_POST_IDS = 2000;
  const MAX_READ_IDS = 500;
  const READ_IDS_STORAGE_KEY = 'tco-read-post-ids';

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

  class Store {
    constructor(config = {}) {
      this.config = { ...TCO.DEFAULT_CONFIG, ...(config || {}) };

      this.rail = 'mail';
      this.folder = 'for_you';
      this.readingOverlay = null;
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

      this.readIds = new Set(loadPersistedReadIds());
      this.readPostIds = this.readIds;
      this.knownPostIds = new Set();
      this.hasUserSelectedPost = false;
      this.unlockedMediaKeys = new Set();
      this.flaggedIds = new Set();
      this.deletedIds = new Set();
      this.sentIds = new Set();
      this.revealedIds = new Set();
      this.summaryIds = new Set();
      this.repliesOpenIds = new Set();
      this.repliesById = new Map();
      this.knownReplyIds = new Set();

      this.selectedId = null;
      this.detailPost = null;
      this.detailReplies = [];

      this.searchQuery = '';
      this.sortOrder = 'default';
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
      this.dmLastMsgCount = 0;
      this.dmBusy = false;

      this.selectedContactHandle = null;

      this.loadingMore = false;
      this.loadingReplyId = null;
      this.loadingReplyStartedAt = 0;
      this.openedDetailFromFeed = false;
      this.lastPageType = '';

      this._listeners = new Set();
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

    getPost(id) {
      if (!id) return null;
      const found = this.postsById.get(id);
      if (found) return found;
      if (this.detailPost && this.detailPost.id === id) return this.detailPost;
      return null;
    }

    getSelectedPost() {
      return this.getPost(this.selectedId);
    }

    findPostById(id) {
      if (!id) return null;
      const direct = this.postsById.get(id);
      if (direct) return direct;
      if (this.detailPost && this.detailPost.id === id) return this.detailPost;
      const inDetail = this.detailReplies.find((r) => r && r.id === id);
      if (inDetail) return inDetail;
      for (const list of this.repliesById.values()) {
        const hit = list?.find?.((r) => r && r.id === id);
        if (hit) return hit;
      }
      return null;
    }

    getFolderFeedIds(folderId) {
      if (Object.prototype.hasOwnProperty.call(this.feeds, folderId)) {
        return this.feeds[folderId].slice();
      }
      const seen = new Set();
      const combined = [];
      for (const kind of FEED_KINDS) {
        const list = this.feeds[kind] || [];
        for (const id of list) {
          if (!seen.has(id) && this.postsById.has(id)) {
            seen.add(id);
            combined.push(id);
          }
        }
      }
      for (const id of this.postsById.keys()) {
        if (this.knownReplyIds.has(id)) continue;
        if (!seen.has(id)) {
          seen.add(id);
          combined.push(id);
        }
      }
      combined.sort((a, b) => {
        const pa = this.postsById.get(a);
        const pb = this.postsById.get(b);
        return (pb?.timestamp || 0) - (pa?.timestamp || 0);
      });
      return combined;
    }

    registerReplyIds(ids) {
      let removed = false;
      for (const rawId of ids || []) {
        const id = rawId ? String(rawId) : '';
        if (!id) continue;
        if (this.knownReplyIds.has(id)) this.knownReplyIds.delete(id);
        this.knownReplyIds.add(id);
        if (this.postsById.delete(id)) removed = true;
        for (const kind of FEED_KINDS) {
          const list = this.feeds[kind];
          if (!list) continue;
          const idx = list.indexOf(id);
          if (idx !== -1) {
            list.splice(idx, 1);
            removed = true;
          }
        }
      }
      while (this.knownReplyIds.size > MAX_KNOWN_REPLY_IDS) {
        const oldest = this.knownReplyIds.values().next();
        if (oldest.done) break;
        this.knownReplyIds.delete(oldest.value);
      }
      return removed;
    }

    mergeDetailReplies(mainId, incoming) {
      const prevReplies = this.repliesById.get(mainId) || [];
      const merged = prevReplies.slice();
      const indexById = new Map();
      merged.forEach((r, idx) => {
        if (r?.id) indexById.set(r.id, idx);
      });

      let changed = false;
      for (const raw of incoming || []) {
        if (!raw?.id) continue;
        if (indexById.has(raw.id)) {
          const idx = indexById.get(raw.id);
          const prev = merged[idx];
          const next = TCO.Schema?.preserveVideoPosters
            ? TCO.Schema.preserveVideoPosters(prev, raw)
            : raw;
          const itemChanged = TCO.Schema?.hasPostChanged
            ? TCO.Schema.hasPostChanged(prev, next)
            : prev !== next;
          if (itemChanged) {
            merged[idx] = next;
            changed = true;
          }
        } else {
          indexById.set(raw.id, merged.length);
          merged.push(raw);
          changed = true;
        }
      }

      return { replies: merged, changed };
    }

    ingestFeed(feedKind, posts) {
      const kind = Object.prototype.hasOwnProperty.call(this.feeds, feedKind) ? feedKind : 'for_you';
      const bucket = this.feeds[kind];
      const bucketSet = new Set(bucket);
      let changed = false;
      let readingChanged = false;
      let addedCount = 0;

      for (const post of posts || []) {
        if (!post || !post.id) continue;
        this.knownPostIds.add(post.id);
        if (this.knownPostIds.size > MAX_KNOWN_POST_IDS) {
          const oldest = this.knownPostIds.values().next();
          if (!oldest.done) this.knownPostIds.delete(oldest.value);
        }
        if (this.knownReplyIds.has(post.id)) continue;
        const prev = this.postsById.get(post.id);
        if (!prev) {
          this.postsById.set(post.id, post);
          changed = true;
          addedCount += 1;
        } else {
          let merged = TCO.Schema?.preserveVideoPosters
            ? TCO.Schema.preserveVideoPosters(prev, post)
            : post;
          if (prev.timestamp > 0 && (!merged.timestamp || merged.timestamp <= 0)) {
            merged = {
              ...merged,
              timestamp: prev.timestamp,
              rawTime: merged.rawTime || prev.rawTime
            };
          }
          const postChanged = TCO.Schema?.hasPostChanged
            ? TCO.Schema.hasPostChanged(prev, merged)
            : prev !== merged;
          if (postChanged) {
            this.postsById.set(post.id, merged);
            changed = true;
            if (this.selectedId === post.id) readingChanged = true;
          }
        }
        if (!bucketSet.has(post.id)) {
          bucket.push(post.id);
          bucketSet.add(post.id);
          changed = true;
        }
      }

      return { feedKind: kind, changed, readingChanged, addedCount };
    }

    getAllCachedPosts() {
      return this.getFolderFeedIds('__all__')
        .map((id) => this.postsById.get(id))
        .filter(Boolean);
    }

    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      this._listeners.add(fn);
      return () => {
        this._listeners.delete(fn);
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

  TCO.Store = Store;
})();
