(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const SCHEMA_VERSION = '1.0';

  function createPostRecord(input) {
    const username = input.username || 'unknown';
    const media = input.media || [];
    return {
      schemaVersion: SCHEMA_VERSION,
      id: input.id,
      url: input.url || '',
      postHref: input.postHref || '',
      timestamp: input.timestamp || Date.now(),
      rawTime: input.rawTime || '',
      author: {
        username,
        email: `${username}@threads.mail`,
        avatarUrl: input.avatarUrl || '',
        avatarLetter: (username[0] || 'U').toUpperCase(),
        avatarColor: TCO.hashColor(username)
      },
      content: {
        text: input.text || '',
        topicTag: input.topicTag || '',
        media,
        linkCards: input.linkCards || [],
        quotedPost: input.quotedPost || null
      },
      metrics: {
        likesLabel: input.likesLabel || '',
        repliesLabel: input.repliesLabel || '',
        repostsLabel: input.repostsLabel || '',
        likes: TCO.parseCompactCount(input.likesLabel),
        replies: TCO.parseCompactCount(input.repliesLabel),
        reposts: TCO.parseCompactCount(input.repostsLabel)
      },
      viewerState: {
        isLiked: Boolean(input.isLiked)
      },
      thread: {
        depth: input.replyDepth || 0,
        parentAuthor: input.parentAuthor || '',
        isOp: Boolean(input.isOp),
        hasExpandReplies: Boolean(input.hasExpandReplies),
        expandRepliesLabel: input.expandRepliesLabel || ''
      },
      hasMedia: media.length > 0
    };
  }

  function hasPostChanged(prev, next) {
    if (!prev || !next) return true;
    return (
      prev.content.text !== next.content.text ||
      prev.content.media.length !== next.content.media.length ||
      prev.content.linkCards.length !== next.content.linkCards.length ||
      prev.metrics.likesLabel !== next.metrics.likesLabel ||
      prev.metrics.repliesLabel !== next.metrics.repliesLabel ||
      prev.metrics.repostsLabel !== next.metrics.repostsLabel ||
      prev.viewerState.isLiked !== next.viewerState.isLiked ||
      prev.thread.depth !== next.thread.depth ||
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
    return {
      ...next,
      content: { ...next.content, media, quotedPost }
    };
  }

  function dmMessageSignature(msg) {
    return [
      msg.kind,
      msg.isSelf ? '1' : '0',
      msg.text || '',
      (msg.media || []).map((m) => m.url || m.poster || '').join(','),
      (msg.sharedPosts || []).map((s) => s.url).join(',')
    ].join('\x1f');
  }

  // Threads DM mounts only a virtualized slice (~20 rows) in [role="grid"].
  // Merge each new DOM slice into the accumulated history so scrolling up to
  // load older messages preserves newer ones at the bottom, while still
  // reflecting in-window Unsend deletions and incoming messages.
  function mergeDmHistory(existing, incoming, preferPrepend) {
    if (!incoming?.length) return existing || [];
    if (!existing?.length) return incoming.slice();

    const prevKeys = existing.map(dmMessageSignature);
    const nextKeys = incoming.map(dmMessageSignature);

    // 1. Incoming slice lies inside existing history (normal re-scrape / Unsend).
    const firstMatch = prevKeys.indexOf(nextKeys[0]);
    if (firstMatch !== -1) {
      const lastMatch = prevKeys.lastIndexOf(nextKeys[nextKeys.length - 1]);
      if (lastMatch >= firstMatch && Math.abs((lastMatch - firstMatch + 1) - incoming.length) <= 4) {
        return [...existing.slice(0, firstMatch), ...incoming, ...existing.slice(lastMatch + 1)];
      }
    }

    const limit = Math.min(existing.length, incoming.length);

    // 2. Tail of incoming overlaps head of existing (scrolled up / loaded older).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (nextKeys[incoming.length - k + i] !== prevKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...incoming, ...existing.slice(k)];
    }

    // 3. Head of incoming overlaps tail of existing (new message / scrolled down).
    for (let k = limit; k >= 1; k--) {
      let ok = true;
      for (let i = 0; i < k; i++) {
        if (prevKeys[existing.length - k + i] !== nextKeys[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return [...existing.slice(0, existing.length - k), ...incoming];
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
      const head = bestN > bestP ? incoming.slice(0, bestN) : existing.slice(0, bestP);
      const pRemain = existing.length - (bestP + bestLen);
      const nRemain = incoming.length - (bestN + bestLen);
      const tail =
        nRemain >= pRemain
          ? incoming.slice(bestN)
          : [...incoming.slice(bestN, bestN + bestLen), ...existing.slice(bestP + bestLen)];
      return [...head, ...tail];
    }

    // 5. Disjoint slice.
    return preferPrepend ? [...incoming, ...existing] : [...existing, ...incoming];
  }

  TCO.Schema = {
    SCHEMA_VERSION,
    createPostRecord,
    hasPostChanged,
    preserveVideoPosters,
    dmMessageSignature,
    mergeDmHistory
  };
})();
