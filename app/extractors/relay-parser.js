(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const U = TCO.ExtractUtils;

  function getBaseOrigin() {
    if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
      return window.location.origin;
    }
    if (typeof location !== 'undefined' && location && /^https?:$/i.test(location.protocol)) {
      return location.origin;
    }
    return 'https://www.threads.com';
  }

  function formatApiCount(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '';
    if (num < 10000) return String(Math.round(num));
    if (num < 1000000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  }

  function normalizeFeedKey(key) {
    if (typeof TCO.Store?.normalizeFeedKey === 'function') {
      return TCO.Store.normalizeFeedKey(key);
    }
    const k = String(key || '').trim().toLowerCase();
    if (!k || k === 'home' || k === 'for_you' || k === 'foryou') return 'for_you';
    return k;
  }

  const SAVED_COLLECTION_KEY_RE = /^(saved_posts|saved_media|saved_posts_connection|saved_media_connection|xdt_api__v1__feed__saved)$/i;
  const LIKED_COLLECTION_KEY_RE = /^(liked_posts|liked_media|liked_posts_connection|liked_media_connection|xdt_api__v1__feed__liked)$/i;

  function hasPayloadCollectionKey(payload, keyRe) {
    if (!payload || typeof payload !== 'object') return false;
    const stack = [payload];
    const visited = new WeakSet();
    let steps = 0;
    const MAX_SCAN_NODES = 6000;

    while (stack.length && steps < MAX_SCAN_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          const item = cur[i];
          if (item && typeof item === 'object' && !visited.has(item)) {
            stack.push(item);
          }
        }
        continue;
      }

      for (const [key, val] of Object.entries(cur)) {
        if (keyRe.test(key)) {
          return true;
        }
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }
    return false;
  }

  function findCollectionSubtrees(payload, keyRe) {
    const out = [];
    if (!payload || typeof payload !== 'object') return out;
    const stack = [payload];
    const visited = new WeakSet();
    let steps = 0;
    const MAX_SCAN_NODES = 12000;

    while (stack.length && steps < MAX_SCAN_NODES) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          const item = cur[i];
          if (item && typeof item === 'object' && !visited.has(item)) {
            stack.push(item);
          }
        }
        continue;
      }

      const entries = Object.entries(cur);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, val] = entries[i];
        if (!val || typeof val !== 'object') continue;
        if (keyRe.test(key)) {
          out.push(val);
        } else if (!visited.has(val)) {
          stack.push(val);
        }
      }
    }
    return out;
  }

  function hasSavedPayloadKeys(payload) {
    return hasPayloadCollectionKey(payload, SAVED_COLLECTION_KEY_RE);
  }

  function hasLikedPayloadKeys(payload) {
    return hasPayloadCollectionKey(payload, LIKED_COLLECTION_KEY_RE);
  }

  function inferFeedKey(meta = null, pathname = '', rawPayload = null) {
    const variant = String(meta?.variables?.variant || '').trim().toLowerCase();
    if (variant === 'following') return 'following';
    if (variant === 'for_you') return 'for_you';
    const fname = String(meta?.friendlyName || '');
    const isMutation = /Mutation/i.test(fname);
    if (!isMutation) {
      if (/BarcelonaLikedPageViewer|BarcelonaLikedPageRefetch|LikedPageViewer|LikedPageRefetch|LikedTimeline|LikedPosts|liked_posts|liked_media|xdt_api__v1__feed__liked/i.test(fname)) return 'liked';
      if (/BarcelonaSavedPageViewer|BarcelonaSavedPageRefetch|SavedPageViewer|SavedPageRefetch|SavedTimeline|SavedPosts|saved_posts|saved_media|xdt_api__v1__feed__saved/i.test(fname)) return 'saved';
      if (/Following/i.test(fname)) return 'following';
      if (/Search/i.test(fname)) return 'search';
      if (/ForYou/i.test(fname)) return 'for_you';
      if (/Profile|UserPosts/i.test(fname)) return 'profile';
    }
    const hasLiked = hasLikedPayloadKeys(rawPayload);
    const hasSaved = hasSavedPayloadKeys(rawPayload);
    if (hasLiked && !hasSaved) return 'liked';
    if (hasSaved && !hasLiked) return 'saved';

    const rawPath = String(
      pathname || (typeof location !== 'undefined' && location.pathname) || '/'
    );
    if (/^\/liked(\/|$)/i.test(rawPath)) return 'liked';
    if (/^\/saved(\/|$)/i.test(rawPath)) return 'other';
    if (/^\/following(\/|$)/i.test(rawPath)) return 'following';
    if (/^\/search(\/|$)/i.test(rawPath)) return 'search';
    if (/^\/@[^/]+\/?$/i.test(rawPath)) return 'profile';
    return 'for_you';
  }

  function pickImageUrls(candidates) {
    if (!Array.isArray(candidates) || !candidates.length) {
      return { url: '', thumbUrl: '' };
    }
    const url = String(candidates[0]?.url || '').trim();
    const sized = candidates
      .filter((c) => c && c.url && Number.isFinite(Number(c.width)) && Number(c.width) >= 320)
      .sort((a, b) => Number(a.width) - Number(b.width));
    const thumbUrl = String(sized[0]?.url || url).trim();
    return { url, thumbUrl };
  }

  const GIPHY_VARIANT_ORDER = ['fixed_height', 'original', 'downsized', 'fixed_width'];

  function cleanPostText(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    return raw.replace(/[\uFFFC\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  }

  function isHttpUrl(val) {
    return typeof val === 'string' && /^https?:\/\//i.test(val.trim());
  }

  function pickGiphyVariant(bucket) {
    if (!bucket || typeof bucket !== 'object') return null;
    const keys = [];
    for (const k of GIPHY_VARIANT_ORDER) {
      if (bucket[k] && typeof bucket[k] === 'object') keys.push(k);
    }
    for (const [k, v] of Object.entries(bucket)) {
      if (!keys.includes(k) && v && typeof v === 'object') keys.push(k);
    }
    for (const k of keys) {
      const v = bucket[k];
      const img = isHttpUrl(v.webp) ? v.webp.trim()
        : (isHttpUrl(v.url) ? v.url.trim()
          : (isHttpUrl(v.gif_url) ? v.gif_url.trim() : ''));
      const mp4 = isHttpUrl(v.mp4) ? v.mp4.trim() : '';
      if (img || mp4) {
        return {
          url: img,
          mp4,
          width: Number(v.width) || 0,
          height: Number(v.height) || 0
        };
      }
    }
    return null;
  }

  function extractGiphyMedia(rawPost) {
    if (!rawPost || typeof rawPost !== 'object') return [];
    const sources = [
      rawPost.text_post_app_info?.giphy_media_info,
      rawPost.giphy_media_info,
      rawPost.gif_media_info,
      rawPost.media?.giphy_media_info,
      rawPost.media?.gif_media_info
    ];
    const frags = rawPost.text_post_app_info?.text_fragments?.fragments;
    if (Array.isArray(frags)) {
      for (const f of frags) {
        if (!f || typeof f !== 'object') continue;
        sources.push(
          f.giphy_media_info,
          f.gif_media_info,
          f.sticker_fragment?.giphy_media_info,
          f.media?.giphy_media_info
        );
      }
    }
    const out = [];
    const seenInfo = new Set();
    for (const info of sources) {
      if (!info || typeof info !== 'object' || seenInfo.has(info)) continue;
      seenInfo.add(info);
      const proxied = pickGiphyVariant(info.first_party_cdn_proxied_images);
      const regular = pickGiphyVariant(info.images);
      const topImg = [info.webp, info.url, info.gif_url, info.sticker_url]
        .map((u) => (isHttpUrl(u) ? u.trim() : ''))
        .find(Boolean) || '';
      const isSticker = Boolean(info.is_sticker);
      const alt = cleanPostText(String(info.title || info.accessibility_caption || '')) || (isSticker ? 'Sticker' : 'GIF');

      const primaryImg = proxied?.url || regular?.url || topImg;
      const altImg = [proxied?.url, regular?.url, topImg].find((u) => u && u !== primaryImg) || '';
      const mp4Url = proxied?.mp4 || regular?.mp4 || (isHttpUrl(info.mp4) ? info.mp4.trim() : '');
      const width = proxied?.width || regular?.width || Number(info.width) || 0;
      const height = proxied?.height || regular?.height || Number(info.height) || 0;

      if (primaryImg) {
        out.push({
          type: 'image',
          url: primaryImg,
          thumbUrl: primaryImg,
          fallbackUrl: altImg,
          isGif: true,
          isSticker,
          width,
          height,
          alt
        });
      } else if (mp4Url) {
        out.push({
          type: 'video',
          url: mp4Url,
          poster: '',
          fallbackUrl: '',
          liveKey: '',
          isLiveStream: false,
          isGif: true,
          isSticker,
          width,
          height,
          alt
        });
      }
    }
    return out;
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
        const firstVid = item.video_versions[0] || null;
        const firstPoster = item.image_versions2?.candidates?.[0] || null;
        const vidUrl = firstVid?.url || '';
        const poster = firstPoster?.url || '';
        const width = Number(item.original_width || firstVid?.width || firstPoster?.width || 0) || 0;
        const height = Number(item.original_height || firstVid?.height || firstPoster?.height || 0) || 0;
        const key = vidUrl || poster;
        if (key && !seen.has(key)) {
          seen.add(key);
          media.push({
            type: 'video',
            url: vidUrl,
            poster,
            width,
            height,
            liveKey: '',
            isLiveStream: !vidUrl,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
        continue;
      }
      const candidates = item.image_versions2?.candidates;
      if (Array.isArray(candidates) && candidates.length) {
        const firstCand = candidates[0] || null;
        const { url: imgUrl, thumbUrl } = pickImageUrls(candidates);
        const width = Number(item.original_width || firstCand?.width || 0) || 0;
        const height = Number(item.original_height || firstCand?.height || 0) || 0;
        if (imgUrl && !seen.has(imgUrl)) {
          seen.add(imgUrl);
          media.push({
            type: 'image',
            url: imgUrl,
            thumbUrl,
            width,
            height,
            alt: item.accessibility_caption || rawPost.accessibility_caption || ''
          });
        }
      }
    }
    for (const gm of extractGiphyMedia(rawPost)) {
      const key = gm.url || gm.poster || '';
      if (key && !seen.has(key)) {
        seen.add(key);
        media.push(gm);
      }
    }
    return media;
  }

  function cleanPostTextPreserveSpaces(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    return raw.replace(/[\uFFFC\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  }

  function extractFragmentsContent(rawPost) {
    const frags = rawPost?.text_post_app_info?.text_fragments?.fragments;
    if (!Array.isArray(frags) || !frags.length) {
      return { text: '', inlineSegments: [], hasInlineStickers: false };
    }
    const textParts = [];
    const segments = [];
    let hasInlineStickers = false;

    const pushTextSeg = (chunk) => {
      if (!chunk) return;
      const last = segments.length ? segments[segments.length - 1] : null;
      if (last && last.type === 'text') {
        last.text += chunk;
      } else {
        segments.push({ type: 'text', text: chunk });
      }
    };

    for (const f of frags) {
      if (!f || typeof f !== 'object') continue;
      const stickerInfo = (f.inline_sticker_fragment && typeof f.inline_sticker_fragment === 'object')
        ? f.inline_sticker_fragment
        : null;
      const stickerUrl = stickerInfo
        ? ([stickerInfo.sticker_url, stickerInfo.webp_url, stickerInfo.url]
            .map((u) => (isHttpUrl(u) ? u.trim() : ''))
            .find(Boolean) || '')
        : '';
      if ((f.fragment_type === 'inline_sticker' || stickerInfo) && stickerUrl) {
        hasInlineStickers = true;
        segments.push({
          type: 'sticker',
          url: stickerUrl,
          stickerId: String(stickerInfo?.sticker_id || stickerInfo?.community_inline_sticker_id || ''),
          alt: 'Sticker'
        });
        continue;
      }
      const rawChunk =
        f.plaintext ||
        f.text_fragment?.plaintext ||
        f.link_fragment?.display_text ||
        f.mention_fragment?.plaintext ||
        f.tag_fragment?.plaintext ||
        f.text ||
        '';
      const cleaned = cleanPostTextPreserveSpaces(rawChunk);
      if (cleaned) {
        textParts.push(cleaned);
        pushTextSeg(cleaned);
      }
    }

    return {
      text: cleanPostText(textParts.join('')),
      inlineSegments: hasInlineStickers ? segments : [],
      hasInlineStickers
    };
  }

  function extractTextFromFragments(frags) {
    if (!Array.isArray(frags) || !frags.length) return '';
    return cleanPostText(
      frags
        .map((f) => {
          const stickerInfo = (f?.inline_sticker_fragment && typeof f.inline_sticker_fragment === 'object')
            ? f.inline_sticker_fragment
            : null;
          const hasStickerUrl = Boolean(
            stickerInfo && [stickerInfo.sticker_url, stickerInfo.webp_url, stickerInfo.url].some(isHttpUrl)
          );
          if ((f?.fragment_type === 'inline_sticker' || stickerInfo) && hasStickerUrl) return '';
          return (
            f?.plaintext ||
            f?.text_fragment?.plaintext ||
            f?.link_fragment?.display_text ||
            f?.mention_fragment?.plaintext ||
            f?.tag_fragment?.plaintext ||
            f?.text ||
            ''
          );
        })
        .join('')
    );
  }

  function hasBrokenOrMaskedChars(s) {
    if (!s || typeof s !== 'string') return false;
    if (/[\u2591-\u2593\uFFFD]/.test(s)) return true;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF) {
        const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (next < 0xDC00 || next > 0xDFFF) return true;
        i += 1;
      } else if (code >= 0xDC00 && code <= 0xDFFF) {
        return true;
      }
    }
    return false;
  }

  function extractTextFromRelayPost(rawPost) {
    const fragInfo = extractFragmentsContent(rawPost);
    if (fragInfo.hasInlineStickers) return fragInfo.text;
    const cap = typeof rawPost?.caption?.text === 'string' ? cleanPostText(rawPost.caption.text) : '';
    if (!cap) return fragInfo.text;
    if (fragInfo.text && hasBrokenOrMaskedChars(cap) && !hasBrokenOrMaskedChars(fragInfo.text)) {
      return fragInfo.text;
    }
    return cap;
  }

  function extractLinkCardsFromRelayPost(rawPost) {
    const linkAtt = rawPost?.text_post_app_info?.link_preview_attachment;
    if (!linkAtt || typeof linkAtt !== 'object' || !linkAtt.url) return [];
    const origin = getBaseOrigin();
    const parsed = U?.safeParseUrl ? U.safeParseUrl(linkAtt.url, origin) : null;
    return [{
      url: linkAtt.url,
      domain: linkAtt.display_url || parsed?.hostname?.replace(/^www\./, '') || '',
      title: linkAtt.title || '',
      subtitle: '',
      thumb: linkAtt.image_url || ''
    }];
  }

  const loggedParentShapes = new Set();
  const PARENT_SHAPE_LOG_MAX = 10;

  function maybeLogParentShape(rawPost, appInfo) {
    if (!TCO.isDevBuild?.() || loggedParentShapes.size >= PARENT_SHAPE_LOG_MAX) return;
    const hasSignal = Boolean(
      appInfo?.share_info ||
      rawPost?.is_repost ||
      rawPost?.reposted_post ||
      rawPost?.reposted_by ||
      appInfo?.reply_to_author ||
      rawPost?.reply_to_author ||
      rawPost?.reply_to_post_id ||
      rawPost?.in_reply_to
    );
    if (!hasSignal) return;
    const shareKeys = appInfo?.share_info && typeof appInfo.share_info === 'object'
      ? Object.keys(appInfo.share_info).sort().join(',')
      : '';
    const rawKeys = Object.keys(rawPost || {}).filter((k) => /repost|quote|reply|share|parent/i.test(k)).sort().join(',');
    const sig = `${shareKeys}|${rawKeys}`;
    if (!sig || loggedParentShapes.has(sig)) return;
    loggedParentShapes.add(sig);
    console.debug('[TCO-PARENT-SHAPE]', {
      rawKeys,
      shareInfoShape: appInfo?.share_info ? redactDmShape(appInfo.share_info, 0, 3) : null,
      inReplyToShape: rawPost?.in_reply_to ? redactDmShape(rawPost.in_reply_to, 0, 3) : null
    });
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
    const appInfo = rawPost.text_post_app_info || {};
    const quotedRaw = depth < 1 ? (appInfo.share_info?.quoted_post || rawPost.quoted_post) : null;
    const quotedPost = quotedRaw ? relayPostToRecord(quotedRaw, depth + 1) : null;

    const repostedRaw = depth < 1 ? (appInfo.share_info?.reposted_post || rawPost.reposted_post || null) : null;
    const repostedPost = repostedRaw ? relayPostToRecord(repostedRaw, depth + 1) : null;
    const repostedPostId = String(
      repostedPost?.id ||
      appInfo.share_info?.reposted_post_id ||
      rawPost.reposted_post_id ||
      ''
    ).trim();
    const reposterFromRaw = String(
      rawPost.reposted_by?.username ||
      appInfo.share_info?.reposted_by?.username ||
      ''
    ).trim();
    const repostedBy = reposterFromRaw || ((repostedPost || rawPost.is_repost) ? username : '');

    const replyToAuthor = String(
      appInfo.reply_to_author?.username ||
      rawPost.reply_to_author?.username ||
      rawPost.in_reply_to_user?.username ||
      rawPost.in_reply_to?.user?.username ||
      ''
    ).trim();
    const rawReplyId =
      appInfo.reply_to_post_code ||
      rawPost.reply_to_post_code ||
      rawPost.in_reply_to?.code ||
      appInfo.reply_to_post_id ||
      rawPost.reply_to_post_id ||
      rawPost.in_reply_to_post_id ||
      rawPost.in_reply_to_id ||
      appInfo.in_reply_to_id ||
      rawPost.in_reply_to?.pk ||
      rawPost.in_reply_to?.id ||
      '';
    const replyToPostId = String(rawReplyId || '').trim().split('_')[0];
    const authorPk = String(rawPost.user?.pk || rawPost.user?.id || '').split('_')[0];

    if (depth === 0 && !quotedPost && !repostedPost && !replyToAuthor && !replyToPostId) {
      maybeLogParentShape(rawPost, appInfo);
    }

    const likeCountNum = Number(rawPost.like_count);
    const replyCountNum = Number(appInfo.direct_reply_count);
    const repostCountNum = Number(appInfo.repost_count);

    const fragInfo = extractFragmentsContent(rawPost);
    const resolvedText = fragInfo.hasInlineStickers ? fragInfo.text : extractTextFromRelayPost(rawPost);

    return TCO.Schema.createPostRecord({
      id: code,
      pk: rawPk,
      authorPk,
      username,
      avatarUrl: rawPost.user?.profile_pic_url || '',
      topicTag: appInfo.related_tags?.tag_name || '',
      url,
      postHref,
      timestamp: takenAt * 1000,
      rawTime: '',
      text: resolvedText,
      inlineSegments: fragInfo.inlineSegments,
      media: extractMediaFromRelayPost(rawPost),
      linkCards: extractLinkCardsFromRelayPost(rawPost),
      quotedPostId: quotedPost?.id || '',
      quotedPost,
      repostedPostId,
      repostedPost,
      repostedBy,
      replyToAuthor,
      replyToUsername: replyToAuthor,
      replyToPostId,
      likesLabel: formatApiCount(rawPost.like_count),
      repliesLabel: formatApiCount(appInfo.direct_reply_count),
      repostsLabel: formatApiCount(appInfo.repost_count),
      likes: Number.isFinite(likeCountNum) ? likeCountNum : undefined,
      replies: Number.isFinite(replyCountNum) ? replyCountNum : undefined,
      reposts: Number.isFinite(repostCountNum) ? repostCountNum : undefined,
      isLiked: Boolean(rawPost.has_liked),
      isSaved: Boolean(rawPost.has_viewer_saved ?? rawPost.has_saved ?? rawPost.viewer_has_saved ?? rawPost.is_saved)
    });
  }

  function normalizeRelayPayload(rawPayload, metaOrOpts = null, maybeOpts = {}) {
    let meta = null;
    let opts = maybeOpts || {};
    if (typeof metaOrOpts === 'string') {
      opts = { ...opts, focalPostId: metaOrOpts };
    } else if (metaOrOpts && typeof metaOrOpts === 'object') {
      meta = metaOrOpts;
    }

    const targetPostId = String(meta?.targetPostId || opts.targetPostId || opts.focalPostId || '');
    const targetPostPk = String(meta?.targetPostPk || opts.targetPostPk || '').split('_')[0];
    const source = String(meta?.source || opts.source || 'relay');
    const isUpward = Boolean(
      opts.isUpward ||
      /BarcelonaPostPageUpwardQuery/i.test(String(meta?.friendlyName || ''))
    );
    const isPermalink = source === 'permalink_sjs' || Boolean(meta?.targetPostId || opts.targetPostId || opts.detailOnly);
    const focalPostId = targetPostId;
    const feedKey = normalizeFeedKey(opts.feedKey || inferFeedKey(meta, opts.pathname || '', rawPayload));
    const isFeedEnvelope = Boolean(
      !isPermalink &&
      !isUpward &&
      !targetPostId &&
      (
        opts.strictCollection ||
        rawPayload?.data?.feedData ||
        rawPayload?.data?.xdt_text_app_viewer?.saved_media ||
        rawPayload?.data?.xdt_text_app_viewer?.liked_media ||
        /BarcelonaFeedPaginationDirectQuery|SavedPage|LikedPage|ForYou|FollowingFeed/i.test(String(meta?.friendlyName || ''))
      )
    );
    const batch = TCO.Schema.createStandardBatch(source, feedKey);
    if (!rawPayload || typeof rawPayload !== 'object') return batch;

    const isRootPost = (rec) => Boolean(
      rec &&
      ((targetPostId && rec.id === targetPostId) || (targetPostPk && rec.pk && rec.pk === targetPostPk))
    );

    const stack = [rawPayload];
    const visited = new WeakSet();
    const nestedPostsConns = new WeakSet();
    const directRepliesConns = new WeakSet();
    const chains = [];
    const replyChains = [];
    let sawDirectReplies = false;
    const rawReplyLevelByRec = new WeakMap();
    const orderedFeedIds = [];
    const embeddedIds = new Set();
    const explicitUnsavedIds = new Set();
    const explicitUnlikedIds = new Set();
    let containingChain = null;
    let replyPageInfo = null;
    let replyPageInfoPriority = 0;
    const feedPageCandidates = Object.create(null);
    let steps = 0;
    const MAX_NODES = 40000;

    const considerFeedPageInfo = (targetKey, pi, priority) => {
      if (!targetKey || !pi || typeof pi !== 'object' || typeof pi.has_next_page !== 'boolean') return;
      const incomingHasCursor = Boolean(pi.end_cursor);
      const prev = feedPageCandidates[targetKey];
      if (!prev) {
        feedPageCandidates[targetKey] = { pi, priority };
        return;
      }
      if (priority < prev.priority) return;
      const prevHasCursor = Boolean(prev.pi?.end_cursor);
      if (priority > prev.priority) {
        feedPageCandidates[targetKey] = { pi, priority };
      } else if (!prevHasCursor && (incomingHasCursor || pi.has_next_page === false)) {
        feedPageCandidates[targetKey] = { pi, priority };
      }
    };

    const isRootLevelCollection = (node) => {
      if (!node || typeof node !== 'object') return false;
      if (node === rawPayload) return true;
      if (rawPayload.data && typeof rawPayload.data === 'object') {
        if (node === rawPayload.data) return true;
        for (const v of Object.values(rawPayload.data)) {
          if (v === node) return true;
        }
      }
      return false;
    };

    const isStrictFeedTarget = !isPermalink && !isUpward && !targetPostId && (feedKey === 'saved' || feedKey === 'liked');
    if (isStrictFeedTarget) {
      const keyRe = feedKey === 'saved' ? SAVED_COLLECTION_KEY_RE : LIKED_COLLECTION_KEY_RE;
      const matchedCollections = findCollectionSubtrees(rawPayload, keyRe);
      if (matchedCollections.length > 0) {
        stack.length = 0;
        for (let i = matchedCollections.length - 1; i >= 0; i--) {
          const col = matchedCollections[i];
          if (col && typeof col === 'object' && !Array.isArray(col) && col.page_info) {
            considerFeedPageInfo(feedKey, col.page_info, 3);
          }
          stack.push(col);
        }
      } else if (opts.strictCollection === true) {
        return batch;
      }
    }

    const recordAncestors = (postId, ancestorRecs) => {
      if (!postId || !Array.isArray(ancestorRecs) || !ancestorRecs.length) return;
      const pid = String(postId);
      const ids = [];
      const seen = new Set([pid]);
      for (const rec of ancestorRecs) {
        const aid = typeof rec === 'string' ? rec : rec?.id;
        if (!aid || seen.has(aid)) continue;
        seen.add(aid);
        ids.push(aid);
      }
      if (ids.length) {
        batch.collections.ancestorsByPostId[pid] = ids;
      }
    };

    const considerReplyPageInfo = (pi, priority) => {
      if (!pi || typeof pi.has_next_page !== 'boolean') return;
      const incomingHasMore = Boolean(pi.has_next_page && pi.end_cursor);
      const currentHasMore = Boolean(replyPageInfo?.has_next_page && replyPageInfo?.end_cursor);
      if (!replyPageInfo) {
        replyPageInfo = pi;
        replyPageInfoPriority = priority;
        return;
      }
      if (priority < replyPageInfoPriority) return;
      if (priority > replyPageInfoPriority) {
        replyPageInfo = pi;
        replyPageInfoPriority = priority;
        return;
      }
      if (currentHasMore && !incomingHasMore) return;
      if (!currentHasMore && incomingHasMore) {
        replyPageInfo = pi;
        replyPageInfoPriority = priority;
      }
    };

    const addUser = (rawUser) => {
      if (!rawUser || typeof rawUser !== 'object') return;
      const uname = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
      if (!uname) return;
      const prev = batch.entities.users[uname];
      batch.entities.users[uname] = TCO.Schema.createUserRecord({
        ...(prev || {}),
        username: uname,
        fullName: rawUser.full_name || prev?.fullName || '',
        avatarUrl: rawUser.profile_pic_url || prev?.avatarUrl || ''
      });
    };

    const recordPost = (rawPost) => {
      const rec = relayPostToRecord(rawPost);
      if (!rec) return null;
      addUser(rawPost?.user);
      const qRec = rec.content?.quotedPost;
      if (qRec && qRec.id && qRec.id !== rec.id) {
        const quotedRawUser = rawPost?.text_post_app_info?.share_info?.quoted_post?.user || rawPost?.quoted_post?.user;
        addUser(quotedRawUser);
        batch.entities.posts[qRec.id] = qRec;
        embeddedIds.add(qRec.id);
      }
      const rRec = rec.content?.repostedPost;
      if (rRec && rRec.id && rRec.id !== rec.id) {
        const repostedRawUser = rawPost?.text_post_app_info?.share_info?.reposted_post?.user || rawPost?.reposted_post?.user;
        addUser(repostedRawUser);
        batch.entities.posts[rRec.id] = rRec;
        embeddedIds.add(rRec.id);
      }
      if (rawPost && (
        rawPost.has_viewer_saved === false ||
        rawPost.has_saved === false ||
        rawPost.viewer_has_saved === false ||
        rawPost.is_saved === false
      )) {
        explicitUnsavedIds.add(rec.id);
      }
      if (rawPost && rawPost.has_liked === false) {
        explicitUnlikedIds.add(rec.id);
      }
      batch.entities.posts[rec.id] = rec;
      return rec;
    };

    const isRawPostLike = (obj) => Boolean(
      obj &&
      typeof obj === 'object' &&
      typeof obj.code === 'string' &&
      (typeof obj.taken_at === 'number' || typeof obj.taken_at === 'string') &&
      obj.user
    );

    const parseThreadItems = (arr) => {
      const recs = [];
      for (const item of arr) {
        const rec = recordPost(item?.post || item?.media || item);
        if (rec) recs.push(rec);
      }
      return recs;
    };

    const extractListContainer = (arr, isEdgeList = false) => {
      for (const entry of arr) {
        const item = (entry?.node && typeof entry.node === 'object') ? entry.node : entry;
        if (!item || typeof item !== 'object') continue;
        const threadItems = Array.isArray(item.thread_items) && item.thread_items.length
          ? item.thread_items
          : (Array.isArray(item.thread?.thread_items) && item.thread.thread_items.length
            ? item.thread.thread_items
            : (Array.isArray(item.text_post_app_thread?.thread_items) && item.text_post_app_thread.thread_items.length
              ? item.text_post_app_thread.thread_items
              : null));
        if (threadItems) {
          const recs = parseThreadItems(threadItems);
          if (recs.length) {
            chains.push(recs);
            if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
          }
        } else if (item.media && typeof item.media === 'object') {
          const rawMedia = item.media.post && typeof item.media.post === 'object' ? item.media.post : item.media;
          const rec = recordPost(rawMedia);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.post && typeof item.post === 'object') {
          const rec = recordPost(item.post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.saved_post && typeof item.saved_post === 'object') {
          const rec = recordPost(item.saved_post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.saved_media && typeof item.saved_media === 'object') {
          const rec = recordPost(item.saved_media);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.liked_post && typeof item.liked_post === 'object') {
          const rec = recordPost(item.liked_post);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (item.liked_media && typeof item.liked_media === 'object') {
          const rec = recordPost(item.liked_media);
          if (rec?.id) orderedFeedIds.push(rec.id);
        } else if (isRawPostLike(item)) {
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
      if (Array.isArray(cur.saved_posts) && cur.saved_posts.length) {
        extractListContainer(cur.saved_posts, false);
      }
      if (Array.isArray(cur.saved_media) && cur.saved_media.length) {
        extractListContainer(cur.saved_media, false);
      }
      if (Array.isArray(cur.liked_posts) && cur.liked_posts.length) {
        extractListContainer(cur.liked_posts, false);
      }
      if (Array.isArray(cur.liked_media) && cur.liked_media.length) {
        extractListContainer(cur.liked_media, false);
      }

      if (cur.saved_media?.page_info) considerFeedPageInfo('saved', cur.saved_media.page_info, 3);
      if (cur.saved_posts?.page_info) considerFeedPageInfo('saved', cur.saved_posts.page_info, 3);
      if (cur.saved_media_connection?.page_info) considerFeedPageInfo('saved', cur.saved_media_connection.page_info, 3);
      if (cur.saved_posts_connection?.page_info) considerFeedPageInfo('saved', cur.saved_posts_connection.page_info, 3);
      if (cur.liked_media?.page_info) considerFeedPageInfo('liked', cur.liked_media.page_info, 3);
      if (cur.liked_posts?.page_info) considerFeedPageInfo('liked', cur.liked_posts.page_info, 3);
      if (cur.liked_media_connection?.page_info) considerFeedPageInfo('liked', cur.liked_media_connection.page_info, 3);
      if (cur.liked_posts_connection?.page_info) considerFeedPageInfo('liked', cur.liked_posts_connection.page_info, 3);
      if (!isPermalink && !isUpward && !targetPostId && cur.feedData?.page_info) {
        considerFeedPageInfo(feedKey, cur.feedData.page_info, 3);
      }
      if (
        (feedKey === 'for_you' || feedKey === 'following' || feedKey === 'saved' || feedKey === 'liked') &&
        !isPermalink &&
        !isUpward &&
        !targetPostId &&
        !nestedPostsConns.has(cur) &&
        !directRepliesConns.has(cur) &&
        cur.page_info &&
        typeof cur.page_info.has_next_page === 'boolean' &&
        (Array.isArray(cur.edges) || Array.isArray(cur.items))
      ) {
        considerFeedPageInfo(feedKey, cur.page_info, isRootLevelCollection(cur) ? 2 : 1);
      }

      if (Array.isArray(cur.thread_items) && cur.thread_items.length) {
        const recs = parseThreadItems(cur.thread_items);
        if (recs.length) {
          chains.push(recs);
          if (recs[0]?.id) orderedFeedIds.push(recs[0].id);
        }
      }

      if (cur.containing_thread && typeof cur.containing_thread === 'object') {
        if (cur.containing_thread.posts && typeof cur.containing_thread.posts === 'object') {
          nestedPostsConns.add(cur.containing_thread.posts);
        }
        if (isFeedEnvelope) {
          visited.add(cur.containing_thread);
        } else if (Array.isArray(cur.containing_thread.thread_items)) {
          const recs = parseThreadItems(cur.containing_thread.thread_items);
          if (recs.length) containingChain = recs;
        }
      }

      if (Array.isArray(cur.reply_threads) && cur.reply_threads.length) {
        if (isFeedEnvelope) {
          visited.add(cur.reply_threads);
        } else {
          if (cur.page_info && typeof cur.page_info.has_next_page === 'boolean') {
            considerReplyPageInfo(cur.page_info, 2);
          }
          for (const rt of cur.reply_threads) {
            if (Array.isArray(rt?.thread_items) && rt.thread_items.length) {
              const recs = parseThreadItems(rt.thread_items);
              if (recs.length) replyChains.push(recs);
            }
          }
        }
      }

      if (cur.direct_replies && typeof cur.direct_replies === 'object') {
        directRepliesConns.add(cur.direct_replies);
        if (isFeedEnvelope) {
          visited.add(cur.direct_replies);
        } else {
          sawDirectReplies = true;
          if (cur.direct_replies.page_info && typeof cur.direct_replies.page_info.has_next_page === 'boolean') {
            considerReplyPageInfo(cur.direct_replies.page_info, 3);
          }
          if (Array.isArray(cur.direct_replies.edges) && cur.direct_replies.edges.length) {
            for (const edge of cur.direct_replies.edges) {
              const node = edge?.node;
              if (!node || typeof node !== 'object') continue;
              if (node.posts && typeof node.posts === 'object') {
                nestedPostsConns.add(node.posts);
              }
              if (Array.isArray(node.posts?.edges) && node.posts.edges.length) {
                const recs = [];
                for (const pEdge of node.posts.edges) {
                  const rawItem = pEdge?.node?.post || pEdge?.node?.media || pEdge?.node || pEdge?.post || pEdge;
                  const rec = recordPost(rawItem);
                  if (rec) {
                    const rawLvl = rawItem?.text_post_app_info?.reply_level ?? rawItem?.reply_level ?? pEdge?.node?.reply_level;
                    if (rawLvl !== undefined && rawLvl !== null && rawLvl !== '' && Number.isFinite(Number(rawLvl))) {
                      rawReplyLevelByRec.set(rec, Math.max(0, Math.min(2, Math.floor(Number(rawLvl)))));
                    }
                    recs.push(rec);
                  }
                }
                if (recs.length) replyChains.push(recs);
              } else if (Array.isArray(node.thread_items) && node.thread_items.length) {
                const recs = parseThreadItems(node.thread_items);
                if (recs.length) replyChains.push(recs);
              } else {
                const singleRaw = node.post || node.media || (isRawPostLike(node) ? node : null);
                if (singleRaw) {
                  const rec = recordPost(singleRaw);
                  if (rec) {
                    const rawLvl = singleRaw?.text_post_app_info?.reply_level ?? singleRaw?.reply_level;
                    if (rawLvl !== undefined && rawLvl !== null && rawLvl !== '' && Number.isFinite(Number(rawLvl))) {
                      rawReplyLevelByRec.set(rec, Math.max(0, Math.min(2, Math.floor(Number(rawLvl)))));
                    }
                    replyChains.push([rec]);
                  }
                }
              }
            }
          }
        }
      } else if (!isFeedEnvelope && cur.reply_threads_connection?.page_info && typeof cur.reply_threads_connection.page_info.has_next_page === 'boolean') {
        considerReplyPageInfo(cur.reply_threads_connection.page_info, 3);
      } else if (
        !isFeedEnvelope &&
        !nestedPostsConns.has(cur) &&
        cur.page_info &&
        typeof cur.page_info.has_next_page === 'boolean' &&
        (Array.isArray(cur.edges) || Array.isArray(cur.reply_threads)) &&
        (focalPostId || containingChain || replyChains.length > 0)
      ) {
        considerReplyPageInfo(cur.page_info, 1);
      }

      if (cur.inline_expansion && typeof cur.inline_expansion === 'object') {
        directRepliesConns.add(cur.inline_expansion);
        nestedPostsConns.add(cur.inline_expansion);
        if (isFeedEnvelope) {
          visited.add(cur.inline_expansion);
        } else {
          sawDirectReplies = true;
          if (Array.isArray(cur.inline_expansion.edges) && cur.inline_expansion.edges.length) {
            for (const edge of cur.inline_expansion.edges) {
              const node = edge?.node;
              if (!node || typeof node !== 'object') continue;
              if (node.posts && typeof node.posts === 'object') {
                nestedPostsConns.add(node.posts);
              }
              if (Array.isArray(node.posts?.edges) && node.posts.edges.length) {
                const recs = [];
                for (const pEdge of node.posts.edges) {
                  const rawItem = pEdge?.node?.post || pEdge?.node?.media || pEdge?.node || pEdge?.post || pEdge;
                  const rec = recordPost(rawItem);
                  if (rec) {
                    const rawLvl = rawItem?.text_post_app_info?.reply_level ?? rawItem?.reply_level ?? pEdge?.node?.reply_level;
                    if (rawLvl !== undefined && rawLvl !== null && rawLvl !== '' && Number.isFinite(Number(rawLvl))) {
                      rawReplyLevelByRec.set(rec, Math.max(0, Math.min(2, Math.floor(Number(rawLvl)))));
                    }
                    recs.push(rec);
                  }
                }
                if (recs.length) replyChains.push(recs);
              } else if (Array.isArray(node.thread_items) && node.thread_items.length) {
                const recs = parseThreadItems(node.thread_items);
                if (recs.length) replyChains.push(recs);
              } else {
                const singleRaw = node.post || node.media || (isRawPostLike(node) ? node : null);
                if (singleRaw) {
                  const rec = recordPost(singleRaw);
                  if (rec) {
                    const rawLvl = singleRaw?.text_post_app_info?.reply_level ?? singleRaw?.reply_level;
                    if (rawLvl !== undefined && rawLvl !== null && rawLvl !== '' && Number.isFinite(Number(rawLvl))) {
                      rawReplyLevelByRec.set(rec, Math.max(0, Math.min(2, Math.floor(Number(rawLvl)))));
                    }
                    replyChains.push([rec]);
                  }
                }
              }
            }
          }
        }
      }

      if (cur.media && typeof cur.media === 'object') {
        recordPost(cur.media);
      } else if (cur.post && typeof cur.post === 'object') {
        recordPost(cur.post);
      } else if (isRawPostLike(cur)) {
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

    const matchFocalInEntities = () => {
      if (targetPostId && batch.entities.posts[targetPostId]) return batch.entities.posts[targetPostId];
      if (targetPostPk) {
        for (const p of Object.values(batch.entities.posts)) {
          if (p && p.pk === targetPostPk) return p;
        }
      }
      return null;
    };
    const focalRec = matchFocalInEntities() ||
      (containingChain ? (containingChain.find(isRootPost) || containingChain[containingChain.length - 1]) : null);
    const detailId = targetPostId || ((replyChains.length > 0 || containingChain) ? (focalRec?.id || '') : '');
    const replyIds = new Set();

    if (detailId && (isPermalink || isUpward || sawDirectReplies || replyChains.length > 0 || containingChain || (focalPostId && chains.length > 0))) {
      const mainPost = matchFocalInEntities() || focalRec || null;
      const opAuthor = mainPost?.author?.username || String(opts.opAuthor || meta?.opAuthor || '');

      const seenIds = new Set([detailId]);
      if (mainPost?.id) seenIds.add(mainPost.id);
      const focalChain = containingChain || (detailId ? chains.find((ch) => ch.some((r) => isRootPost(r) || r?.id === detailId)) : null);
      const focalIdx = focalChain
        ? focalChain.findIndex((c) => isRootPost(c) || c?.id === detailId)
        : -1;
      if (focalChain && focalIdx >= 0) {
        if (focalIdx > 0) {
          recordAncestors(detailId, focalChain.slice(0, focalIdx));
        }
        for (let i = 0; i <= focalIdx; i++) {
          if (focalChain[i]?.id) seenIds.add(focalChain[i].id);
        }
      } else if (containingChain) {
        const anc = [];
        for (const c of containingChain) {
          if (!c?.id) continue;
          seenIds.add(c.id);
          if (c.id !== detailId && !isRootPost(c)) anc.push(c);
        }
        if (anc.length) recordAncestors(detailId, anc);
      }

      if (isUpward) {
        if (!batch.collections.ancestorsByPostId[detailId]?.length) {
          const upwardAnc = [];
          const pickUpward = (rec) => {
            if (!rec?.id || rec.id === detailId || isRootPost(rec) || embeddedIds.has(rec.id)) return;
            upwardAnc.push(rec);
          };
          for (const ch of chains) {
            if (focalChain && ch === focalChain) continue;
            for (const c of ch || []) pickUpward(c);
          }
          for (const fid of orderedFeedIds) {
            pickUpward(batch.entities.posts[fid]);
          }
          for (const rec of Object.values(batch.entities.posts)) {
            pickUpward(rec);
          }
          recordAncestors(detailId, upwardAnc);
        }
      } else {
        const targetChains = [];
        for (const ch of replyChains) {
          targetChains.push(ch);
        }
        if (isPermalink || !replyChains.length) {
          for (const ch of chains) {
            if (!Array.isArray(ch) || !ch.length) continue;
            if (focalChain && ch === focalChain) continue;
            targetChains.push(ch);
          }
        }

        const normUser = (u) => String(u || '').trim().replace(/^@+/, '').toLowerCase();
        const opAuthorNorm = normUser(opAuthor);
        const opAuthorPk = String(mainPost?.author?.pk || '').split('_')[0];
        const isItemOp = (item) => Boolean(
          (opAuthorNorm && normUser(item?.author?.username) === opAuthorNorm) ||
          (opAuthorPk && String(item?.author?.pk || '').split('_')[0] === opAuthorPk)
        );
        const replies = [];
        const pushReply = (item, metaObj = {}) => {
          if (!item?.id || isRootPost(item) || seenIds.has(item.id) || embeddedIds.has(item.id)) return null;
          seenIds.add(item.id);
          const isOp = isItemOp(item);
          const depthVal = Math.max(0, Math.min(2, Number(metaObj.depth) || 0));
          const parentAuthor = String(metaObj.parentAuthor || '');
          const replyRec = TCO.Schema.withThreadMeta(item, {
            isOp,
            depth: depthVal,
            parentAuthor,
            parentReplyId: metaObj.parentReplyId || null,
            replyGroupId: metaObj.replyGroupId || item.id,
            isSelfThread: Boolean(metaObj.isSelfThread),
            replyToUsername: String(metaObj.replyToUsername || item.replyToUsername || item.replyToAuthor || parentAuthor || '')
          });
          batch.entities.posts[replyRec.id] = replyRec;
          replies.push(replyRec);
          replyIds.add(replyRec.id);
          return replyRec;
        };

        if (focalChain && focalIdx >= 0 && focalIdx + 1 < focalChain.length) {
          for (let i = focalIdx + 1; i < focalChain.length; i++) {
            const fcItem = focalChain[i];
            if (isItemOp(fcItem)) {
              pushReply(fcItem, {
                depth: 1,
                parentAuthor: opAuthor,
                parentReplyId: detailId,
                replyGroupId: detailId,
                isSelfThread: true,
                replyToUsername: opAuthor
              });
            } else {
              pushReply(fcItem, {
                depth: 0,
                parentAuthor: '',
                parentReplyId: null,
                replyGroupId: fcItem?.id || null,
                isSelfThread: false,
                replyToUsername: fcItem?.replyToAuthor || ''
              });
            }
          }
        }

        for (const chain of targetChains) {
          const groupId = chain[0]?.id || null;
          const rootAuthor = chain[0]?.author?.username || '';
          const chainByKey = new Map();
          for (let i = 0; i < chain.length; i++) {
            const item = chain[i];
            let pushed = null;
            const rawLvl = rawReplyLevelByRec.get(item);
            if (i === 0) {
              pushed = pushReply(item, {
                depth: typeof rawLvl === 'number' ? rawLvl : 0,
                parentAuthor: '',
                parentReplyId: null,
                replyGroupId: groupId,
                isSelfThread: false,
                replyToUsername: item?.replyToAuthor || ''
              });
            } else {
              const explicitKey = String(item?.replyToPostId || '').split('_')[0];
              const explicitParent = explicitKey ? chainByKey.get(explicitKey) : null;
              const prevRec = chainByKey.get(String(chain[i - 1]?.id || '')) || chain[i - 1] || null;
              const parentRec = explicitParent || prevRec;
              const nextDepth = (typeof rawLvl === 'number' && rawLvl > 0)
                ? Math.min(rawLvl, 2)
                : (explicitParent
                  ? Math.min((explicitParent.thread?.depth || 0) + 1, 2)
                  : 1);
              const nextParentId = explicitParent
                ? explicitParent.id
                : (prevRec?.id || groupId);
              const nextParentAuthor = item?.replyToAuthor || parentRec?.author?.username || rootAuthor;
              pushed = pushReply(item, {
                depth: nextDepth,
                parentAuthor: nextParentAuthor,
                parentReplyId: nextParentId,
                replyGroupId: groupId,
                isSelfThread: false,
                replyToUsername: item?.replyToAuthor || nextParentAuthor
              });
            }
            if (pushed) {
              chainByKey.set(pushed.id, pushed);
              const itemPk = String(pushed.pk || '').split('_')[0];
              if (itemPk) chainByKey.set(itemPk, pushed);
            }
          }
        }

        if (isPermalink) {
          for (const fid of orderedFeedIds) {
            const rec = batch.entities.posts[fid];
            if (rec) pushReply(rec, { depth: 0, parentAuthor: '', parentReplyId: null, replyGroupId: rec.id });
          }
          for (const rec of Object.values(batch.entities.posts)) {
            pushReply(rec, { depth: 0, parentAuthor: '', parentReplyId: null, replyGroupId: rec.id });
          }
        }

        // Re-parent flat replies that explicitly point to another reply in the same list via reply_to_post_id
        if (replies.length > 1) {
          const replyByKey = new Map();
          for (const r of replies) {
            replyByKey.set(r.id, r);
            const rPk = String(r.pk || '').split('_')[0];
            if (rPk) replyByKey.set(rPk, r);
          }
          let reparented = false;
          for (let i = 0; i < replies.length; i++) {
            const r = replies[i];
            if ((r.thread?.depth || 0) > 0 || r.thread?.parentReplyId) continue;
            const refKey = String(r.replyToPostId || '').split('_')[0];
            if (!refKey) continue;
            const parent = replyByKey.get(refKey);
            if (!parent || parent.id === r.id) continue;
            const nextDepth = Math.min((parent.thread?.depth || 0) + 1, 2);
            const nextParentAuthor = r.replyToAuthor || parent.author?.username || '';
            const updated = TCO.Schema.withThreadMeta(r, {
              depth: nextDepth,
              parentReplyId: parent.id,
              replyGroupId: parent.thread?.replyGroupId || parent.id,
              parentAuthor: nextParentAuthor,
              replyToUsername: r.replyToAuthor || nextParentAuthor
            });
            replies[i] = updated;
            batch.entities.posts[updated.id] = updated;
            replyByKey.set(updated.id, updated);
            const uPk = String(updated.pk || '').split('_')[0];
            if (uPk) replyByKey.set(uPk, updated);
            reparented = true;
          }
          if (reparented) {
            const byId = new Map(replies.map((r) => [r.id, r]));
            const childrenByParent = new Map();
            const roots = [];
            for (const r of replies) {
              const pid = r.thread?.parentReplyId;
              if (pid && byId.has(pid) && pid !== r.id) {
                if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
                childrenByParent.get(pid).push(r);
              } else {
                roots.push(r);
              }
            }
            const ordered = [];
            const emitted = new Set();
            const emit = (node) => {
              if (!node || emitted.has(node.id)) return;
              emitted.add(node.id);
              ordered.push(node);
              const kids = childrenByParent.get(node.id);
              if (kids) {
                for (const k of kids) emit(k);
              }
            };
            for (const root of roots) emit(root);
            for (const r of replies) emit(r);
            replies.length = 0;
            for (const r of ordered) replies.push(r);
          }
        }

        if (replies.length) {
          batch.collections.repliesByPostId[detailId] = replies.map((r) => r.id);
        }
        if (replyPageInfo) {
          batch.collections.replyPageInfoByPostId[detailId] = {
            endCursor: replyPageInfo.end_cursor ? String(replyPageInfo.end_cursor) : '',
            hasNextPage: Boolean(replyPageInfo.has_next_page && replyPageInfo.end_cursor),
            loadingMore: false
          };
        }
      }
    }

    const isDetailPayload = Boolean(
      !isFeedEnvelope &&
      (isPermalink || isUpward || sawDirectReplies || targetPostId || containingChain || replyChains.length > 0)
    );
    if (!isDetailPayload) {
      for (const ch of chains) {
        if (!Array.isArray(ch) || ch.length < 2) continue;
        for (let i = 1; i < ch.length; i++) {
          const curRec = ch[i];
          const prevRec = ch[i - 1];
          if (!curRec?.id || !prevRec?.id) continue;
          recordAncestors(curRec.id, ch.slice(0, i));
          const stored = batch.entities.posts[curRec.id];
          if (stored) {
            const nextReplyAuthor = stored.replyToAuthor || prevRec.author?.username || '';
            const nextReplyId = stored.replyToPostId || prevRec.id || '';
            if (nextReplyAuthor !== stored.replyToAuthor || nextReplyId !== stored.replyToPostId) {
              batch.entities.posts[curRec.id] = {
                ...stored,
                replyToAuthor: nextReplyAuthor,
                replyToPostId: nextReplyId,
                thread: {
                  ...stored.thread,
                  replyToAuthor: nextReplyAuthor,
                  replyToPostId: nextReplyId
                }
              };
            }
          }
        }
      }

      const seenFeed = new Set();
      const feedIds = [];
      for (const id of orderedFeedIds) {
        if (!id || seenFeed.has(id) || replyIds.has(id) || embeddedIds.has(id)) continue;
        seenFeed.add(id);
        feedIds.push(id);
      }
      for (const id of Object.keys(batch.entities.posts)) {
        if (!seenFeed.has(id) && !replyIds.has(id) && !embeddedIds.has(id)) {
          seenFeed.add(id);
          feedIds.push(id);
        }
      }
      if (feedIds.length) {
        batch.collections.feedsByKey[feedKey] = feedIds;
        if (feedKey === 'saved') {
          for (const fid of feedIds) {
            const rec = batch.entities.posts[fid];
            if (rec && !explicitUnsavedIds.has(fid) && !rec.viewerState?.isSaved) {
              batch.entities.posts[fid] = {
                ...rec,
                viewerState: { ...rec.viewerState, isSaved: true }
              };
            }
          }
        }
        if (feedKey === 'liked') {
          for (const fid of feedIds) {
            const rec = batch.entities.posts[fid];
            if (rec && !explicitUnlikedIds.has(fid) && !rec.viewerState?.isLiked) {
              batch.entities.posts[fid] = {
                ...rec,
                viewerState: { ...rec.viewerState, isLiked: true }
              };
            }
          }
        }
      }
      for (const [targetKey, entry] of Object.entries(feedPageCandidates)) {
        const pi = entry?.pi;
        if (!pi) continue;
        batch.collections.feedPageInfoByKey[targetKey] = {
          endCursor: String(pi.end_cursor || ''),
          hasNextPage: Boolean(pi.has_next_page && pi.end_cursor),
          loadingMore: false
        };
      }
    }

    return batch;
  }

  let cachedViewerUserId = '';
  let cachedViewerFbid = '';

  function detectViewerUserId(payload) {
    if (payload && typeof payload === 'object') {
      const cand =
        payload.viewer_id ||
        payload.viewer?.pk ||
        payload.viewer?.id ||
        payload.inbox?.viewer_id ||
        payload.direct_inbox?.viewer_id ||
        payload.data?.viewer?.user?.pk ||
        payload.data?.viewer?.user?.id ||
        '';
      if (cand) {
        cachedViewerUserId = String(cand);
        return cachedViewerUserId;
      }
    }
    if (!cachedViewerUserId && typeof document !== 'undefined' && typeof document.cookie === 'string') {
      try {
        const m = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/);
        if (m) cachedViewerUserId = m[1];
      } catch (_) {}
    }
    return cachedViewerUserId;
  }

  function detectSlideViewerIds(payload) {
    let viewerIgid = detectViewerUserId(payload);
    let viewerFbid = cachedViewerFbid;
    if (!payload || typeof payload !== 'object') {
      return { viewerIgid, viewerFbid };
    }

    const visited = new WeakSet();
    const stack = [payload];
    const userPairs = [];
    let steps = 0;
    const MAX_STEPS = 20000;

    while (stack.length && steps < MAX_STEPS) {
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

      for (const [k, val] of Object.entries(cur)) {
        if (/^get_slide_mailbox_/i.test(k) && val && typeof val === 'object' && val.id) {
          viewerFbid = String(val.id).trim();
          if (viewerFbid) cachedViewerFbid = viewerFbid;
        }
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }

      const rawUser = cur.as_micg_interface && typeof cur.as_micg_interface === 'object'
        ? cur.as_micg_interface
        : cur;
      const uid = rawUser.id ? String(rawUser.id).trim() : '';
      const uIgid = String(rawUser.igid || rawUser.linked_ig_user_igid || '').trim();
      if (uid && uIgid && (cur.__typename === 'THMessagingUser' || rawUser.__typename === 'THMessagingUser' || rawUser.igid || rawUser.linked_ig_user_igid)) {
        userPairs.push({ fbid: uid, igid: uIgid });
      }
    }

    for (const pair of userPairs) {
      if (viewerIgid && pair.igid === viewerIgid && !viewerFbid) {
        viewerFbid = pair.fbid;
        cachedViewerFbid = viewerFbid;
      } else if (viewerFbid && pair.fbid === viewerFbid && !viewerIgid) {
        viewerIgid = pair.igid;
        cachedViewerUserId = viewerIgid;
      }
    }

    return { viewerIgid, viewerFbid };
  }

  function formatDmTimestampMs(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n > 1e14) return Math.floor(n / 1000);
    if (n < 1e12) return Math.floor(n * 1000);
    return Math.floor(n);
  }

  function formatDmTimeLabel(tsMs) {
    if (!tsMs || tsMs <= 0) return '';
    if (typeof TCO.formatTimestamp === 'function') {
      const lang = TCO.Store?.getActive?.()?.lang?.() || 'en';
      return TCO.formatTimestamp(tsMs, lang)?.short || '';
    }
    return '';
  }

  function extractDmItemText(item) {
    if (!item || typeof item !== 'object') return '';
    const candidates = [
      item.text,
      item.message,
      item.action_log?.description,
      item.link?.text,
      item.placeholder?.message
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
    return '';
  }

  function extractDmItemMedia(item) {
    const media = [];
    const seen = new Set();
    const pushObj = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      if (Array.isArray(obj.video_versions) && obj.video_versions.length) {
        const url = obj.video_versions[0]?.url || '';
        const poster = obj.image_versions2?.candidates?.[0]?.url || '';
        const key = url || poster;
        if (key && !seen.has(key)) {
          seen.add(key);
          media.push({ type: 'video', url, poster, liveKey: '', isLiveStream: !url, alt: '' });
        }
        return;
      }
      const imgUrl = obj.image_versions2?.candidates?.[0]?.url || '';
      if (imgUrl && !seen.has(imgUrl)) {
        seen.add(imgUrl);
        media.push({ type: 'image', url: imgUrl, alt: '' });
      }
    };

    pushObj(item.media);
    pushObj(item.visual_media?.media);
    pushObj(item.raven_media);
    const gifUrl = item.animated_media?.images?.fixed_height?.url || item.animated_media?.images?.original?.url || '';
    if (gifUrl && !seen.has(gifUrl)) {
      seen.add(gifUrl);
      media.push({ type: 'image', url: gifUrl, alt: 'GIF' });
    }
    return media;
  }

  function extractDmItemSharedPosts(item) {
    const origin = getBaseOrigin();
    const cards = [];
    const seen = new Set();

    const addShare = (share) => {
      if (!share || typeof share !== 'object') return;
      const post = share.media || share.clip || share.video || share;
      const code = post.code || share.code || '';
      const author = post.user?.username || share.user?.username || share.header_title_text || '';
      const rawUrl = share.action_url || share.target_url || share.url || (author && code ? `/@${author}/post/${code}` : '');
      const parsed = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
      const url = parsed?.href || rawUrl || '';
      if (!url || seen.has(url)) return;
      seen.add(url);
      const text = extractTextFromRelayPost(post) || share.title_text || share.subtitle_text || share.preview_text || '';
      const thumb =
        post.image_versions2?.candidates?.[0]?.url ||
        share.preview_url ||
        share.header_icon_url ||
        '';
      cards.push(TCO.Schema.createDmSharedCard({ url, author, text, thumb }));
    };

    if (item.media_share) addShare(item.media_share);
    if (item.clip?.clip) addShare(item.clip.clip);
    if (item.felix_share?.video) addShare(item.felix_share.video);
    if (Array.isArray(item.xma_media_share)) {
      for (const x of item.xma_media_share) addShare(x);
    } else if (item.xma_media_share) {
      addShare(item.xma_media_share);
    }
    if (item.link?.link_context?.link_url) {
      addShare({
        url: item.link.link_context.link_url,
        title_text: item.link.link_context.link_title || '',
        preview_url: item.link.link_context.link_image_url || ''
      });
    }
    return cards;
  }

  const loggedDmShapes = new Set();
  const DM_SHAPE_LOG_MAX = 10;
  const loggedDmMetaShapes = { reactions: 0, replied_to_message: 0 };
  const DM_META_SHAPE_LOG_MAX = 5;

  function logDmMetaShape(kind, rawVal) {
    if (!TCO.isDevBuild?.()) return;
    if ((loggedDmMetaShapes[kind] || 0) >= DM_META_SHAPE_LOG_MAX) return;
    loggedDmMetaShapes[kind] = (loggedDmMetaShapes[kind] || 0) + 1;
    console.warn('[TCO-DM-META-SHAPE]', { kind, shape: redactDmShape(rawVal, 0, 4) });
  }

  function hasMeaningfulDmValue(val, depth = 0) {
    if (val === null || val === undefined || val === '' || val === false || val === 0) return false;
    if (typeof val !== 'object') return true;
    if (depth >= 3) return true;
    if (Array.isArray(val)) return val.some((item) => hasMeaningfulDmValue(item, depth + 1));
    for (const [k, v] of Object.entries(val)) {
      if (k === '__typename') continue;
      if (hasMeaningfulDmValue(v, depth + 1)) return true;
    }
    return false;
  }
  const DM_TEXT_KEYS = new Set([
    'text_body',
    'xma_text_body',
    'threads_post_share_text_body',
    'threads_post_text_body',
    'body_text',
    'text',
    'body',
    'plaintext',
    'plain_text',
    'message',
    'snippet',
    'caption',
    'title_text'
  ]);
  const DM_SKIP_TEXT_SUBTREES = new Set(['xma', 'xma_attachment', 'shared_post', 'placeholder']);
  const DM_HTTP_URL_RE = /^https?:\/\/\S+$/i;

  function collectSlideContentObjects(rawContent) {
    if (!rawContent || typeof rawContent !== 'object' || Array.isArray(rawContent)) return [];
    const objs = [];
    const seen = new Set();
    const addObj = (o) => {
      if (!o || typeof o !== 'object' || Array.isArray(o) || seen.has(o)) return;
      seen.add(o);
      objs.push(o);
    };
    addObj(rawContent);
    addObj(rawContent.as_micg_interface);
    for (const [k, v] of Object.entries(rawContent)) {
      if (!k.startsWith('as_') || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      addObj(v);
      addObj(v.as_micg_interface);
    }
    return objs;
  }

  function findNestedSlideText(roots, maxDepth = 4) {
    const visited = new WeakSet();
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > maxDepth || visited.has(node)) return '';
      visited.add(node);
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = walk(item, depth + 1);
          if (hit) return hit;
        }
        return '';
      }
      const entries = Object.entries(node);
      for (const [k, v] of entries) {
        if (k === '__typename' || !DM_TEXT_KEYS.has(k) || typeof v !== 'string') continue;
        const trimmed = v.trim();
        if (trimmed && !DM_HTTP_URL_RE.test(trimmed)) return trimmed;
      }
      if (depth >= maxDepth) return '';
      for (const [k, v] of entries) {
        if (k === '__typename' || DM_SKIP_TEXT_SUBTREES.has(k) || !v || typeof v !== 'object') continue;
        const hit = walk(v, depth + 1);
        if (hit) return hit;
      }
      return '';
    };
    for (const root of roots) {
      const hit = walk(root, 0);
      if (hit) return hit;
    }
    return '';
  }

  function redactDmShape(val, depth = 0, maxDepth = 4, visited = new WeakSet()) {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') return `<str:${val.length}>`;
    if (typeof val !== 'object') return typeof val;
    if (visited.has(val)) return '<circular>';
    if (depth >= maxDepth) return Array.isArray(val) ? '[Array]' : '{Object}';
    visited.add(val);
    if (Array.isArray(val)) {
      return val.slice(0, 5).map((item) => redactDmShape(item, depth + 1, maxDepth, visited));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === '__typename' && typeof v === 'string') {
        out[k] = v;
      } else {
        out[k] = redactDmShape(v, depth + 1, maxDepth, visited);
      }
    }
    return out;
  }

  function isNonNullPlaceholder(ph) {
    return ph !== null && ph !== undefined && ph !== '' && ph !== false;
  }

  function extractSlideMessageContent(mi, rawMsg, { silent = false } = {}) {
    const origin = getBaseOrigin();
    const rawContent = mi?.content !== undefined ? mi.content : rawMsg?.content;
    const contentObjs = collectSlideContentObjects(rawContent);
    let isUnavailable = false;

    let text = '';
    if (typeof rawContent === 'string') {
      text = rawContent.trim();
    } else if (contentObjs.length) {
      for (const cObj of contentObjs) {
        const candidates = [
          cObj.text_body,
          cObj.xma_text_body,
          cObj.threads_post_share_text_body,
          cObj.threads_post_text_body,
          cObj.body_text,
          cObj.text,
          cObj.body,
          cObj.plaintext,
          cObj.plain_text,
          cObj.message,
          cObj.snippet,
          cObj.caption?.text,
          cObj.title_text,
          cObj.text_body?.text,
          cObj.xma_text_body?.text,
          cObj.threads_post_share_text_body?.text,
          cObj.threads_post_text_body?.text,
          cObj.body_text?.text,
          cObj.text?.text,
          cObj.text?.body,
          cObj.text_with_entities?.text,
          cObj.body?.text,
          cObj.message?.text,
          cObj.snippet?.text,
          cObj.rich_text?.text,
          cObj.formatted_text?.text
        ];
        for (const c of candidates) {
          if (typeof c === 'string' && c.trim()) {
            text = c.trim();
            break;
          }
        }
        if (text) break;
      }
    }
    if (!text) {
      const msgCandidates = [mi?.text_body, mi?.text, mi?.snippet, mi?.body, mi?.message, mi?.action_log?.description, mi?.link?.text];
      for (const c of msgCandidates) {
        if (typeof c === 'string' && c.trim()) {
          text = c.trim();
          break;
        }
      }
    }
    if (!text && contentObjs.length) {
      text = findNestedSlideText(contentObjs, 4);
    }

    const media = [];
    const seenMedia = new Set();
    const pushMediaItem = (m) => {
      if (!m || !m.url && !m.poster) return;
      const key = m.url || m.poster;
      if (!key || seenMedia.has(key)) return;
      seenMedia.add(key);
      media.push(m);
    };
    for (const m of extractDmItemMedia(mi)) pushMediaItem(m);
    for (const cObj of contentObjs) {
      for (const m of extractDmItemMedia(cObj)) pushMediaItem(m);
    }

    const pushSlideAttachment = (att) => {
      if (!att || typeof att !== 'object') return;
      const a = att.as_micg_interface || att;
      const webpUrl = String(a.attachment_webp_url || '').trim();
      const mp4Url = String(a.attachment_mp4_url || '').trim();
      const previewCdn = String(a.preview_cdn_url || '').trim();
      const defaultAlt = String(a.accessibility_caption || (a.is_sticker ? 'Sticker' : ((webpUrl || mp4Url) ? 'GIF' : '')));

      if (webpUrl && /^https?:/i.test(webpUrl)) {
        const fbUrl = [previewCdn, a.preview_url, a.attachment_cdn_fallback_url, a.image_uri, a.image_url]
          .find((u) => typeof u === 'string' && /^https?:/i.test(u.trim()) && u.trim() !== webpUrl);
        pushMediaItem({
          type: 'image',
          url: webpUrl,
          thumbUrl: webpUrl,
          fallbackUrl: fbUrl ? fbUrl.trim() : '',
          isGif: true,
          isSticker: Boolean(a.is_sticker),
          alt: defaultAlt
        });
        return;
      }

      const isAudioAtt = /audio|voice/i.test(String(a.__typename || a.attachment_type || ''));
      if (isAudioAtt) {
        const audioUrl = [
          a.audio_url,
          a.voice_url,
          a.playable_url,
          a.attachment_cdn_url,
          a.attachment_cdn_fallback_url
        ].find((u) => typeof u === 'string' && /^https?:/i.test(u));
        if (audioUrl) {
          pushMediaItem({ type: 'audio', url: audioUrl.trim(), alt: 'Audio' });
          return;
        }
      }

      const isVideoAtt = /video/i.test(String(a.__typename || a.attachment_type || ''));
      const vidUrl = String(
        (mp4Url && /^https?:/i.test(mp4Url) ? mp4Url : '') ||
        a.playable_url ||
        a.video_url ||
        a.video_versions?.[0]?.url ||
        (isVideoAtt ? (a.attachment_cdn_url || a.attachment_cdn_fallback_url || '') : '')
      ).trim();
      const imgUrl = String(
        vidUrl
          ? (
              previewCdn ||
              a.image_uri ||
              a.image_url ||
              a.preview_url ||
              a.image_versions2?.candidates?.[0]?.url ||
              a.uri ||
              ''
            )
          : (
              a.attachment_cdn_url ||
              a.image_uri ||
              a.image_url ||
              previewCdn ||
              a.preview_url ||
              a.image_versions2?.candidates?.[0]?.url ||
              a.attachment_cdn_fallback_url ||
              a.uri ||
              a.url ||
              ''
            )
      ).trim();
      if (vidUrl) {
        pushMediaItem({
          type: 'video',
          url: vidUrl,
          poster: imgUrl,
          liveKey: '',
          isLiveStream: false,
          alt: defaultAlt
        });
      } else if (imgUrl && /^https?:/i.test(imgUrl)) {
        const item = {
          type: 'image',
          url: imgUrl,
          alt: defaultAlt
        };
        const fallbackThumb = [
          previewCdn,
          a.preview_url,
          a.attachment_cdn_fallback_url,
          a.image_uri,
          a.image_url,
          a.image_versions2?.candidates?.[0]?.url
        ].find((u) => typeof u === 'string' && /^https?:/i.test(u.trim()) && u.trim() !== imgUrl);
        item.thumbUrl = fallbackThumb ? fallbackThumb.trim() : imgUrl;
        pushMediaItem(item);
      }
    };

    const attSources = [mi?.attachments, mi?.media, mi?.images, mi?.videos, mi?.animated_media];
    for (const cObj of contentObjs) {
      attSources.push(cObj.attachments, cObj.media, cObj.images, cObj.videos, cObj.animated_media);
    }
    for (const src of attSources) {
      if (Array.isArray(src)) {
        for (const a of src) pushSlideAttachment(a);
      } else if (src && typeof src === 'object') {
        if (Array.isArray(src.nodes)) {
          for (const a of src.nodes) pushSlideAttachment(a);
        } else {
          pushSlideAttachment(src);
        }
      }
    }

    const audioNodes = [
      mi?.audio,
      mi?.voice_media?.media?.audio,
      ...contentObjs.flatMap((cObj) => [cObj?.audio, cObj?.voice_media?.media?.audio])
    ];
    for (const audioObj of audioNodes) {
      if (!audioObj || typeof audioObj !== 'object') continue;
      const audioUrl = [audioObj.audio_src, audioObj.audio_url, audioObj.playable_url]
        .find((u) => typeof u === 'string' && /^https?:/i.test(u));
      if (audioUrl) {
        pushMediaItem({ type: 'audio', url: audioUrl.trim(), alt: 'Audio' });
      }
    }

    const sharedPosts = [];
    const seenShared = new Set();
    const pushSharedCard = (sp) => {
      if (!sp || !sp.url) return;
      const postMatch = String(sp.url).match(/\/post\/([A-Za-z0-9_-]+)/);
      const dedupKey = postMatch ? `post:${postMatch[1]}` : sp.url;
      if (seenShared.has(sp.url) || seenShared.has(dedupKey)) return;
      seenShared.add(sp.url);
      seenShared.add(dedupKey);
      sharedPosts.push(sp);
    };
    for (const sp of extractDmItemSharedPosts(mi)) pushSharedCard(sp);
    for (const cObj of contentObjs) {
      for (const sp of extractDmItemSharedPosts(cObj)) pushSharedCard(sp);
    }

    for (const cObj of contentObjs) {
      if (typeof cObj.threads_post_json !== 'string' || !cObj.threads_post_json.trim()) continue;
      let parsedJson = null;
      try {
        parsedJson = JSON.parse(cObj.threads_post_json);
      } catch (_) {}
      if (!parsedJson || typeof parsedJson !== 'object') continue;
      const postObj = parsedJson.post || parsedJson.media || parsedJson;
      if (!postObj || typeof postObj !== 'object') continue;
      const code = String(postObj.code || parsedJson.code || '').trim();
      const author = String(
        postObj.user?.username ||
        parsedJson.user?.username ||
        cObj.xma?.header_title_text ||
        ''
      ).trim();
      const rawUrl = (author && code)
        ? `/@${author}/post/${code}`
        : String(cObj.xma?.action_url || cObj.xma?.target_url || cObj.xma?.url || '').trim();
      const parsedUrl = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
      const url = parsedUrl?.href || rawUrl || '';
      if (!url) continue;
      const postText = extractTextFromRelayPost(postObj) || String(cObj.xma?.caption_body_text || '').trim();
      const thumb = String(
        postObj.image_versions2?.candidates?.[0]?.url ||
        postObj.carousel_media?.[0]?.image_versions2?.candidates?.[0]?.url ||
        postObj.user?.profile_pic_url ||
        ''
      ).trim();
      pushSharedCard(TCO.Schema.createDmSharedCard({
        url,
        author,
        text: postText,
        thumb
      }));
    }

    const xmaSources = [mi?.xma, mi?.xma_attachment, mi?.shared_post];
    for (const cObj of contentObjs) {
      xmaSources.push(cObj.xma, cObj.xma_attachment, cObj.shared_post);
    }
    for (const src of xmaSources) {
      const list = Array.isArray(src) ? src : (src && typeof src === 'object' ? [src] : []);
      for (const item of list) {
        const x = item?.as_micg_interface || item;
        const post = x.media || x.post || x;
        const code = post?.code || x?.code || '';
        const author = post?.user?.username || x?.author_username || x?.header_title_text || '';
        const rawUrl = x?.action_url || x?.target_url || x?.url || (author && code ? `/@${author}/post/${code}` : '');
        const parsed = rawUrl && U?.safeParseUrl ? U.safeParseUrl(rawUrl, origin) : null;
        const url = parsed?.href || rawUrl || '';
        if (!url) continue;
        pushSharedCard(TCO.Schema.createDmSharedCard({
          url,
          author,
          text: extractTextFromRelayPost(post) || x?.caption_body_text || x?.title_text || x?.subtitle_text || x?.preview_text || x?.header_title_text || '',
          thumb: post?.image_versions2?.candidates?.[0]?.url || x?.preview_media?.image_uri || x?.preview_url || x?.image_uri || x?.header_icon?.uri || x?.header_icon_url || ''
        }));
      }
    }

    if (!text && !media.length && !sharedPosts.length) {
      const hasPlaceholderSignal = Boolean(
        isNonNullPlaceholder(mi?.placeholder) ||
        isNonNullPlaceholder(rawMsg?.placeholder) ||
        contentObjs.some((cObj) =>
          isNonNullPlaceholder(cObj.placeholder) ||
          cObj.xma?.__typename === 'MessagePlaceholderXMALayout' ||
          cObj.xma?.as_micg_interface?.__typename === 'MessagePlaceholderXMALayout' ||
          cObj.placeholder?.__typename === 'MessageDefaultXMAPlaceholder' ||
          cObj.placeholder?.as_micg_interface?.__typename === 'MessageDefaultXMAPlaceholder'
        )
      );
      if (hasPlaceholderSignal) {
        isUnavailable = true;
        text = 'This message is unavailable.';
      }
    }

    if (!text && !media.length && !sharedPosts.length && rawContent && typeof rawContent === 'object' && Object.keys(rawContent).length > 0) {
      if (!silent && TCO.isDevBuild?.() && loggedDmShapes.size < DM_SHAPE_LOG_MAX) {
        const sig = `${rawContent.__typename || ''}|${Object.keys(rawContent).sort().join(',')}`;
        if (!loggedDmShapes.has(sig)) {
          loggedDmShapes.add(sig);
          const contentShape = redactDmShape(rawContent, 0, 4);
          console.warn('[TCO-DM-SHAPE]', { msgKeys: Object.keys(mi || {}), contentShape });
        }
      }
      const typeStr = contentObjs.map((o) => String(o.__typename || '')).join(' ') || String(rawContent.__typename || '');
      text = /video|photo|image|media|gif|sticker|audio|voice/i.test(typeStr) ? '[Media]' : '[Attachment]';
    }

    return { text: cleanPostText(text), media, sharedPosts, isUnavailable };
  }

  function resolveSlideActorName(senderObj, rObj, participantMap) {
    const direct = String(
      senderObj?.name ||
      senderObj?.full_name ||
      senderObj?.username ||
      rObj?.user?.full_name ||
      rObj?.user?.username ||
      rObj?.actor?.name ||
      rObj?.actor?.username ||
      ''
    ).trim();
    if (direct) return direct;
    if (participantMap && typeof participantMap.get === 'function') {
      const candidates = [
        rObj?.sender_fbid,
        senderObj?.id,
        rObj?.sender_id,
        rObj?.user_id,
        rObj?.actor_id,
        senderObj?.igid,
        senderObj?.linked_ig_user_igid
      ];
      for (const cid of candidates) {
        const key = cid !== undefined && cid !== null ? String(cid).trim() : '';
        if (!key) continue;
        const part = participantMap.get(key);
        if (part?.displayName) return part.displayName;
      }
    }
    return '';
  }

  function extractSlideReactions(mi, rawMsg, participantMap, viewerFbid, viewerIgid, vId) {
    const reactionCandidates = [mi?.msg_reactions, rawMsg?.msg_reactions, mi?.reactions, rawMsg?.reactions];
    const rawReactions = reactionCandidates.find((c) => c && typeof c === 'object' && (
      Array.isArray(c) ? c.length > 0 : Object.keys(c).length > 0
    )) || reactionCandidates.find((c) => c && typeof c === 'object') || null;
    if (!rawReactions || typeof rawReactions !== 'object') return [];
    const rr = (rawReactions.as_micg_interface && typeof rawReactions.as_micg_interface === 'object')
      ? rawReactions.as_micg_interface
      : rawReactions;

    const rawItems = [];
    const pushList = (list, unwrapEdge = false) => {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        const item = unwrapEdge && entry && typeof entry === 'object' ? (entry.node || entry) : entry;
        if (item && typeof item === 'object') rawItems.push(item);
      }
    };
    if (Array.isArray(rr)) pushList(rr);
    pushList(rr.nodes);
    pushList(rr.edges, true);
    pushList(rr.emojis);
    pushList(rr.likes);

    const byEmoji = new Map();
    for (const rawItem of rawItems) {
      const r = (rawItem.as_micg_interface && typeof rawItem.as_micg_interface === 'object')
        ? rawItem.as_micg_interface
        : rawItem;
      const emoji = String(
        r.reaction ||
        r.emoji ||
        r.reaction_emoji ||
        r.emoji_unicode ||
        r.text ||
        r.reaction_type ||
        ''
      ).trim();
      if (!emoji) continue;

      const senderObj = (r.sender && typeof r.sender === 'object')
        ? (r.sender.as_micg_interface || r.sender)
        : null;
      const senderId = String(r.sender_fbid || senderObj?.id || r.sender_id || r.user_id || r.actor_id || '').trim();
      const senderIgid = String(senderObj?.igid || senderObj?.linked_ig_user_igid || '').trim();
      const senderName = resolveSlideActorName(senderObj, r, participantMap);
      const isViewer = Boolean(
        r.is_viewer ||
        r.is_sent_by_viewer ||
        r.viewer_has_reacted ||
        rawItem.is_viewer ||
        (viewerFbid && senderId && senderId === viewerFbid) ||
        (viewerIgid && ((senderIgid && senderIgid === viewerIgid) || (senderId && senderId === viewerIgid))) ||
        (vId && senderId && senderId === vId)
      );
      const rawCount = Number(r.count ?? r.reaction_count);
      const addCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 1;

      let agg = byEmoji.get(emoji);
      if (!agg) {
        agg = { emoji, count: 0, senderNames: [], _seenNames: new Set(), viewerReacted: false };
        byEmoji.set(emoji, agg);
      }
      agg.count += addCount;
      if (isViewer) agg.viewerReacted = true;
      if (senderName && !agg._seenNames.has(senderName)) {
        agg._seenNames.add(senderName);
        agg.senderNames.push(senderName);
      }
    }

    const out = Array.from(byEmoji.values()).map(({ emoji, count, senderNames, viewerReacted }) => ({
      emoji,
      count,
      senderNames,
      viewerReacted
    }));

    if (!out.length && hasMeaningfulDmValue(rawReactions)) {
      logDmMetaShape('reactions', rawReactions);
    }
    return out;
  }

  function extractSlideReplyTo(mi, rawMsg, participantMap, viewerFbid, viewerIgid, vId) {
    const rawReplied = mi?.replied_to_message !== undefined ? mi.replied_to_message : rawMsg?.replied_to_message;
    if (!rawReplied || typeof rawReplied !== 'object' || Array.isArray(rawReplied)) return null;

    let rm = rawReplied.node && typeof rawReplied.node === 'object' ? rawReplied.node : rawReplied;
    if (rm.as_micg_interface && typeof rm.as_micg_interface === 'object') rm = rm.as_micg_interface;
    if (rm.message && typeof rm.message === 'object') {
      rm = (rm.message.as_micg_interface && typeof rm.message.as_micg_interface === 'object')
        ? rm.message.as_micg_interface
        : rm.message;
    }

    const id = String(rm.message_id || rm.id || rm.offline_threading_id || rm.item_id || rawReplied.message_id || rawReplied.id || '').trim();
    const senderObj = (rm.sender && typeof rm.sender === 'object')
      ? (rm.sender.as_micg_interface || rm.sender)
      : null;
    const senderFbid = String(rm.sender_fbid || senderObj?.id || rm.sender_id || '').trim();
    const senderIgid = String(senderObj?.igid || senderObj?.linked_ig_user_igid || '').trim();
    const senderRawId = String(rm.user_id || rm.sender_id || rm.user?.pk || '').trim();

    const isSelf = typeof rm.is_sent_by_viewer === 'boolean'
      ? rm.is_sent_by_viewer
      : (typeof rawReplied.is_sent_by_viewer === 'boolean'
        ? rawReplied.is_sent_by_viewer
        : Boolean(
            (viewerFbid && senderFbid && senderFbid === viewerFbid) ||
            (viewerIgid && ((senderIgid && senderIgid === viewerIgid) || (senderFbid && senderFbid === viewerIgid))) ||
            (vId && senderRawId && senderRawId === vId)
          ));

    const senderName = resolveSlideActorName(senderObj, rm, participantMap);
    const contentRes = extractSlideMessageContent(rm, rawReplied, { silent: true });
    let text = contentRes.text;
    if (!text) {
      if (contentRes.media.length) text = '[Media]';
      else if (contentRes.sharedPosts.length) text = '[Shared Post]';
      else if (contentRes.isUnavailable) text = 'This message is unavailable.';
      else {
        const fallback = extractDmItemText(rm) || extractDmItemText(rawReplied);
        if (fallback) text = fallback;
      }
    }
    const hasMedia = Boolean(contentRes.media.length);

    if (!text && hasMeaningfulDmValue(rawReplied)) {
      logDmMetaShape('replied_to_message', rawReplied);
    }
    if (!id && !senderName && !text && !hasMedia) return null;
    return { id, senderName, isSelf, text, hasMedia };
  }

  function normalizeDmPayload(rawPayload, meta = null, opts = {}) {
    const source = String(opts.source || meta?.source || 'dm-relay');
    const batch = TCO.Schema.createStandardBatch(source, null);
    if (!rawPayload || typeof rawPayload !== 'object') return batch;

    const { viewerIgid, viewerFbid } = detectSlideViewerIds(rawPayload);
    const vId = viewerIgid;
    const activeId = opts.activeThreadId || (typeof TCO.DmAdapter?.getDmThreadId === 'function' ? TCO.DmAdapter.getDmThreadId() : null);
    const stack = [rawPayload];
    const visited = new WeakSet();
    const handledMessageContainers = new WeakSet();
    const inboxListThreads = new WeakSet();
    const INBOX_QUERY_RE = /ThreadList|Inbox|Mailbox|Folder|ThreadsByFolder|Pending|Request|Search/i;
    const payloadIsInboxList = Boolean(
      INBOX_QUERY_RE.test(String(meta?.friendlyName || '')) ||
      source === 'dm-inbox-sjs' ||
      rawPayload?.data?.threads_by_folder ||
      rawPayload?.threads_by_folder
    );
    const BACKWARD_VAR_KEYS = new Set([
      'before',
      'start_cursor',
      'prev_cursor',
      'oldest_cursor',
      'messages_before',
      'before_timestamp_ms',
      'max_timestamp_ms',
      'reference_timestamp_ms',
      'min_timestamp_ms',
      'before_time_ms'
    ]);
    const FORWARD_VAR_KEYS = new Set(['after', 'end_cursor', 'messages_after']);
    const hasNonEmptyVarValue = (val) => val !== undefined && val !== null && String(val).trim() !== '';

    const paginationDir = (() => {
      if (opts.pageDirection === 'backward' || opts.pageDirection === 'forward') {
        return opts.pageDirection;
      }
      const vars = meta?.variables;
      if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return '';
      let hasBackward = false;
      let hasForward = false;
      const queue = [{ obj: vars, depth: 0 }];
      const seenVars = new WeakSet();
      while (queue.length) {
        const { obj, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seenVars.has(obj)) continue;
        seenVars.add(obj);
        for (const [k, v] of Object.entries(obj)) {
          if (BACKWARD_VAR_KEYS.has(k) && hasNonEmptyVarValue(v)) {
            hasBackward = true;
          } else if (FORWARD_VAR_KEYS.has(k) && hasNonEmptyVarValue(v)) {
            hasForward = true;
          } else if (depth < 3 && v && typeof v === 'object' && !Array.isArray(v)) {
            queue.push({ obj: v, depth: depth + 1 });
          }
        }
      }
      if (hasBackward) return 'backward';
      if (hasForward) return 'forward';
      return '';
    })();
    let steps = 0;
    const MAX_NODES = 20000;

    const extractThreadIdFromMeta = (m) => {
      const vars = m?.variables;
      if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return '';
      const keys = ['thread_id', 'threadId', 'threadID', 'thread_fbid', 'threadFbid', 'slide_thread_id', 'id'];
      const queue = [{ obj: vars, depth: 0 }];
      const seenVars = new WeakSet();
      while (queue.length) {
        const { obj, depth } = queue.shift();
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || seenVars.has(obj)) continue;
        seenVars.add(obj);
        for (const k of keys) {
          const val = obj[k];
          if (val !== undefined && val !== null && String(val).trim()) {
            return String(val).trim();
          }
        }
        if (depth < 3) {
          for (const v of Object.values(obj)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              queue.push({ obj: v, depth: depth + 1 });
            }
          }
        }
      }
      return '';
    };

    const extractDmPageInfo = (msgContainer, rawNode, parsedMsgs, { fromInboxList = false } = {}) => {
      const pageInfo =
        msgContainer?.page_info ||
        msgContainer?.pageInfo ||
        rawNode?.messages?.page_info ||
        rawNode?.messages?.pageInfo ||
        (rawNode === msgContainer ? (rawNode?.page_info || rawNode?.pageInfo) : null) ||
        null;
      const startCandidates = [
        pageInfo?.start_cursor,
        rawNode?.oldest_cursor,
        rawNode?.prev_cursor,
        msgContainer?.oldest_cursor,
        msgContainer?.prev_cursor
      ];
      let startCursor = '';
      for (const c of startCandidates) {
        if (typeof c === 'string' && c.trim()) {
          startCursor = c.trim();
          break;
        }
      }
      const endCursor = (typeof pageInfo?.end_cursor === 'string' && pageInfo.end_cursor.trim())
        ? pageInfo.end_cursor.trim()
        : '';
      const cursor = startCursor || endCursor || '';

      let hasPreviousPage;
      if (typeof pageInfo?.has_previous_page === 'boolean') {
        hasPreviousPage = pageInfo.has_previous_page;
      } else if (typeof rawNode?.has_older === 'boolean') {
        hasPreviousPage = rawNode.has_older;
      } else if (typeof msgContainer?.has_older === 'boolean') {
        hasPreviousPage = msgContainer.has_older;
      }

      const hasNextPage = typeof pageInfo?.has_next_page === 'boolean' ? pageInfo.has_next_page : undefined;
      const hasExplicitLegacyEnd = rawNode?.has_older === false || msgContainer?.has_older === false;
      const isAfterOlderQuery = /BarcelonaMessageList(?:Container|Pagination)Query/i.test(String(meta?.friendlyName || ''));

      // Never mark exhausted from an inbox list preview snapshot, and never coerce single-side initial false into exhausted.
      let hasMore;
      if (!fromInboxList) {
        if (isAfterOlderQuery) {
          if (hasNextPage === true && endCursor) {
            hasMore = true;
          } else if (hasNextPage === false) {
            hasMore = false;
          }
        } else if (paginationDir === 'backward') {
          if (typeof hasPreviousPage === 'boolean') {
            hasMore = hasPreviousPage;
          } else if (hasExplicitLegacyEnd) {
            hasMore = false;
          }
        } else if (paginationDir === 'forward') {
          if (typeof hasNextPage === 'boolean') {
            hasMore = hasNextPage;
          } else if (hasExplicitLegacyEnd) {
            hasMore = false;
          }
        } else {
          if (hasPreviousPage === true || hasNextPage === true) {
            hasMore = true;
          } else if ((hasPreviousPage === false && hasNextPage === false) || hasExplicitLegacyEnd) {
            hasMore = false;
          }
        }
      }

      let oldestTimestampMs = 0;
      for (const pm of parsedMsgs || []) {
        const ts = Number(pm?.timestamp || 0);
        if (Number.isFinite(ts) && ts > 0 && (oldestTimestampMs === 0 || ts < oldestTimestampMs)) {
          oldestTimestampMs = ts;
        }
      }

      if (!cursor && typeof hasPreviousPage !== 'boolean' && typeof hasNextPage !== 'boolean' && !oldestTimestampMs) {
        return null;
      }
      return {
        cursor,
        startCursor,
        endCursor,
        hasPreviousPage,
        hasNextPage,
        hasMore,
        fromInboxList: Boolean(fromInboxList),
        oldestTimestampMs
      };
    };

    const mergeBatchDmPageInfo = (tid, info, parsedCount = 0) => {
      if (!tid || !info) return;
      const prev = batch.collections.dmPageInfoByThreadId[tid] || {};
      const nextStartCursor = info.startCursor || prev.startCursor || '';
      const nextEndCursor = info.endCursor || prev.endCursor || '';
      const nextCursor = nextStartCursor || nextEndCursor || info.cursor || prev.cursor || '';
      const prevFromInbox = prev.fromInboxList;
      const nextFromInbox = info.fromInboxList === false ? false : (prevFromInbox === false ? false : Boolean(info.fromInboxList));

      let nextHasPrev = prev.hasPreviousPage;
      if (typeof info.hasPreviousPage === 'boolean' && (!info.fromInboxList || typeof prev.hasPreviousPage !== 'boolean')) {
        nextHasPrev = info.hasPreviousPage;
      }
      let nextHasNext = prev.hasNextPage;
      if (typeof info.hasNextPage === 'boolean' && (!info.fromInboxList || typeof prev.hasNextPage !== 'boolean')) {
        nextHasNext = info.hasNextPage;
      }
      let nextHasMore = prev.hasMore;
      if (!info.fromInboxList && typeof info.hasMore === 'boolean') {
        if (prev.hasMore === true && info.hasMore === false && parsedCount === 0 && source !== 'dm-graphql-older') {
          nextHasMore = true;
        } else {
          nextHasMore = info.hasMore;
        }
      }
      if (nextFromInbox) {
        nextHasMore = undefined;
      }

      const prevOldest = Number(prev.oldestTimestampMs || 0);
      const nextOldest = Number(info.oldestTimestampMs || 0);
      const oldestTimestampMs = (prevOldest > 0 && nextOldest > 0)
        ? Math.min(prevOldest, nextOldest)
        : (nextOldest || prevOldest || 0);
      batch.collections.dmPageInfoByThreadId[tid] = {
        cursor: nextCursor,
        startCursor: nextStartCursor,
        endCursor: nextEndCursor,
        hasPreviousPage: nextHasPrev,
        hasNextPage: nextHasNext,
        hasMore: nextHasMore,
        fromInboxList: nextFromInbox,
        oldestTimestampMs
      };
    };

    const addParticipant = (rawUser) => {
      if (!rawUser || typeof rawUser !== 'object') return;
      const uname = typeof rawUser.username === 'string' ? rawUser.username.trim() : '';
      if (!uname) return;
      const prev = batch.entities.users[uname];
      batch.entities.users[uname] = TCO.Schema.createUserRecord({
        ...(prev || {}),
        username: uname,
        fullName: rawUser.full_name || rawUser.name || prev?.fullName || '',
        avatarUrl: rawUser.profile_pic_url || rawUser.profile_pic_uri || prev?.avatarUrl || ''
      });
    };

    const mergeThreadMessagesIntoBatch = (tid, msgs) => {
      if (!msgs.length) return [];
      const byId = new Map();
      for (const existingId of batch.collections.dmMessageIdsByThreadId[tid] || []) {
        const prevM = batch.entities.dmMessages[existingId];
        if (prevM) byId.set(prevM.id, prevM);
      }
      for (const m of msgs) {
        if (m && m.id) byId.set(m.id, m);
      }
      const combined = Array.from(byId.values());
      if (combined.length > 1) {
        combined.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      }
      const ids = [];
      for (const m of combined) {
        batch.entities.dmMessages[m.id] = m;
        ids.push(m.id);
      }
      batch.collections.dmMessageIdsByThreadId[tid] = ids;
      return combined;
    };

    const parseSlideMessageEntry = (m, tid, idx, participantMap = null) => {
      if (!m || typeof m !== 'object') return null;
      const mi = (m.as_micg_interface && typeof m.as_micg_interface === 'object') ? m.as_micg_interface : m;
      const mid = String(mi.message_id || mi.id || m.id || mi.offline_threading_id || mi.item_id || m.item_id || `dm-${tid}-${idx}`).trim();
      const timestamp = formatDmTimestampMs(mi.timestamp_ms || m.timestamp_ms || mi.timestamp || m.created_at || 0);
      const senderFbid = String(mi.sender_fbid || mi.sender?.id || m.sender_fbid || '').trim();
      const senderIgid = String(mi.sender?.igid || mi.sender?.linked_ig_user_igid || '').trim();
      const senderRawId = String(mi.user_id || mi.sender_id || m.user_id || mi.user?.pk || '').trim();
      const isSelf = typeof mi.is_sent_by_viewer === 'boolean'
        ? mi.is_sent_by_viewer
        : (typeof m.is_sent_by_viewer === 'boolean'
          ? m.is_sent_by_viewer
          : Boolean(
              (viewerFbid && senderFbid && senderFbid === viewerFbid) ||
              (viewerIgid && senderIgid && senderIgid === viewerIgid) ||
              (vId && senderRawId && senderRawId === vId)
            ));
      let { text, media, sharedPosts, isUnavailable } = extractSlideMessageContent(mi, m);
      if (!text && !media.length && !sharedPosts.length) {
        for (const c of [m?.text, m?.message, m?.action_log?.description, m?.link?.text]) {
          if (typeof c === 'string') {
            const cleanedC = cleanPostText(c);
            if (cleanedC) {
              text = cleanedC;
              break;
            }
          }
        }
        media = extractDmItemMedia(m);
        sharedPosts = extractDmItemSharedPosts(m);
      }
      if (!text && !media.length && !sharedPosts.length) {
        if (isNonNullPlaceholder(mi.placeholder) || isNonNullPlaceholder(m.placeholder)) {
          isUnavailable = true;
          text = 'This message is unavailable.';
        } else {
          const actionText = String(mi.action_log?.description || m.action_log?.description || '').trim();
          if (actionText) {
            text = actionText;
          } else if (mi.is_unsent || m.is_unsent || mi.unsent_timestamp_ms || m.unsent_timestamp_ms) {
            text = '[Message unsent]';
          } else if (
            (mi.content && typeof mi.content === 'object' && Object.keys(mi.content).length > 0) ||
            (m.content && typeof m.content === 'object' && Object.keys(m.content).length > 0)
          ) {
            text = '[Attachment]';
          }
        }
      }
      if (!text && !media.length && !sharedPosts.length) return null;

      const replyTo = extractSlideReplyTo(mi, m, participantMap, viewerFbid, viewerIgid, vId);
      const reactions = extractSlideReactions(mi, m, participantMap, viewerFbid, viewerIgid, vId);

      return TCO.Schema.createDmMessageRecord({
        id: mid,
        kind: 'message',
        isSelf,
        text,
        timestamp,
        media,
        sharedPosts,
        hasMedia: media.length > 0,
        isUnavailable: Boolean(isUnavailable),
        replyTo,
        reactions
      });
    };

    const ingestSlideThread = (node, { fromInboxList = false } = {}) => {
      if (!node || typeof node !== 'object') return;
      const isInbox = Boolean(fromInboxList || payloadIsInboxList || inboxListThreads.has(node));
      if (isInbox) inboxListThreads.add(node);
      const iface = (node.as_micg_interface && typeof node.as_micg_interface === 'object')
        ? node.as_micg_interface
        : node;
      const id = String(node.id || iface.id || '').trim();
      if (!id) return;

      const rawMembers = [];
      for (const src of [iface.participants?.nodes, node.members?.nodes, node.participants?.nodes]) {
        if (Array.isArray(src)) {
          for (const entry of src) {
            if (entry && typeof entry === 'object') rawMembers.push(entry);
          }
        }
      }

      const participants = [];
      const participantMap = new Map();
      const seenPart = new Set();
      for (const entry of rawMembers) {
        const u = (entry.as_micg_interface && typeof entry.as_micg_interface === 'object')
          ? entry.as_micg_interface
          : (entry.user && typeof entry.user === 'object' ? entry.user : entry);
        const fbid = String(u.id || entry.id || '').trim();
        const igid = String(u.igid || u.linked_ig_user_igid || '').trim();
        const username = String(u.username || '').trim();
        const fullName = String(u.name || u.full_name || '').trim();
        const avatarUrl = String(u.profile_pic_uri || u.profile_pic_url || '').trim();
        const dedupKey = fbid || igid || username;
        if (!dedupKey || seenPart.has(dedupKey)) continue;
        seenPart.add(dedupKey);
        const pInfo = { fbid, igid, username, fullName, avatarUrl, displayName: fullName || username };
        participants.push(pInfo);
        if (fbid) participantMap.set(fbid, pInfo);
        if (igid) participantMap.set(igid, pInfo);
        if (username) {
          addParticipant({ username, full_name: fullName, profile_pic_url: avatarUrl });
        }
      }

      const isViewerPart = (p) => Boolean(
        (viewerFbid && p.fbid && p.fbid === viewerFbid) ||
        (viewerIgid && p.igid && p.igid === viewerIgid)
      );
      const partners = (viewerFbid || viewerIgid)
        ? participants.filter((p) => !isViewerPart(p))
        : participants;
      const primaryPartner = partners[0] || participants[0] || null;
      const partnerUsername = String(primaryPartner?.username || '').trim();
      const titleNames = partners.map((p) => p.fullName || p.username).filter(Boolean).join(', ');
      const fallbackTitle = `Thread ${id.slice(-4)}`;
      const name = String(iface.thread_title || node.thread_title || titleNames || partnerUsername || fallbackTitle).trim();
      const hasExplicitUnread =
        typeof iface.is_unread === 'boolean' ||
        typeof node.is_unread === 'boolean' ||
        iface.unread_count !== undefined ||
        node.unread_count !== undefined;
      const explicitUnread = hasExplicitUnread
        ? Boolean(iface.is_unread || node.is_unread || Number(iface.unread_count ?? node.unread_count ?? 0) > 0)
        : undefined;
      const lastActivityAt = formatDmTimestampMs(
        iface.timestamp_ms ||
        node.timestamp_ms ||
        iface.latest_snippet_activity_context?.timestamp_ms ||
        node.latest_snippet_activity_context?.timestamp_ms ||
        0
      );

      const rawMsgEntries = [];
      for (const msgBox of [node.messages, iface.messages]) {
        if (msgBox && typeof msgBox === 'object') handledMessageContainers.add(msgBox);
      }
      for (const src of [node.messages?.edges, node.messages?.nodes, iface.messages?.edges, iface.messages?.nodes]) {
        if (Array.isArray(src)) {
          for (const edge of src) {
            if (edge && typeof edge === 'object') rawMsgEntries.push(edge?.node || edge);
          }
        }
      }

      const msgs = [];
      for (let idx = 0; idx < rawMsgEntries.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawMsgEntries[idx], id, idx, participantMap);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const mergedMsgs = mergeThreadMessagesIntoBatch(id, msgs);
      const slidePageInfo = extractDmPageInfo(
        node.messages || iface.messages,
        node.messages ? node : iface,
        mergedMsgs.length ? mergedMsgs : msgs,
        { fromInboxList: isInbox }
      );
      if (slidePageInfo) {
        mergeBatchDmPageInfo(id, slidePageInfo, msgs.length);
      }
      const newestMsg = mergedMsgs[mergedMsgs.length - 1] || null;
      const snippetText = String(
        iface.snippet ||
        iface.latest_snippet_activity_context?.snippet ||
        node.snippet ||
        ''
      ).trim();
      const preview =
        snippetText ||
        newestMsg?.text ||
        (newestMsg?.media?.length ? '[Media]' : newestMsg?.sharedPosts?.length ? '[Shared Post]' : '');
      const effectiveActivity = lastActivityAt || newestMsg?.timestamp || 0;

      const prevThread = batch.entities.dmThreads[id];
      const mergedUnread = explicitUnread !== undefined
        ? (explicitUnread || prevThread?.unread === true)
        : prevThread?.unread;
      const nextThread = TCO.Schema.createDmThreadRecord({
        id,
        name: name !== fallbackTitle ? name : (prevThread?.name || name),
        partnerUsername: partnerUsername || prevThread?.partnerUsername || '',
        preview: preview || prevThread?.preview || '',
        timeLabel: formatDmTimeLabel(effectiveActivity) || prevThread?.timeLabel || '',
        lastActivityAt: effectiveActivity || prevThread?.lastActivityAt || 0,
        unread: Boolean(mergedUnread),
        isActive: Boolean((activeId && id === activeId) || prevThread?.isActive),
        avatarUrl: primaryPartner?.avatarUrl || prevThread?.avatarUrl || '',
        avatarLetter: (name[0] || prevThread?.avatarLetter || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      });
      if (mergedUnread === undefined) nextThread.unread = undefined;
      batch.entities.dmThreads[id] = nextThread;
    };

    const ingestRawThread = (raw, { fromInboxList = false } = {}) => {
      if (!raw || typeof raw !== 'object') return;
      const isInbox = Boolean(fromInboxList || payloadIsInboxList || inboxListThreads.has(raw));
      if (isInbox) inboxListThreads.add(raw);
      const id = String(raw.thread_v2_id || raw.thread_id || raw.id || '').trim();
      if (!id) return;

      const users = Array.isArray(raw.users) ? raw.users : [];
      for (const u of users) addParticipant(u);

      const partners = vId
        ? users.filter((u) => u && String(u.pk || u.id || u.interop_messaging_user_id || '') !== vId)
        : users;
      const primaryPartner = partners[0] || users[0] || null;
      const partnerUsername = String(primaryPartner?.username || '').trim();
      const titleNames = partners.map((u) => u?.full_name || u?.username).filter(Boolean).join(', ');
      const name = String(raw.thread_title || titleNames || partnerUsername || `Thread ${id.slice(-4)}`).trim();
      const lastActivityAt = formatDmTimestampMs(raw.last_activity_at || raw.last_permanent_item?.timestamp || 0);
      const preview = extractDmItemText(raw.last_permanent_item) || '';

      const hasSeenSignal = Boolean(vId && raw.last_seen_at && raw.last_permanent_item?.timestamp);
      const hasExplicitUnread =
        raw.read_state !== undefined ||
        raw.has_unread !== undefined ||
        raw.unread_count !== undefined ||
        hasSeenSignal;
      let explicitUnread = hasExplicitUnread
        ? Boolean(raw.read_state > 0 || raw.has_unread || raw.unread_count > 0)
        : undefined;
      if (explicitUnread === false && hasSeenSignal) {
        const seenTs = Number(raw.last_seen_at[vId]?.timestamp || 0);
        const lastTs = Number(raw.last_permanent_item.timestamp || 0);
        const lastSender = String(raw.last_permanent_item.user_id || '');
        if (seenTs > 0 && lastTs > seenTs && lastSender !== vId) explicitUnread = true;
      }

      const rawThreadRec = TCO.Schema.createDmThreadRecord({
        id,
        name,
        partnerUsername,
        preview,
        timeLabel: formatDmTimeLabel(lastActivityAt),
        lastActivityAt,
        unread: Boolean(explicitUnread),
        isActive: Boolean(activeId && id === activeId),
        avatarUrl: String(primaryPartner?.profile_pic_url || ''),
        avatarLetter: (name[0] || 'M').toUpperCase(),
        avatarColor: TCO.hashColor(name)
      });
      if (explicitUnread === undefined) rawThreadRec.unread = undefined;
      batch.entities.dmThreads[id] = rawThreadRec;

      if (raw.messages && typeof raw.messages === 'object') {
        handledMessageContainers.add(raw.messages);
      }
      if (Array.isArray(raw.items)) {
        handledMessageContainers.add(raw.items);
      }
      const rawItems = Array.isArray(raw.items)
        ? raw.items
        : (Array.isArray(raw.messages?.edges)
          ? raw.messages.edges.map((e) => e?.node || e)
          : (Array.isArray(raw.messages?.nodes) ? raw.messages.nodes : []));

      const msgs = [];
      for (let idx = 0; idx < rawItems.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawItems[idx], id, idx);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const mergedRawMsgs = msgs.length ? mergeThreadMessagesIntoBatch(id, msgs) : [];
      const rawPageInfo = extractDmPageInfo(raw.messages, raw, mergedRawMsgs.length ? mergedRawMsgs : msgs, { fromInboxList: isInbox });
      if (rawPageInfo) {
        mergeBatchDmPageInfo(id, rawPageInfo, msgs.length);
      }
    };

    const isDmMessageLikeEntry = (entry) => {
      const n = entry?.node || entry;
      if (!n || typeof n !== 'object') return false;
      const mi = (n.as_micg_interface && typeof n.as_micg_interface === 'object') ? n.as_micg_interface : n;
      return Boolean(
        mi.message_id ||
        mi.item_id ||
        n.message_id ||
        n.item_id ||
        n.__typename === 'SlideMessage' ||
        mi.__typename === 'SlideMessage' ||
        n.__typename === 'TH1To1Message' ||
        mi.__typename === 'TH1To1Message'
      );
    };

    const ingestStandaloneDmMessages = (node) => {
      if (!node || typeof node !== 'object') return false;
      const iface = (node.as_micg_interface && typeof node.as_micg_interface === 'object') ? node.as_micg_interface : null;
      const explicitMsgObj =
        (node.messages && typeof node.messages === 'object' && !Array.isArray(node.messages)) ? node.messages :
        ((iface?.messages && typeof iface.messages === 'object' && !Array.isArray(iface.messages)) ? iface.messages : null);
      const isMsgConnTyped = /Message.*Connection/i.test(String(node.__typename || '')) &&
        (Array.isArray(node.edges) || Array.isArray(node.nodes));
      const hasEdgeMsg = Array.isArray(node.edges) && node.edges.length > 0 && node.edges.some(isDmMessageLikeEntry);
      const hasNodeMsg = Array.isArray(node.nodes) && node.nodes.length > 0 && node.nodes.some(isDmMessageLikeEntry);
      const msgConn = explicitMsgObj || ((isMsgConnTyped || hasEdgeMsg || hasNodeMsg) ? node : null);
      const directItems = (
        Array.isArray(node.items) &&
        !Array.isArray(node.users) &&
        node.items.length > 0 &&
        node.items.some(isDmMessageLikeEntry)
      ) ? node.items : null;
      if (!msgConn && !directItems) return false;

      const containerKey = msgConn || directItems;
      if (containerKey && handledMessageContainers.has(containerKey)) return false;

      // Do not fabricate a thread when thread metadata is absent.
      const hasThreadMeta = Boolean(
        Array.isArray(iface?.participants?.nodes) ||
        Array.isArray(node.participants?.nodes) ||
        Array.isArray(node.members?.nodes) ||
        Array.isArray(node.users) ||
        iface?.thread_title ||
        node.thread_title ||
        iface?.snippet ||
        node.snippet
      );
      if (hasThreadMeta) return false;

      const candidateTid = String(
        node.thread_v2_id ||
        node.thread_id ||
        node.thread_fbid ||
        node.slide_thread_id ||
        iface?.thread_id ||
        iface?.id ||
        (/Thread/i.test(String(node.__typename || '')) ? node.id : '') ||
        opts.targetThreadId ||
        extractThreadIdFromMeta(meta) ||
        activeId ||
        ''
      ).trim();
      if (!candidateTid) return false;

      if (containerKey) handledMessageContainers.add(containerKey);
      const rawEntries = directItems
        ? directItems
        : (Array.isArray(msgConn.edges)
          ? msgConn.edges.map((e) => e?.node || e)
          : (Array.isArray(msgConn.nodes) ? msgConn.nodes : []));

      const msgs = [];
      for (let idx = 0; idx < rawEntries.length; idx++) {
        const parsedMsg = parseSlideMessageEntry(rawEntries[idx], candidateTid, idx);
        if (parsedMsg) msgs.push(parsedMsg);
      }

      const merged = msgs.length ? mergeThreadMessagesIntoBatch(candidateTid, msgs) : [];
      const pageInfo = extractDmPageInfo(msgConn, node, merged.length ? merged : msgs, { fromInboxList: payloadIsInboxList });
      if (pageInfo) {
        mergeBatchDmPageInfo(candidateTid, pageInfo, msgs.length);
      }
      return Boolean(msgs.length || pageInfo);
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

      const inboxObj = cur.inbox || cur.direct_inbox || null;
      if (inboxObj && typeof inboxObj === 'object') {
        handledMessageContainers.add(inboxObj);
        if (Array.isArray(inboxObj.threads)) {
          for (const rt of inboxObj.threads) {
            if (rt && typeof rt === 'object') inboxListThreads.add(rt);
            ingestRawThread(rt, { fromInboxList: true });
          }
        }
      }

      if (cur.threads_by_folder && typeof cur.threads_by_folder === 'object') {
        handledMessageContainers.add(cur.threads_by_folder);
      }
      if (Array.isArray(cur.threads_by_folder?.edges)) {
        for (const edge of cur.threads_by_folder.edges) {
          const tNode = edge?.node || edge;
          if (tNode && typeof tNode === 'object') inboxListThreads.add(tNode);
          if (tNode?.as_micg_interface && typeof tNode.as_micg_interface === 'object') {
            inboxListThreads.add(tNode.as_micg_interface);
          }
          if (tNode) ingestSlideThread(tNode, { fromInboxList: true });
        }
      }
      let matchedSlideOrRawThread = false;
      if (
        cur.__typename === 'SlideThread' ||
        cur.as_micg_interface?.__isTHMessagingViewerThread ||
        (cur.as_micg_interface?.participants?.nodes && (cur.id || cur.as_micg_interface.id))
      ) {
        ingestSlideThread(cur);
        matchedSlideOrRawThread = true;
      }

      const hasRawThreadMeta = (obj) => Boolean(
        obj && typeof obj === 'object' && (
          Array.isArray(obj.users) ||
          obj.thread_title ||
          obj.last_permanent_item ||
          obj.unread_count !== undefined ||
          obj.read_state !== undefined ||
          obj.has_unread !== undefined ||
          obj.last_activity_at
        )
      );

      if (cur.thread && typeof cur.thread === 'object' && (cur.thread.thread_id || cur.thread.thread_v2_id) && hasRawThreadMeta(cur.thread)) {
        ingestRawThread(cur.thread);
        matchedSlideOrRawThread = true;
      } else if (cur.direct_thread && typeof cur.direct_thread === 'object' && hasRawThreadMeta(cur.direct_thread)) {
        ingestRawThread(cur.direct_thread);
        matchedSlideOrRawThread = true;
      } else if ((cur.thread_id || cur.thread_v2_id) && hasRawThreadMeta(cur)) {
        ingestRawThread(cur);
        matchedSlideOrRawThread = true;
      }

      if (!matchedSlideOrRawThread) {
        ingestStandaloneDmMessages(cur);
      }

      const shareObj = cur.send_slide_threads_post_share;
      if (shareObj && typeof shareObj === 'object') {
        const msgCandidate =
          (shareObj.message && typeof shareObj.message === 'object' ? shareObj.message : null) ||
          (shareObj.slide_message && typeof shareObj.slide_message === 'object' ? shareObj.slide_message : null) ||
          (shareObj.node && typeof shareObj.node === 'object' ? shareObj.node : null) ||
          shareObj;
        const shareTid = String(
          shareObj.thread_fbid ||
          shareObj.thread_id ||
          shareObj.thread?.id ||
          shareObj.thread?.thread_fbid ||
          msgCandidate?.thread_fbid ||
          msgCandidate?.thread_id ||
          msgCandidate?.as_micg_interface?.thread_id ||
          opts.targetThreadId ||
          extractThreadIdFromMeta(meta) ||
          activeId ||
          ''
        ).trim();
        if (shareTid) {
          const parsedShare = parseSlideMessageEntry(msgCandidate, shareTid, 0);
          if (parsedShare) {
            const miShare = (msgCandidate.as_micg_interface && typeof msgCandidate.as_micg_interface === 'object')
              ? msgCandidate.as_micg_interface
              : msgCandidate;
            const explicitViewerFlag =
              typeof miShare.is_sent_by_viewer === 'boolean' ? miShare.is_sent_by_viewer :
              (typeof msgCandidate.is_sent_by_viewer === 'boolean' ? msgCandidate.is_sent_by_viewer : undefined);
            const senderFbid = String(miShare.sender_fbid || miShare.sender?.id || msgCandidate.sender_fbid || '').trim();
            const knownOther = Boolean(viewerFbid && senderFbid && senderFbid !== viewerFbid);
            const finalShare = (explicitViewerFlag === undefined && !knownOther && !parsedShare.isSelf)
              ? { ...parsedShare, isSelf: true }
              : parsedShare;
            mergeThreadMessagesIntoBatch(shareTid, [finalShare]);
          }
        }
      }

      const textSendObj = cur.send_slide_text_message;
      if (textSendObj && typeof textSendObj === 'object') {
        const msgCandidate =
          (textSendObj.message && typeof textSendObj.message === 'object' ? textSendObj.message : null) ||
          (textSendObj.slide_message && typeof textSendObj.slide_message === 'object' ? textSendObj.slide_message : null) ||
          (textSendObj.node && typeof textSendObj.node === 'object' ? textSendObj.node : null) ||
          textSendObj;
        const sendTid = String(
          textSendObj.thread_fbid ||
          textSendObj.thread_id ||
          textSendObj.thread?.id ||
          textSendObj.thread?.thread_fbid ||
          msgCandidate?.thread_fbid ||
          msgCandidate?.thread_id ||
          msgCandidate?.as_micg_interface?.thread_id ||
          opts.targetThreadId ||
          extractThreadIdFromMeta(meta) ||
          activeId ||
          ''
        ).trim();
        if (sendTid) {
          const miSent = (msgCandidate.as_micg_interface && typeof msgCandidate.as_micg_interface === 'object')
            ? msgCandidate.as_micg_interface
            : msgCandidate;
          const explicitViewerFlag =
            typeof miSent.is_sent_by_viewer === 'boolean' ? miSent.is_sent_by_viewer :
            (typeof msgCandidate.is_sent_by_viewer === 'boolean' ? msgCandidate.is_sent_by_viewer : undefined);
          const senderFbid = String(miSent.sender_fbid || miSent.sender?.id || msgCandidate.sender_fbid || '').trim();
          const knownOther = Boolean(viewerFbid && senderFbid && senderFbid !== viewerFbid);
          const fallbackText = typeof opts.fallbackText === 'string' ? opts.fallbackText.trim() : '';
          const fallbackReply = opts.fallbackReplyTo && typeof opts.fallbackReplyTo === 'object'
            ? (TCO.Schema.normalizeDmReplyRef ? TCO.Schema.normalizeDmReplyRef(opts.fallbackReplyTo) : opts.fallbackReplyTo)
            : null;
          const parsedSent = parseSlideMessageEntry(msgCandidate, sendTid, 0);
          let finalSent = null;
          if (parsedSent) {
            const nextIsSelf = explicitViewerFlag !== undefined
              ? explicitViewerFlag
              : (!knownOther ? true : Boolean(parsedSent.isSelf));
            const needsFallbackText = Boolean(
              fallbackText &&
              !parsedSent.media?.length &&
              !parsedSent.sharedPosts?.length &&
              (!String(parsedSent.text || '').trim() || parsedSent.text === '[Attachment]' || parsedSent.text === '[Media]')
            );
            finalSent = {
              ...parsedSent,
              isSelf: nextIsSelf,
              ...(needsFallbackText ? { text: fallbackText, hasMedia: false } : {}),
              ...(!parsedSent.replyTo && fallbackReply ? { replyTo: fallbackReply } : {})
            };
          } else if (fallbackText) {
            const sentMid = String(
              miSent.message_id || miSent.id || msgCandidate.id || miSent.offline_threading_id || miSent.item_id || `dm-${sendTid}-0`
            ).trim();
            const sentTs = formatDmTimestampMs(
              miSent.timestamp_ms || msgCandidate.timestamp_ms || miSent.timestamp || msgCandidate.created_at || 0
            ) || Date.now();
            finalSent = TCO.Schema.createDmMessageRecord({
              id: sentMid,
              kind: 'message',
              isSelf: explicitViewerFlag !== undefined ? explicitViewerFlag : !knownOther,
              text: fallbackText,
              timestamp: sentTs,
              media: [],
              sharedPosts: [],
              hasMedia: false,
              isUnavailable: false,
              replyTo: extractSlideReplyTo(miSent, msgCandidate, null, viewerFbid, viewerIgid, vId) || fallbackReply,
              reactions: extractSlideReactions(miSent, msgCandidate, null, viewerFbid, viewerIgid, vId)
            });
          }
          if (finalSent) {
            mergeThreadMessagesIntoBatch(sendTid, [finalSent]);
          }
        }
      }

      const vals = Object.values(cur);
      for (let i = vals.length - 1; i >= 0; i--) {
        const val = vals[i];
        if (val && typeof val === 'object' && !visited.has(val)) {
          stack.push(val);
        }
      }
    }

    return batch;
  }

  const tapPayloadCache = new WeakMap();

  function parseTapMessagePayloads(data) {
    if (!data || typeof data !== 'object') return [];
    if (tapPayloadCache.has(data)) return tapPayloadCache.get(data);
    const out = [];
    if (data.payload && typeof data.payload === 'object') {
      out.push(data.payload);
    } else if (typeof data.rawText === 'string' && data.rawText) {
      const stripForLoop = (s) => String(s || '').replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
      const cleaned = stripForLoop(data.rawText);
      if (cleaned) {
        let parsedWhole = false;
        try {
          const parsed = JSON.parse(cleaned);
          if (parsed && typeof parsed === 'object') {
            out.push(parsed);
            parsedWhole = true;
          }
        } catch (_) {}
        if (!parsedWhole) {
          const lines = cleaned.split(/\r?\n/);
          for (const line of lines) {
            const part = stripForLoop(line);
            if (!part) continue;
            try {
              const parsedLine = JSON.parse(part);
              if (parsedLine && typeof parsedLine === 'object') {
                out.push(parsedLine);
              }
            } catch (_) {}
          }
        }
      }
    }
    tapPayloadCache.set(data, out);
    return out;
  }

  TCO.RelayParser = {
    inferFeedKey,
    hasSavedPayloadKeys,
    hasLikedPayloadKeys,
    formatApiCount,
    parseTapMessagePayloads,
    relayPostToRecord,
    normalizeRelayPayload,
    normalizeDmPayload,
    extractSlideReactions
  };
})();
