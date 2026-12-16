(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  function setHtml(el, html) {
    if (!el || el.__tcoHtml === html) return false;
    el.__tcoHtml = html;
    el.innerHTML = html;
    return true;
  }

  function createKeyedNode(key, html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '').trim();
    const node = tpl.content.firstElementChild;
    if (node) {
      node.dataset.tcoKey = key;
      node.__tcoHtml = html;
    }
    return node;
  }

  function patchKeyedChildren(container, items, keyFn, renderHtmlFn) {
    if (!container) return;
    container.__tcoHtml = null;

    const getKey = typeof keyFn === 'function' ? keyFn : (it) => it?.key;
    const getHtml = typeof renderHtmlFn === 'function' ? renderHtmlFn : (it) => it?.html;

    const pool = new Map();
    for (const child of Array.from(container.children)) {
      const k = child.dataset?.tcoKey;
      if (k && !pool.has(k)) pool.set(k, child);
      else child.remove();
    }

    let cursor = container.firstElementChild;
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const key = String(getKey(item, i) ?? i);
      const html = String(getHtml(item, i) ?? '');
      let node = pool.get(key);
      if (node) {
        pool.delete(key);
        if (node.__tcoHtml !== html) {
          const updated = createKeyedNode(key, html);
          if (!updated) continue;
          node.replaceWith(updated);
          if (cursor === node) cursor = updated;
          node = updated;
        }
      } else {
        node = createKeyedNode(key, html);
        if (!node) continue;
      }

      if (node === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        container.insertBefore(node, cursor);
      }
    }

    for (const stale of pool.values()) stale.remove();
  }

  function preserveScroll(el, mutateFn) {
    if (!el) return typeof mutateFn === 'function' ? mutateFn(el) : undefined;
    const top = el.scrollTop;
    const left = el.scrollLeft;
    const result = typeof mutateFn === 'function' ? mutateFn(el) : undefined;
    if (document.contains(el)) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    return result;
  }

  TCO.Dom = {
    setHtml,
    patchKeyedChildren,
    preserveScroll
  };
})();
