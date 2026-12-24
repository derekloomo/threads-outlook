(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});
  const Utils = TCO.ExtractUtils;
  const Feed = TCO.FeedAdapter;
  const Dm = TCO.DmAdapter;

  let snapshotCount = 0;

  function snapshotPage() {
    snapshotCount += 1;
    if (snapshotCount % 10 === 0) {
      Utils.pruneCaches();
    }
    if (Dm.isOnMessagesPage()) {
      return Dm.readDmSnapshot();
    }
    return Feed.readFeedOrDetailSnapshot();
  }

  TCO.Extractor = {
    snapshotPage,
    getPageFeedKind: Feed.getPageFeedKind,
    isOnHomeFeed: Feed.isOnHomeFeed,
    isOnMessagesPage: Dm.isOnMessagesPage,
    getPostDetailId: Feed.getPostDetailId,
    getDmThreadId: Dm.getDmThreadId,
    triggerPostAction: Feed.triggerPostAction,
    toggleLike: Feed.toggleLike,
    toggleSave: Feed.toggleSave,
    toggleFollowUser: Feed.toggleFollowUser,
    fetchPostDetailReplies: Feed.fetchPostDetailReplies,
    fetchSortedPostReplies: Feed.fetchSortedPostReplies,
    fetchMorePostReplies: Feed.fetchMorePostReplies,
    fetchMoreFeed: Feed.fetchMoreFeed,
    refreshFeed: Feed.refreshFeed,
    openPostDetail: Feed.openPostDetail,
    navigateFeed: Feed.navigateFeed,
    navigateHome: Feed.navigateHome,
    navigateBack: Feed.navigateBack,
    scrollFeedDown: Feed.scrollFeedDown,
    openNativeComposer: Feed.openNativeComposer,
    publishTextPostViaRest: Feed.publishTextPostViaRest,
    replyToPost: Feed.replyToPost,
    createNewPost: Feed.createNewPost,
    expandSubRepliesViaGraphql: Feed.expandSubRepliesViaGraphql,
    expandSubReplies: Feed.expandSubReplies,
    loadMoreReplies: Feed.loadMoreReplies,
    openSidebarEntry: Feed.openSidebarEntry,
    followSidebarEntry: Feed.followSidebarEntry,
    getLiveVideo: Feed.getLiveVideo,
    navigateMessages: Dm.navigateMessages,
    fetchDmInbox: Dm.fetchDmInbox,
    fetchMoreDmInbox: Dm.fetchMoreDmInbox,
    fetchDmThreadMessages: Dm.fetchDmThreadMessages,
    ensureDmThreadsLoaded: Dm.ensureDmThreadsLoaded,
    openDmThread: Dm.openDmThread,
    loadOlderDm: Dm.loadOlderDm,
    scrollDmLatest: Dm.scrollDmLatest,
    sendDm: Dm.sendDm,
    sharePostToDm: Dm.sharePostToDm,
    unsendDm: Dm.unsendDm,
    markDmThreadReadViaGraphql: Dm.markDmThreadReadViaGraphql,
    setDmMessageReactionViaGraphql: Dm.setDmMessageReactionViaGraphql,
    removeDmMessageReactionViaGraphql: Dm.removeDmMessageReactionViaGraphql
  };
})();
