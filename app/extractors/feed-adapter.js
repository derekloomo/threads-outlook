(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  const {
    postNodeIndex,
    expandBtnIndex,
    videoNodeIndex,
    sidebarNodeIndex,
    isForeign,
    ownedBy,
    controlLabel,
    plainTextNoSvg,
    extractCount
  } = U;

  const FEED_KINDS = new Set(['for_you', 'following', 'liked', 'saved']);
  const MAX_API_DETAIL_CACHE = 100;
  const API_DETAIL_TTL_MS = 60000;
  const PENDING_FEED_TTL_MS = 5000;
  const escapeRegex = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function normalizeFeedKey(key) {
    if (typeof TCO.Store?.normalizeFeedKey === 'function') {
      return TCO.Store.normalizeFeedKey(key);
    }
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  let pendingFeedTarget = null;
  let navSeq = 0;

  function getPendingFeedTarget() {
    if (!pendingFeedTarget) return null;
    if (Date.now() - pendingFeedTarget.ts > PENDING_FEED_TTL_MS) {
      pendingFeedTarget = null;
      return null;
    }
    return { key: pendingFeedTarget.key, ts: pendingFeedTarget.ts };
  }

  function clearPendingFeedTarget(key = '') {
    if (!pendingFeedTarget) return;
    if (!key || normalizeFeedKey(key) === pendingFeedTarget.key) {
      pendingFeedTarget = null;
    }
  }
  const apiDetailRepliesCache = new Map();
  const apiMediaPkByCode = new Map();
  const apiCodeByMediaPk = new Map();
  const apiFetchInFlight = new Map();
  const permalinkHydrateTs = new Map();
  const POST_DETAIL_PATH_RE = /^(?:\/@([^/]+))?\/(?:post|t)\/([A-Za-z0-9_-]+)(?:\/(?!(?:activity|likes|reposts|quotes)(?:\/|$)).*)?$/i;

  const DEFAULT_LIKE_QUERY = {
    friendlyName: 'useTHLikeMutationLikeMutation',
    docId: '30280654201621603',
    idKey: 'mediaID',
    variables: {
      requestData: {
        client_position: 0,
        container_module: 'ig_text_feed_timeline',
        query_text: null,
        search_session_id: null,
        serp_session_id: null,
        source_of_like: 'button'
      }
    }
  };
  const DEFAULT_UNLIKE_QUERY = {
    friendlyName: 'useTHLikeMutationUnlikeMutation',
    docId: '41866168996315153',
    idKey: 'mediaID',
    variables: {
      requestData: {
        container_module: 'ig_text_feed_timeline',
        query_text: null,
        search_session_id: null
      }
    }
  };
  const DEFAULT_SAVE_QUERY = {
    friendlyName: 'useBarcelonaSaveMutationSaveMutation',
    docId: '29589152237370538',
    variables: { entry_point: 'feed_ufi', module: 'ig_text_feed_timeline' },
    idKey: 'media_id'
  };
  const DEFAULT_UNSAVE_QUERY = {
    friendlyName: 'useBarcelonaSaveMutationUnsaveMutation',
    docId: '29002350549447790',
    variables: { module: 'ig_text_feed_timeline' },
    idKey: 'media_id'
  };
  const DEFAULT_BARCELONA_PV_FLAGS = {
    __relay_internal__pv__BarcelonaIsLoggedInrelayprovider: true,
    __relay_internal__pv__BarcelonaHasProfileSelfReplyContextrelayprovider: false,
    __relay_internal__pv__BarcelonaHasInlineReplyComposerrelayprovider: false,
    __relay_internal__pv__BarcelonaIsReplyApprovalEnabledrelayprovider: false,
    __relay_internal__pv__BarcelonaIsReplyApprovalsConsumptionEnabledrelayprovider: false,
    __relay_internal__pv__BarcelonaHasEventBadgerelayprovider: false,
    __relay_internal__pv__BarcelonaIsSearchDiscoveryEnabledrelayprovider: false,
    __relay_internal__pv__BarcelonaHasPodcastBadgerelayprovider: false,
    __relay_internal__pv__BarcelonaHasCommunityBadgerelayprovider: false,
    __relay_internal__pv__BarcelonaHasSelfThreadCountrelayprovider: false,
    __relay_internal__pv__HasTagBadgeWebrelayprovider: false,
    __relay_internal__pv__BarcelonaHasDeepDiverelayprovider: false,
    __relay_internal__pv__BarcelonaHasGhostPostConsumptionrelayprovider: false,
    __relay_internal__pv__BarcelonaHasSpoilerStylingInforelayprovider: true,
    __relay_internal__pv__BarcelonaHasGhostPostRepliesCreationrelayprovider: false,
    __relay_internal__pv__BarcelonaHasDearAlgoConsumptionrelayprovider: false,
    __relay_internal__pv__BarcelonaHasGameScoreSharerelayprovider: false,
    __relay_internal__pv__BarcelonaHasTopicTagsrelayprovider: true,
    __relay_internal__pv__BarcelonaIsMemberOfCommunitiesrelayprovider: false,
    __relay_internal__pv__BarcelonaShouldShowFediverseM1Featuresrelayprovider: true,
    __relay_internal__pv__BarcelonaHasInlineReplyBadgesrelayprovider: false,
    __relay_internal__pv__BarcelonaIsInternalUserrelayprovider: false,
    __relay_internal__pv__BarcelonaHasPermalinkInlineExpansionrelayprovider: true
  };
  const DEFAULT_SAVED_PAGE_QUERY = {
    friendlyName: 'BarcelonaSavedPageRefetchableQuery',
    docId: '29558240287163192',
    cursorKey: 'after',
    variables: {
      first: 8,
      ...DEFAULT_BARCELONA_PV_FLAGS
    }
  };
  const DEFAULT_LIKED_PAGE_QUERY = {
    friendlyName: 'BarcelonaLikedPageRefetchableQuery',
    docId: '30005957508997251',
    cursorKey: 'after',
    variables: {
      first: 8,
      ...DEFAULT_BARCELONA_PV_FLAGS
    }
  };
  const feedMoreInFlight = new Map();
  const feedRefreshInFlight = new Map();

  const DEFAULT_POST_PAGE_DOWNWARD_QUERY = {
    friendlyName: 'BarcelonaPostPageDownwardQuery',
    docId: '42055502267381915',
    filterType: 'all',
    pvFlags: {
      __relay_internal__pv__BarcelonaHasActivityFeedTaskViewrelayprovider: false,
      __relay_internal__pv__BarcelonaHasPermalinkReplyToReplyComposerrelayprovider: false,
      __relay_internal__pv__BarcelonaHasDearAlgoConsumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaHasMetaAiContentAttachmentsrelayprovider: false,
      __relay_internal__pv__BarcelonaHasMWRConsumptionrelayprovider: false,
      __relay_internal__pv__BarcelonaShouldFetchPostAuthorFullNamerelayprovider: false,
      __relay_internal__pv__BarcelonaIsLoggedInrelayprovider: true,
      __relay_internal__pv__BarcelonaMessagesHasLiveChatMessagingrelayprovider: true,
      __relay_internal__pv__BarcelonaHasEventBadgerelayprovider: false,
      __relay_internal__pv__BarcelonaHasAMAConsumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaMessagingHasMetaAIBotrelayprovider: true,
      __relay_internal__pv__BarcelonaHasMembersOnlyReplyConsumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaQuotedPostParentCaptionEnabledrelayprovider: true,
      __relay_internal__pv__BarcelonaHasNativeIGVideosrelayprovider: false,
      __relay_internal__pv__BarcelonaIsSearchDiscoveryEnabledrelayprovider: false,
      __relay_internal__pv__BarcelonaHasCommunitiesrelayprovider: true,
      __relay_internal__pv__BarcelonaHasCommunityHovercardsrelayprovider: false,
      __relay_internal__pv__BarcelonaHasGameScoreSharerelayprovider: true,
      __relay_internal__pv__BarcelonaHasMiddlemistConsumptionrelayprovider: false,
      __relay_internal__pv__BarcelonaHasPublicViewCountCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasRankedListsrelayprovider: true,
      __relay_internal__pv__BarcelonaHasCommunityEntityCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasCommunityIntroCardrelayprovider: false,
      __relay_internal__pv__BarcelonaHasCommunityChampionCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasCommunityFounderCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasScorecardCommunityrelayprovider: true,
      __relay_internal__pv__BarcelonaHasSportTeamAllegianceCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasStitchedAttachmentrelayprovider: false,
      __relay_internal__pv__BarcelonaHasMessagingrelayprovider: true,
      __relay_internal__pv__BarcelonaHasProfileUpdatePostrelayprovider: true,
      __relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider: false,
      __relay_internal__pv__BarcelonaHasThreadsFriendsApplicationrelayprovider: true,
      __relay_internal__pv__BarcelonaHasSpoilersDwellrelayprovider: true,
      __relay_internal__pv__BarcelonaOptionalCookiesEnabledrelayprovider: true,
      __relay_internal__pv__BarcelonaHasUnseenRepliesrelayprovider: false,
      __relay_internal__pv__BarcelonaHasWebFaviconsrelayprovider: false,
      __relay_internal__pv__BarcelonaIsCrawlerrelayprovider: false,
      __relay_internal__pv__BarcelonaHasDearAlgoWebProductionrelayprovider: false,
      __relay_internal__pv__BarcelonaHasCommunityTopContributorsrelayprovider: false,
      __relay_internal__pv__BarcelonaIsDesktoprelayprovider: true,
      __relay_internal__pv__BarcelonaHasTopLevelSaveButtonrelayprovider: true,
      __relay_internal__pv__BarcelonaHasUFINotInterestedrelayprovider: false,
      __relay_internal__pv__BarcelonaHasReactionsUFIrelayprovider: false,
      __relay_internal__pv__BarcelonaHasCustomLikesConsumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaHasReactionsWebRolloutrelayprovider: false,
      __relay_internal__pv__BarcelonaHasReactionsConsumptionrelayprovider: false,
      __relay_internal__pv__BarcelonaHasViewerRepliedrelayprovider: true,
      __relay_internal__pv__BarcelonaHasPrivateRepliesDeprecationrelayprovider: true,
      __relay_internal__pv__BarcelonaHasGhostPostEmojiActivationrelayprovider: false,
      __relay_internal__pv__BarcelonaHasGhostPostProductionrelayprovider: true,
      __relay_internal__pv__BarcelonaHasKeyboardShortcutsrelayprovider: true,
      __relay_internal__pv__BarcelonaHasNewsletterLinkPreviewrelayprovider: false,
      __relay_internal__pv__BarcelonaHasMiddlemistCreationrelayprovider: false,
      __relay_internal__pv__BarcelonaIsLoggedOutShareTestEnabledrelayprovider: true,
      __relay_internal__pv__BarcelonaHasAdditionalLikeCountrelayprovider: false,
      __relay_internal__pv__BarcelonaHasPodcastTranscriptConsumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaHasPodcastV2Consumptionrelayprovider: true,
      __relay_internal__pv__BarcelonaHasInsightsMetricShareCardrelayprovider: false,
      __relay_internal__pv__BarcelonaHasPublicViewCountShareCardrelayprovider: true,
      __relay_internal__pv__BarcelonaHasScorecardReminderrelayprovider: true,
      __relay_internal__pv__BarcelonaShouldShowFediverseM075Featuresrelayprovider: true,
      __relay_internal__pv__BarcelonaIsInternalUserrelayprovider: false,
      __relay_internal__pv__BarcelonaHasPermalinkIndentationrelayprovider: true
    }
  };

  const relaySessionCache = {
    lsd: null,
    fbDtsg: null,
    pvFlags: Object.create(null),
    postDetailQuery: null,
    postPageDownwardQuery: null,
    postPageDefaultSortOrder: '',
    replyPageQuery: null,
    forYouPageQuery: null,
    followingPageQuery: null,
    savedPageQuery: null,
    likedPageQuery: null,
    likeQuery: null,
    unlikeQuery: null,
    repostQuery: null,
    unrepostQuery: null,
    saveQuery: null,
    unsaveQuery: null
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

  function setBoundedMap(map, key, val, limit = 800) {
    if (!key) return;
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > limit) {
      const oldest = map.keys().next();
      if (oldest.done) break;
      map.delete(oldest.value);
    }
  }

  function findCursorKey(vars) {
    if (!vars || typeof vars !== 'object') return '';
    for (const k of ['after', 'cursor', 'end_cursor', 'paging_cursor']) {
      if (Object.prototype.hasOwnProperty.call(vars, k)) return k;
    }
    return '';
  }

  function findPostDetailIdKey(vars) {
    if (!vars || typeof vars !== 'object') return '';
    for (const k of ['postID', 'postId', 'post_id', 'mediaID', 'mediaId', 'media_id', 'target_post_id', 'id', 'code']) {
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

  function getReplyQueryPriority(friendlyName) {
    const name = String(friendlyName || '');
    if (/BarcelonaPostPageDirectRepliesRefetchQuery/i.test(name)) return 3;
    if (/BarcelonaPostPageDownwardQuery/i.test(name)) return 2;
    return 1;
  }

  function updateRelaySessionCache(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (meta.lsd) relaySessionCache.lsd = String(meta.lsd);
    if (meta.fbDtsg) relaySessionCache.fbDtsg = String(meta.fbDtsg);
    if (meta.ok !== false && meta.variables && typeof meta.variables === 'object') {
      for (const [vk, vv] of Object.entries(meta.variables)) {
        if (vk.startsWith('__relay_internal__pv__')) {
          relaySessionCache.pvFlags[vk] = vv;
        }
      }
    }
    if (
      meta.friendlyName &&
      meta.docId &&
      meta.variables &&
      typeof meta.variables === 'object'
    ) {
      if (/BarcelonaSavedPageRefetch|SavedPage.*Refetch|Saved.*Pagination/i.test(meta.friendlyName)) {
        relaySessionCache.savedPageQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables,
          cursorKey: findCursorKey(meta.variables) || 'after'
        };
      } else if (/BarcelonaLikedPageRefetch|LikedPage.*Refetch|Liked.*Pagination/i.test(meta.friendlyName)) {
        relaySessionCache.likedPageQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables,
          cursorKey: findCursorKey(meta.variables) || 'after'
        };
      } else if (
        meta.ok !== false &&
        !/Mutation|Saved|Liked|PostPage|Replies|Search|Messages|Slide|Direct|Profile|User|Activity|Notification/i.test(meta.friendlyName)
      ) {
        if (/BarcelonaFollowing|FollowingFeed|Following.*Pagination|FollowingTimeline/i.test(meta.friendlyName)) {
          relaySessionCache.followingPageQuery = {
            friendlyName: String(meta.friendlyName),
            docId: String(meta.docId),
            variables: meta.variables,
            cursorKey: findCursorKey(meta.variables) || 'after'
          };
        } else if (/BarcelonaFeedQuery|BarcelonaForYou|ForYou|HomeTimeline|FeedPagination|BarcelonaFeed.*Refetch/i.test(meta.friendlyName)) {
          relaySessionCache.forYouPageQuery = {
            friendlyName: String(meta.friendlyName),
            docId: String(meta.docId),
            variables: meta.variables,
            cursorKey: findCursorKey(meta.variables) || 'after'
          };
        }
      }
    }
    if (
      meta.friendlyName === 'BarcelonaPostPageDownwardQuery' ||
      String(meta.docId || '') === DEFAULT_POST_PAGE_DOWNWARD_QUERY.docId
    ) {
      const vars = meta.variables && typeof meta.variables === 'object' ? { ...meta.variables } : {};
      relaySessionCache.postPageDownwardQuery = {
        friendlyName: String(meta.friendlyName || DEFAULT_POST_PAGE_DOWNWARD_QUERY.friendlyName),
        docId: String(meta.docId || DEFAULT_POST_PAGE_DOWNWARD_QUERY.docId),
        variables: vars,
        cursorKey: findCursorKey(vars) || 'after'
      };
      if (typeof vars.sortOrder === 'string') {
        const so = vars.sortOrder.trim();
        if (so && so.toUpperCase() !== 'RECENT') {
          relaySessionCache.postPageDefaultSortOrder = so;
        }
      }
    }
    if (
      meta.friendlyName &&
      /BarcelonaPostPageDirectRepliesRefetchQuery|BarcelonaPostPageDownwardQuery|PostPage|Replies|Thread/i.test(meta.friendlyName) &&
      meta.docId &&
      meta.variables &&
      typeof meta.variables === 'object'
    ) {
      const detailIdKey = findPostDetailIdKey(meta.variables);
      if (detailIdKey) {
        relaySessionCache.postDetailQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables,
          idKey: detailIdKey
        };
      }
      if (/BarcelonaPostPageDirectRepliesRefetchQuery|BarcelonaPostPageDownwardQuery|PostPage.*Refetchable|Replies|Thread/i.test(meta.friendlyName)) {
        const explicitCursorKey = findCursorKey(meta.variables);
        const cursorKey = explicitCursorKey || 'after';
        const idKey = detailIdKey || 'postID';
        const nextPriority = getReplyQueryPriority(meta.friendlyName);
        const prev = relaySessionCache.replyPageQuery;
        const prevPriority = prev ? getReplyQueryPriority(prev.friendlyName) : 0;
        const shouldReplace =
          !prev ||
          nextPriority > prevPriority ||
          (nextPriority === prevPriority && (Boolean(explicitCursorKey) || !prev.hasExplicitCursor));
        if (shouldReplace) {
          relaySessionCache.replyPageQuery = {
            friendlyName: String(meta.friendlyName),
            docId: String(meta.docId),
            variables: meta.variables,
            cursorKey,
            idKey,
            hasExplicitCursor: Boolean(explicitCursorKey)
          };
        }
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
      } else if (/RemoveRepostMutation|UnrepostMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unrepostQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/RepostMutation/i.test(meta.friendlyName)) {
        relaySessionCache.repostQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/UnsaveMutation/i.test(meta.friendlyName)) {
        relaySessionCache.unsaveQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      } else if (/SaveMutation/i.test(meta.friendlyName)) {
        relaySessionCache.saveQuery = {
          friendlyName: String(meta.friendlyName),
          docId: String(meta.docId),
          variables: meta.variables && typeof meta.variables === 'object' ? meta.variables : {},
          idKey: findLikeIdKey(meta.variables)
        };
      }
    }
  }

  function ensureRelayTokens() {
    if (relaySessionCache.lsd && relaySessionCache.fbDtsg) return;
    if (typeof document === 'undefined') return;
    try {
      if (!relaySessionCache.fbDtsg) {
        const dtsgInput = document.querySelector?.('input[name="fb_dtsg"]');
        if (dtsgInput?.value) relaySessionCache.fbDtsg = String(dtsgInput.value);
      }
      const scripts = document.querySelectorAll?.('script[type="application/json"], script:not([src])') || [];
      for (const sc of scripts) {
        const raw = sc?.textContent || '';
        if (!raw) continue;
        if (!relaySessionCache.lsd) {
          const mLsd = raw.match(/"LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"lsd"\s*:\s*"([^"]+)"/);
          if (mLsd?.[1]) relaySessionCache.lsd = String(mLsd[1]);
        }
        if (!relaySessionCache.fbDtsg) {
          const mDtsg = raw.match(/"DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"DTSGInitData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
            raw.match(/"fb_dtsg"\s*:\s*"([^"]+)"/);
          if (mDtsg?.[1]) relaySessionCache.fbDtsg = String(mDtsg[1]);
        }
        if (relaySessionCache.lsd && relaySessionCache.fbDtsg) break;
      }
    } catch (_) {}
  }

  const FEED_ROUTES = {
    for_you: {
      path: '/',
      pathPat: /^\/(for_you\/?)?$/i,
      labelPat: /^(Home|For you|首頁|為你推薦)/i
    },
    following: {
      path: '/following',
      pathPat: /^\/following\/?$/i,
      labelPat: /^(Following|追蹤中)/i
    },
    liked: {
      path: '/liked',
      pathPat: /^\/liked\/?$/i,
      labelPat: /^(Liked|已讚好|說讚的內容|已按讚)/i
    },
    saved: {
      path: '/saved',
      pathPat: /^\/saved\/?$/i,
      labelPat: /^(Saved|已儲存|已收藏|珍藏)/i
    }
  };

  function getPageFeedKind() {
    const p = location.pathname || '/';
    if (/^\/messages(\/|$)/i.test(p)) return 'dm';
    if (POST_DETAIL_PATH_RE.test(p)) return 'detail';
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

  function getPostDetailInfo(pathname = location.pathname) {
    const m = String(pathname || '').match(POST_DETAIL_PATH_RE);
    return m ? { detailAuthor: m[1] || '', detailId: m[2] } : null;
  }

  function getPostDetailId() {
    return getPostDetailInfo()?.detailId || null;
  }

  function findPostNodeById(postId) {
    if (!postId || typeof document === 'undefined') return null;
    const cached = postNodeIndex.get(postId);
    if (cached && document.contains(cached)) return cached;
    const strictRe = new RegExp('(?:/@[^/]+)?/(?:post|t)/' + escapeRegex(postId) + '(?:/(?!(?:activity|likes|reposts|quotes)(?:/|$|\\?|#))[^?#]*)?(?:$|\\?|#)', 'i');
    for (const a of document.querySelectorAll('a[href*="/post/"], a[href*="/t/"]')) {
      if (isForeign(a) || a.closest('[hidden]')) continue;
      if (!strictRe.test(a.getAttribute('href') || '')) continue;
      const host = a.closest('[data-pressable-container="true"]');
      if (host && !isForeign(host)) {
        postNodeIndex.set(postId, host);
        return host;
      }
    }
    return null;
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
    if (!container) return out;
    const btns = Array.from(container.querySelectorAll('button, [role="button"]')).filter((b) => ownedBy(b, container));
    for (const b of btns) {
      const lbl = controlLabel(b);
      if (!lbl) continue;
      const num = extractCount(b);
      if (/^(Like|Unlike|讚|取消讚|喜歡|收回讚)/i.test(lbl)) {
        out.likeBtn = b;
        out.likesLabel = num;
        out.isLiked = /^(Unlike|取消讚|收回讚)/i.test(lbl);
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

  function readFeedOrDetailSnapshot() {
    const feedKind = getPageFeedKind();
    const detailId = getPostDetailId();
    const store = TCO.Store?.getActive?.() || null;

    if (detailId) {
      let mainPost = store?.getPost?.(detailId) || null;
      if (!mainPost) {
        ensurePermalinkHydrated(detailId);
        mainPost = store?.getPost?.(detailId) || null;
      }
      const replies = store?.getReplies?.(detailId) || [];
      return {
        schemaVersion: TCO.Schema.SCHEMA_VERSION,
        pageType: mainPost ? 'detail' : 'detail-loading',
        feedKind,
        detailId,
        mainPost,
        replies,
        sidebar: { trending: store?.sidebarTrending || [], suggested: store?.sidebarSuggested || [] }
      };
    }

    const targetFeedKind = FEED_KINDS.has(feedKind)
      ? feedKind
      : (store?.getActiveFeedKey?.() || 'for_you');
    const posts = store?.getFeedPosts?.(targetFeedKind) || [];
    return {
      schemaVersion: TCO.Schema.SCHEMA_VERSION,
      pageType: 'feed',
      feedKind,
      posts,
      sidebar: { trending: store?.sidebarTrending || [], suggested: store?.sidebarSuggested || [] }
    };
  }

  function indexBatchPostPks(batch) {
    const posts = batch?.entities?.posts || {};
    for (const post of Object.values(posts)) {
      if (!post?.id || !post?.pk) continue;
      setBoundedMap(apiMediaPkByCode, post.id, post.pk, 800);
      setBoundedMap(apiCodeByMediaPk, post.pk, post.id, 800);
    }
  }

  function cacheDetailRepliesFromBatch(batch, detailId) {
    if (!detailId || !batch) return null;
    const replyIds = batch.collections?.repliesByPostId?.[detailId] || [];
    const ancIds = batch.collections?.ancestorsByPostId?.[detailId] || [];
    const mainPost = batch.entities?.posts?.[detailId] || null;
    const replies = replyIds.map((rid) => batch.entities?.posts?.[rid]).filter(Boolean);
    const ancestors = ancIds.map((aid) => batch.entities?.posts?.[aid]).filter(Boolean);
    const pageInfo = batch.collections?.replyPageInfoByPostId?.[detailId] || null;

    if (mainPost || replies.length > 0 || ancestors.length > 0 || pageInfo) {
      const prev = apiDetailRepliesCache.get(detailId);
      const mergedMap = new Map();
      for (const r of prev?.replies || []) {
        if (r?.id) mergedMap.set(r.id, r);
      }
      for (const r of replies) {
        if (r?.id) mergedMap.set(r.id, r);
      }
      const mergedReplies = Array.from(mergedMap.values());

      const ancMap = new Map();
      for (const a of prev?.ancestors || []) {
        if (a?.id) ancMap.set(a.id, a);
      }
      for (const a of ancestors) {
        if (a?.id) ancMap.set(a.id, a);
      }
      const mergedAncestors = Array.from(ancMap.values());

      const entry = {
        mainPost: mainPost || prev?.mainPost || null,
        replies: mergedReplies,
        ancestors: mergedAncestors,
        pageInfo: pageInfo || prev?.pageInfo || null,
        fetchedAt: Date.now()
      };
      setBoundedMap(apiDetailRepliesCache, detailId, entry, MAX_API_DETAIL_CACHE);
      return entry;
    }
    return null;
  }

  function ingestParsedBatch(batch, { commitFeed = true, append = true, prepend = false, detailId = '' } = {}) {
    if (!batch || !batch.entities) return 0;
    const count =
      Object.keys(batch.entities.posts || {}).length +
      Object.keys(batch.entities.users || {}).length;
    const hasPageInfo =
      Object.keys(batch.collections?.replyPageInfoByPostId || {}).length > 0 ||
      Object.keys(batch.collections?.feedPageInfoByKey || {}).length > 0;
    if (!count && !hasPageInfo) return 0;

    indexBatchPostPks(batch);
    if (detailId) {
      cacheDetailRepliesFromBatch(batch, detailId);
    }
    TCO.Store?.ingestBatch?.(batch, { commitFeed, append: prepend ? false : append, prepend });
    return count;
  }

  function extractSjsScriptsFromHtml(html) {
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

  let likedHtmlInFlight = null;

  const SAVED_SCRIPT_INCLUDE_RE = /(BarcelonaSaved|SavedPageViewer|SavedPageRefetch|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved|saved_posts_connection|saved_media_connection)/i;
  const SAVED_SCRIPT_STRONG_RE = /(saved_posts|saved_media|xdt_api__v1__feed__saved)/i;
  const SAVED_SCRIPT_EXCLUDE_RE = /(BarcelonaRightPanel|BarcelonaLoggedOutRelatedPosts|SuggestedUsers|BarcelonaFeedQuery|BarcelonaForYou|FollowingFeed|BarcelonaLiked|liked_media|liked_posts|xdt_api__v1__feed__liked)/i;

  const LIKED_SCRIPT_INCLUDE_RE = /(liked_media|liked_posts|xdt_api__v1__feed__liked|BarcelonaLikedPageViewer|BarcelonaLikedPageRefetch)/i;
  const LIKED_SCRIPT_STRONG_RE = /(liked_media|liked_posts|xdt_api__v1__feed__liked)/i;
  const LIKED_SCRIPT_EXCLUDE_RE = /(BarcelonaSaved|saved_media|saved_posts|xdt_api__v1__feed__saved|BarcelonaFeedQuery|BarcelonaForYou|FollowingFeed|BarcelonaRightPanel|BarcelonaLoggedOutRelatedPosts|SuggestedUsers)/i;

  function isSavedScriptBlock(raw) {
    if (!raw || typeof raw !== 'string') return false;
    if (!SAVED_SCRIPT_INCLUDE_RE.test(raw)) return false;
    if (SAVED_SCRIPT_EXCLUDE_RE.test(raw) && !SAVED_SCRIPT_STRONG_RE.test(raw)) {
      return false;
    }
    return true;
  }

  function isLikedScriptBlock(raw) {
    if (!raw || typeof raw !== 'string') return false;
    if (!LIKED_SCRIPT_INCLUDE_RE.test(raw)) return false;
    if (LIKED_SCRIPT_EXCLUDE_RE.test(raw) && !LIKED_SCRIPT_STRONG_RE.test(raw)) {
      return false;
    }
    return true;
  }

  function stripPageInfoIfCursorPresent(batch, canonicalKey) {
    if (!batch?.collections?.feedPageInfoByKey) return;
    if (TCO.Store?.getFeedPageInfo?.(canonicalKey)?.endCursor) {
      delete batch.collections.feedPageInfoByKey[canonicalKey];
    }
  }

  function fetchLikedFeedFromHtml() {
    if (likedHtmlInFlight) return likedHtmlInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false });

    const likedUrl = `${getBaseOrigin()}/liked`;
    const task = fetch(likedUrl, {
      credentials: 'include',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl) || !resp || !resp.ok) {
          return { ok: false };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          extractFeedPageQueryFromBlocks('liked', html, blocks);
          const alreadyHasPosts = (TCO.Store?.getFeedPosts?.('liked')?.length || 0) > 0;
          let firstCommit = true;
          let totalLiked = 0;
          for (const raw of blocks) {
            if (!isLikedScriptBlock(raw)) continue;
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                json,
                { source: 'liked_sjs', friendlyName: 'BarcelonaLikedPageViewerQuery' },
                { feedKey: 'liked', pathname: '/liked', source: 'liked_sjs', strictCollection: true }
              );
              const likedLen = batch?.collections?.feedsByKey?.liked?.length || 0;
              if (likedLen > 0) {
                stripPageInfoIfCursorPresent(batch, 'liked');
                ingestParsedBatch(batch, { commitFeed: true, append: alreadyHasPosts || !firstCommit });
                firstCommit = false;
                totalLiked += likedLen;
              }
            } catch (_) {}
          }
          if (totalLiked > 0) {
            TCO.Runtime?.resync?.();
            return { ok: true, count: totalLiked };
          }
          return { ok: false, count: 0 };
        });
      })
      .catch(() => ({ ok: false }))
      .finally(() => {
        likedHtmlInFlight = null;
      });

    likedHtmlInFlight = task;
    return task;
  }

  let savedHtmlInFlight = null;
  let savedFallbackTimer = null;

  function fetchSavedFeedFromHtml() {
    if (savedHtmlInFlight) return savedHtmlInFlight;
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false });

    const savedUrl = `${getBaseOrigin()}/saved`;
    const task = fetch(savedUrl, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl) || !resp || !resp.ok) {
          return { ok: false };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          extractFeedPageQueryFromBlocks('saved', html, blocks);
          const alreadyHasPosts = (TCO.Store?.getFeedPosts?.('saved')?.length || 0) > 0;
          let firstCommit = true;
          let totalSaved = 0;
          for (const raw of blocks) {
            if (!isSavedScriptBlock(raw)) continue;
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                json,
                { source: 'saved_sjs', friendlyName: 'BarcelonaSavedPageViewerQuery' },
                { feedKey: 'saved', pathname: '/saved', source: 'saved_sjs', strictCollection: true }
              );
              const savedLen = batch?.collections?.feedsByKey?.saved?.length || 0;
              if (savedLen > 0) {
                stripPageInfoIfCursorPresent(batch, 'saved');
                ingestParsedBatch(batch, { commitFeed: true, append: alreadyHasPosts || !firstCommit });
                firstCommit = false;
                totalSaved += savedLen;
              }
            } catch (_) {}
          }
          if (totalSaved > 0) {
            TCO.Runtime?.resync?.();
            return { ok: true, count: totalSaved };
          }
          return { ok: false, count: 0 };
        });
      })
      .catch(() => ({ ok: false }))
      .finally(() => {
        savedHtmlInFlight = null;
      });

    savedHtmlInFlight = task;
    return task;
  }

  function scanCurrentPageSavedScripts() {
    if (!/^\/saved(\/|$)/i.test(location.pathname || '')) return 0;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
    const alreadyHasPosts = (TCO.Store?.getFeedPosts?.('saved')?.length || 0) > 0;
    let firstCommit = true;
    let totalSaved = 0;
    const scripts = document.querySelectorAll('script[type="application/json"]');
    const scriptTexts = [];
    for (const el of scripts) {
      const raw = el?.textContent || '';
      if (!raw || raw.length < 40) continue;
      scriptTexts.push(raw);
      if (!isSavedScriptBlock(raw)) continue;
      try {
        const json = JSON.parse(raw);
        const batch = TCO.RelayParser?.normalizeRelayPayload?.(
          json,
          { source: 'saved_sjs', friendlyName: 'BarcelonaSavedPageViewerQuery' },
          { feedKey: 'saved', pathname: '/saved', source: 'saved_sjs', strictCollection: true }
        );
        const savedLen = batch?.collections?.feedsByKey?.saved?.length || 0;
        const hasPi = Boolean(batch?.collections?.feedPageInfoByKey?.saved);
        if (savedLen > 0 || hasPi) {
          stripPageInfoIfCursorPresent(batch, 'saved');
          ingestParsedBatch(batch, { commitFeed: savedLen > 0, append: alreadyHasPosts || !firstCommit });
          if (savedLen > 0) {
            firstCommit = false;
            totalSaved += savedLen;
          }
        }
      } catch (_) {}
    }
    extractFeedPageQueryFromBlocks('saved', '', scriptTexts);
    if (totalSaved > 0) {
      TCO.Runtime?.resync?.();
    }
    return totalSaved;
  }

  function scanCurrentPageLikedScripts() {
    if (!/^\/liked(\/|$)/i.test(location.pathname || '')) return 0;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
    const alreadyHasPosts = (TCO.Store?.getFeedPosts?.('liked')?.length || 0) > 0;
    let firstCommit = true;
    let totalLiked = 0;
    const scripts = document.querySelectorAll('script[type="application/json"]');
    const scriptTexts = [];
    for (const el of scripts) {
      const raw = el?.textContent || '';
      if (!raw || raw.length < 40) continue;
      scriptTexts.push(raw);
      if (!isLikedScriptBlock(raw)) continue;
      try {
        const json = JSON.parse(raw);
        const batch = TCO.RelayParser?.normalizeRelayPayload?.(
          json,
          { source: 'liked_sjs', friendlyName: 'BarcelonaLikedPageViewerQuery' },
          { feedKey: 'liked', pathname: '/liked', source: 'liked_sjs', strictCollection: true }
        );
        const likedLen = batch?.collections?.feedsByKey?.liked?.length || 0;
        const hasPi = Boolean(batch?.collections?.feedPageInfoByKey?.liked);
        if (likedLen > 0 || hasPi) {
          stripPageInfoIfCursorPresent(batch, 'liked');
          ingestParsedBatch(batch, { commitFeed: likedLen > 0, append: alreadyHasPosts || !firstCommit });
          if (likedLen > 0) {
            firstCommit = false;
            totalLiked += likedLen;
          }
        }
      } catch (_) {}
    }
    extractFeedPageQueryFromBlocks('liked', '', scriptTexts);
    if (totalLiked > 0) {
      TCO.Runtime?.resync?.();
    }
    return totalLiked;
  }

  function extractFeedPageQueryFromBlocks(feedKey, html, blocks) {
    const canonicalKey = normalizeFeedKey(feedKey);
    if (canonicalKey !== 'saved' && canonicalKey !== 'liked') return null;
    const targetName = canonicalKey === 'saved'
      ? 'BarcelonaSavedPageRefetchableQuery'
      : 'BarcelonaLikedPageRefetchableQuery';
    const cacheField = canonicalKey === 'saved' ? 'savedPageQuery' : 'likedPageQuery';

    const scanTokenSource = (src) => {
      if (!src || typeof src !== 'string') return;
      if (!relaySessionCache.lsd) {
        const lsdMatch =
          src.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          src.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (lsdMatch?.[1]) relaySessionCache.lsd = String(lsdMatch[1]);
      }
      if (!relaySessionCache.fbDtsg) {
        const dtsgMatch =
          src.match(/\["DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          src.match(/"DTSGInitialData"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (dtsgMatch?.[1]) relaySessionCache.fbDtsg = String(dtsgMatch[1]);
      }
    };
    if (typeof html === 'string' && html) scanTokenSource(html);

    const scriptBlocks = Array.isArray(blocks) ? blocks : extractSjsScriptsFromHtml(html);
    let found = null;
    for (const raw of scriptBlocks) {
      if (!raw || typeof raw !== 'string') continue;
      scanTokenSource(raw);
      if (found || !raw.includes(targetName)) continue;
      if (!raw.includes('queryID') && !raw.includes('doc_id') && !raw.includes('docId') && !raw.includes('variables')) {
        continue;
      }
      let json;
      try {
        json = JSON.parse(raw);
      } catch (_) {
        continue;
      }
      const visited = new WeakSet();
      const stack = [{ node: json, hintName: '' }];
      let steps = 0;
      const MAX_STEPS = 20000;
      while (stack.length && steps < MAX_STEPS && !found) {
        steps++;
        const { node, hintName } = stack.pop();
        if (!node || typeof node !== 'object' || visited.has(node)) continue;
        visited.add(node);
        let localHint = hintName;
        if (Array.isArray(node)) {
          let tupleName = '';
          let tupleDocId = '';
          for (const item of node) {
            if (typeof item === 'string') {
              if (item.includes(targetName)) tupleName = targetName;
              else if (!tupleDocId && /^\d{6,}$/.test(item)) tupleDocId = item;
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const objName = String(item.queryName || item.friendlyName || item.name || item.preloadID || '');
              const objDoc = String(item.queryID || item.doc_id || item.docId || '').trim();
              const objVars = item.variables && typeof item.variables === 'object' && !Array.isArray(item.variables) ? item.variables : null;
              if ((objName.includes(targetName) || tupleName || localHint) && objDoc && objVars) {
                found = { friendlyName: targetName, docId: objDoc, variables: objVars };
                break;
              }
              stack.push({ node: item, hintName: tupleName || localHint });
            }
          }
          if (!found && tupleName) localHint = tupleName;
          continue;
        }
        const objName = String(node.queryName || node.friendlyName || node.name || node.preloadID || '');
        if (objName.includes(targetName)) localHint = targetName;
        const objDoc = String(node.queryID || node.doc_id || node.docId || '').trim();
        const objVars = node.variables && typeof node.variables === 'object' && !Array.isArray(node.variables) ? node.variables : null;
        if ((objName.includes(targetName) || localHint) && objDoc && objVars) {
          found = { friendlyName: targetName, docId: objDoc, variables: objVars };
          break;
        }
        const vals = Object.values(node);
        for (let i = vals.length - 1; i >= 0; i--) {
          const child = vals[i];
          if (child && typeof child === 'object' && !visited.has(child)) {
            stack.push({ node: child, hintName: localHint });
          }
        }
      }
    }
    if (found) {
      relaySessionCache[cacheField] = {
        friendlyName: found.friendlyName,
        docId: found.docId,
        variables: found.variables,
        cursorKey: findCursorKey(found.variables) || 'after'
      };
    }
    return relaySessionCache[cacheField];
  }

  function scanCurrentPageTokensAndQuery(canonicalKey) {
    if (canonicalKey !== 'saved' && canonicalKey !== 'liked') return;
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    const scripts = document.querySelectorAll('script[type="application/json"]');
    const blocks = [];
    for (const el of scripts) {
      const raw = el?.textContent || '';
      if (raw && raw.length >= 40) blocks.push(raw);
    }
    if (blocks.length) {
      extractFeedPageQueryFromBlocks(canonicalKey, '', blocks);
    }
  }

  function fetchMoreFeed(feedKey) {
    const canonicalKey = normalizeFeedKey(feedKey);
    if (canonicalKey !== 'saved' && canonicalKey !== 'liked') {
      scrollFeedDown();
      return Promise.resolve({ ok: true, via: 'scroll' });
    }
    if (feedMoreInFlight.has(canonicalKey)) {
      return feedMoreInFlight.get(canonicalKey);
    }
    scanCurrentPageTokensAndQuery(canonicalKey);
    ensureRelayTokens();

    let pageInfo = TCO.Store?.getFeedPageInfo?.(canonicalKey) || null;
    if (pageInfo && pageInfo.hasNextPage === false) {
      return Promise.resolve({ ok: true, exhausted: true, addedCount: 0, hasNextPage: false });
    }

    if (!pageInfo?.endCursor) {
      if (canonicalKey === 'saved') scanCurrentPageSavedScripts();
      else scanCurrentPageLikedScripts();
      pageInfo = TCO.Store?.getFeedPageInfo?.(canonicalKey) || null;
    }

    const q = canonicalKey === 'saved'
      ? (relaySessionCache.savedPageQuery || DEFAULT_SAVED_PAGE_QUERY)
      : (relaySessionCache.likedPageQuery || DEFAULT_LIKED_PAGE_QUERY);
    const hasTokens = Boolean(relaySessionCache.lsd || relaySessionCache.fbDtsg);
    if (!(pageInfo?.hasNextPage && pageInfo?.endCursor && q?.docId && hasTokens && typeof fetch === 'function')) {
      scrollFeedDown();
      return Promise.resolve({ ok: true, via: 'scroll' });
    }

    const prevCursor = String(pageInfo.endCursor);
    let nextVars = {};
    try {
      nextVars = {
        ...DEFAULT_BARCELONA_PV_FLAGS,
        ...(relaySessionCache.pvFlags || {}),
        ...JSON.parse(JSON.stringify(q.variables || {}))
      };
    } catch (_) {
      nextVars = {
        ...DEFAULT_BARCELONA_PV_FLAGS,
        ...(relaySessionCache.pvFlags || {}),
        ...(q.variables || {})
      };
    }
    nextVars[q.cursorKey || 'after'] = prevCursor;
    nextVars.first = Math.max(Number(nextVars.first) || 0, 8);

    const body = new URLSearchParams();
    body.set('doc_id', String(q.docId));
    body.set('variables', JSON.stringify(nextVars));
    body.set('fb_api_req_friendly_name', String(q.friendlyName));
    body.set('fb_api_caller_class', 'RelayModern');
    if (relaySessionCache.lsd) body.set('lsd', String(relaySessionCache.lsd));
    if (relaySessionCache.fbDtsg) body.set('fb_dtsg', String(relaySessionCache.fbDtsg));

    const prevCount = (TCO.Store?.getFeedPosts?.(canonicalKey) || []).length;
    TCO.Store?.setFeedPageLoading?.(canonicalKey, true);

    const task = fetch(`${getBaseOrigin()}/api/graphql`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    })
      .then((resp) => {
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          return { ok: false, reason: `http_${resp?.status || 0}` };
        }
        return resp.text().then((raw) => {
          const payloads = parseFallbackTapPayloads({ rawText: raw });
          for (const json of payloads) {
            const batch = TCO.RelayParser?.normalizeRelayPayload?.(
              json,
              { source: 'relay', friendlyName: q.friendlyName },
              { feedKey: canonicalKey, pathname: `/${canonicalKey}`, source: 'relay', strictCollection: true }
            );
            if (batch) {
              ingestParsedBatch(batch, { commitFeed: true, append: true });
            }
          }
          const nextCount = (TCO.Store?.getFeedPosts?.(canonicalKey) || []).length;
          const addedCount = Math.max(0, nextCount - prevCount);
          let nextPi = TCO.Store?.getFeedPageInfo?.(canonicalKey) || null;
          if (addedCount === 0 && nextPi?.endCursor === prevCursor && nextPi?.hasNextPage !== false) {
            TCO.Store?.commitFeedPageInfo?.(canonicalKey, { endCursor: prevCursor, hasNextPage: false });
            nextPi = TCO.Store?.getFeedPageInfo?.(canonicalKey) || nextPi;
          }
          TCO.Runtime?.resync?.();
          return {
            ok: true,
            via: 'graphql',
            addedCount,
            hasNextPage: Boolean(nextPi?.hasNextPage)
          };
        });
      })
      .catch(() => ({ ok: false, reason: 'network_error' }))
      .finally(() => {
        TCO.Store?.setFeedPageLoading?.(canonicalKey, false);
        feedMoreInFlight.delete(canonicalKey);
      });

    feedMoreInFlight.set(canonicalKey, task);
    return task;
  }

  function refreshFeed(feedKey) {
    const rawKey = String(feedKey || '').trim().toLowerCase();
    if (rawKey === 'dm') {
      if (feedRefreshInFlight.has('dm')) return feedRefreshInFlight.get('dm');
      const activeTid = TCO.Store?.getActive?.()?.dmActiveThreadId || '';
      const dmTasks = [];
      if (typeof TCO.DmAdapter?.fetchDmInbox === 'function') {
        dmTasks.push(Promise.resolve(TCO.DmAdapter.fetchDmInbox()));
      }
      if (activeTid && typeof TCO.DmAdapter?.fetchDmThreadMessages === 'function') {
        dmTasks.push(Promise.resolve(TCO.DmAdapter.fetchDmThreadMessages(activeTid)));
      }
      if (!dmTasks.length) {
        return Promise.resolve({ ok: true, via: 'resync', addedCount: 0 });
      }
      const dmTask = Promise.all(dmTasks)
        .then(() => ({ ok: true, via: 'dm', addedCount: 0 }))
        .catch(() => ({ ok: false, reason: 'network_error', addedCount: 0 }))
        .finally(() => {
          feedRefreshInFlight.delete('dm');
        });
      feedRefreshInFlight.set('dm', dmTask);
      return dmTask;
    }

    const mappedKey = (rawKey === 'saved' || rawKey === 'liked' || rawKey === 'following' || rawKey === 'for_you')
      ? rawKey
      : 'for_you';
    const canonicalKey = normalizeFeedKey(mappedKey);
    if (feedRefreshInFlight.has(canonicalKey)) {
      return feedRefreshInFlight.get(canonicalKey);
    }

    const readFeedIds = () => {
      if (typeof TCO.Store?.getFeedIds === 'function') {
        return TCO.Store.getFeedIds(canonicalKey) || [];
      }
      return (TCO.Store?.getFeedPosts?.(canonicalKey) || []).map((p) => p.id);
    };
    const beforeIds = new Set(readFeedIds());
    const countAdded = () => {
      let added = 0;
      for (const id of readFeedIds()) {
        if (!beforeIds.has(id)) added += 1;
      }
      return added;
    };

    const cloneFeedVars = (q, forceFirstMin = 0) => {
      let nextVars = {};
      try {
        nextVars = {
          ...DEFAULT_BARCELONA_PV_FLAGS,
          ...(relaySessionCache.pvFlags || {}),
          ...JSON.parse(JSON.stringify(q.variables || {}))
        };
      } catch (_) {
        nextVars = {
          ...DEFAULT_BARCELONA_PV_FLAGS,
          ...(relaySessionCache.pvFlags || {}),
          ...(q.variables || {})
        };
      }
      if (q.cursorKey && Object.prototype.hasOwnProperty.call(nextVars, q.cursorKey)) {
        nextVars[q.cursorKey] = null;
      }
      for (const ck of ['after', 'cursor', 'max_id']) {
        if (Object.prototype.hasOwnProperty.call(nextVars, ck) || ck === (q.cursorKey || 'after')) {
          if (ck === 'max_id' && !Object.prototype.hasOwnProperty.call(nextVars, ck)) continue;
          nextVars[ck] = null;
        }
      }
      if (forceFirstMin > 0) {
        nextVars.first = Math.max(Number(nextVars.first) || 0, forceFirstMin);
      }
      return nextVars;
    };

    const runHtmlFallback = (isStrictCollection) => {
      if (typeof fetch !== 'function') {
        return Promise.resolve({ ok: false, reason: 'no_fetch', addedCount: 0 });
      }
      const pathMap = { saved: '/saved', liked: '/liked', following: '/following', for_you: '/' };
      const targetPath = pathMap[canonicalKey] || '/';
      return fetch(`${getBaseOrigin()}${targetPath}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
            return { ok: false, reason: 'session_expired', addedCount: 0 };
          }
          if (!resp || !resp.ok) {
            return { ok: false, reason: `http_${resp?.status || 0}`, addedCount: 0 };
          }
          return resp.text().then((html) => {
            const blocks = extractSjsScriptsFromHtml(html);
            if (isStrictCollection) {
              extractFeedPageQueryFromBlocks(canonicalKey, html, blocks);
            }
            let firstCommit = true;
            let totalParsed = 0;
            for (const raw of blocks) {
              if (canonicalKey === 'saved' && !isSavedScriptBlock(raw)) continue;
              if (canonicalKey === 'liked' && !isLikedScriptBlock(raw)) continue;
              try {
                const json = JSON.parse(raw);
                const friendlyHint = canonicalKey === 'saved'
                  ? 'BarcelonaSavedPageViewerQuery'
                  : (canonicalKey === 'liked' ? 'BarcelonaLikedPageViewerQuery' : '');
                const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                  json,
                  { source: isStrictCollection ? `${canonicalKey}_sjs` : 'feed_sjs', friendlyName: friendlyHint },
                  {
                    feedKey: canonicalKey,
                    pathname: targetPath,
                    source: isStrictCollection ? `${canonicalKey}_sjs` : 'feed_sjs',
                    strictCollection: isStrictCollection
                  }
                );
                const len = batch?.collections?.feedsByKey?.[canonicalKey]?.length || 0;
                if (len > 0) {
                  if (isStrictCollection) {
                    ingestParsedBatch(batch, { commitFeed: true, append: !firstCommit });
                  } else {
                    ingestParsedBatch(batch, { commitFeed: true, prepend: true });
                  }
                  firstCommit = false;
                  totalParsed += len;
                }
              } catch (_) {}
            }
            if (!isStrictCollection && getPageFeedKind() === canonicalKey) {
              try {
                if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
                  window.scrollTo(0, 0);
                }
              } catch (_) {}
              TCO.Runtime?.resync?.();
            }
            const addedCount = countAdded();
            return { ok: totalParsed > 0 || addedCount > 0, via: 'html', addedCount };
          });
        })
        .catch(() => ({ ok: false, reason: 'network_error', addedCount: 0 }));
    };

    const isStrict = canonicalKey === 'saved' || canonicalKey === 'liked';
    if (isStrict) {
      scanCurrentPageTokensAndQuery(canonicalKey);
    }
    ensureRelayTokens();
    const hasTokens = Boolean(relaySessionCache.lsd || relaySessionCache.fbDtsg);
    const q = canonicalKey === 'saved'
      ? (relaySessionCache.savedPageQuery || DEFAULT_SAVED_PAGE_QUERY)
      : canonicalKey === 'liked'
        ? (relaySessionCache.likedPageQuery || DEFAULT_LIKED_PAGE_QUERY)
        : canonicalKey === 'following'
          ? relaySessionCache.followingPageQuery
          : relaySessionCache.forYouPageQuery;

    let task;
    if (q && q.docId && hasTokens && typeof fetch === 'function' && typeof URLSearchParams === 'function') {
      const nextVars = cloneFeedVars(q, isStrict ? 12 : 0);
      const body = new URLSearchParams();
      body.set('doc_id', String(q.docId));
      body.set('variables', JSON.stringify(nextVars));
      body.set('fb_api_req_friendly_name', String(q.friendlyName));
      body.set('fb_api_caller_class', 'RelayModern');
      if (relaySessionCache.lsd) body.set('lsd', String(relaySessionCache.lsd));
      if (relaySessionCache.fbDtsg) body.set('fb_dtsg', String(relaySessionCache.fbDtsg));

      task = fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
            return { ok: false, reason: 'session_expired', addedCount: 0 };
          }
          if (!resp || !resp.ok) {
            return runHtmlFallback(isStrict);
          }
          return resp.text().then((raw) => {
            const payloads = parseFallbackTapPayloads({ rawText: raw });
            let firstCommit = true;
            let totalParsed = 0;
            for (const json of payloads) {
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(
                json,
                { source: 'relay', friendlyName: q.friendlyName },
                {
                  feedKey: canonicalKey,
                  pathname: canonicalKey === 'for_you' ? '/' : `/${canonicalKey}`,
                  source: 'relay',
                  strictCollection: isStrict
                }
              );
              const len = batch?.collections?.feedsByKey?.[canonicalKey]?.length || 0;
              if (batch && (len > 0 || batch.collections?.feedPageInfoByKey?.[canonicalKey])) {
                if (isStrict) {
                  ingestParsedBatch(batch, { commitFeed: true, append: !firstCommit });
                } else {
                  ingestParsedBatch(batch, { commitFeed: true, prepend: true });
                }
                if (len > 0) firstCommit = false;
                totalParsed += len;
              }
            }
            if (totalParsed === 0 && !isStrict) {
              return runHtmlFallback(false);
            }
            return { ok: true, via: 'graphql', addedCount: countAdded() };
          });
        })
        .catch(() => runHtmlFallback(isStrict));
    } else {
      task = runHtmlFallback(isStrict);
    }

    let settled = false;
    const wrapped = task.finally(() => {
      settled = true;
      feedRefreshInFlight.delete(canonicalKey);
    });
    if (!settled) {
      feedRefreshInFlight.set(canonicalKey, wrapped);
    }
    return wrapped;
  }

  function ensureSavedFeedHydrated({ delayMs = 0 } = {}) {
    const getSavedCount = () => TCO.Store?.getActive?.()?.getFeedPosts?.('saved')?.length || 0;
    if (getSavedCount() > 0) {
      return Promise.resolve({ ok: true, count: getSavedCount(), cached: true });
    }
    const runCheck = () => {
      if (getSavedCount() > 0) {
        return Promise.resolve({ ok: true, count: getSavedCount(), cached: true });
      }
      const fromDom = scanCurrentPageSavedScripts();
      if (fromDom > 0 || getSavedCount() > 0) {
        return Promise.resolve({ ok: true, count: fromDom || getSavedCount() });
      }
      return fetchSavedFeedFromHtml();
    };
    if (delayMs > 0 && typeof setTimeout === 'function') {
      if (savedFallbackTimer) {
        clearTimeout(savedFallbackTimer);
        savedFallbackTimer = null;
      }
      savedFallbackTimer = setTimeout(() => {
        savedFallbackTimer = null;
        if (getSavedCount() > 0) return;
        const store = TCO.Store?.getActive?.() || null;
        const isSavedRoute = /^\/saved(\/|$)/i.test(location.pathname || '');
        const activeKey = store?.getActiveFeedKey?.() || '';
        const pendingMatch = pendingFeedTarget?.key === 'saved' && (Date.now() - pendingFeedTarget.ts <= PENDING_FEED_TTL_MS);
        if (isSavedRoute || activeKey === 'saved' || pendingMatch) {
          runCheck().catch(() => {});
        }
      }, delayMs);
      return Promise.resolve({ ok: true, scheduled: true });
    }
    return runCheck();
  }

  function extractPreloaderQueryFromHtml(html, blocks) {
    if (typeof html === 'string' && html) {
      if (!relaySessionCache.lsd) {
        const lsdMatch =
          html.match(/\["LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          html.match(/"LSD"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (lsdMatch?.[1]) relaySessionCache.lsd = String(lsdMatch[1]);
      }
      if (!relaySessionCache.fbDtsg) {
        const dtsgMatch =
          html.match(/\["DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"/) ||
          html.match(/"DTSGInitialData"[^}]{0,120}"token"\s*:\s*"([^"]+)"/);
        if (dtsgMatch?.[1]) relaySessionCache.fbDtsg = String(dtsgMatch[1]);
      }
    }

    const scriptBlocks = Array.isArray(blocks) ? blocks : extractSjsScriptsFromHtml(html);
    if (!scriptBlocks.length) return null;

    let bestCandidate = null;
    const matchQueryName = (s) => {
      if (typeof s !== 'string') return '';
      if (s.includes('BarcelonaPostPageDirectRepliesRefetchQuery')) return 'BarcelonaPostPageDirectRepliesRefetchQuery';
      if (s.includes('BarcelonaPostPageDownwardQuery')) return 'BarcelonaPostPageDownwardQuery';
      return '';
    };

    for (const raw of scriptBlocks) {
      if (!raw || typeof raw !== 'string') continue;
      if (
        !raw.includes('BarcelonaPostPageDirectRepliesRefetchQuery') &&
        !raw.includes('BarcelonaPostPageDownwardQuery')
      ) {
        continue;
      }
      if (!raw.includes('queryID') && !raw.includes('doc_id') && !raw.includes('docId') && !raw.includes('variables')) {
        continue;
      }
      let json;
      try {
        json = JSON.parse(raw);
      } catch (_) {
        continue;
      }

      const visited = new WeakSet();
      const stack = [{ node: json, hintName: '' }];
      let steps = 0;
      const MAX_STEPS = 20000;

      while (stack.length && steps < MAX_STEPS) {
        steps++;
        const { node, hintName } = stack.pop();
        if (!node || typeof node !== 'object' || visited.has(node)) continue;
        visited.add(node);

        let localHint = hintName;
        if (Array.isArray(node)) {
          let tupleName = '';
          let tupleDocId = '';
          let tupleVars = null;
          for (const item of node) {
            if (typeof item === 'string') {
              const qn = matchQueryName(item);
              if (qn) tupleName = qn;
              else if (!tupleDocId && /^\d{6,}$/.test(item)) tupleDocId = item;
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const objName = matchQueryName(item.queryName || item.friendlyName || item.name || item.preloadID || '');
              const objDoc = String(item.queryID || item.doc_id || item.docId || '').trim();
              const objVars = item.variables && typeof item.variables === 'object' && !Array.isArray(item.variables) ? item.variables : null;
              if ((objName || tupleName || localHint) && objDoc && objVars) {
                const friendlyName = objName || tupleName || localHint;
                const priority = getReplyQueryPriority(friendlyName);
                if (!bestCandidate || priority > bestCandidate.priority) {
                  bestCandidate = { friendlyName, docId: objDoc, variables: objVars, priority };
                }
              } else if (!tupleVars && (findPostDetailIdKey(item) || findCursorKey(item) || Object.prototype.hasOwnProperty.call(item, 'first'))) {
                tupleVars = item;
              }
            }
          }
          if ((tupleName || localHint) && tupleDocId && tupleVars) {
            const friendlyName = tupleName || localHint;
            const priority = getReplyQueryPriority(friendlyName);
            if (!bestCandidate || priority > bestCandidate.priority) {
              bestCandidate = { friendlyName, docId: tupleDocId, variables: tupleVars, priority };
            }
          }
          if (tupleName) localHint = tupleName;
          for (let i = node.length - 1; i >= 0; i--) {
            const child = node[i];
            if (child && typeof child === 'object' && !visited.has(child)) {
              stack.push({ node: child, hintName: localHint });
            }
          }
          continue;
        }

        const directName =
          matchQueryName(node.queryName) ||
          matchQueryName(node.friendlyName) ||
          matchQueryName(node.name) ||
          matchQueryName(node.preloadID) ||
          matchQueryName(node.actorID);
        if (directName) localHint = directName;

        const docId = String(node.queryID || node.doc_id || node.docId || '').trim();
        const vars = node.variables && typeof node.variables === 'object' && !Array.isArray(node.variables) ? node.variables : null;
        if (localHint && docId && vars) {
          const priority = getReplyQueryPriority(localHint);
          if (!bestCandidate || priority > bestCandidate.priority) {
            bestCandidate = { friendlyName: localHint, docId, variables: vars, priority };
          }
        }

        const vals = Object.values(node);
        for (let i = vals.length - 1; i >= 0; i--) {
          const child = vals[i];
          if (child && typeof child === 'object' && !visited.has(child)) {
            stack.push({ node: child, hintName: localHint });
          }
        }
      }
    }

    if (bestCandidate) {
      const prev = relaySessionCache.replyPageQuery;
      const prevPriority = prev ? getReplyQueryPriority(prev.friendlyName) : 0;
      if (!prev || bestCandidate.priority > prevPriority) {
        const explicitCursorKey = findCursorKey(bestCandidate.variables);
        relaySessionCache.replyPageQuery = {
          friendlyName: bestCandidate.friendlyName,
          docId: bestCandidate.docId,
          variables: bestCandidate.variables,
          cursorKey: explicitCursorKey || 'after',
          idKey: findPostDetailIdKey(bestCandidate.variables) || 'postID',
          hasExplicitCursor: Boolean(explicitCursorKey)
        };
      }
    }
    return bestCandidate;
  }

  function buildCleanPostUrl(rawUrl, fallbackAuthor, postId) {
    const origin = getBaseOrigin();
    const m = String(rawUrl || '').match(/(?:\/@([^/]+))?\/(?:post|t)\/([A-Za-z0-9_-]+)/i);
    const author = m?.[1] || fallbackAuthor || '';
    const id = m?.[2] || postId || '';
    if (author && id) return `${origin}/@${author}/post/${id}`;
    if (id) return `${origin}/post/${id}`;
    if (rawUrl) {
      const parsed = U.safeParseUrl(rawUrl, origin);
      if (parsed) {
        const cleanedPath = parsed.pathname.replace(/\/(activity|likes|reposts|quotes)(?:\/.*)?$/i, '');
        return `${parsed.origin}${cleanedPath}`;
      }
    }
    return '';
  }

  function ensurePermalinkHydrated(detailId) {
    const id = String(detailId || '').trim();
    if (!id) return false;
    const store = TCO.Store?.getActive?.() || null;
    if (store?.getPost?.(id)) return true;

    if (typeof document !== 'undefined' && TCO.RelayParser?.normalizeRelayPayload) {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const s of scripts) {
        const raw = s.textContent || '';
        if (!raw) continue;
        if (
          raw.includes('BarcelonaRightPanel') ||
          raw.includes('BarcelonaLoggedOutRelatedPosts') ||
          raw.includes('SuggestedUsers') ||
          raw.includes('SearchTypeaheadNullstate')
        ) {
          continue;
        }
        const mentionsId = raw.includes(id);
        const isUpwardQuery = raw.includes('BarcelonaPostPageUpwardQuery');
        const isTargetQuery =
          raw.includes('BarcelonaPostPageTargetQuery') ||
          raw.includes('BarcelonaPostPageDownwardQuery') ||
          isUpwardQuery;
        if (!mentionsId && !isTargetQuery) continue;
        try {
          const json = JSON.parse(raw);
          const batch = TCO.RelayParser.normalizeRelayPayload(
            json,
            { source: 'permalink_dom', targetPostId: id },
            {
              targetPostId: id,
              focalPostId: id,
              isUpward: isUpwardQuery,
              isPermalink: true,
              pathname: typeof location !== 'undefined' ? location.pathname : ''
            }
          );
          ingestParsedBatch(batch, { commitFeed: false, detailId: id });
        } catch (_) {}
      }
    }

    if (store?.getPost?.(id)) return true;

    const now = Date.now();
    const lastAttempt = permalinkHydrateTs.get(id) || 0;
    if (now - lastAttempt < 8000 || apiFetchInFlight.has(id)) return false;
    setBoundedMap(permalinkHydrateTs, id, now, 100);

    const url = typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)
      ? location.href
      : `${getBaseOrigin()}/post/${id}`;
    fetchPostDetailReplies({ id, url })
      .then((res) => {
        if (res?.ok) TCO.Runtime?.resync?.();
      })
      .catch(() => {});
    return false;
  }

  function normalizeReplySortOrder(raw) {
    return String(raw || '').trim().toUpperCase() === 'RECENT' ? 'RECENT' : 'TOP';
  }

  function extractNumericPostPk(post) {
    const id = String(post?.id || '').trim();
    const candidates = [
      post?.pk,
      id ? TCO.Store?.getPost?.(id)?.pk : '',
      id ? apiMediaPkByCode.get(id) : ''
    ];
    for (const raw of candidates) {
      const clean = String(raw || '').trim().split('_')[0];
      if (/^\d+$/.test(clean)) return clean;
    }
    return '';
  }

  function parseStreamedGraphqlText(raw) {
    const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) return [];
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object') out.push(obj);
      } catch (_) {}
    }
    if (out.length) return out;
    try {
      const single = JSON.parse(cleaned);
      return single && typeof single === 'object' ? [single] : [];
    } catch (_) {
      return [];
    }
  }

  function fetchSortedPostReplies(post, sortOrder = 'TOP', opts = {}) {
    const id = String(post?.id || '').trim();
    if (!id) return Promise.resolve({ ok: false, reason: 'missing-id' });
    const normSort = normalizeReplySortOrder(sortOrder);
    const opAuthor = String(post?.author?.username || TCO.Store?.getPost?.(id)?.author?.username || '');

    const fallbackToPermalink = () => fetchPostDetailReplies(post, { refresh: true }).then((r) => ({
      ok: Boolean(r?.ok),
      mainPost: r?.mainPost || null,
      replies: r?.replies || [],
      pageInfo: TCO.Store?.getReplyPageInfo?.(id) || { endCursor: '', hasNextPage: false, loadingMore: false },
      sortOrder: 'TOP',
      via: 'permalink_fallback',
      reason: r?.reason
    }));

    const runWithPk = (numericPk) => {
      if (!numericPk) return Promise.resolve({ ok: false, reason: 'missing-pk' });
      ensureRelayTokens();
      if ((!relaySessionCache.lsd && !relaySessionCache.fbDtsg) || typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
        if (normSort === 'TOP' && !opts.after) return fallbackToPermalink();
        return Promise.resolve({ ok: false, reason: 'no_tokens' });
      }

      const cachedQ = relaySessionCache.postPageDownwardQuery;
      const variables = { ...DEFAULT_POST_PAGE_DOWNWARD_QUERY.pvFlags };
      for (const [vk, vv] of Object.entries(relaySessionCache.pvFlags || {})) {
        if (vk.startsWith('__relay_internal__pv__')) variables[vk] = vv;
      }
      if (cachedQ?.variables && typeof cachedQ.variables === 'object') {
        for (const [vk, vv] of Object.entries(cachedQ.variables)) {
          if (vk.startsWith('__relay_internal__pv__')) variables[vk] = vv;
        }
      }
      variables.filterType = String(cachedQ?.variables?.filterType || DEFAULT_POST_PAGE_DOWNWARD_QUERY.filterType);
      variables.postID = numericPk;
      variables.sortOrder = normSort === 'RECENT'
        ? 'RECENT'
        : (relaySessionCache.postPageDefaultSortOrder || 'TOP');
      if (opts.after) {
        variables[cachedQ?.cursorKey || 'after'] = String(opts.after);
      }

      const body = new URLSearchParams();
      body.set('fb_api_caller_class', 'RelayModern');
      body.set('fb_api_req_friendly_name', cachedQ?.friendlyName || DEFAULT_POST_PAGE_DOWNWARD_QUERY.friendlyName);
      body.set('doc_id', cachedQ?.docId || DEFAULT_POST_PAGE_DOWNWARD_QUERY.docId);
      body.set('variables', JSON.stringify(variables));
      if (relaySessionCache.lsd) body.set('lsd', relaySessionCache.lsd);
      if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);

      const reqMeta = {
        friendlyName: DEFAULT_POST_PAGE_DOWNWARD_QUERY.friendlyName,
        targetPostId: id,
        targetPostPk: numericPk,
        opAuthor,
        source: 'reply-sort'
      };

      return fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
            return { ok: false, reason: 'session_expired' };
          }
          if (!resp || !resp.ok) {
            if (normSort === 'TOP' && !opts.after) return fallbackToPermalink();
            return { ok: false, reason: 'http_error' };
          }
          return resp.text().then((raw) => {
            const payloads = parseStreamedGraphqlText(raw);
            let hasErrors = false;
            const seenReplyIds = new Set();
            const replies = [];
            let pageInfo = null;
            for (const obj of payloads) {
              if (Array.isArray(obj?.errors) && obj.errors.length) {
                hasErrors = true;
              }
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(obj, reqMeta, {
                focalPostId: id,
                targetPostId: id,
                targetPostPk: numericPk,
                opAuthor,
                detailOnly: true,
                source: 'reply-sort'
              });
              if (!batch) continue;
              const repIds = batch.collections?.repliesByPostId?.[id] || [];
              for (const rid of repIds) {
                if (!rid || seenReplyIds.has(rid)) continue;
                const rec = batch.entities?.posts?.[rid];
                if (rec) {
                  seenReplyIds.add(rid);
                  replies.push(rec);
                }
              }
              const batchPage = batch.collections?.replyPageInfoByPostId?.[id];
              if (batchPage) {
                pageInfo = {
                  endCursor: batchPage.endCursor ? String(batchPage.endCursor) : '',
                  hasNextPage: Boolean(batchPage.hasNextPage && batchPage.endCursor),
                  loadingMore: false
                };
              }
            }
            if (hasErrors && replies.length === 0) {
              if (normSort === 'TOP' && !opts.after) return fallbackToPermalink();
              return { ok: false, reason: 'graphql_error' };
            }
            return {
              ok: true,
              replies,
              pageInfo: pageInfo || { endCursor: '', hasNextPage: false, loadingMore: false },
              sortOrder: normSort,
              via: 'graphql'
            };
          });
        })
        .catch(() => {
          if (normSort === 'TOP' && !opts.after) return fallbackToPermalink();
          return { ok: false, reason: 'network_error' };
        });
    };

    const existingPk = extractNumericPostPk(post);
    if (existingPk) return runWithPk(existingPk);
    return fetchPostDetailReplies(post, { refresh: false }).then((fb) => {
      if (fb?.reason === 'session_expired') return { ok: false, reason: 'session_expired' };
      const hydratedPk = extractNumericPostPk(fb?.mainPost || post);
      return runWithPk(hydratedPk);
    });
  }

  function fetchPostDetailReplies(post, opts = {}) {
    const id = post?.id;
    if (!id) return Promise.resolve({ ok: false, reason: 'missing-id' });
    if (opts?.sortOrder && normalizeReplySortOrder(opts.sortOrder) === 'RECENT') {
      return fetchSortedPostReplies(post, 'RECENT', opts);
    }

    const cached = apiDetailRepliesCache.get(id);
    if (!opts.refresh && cached && cached.replies.length > 0 && (Date.now() - cached.fetchedAt) < API_DETAIL_TTL_MS) {
      const batch = TCO.Schema.createStandardBatch('cache', null);
      if (cached.mainPost?.id) batch.entities.posts[cached.mainPost.id] = cached.mainPost;
      for (const r of cached.replies) {
        if (r?.id) batch.entities.posts[r.id] = r;
      }
      for (const a of cached.ancestors || []) {
        if (a?.id) batch.entities.posts[a.id] = a;
      }
      batch.collections.repliesByPostId[id] = cached.replies.map((r) => r.id);
      if (cached.ancestors?.length) {
        batch.collections.ancestorsByPostId[id] = cached.ancestors.map((a) => a.id).filter(Boolean);
      }
      if (cached.pageInfo) batch.collections.replyPageInfoByPostId[id] = cached.pageInfo;
      TCO.Store?.ingestBatch?.(batch, { commitFeed: false });
      return Promise.resolve({
        ok: true,
        mainPost: cached.mainPost,
        replies: cached.replies,
        ancestors: cached.ancestors || [],
        fromCache: true
      });
    }

    if (apiFetchInFlight.has(id)) {
      return apiFetchInFlight.get(id);
    }

    const postUrl = buildCleanPostUrl(post.url, post.author?.username, id);
    if (!postUrl || typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, reason: 'unavailable' });
    }

    const pk = String(post?.pk || TCO.Store?.getPost?.(id)?.pk || '');
    const opAuthor = String(post?.author?.username || '');
    const reqMeta = { source: 'permalink_sjs', targetPostId: id, targetPostPk: pk, opAuthor };

    const tryDetailGraphqlFallback = () => {
      const dq = relaySessionCache.postDetailQuery || relaySessionCache.replyPageQuery;
      if (!dq || !dq.docId || !relaySessionCache.lsd || typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
        return Promise.resolve(false);
      }
      try {
        const nextVars = JSON.parse(JSON.stringify(dq.variables || {}));
        const idKey = dq.idKey || findPostDetailIdKey(nextVars);
        if (!idKey) return Promise.resolve(false);
        nextVars[idKey] = pk || id;
        for (const ck of ['after', 'cursor', 'end_cursor', 'paging_cursor']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, ck)) {
            nextVars[ck] = null;
          }
        }
        const body = new URLSearchParams();
        body.set('lsd', relaySessionCache.lsd);
        if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
        body.set('doc_id', dq.docId);
        body.set('fb_api_req_friendly_name', dq.friendlyName);
        body.set('variables', JSON.stringify(nextVars));

        return fetch(`${getBaseOrigin()}/api/graphql`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString()
        })
          .then((resp) => {
            const finalUrl = String(resp?.url || '');
            if (/\/login(?:\/|\?|$)/i.test(finalUrl)) return { sessionExpired: true };
            if (!resp || !resp.ok) return { ok: false };
            return resp.text().then((raw) => {
              const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
              if (!cleaned) return { ok: false };
              const json = JSON.parse(cleaned);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
                focalPostId: id,
                targetPostId: id,
                targetPostPk: pk,
                opAuthor,
                detailOnly: true,
                source: 'permalink_sjs'
              });
              if (batch) ingestParsedBatch(batch, { commitFeed: false, detailId: id });
              return { ok: true };
            });
          })
          .catch(() => ({ ok: false }));
      } catch (_) {
        return Promise.resolve({ ok: false });
      }
    };

    const task = fetch(postUrl, {
      credentials: 'include',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
      .then((resp) => {
        const status = Number(resp?.status || 0);
        const finalUrl = String(resp?.url || '');
        if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
          return { ok: false, reason: 'session_expired' };
        }
        if (!resp || !resp.ok) {
          if (TCO.isDevBuild?.()) {
            console.debug('[TCO][replies]', { postId: id, status, matchedScripts: 0, extractedReplies: 0 });
          }
          return { ok: false, reason: 'no_replies_found' };
        }
        return resp.text().then((html) => {
          const blocks = extractSjsScriptsFromHtml(html);
          extractPreloaderQueryFromHtml(html, blocks);
          let matchedScripts = 0;
          for (const raw of blocks) {
            if (!raw) continue;
            if (
              raw.includes('BarcelonaRightPanel') ||
              raw.includes('BarcelonaLoggedOutRelatedPosts') ||
              raw.includes('SuggestedUsers')
            ) {
              continue;
            }
            const isUpward = raw.includes('BarcelonaPostPageUpwardQuery');
            if (isUpward) {
              const hasUpwardPayload =
                raw.includes(id) ||
                (pk && raw.includes(pk)) ||
                raw.includes('containing_thread') ||
                raw.includes('thread_items') ||
                (raw.includes('edges') && raw.includes('media'));
              if (!hasUpwardPayload) continue;
            } else if (
              !raw.includes('BarcelonaPostPageDownwardQuery') &&
              !raw.includes('BarcelonaPostPageTargetQuery') &&
              !raw.includes('direct_replies') &&
              !raw.includes('reply_threads') &&
              !raw.includes('containing_thread') &&
              !raw.includes('thread_items') &&
              !raw.includes(id) &&
              !(pk && raw.includes(pk))
            ) {
              continue;
            }
            matchedScripts++;
            try {
              const json = JSON.parse(raw);
              const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
                focalPostId: id,
                targetPostId: id,
                targetPostPk: pk,
                opAuthor,
                isUpward,
                detailOnly: true,
                source: 'permalink_sjs'
              });
              if (batch) {
                ingestParsedBatch(batch, { commitFeed: false, detailId: id });
              }
            } catch (_) {}
          }

          const hit = apiDetailRepliesCache.get(id);
          const store = TCO.Store?.getActive?.() || null;
          const storeAncestors = store?.getAncestors?.(id) || [];
          const resolvedPost = store?.getPost?.(id) || null;
          if (hit && hit.replies.length > 0) {
            return { ok: true, mainPost: hit.mainPost, replies: hit.replies, ancestors: storeAncestors };
          }
          if (opts.forAncestors && (storeAncestors.length > 0 || hit?.mainPost || resolvedPost?.content?.repostedPost)) {
            return {
              ok: true,
              mainPost: hit?.mainPost || resolvedPost,
              replies: hit?.replies || [],
              ancestors: storeAncestors
            };
          }

          return Promise.resolve(tryDetailGraphqlFallback()).then((fbRes) => {
            if (fbRes?.sessionExpired) {
              return { ok: false, reason: 'session_expired' };
            }
            const finalHit = apiDetailRepliesCache.get(id);
            const extractedReplies = finalHit?.replies?.length || 0;
            if (extractedReplies > 0) {
              return { ok: true, mainPost: finalHit.mainPost, replies: finalHit.replies };
            }
            if (TCO.isDevBuild?.()) {
              console.debug('[TCO][replies]', { postId: id, status, matchedScripts, extractedReplies: 0 });
            }
            return { ok: false, reason: 'no_replies_found' };
          });
        });
      })
      .catch((err) => {
        console.warn('[TCO] fetchPostDetailReplies failed:', err);
        if (TCO.isDevBuild?.()) {
          console.debug('[TCO][replies]', { postId: id, status: 0, matchedScripts: 0, extractedReplies: 0 });
        }
        return { ok: false, reason: 'no_replies_found' };
      })
      .finally(() => {
        apiFetchInFlight.delete(id);
      });

    apiFetchInFlight.set(id, task);
    return task;
  }

  const contextHydrateTs = new Map();

  function hydratePostContext(post) {
    const id = post?.id;
    if (!id) return Promise.resolve({ ok: false });
    const store = TCO.Store?.getActive?.() || null;

    const existingAnc = store?.getAncestors?.(id) || [];
    const replyRef = String(post.replyToPostId || post.thread?.replyToPostId || '').trim();
    const replyAuthor = String(post.replyToAuthor || post.thread?.replyToAuthor || '').trim();
    const needsAncestors = Boolean((replyRef || replyAuthor) && existingAnc.length === 0);
    if (needsAncestors && replyRef && store) {
      const cachedParent = store.getPost?.(replyRef);
      if (cachedParent && cachedParent.id && cachedParent.id !== id) {
        store.commitAncestors?.(id, [cachedParent.id]);
        return Promise.resolve({ ok: true, ancestors: [cachedParent] });
      }
    }

    const repostId = String(post.repostedPostId || post.content?.repostedPostId || '').trim();
    const needsRepost = Boolean(
      repostId &&
      !post.content?.repostedPost &&
      !store?.getPost?.(repostId)
    );

    if (!needsAncestors && !needsRepost) {
      return Promise.resolve({ ok: true, cached: true });
    }

    const now = Date.now();
    const lastTs = contextHydrateTs.get(id) || 0;
    if (now - lastTs < 8000 || apiFetchInFlight.has(id)) {
      return Promise.resolve({ ok: false, reason: 'cooldown' });
    }
    setBoundedMap(contextHydrateTs, id, now, 120);

    return fetchPostDetailReplies(post, { forAncestors: true })
      .then((res) => {
        if (res?.ok) {
          TCO.Runtime?.resync?.();
        }
        return res;
      })
      .catch(() => ({ ok: false }));
  }

  function fetchMorePostReplies(postId) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing-id' });
    const pageInfo = TCO.Store?.getReplyPageInfo?.(postId);
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) {
      return Promise.resolve({ ok: false, reason: 'no_more' });
    }

    TCO.Store?.setReplyPageLoading?.(postId, true);
    const post = TCO.Store?.getPost?.(postId);
    const pk = String(post?.pk || apiMediaPkByCode.get(postId) || '');
    const opAuthor = String(post?.author?.username || '');
    const targetIdVal = pk || postId;
    const activeSort = TCO.Store?.getReplySort?.(postId) || 'TOP';

    if (activeSort === 'RECENT' || (!relaySessionCache.replyPageQuery && relaySessionCache.postPageDownwardQuery)) {
      return fetchSortedPostReplies(post || { id: postId, pk }, activeSort, { after: pageInfo.endCursor })
        .then((res) => {
          if (!res?.ok) return res || { ok: false, reason: 'no_replies_found' };
          const list = Array.isArray(res.replies) ? res.replies.filter((r) => r && r.id) : [];
          if (!list.length) {
            if (res.pageInfo && !res.pageInfo.hasNextPage) {
              TCO.Store?.commitReplies?.(postId, [], { merge: true, pageInfo: res.pageInfo });
              TCO.Store?.saveReplySortCache?.(postId, activeSort);
            }
            return { ok: false, reason: 'no_replies_found' };
          }
          const prevCount = (TCO.Store?.getReplies?.(postId) || []).length;
          TCO.Store?.upsertEntities?.({ posts: list });
          TCO.Store?.commitReplies?.(postId, list.map((r) => r.id), { merge: true, pageInfo: res.pageInfo });
          TCO.Store?.saveReplySortCache?.(postId, activeSort);
          const nextCount = (TCO.Store?.getReplies?.(postId) || []).length;
          return { ok: true, addedCount: Math.max(0, nextCount - prevCount) };
        })
        .finally(() => {
          TCO.Store?.setReplyPageLoading?.(postId, false);
        });
    }

    const q = relaySessionCache.replyPageQuery;

    if (!q || !q.docId || !relaySessionCache.lsd || typeof fetch !== 'function' || typeof URLSearchParams !== 'function') {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO][replies-more]', {
          postId,
          hasQuery: Boolean(q),
          docId: q?.docId || '',
          hasLsd: Boolean(relaySessionCache.lsd),
          cursor: Boolean(pageInfo?.endCursor),
          errors: '',
          addedCount: 0
        });
      }
      TCO.Store?.setReplyPageLoading?.(postId, false);
      return Promise.resolve({ ok: false, reason: 'no_replies_found' });
    }

    try {
      const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
      nextVars[q.cursorKey || 'after'] = pageInfo.endCursor;
      const idKey = q.idKey || findPostDetailIdKey(nextVars);
      if (idKey) nextVars[idKey] = targetIdVal;
      for (const k of ['postID', 'postId', 'post_id', 'mediaID', 'mediaId', 'media_id', 'target_post_id']) {
        if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
          nextVars[k] = targetIdVal;
        }
      }
      if (Object.prototype.hasOwnProperty.call(nextVars, 'first') && !nextVars.first) {
        nextVars.first = 10;
      }
      if (Object.prototype.hasOwnProperty.call(nextVars, 'sortOrder') && activeSort === 'TOP' && relaySessionCache.postPageDefaultSortOrder) {
        nextVars.sortOrder = relaySessionCache.postPageDefaultSortOrder;
      }

      const body = new URLSearchParams();
      body.set('lsd', relaySessionCache.lsd);
      if (relaySessionCache.fbDtsg) body.set('fb_dtsg', relaySessionCache.fbDtsg);
      body.set('doc_id', q.docId);
      body.set('fb_api_req_friendly_name', q.friendlyName);
      body.set('variables', JSON.stringify(nextVars));

      const reqMeta = {
        source: 'permalink_sjs',
        targetPostId: postId,
        targetPostPk: pk,
        opAuthor
      };

      return fetch(`${getBaseOrigin()}/api/graphql`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then((resp) => {
          const finalUrl = String(resp?.url || '');
          if (/\/login(?:\/|\?|$)/i.test(finalUrl)) {
            const err = new Error('session_expired');
            err.reason = 'session_expired';
            throw err;
          }
          if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
          return resp.text();
        })
        .then((raw) => {
          const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
          const json = JSON.parse(cleaned);
          const batch = TCO.RelayParser?.normalizeRelayPayload?.(json, reqMeta, {
            focalPostId: postId,
            targetPostId: postId,
            targetPostPk: pk,
            opAuthor,
            detailOnly: true,
            source: 'permalink_sjs'
          });
          const prevReplyCount = (TCO.Store?.getReplies?.(postId) || []).length;
          ingestParsedBatch(batch, { commitFeed: false, detailId: postId });
          TCO.Store?.saveReplySortCache?.(postId, activeSort);
          const nextReplyCount = (TCO.Store?.getReplies?.(postId) || []).length;
          const addedCount = Math.max(0, nextReplyCount - prevReplyCount);
          const batchRepliesLen = batch?.collections?.repliesByPostId?.[postId]?.length || 0;
          const errMsg = Array.isArray(json?.errors) && json.errors.length
            ? String(json.errors[0]?.message || 'graphql_error')
            : '';
          if (errMsg || !batch || (!addedCount && !batchRepliesLen)) {
            if (TCO.isDevBuild?.()) {
              console.debug('[TCO][replies-more]', {
                postId,
                hasQuery: true,
                docId: q.docId,
                hasLsd: true,
                cursor: true,
                errors: errMsg,
                addedCount
              });
            }
          }
          if (!addedCount && !batchRepliesLen) {
            return { ok: false, reason: 'no_replies_found' };
          }
          return { ok: true, addedCount };
        })
        .catch((err) => {
          if (TCO.isDevBuild?.()) {
            console.debug('[TCO][replies-more]', {
              postId,
              hasQuery: true,
              docId: q.docId,
              hasLsd: true,
              cursor: true,
              errors: String(err?.message || err || ''),
              addedCount: 0
            });
          }
          if (err?.reason === 'session_expired') {
            return { ok: false, reason: 'session_expired' };
          }
          return { ok: false, reason: 'no_replies_found' };
        })
        .finally(() => {
          TCO.Store?.setReplyPageLoading?.(postId, false);
        });
    } catch (err) {
      if (TCO.isDevBuild?.()) {
        console.debug('[TCO][replies-more]', {
          postId,
          hasQuery: true,
          docId: q?.docId || '',
          hasLsd: Boolean(relaySessionCache.lsd),
          cursor: true,
          errors: String(err?.message || err || ''),
          addedCount: 0
        });
      }
    }

    TCO.Store?.setReplyPageLoading?.(postId, false);
    return Promise.resolve({ ok: false, reason: 'no_replies_found' });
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
      let targetId = String(vars.mediaID || vars.mediaId || vars.media_id || vars.postId || vars.post_id || vars.code || '')
        .split('_')[0]
        .trim();
      if (targetId && apiCodeByMediaPk.has(targetId)) {
        targetId = apiCodeByMediaPk.get(targetId);
      } else if (targetId) {
        const postsMap = TCO.Store?.getActive?.()?.entities?.posts;
        if (postsMap) {
          for (const rec of Object.values(postsMap)) {
            if (rec && String(rec.pk || '').split('_')[0] === targetId && rec.id) {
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
        const isUnlike = /UnlikeMutation/i.test(fname);
        const recRes = TCO.Store?.reconcileLikeMutation?.(targetId, { ok, isLiked: ok ? !isUnlike : undefined });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.likeFail || 'Like failed');
        }
      }
      return;
    }

    if (/RepostMutation|RemoveRepostMutation|UnrepostMutation/i.test(fname)) {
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
        const activeReposts = TCO.Store?.getActive?.()?.pending?.reposts;
        const keys = activeReposts ? Object.keys(activeReposts) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const recRes = TCO.Store?.reconcileRepostMutation?.(targetId, { ok });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.repostFail || 'Repost failed');
        }
      }
    }

    if (/SaveMutation|UnsaveMutation/i.test(fname)) {
      const isUnsave = /UnsaveMutation/i.test(fname);
      const vars = meta?.variables || {};
      const rawTarget = String(vars.media_id || vars.mediaID || vars.mediaId || vars.postId || vars.post_id || vars.code || '').split('_')[0];
      let targetId = rawTarget;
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
        const activeSaves = TCO.Store?.getActive?.()?.pending?.saves;
        const keys = activeSaves ? Object.keys(activeSaves) : [];
        if (keys.length === 1) targetId = keys[0];
      }
      if (targetId) {
        const mediaObj = payload?.data?.data?.media || payload?.data?.media || null;
        const serverSaved = typeof mediaObj?.has_viewer_saved === 'boolean'
          ? mediaObj.has_viewer_saved
          : !isUnsave;
        const recRes = TCO.Store?.reconcileSaveMutation?.(targetId, {
          ok,
          isSaved: ok ? serverSaved : undefined
        });
        if (recRes?.rolledBack) {
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.saveFail || 'Save failed');
        }
      }
      return;
    }

    const createdRaw =
      payload?.data?.xdt_create_reply?.post ||
      payload?.data?.xdt_create_reply?.reply ||
      payload?.data?.xdt_create_reply ||
      null;
    if (/CreateReplyMutation|ReplyMutation/i.test(fname) || createdRaw) {
      const vars = meta?.variables || {};
      const createdPost = createdRaw && typeof createdRaw === 'object'
        ? TCO.RelayParser?.relayPostToRecord?.(createdRaw)
        : null;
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

    if (payload && typeof payload === 'object' && TCO.RelayParser?.normalizeRelayPayload) {
      const detailId = getPostDetailId() || '';
      const isSearchPage = /^\/search(\/|$)/i.test(location.pathname);
      const isMutation = /Mutation/i.test(fname);
      const isLikedQuery = !isMutation && /BarcelonaLikedPageViewer|BarcelonaLikedPageRefetch|LikedPageViewer|LikedPageRefetch|LikedTimeline|LikedPosts|liked_posts|liked_media|xdt_api__v1__feed__liked/i.test(fname);
      const isSavedQuery = !isMutation && /BarcelonaSavedPageViewer|BarcelonaSavedPageRefetch|SavedPageViewer|SavedPageRefetch|SavedTimeline|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved/i.test(fname);
      const isSidebarNoise = /RightPanel|Suggested|LoggedOutRelated/i.test(fname);
      const isLikedRoute = /^\/liked(\/|$)/i.test(location.pathname || '');
      const isSavedRoute = /^\/saved(\/|$)/i.test(location.pathname || '');
      const freshPendingKey = pendingFeedTarget && (Date.now() - pendingFeedTarget.ts <= PENDING_FEED_TTL_MS)
        ? pendingFeedTarget.key
        : '';
      const hasExplicitTabName = !isMutation && /BarcelonaLikedPageViewer|BarcelonaLikedPageRefetch|LikedPageViewer|LikedPageRefetch|LikedTimeline|LikedPosts|BarcelonaSavedPageViewer|BarcelonaSavedPageRefetch|SavedPageViewer|SavedPageRefetch|SavedTimeline|SavedPosts|xdt_api__v1__feed__saved|xdt_api__v1__feed__liked|Following|Search|ForYou|Profile|UserPosts|RightPanel|Suggested|LoggedOutRelated/i.test(fname);
      const hasSavedKeys = Boolean(TCO.RelayParser?.hasSavedPayloadKeys?.(payload));
      const hasLikedKeys = Boolean(TCO.RelayParser?.hasLikedPayloadKeys?.(payload));
      const allowSaved = (isSavedQuery || hasSavedKeys) && !isLikedQuery && !(hasLikedKeys && !hasSavedKeys);
      const allowLiked = (isLikedQuery || hasLikedKeys) && !allowSaved;
      if (TCO.isDevBuild?.() && isSavedRoute && (fname || payload?.data)) {
        console.debug('[TCO-SAVED-TAP]', {
          friendlyName: fname,
          dataKeys: Object.keys(payload?.data || {}),
          isSavedQuery,
          hasSavedKeys,
          allowSaved
        });
      }
      const opts = {
        targetPostId: detailId,
        focalPostId: detailId,
        isPermalink: Boolean(detailId),
        source: 'relay',
        pathname: location.pathname
      };
      if (allowLiked) {
        opts.feedKey = 'liked';
        opts.strictCollection = true;
      } else if (allowSaved) {
        opts.feedKey = 'saved';
        opts.strictCollection = true;
      } else if (freshPendingKey && freshPendingKey !== 'saved' && freshPendingKey !== 'liked' && !hasExplicitTabName) {
        opts.feedKey = freshPendingKey;
      }
      const batch = TCO.RelayParser.normalizeRelayPayload(payload, meta, opts);
      const blockedOnSaved = (isSavedRoute || freshPendingKey === 'saved') && !allowSaved;
      const blockedOnLiked = (isLikedRoute || freshPendingKey === 'liked') && !allowLiked;
      const shouldCommit = !isSidebarNoise &&
        !blockedOnSaved &&
        !blockedOnLiked &&
        (isOnHomeFeed() || isSearchPage || Boolean(freshPendingKey) || allowLiked || allowSaved);
      ingestParsedBatch(batch, {
        commitFeed: shouldCommit,
        detailId
      });
    }
  }

  function parseFallbackTapPayloads(data) {
    if (!data || typeof data !== 'object') return [];
    if (data.payload && typeof data.payload === 'object') return [data.payload];
    if (typeof data.rawText !== 'string' || !data.rawText) return [];
    const stripForLoop = (s) => String(s || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    const cleaned = stripForLoop(data.rawText);
    if (!cleaned) return [];
    try {
      const one = JSON.parse(cleaned);
      if (one && typeof one === 'object') return [one];
    } catch (_) {}
    const out = [];
    for (const line of cleaned.split(/\r?\n/)) {
      const part = stripForLoop(line);
      if (!part) continue;
      try {
        const obj = JSON.parse(part);
        if (obj && typeof obj === 'object') out.push(obj);
      } catch (_) {}
    }
    return out;
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'tco-net-tap') return;
      const payloads = TCO.RelayParser?.parseTapMessagePayloads
        ? TCO.RelayParser.parseTapMessagePayloads(event.data)
        : parseFallbackTapPayloads(event.data);
      for (const payload of payloads) {
        try {
          handleRelayTapMessage({ payload, meta: event.data.meta || null });
        } catch (err) {
          console.warn('[TCO] normalizeRelayPayload error:', err);
        }
      }
    });
    try {
      window.postMessage({ source: 'tco-net-tap-ready' }, '*');
    } catch (_) {}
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

  function clickWithoutWindowScroll(el) {
    if (!el || typeof el.click !== 'function') return;
    const sx = window.scrollX || 0, sy = window.scrollY || 0;
    el.click();
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(sx, sy);
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (typeof window.scrollTo === 'function') window.scrollTo(sx, sy);
      });
    }
  }

  function toggleLike(postId, shouldLike) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    ensureRelayTokens();
    const likeFlag = Boolean(shouldLike);
    const q = (likeFlag ? relaySessionCache.likeQuery : relaySessionCache.unlikeQuery) ||
      (likeFlag ? DEFAULT_LIKE_QUERY : DEFAULT_UNLIKE_QUERY);
    const targetMediaId = String(TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || '')
      .split('_')[0]
      .trim();
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      q &&
      q.docId &&
      /^\d+$/.test(targetMediaId) &&
      token &&
      typeof fetch === 'function' &&
      typeof URLSearchParams === 'function'
    ) {
      try {
        const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
        delete nextVars.logging_info_token;
        delete nextVars.nav_chain;
        nextVars[q.idKey || 'mediaID'] = targetMediaId;
        for (const k of ['media_id', 'post_id', 'mediaID', 'mediaId']) {
          if (Object.prototype.hasOwnProperty.call(nextVars, k)) {
            nextVars[k] = targetMediaId;
          }
        }
        const rawReqData = nextVars.requestData && typeof nextVars.requestData === 'object'
          ? nextVars.requestData
          : {};
        const cleanReqData = { ...rawReqData };
        delete cleanReqData.logging_info_token;
        delete cleanReqData.nav_chain;
        cleanReqData.container_module = cleanReqData.container_module || 'ig_text_feed_timeline';
        cleanReqData.query_text = null;
        cleanReqData.search_session_id = null;
        if (likeFlag) {
          cleanReqData.client_position = 0;
          cleanReqData.serp_session_id = null;
          cleanReqData.source_of_like = 'button';
        }
        nextVars.requestData = cleanReqData;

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
            const respUrl = String(resp?.url || '');
            if (respUrl && /\/login(?:\/|\?|$)/i.test(respUrl)) {
              TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
              return { __tcoSessionExpired: true };
            }
            if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
            return resp.text();
          })
          .then((raw) => {
            if (raw && typeof raw === 'object' && raw.__tcoSessionExpired) {
              return { ok: false, reason: 'session_expired' };
            }
            const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
            let hasErrors = false;
            if (cleaned) {
              try {
                const json = JSON.parse(cleaned);
                hasErrors = Array.isArray(json?.errors) && json.errors.length > 0;
              } catch (_) {
                const lines = cleaned.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
                let parsedAny = false;
                for (const line of lines) {
                  try {
                    const obj = JSON.parse(line);
                    parsedAny = true;
                    if (Array.isArray(obj?.errors) && obj.errors.length > 0) {
                      hasErrors = true;
                      break;
                    }
                  } catch (_e) {}
                }
                if (!parsedAny) hasErrors = true;
              }
            }
            if (!hasErrors) {
              TCO.Store?.reconcileLikeMutation?.(postId, { ok: true, isLiked: likeFlag });
              return { ok: true, via: 'graphql' };
            }
            TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_error' };
          })
          .catch(() => {
            TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_error' };
          });
      } catch (_) {
        TCO.Store?.reconcileLikeMutation?.(postId, { ok: false });
        return Promise.resolve({ ok: false, reason: 'graphql_error' });
      }
    }

    const node = findPostNodeById(postId);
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

  function toggleRepost(postId, shouldRepost) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    ensureRelayTokens();
    const q = shouldRepost ? relaySessionCache.repostQuery : relaySessionCache.unrepostQuery;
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
        for (const k of ['media_id', 'post_id', 'mediaID', 'mediaId', 'postId']) {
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
            TCO.Store?.reconcileRepostMutation?.(postId, { ok });
            return ok ? { ok: true, via: 'graphql' } : { ok: false, reason: 'graphql_error' };
          })
          .catch(() => {
            TCO.Store?.reconcileRepostMutation?.(postId, { ok: false });
            return { ok: false, reason: 'graphql_failed' };
          });
      } catch (_) {}
    }

    const node = findPostNodeById(postId);
    if (!node || !document.body || !document.body.contains(node)) {
      return Promise.resolve({ ok: false, reason: 'missing_node' });
    }
    const trig = triggerPostAction(postId, 'repost');
    if (!trig?.ok) {
      return Promise.resolve({ ok: false, reason: 'missing_btn' });
    }

    return new Promise((resolve) => {
      setTimeout(() => {
        if (dismissGuestSignInDialog()) {
          TCO.Store?.reconcileRepostMutation?.(postId, { ok: false });
          const view = TCO.Runtime?.getView?.();
          view?.toast?.(view.store?.t?.()?.toasts?.sessionExpired || 'Session expired');
          resolve({ ok: false, reason: 'session_expired' });
          return;
        }
        resolve({ ok: true, via: 'dom' });
      }, 250);
    });
  }

  function toggleSave(postId, shouldSave) {
    if (!postId) return Promise.resolve({ ok: false, reason: 'missing_id' });
    ensureRelayTokens();
    const saveFlag = Boolean(shouldSave);
    const q = (saveFlag ? relaySessionCache.saveQuery : relaySessionCache.unsaveQuery) ||
      (saveFlag ? DEFAULT_SAVE_QUERY : DEFAULT_UNSAVE_QUERY);
    const targetMediaId = String(TCO.Store?.getPost?.(postId)?.pk || apiMediaPkByCode.get(postId) || '')
      .split('_')[0]
      .trim();
    const token = relaySessionCache.lsd || relaySessionCache.fbDtsg;
    if (
      !/^\d+$/.test(targetMediaId) ||
      !token ||
      typeof fetch !== 'function' ||
      typeof URLSearchParams !== 'function'
    ) {
      return Promise.resolve({ ok: false, reason: 'missing_pk_or_token' });
    }

    try {
      const nextVars = JSON.parse(JSON.stringify(q.variables || {}));
      delete nextVars.ranking_info_token;
      delete nextVars.nav_chain;
      nextVars.media_id = targetMediaId;
      nextVars.module = nextVars.module || 'ig_text_feed_timeline';
      if (saveFlag) {
        nextVars.entry_point = nextVars.entry_point || 'feed_ufi';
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
          const respUrl = String(resp?.url || '');
          if (respUrl && /\/login(\/|\?|$)/i.test(respUrl)) {
            TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
            return { __tcoSessionExpired: true };
          }
          if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
          return resp.text();
        })
        .then((raw) => {
          if (raw && typeof raw === 'object' && raw.__tcoSessionExpired) {
            return { ok: false, reason: 'session_expired' };
          }
          const cleaned = String(raw || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
          const json = cleaned ? JSON.parse(cleaned) : {};
          const hasErrors = Array.isArray(json?.errors) && json.errors.length > 0;
          const mediaObj =
            json?.data?.data?.media ||
            json?.data?.media ||
            json?.data?.xdt_save_media?.media ||
            json?.data?.xdt_unsave_media?.media ||
            null;
          let stateOk = true;
          if (mediaObj && Object.prototype.hasOwnProperty.call(mediaObj, 'has_viewer_saved')) {
            const val = mediaObj.has_viewer_saved;
            stateOk = saveFlag ? val === true : (val === false || val === null || val === undefined);
          }
          const ok = !hasErrors && stateOk;
          if (ok) {
            TCO.Store?.reconcileSaveMutation?.(postId, { ok: true, isSaved: saveFlag });
            return { ok: true, via: 'graphql' };
          }
          TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
          return { ok: false, reason: 'graphql_error' };
        })
        .catch(() => {
          TCO.Store?.reconcileSaveMutation?.(postId, { ok: false });
          return { ok: false, reason: 'graphql_failed' };
        });
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'graphql_failed' });
    }
  }

  function triggerPostAction(postId, kind) {
    const node = findPostNodeById(postId);
    if (!node || !document.contains(node)) return { ok: false };
    const acts = readActions(node);
    const btn = kind === 'like' ? acts.likeBtn : kind === 'repost' ? acts.repostBtn : acts.replyBtn;
    if (!btn || !ownedBy(btn, node)) return { ok: false };
    clickWithoutWindowScroll(btn);
    return { ok: true };
  }

  function openPostDetail(post) {
    if (!post?.id) return false;
    fetchPostDetailReplies(post).catch(() => {});
    return true;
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

  async function navigateFeed(kind) {
    const canonicalKind = normalizeFeedKey(kind);
    const route = FEED_ROUTES[canonicalKind];
    if (!route) return { ok: false, reason: 'unknown_kind' };

    const seq = ++navSeq;
    pendingFeedTarget = { key: canonicalKind, ts: Date.now() };
    TCO.Store?.setActiveFeedKey?.(canonicalKind);

    const prevActive = (
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement.closest?.('#tco-app-root')
    ) ? document.activeElement : null;
    const restoreQuietFocus = () => {
      if (prevActive && (!document.contains || document.contains(prevActive)) && typeof prevActive.focus === 'function') {
        try { prevActive.focus({ preventScroll: true }); } catch (_) {}
      }
    };

    const allAnchors = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
      if (isForeign(a)) return false;
      if (a.closest('[data-pressable-container="true"]')) return false;
      const p = extractAnchorPath(a);
      return Boolean(p) && route.pathPat.test(p);
    });

    const visibleAnchors = allAnchors.filter((a) => (
      isVisibleControl(a) && !a.closest('[role="dialog"], [aria-hidden="true"]')
    ));
    const drawerAnchors = allAnchors.filter((a) => !visibleAnchors.includes(a));
    const inNav = (a) => Boolean(a.closest('nav, [role="navigation"], [role="tablist"], header'));
    const inStrictNav = (a) => Boolean(a.closest('nav, [role="navigation"], [role="tablist"]'));
    const isColTitle = (a) => /^column title$/i.test((a.getAttribute?.('aria-label') || '').trim());

    const bestAnchor =
      visibleAnchors.find((a) => inNav(a) && !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => matchesLabel(a, route.labelPat)) ||
      visibleAnchors.find((a) => inStrictNav(a) && !isColTitle(a)) ||
      visibleAnchors.find(inStrictNav) ||
      visibleAnchors.find((a) => !isColTitle(a)) ||
      visibleAnchors[0] ||
      drawerAnchors.find((a) => !isColTitle(a) && matchesLabel(a, route.labelPat)) ||
      drawerAnchors.find((a) => matchesLabel(a, route.labelPat)) ||
      drawerAnchors.find((a) => !isColTitle(a)) ||
      drawerAnchors[0] ||
      null;

    if (bestAnchor) {
      const via = isVisibleControl(bestAnchor) ? 'direct' : 'drawer-anchor';
      clickWithoutWindowScroll(bestAnchor);
      restoreQuietFocus();
      if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
      if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
      return { ok: true, via };
    }

    const tabPick = Array.from(document.querySelectorAll('[role="tab"], [role="link"], [role="menuitem"], [role="menuitemradio"]'))
      .find((el) => {
        if (!isVisibleControl(el)) return false;
        if (el.closest('[data-pressable-container="true"], [role="dialog"], [aria-hidden="true"]')) return false;
        return matchesLabel(el, route.labelPat);
      }) || null;

    if (tabPick) {
      clickWithoutWindowScroll(tabPick);
      restoreQuietFocus();
      if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
      if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
      return { ok: true, via: 'direct' };
    }

    const feedTriggerPat = /^(For you|Following|Liked|Saved|Feeds|Switch|為你推薦|追蹤中|已讚好|已儲存|動態|切換)/i;
    const moreTriggerPat = /^(More|Menu|更多|功能表|選單)$/i;
    const collectMenuTriggers = () => {
      const feedTriggers = [];
      const moreTriggersNav = [];
      const moreTriggersOther = [];
      const seenTriggers = new Set();
      for (const el of document.querySelectorAll('button, [role="button"]')) {
        if (!isVisibleControl(el) || el.closest('[data-pressable-container="true"]')) continue;
        if (seenTriggers.has(el)) continue;
        seenTriggers.add(el);
        if (matchesLabel(el, moreTriggerPat)) {
          if (el.closest('nav, [role="navigation"], aside, header')) moreTriggersNav.push(el);
          else moreTriggersOther.push(el);
          continue;
        }
        const hasPopup = el.getAttribute('aria-haspopup') === 'menu' || el.getAttribute('aria-expanded') !== null;
        if (hasPopup || matchesLabel(el, feedTriggerPat)) {
          feedTriggers.push(el);
        }
      }
      return [...feedTriggers, ...moreTriggersNav, ...moreTriggersOther];
    };

    const findTargetMenuItem = (excludeTrigger) => {
      const matchEl = (el) => {
        if (!isVisibleControl(el) || el === excludeTrigger) return false;
        if (el.tagName === 'A' || el.getAttribute?.('href')) {
          const p = extractAnchorPath(el);
          if (p && route.pathPat.test(p)) return true;
        }
        return matchesLabel(el, route.labelPat);
      };
      for (const box of document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"]')) {
        if (isForeign(box) || box.closest('[hidden]')) continue;
        for (const el of box.querySelectorAll('a[href], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="link"], button')) {
          if (matchEl(el)) return el;
        }
      }
      for (const el of document.querySelectorAll('a[href], [role="menuitem"], [role="menuitemradio"], [role="option"]')) {
        if (el.closest('[data-pressable-container="true"]')) continue;
        if (matchEl(el)) return el;
      }
      return null;
    };

    let triggersTried = 0;
    const candidates = collectMenuTriggers();
    for (const trigger of candidates) {
      if (seq !== navSeq) return { ok: false, reason: 'cancelled' };
      triggersTried++;
      clickWithoutWindowScroll(trigger);
      for (let attempt = 0; attempt <= 12; attempt++) {
        if (seq !== navSeq) return { ok: false, reason: 'cancelled' };
        const hit = findTargetMenuItem(trigger);
        if (hit) {
          clickWithoutWindowScroll(hit);
          restoreQuietFocus();
          if (canonicalKind === 'liked') fetchLikedFeedFromHtml().catch(() => {});
          if (canonicalKind === 'saved') ensureSavedFeedHydrated({ delayMs: 650 }).catch(() => {});
          return { ok: true, via: 'menu-sim' };
        }
        if (attempt < 12) await waitMs(50);
      }
      if (trigger.getAttribute?.('aria-expanded') === 'true' && (!document.contains || document.contains(trigger))) {
        clickWithoutWindowScroll(trigger);
      }
    }

    if (canonicalKind === 'liked' && /^\/liked(\/|$)/i.test(location.pathname || '')) {
      fetchLikedFeedFromHtml().catch(() => {});
    }
    if (canonicalKind === 'saved') {
      fetchSavedFeedFromHtml().catch(() => {});
    }
    if (TCO.isDevBuild?.()) {
      console.debug('[TCO][nav]', { kind: canonicalKind, ok: false, triggersTried });
    }
    restoreQuietFocus();
    return { ok: false, reason: 'not_found', triggersTried };
  }

  function navigateHome() {
    return navigateFeed('for_you');
  }

  function navigateBack() {
    const btn = Array.from(document.querySelectorAll('button, [role="button"]'))
      .find((b) => !isForeign(b) && /^(Back|返回)$/i.test(controlLabel(b)));
    if (btn) { btn.click(); return true; }
    if (history.length > 1) { history.back(); return true; }
    return navigateHome();
  }

  function scrollFeedDown() {
    const winStep = Math.max((typeof window !== 'undefined' ? window.innerHeight : 700) * 1.4, 900);
    if (typeof window !== 'undefined' && typeof window.scrollBy === 'function') {
      window.scrollBy({ top: winStep, behavior: 'auto' });
    }
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' && typeof getComputedStyle === 'function') {
      try {
        const candidates = document.querySelectorAll('main, section, div');
        for (const el of candidates) {
          if (!el || isForeign(el)) continue;
          if (!(el.scrollHeight > el.clientHeight + 80)) continue;
          const style = getComputedStyle(el);
          if (style && /(auto|scroll)/i.test(String(style.overflowY || ''))) {
            el.scrollTop += Math.max(el.clientHeight * 1.4, 900);
          }
        }
      } catch (_) {}
    }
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
      const node = postId ? findPostNodeById(postId) : null;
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
    if (cached && document.contains(cached)) {
      clickWithoutWindowScroll(cached);
      return { ok: true, via: 'dom' };
    }
    const store = TCO.Store?.getActive?.();
    let replyPost = store?.getPost?.(replyId) || store?.findPostById?.(replyId) || null;
    if (!replyPost && store?.repliesById) {
      const targetStr = String(replyId || '');
      for (const list of store.repliesById.values()) {
        const hit = (list || []).find((r) => r && (r.id === targetStr || r.pk === targetStr));
        if (hit) {
          replyPost = hit;
          break;
        }
      }
    }
    const lookupPost = replyPost || (replyId ? { id: String(replyId) } : null);
    if (lookupPost && lookupPost.id) {
      return fetchPostDetailReplies(lookupPost)
        .then((res) => (res?.ok
          ? { ok: true, via: 'json', replies: res.replies || [] }
          : { ok: false, via: 'json', reason: res?.reason || 'no_replies_found' }))
        .catch(() => ({ ok: false, via: 'json', reason: 'fetch_failed' }));
    }
    return { ok: false, reason: 'missing_reply' };
  }

  function loadMoreReplies() {
    if (!getPostDetailId()) return false;
    const sx = window.scrollX, sy = window.scrollY;
    const more = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter((el) => !isForeign(el) && el.tagName !== 'A' && !el.closest('a[href]'))
      .find((el) => /^(顯示更多回覆|查看其他回覆|View more replies|Show more replies|Load more replies)/i.test((el.innerText || el.textContent || '').trim()));
    if (more) {
      clickWithoutWindowScroll(more);
      requestAnimationFrame(() => window.scrollTo(sx, sy));
      return true;
    }
    return false;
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
    if (ref?.video && document.contains(ref.video)) return ref.video;
    const postId = ref?.postId || '';
    const host = (ref?.container && document.contains(ref.container))
      ? ref.container
      : (postId ? findPostNodeById(postId) : null);
    if (host && document.contains(host)) {
      const list = Array.from(host.querySelectorAll('video')).filter((v) => !postId || ownedBy(v, host));
      const fresh = list[ref?.idx || 0] || list[0] || null;
      if (fresh) {
        videoNodeIndex.set(key, { video: fresh, container: host, idx: ref?.idx || 0, postId });
        return fresh;
      }
    }
    return null;
  }

  TCO.FeedAdapter = {
    getPageFeedKind,
    isOnHomeFeed,
    getPostDetailInfo,
    getPostDetailId,
    buildCleanPostUrl,
    ensurePermalinkHydrated,
    readActions,
    readFeedOrDetailSnapshot,
    triggerPostAction,
    toggleLike,
    toggleRepost,
    toggleSave,
    ensureRelayTokens,
    getMediaPkByCode: (code) => apiMediaPkByCode.get(String(code || '')) || '',
    getRelayPvFlags: () => ({ ...(relaySessionCache.pvFlags || {}) }),
    getRelayTokens: () => ({ lsd: relaySessionCache.lsd || '', fbDtsg: relaySessionCache.fbDtsg || '' }),
    handleRelayTapMessage,
    _inspectRelaySessionCache: () => ({ ...relaySessionCache }),
    normalizeRelayPayload: (payload, focalPostId = '') => TCO.RelayParser?.normalizeRelayPayload?.(payload, null, { focalPostId }),
    fetchPostDetailReplies,
    fetchSortedPostReplies,
    fetchMorePostReplies,
    DEFAULT_POST_PAGE_DOWNWARD_QUERY,
    fetchMoreFeed,
    refreshFeed,
    hydratePostContext,
    fetchSavedFeedFromHtml,
    scanCurrentPageSavedScripts,
    scanCurrentPageLikedScripts,
    ensureSavedFeedHydrated,
    openPostDetail,
    navigateFeed,
    getPendingFeedTarget,
    clearPendingFeedTarget,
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
