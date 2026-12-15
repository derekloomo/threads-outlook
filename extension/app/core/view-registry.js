(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  const modules = new Map();

  // Standard ViewModule shape:
  // {
  //   id: string,
  //   ingest?(snap, ctx): void,
  //   getStatusSummary?(ctx): { items: number, unread: number, updating?: boolean },
  //   renderList(ctx, el): void,
  //   renderReading(ctx, el): void,
  //   actions: { [act: string]: (ctx, el, e) => void },
  //   onKeydown?(e, ctx): boolean | void,
  //   onLeave?(ctx): void
  // }

  function register(mod) {
    if (!mod || typeof mod.id !== 'string' || !mod.id) {
      throw new Error('TCO.ViewRegistry.register requires a module with a non-empty string id');
    }
    modules.set(mod.id, mod);
    return mod;
  }

  function get(id) {
    return modules.get(id) || null;
  }

  function all() {
    return Array.from(modules.values());
  }

  function findActionOwner(act, preferredViewId) {
    if (!act) return null;
    if (preferredViewId) {
      const preferred = modules.get(preferredViewId);
      if (preferred?.actions && typeof preferred.actions[act] === 'function') {
        return { id: preferred.id, view: preferred, handler: preferred.actions[act] };
      }
    }
    for (const mod of modules.values()) {
      if (mod?.actions && typeof mod.actions[act] === 'function') {
        return { id: mod.id, view: mod, handler: mod.actions[act] };
      }
    }
    return null;
  }

  function findActionHandler(act, preferredViewId) {
    const owner = findActionOwner(act, preferredViewId);
    return owner ? owner.handler : null;
  }

  TCO.ViewRegistry = {
    register,
    get,
    all,
    findActionHandler,
    findActionOwner
  };
})();
