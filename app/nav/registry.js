(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const hasAttachments = (p) => Boolean(
    p?.hasMedia ||
    (p?.content?.media?.length || 0) > 0 ||
    (p?.content?.linkCards?.length || 0) > 0 ||
    (p?.images?.length || 0) > 0 ||
    (p?.videos?.length || 0) > 0
  );

  const isPriorityPost = (p, store) => Boolean(
    store.flaggedIds.has(p.id) ||
    (p.metrics?.likes || p.likeCount || 0) >= 50 ||
    (p.metrics?.replies || 0) >= 20
  );

  const RAIL_ITEMS = [
    {
      id: 'mail',
      viewType: 'feed',
      icon: 'railMail',
      labelKey: 'mail',
      isActive: (store) => store.rail === 'mail' && store.folder !== 'dm'
    },
    {
      id: 'dm',
      viewType: 'dm',
      icon: 'railDm',
      labelKey: 'dm',
      targetFolder: 'dm',
      isActive: (store) => store.rail === 'mail' && store.folder === 'dm'
    },
    {
      id: 'contacts',
      viewType: 'contacts',
      icon: 'railPeople',
      labelKey: 'contacts',
      isActive: (store) => store.rail === 'contacts'
    },
    {
      id: 'todo',
      viewType: 'todo',
      icon: 'railTasks',
      labelKey: 'todo',
      isActive: (store) => store.rail === 'todo'
    }
  ];

  const FOLDER_SECTIONS = [
    {
      id: 'favorites',
      labelKey: 'favorites',
      collapsible: true,
      getLabel: (store) => store.t().folders.favorites,
      items: [
        {
          id: 'for_you',
          section: 'favorites',
          icon: 'for_you',
          labelKey: 'for_you',
          viewType: 'feed',
          route: '/',
          feedKind: 'for_you',
          showInboxTabs: true,
          getBadge: (store) =>
            getVisiblePosts(store, 'for_you', { ignoreUiFilters: true }).filter((p) => !store.readIds.has(p.id)).length || ''
        },
        {
          id: 'following',
          section: 'favorites',
          icon: 'following',
          labelKey: 'following',
          viewType: 'feed',
          route: '/following',
          feedKind: 'following',
          getBadge: (store) =>
            getVisiblePosts(store, 'following', { ignoreUiFilters: true }).filter((p) => !store.readIds.has(p.id)).length || ''
        },
        {
          id: 'liked',
          section: 'favorites',
          icon: 'liked',
          labelKey: 'liked',
          viewType: 'feed',
          route: '/liked',
          feedKind: 'liked',
          getBadge: (store) =>
            getVisiblePosts(store, 'liked', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'saved',
          section: 'favorites',
          icon: 'saved',
          labelKey: 'saved',
          viewType: 'feed',
          route: '/saved',
          feedKind: 'saved',
          getBadge: (store) =>
            getVisiblePosts(store, 'saved', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'dm',
          section: 'favorites',
          icon: 'dm',
          labelKey: 'dm',
          viewType: 'dm',
          route: '/messages/',
          getBadge: (store) => {
            const threads = typeof store.getDmThreads === 'function' ? store.getDmThreads() : (store.dmThreads || []);
            const unread = threads.filter((t) => t.unread).length;
            return unread || threads.length || '';
          }
        }
      ]
    },
    {
      id: 'mailbox',
      labelKey: null,
      collapsible: true,
      getLabel: (store) => store.config.accountEmail || TCO.DEFAULT_CONFIG.accountEmail,
      items: [
        {
          id: 'attachments',
          section: 'mailbox',
          icon: 'folderAccent',
          labelKey: 'attachments',
          viewType: 'feed',
          predicate: (p) => hasAttachments(p),
          getBadge: (store) =>
            getVisiblePosts(store, 'attachments', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'priority',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'priority',
          viewType: 'feed',
          predicate: (p, store) => isPriorityPost(p, store),
          getBadge: (store) =>
            getVisiblePosts(store, 'priority', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'trending',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'trending',
          viewType: 'sidebar',
          sidebarKind: 'trending',
          getBadge: (store) => (store.sidebarTrending || []).length || ''
        },
        {
          id: 'suggested',
          section: 'mailbox',
          icon: 'folder',
          labelKey: 'suggested',
          viewType: 'sidebar',
          sidebarKind: 'suggested',
          getBadge: (store) => (store.sidebarSuggested || []).length || ''
        },
        {
          id: 'sent',
          section: 'mailbox',
          icon: 'sent',
          labelKey: 'sent',
          viewType: 'feed',
          predicate: (p, store) => store.sentIds.has(p.id),
          getBadge: (store) =>
            getVisiblePosts(store, 'sent', { ignoreUiFilters: true }).length || ''
        },
        {
          id: 'drafts',
          section: 'mailbox',
          icon: 'draft',
          labelKey: 'drafts',
          viewType: 'feed',
          isOverlay: 'compose',
          mutedBadge: true,
          getBadge: () => '[1]'
        },
        {
          id: 'deleted',
          section: 'mailbox',
          icon: 'trash',
          labelKey: 'deleted',
          viewType: 'feed',
          includeDeleted: true,
          predicate: (p, store) => store.deletedIds.has(p.id),
          getBadge: (store) =>
            getVisiblePosts(store, 'deleted', { ignoreUiFilters: true }).length || ''
        }
      ]
    }
  ];

  const ALL_FOLDERS = FOLDER_SECTIONS.flatMap((sec) => sec.items);
  const FOLDER_MAP = new Map(ALL_FOLDERS.map((item) => [item.id, item]));
  const RAIL_MAP = new Map(RAIL_ITEMS.map((item) => [item.id, item]));

  function getFolder(id) {
    return FOLDER_MAP.get(id) || null;
  }

  function getRail(id) {
    return RAIL_MAP.get(id) || null;
  }

  function getAllFolders() {
    return ALL_FOLDERS.slice();
  }

  function getFolderLabel(folderDesc, store) {
    if (!folderDesc) return '';
    const dict = store?.t?.()?.folders || TCO.I18N.en.folders;
    return dict[folderDesc.labelKey] || folderDesc.id;
  }

  function getActiveViewId(store) {
    if (!store) return 'feed';
    if (store.rail === 'contacts') return 'contacts';
    if (store.rail === 'todo') return 'todo';
    const desc = getFolder(store.folder);
    return desc?.viewType || 'feed';
  }

  function getVisiblePosts(store, folderId, options = {}) {
    if (!store) return [];
    const targetId = folderId || store.folder;
    const ignoreUiFilters = Boolean(options.ignoreUiFilters);

    let list = [];
    let desc = null;

    if (targetId === 'todo') {
      const ids = store.getFolderFeedIds('todo');
      list = ids
        .map((id) => store.postsById.get(id))
        .filter((p) => p && !store.deletedIds.has(p.id) && store.flaggedIds.has(p.id));
    } else {
      desc = getFolder(targetId);
      if (!desc || desc.viewType !== 'feed' || desc.isOverlay) return [];

      if (desc.feedKind && typeof store.getFeedPosts === 'function') {
        list = store.getFeedPosts(desc.feedKind);
        if (!ignoreUiFilters && store.topicScope?.known) {
          list = list.filter((p) => !store.topicScope.known.has(p.id));
        }
      } else {
        let ids = store.getFolderFeedIds(desc.id);
        if (!ignoreUiFilters && store.topicScope?.known) {
          ids = ids.filter((id) => !store.topicScope.known.has(id));
        }
        list = ids.map((id) => store.postsById.get(id)).filter(Boolean);
      }

      if (desc.includeDeleted) {
        if (typeof desc.predicate === 'function') {
          list = list.filter((p) => desc.predicate(p, store));
        }
      } else {
        list = list.filter((p) => !store.deletedIds.has(p.id));
        if (typeof desc.predicate === 'function') {
          list = list.filter((p) => desc.predicate(p, store));
        }
      }
    }

    if (ignoreUiFilters) return list;

    if (store.authorScope) {
      list = list.filter((p) => p.author?.username === store.authorScope);
    }

    if (store.unreadOnly || store.filterMode === 'unread' || (desc?.showInboxTabs && store.inboxTab === 'other')) {
      list = list.filter((p) => !store.readIds.has(p.id));
    } else if (store.filterMode === 'media') {
      list = list.filter((p) => hasAttachments(p));
    }

    const q = String(store.searchQuery || '').trim().toLowerCase();
    if (q) {
      list = list.filter((p) =>
        `${p.author?.username || ''} ${p.content?.topicTag || ''} ${p.content?.text || ''}`
          .toLowerCase()
          .includes(q)
      );
    }

    if (store.sortOrder === 'likes') {
      list = [...list].sort((a, b) => (b.metrics?.likes || b.likeCount || 0) - (a.metrics?.likes || a.likeCount || 0));
    } else if (store.sortOrder === 'replies') {
      list = [...list].sort((a, b) => (b.metrics?.replies || 0) - (a.metrics?.replies || 0));
    }

    return list;
  }

  TCO.Nav = {
    RAIL_ITEMS,
    FOLDER_SECTIONS,
    getFolder,
    getRail,
    getAllFolders,
    getFolderLabel,
    getActiveViewId,
    getVisiblePosts
  };
})();
