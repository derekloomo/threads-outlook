(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const SCHEMA_VERSION = '1.0';

  function asStr(value, fallback = '') {
    if (typeof value === 'string') return value;
    return value == null ? fallback : String(value);
  }

  function asFiniteNum(value, fallback = 0) {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeMediaItem(item) {
    if (!item || typeof item !== 'object') return null;
    const url = asStr(item.url);
    const thumbUrl = asStr(item.thumbUrl || url);
    return {
      type: asStr(item.type) || 'image',
      url,
      thumbUrl,
      fallbackUrl: asStr(item.fallbackUrl),
      poster: asStr(item.poster),
      liveKey: asStr(item.liveKey),
      isLiveStream: Boolean(item.isLiveStream),
      isGif: Boolean(item.isGif),
      isSticker: Boolean(item.isSticker),
      width: asFiniteNum(item.width, 0),
      height: asFiniteNum(item.height, 0),
      alt: asStr(item.alt)
    };
  }

  function normalizeInlineSegments(raw) {
    if (!Array.isArray(raw) || !raw.length) return [];
    const out = [];
    for (const seg of raw) {
      if (!seg || typeof seg !== 'object') continue;
      if (seg.type === 'sticker') {
        const url = asStr(seg.url).trim();
        if (!/^https?:\/\//i.test(url)) continue;
        out.push({
          type: 'sticker',
          url,
          stickerId: asStr(seg.stickerId),
          alt: asStr(seg.alt) || 'Sticker'
        });
      } else if (seg.type === 'text') {
        const text = asStr(seg.text);
        if (text) out.push({ type: 'text', text });
      }
    }
    return out;
  }

  function inlineSegmentsSig(post) {
    const segs = post?.content?.inlineSegments;
    if (!Array.isArray(segs) || !segs.length) return '';
    return `${segs.length}|${segs.map((s) => (s.type === 'sticker' ? `s:${s.url}` : `t:${s.text}`)).join('\x1f')}`;
  }

  function normalizeLinkCard(card) {
    if (!card || typeof card !== 'object') return null;
    return {
      url: asStr(card.url),
      domain: asStr(card.domain),
      title: asStr(card.title),
      subtitle: asStr(card.subtitle),
      thumb: asStr(card.thumb)
    };
  }

  function normalizeThread(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const parentReplyId = src.parentReplyId ? asStr(src.parentReplyId) : null;
    const replyGroupId = src.replyGroupId ? asStr(src.replyGroupId) : null;
    const replyToAuthor = asStr(src.replyToAuthor);
    const parentAuthor = asStr(src.parentAuthor);
    return {
      depth: Math.max(0, Math.floor(asFiniteNum(src.depth, 0))),
      parentAuthor,
      parentReplyId,
      replyGroupId,
      isSelfThread: Boolean(src.isSelfThread),
      isOp: Boolean(src.isOp),
      hasExpandReplies: Boolean(src.hasExpandReplies),
      expandRepliesLabel: asStr(src.expandRepliesLabel),
      replyToAuthor,
      replyToUsername: asStr(src.replyToUsername || replyToAuthor || parentAuthor),
      replyToPostId: asStr(src.replyToPostId)
    };
  }

  function createUserRecord(input) {
    const src = input && typeof input === 'object' ? input : {};
    const username = asStr(src.username).trim() || 'unknown';
    return {
      username,
      fullName: asStr(src.fullName),
      email: asStr(src.email) || `${username}@threads.mail`,
      avatarUrl: asStr(src.avatarUrl),
      avatarLetter: asStr(src.avatarLetter) || (username[0] || 'U').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(username)
    };
  }

  function createPostRecord(input, depth = 0) {
    const src = input && typeof input === 'object' ? input : {};
    const authorSrc = src.author && typeof src.author === 'object' ? src.author : null;
    const contentSrc = src.content && typeof src.content === 'object' ? src.content : null;
    const metricsSrc = src.metrics && typeof src.metrics === 'object' ? src.metrics : null;
    const viewerSrc = src.viewerState && typeof src.viewerState === 'object' ? src.viewerState : null;
    const threadSrc = src.thread && typeof src.thread === 'object' ? src.thread : null;

    const username = asStr(src.username ?? authorSrc?.username) || 'unknown';
    const rawMedia = Array.isArray(src.media) ? src.media : (Array.isArray(contentSrc?.media) ? contentSrc.media : []);
    const media = rawMedia.map(normalizeMediaItem).filter(Boolean);
    const rawCards = Array.isArray(src.linkCards) ? src.linkCards : (Array.isArray(contentSrc?.linkCards) ? contentSrc.linkCards : []);
    const linkCards = rawCards.map(normalizeLinkCard).filter(Boolean);
    const rawInline = Array.isArray(src.inlineSegments) ? src.inlineSegments : (Array.isArray(contentSrc?.inlineSegments) ? contentSrc.inlineSegments : []);
    const inlineSegments = normalizeInlineSegments(rawInline);
    const hasInlineStickers = inlineSegments.some((s) => s.type === 'sticker');

    const rawQuoted = src.quotedPost !== undefined ? src.quotedPost : contentSrc?.quotedPost;
    const quotedPost =
      depth < 1 && rawQuoted && typeof rawQuoted === 'object'
        ? createPostRecord({ ...rawQuoted, quotedPost: null, repostedPost: null }, depth + 1)
        : null;
    const quotedPostId = asStr(src.quotedPostId ?? contentSrc?.quotedPostId ?? quotedPost?.id ?? '');

    const rawReposted = src.repostedPost !== undefined ? src.repostedPost : contentSrc?.repostedPost;
    const repostedPost =
      depth < 1 && rawReposted && typeof rawReposted === 'object'
        ? createPostRecord({ ...rawReposted, quotedPost: null, repostedPost: null }, depth + 1)
        : null;
    const repostedPostId = asStr(src.repostedPostId ?? contentSrc?.repostedPostId ?? repostedPost?.id ?? '');
    const repostedBy = asStr(src.repostedBy ?? contentSrc?.repostedBy ?? '');
    const replyToAuthor = asStr(src.replyToAuthor ?? threadSrc?.replyToAuthor ?? '');
    const replyToPostId = asStr(src.replyToPostId ?? threadSrc?.replyToPostId ?? '');
    const replyToUsername = asStr(src.replyToUsername ?? threadSrc?.replyToUsername ?? replyToAuthor);
    const parentReplyId = src.parentReplyId !== undefined ? (src.parentReplyId ? asStr(src.parentReplyId) : null) : (threadSrc?.parentReplyId ? asStr(threadSrc.parentReplyId) : null);
    const replyGroupId = src.replyGroupId !== undefined ? (src.replyGroupId ? asStr(src.replyGroupId) : null) : (threadSrc?.replyGroupId ? asStr(threadSrc.replyGroupId) : null);
    const isSelfThread = Boolean(src.isSelfThread ?? threadSrc?.isSelfThread);

    const likesLabel = asStr(src.likesLabel ?? metricsSrc?.likesLabel);
    const repliesLabel = asStr(src.repliesLabel ?? metricsSrc?.repliesLabel);
    const repostsLabel = asStr(src.repostsLabel ?? metricsSrc?.repostsLabel);

    const thread = normalizeThread(
      threadSrc
        ? {
            ...threadSrc,
            depth: src.depth ?? threadSrc.depth ?? src.replyDepth ?? 0,
            parentReplyId,
            replyGroupId,
            isSelfThread,
            replyToAuthor: replyToAuthor || threadSrc.replyToAuthor,
            replyToUsername: replyToUsername || threadSrc.replyToUsername,
            replyToPostId: replyToPostId || threadSrc.replyToPostId
          }
        : {
            depth: src.depth ?? src.replyDepth ?? 0,
            parentAuthor: src.parentAuthor ?? '',
            parentReplyId,
            replyGroupId,
            isSelfThread,
            isOp: src.isOp,
            hasExpandReplies: src.hasExpandReplies,
            expandRepliesLabel: src.expandRepliesLabel ?? '',
            replyToAuthor,
            replyToUsername,
            replyToPostId
          }
    );

    const pk = asStr(src.pk).split('_')[0];
    const timestamp = Math.max(0, Math.floor(asFiniteNum(src.timestamp ?? src.ts, 0)));
    const likes = Math.max(0, Math.floor(asFiniteNum(src.likes ?? metricsSrc?.likes, TCO.parseCompactCount(likesLabel))));
    const replies = Math.max(0, Math.floor(asFiniteNum(src.replies ?? metricsSrc?.replies, TCO.parseCompactCount(repliesLabel))));
    const reposts = Math.max(0, Math.floor(asFiniteNum(src.reposts ?? metricsSrc?.reposts, TCO.parseCompactCount(repostsLabel))));

    return {
      schemaVersion: SCHEMA_VERSION,
      id: String(src.id ?? ''),
      pk,
      url: asStr(src.url),
      postHref: asStr(src.postHref),
      timestamp,
      ts: timestamp,
      rawTime: asStr(src.rawTime),
      author: {
        pk: asStr(src.authorPk ?? authorSrc?.pk ?? '').split('_')[0],
        username,
        email: asStr(authorSrc?.email) || `${username}@threads.mail`,
        avatarUrl: asStr(src.avatarUrl ?? authorSrc?.avatarUrl),
        avatarLetter: asStr(authorSrc?.avatarLetter) || (username[0] || 'U').toUpperCase(),
        avatarColor: asStr(authorSrc?.avatarColor) || TCO.hashColor(username)
      },
      content: {
        text: asStr(src.text ?? contentSrc?.text),
        topicTag: asStr(src.topicTag ?? contentSrc?.topicTag),
        firstThread: String(src.firstThread ?? contentSrc?.firstThread ?? ''),
        inlineSegments,
        media,
        linkCards,
        quotedPostId,
        quotedPost,
        repostedPostId,
        repostedPost,
        repostedBy
      },
      quotedPostId,
      repostedPostId,
      repostedBy,
      replyToAuthor,
      replyToPostId,
      depth: thread.depth,
      parentReplyId: thread.parentReplyId,
      replyGroupId: thread.replyGroupId,
      isSelfThread: thread.isSelfThread,
      replyToUsername: thread.replyToUsername,
      metrics: {
        likesLabel,
        repliesLabel,
        repostsLabel,
        likes,
        replies,
        reposts
      },
      viewerState: {
        isLiked: Boolean(src.isLiked ?? viewerSrc?.isLiked),
        isSaved: Boolean(src.isSaved ?? viewerSrc?.isSaved)
      },
      thread,
      hasMedia: media.length > 0 || hasInlineStickers || Boolean(repostedPost?.hasMedia)
    };
  }

  function withThreadMeta(post, threadPatch) {
    if (!post || typeof post !== 'object') return post;
    const thread = normalizeThread({ ...(post.thread || {}), ...(threadPatch || {}) });
    return {
      ...post,
      depth: thread.depth,
      parentReplyId: thread.parentReplyId,
      replyGroupId: thread.replyGroupId,
      isSelfThread: thread.isSelfThread,
      replyToUsername: thread.replyToUsername,
      thread
    };
  }

  function createTrendingItem(input) {
    const src = input && typeof input === 'object' ? input : {};
    const title = asStr(src.title);
    return {
      id: asStr(src.id) || (title ? `tr:${title}` : ''),
      kind: 'trending',
      title,
      summary: asStr(src.summary),
      countLabel: asStr(src.countLabel)
    };
  }

  function createSuggestedItem(input) {
    const src = input && typeof input === 'object' ? input : {};
    const username = asStr(src.username);
    return {
      id: asStr(src.id) || (username ? `sg:${username}` : ''),
      kind: 'suggested',
      username,
      displayName: asStr(src.displayName),
      bio: asStr(src.bio),
      followersLabel: asStr(src.followersLabel),
      isFollowing: Boolean(src.isFollowing),
      avatarLetter: asStr(src.avatarLetter) || (username[0] || 'U').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(username || 'u')
    };
  }

  function createDmThread(input) {
    const src = input && typeof input === 'object' ? input : {};
    const id = String(src.id ?? '');
    const name = asStr(src.name) || (id ? `Thread ${id.slice(-4)}` : 'Thread');
    return {
      id,
      name,
      partnerUsername: asStr(src.partnerUsername),
      preview: asStr(src.preview),
      timeLabel: asStr(src.timeLabel),
      lastActivityAt: Math.max(0, asFiniteNum(src.lastActivityAt, 0)),
      unread: Boolean(src.unread),
      isActive: Boolean(src.isActive),
      avatarUrl: asStr(src.avatarUrl),
      avatarLetter: asStr(src.avatarLetter) || (name[0] || 'M').toUpperCase(),
      avatarColor: asStr(src.avatarColor) || TCO.hashColor(name)
    };
  }

  function createDmSharedCard(input) {
    const src = input && typeof input === 'object' ? input : {};
    return {
      url: asStr(src.url),
      author: asStr(src.author),
      text: asStr(src.text),
      thumb: asStr(src.thumb)
    };
  }

  function normalizeDmReplyRef(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = asStr(raw.id).trim();
    const senderName = asStr(raw.senderName).trim();
    const text = asStr(raw.text);
    const hasMedia = Boolean(raw.hasMedia);
    if (!id && !senderName && !text && !hasMedia) return null;
    return {
      id,
      senderName,
      isSelf: Boolean(raw.isSelf),
      text,
      hasMedia
    };
  }

  function normalizeDmReactions(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const emoji = asStr(r.emoji).trim();
      if (!emoji) continue;
      out.push({
        emoji,
        count: Math.max(1, Math.floor(asFiniteNum(r.count, 1))),
        senderNames: Array.isArray(r.senderNames) ? r.senderNames.map((n) => asStr(n).trim()).filter(Boolean) : [],
        viewerReacted: Boolean(r.viewerReacted)
      });
    }
    return out;
  }

  function createDmMessage(input) {
    const src = input && typeof input === 'object' ? input : {};
    const media = (Array.isArray(src.media) ? src.media : []).map(normalizeMediaItem).filter(Boolean);
    const sharedPosts = (Array.isArray(src.sharedPosts) ? src.sharedPosts : [])
      .filter((c) => c && typeof c === 'object')
      .map(createDmSharedCard);
    return {
      id: String(src.id ?? ''),
      kind: src.kind === 'divider' ? 'divider' : 'message',
      isSelf: Boolean(src.isSelf ?? src.isMine),
      text: asStr(src.text),
      timestamp: Math.max(0, asFiniteNum(src.timestamp, 0)),
      media,
      sharedPosts,
      hasMedia: media.length > 0 || Boolean(src.hasMedia),
      isUnavailable: Boolean(src.isUnavailable),
      replyTo: normalizeDmReplyRef(src.replyTo),
      reactions: normalizeDmReactions(src.reactions)
    };
  }

  function hasPostChanged(prev, next) {
    if (!prev || !next) return true;
    return (
      prev.timestamp !== next.timestamp ||
      prev.content.text !== next.content.text ||
      inlineSegmentsSig(prev) !== inlineSegmentsSig(next) ||
      prev.content.firstThread !== next.content.firstThread ||
      prev.content.media.length !== next.content.media.length ||
      prev.content.linkCards.length !== next.content.linkCards.length ||
      (prev.quotedPostId || '') !== (next.quotedPostId || '') ||
      (prev.repostedPostId || '') !== (next.repostedPostId || '') ||
      (prev.replyToPostId || '') !== (next.replyToPostId || '') ||
      (prev.replyToAuthor || '') !== (next.replyToAuthor || '') ||
      prev.metrics.likesLabel !== next.metrics.likesLabel ||
      prev.metrics.repliesLabel !== next.metrics.repliesLabel ||
      prev.metrics.repostsLabel !== next.metrics.repostsLabel ||
      prev.metrics.likes !== next.metrics.likes ||
      prev.metrics.replies !== next.metrics.replies ||
      prev.metrics.reposts !== next.metrics.reposts ||
      prev.viewerState.isLiked !== next.viewerState.isLiked ||
      Boolean(prev.viewerState?.isSaved) !== Boolean(next.viewerState?.isSaved) ||
      prev.thread.depth !== next.thread.depth ||
      prev.thread.parentReplyId !== next.thread.parentReplyId ||
      prev.thread.replyGroupId !== next.thread.replyGroupId ||
      Boolean(prev.thread.isSelfThread) !== Boolean(next.thread.isSelfThread) ||
      (prev.thread.replyToUsername || '') !== (next.thread.replyToUsername || '') ||
      Boolean(prev.thread.isOp) !== Boolean(next.thread.isOp) ||
      prev.thread.hasExpandReplies !== next.thread.hasExpandReplies
    );
  }

  function preserveVideoPosters(prev, next) {
    if (!prev || !next) return next;
    const patchMedia = (oldMedia, newMedia) => {
      if (!oldMedia?.length || !newMedia?.length) return newMedia;
      const byKey = new Map(oldMedia.filter((m) => m.liveKey).map((m) => [m.liveKey, m]));
      return newMedia.map((m) => {
        if (m.type !== 'video' || m.poster || !m.liveKey) return m;
        const old = byKey.get(m.liveKey);
        return old?.poster ? { ...m, poster: old.poster } : m;
      });
    };
    const media = patchMedia(prev.content.media, next.content.media);
    const quotedPost =
      next.content.quotedPost && prev.content.quotedPost
        ? preserveVideoPosters(prev.content.quotedPost, next.content.quotedPost)
        : next.content.quotedPost;
    const repostedPost =
      next.content.repostedPost && prev.content.repostedPost
        ? preserveVideoPosters(prev.content.repostedPost, next.content.repostedPost)
        : next.content.repostedPost;
    return {
      ...next,
      content: { ...next.content, media, quotedPost, repostedPost }
    };
  }

  function dmMessageSignature(msg) {
    const replySig = msg.replyTo ? `${msg.replyTo.id || ''}:${msg.replyTo.text || ''}` : '';
    const reactSig = (Array.isArray(msg.reactions) ? msg.reactions : [])
      .map((r) => `${r.emoji || ''}:${r.count || 1}:${r.viewerReacted ? '1' : '0'}`)
      .join(',');
    return [
      msg.kind,
      msg.isSelf ? '1' : '0',
      msg.isUnavailable ? '1' : '0',
      msg.text || '',
      (msg.media || []).map((m) => m.url || m.poster || '').join(','),
      (msg.sharedPosts || []).map((s) => s.url).join(','),
      replySig,
      reactSig
    ].join('\x1f');
  }

  function isPlaceholderDmMediaText(text) {
    return /^\[(Media|Attachment)\]$/i.test(String(text || '').trim());
  }

  function doesRealMatchOptimisticDm(optMsg, realMsg) {
    if (!optMsg || !realMsg) return false;
    if (!String(optMsg.id || '').startsWith('opt-') || !optMsg.isSelf) return false;
    if (String(realMsg.id || '').startsWith('opt-') || !realMsg.isSelf) return false;
    const optTs = Number(optMsg.timestamp || 0);
    const realTs = Number(realMsg.timestamp || 0);
    const withinWindow = !optTs || !realTs || Math.abs(realTs - optTs) <= 60000;
    if (!withinWindow) return false;
    const optText = String(optMsg.text || '').trim();
    const realText = String(realMsg.text || '').trim();
    const optHasMedia = Boolean(optMsg.hasMedia || (optMsg.media && optMsg.media.length));
    const realHasMedia = Boolean(realMsg.hasMedia || (realMsg.media && realMsg.media.length));
    if (optText && realText === optText) return true;
    if (optHasMedia && realHasMedia && realText === optText) return true;
    return false;
  }

  // Threads DM mounts only a virtualized slice (~20 rows) in [role="grid"].
  // Merge each new DOM slice into the accumulated history so scrolling up to
  // load older messages preserves newer ones at the bottom, while still
  // reflecting in-window Unsend deletions and incoming messages.
  function mergeDmHistory(existing, incoming, preferPrepend) {
    if (!incoming?.length) return existing || [];
    if (!existing?.length) return incoming.slice();

    const existingById = new Map();
    for (const em of existing) {
      if (em && em.id) existingById.set(String(em.id), em);
    }
    const sanitizedIncoming = incoming.map((m) => {
      if (!m || !m.id) return m;
      const prev = existingById.get(String(m.id));
      if (
        prev &&
        prev.media && prev.media.length > 0 &&
        (!m.media || !m.media.length) &&
        isPlaceholderDmMediaText(m.text)
      ) {
        return {
          ...m,
          media: prev.media,
          hasMedia: true,
          text: prev.text || ''
        };
      }
      return m;
    });

    const realSelfIncoming = sanitizedIncoming.filter((m) => m && !String(m.id || '').startsWith('opt-') && m.isSelf);
    const baseExisting = realSelfIncoming.length
      ? existing.filter((m) => !realSelfIncoming.some((real) => doesRealMatchOptimisticDm(m, real)))
      : existing;
    if (!baseExisting.length) return sanitizedIncoming.slice();

    const prevKeys = baseExisting.map(dmMessageSignature);
    const nextKeys = sanitizedIncoming.map(dmMessageSignature);

    // 1. Incoming slice lies inside existing history (normal re-scrape / Unsend).
    const firstMatch = prevKeys.indexOf(nextKeys[0]);
    if (firstMatch !== -1) {
      const lastMatch = prevKeys.lastIndexOf(nextKeys[nextKeys.length - 1]);
      if (lastMatch >= firstMatch && Math.abs((lastMatch - firstMatch + 1) - sanitizedIncoming.length) <= 4) {
        return [...baseExisting.slice(0, firstMatch), ...sanitizedIncoming, ...baseExisting.slice(lastMatch + 1)];
      }
    }

    const limit = Math.min(baseExisting.length, sanitizedIncoming.length);

    // 2. Tail of incoming overlaps head of existing (scrolled up / loaded older).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (nextKeys[sanitizedIncoming.length - k + i] !== prevKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...sanitizedIncoming, ...baseExisting.slice(k)];
    }

    // 3. Head of incoming overlaps tail of existing (new message / scrolled down).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (prevKeys[baseExisting.length - k + i] !== nextKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...baseExisting.slice(0, baseExisting.length - k), ...sanitizedIncoming];
    }

    // 4. Longest contiguous overlap >= 2 messages.
    let bestLen = 0;
    let bestP = -1;
    let bestN = -1;
    for (let pi = 0; pi < prevKeys.length; pi++) {
      for (let ni = 0; ni < nextKeys.length; ni++) {
        if (prevKeys[pi] !== nextKeys[ni]) continue;
        let len = 0;
        while (pi + len < prevKeys.length && ni + len < nextKeys.length && prevKeys[pi + len] === nextKeys[ni + len]) {
          len++;
        }
        if (len > bestLen) {
          bestLen = len;
          bestP = pi;
          bestN = ni;
        }
      }
    }
    if (bestLen >= 2) {
      const head = bestN > bestP ? sanitizedIncoming.slice(0, bestN) : baseExisting.slice(0, bestP);
      const pRemain = baseExisting.length - (bestP + bestLen);
      const nRemain = sanitizedIncoming.length - (bestN + bestLen);
      const tail =
        nRemain >= pRemain
          ? sanitizedIncoming.slice(bestN)
          : [...sanitizedIncoming.slice(bestN, bestN + bestLen), ...baseExisting.slice(bestP + bestLen)];
      return [...head, ...tail];
    }

    // 5. Disjoint slice.
    return preferPrepend ? [...sanitizedIncoming, ...baseExisting] : [...baseExisting, ...sanitizedIncoming];
  }

  function createStandardBatch(source = 'relay', feedKey = null) {
    return {
      schemaVersion: SCHEMA_VERSION,
      source: asStr(source) || 'relay',
      feedKey: feedKey ? asStr(feedKey) : null,
      capturedAt: Date.now(),
      entities: {
        users: Object.create(null),
        posts: Object.create(null),
        dmThreads: Object.create(null),
        dmMessages: Object.create(null)
      },
      collections: {
        feedsByKey: Object.create(null),
        feedPageInfoByKey: Object.create(null),
        repliesByPostId: Object.create(null),
        ancestorsByPostId: Object.create(null),
        replyPageInfoByPostId: Object.create(null),
        dmMessageIdsByThreadId: Object.create(null),
        dmPageInfoByThreadId: Object.create(null)
      }
    };
  }

  TCO.Schema = {
    SCHEMA_VERSION,
    createStandardBatch,
    createUserRecord,
    createPostRecord,
    withThreadMeta,
    createTrendingItem,
    createSuggestedItem,
    createDmThread,
    createDmThreadRecord: createDmThread,
    createDmSharedCard,
    normalizeDmReplyRef,
    normalizeDmReactions,
    createDmMessage,
    createDmMessageRecord: createDmMessage,
    hasPostChanged,
    preserveVideoPosters,
    dmMessageSignature,
    mergeDmHistory
  };
})();
