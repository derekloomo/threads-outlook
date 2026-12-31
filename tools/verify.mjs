import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const EXTENSION_DIR = ROOT_DIR;
const MANIFEST_JSON_PATH = path.join(EXTENSION_DIR, 'manifest.json');
const RUNTIME_JS_DIRS = ['app', 'popup'];
const NON_EXTENSION_PREFIXES = ['tools/', 'dist/', 'build/', '.git/', '.github/', 'node_modules/'];
const EXTENSION_VERSION_RE = /^\d+(\.\d+){0,3}$/;
const EXTERNAL_URL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const HTML_ASSET_ATTR_RE = /<(?:link|script|img)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(metaUrl));
  const entryPath = path.resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === entryPath.toLowerCase();
  }
  return selfPath === entryPath;
}

function readJsonFile(filePath, label, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing ${label}: ${path.relative(ROOT_DIR, filePath)}`);
    return null;
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    errors.push(`Failed to read ${label}: ${err.message}`);
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${label}: ${err.message}`);
    return null;
  }
}

function isInsideExtension(absPath) {
  const rel = normalizePosix(path.relative(EXTENSION_DIR, absPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return !NON_EXTENSION_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix));
}

function normalizePosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function checkReferencedFile(relPath, sourceLabel, baseDir, checkedFiles, errors) {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    errors.push(`Invalid empty path in ${sourceLabel}`);
    return null;
  }

  const cleanRel = relPath.trim();
  const absPath = path.resolve(baseDir, cleanRel);
  if (!isInsideExtension(absPath)) {
    errors.push(`Path escapes extension root in ${sourceLabel}: ${cleanRel}`);
    return null;
  }

  const extRel = normalizePosix(path.relative(EXTENSION_DIR, absPath));
  if (!fs.existsSync(absPath)) {
    errors.push(`Missing file referenced by ${sourceLabel}: ${extRel}`);
    return null;
  }

  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch (err) {
    errors.push(`Unable to stat ${extRel} (from ${sourceLabel}): ${err.message}`);
    return null;
  }

  if (!stat.isFile()) {
    errors.push(`Expected a file for ${sourceLabel}, found non-file: ${extRel}`);
    return null;
  }

  if (stat.size === 0) {
    errors.push(`Referenced file is empty (${sourceLabel}): ${extRel}`);
  }

  checkedFiles.add(extRel);
  return absPath;
}

function collectJsFiles(dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.js')) {
      out.push(fullPath);
    }
  }
  return out;
}

function validateIconMap(iconValue, sourceLabel, checkedFiles, errors) {
  if (typeof iconValue === 'string') {
    checkReferencedFile(iconValue, sourceLabel, EXTENSION_DIR, checkedFiles, errors);
    return;
  }

  if (iconValue && typeof iconValue === 'object' && !Array.isArray(iconValue)) {
    const entries = Object.entries(iconValue);
    if (entries.length === 0) {
      errors.push(`${sourceLabel} must not be empty`);
      return;
    }
    for (const [size, iconPath] of entries) {
      checkReferencedFile(iconPath, `${sourceLabel}["${size}"]`, EXTENSION_DIR, checkedFiles, errors);
    }
    return;
  }

  errors.push(`${sourceLabel} must be a file path string or size-to-path object`);
}

function validatePopupHtml(popupAbsPath, checkedFiles, errors) {
  let html;
  try {
    html = fs.readFileSync(popupAbsPath, 'utf8');
  } catch (err) {
    errors.push(`Failed to read popup HTML: ${err.message}`);
    return;
  }

  const popupDir = path.dirname(popupAbsPath);
  const popupRel = normalizePosix(path.relative(EXTENSION_DIR, popupAbsPath));
  const referencedLocalAssets = new Set();

  HTML_ASSET_ATTR_RE.lastIndex = 0;
  let match;
  while ((match = HTML_ASSET_ATTR_RE.exec(html)) !== null) {
    const rawRef = match[1].trim();
    if (!rawRef || EXTERNAL_URL_RE.test(rawRef)) {
      continue;
    }
    const assetPath = rawRef.split(/[?#]/)[0];
    if (!assetPath) {
      continue;
    }
    referencedLocalAssets.add(path.basename(assetPath));
    checkReferencedFile(assetPath, `${popupRel} reference "${rawRef}"`, popupDir, checkedFiles, errors);
  }

  for (const requiredAsset of ['popup.css', 'popup.js']) {
    if (!referencedLocalAssets.has(requiredAsset)) {
      errors.push(`${popupRel} must reference ${requiredAsset}`);
    }
    checkReferencedFile(requiredAsset, `${popupRel} required asset`, popupDir, checkedFiles, errors);
  }
}

function extractAssignedLiteral(absPath, anchorRe, openChar, closeChar, label, errors) {
  let code;
  try {
    code = fs.readFileSync(absPath, 'utf8');
  } catch (err) {
    errors.push(`Failed to read ${label}: ${err.message}`);
    return null;
  }

  const m = anchorRe.exec(code);
  if (!m) {
    errors.push(`Missing ${label} declaration in ${normalizePosix(path.relative(ROOT_DIR, absPath))}`);
    return null;
  }

  let start = m.index + m[0].length;
  while (start < code.length && /\s/.test(code[start])) start++;
  if (code[start] !== openChar) {
    errors.push(`Expected '${openChar}' for ${label} in ${normalizePosix(path.relative(ROOT_DIR, absPath))}`);
    return null;
  }

  let depth = 0;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (end === -1) {
    errors.push(`Unterminated ${label} literal in ${normalizePosix(path.relative(ROOT_DIR, absPath))}`);
    return null;
  }

  const literal = code.slice(start, end);
  try {
    return vm.runInNewContext(`(${literal})`, Object.create(null));
  } catch (err) {
    errors.push(`Failed to evaluate ${label} in ${normalizePosix(path.relative(ROOT_DIR, absPath))}: ${err.message}`);
    return null;
  }
}

function checkOrphanAppJs(manifest, errors) {
  const appDir = path.join(EXTENSION_DIR, 'app');
  if (!fs.existsSync(appDir)) return;

  const referenced = new Set();
  if (typeof manifest?.background?.service_worker === 'string') {
    referenced.add(normalizePosix(path.normalize(manifest.background.service_worker.trim())));
  }
  if (Array.isArray(manifest?.content_scripts)) {
    for (const group of manifest.content_scripts) {
      if (!Array.isArray(group?.js)) continue;
      for (const jsPath of group.js) {
        if (typeof jsPath === 'string') {
          referenced.add(normalizePosix(path.normalize(jsPath.trim())));
        }
      }
    }
  }

  const appJsFiles = collectJsFiles(appDir);
  for (const absPath of appJsFiles) {
    const extRel = normalizePosix(path.relative(EXTENSION_DIR, absPath));
    if (!referenced.has(extRel)) {
      errors.push(`Orphan JS file under app/ not referenced in manifest.json: ${extRel}`);
    }
  }
}

function sortedUniqueStrings(arr) {
  return Array.from(new Set(arr.map((v) => String(v)))).sort();
}

function checkConfigAndPatternsParity(manifest, errors) {
  const workerPath = path.join(EXTENSION_DIR, 'app', 'worker.js');
  const configPath = path.join(EXTENSION_DIR, 'app', 'config.js');
  const popupPath = path.join(EXTENSION_DIR, 'popup', 'popup.js');

  const configs = [
    { label: 'app/worker.js', val: extractAssignedLiteral(workerPath, /\bconst\s+DEFAULT_CONFIG\s*=/, '{', '}', 'DEFAULT_CONFIG', errors) },
    { label: 'app/config.js', val: extractAssignedLiteral(configPath, /\bTCO\.DEFAULT_CONFIG\s*=/, '{', '}', 'TCO.DEFAULT_CONFIG', errors) },
    { label: 'popup/popup.js', val: extractAssignedLiteral(popupPath, /\bconst\s+DEFAULT_CONFIG\s*=/, '{', '}', 'DEFAULT_CONFIG', errors) }
  ];

  const validConfigs = configs.filter((c) => c.val && typeof c.val === 'object' && !Array.isArray(c.val));
  if (validConfigs.length === 3) {
    const base = validConfigs[0];
    const baseKeys = Object.keys(base.val).sort();
    for (const other of validConfigs.slice(1)) {
      const otherKeys = Object.keys(other.val).sort();
      const missing = baseKeys.filter((k) => !Object.prototype.hasOwnProperty.call(other.val, k));
      const extra = otherKeys.filter((k) => !Object.prototype.hasOwnProperty.call(base.val, k));
      if (missing.length || extra.length) {
        errors.push(
          `DEFAULT_CONFIG key mismatch between ${base.label} and ${other.label}` +
          (missing.length ? ` (missing: ${missing.join(', ')})` : '') +
          (extra.length ? ` (extra: ${extra.join(', ')})` : '')
        );
      }
      for (const k of baseKeys) {
        if (Object.prototype.hasOwnProperty.call(other.val, k) && base.val[k] !== other.val[k]) {
          errors.push(
            `DEFAULT_CONFIG value mismatch for "${k}": ${base.label}=${JSON.stringify(base.val[k])} vs ${other.label}=${JSON.stringify(other.val[k])}`
          );
        }
      }
    }
  }

  const patternSources = [
    { label: 'app/worker.js THREADS_PATTERNS', val: extractAssignedLiteral(workerPath, /\bconst\s+THREADS_PATTERNS\s*=/, '[', ']', 'THREADS_PATTERNS', errors) },
    { label: 'popup/popup.js THREADS_PATTERNS', val: extractAssignedLiteral(popupPath, /\bconst\s+THREADS_PATTERNS\s*=/, '[', ']', 'THREADS_PATTERNS', errors) }
  ];

  if (Array.isArray(manifest?.host_permissions)) {
    patternSources.push({ label: 'manifest.host_permissions', val: manifest.host_permissions });
  } else {
    errors.push('manifest.json must define "host_permissions" array');
  }

  if (Array.isArray(manifest?.content_scripts)) {
    manifest.content_scripts.forEach((group, idx) => {
      if (Array.isArray(group?.matches)) {
        patternSources.push({ label: `manifest.content_scripts[${idx}].matches`, val: group.matches });
      } else {
        errors.push(`manifest.content_scripts[${idx}].matches must be an array`);
      }
    });
  }

  const validPatterns = patternSources.filter((s) => Array.isArray(s.val));
  if (validPatterns.length > 1) {
    const base = validPatterns[0];
    const baseSet = sortedUniqueStrings(base.val);
    for (const other of validPatterns.slice(1)) {
      const otherSet = sortedUniqueStrings(other.val);
      if (JSON.stringify(baseSet) !== JSON.stringify(otherSet)) {
        errors.push(
          `URL pattern mismatch between ${base.label} (${JSON.stringify(baseSet)}) and ${other.label} (${JSON.stringify(otherSet)})`
        );
      }
    }
  }
}

function makeSandboxNode(tag = 'div') {
  const classes = new Set();
  return {
    tagName: String(tag).toUpperCase(),
    classList: {
      add(...names) { for (const n of names) if (n) classes.add(String(n)); },
      remove(...names) { for (const n of names) classes.delete(String(n)); },
      toggle(name, force) {
        const key = String(name || '');
        if (!key) return false;
        const next = force === undefined ? !classes.has(key) : Boolean(force);
        if (next) classes.add(key);
        else classes.delete(key);
        return next;
      },
      contains(name) { return classes.has(String(name || '')); }
    },
    dataset: {},
    style: {},
    children: [],
    childNodes: [],
    appendChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    getAttribute() { return null; },
    setAttribute() {},
    getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  };
}

function runContentScriptSmokeTest(manifest, errors) {
  const scripts = manifest?.content_scripts?.[1]?.js;
  if (!Array.isArray(scripts) || scripts.length === 0) {
    errors.push('manifest.content_scripts[1].js must be a non-empty array for smoke test');
    return { tco: null, loadedCount: 0 };
  }

  const sandbox = {
    console,
    URL,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify', clipboard: { writeText: async () => {} } },
    MutationObserver: class { observe() {} disconnect() {} },
    document: {
      readyState: 'loading',
      title: 'Threads',
      documentElement: makeSandboxNode('html'),
      head: makeSandboxNode('head'),
      body: makeSandboxNode('body'),
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement: (tag) => {
        const n = makeSandboxNode(tag);
        if (String(tag).toLowerCase() === 'template') {
          n.content = { firstElementChild: makeSandboxNode('div') };
        }
        return n;
      },
      contains() { return false; }
    },
    chrome: {
      runtime: { onMessage: { addListener() {} }, lastError: null },
      storage: {
        sync: { get(_k, cb) { cb?.({}); }, set(_v, cb) { cb?.(); } },
        onChanged: { addListener() {} }
      }
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ position: 'static', overflowY: 'visible', color: '', fontWeight: '400' }),
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  let loadedCount = 0;

  for (const rel of scripts) {
    if (typeof rel !== 'string') continue;
    const fullPath = path.resolve(EXTENSION_DIR, rel.trim());
    if (!fs.existsSync(fullPath)) continue;
    let code;
    try {
      code = fs.readFileSync(fullPath, 'utf8');
    } catch (err) {
      errors.push(`Smoke test failed to read ${rel}: ${err.message}`);
      return { tco: null, loadedCount };
    }
    try {
      vm.runInContext(code, ctx, { filename: rel });
      loadedCount++;
    } catch (err) {
      errors.push(`Content script load smoke test failed at ${rel}: ${err.stack || err.message}`);
      return { tco: null, loadedCount };
    }
  }

  const tco = sandbox.TCO;
  if (!tco || typeof tco !== 'object') {
    errors.push('Smoke test failed: window.TCO namespace was not initialized');
    return { tco: null, loadedCount };
  }

  if (!tco.DEFAULT_CONFIG || typeof tco.DEFAULT_CONFIG !== 'object') {
    errors.push('Smoke test failed: missing TCO.DEFAULT_CONFIG');
  }
  if (!tco.I18N || typeof tco.I18N !== 'object') {
    errors.push('Smoke test failed: missing TCO.I18N');
  }

  const schemaExports = [
    'createStandardBatch',
    'createUserRecord',
    'createPostRecord',
    'withThreadMeta',
    'createTrendingItem',
    'createSuggestedItem',
    'createDmThread',
    'createDmThreadRecord',
    'createDmSharedCard',
    'createDmMessage',
    'createDmMessageRecord'
  ];
  if (!tco.Schema || typeof tco.Schema !== 'object') {
    errors.push('Smoke test failed: missing TCO.Schema');
  } else {
    for (const fnName of schemaExports) {
      if (typeof tco.Schema[fnName] !== 'function') {
        errors.push(`Smoke test failed: missing TCO.Schema.${fnName}`);
      }
    }
  }

  if (!tco.RelayParser || typeof tco.RelayParser.normalizeRelayPayload !== 'function' || typeof tco.RelayParser.normalizeDmPayload !== 'function' || typeof tco.RelayParser.inferFeedKey !== 'function') {
    errors.push('Smoke test failed: missing TCO.RelayParser APIs');
  }
  if (typeof tco.Store?.ingestBatch !== 'function' || typeof tco.Store?.exportStandardJson !== 'function' || typeof tco.Store?.getFeedPosts !== 'function') {
    errors.push('Smoke test failed: missing TCO.Store batch/export/feed APIs');
  }

  if (typeof tco.Extractor?.snapshotPage !== 'function') {
    errors.push('Smoke test failed: missing TCO.Extractor.snapshotPage');
  }
  if (typeof tco.MailboxView !== 'function') {
    errors.push('Smoke test failed: missing TCO.MailboxView');
  }
  if (!tco.Runtime || typeof tco.Runtime !== 'object') {
    errors.push('Smoke test failed: missing TCO.Runtime');
  }

  return { tco, loadedCount, sandbox };
}

function runOfflineFixtureTests(tco, errors, sandbox) {
  if (!tco?.Schema || !tco?.RelayParser || !tco?.Store) {
    errors.push('Offline fixture tests skipped: missing TCO modules');
    return 0;
  }

  const assert = (cond, msg) => {
    if (!cond) errors.push(`Offline fixture failed: ${msg}`);
  };

  const store = new tco.Store({});
  let casesRun = 0;

  // 1. Home feed + embedded quoted post + numeric pk normalization
  casesRun++;
  const homeFixture = {
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '111222333_999',
                    code: 'C_HOME_1',
                    taken_at: 1730000100,
                    user: { pk: '10', username: 'alice', full_name: 'Alice', profile_pic_url: 'https://img/a.jpg' },
                    caption: { text: 'Hello home feed' },
                    like_count: 12,
                    has_liked: false,
                    text_post_app_info: {
                      direct_reply_count: 3,
                      repost_count: 1,
                      share_info: {
                        quoted_post: {
                          pk: '444555666',
                          code: 'C_QUOTE_1',
                          taken_at: 1730000050,
                          user: { pk: '20', username: 'bob', full_name: 'Bob', profile_pic_url: 'https://img/b.jpg' },
                          caption: { text: 'Quoted content' },
                          like_count: 4
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  };
  const homeBatch = tco.RelayParser.normalizeRelayPayload(homeFixture, { friendlyName: 'HomeTimelineQuery' });
  assert(homeBatch.schemaVersion === '1.0', 'homeBatch.schemaVersion must be 1.0');
  assert(homeBatch.feedKey === 'for_you', `expected for_you feedKey, got ${homeBatch.feedKey}`);
  assert(homeBatch.entities.posts.C_HOME_1?.pk === '111222333', 'numeric pk mismatch on C_HOME_1');
  assert(homeBatch.entities.posts.C_HOME_1?.quotedPostId === 'C_QUOTE_1', 'quotedPostId mismatch on C_HOME_1');
  assert(Boolean(homeBatch.entities.posts.C_QUOTE_1), 'quoted post C_QUOTE_1 missing from entities.posts');
  store.ingestBatch(homeBatch);
  assert(store.getFeedPosts('home').some((p) => p.id === 'C_HOME_1'), 'C_HOME_1 missing from store home feed');

  // 2. Following feed isolation
  casesRun++;
  const followingFixture = {
    data: {
      following_feed: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '777888999',
                    code: 'C_FOL_1',
                    taken_at: 1730000200,
                    user: { pk: '30', username: 'carol', full_name: 'Carol' },
                    caption: { text: 'Following only post' },
                    like_count: 5
                  }
                }
              ]
            }
          }
        ]
      }
    }
  };
  const folBatch = tco.RelayParser.normalizeRelayPayload(followingFixture, { friendlyName: 'FollowingFeedQuery' });
  assert(folBatch.feedKey === 'following', `expected following feedKey, got ${folBatch.feedKey}`);
  store.ingestBatch(folBatch);
  assert(store.collections.feedsByKey.following.includes('C_FOL_1'), 'C_FOL_1 missing from feedsByKey.following');
  assert(!store.collections.feedsByKey.for_you.includes('C_FOL_1'), 'C_FOL_1 leaked into feedsByKey.for_you');

  // 3. Permalink reply chain + page_info cursor
  casesRun++;
  const detailFixture = {
    data: {
      containing_thread: {
        thread_items: [
          {
            post: {
              pk: '111222333',
              code: 'C_HOME_1',
              taken_at: 1730000100,
              user: { pk: '10', username: 'alice' },
              caption: { text: 'Hello home feed' }
            }
          }
        ]
      },
      reply_threads_connection: {
        page_info: { end_cursor: 'CURSOR_ABC', has_next_page: true }
      },
      reply_threads: [
        {
          thread_items: [
            {
              post: {
                pk: '999000111',
                code: 'C_REP_1',
                taken_at: 1730000300,
                user: { pk: '40', username: 'dave' },
                caption: { text: 'First reply' }
              }
            }
          ]
        }
      ]
    }
  };
  const detailBatch = tco.RelayParser.normalizeRelayPayload(detailFixture, null, { focalPostId: 'C_HOME_1', detailOnly: true });
  assert(detailBatch.collections.repliesByPostId.C_HOME_1?.includes('C_REP_1'), 'C_REP_1 missing from repliesByPostId');
  assert(detailBatch.collections.replyPageInfoByPostId.C_HOME_1?.endCursor === 'CURSOR_ABC', 'endCursor mismatch');
  assert(detailBatch.collections.replyPageInfoByPostId.C_HOME_1?.hasNextPage === true, 'hasNextPage mismatch');
  store.ingestBatch(detailBatch, { commitFeed: false });
  assert(store.getReplyPageInfo('C_HOME_1')?.endCursor === 'CURSOR_ABC', 'store replyPageInfoByPostId missing CURSOR_ABC');

  // 4. DM inbox + out-of-order messages chronological sorting
  casesRun++;
  const dmFixture = {
    viewer_id: '9001',
    inbox: {
      threads: [
        {
          thread_v2_id: 'T_DM_1',
          thread_title: 'Erin',
          users: [
            { pk: '9001', username: 'me_user' },
            { pk: '9002', username: 'erin', full_name: 'Erin' }
          ],
          items: [
            { item_id: 'M_2', user_id: '9001', text: 'Second msg', timestamp: 1730000500000000 },
            { item_id: 'M_1', user_id: '9002', text: 'First msg', timestamp: 1730000400000000 }
          ]
        }
      ]
    }
  };
  const dmBatch = tco.RelayParser.normalizeDmPayload(dmFixture, { url: 'https://www.threads.com/api/v1/direct_v2/inbox/' });
  assert(Boolean(dmBatch.entities.dmThreads.T_DM_1), 'DM thread T_DM_1 missing');
  assert(dmBatch.collections.dmMessageIdsByThreadId.T_DM_1?.[0] === 'M_1', 'DM messages must be sorted ascending by timestamp');
  assert(dmBatch.entities.dmMessages.M_2?.isSelf === true, 'DM outgoing message isSelf must be true');
  store.ingestBatch(dmBatch);
  assert(store.getDmMessages('T_DM_1').map((m) => m.id).join(',') === 'M_1,M_2', 'store getDmMessages order mismatch');

  // 5. Memory eviction cap (<= 600) preserving selectedId and pending.likes
  casesRun++;
  store.selectedId = 'C_HOME_1';
  store.applyOptimisticLike('C_FOL_1', true, 6, 4500, '6');
  const bulkBatch = tco.Schema.createStandardBatch('bulk-test', 'search');
  const bulkIds = [];
  for (let i = 0; i < 650; i++) {
    const pid = `C_BULK_${i}`;
    bulkIds.push(pid);
    bulkBatch.entities.posts[pid] = tco.Schema.createPostRecord({
      id: pid,
      pk: String(500000 + i),
      username: 'bulk_user',
      timestamp: 1730001000000 + i,
      text: `Bulk ${i}`
    });
  }
  bulkBatch.collections.feedsByKey.search = bulkIds;
  store.ingestBatch(bulkBatch);
  const storedCount = Object.keys(store.entities.posts).length;
  assert(storedCount <= 600, `post eviction cap exceeded: ${storedCount}`);
  assert(Boolean(store.entities.posts.C_HOME_1), 'selectedId C_HOME_1 must survive eviction');
  assert(Boolean(store.entities.posts.C_FOL_1), 'pending.likes post C_FOL_1 must survive eviction');

  // 6. exportStandardJson round-trip
  casesRun++;
  const exported = store.exportStandardJson();
  const roundTripped = JSON.parse(JSON.stringify(exported));
  assert(roundTripped.schemaVersion === '1.0', 'exported schemaVersion must be 1.0');
  assert(Array.isArray(roundTripped.collections?.feedsByKey?.following), 'exported feedsByKey.following missing');
  assert(Boolean(roundTripped.entities?.dmThreads?.T_DM_1), 'exported dmThreads.T_DM_1 missing');

  // 7. Permalink reply_threads + containing_thread extraction bound to targetPostId
  casesRun++;
  const homeCountBefore = (store.collections.feedsByKey.for_you || []).length;
  const folCountBefore = (store.collections.feedsByKey.following || []).length;
  const permalinkFixture = {
    require: [[
      'RelayPrefetchedStreamCache',
      'next',
      [],
      {
        data: {
          containing_thread: {
            thread_items: [
              {
                post: {
                  pk: '888111222',
                  code: 'C_PERM_ROOT',
                  taken_at: 1730002000,
                  user: { pk: '50', username: 'root_op' },
                  caption: { text: 'Root permalink post' }
                }
              }
            ]
          },
          reply_threads: [
            {
              thread_items: [
                {
                  post: {
                    pk: '888111223',
                    code: 'C_PERM_R1',
                    taken_at: 1730002010,
                    user: { pk: '51', username: 'replier1' },
                    caption: { text: 'First permalink reply' }
                  }
                }
              ]
            },
            {
              thread_items: [
                {
                  post: {
                    pk: '888111224',
                    code: 'C_PERM_R2',
                    taken_at: 1730002020,
                    user: { pk: '52', username: 'replier2' },
                    caption: { text: 'Second permalink reply' }
                  }
                }
              ]
            }
          ]
        }
      }
    ]]
  };
  const permBatch = tco.RelayParser.normalizeRelayPayload(permalinkFixture, {
    source: 'permalink_sjs',
    targetPostId: 'C_PERM_ROOT',
    targetPostPk: '888111222'
  });
  assert(Object.keys(permBatch.collections.feedsByKey || {}).length === 0, 'permalink batch must not populate feedsByKey');
  store.ingestBatch(permBatch);
  const permReplies = store.getReplies('C_PERM_ROOT');
  assert(permReplies.length >= 2, `expected >= 2 replies for C_PERM_ROOT, got ${permReplies.length}`);
  assert(permReplies.some((r) => r.id === 'C_PERM_R1') && permReplies.some((r) => r.id === 'C_PERM_R2'), 'permalink reply IDs missing');
  assert(!permReplies.some((r) => r.id === 'C_PERM_ROOT'), 'root post leaked into repliesByPostId');
  assert((store.collections.feedsByKey.for_you || []).length === homeCountBefore, 'permalink ingest mutated feedsByKey.for_you');
  assert((store.collections.feedsByKey.following || []).length === folCountBefore, 'permalink ingest mutated feedsByKey.following');

  // 8. Split preloader BarcelonaPostPageDownwardQuery edges[].node.media without thread_items/reply_threads
  casesRun++;
  const homeCountBefore8 = (store.collections.feedsByKey.for_you || []).length;
  const folCountBefore8 = (store.collections.feedsByKey.following || []).length;
  const downwardFixture = {
    data: {
      direct_replies: {
        page_info: { end_cursor: 'DOWN_CUR_1', has_next_page: true },
        edges: [
          {
            node: {
              media: {
                pk: '9991',
                code: 'C_DOWN_1',
                taken_at: '1730003010',
                user: { pk: '60', username: 'alice' },
                caption: { text: 'OP follow-up reply' }
              }
            }
          },
          {
            node: {
              media: {
                pk: '9992',
                code: 'C_DOWN_2',
                taken_at: 1730003020,
                user: { pk: '61', username: 'frank' },
                caption: { text: 'Direct edge media reply' }
              }
            }
          }
        ]
      }
    }
  };
  const downwardBatch = tco.RelayParser.normalizeRelayPayload(
    downwardFixture,
    { source: 'permalink_sjs', targetPostId: 'ROOT123' },
    { opAuthor: 'alice' }
  );
  assert(Object.keys(downwardBatch.collections.feedsByKey || {}).length === 0, 'downward split-preloader batch must not populate feedsByKey');
  store.ingestBatch(downwardBatch);
  const downReplies = store.getReplies('ROOT123');
  const r1 = downReplies.find((r) => r.id === 'C_DOWN_1');
  const r2 = downReplies.find((r) => r.id === 'C_DOWN_2');
  assert(Boolean(r1) && Boolean(r2), `expected C_DOWN_1 and C_DOWN_2 replies, got ${downReplies.map((r) => r.id).join(',')}`);
  assert(r1?.thread?.isOp === true, 'C_DOWN_1 from alice must be marked isOp=true via opts.opAuthor');
  assert(r2?.thread?.isOp === false, 'C_DOWN_2 from frank must be marked isOp=false');
  assert(store.getReplyPageInfo('ROOT123')?.endCursor === 'DOWN_CUR_1', 'missing DOWN_CUR_1 reply cursor');
  assert(store.getReplyPageInfo('ROOT123')?.hasNextPage === true, 'expected hasNextPage=true for ROOT123');
  assert((store.collections.feedsByKey.for_you || []).length === homeCountBefore8, 'downward ingest mutated feedsByKey.for_you');
  assert((store.collections.feedsByKey.following || []).length === folCountBefore8, 'downward ingest mutated feedsByKey.following');

  // 9. Cursor pagination regression: top-level direct_replies page_info must not be overwritten by nested child page_info, and cursor batch 2 appends cleanly without duplicates
  casesRun++;
  const cursorPage1Fixture = {
    data: {
      direct_replies: {
        page_info: { end_cursor: 'CUR_1', has_next_page: true },
        edges: [
          {
            node: {
              media: {
                pk: '99101',
                code: 'C_PG1_R1',
                taken_at: 1730004010,
                user: { pk: '70', username: 'grace' },
                caption: { text: 'Page 1 reply' }
              },
              direct_replies: {
                page_info: { end_cursor: null, has_next_page: false },
                edges: []
              },
              page_info: { end_cursor: null, has_next_page: false }
            }
          }
        ]
      }
    }
  };
  const page1Batch = tco.RelayParser.normalizeRelayPayload(
    cursorPage1Fixture,
    { source: 'permalink_sjs', targetPostId: 'CUR_ROOT' },
    { opAuthor: 'alice' }
  );
  store.ingestBatch(page1Batch, { commitFeed: false, append: true });
  assert(store.getReplyPageInfo('CUR_ROOT')?.endCursor === 'CUR_1', 'top-level CUR_1 cursor was overwritten by nested page_info');
  assert(store.getReplyPageInfo('CUR_ROOT')?.hasNextPage === true, 'expected hasNextPage=true for CUR_ROOT after page 1');
  assert(store.getReplies('CUR_ROOT').some((r) => r.id === 'C_PG1_R1'), 'C_PG1_R1 missing after page 1 ingest');

  const cursorPage2Fixture = {
    data: {
      direct_replies: {
        page_info: { end_cursor: null, has_next_page: false },
        edges: [
          {
            node: {
              media: {
                pk: '99101',
                code: 'C_PG1_R1',
                taken_at: 1730004010,
                user: { pk: '70', username: 'grace' },
                caption: { text: 'Page 1 reply' }
              }
            }
          },
          {
            node: {
              media: {
                pk: '99102',
                code: 'C_PG2_R2',
                taken_at: 1730004020,
                user: { pk: '71', username: 'henry' },
                caption: { text: 'Page 2 reply' }
              }
            }
          }
        ]
      }
    }
  };
  const page2Batch = tco.RelayParser.normalizeRelayPayload(
    cursorPage2Fixture,
    { source: 'permalink_sjs', targetPostId: 'CUR_ROOT' },
    { opAuthor: 'alice' }
  );
  store.ingestBatch(page2Batch, { commitFeed: false, append: true });
  const mergedCursorReplies = store.getReplies('CUR_ROOT');
  const mergedCursorIds = mergedCursorReplies.map((r) => r.id);
  assert(
    mergedCursorIds.length === 2 && mergedCursorIds.includes('C_PG1_R1') && mergedCursorIds.includes('C_PG2_R2'),
    `expected exactly C_PG1_R1 and C_PG2_R2 after page 2, got ${mergedCursorIds.join(',')}`
  );
  assert(store.getReplyPageInfo('CUR_ROOT')?.hasNextPage === false, 'expected hasNextPage=false after page 2');

  // 10. Multi-tag feed bucket isolation + setActiveFeedKey switching (For You / Liked / Saved / Following)
  casesRun++;
  const isoStore = new tco.Store(tco.DEFAULT_CONFIG);
  let feedNotifs = 0;
  isoStore.subscribe('feed', () => { feedNotifs++; });

  const makeFeedPayload = (code, pk, text) => ({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk,
                    code,
                    taken_at: 1730005000,
                    user: { pk: '80', username: 'iso_author' },
                    caption: { text }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  });

  const fyBatch = tco.RelayParser.normalizeRelayPayload(
    makeFeedPayload('C_ISO_FY_1', '88001', 'For you post'),
    { friendlyName: 'HomeTimelineQuery' }
  );
  const lkBatch = tco.RelayParser.normalizeRelayPayload(
    makeFeedPayload('C_ISO_LK_1', '88002', 'Liked post'),
    { friendlyName: 'BarcelonaProfileLikedTimelineQuery' }
  );
  const svBatch = tco.RelayParser.normalizeRelayPayload(
    makeFeedPayload('C_ISO_SV_1', '88003', 'Saved post'),
    { friendlyName: 'SavedTimelineQuery' }
  );
  assert(fyBatch.feedKey === 'for_you', `expected fyBatch.feedKey=for_you, got ${fyBatch.feedKey}`);
  assert(lkBatch.feedKey === 'liked', `expected lkBatch.feedKey=liked (not profile), got ${lkBatch.feedKey}`);
  assert(svBatch.feedKey === 'saved', `expected svBatch.feedKey=saved, got ${svBatch.feedKey}`);

  const genericLikedBatch = tco.RelayParser.normalizeRelayPayload(
    makeFeedPayload('C_ISO_LK_2', '88004', 'Generic liked'),
    { friendlyName: 'TimelineQuery' },
    { pathname: '/liked' }
  );
  const genericSavedBatch = tco.RelayParser.normalizeRelayPayload(
    makeFeedPayload('C_ISO_SV_2', '88005', 'Generic saved'),
    { friendlyName: 'TimelineQuery' },
    { pathname: '/saved' }
  );
  assert(genericLikedBatch.feedKey === 'liked', `generic TimelineQuery on /liked inferred ${genericLikedBatch.feedKey}`);
  assert(genericSavedBatch.feedKey === 'other', `generic TimelineQuery on /saved must not infer saved, got ${genericSavedBatch.feedKey}`);

  const nestedSavedPayload = {
    require: [[['BarcelonaSavedPageViewerQuery', { data: { viewer: { saved_posts: { edges: [{ node: makeFeedPayload('C_ISO_SV_3', '88006', 'Nested saved').data.media }] } } } }]]]
  };
  assert(tco.RelayParser.hasSavedPayloadKeys(nestedSavedPayload) === true, 'expected nested BarcelonaSaved/saved_posts payload to pass hasSavedPayloadKeys');
  const nestedSavedBatch = tco.RelayParser.normalizeRelayPayload(nestedSavedPayload, null, { pathname: '/saved' });
  assert(nestedSavedBatch.feedKey === 'saved', `nested saved payload expected feedKey=saved, got ${nestedSavedBatch.feedKey}`);

  isoStore.ingestBatch(fyBatch);
  isoStore.ingestBatch(lkBatch);
  isoStore.ingestBatch(svBatch);

  isoStore.setActiveFeedKey('for_you');
  isoStore.selectedId = 'C_ISO_FY_1';
  assert(
    JSON.stringify(isoStore.getFeedPosts(isoStore.getActiveFeedKey()).map((p) => p.id)) === '["C_ISO_FY_1"]',
    'for_you bucket must contain only C_ISO_FY_1'
  );

  const notifsBeforeSwitch = feedNotifs;
  isoStore.setActiveFeedKey('liked');
  assert(feedNotifs > notifsBeforeSwitch, 'setActiveFeedKey must emit feed slice notification');
  assert(isoStore.ui.selectedId === null, 'switching to liked must clear stale selectedId from for_you');
  assert(
    JSON.stringify(isoStore.getFeedPosts(isoStore.getActiveFeedKey()).map((p) => p.id)) === '["C_ISO_LK_1"]',
    'liked bucket must contain only C_ISO_LK_1'
  );

  isoStore.setActiveFeedKey('saved');
  assert(
    JSON.stringify(isoStore.getFeedPosts(isoStore.getActiveFeedKey()).map((p) => p.id)) === '["C_ISO_SV_1"]',
    'saved bucket must contain only C_ISO_SV_1'
  );

  isoStore.setActiveFeedKey('following');
  assert(
    isoStore.getFeedPosts(isoStore.getActiveFeedKey()).length === 0,
    'unloaded following bucket must stay empty without falling back to previous tab'
  );

  isoStore.setActiveFeedKey('for_you');
  assert(
    JSON.stringify(isoStore.getFeedPosts(isoStore.getActiveFeedKey()).map((p) => p.id)) === '["C_ISO_FY_1"]',
    'switching back to for_you must restore only C_ISO_FY_1'
  );

  // 11. Slide DM schema (get_slide_mailbox_for_iris_subscription, SlideThread, THViewer1To1Thread, THMessagingUser, SlideMessage, TH1To1Message)
  casesRun++;
  const slideStore = new tco.Store(tco.DEFAULT_CONFIG);
  const slideDmFixture = {
    data: {
      get_slide_mailbox_for_iris_subscription: {
        id: 'FB_VIEWER_100',
        threads_by_folder: {
          edges: [
            {
              node: {
                __typename: 'SlideThread',
                id: 'SLIDE_TH_901',
                as_micg_interface: {
                  __typename: 'THViewer1To1Thread',
                  __isTHMessagingViewerThread: 'THViewer1To1Thread',
                  id: 'SLIDE_TH_901',
                  is_unread: true,
                  timestamp_ms: 1730006000000,
                  snippet: 'Hey, did you see the deck?',
                  participants: {
                    nodes: [
                      {
                        __typename: 'THMessagingUser',
                        id: 'FB_VIEWER_100',
                        igid: 'IG_VIEWER_100',
                        username: 'me_slide',
                        name: 'Me Slide',
                        profile_pic_uri: 'https://img/me.jpg'
                      },
                      {
                        __typename: 'THMessagingUser',
                        id: 'FB_PARTNER_200',
                        igid: 'IG_PARTNER_200',
                        username: 'zoe_design',
                        name: 'Zoe Lin',
                        profile_pic_uri: 'https://img/zoe.jpg'
                      }
                    ]
                  }
                },
                messages: {
                  edges: [
                    {
                      node: {
                        __typename: 'SlideMessage',
                        id: 'SLIDE_M_2',
                        as_micg_interface: {
                          __typename: 'TH1To1Message',
                          message_id: 'SLIDE_M_2',
                          sender_fbid: 'FB_PARTNER_200',
                          timestamp_ms: 1730005950000,
                          content: { text: 'Hey, did you see the deck?' }
                        }
                      }
                    },
                    {
                      node: {
                        __typename: 'SlideMessage',
                        id: 'SLIDE_M_1',
                        as_micg_interface: {
                          __typename: 'TH1To1Message',
                          message_id: 'SLIDE_M_1',
                          sender_fbid: 'FB_VIEWER_100',
                          timestamp_ms: 1730005900000,
                          content: { text: 'Sent you the draft' }
                        }
                      }
                    },
                    {
                      node: {
                        __typename: 'SlideMessage',
                        id: 'SLIDE_M_3',
                        as_micg_interface: {
                          __typename: 'TH1To1Message',
                          message_id: 'SLIDE_M_3',
                          sender_fbid: 'FB_PARTNER_200',
                          timestamp_ms: 1730006000000,
                          content: { __typename: 'UnknownSlideCard', custom_blob: { ok: true } }
                        }
                      }
                    }
                  ]
                }
              }
            }
          ]
        }
      }
    }
  };
  const slideBatch = tco.RelayParser.normalizeDmPayload(slideDmFixture);
  assert(Boolean(slideBatch.entities.dmThreads.SLIDE_TH_901), 'Slide thread SLIDE_TH_901 missing from normalizeDmPayload');
  slideStore.ingestBatch(slideBatch, { commitFeed: false });
  const slideThreads = slideStore.getDmThreads();
  const sThread = slideThreads.find((t) => t.id === 'SLIDE_TH_901');
  assert(Boolean(sThread), 'SLIDE_TH_901 missing from slideStore.getDmThreads()');
  assert(sThread.name === 'Zoe Lin', `expected partner name Zoe Lin, got ${sThread.name}`);
  assert(sThread.partnerUsername === 'zoe_design', `expected partnerUsername zoe_design, got ${sThread.partnerUsername}`);
  assert(sThread.avatarUrl === 'https://img/zoe.jpg', `expected avatarUrl https://img/zoe.jpg, got ${sThread.avatarUrl}`);
  assert(sThread.unread === true, 'expected SLIDE_TH_901 unread === true');
  assert(sThread.preview === 'Hey, did you see the deck?', `unexpected preview: ${sThread.preview}`);
  const slideMsgs = slideStore.getDmMessages('SLIDE_TH_901');
  assert(
    slideMsgs.map((m) => m.id).join(',') === 'SLIDE_M_1,SLIDE_M_2,SLIDE_M_3',
    `expected chronological Slide messages SLIDE_M_1,SLIDE_M_2,SLIDE_M_3, got ${slideMsgs.map((m) => m.id).join(',')}`
  );
  assert(slideMsgs[0].isSelf === true, 'SLIDE_M_1 from viewer FBID must be isSelf=true');
  assert(slideMsgs[1].isSelf === false, 'SLIDE_M_2 from partner FBID must be isSelf=false');
  assert(slideMsgs[2].text === '[Attachment]', `expected [Attachment] fallback placeholder, got ${slideMsgs[2].text}`);

  // 12. Zero-reload navigateFeed static guard + offline node:vm SPA dropdown simulation test
  casesRun++;
  const feedAdapterSrc = fs.readFileSync(path.resolve(EXTENSION_DIR, 'app/extractors/feed-adapter.js'), 'utf8');
  const navStart = feedAdapterSrc.indexOf('async function navigateFeed(');
  const navEnd = feedAdapterSrc.indexOf('function navigateHome(', navStart);
  assert(navStart !== -1 && navEnd !== -1, 'navigateFeed/navigateHome markers missing in feed-adapter.js');
  const navBody = feedAdapterSrc.slice(navStart, navEnd);
  assert(!/location\.href/.test(navBody), 'navigateFeed must NEVER use location.href full-page reload');
  assert(!/['"]Escape['"]/.test(navBody), 'navigateFeed must NEVER dispatch synthetic Escape events');

  let triggerClicked = false;
  let menuItemClicked = false;
  let menuMounted = false;
  const makeMockDomEl = (opts = {}) => {
    const attrs = { ...(opts.attrs || {}) };
    return {
      tagName: String(opts.tagName || 'DIV').toUpperCase(),
      innerText: opts.text || '',
      textContent: opts.text || '',
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      setAttribute(k, v) { attrs[k] = String(v); },
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll: opts.querySelectorAll || (() => []),
      getBoundingClientRect() { return opts.rect || { top: 10, left: 10, right: 110, bottom: 40, width: 100, height: 30 }; },
      click: opts.onClick || (() => {})
    };
  };
  const likedMenuItemEl = makeMockDomEl({
    tagName: 'DIV',
    text: 'Liked',
    attrs: { role: 'menuitem' },
    onClick() { menuItemClicked = true; }
  });
  const menuBoxEl = makeMockDomEl({
    tagName: 'DIV',
    attrs: { role: 'menu' },
    querySelectorAll(sel) {
      return sel.includes('menuitem') ? [likedMenuItemEl] : [];
    }
  });
  let triggerBtnEl;
  triggerBtnEl = makeMockDomEl({
    tagName: 'BUTTON',
    text: 'For you',
    attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    onClick() {
      triggerClicked = true;
      triggerBtnEl.setAttribute('aria-expanded', 'true');
      menuMounted = true;
    }
  });
  const simSandbox = {
    console,
    URL,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify' },
    scrollX: 0,
    scrollY: 0,
    scrollTo() {},
    setTimeout: (fn) => { try { fn?.(); } catch (_) {} return 0; },
    clearTimeout() {},
    requestAnimationFrame() { return 0; },
    document: {
      activeElement: null,
      body: makeMockDomEl({ tagName: 'BODY' }),
      documentElement: makeMockDomEl({ tagName: 'HTML' }),
      contains() { return true; },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (sel.includes('button, [role="button"]')) return [triggerBtnEl];
        if (menuMounted && sel.includes('[role="menu"]')) return [menuBoxEl];
        if (menuMounted && sel.includes('[role="menuitem"]')) return [likedMenuItemEl];
        return [];
      }
    },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  simSandbox.window = simSandbox;
  simSandbox.self = simSandbox;
  simSandbox.globalThis = simSandbox;
  const simCtx = vm.createContext(simSandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/feed-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, simCtx, { filename: rel });
  }
  const vmTco = simCtx.window.TCO;
  const vmStore = new vmTco.Store(vmTco.DEFAULT_CONFIG);
  vmStore.ingestBatch(vmTco.RelayParser.normalizeRelayPayload({
    data: { feedData: { edges: [{ node: { thread_items: [{ post: { pk: '101', code: 'SIM_FY_1', taken_at: 1730007000, user: { pk: '1', username: 'u1' }, caption: { text: 'For You Sim' } } }] } }] } }
  }, { friendlyName: 'HomeTimelineQuery' }));
  vmStore.ingestBatch(vmTco.RelayParser.normalizeRelayPayload({
    data: { feedData: { edges: [{ node: { thread_items: [{ post: { pk: '102', code: 'SIM_LK_1', taken_at: 1730007010, user: { pk: '2', username: 'u2' }, caption: { text: 'Liked Sim' } } }] } }] } }
  }, { friendlyName: 'BarcelonaProfileLikedTimelineQuery' }));
  const navPromise = vmTco.FeedAdapter.navigateFeed('liked');
  assert(navPromise && typeof navPromise.then === 'function', 'navigateFeed must return a Promise');
  assert(vmStore.getActiveFeedKey() === 'liked', `expected activeFeedKey=liked, got ${vmStore.getActiveFeedKey()}`);
  assert(triggerClicked === true, 'expected navigateFeed to click dropdown trigger');
  assert(menuItemClicked === true, 'expected navigateFeed to click dynamic [role="menuitem"] for Liked');
  assert(
    JSON.stringify(vmStore.getFeedPosts('for_you').map((p) => p.id)) === '["SIM_FY_1"]',
    'for_you bucket leaked after navigateFeed simulation'
  );
  assert(
    JSON.stringify(vmStore.getFeedPosts('liked').map((p) => p.id)) === '["SIM_LK_1"]',
    'liked bucket mismatch after navigateFeed simulation'
  );

  // 13. NDJSON multi-line rawText with for(;;); prefix + rapid setActiveFeedKey & ingestBatch isolation
  casesRun++;
  const ndjsonStore = new tco.Store(tco.DEFAULT_CONFIG);
  let ndFeedEvents = 0;
  let ndReadingEvents = 0;
  ndjsonStore.subscribe('feed', () => { ndFeedEvents++; });
  ndjsonStore.subscribe('reading', () => { ndReadingEvents++; });

  const makeChunkObj = (code, pk, text) => ({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk,
                    code,
                    taken_at: 1730008000,
                    user: { pk: '90', username: 'ndjson_user' },
                    caption: { text }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  });

  const ndjsonRawForYou =
    `for (;;); ${JSON.stringify(makeChunkObj('ND_FY_1', '9001', 'NDJSON For You 1'))}\n` +
    `for (;;); ${JSON.stringify(makeChunkObj('ND_FY_2', '9002', 'NDJSON For You 2'))}`;
  const ndjsonRawLiked =
    `for (;;); ${JSON.stringify(makeChunkObj('ND_LK_1', '9003', 'NDJSON Liked 1'))}\n` +
    `${JSON.stringify(makeChunkObj('ND_LK_2', '9004', 'NDJSON Liked 2'))}`;
  const ndjsonRawSaved =
    `for (;;); ${JSON.stringify(makeChunkObj('ND_SV_1', '9005', 'NDJSON Saved 1'))}\n` +
    `${JSON.stringify({ extensions: { is_final: true } })}`;

  const parsedFy = tco.RelayParser.parseTapMessagePayloads({ rawText: ndjsonRawForYou });
  const parsedLk = tco.RelayParser.parseTapMessagePayloads({ rawText: ndjsonRawLiked });
  const parsedSv = tco.RelayParser.parseTapMessagePayloads({ rawText: ndjsonRawSaved });
  assert(parsedFy.length === 2, `expected 2 NDJSON chunks for for_you, got ${parsedFy.length}`);
  assert(parsedLk.length === 2, `expected 2 NDJSON chunks for liked, got ${parsedLk.length}`);
  assert(parsedSv.length === 2, `expected 2 NDJSON chunks for saved, got ${parsedSv.length}`);

  for (const chunk of parsedFy) {
    ndjsonStore.ingestBatch(tco.RelayParser.normalizeRelayPayload(chunk, { friendlyName: 'HomeTimelineQuery' }));
  }
  for (const chunk of parsedLk) {
    ndjsonStore.ingestBatch(tco.RelayParser.normalizeRelayPayload(chunk, { friendlyName: 'BarcelonaProfileLikedTimelineQuery' }));
  }
  for (const chunk of parsedSv) {
    ndjsonStore.ingestBatch(tco.RelayParser.normalizeRelayPayload(chunk, { friendlyName: 'SavedTimelineQuery' }));
  }

  const prevFeedNotif = ndFeedEvents;
  const prevReadNotif = ndReadingEvents;
  ndjsonStore.setActiveFeedKey('for_you');
  const fyOut = ndjsonStore.getFeedPosts(ndjsonStore.getActiveFeedKey()).map((p) => p.id);
  ndjsonStore.setActiveFeedKey('liked');
  const lkOut = ndjsonStore.getFeedPosts(ndjsonStore.getActiveFeedKey()).map((p) => p.id);
  ndjsonStore.setActiveFeedKey('saved');
  const svOut = ndjsonStore.getFeedPosts(ndjsonStore.getActiveFeedKey()).map((p) => p.id);
  ndjsonStore.setActiveFeedKey('for_you');
  const fyOut2 = ndjsonStore.getFeedPosts(ndjsonStore.getActiveFeedKey()).map((p) => p.id);

  assert(JSON.stringify(fyOut) === '["ND_FY_1","ND_FY_2"]', `NDJSON for_you mismatch: ${fyOut.join(',')}`);
  assert(JSON.stringify(lkOut) === '["ND_LK_1","ND_LK_2"]', `NDJSON liked mismatch: ${lkOut.join(',')}`);
  assert(JSON.stringify(svOut) === '["ND_SV_1"]', `NDJSON saved mismatch: ${svOut.join(',')}`);
  assert(JSON.stringify(fyOut2) === '["ND_FY_1","ND_FY_2"]', 'rapid switch back to for_you lost posts');
  assert(ndFeedEvents - prevFeedNotif === 4, `expected 4 feed notifications for 4 switches, got ${ndFeedEvents - prevFeedNotif}`);
  assert(ndReadingEvents - prevReadNotif === 4, `expected 4 reading notifications for 4 switches, got ${ndReadingEvents - prevReadNotif}`);

  // 14. Collapsed-sidebar 0x0 drawer anchor navigation (LikedLiked / SavedSaved)
  casesRun++;
  let likedDrawerClicked = false;
  let savedDrawerClicked = false;
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const makeDrawerAnchor = (href, text, onClick) => ({
    tagName: 'A',
    innerText: text,
    textContent: text,
    getAttribute(k) { return k === 'href' ? href : null; },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return zeroRect; },
    click: onClick
  });
  const likedDrawerEl = makeDrawerAnchor('/liked/', 'LikedLiked', () => { likedDrawerClicked = true; });
  const savedDrawerEl = makeDrawerAnchor('/saved/', 'SavedSaved', () => { savedDrawerClicked = true; });
  const drawerSandbox = {
    console,
    URL,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify' },
    scrollX: 0,
    scrollY: 0,
    scrollTo() {},
    setTimeout: (fn) => { try { fn?.(); } catch (_) {} return 0; },
    clearTimeout() {},
    requestAnimationFrame() { return 0; },
    document: {
      activeElement: null,
      body: { tagName: 'BODY', closest() { return null; } },
      documentElement: { tagName: 'HTML', closest() { return null; } },
      contains() { return true; },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (sel.includes('a[href]')) return [likedDrawerEl, savedDrawerEl];
        return [];
      }
    },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  drawerSandbox.window = drawerSandbox;
  drawerSandbox.self = drawerSandbox;
  drawerSandbox.globalThis = drawerSandbox;
  const drawerCtx = vm.createContext(drawerSandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/feed-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, drawerCtx, { filename: rel });
  }
  const drawerTco = drawerCtx.window.TCO;
  const drawerStore = new drawerTco.Store(drawerTco.DEFAULT_CONFIG);
  drawerTco.FeedAdapter.navigateFeed('liked');
  assert(likedDrawerClicked === true, 'expected navigateFeed("liked") to click 0x0 LikedLiked drawer anchor');
  assert(drawerStore.getActiveFeedKey() === 'liked', `expected activeFeedKey=liked, got ${drawerStore.getActiveFeedKey()}`);
  drawerTco.FeedAdapter.navigateFeed('saved');
  assert(savedDrawerClicked === true, 'expected navigateFeed("saved") to click 0x0 SavedSaved drawer anchor');
  assert(drawerStore.getActiveFeedKey() === 'saved', `expected activeFeedKey=saved, got ${drawerStore.getActiveFeedKey()}`);

  // 15. BarcelonaLikedPageViewerQuery ingestion isolated to feedsByKey.liked
  casesRun++;
  const likedStore = new tco.Store(tco.DEFAULT_CONFIG);
  const baseFyBatch = tco.RelayParser.normalizeRelayPayload({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '71001',
                    code: 'C_FY_BASE_1',
                    taken_at: 1730009000,
                    user: { pk: '95', username: 'fy_user' },
                    caption: { text: 'Base home feed post' }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  }, { friendlyName: 'HomeTimelineQuery' });
  likedStore.ingestBatch(baseFyBatch);

  const likedViewerFixture = {
    data: {
      viewer: {
        liked_posts: {
          edges: [
            {
              node: {
                media: {
                  pk: '71002',
                  code: 'C_LIKED_VIEWER_1',
                  taken_at: 1730009100,
                  user: { pk: '96', username: 'liked_a' },
                  caption: { text: 'Liked viewer post 1' },
                  has_liked: true,
                  like_count: 15
                }
              }
            },
            {
              node: {
                thread_items: [
                  {
                    post: {
                      pk: '71003',
                      code: 'C_LIKED_VIEWER_2',
                      taken_at: 1730009200,
                      user: { pk: '97', username: 'liked_b' },
                      caption: { text: 'Liked viewer post 2' },
                      has_liked: true,
                      like_count: 28
                    }
                  }
                ]
              }
            }
          ]
        }
      }
    }
  };
  const likedViewerBatch = tco.RelayParser.normalizeRelayPayload(
    likedViewerFixture,
    { friendlyName: 'BarcelonaLikedPageViewerQuery' }
  );
  assert(likedViewerBatch.feedKey === 'liked', `expected BarcelonaLikedPageViewerQuery feedKey=liked, got ${likedViewerBatch.feedKey}`);
  likedStore.ingestBatch(likedViewerBatch);
  const likedOut = likedStore.getFeedPosts('liked').map((p) => p.id);
  const fyStill = likedStore.getFeedPosts('for_you').map((p) => p.id);
  assert(
    JSON.stringify(likedOut) === '["C_LIKED_VIEWER_1","C_LIKED_VIEWER_2"]',
    `expected ["C_LIKED_VIEWER_1","C_LIKED_VIEWER_2"] in liked, got ${JSON.stringify(likedOut)}`
  );
  assert(
    JSON.stringify(fyStill) === '["C_FY_BASE_1"]',
    `for_you polluted by BarcelonaLikedPageViewerQuery: ${JSON.stringify(fyStill)}`
  );

  // 16. Boss Key removal + release-vs-dev Beta/DM gating
  casesRun++;
  const shellSrc = fs.readFileSync(path.resolve(EXTENSION_DIR, 'app/views/shell.js'), 'utf8');
  const chromeSrc = fs.readFileSync(path.resolve(EXTENSION_DIR, 'app/views/chrome-view.js'), 'utf8');
  assert(!/_lastEscAt|bossCleared/.test(shellSrc), 'shell.js must not contain Boss Key state or strings');
  assert(!/kBoss|Esc × 2/.test(chromeSrc), 'chrome-view.js must not contain Boss Key shortcut');

  const gateStore = new tco.Store({ enableBetaFeatures: true });
  const navView = new tco.NavView(gateStore);
  const chromeView = new tco.ChromeView();
  const makeHtmlSlot = () => ({ innerHTML: '', classList: { toggle() {} } });

  try {
    tco._forceDevBuild = false;
    assert(tco.isDevBuild() === false, 'expected isDevBuild() === false in release mode');
    assert(tco.isBetaActive({ enableBetaFeatures: true }) === true, 'expected isBetaActive(true) === true in release mode');
    assert(tco.isBetaActive({ enableBetaFeatures: false }) === false, 'expected isBetaActive(false) === false in release mode');

    const relRailEl = makeHtmlSlot();
    const relFolderEl = makeHtmlSlot();
    const relModalSlot = makeHtmlSlot();
    navView.renderRail(relRailEl, gateStore);
    navView.renderFolders(relFolderEl, gateStore);
    chromeView.openHelp(gateStore, relModalSlot);

    assert(relRailEl.innerHTML.includes('data-rail="dm"'), 'release rail must include dm button (Beta opt-in)');
    assert(relFolderEl.innerHTML.includes('data-folder="dm"'), 'release folders must include dm folder (Beta opt-in)');
    assert(relFolderEl.innerHTML.includes('data-folder="drafts"'), 'release folders must include drafts folder when Beta is enabled');
    const relOffStore = new tco.Store({ enableBetaFeatures: false });
    const relOffFolderEl = makeHtmlSlot();
    navView.renderFolders(relOffFolderEl, relOffStore);
    assert(!relOffFolderEl.innerHTML.includes('data-folder="drafts"'), 'release folders must omit drafts folder when Beta is disabled');
    assert(relModalSlot.innerHTML.includes('data-act="toggle-beta"'), 'release Help modal must include toggle-beta');
    assert(!relModalSlot.innerHTML.includes('Esc × 2'), 'Help modal must omit Boss Key shortcut');

    tco._forceDevBuild = true;
    assert(tco.isDevBuild() === true, 'expected isDevBuild() === true in dev mode');
    assert(tco.isBetaActive({ enableBetaFeatures: true }) === true, 'expected isBetaActive(true) === true in dev mode');
    assert(tco.isBetaActive({ enableBetaFeatures: false }) === false, 'expected isBetaActive(false) === false in dev mode');

    const devRailEl = makeHtmlSlot();
    const devFolderEl = makeHtmlSlot();
    const devModalSlot = makeHtmlSlot();
    navView.renderRail(devRailEl, gateStore);
    navView.renderFolders(devFolderEl, gateStore);
    chromeView.openHelp(gateStore, devModalSlot);

    assert(devRailEl.innerHTML.includes('data-rail="dm"'), 'dev rail must include dm button');
    assert(devFolderEl.innerHTML.includes('data-folder="dm"'), 'dev folders must include dm folder');
    assert(devFolderEl.innerHTML.includes('data-folder="drafts"'), 'dev folders must include drafts folder');
    assert(devModalSlot.innerHTML.includes('data-act="toggle-beta"'), 'dev Help modal must include toggle-beta');
  } finally {
    delete tco._forceDevBuild;
  }

  // 17. Repost / Ancestor / Quote parsing + reading navigation history
  casesRun++;
  const repostRaw = {
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    code: 'RP_WRAP_1',
                    pk: '71001',
                    taken_at: 1710000100,
                    user: { username: 'reposter_u' },
                    is_repost: true,
                    text_post_app_info: {
                      share_info: {
                        reposted_post: {
                          code: 'RP_ORIG_1',
                          pk: '71002',
                          taken_at: 1710000050,
                          user: { username: 'orig_u' },
                          caption: { text: 'Original reposted content' }
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  };
  const repostBatch = tco.RelayParser.normalizeRelayPayload(repostRaw, { friendlyName: 'ForYouFeedQuery' });
  assert(
    repostBatch.entities.posts.RP_WRAP_1?.repostedPostId === 'RP_ORIG_1',
    `expected repostedPostId=RP_ORIG_1, got ${repostBatch.entities.posts.RP_WRAP_1?.repostedPostId}`
  );
  assert(
    Boolean(repostBatch.entities.posts.RP_ORIG_1),
    'expected RP_ORIG_1 stored in entities.posts'
  );
  assert(
    JSON.stringify(repostBatch.collections.feedsByKey.for_you) === '["RP_WRAP_1"]',
    `expected only RP_WRAP_1 in feedsByKey.for_you, got ${JSON.stringify(repostBatch.collections.feedsByKey.for_you)}`
  );

  const detailAncRaw = {
    data: {
      containing_thread: {
        thread_items: [
          { post: { code: 'ANC_1', pk: '72001', taken_at: 1710000010, user: { username: 'u1' }, caption: { text: 'Root topic' } } },
          { post: { code: 'ANC_2', pk: '72002', taken_at: 1710000020, user: { username: 'u2' }, caption: { text: 'Parent reply' } } },
          { post: { code: 'FOCAL_1', pk: '72003', taken_at: 1710000030, user: { username: 'u3' }, caption: { text: 'Focal reply' } } }
        ]
      },
      reply_threads: [
        {
          thread_items: [
            { post: { code: 'CHILD_1', pk: '72004', taken_at: 1710000040, user: { username: 'u4' }, caption: { text: 'Child reply' } } }
          ]
        }
      ]
    }
  };
  const detailAncBatch = tco.RelayParser.normalizeRelayPayload(
    detailAncRaw,
    { source: 'permalink_sjs', targetPostId: 'FOCAL_1' },
    { targetPostId: 'FOCAL_1', focalPostId: 'FOCAL_1', isPermalink: true }
  );
  assert(
    JSON.stringify(detailAncBatch.collections.ancestorsByPostId.FOCAL_1) === '["ANC_1","ANC_2"]',
    `expected ancestorsByPostId.FOCAL_1=["ANC_1","ANC_2"], got ${JSON.stringify(detailAncBatch.collections.ancestorsByPostId.FOCAL_1)}`
  );
  assert(
    JSON.stringify(detailAncBatch.collections.repliesByPostId.FOCAL_1) === '["CHILD_1"]',
    `expected repliesByPostId.FOCAL_1=["CHILD_1"] without ancestors, got ${JSON.stringify(detailAncBatch.collections.repliesByPostId.FOCAL_1)}`
  );

  const ctxStore = new tco.Store();
  ctxStore.ingestBatch(repostBatch);
  ctxStore.ingestBatch(detailAncBatch, { commitFeed: false });
  assert(ctxStore.getPost('RP_ORIG_1')?.content?.text === 'Original reposted content', 'expected Store.getPost(RP_ORIG_1) resolved');
  assert(
    JSON.stringify(ctxStore.getAncestors('FOCAL_1').map((a) => a.id)) === '["ANC_1","ANC_2"]',
    'expected Store.getAncestors(FOCAL_1) to preserve [ANC_1, ANC_2]'
  );

  ctxStore.selectedId = 'FOCAL_1';
  assert(ctxStore.pushReadingPost('ANC_2') === true && ctxStore.selectedId === 'ANC_2', 'expected pushReadingPost(ANC_2)');
  assert(ctxStore.pushReadingPost('ANC_1') === true && ctxStore.selectedId === 'ANC_1', 'expected pushReadingPost(ANC_1)');
  assert(JSON.stringify(ctxStore.readingHistory) === '["FOCAL_1","ANC_2"]', 'expected readingHistory stack');
  assert(ctxStore.popReadingPost() === 'ANC_2' && ctxStore.selectedId === 'ANC_2', 'expected popReadingPost -> ANC_2');
  assert(ctxStore.popReadingPost() === 'FOCAL_1' && ctxStore.selectedId === 'FOCAL_1', 'expected popReadingPost -> FOCAL_1');
  ctxStore.clearReadingHistory();
  assert(ctxStore.readingHistory.length === 0, 'expected clearReadingHistory to empty stack');

  // 18. DM pagination page_info extraction, inbox-list exhaustion guard & pure older-messages merge
  casesRun++;
  const dmPageStore = new tco.Store(tco.DEFAULT_CONFIG);
  const slideInboxPayload = {
    data: {
      get_slide_mailbox_for_iris_subscription: {
        id: 'viewer_fbid_1',
        threads_by_folder: {
          edges: [
            {
              node: {
                __typename: 'SlideThread',
                id: 'tid_18',
                as_micg_interface: {
                  __isTHMessagingViewerThread: 'THViewer1To1Thread',
                  id: 'tid_18',
                  participants: {
                    nodes: [
                      {
                        __typename: 'THMessagingUser',
                        as_micg_interface: {
                          id: 'viewer_fbid_1',
                          igid: 'viewer_igid_1',
                          username: 'me_user',
                          name: 'Me'
                        }
                      },
                      {
                        __typename: 'THMessagingUser',
                        as_micg_interface: {
                          id: 'alice_fbid',
                          igid: 'alice_igid',
                          username: 'alice_u',
                          name: 'Alice',
                          profile_pic_uri: 'https://example.com/alice.jpg'
                        }
                      }
                    ]
                  },
                  messages: {
                    page_info: {
                      has_previous_page: false,
                      has_next_page: false,
                      start_cursor: 'CUR_OLDER_1',
                      end_cursor: 'CUR_END_INBOX_1'
                    },
                    edges: [
                      {
                        node: {
                          __typename: 'SlideMessage',
                          message_id: 'dm_18_new_1',
                          timestamp_ms: 1730002000000,
                          sender_fbid: 'alice_fbid',
                          content: { text: 'Message at 2000' }
                        }
                      },
                      {
                        node: {
                          __typename: 'SlideMessage',
                          message_id: 'dm_18_new_2',
                          timestamp_ms: 1730003000000,
                          sender_fbid: 'viewer_fbid_1',
                          is_sent_by_viewer: true,
                          content: { text: 'Message at 3000' }
                        }
                      }
                    ]
                  }
                }
              }
            }
          ]
        }
      }
    }
  };

  const slidePageBatch = tco.RelayParser.normalizeDmPayload(
    slideInboxPayload,
    { friendlyName: 'BarcelonaMessagesThreadListPaginationQuery' }
  );
  const initPageInfo = slidePageBatch.collections?.dmPageInfoByThreadId?.tid_18;
  assert(initPageInfo?.fromInboxList === true, 'expected inbox payload pageInfo.fromInboxList=true');
  assert(initPageInfo?.hasMore === undefined, `inbox payload must NEVER set hasMore=false, got ${initPageInfo?.hasMore}`);
  assert(initPageInfo?.startCursor === 'CUR_OLDER_1', `expected startCursor=CUR_OLDER_1, got ${initPageInfo?.startCursor}`);
  assert(initPageInfo?.endCursor === 'CUR_END_INBOX_1', `expected endCursor=CUR_END_INBOX_1, got ${initPageInfo?.endCursor}`);
  assert(initPageInfo?.oldestTimestampMs === 1730002000000, `expected oldestTimestampMs=1730002000000, got ${initPageInfo?.oldestTimestampMs}`);

  dmPageStore.ingestBatch(slidePageBatch, { commitFeed: false });
  assert(dmPageStore.entities.dmThreads?.tid_18?.name === 'Alice', `expected initial thread name Alice, got ${dmPageStore.entities.dmThreads?.tid_18?.name}`);
  assert(dmPageStore.entities.dmThreads?.tid_18?.avatarUrl === 'https://example.com/alice.jpg', 'expected initial Alice avatarUrl');
  const inboxStorePi = dmPageStore.getDmPageInfo('tid_18');
  assert(inboxStorePi.hasMore === undefined && inboxStorePi.exhausted === false, 'Store must NOT mark inbox thread exhausted');

  const pureOlderPayload = {
    data: {
      thread_messages: {
        page_info: {
          has_previous_page: false,
          start_cursor: 'CUR_START_18',
          end_cursor: 'CUR_END_18'
        },
        edges: [
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'dm_18_old_1',
              timestamp_ms: 1730001000000,
              sender_fbid: 'alice_fbid',
              content: { text: 'Older message at 1000' }
            }
          }
        ]
      }
    }
  };

  const olderPageBatch = tco.RelayParser.normalizeDmPayload(
    pureOlderPayload,
    { friendlyName: 'BarcelonaMessagesOlderQuery', docId: '99999', variables: { thread_id: 'tid_18', before: 'CUR_OLDER_1' } },
    { targetThreadId: 'tid_18', source: 'dm-graphql-older' }
  );
  assert(olderPageBatch.entities.dmThreads?.tid_18 === undefined, 'pure older-messages batch must NOT fabricate a Thread xxxx entity');
  assert(
    JSON.stringify(olderPageBatch.collections?.dmMessageIdsByThreadId?.tid_18) === '["dm_18_old_1"]',
    `expected dm_18_old_1 extracted, got ${JSON.stringify(olderPageBatch.collections?.dmMessageIdsByThreadId?.tid_18)}`
  );
  const olderPi = olderPageBatch.collections?.dmPageInfoByThreadId?.tid_18;
  assert(olderPi?.fromInboxList === false && olderPi?.hasMore === false, 'expected single-thread older batch hasMore=false & fromInboxList=false');
  assert(olderPi?.startCursor === 'CUR_START_18' && olderPi?.endCursor === 'CUR_END_18', 'expected bidirectional cursors preserved');
  assert(olderPi?.oldestTimestampMs === 1730001000000, 'expected pure older batch oldestTimestampMs=1730001000000');

  dmPageStore.ingestBatch(olderPageBatch, { commitFeed: false, preferPrepend: true });
  const mergedDm18 = dmPageStore.getDmMessages('tid_18').map((m) => m.id);
  assert(
    JSON.stringify(mergedDm18) === '["dm_18_old_1","dm_18_new_1","dm_18_new_2"]',
    `expected ascending merged DM order, got ${JSON.stringify(mergedDm18)}`
  );
  assert(dmPageStore.entities.dmThreads?.tid_18?.name === 'Alice', 'pure older batch must preserve existing thread name Alice');
  assert(dmPageStore.entities.dmThreads?.tid_18?.avatarUrl === 'https://example.com/alice.jpg', 'pure older batch must preserve existing avatarUrl');
  const finalDm18Info = dmPageStore.getDmPageInfo('tid_18');
  assert(finalDm18Info.hasMore === false && finalDm18Info.exhausted === true, 'expected Store dmPageInfo exhausted after final single-thread page');
  assert(finalDm18Info.oldestTimestampMs === 1730001000000, `expected Store oldestTimestampMs=1730001000000, got ${finalDm18Info.oldestTimestampMs}`);

  // 19. DM olderMessagesQuery blacklist & response payload cross-validation
  casesRun++;
  const learnSandbox = {
    console,
    URL,
    URLSearchParams,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/messages/t/tid_18/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/messages/t/tid_18/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify' },
    document: {
      querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  learnSandbox.window = learnSandbox;
  learnSandbox.self = learnSandbox;
  learnSandbox.globalThis = learnSandbox;
  const learnCtx = vm.createContext(learnSandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/dm-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, learnCtx, { filename: rel });
  }
  const learnTco = learnCtx.window.TCO;
  const learnFn = learnTco.DmAdapter?._learnDmQueryFromMeta;
  const inspectCacheFn = learnTco.DmAdapter?._inspectPaginationCache;
  assert(typeof learnFn === 'function' && typeof inspectCacheFn === 'function', 'expected _learnDmQueryFromMeta & _inspectPaginationCache on DmAdapter');

  const msgOnlyPayload = [{
    data: {
      thread_messages: {
        edges: [
          { node: { __typename: 'SlideMessage', message_id: 'm19_1', timestamp_ms: 1730001000000 } }
        ]
      }
    }
  }];
  // Blacklisted name must NEVER be learned even if messages exist
  learnFn(
    { friendlyName: 'BarcelonaMessagesThreadListPaginationQuery', docId: '11111', variables: { thread_id: 'tid_18', before: 'C1' }, lsd: 'LSD_1' },
    msgOnlyPayload
  );
  assert(inspectCacheFn().olderMessagesQuery === null, 'blacklisted BarcelonaMessagesThreadListPaginationQuery must not be learned');

  // Payload containing threads_by_folder must NEVER be learned
  learnFn(
    { friendlyName: 'BarcelonaMessagesCustomQuery', docId: '22222', variables: { thread_id: 'tid_18', before: 'C1' } },
    [slideInboxPayload]
  );
  assert(inspectCacheFn().olderMessagesQuery === null, 'payload with threads_by_folder must not be learned');

  // Payload without messages structure must NEVER be learned
  learnFn(
    { friendlyName: 'BarcelonaMessagesCustomQuery', docId: '33333', variables: { thread_id: 'tid_18', before: 'C1' } },
    [{ data: { viewer: { id: '123' } } }]
  );
  assert(inspectCacheFn().olderMessagesQuery === null, 'payload without messages must not be learned');

  // Valid single-thread older-messages query + message payload SHOULD be learned
  learnFn(
    { friendlyName: 'SlideThreadMessagesPaginationQuery', docId: '44444', variables: { thread_id: 'tid_18', before: 'C1' }, lsd: 'LSD_OK' },
    msgOnlyPayload
  );
  const learnedQ = inspectCacheFn().olderMessagesQuery;
  assert(learnedQ?.friendlyName === 'SlideThreadMessagesPaginationQuery', 'expected valid DM message pagination query to be learned');
  assert(learnedQ?.docId === '44444' && learnedQ?.threadIdKey === 'thread_id' && learnedQ?.cursorKey === 'before', 'expected extracted threadIdKey & cursorKey');

  // 20. Initial-load hasMore inference (BarcelonaMessageListContainerQuery), 3-level nested vars & Store merge guard
  casesRun++;
  const makePageInfoResp = (pageInfo) => ({
    data: {
      thread_messages: {
        page_info: pageInfo,
        edges: [
          { node: { __typename: 'SlideMessage', message_id: 'm20_1', timestamp_ms: 1730001000000 } }
        ]
      }
    }
  });

  // 20a: Initial query (no cursor in variables) with has_previous_page=false & has_next_page=true -> hasMore MUST be true (and NOT learned!)
  const b20a = tco.RelayParser.normalizeDmPayload(
    makePageInfoResp({ has_previous_page: false, has_next_page: true, end_cursor: 'c1' }),
    { friendlyName: 'BarcelonaMessageListContainerQuery', docId: '66666', variables: { thread_id: 'tid_20' } },
    { targetThreadId: 'tid_20' }
  );
  assert(
    b20a.collections?.dmPageInfoByThreadId?.tid_20?.hasMore === true,
    `20a expected hasMore=true, got ${b20a.collections?.dmPageInfoByThreadId?.tid_20?.hasMore}`
  );
  const learnedNoCursor = learnFn(
    { friendlyName: 'BarcelonaMessageListContainerQuery', docId: '66666', variables: { thread_id: 'tid_20' } },
    msgOnlyPayload
  );
  assert(learnedNoCursor === false, '20a query without cursorKey or timestampKey must NOT be learned');

  // 20b: Initial query with only has_previous_page=false (no has_next_page) -> hasMore MUST be undefined
  const b20b = tco.RelayParser.normalizeDmPayload(
    makePageInfoResp({ has_previous_page: false, start_cursor: 's1' }),
    { friendlyName: 'BarcelonaMessageListContainerQuery', docId: '66667', variables: { thread_id: 'tid_20' } },
    { targetThreadId: 'tid_20' }
  );
  assert(
    b20b.collections?.dmPageInfoByThreadId?.tid_20?.hasMore === undefined,
    `20b expected hasMore=undefined, got ${b20b.collections?.dmPageInfoByThreadId?.tid_20?.hasMore}`
  );

  // 20c: Initial query with both has_previous_page=false & has_next_page=false -> hasMore === false
  const b20c = tco.RelayParser.normalizeDmPayload(
    makePageInfoResp({ has_previous_page: false, has_next_page: false }),
    { friendlyName: 'BarcelonaMessageListContainerQuery', docId: '66668', variables: { thread_id: 'tid_20' } },
    { targetThreadId: 'tid_20' }
  );
  assert(
    b20c.collections?.dmPageInfoByThreadId?.tid_20?.hasMore === false,
    `20c expected hasMore=false, got ${b20c.collections?.dmPageInfoByThreadId?.tid_20?.hasMore}`
  );

  // 20d: 3-level nested variable learning + backward direction exhaustion
  const nestedVars = { input: { pagination: { thread_id: 'tid_20', messages_before: 'C_NEST_1' } } };
  const learnedNested = learnFn(
    { friendlyName: 'SlideNestedMessagesPaginationQuery', docId: '77777', variables: nestedVars },
    msgOnlyPayload
  );
  assert(learnedNested === true, '20d expected 3-level nested query to be learned');
  const nestedQ = inspectCacheFn().olderMessagesQuery;
  assert(
    JSON.stringify(nestedQ?.threadIdPath) === '["input","pagination","thread_id"]' &&
    JSON.stringify(nestedQ?.cursorPath) === '["input","pagination","messages_before"]',
    `20d expected 3-level paths, got tid=${JSON.stringify(nestedQ?.threadIdPath)} cur=${JSON.stringify(nestedQ?.cursorPath)}`
  );
  const b20d = tco.RelayParser.normalizeDmPayload(
    makePageInfoResp({ has_previous_page: false, has_next_page: true }),
    { friendlyName: 'SlideNestedMessagesPaginationQuery', docId: '77777', variables: nestedVars },
    { targetThreadId: 'tid_20' }
  );
  assert(
    b20d.collections?.dmPageInfoByThreadId?.tid_20?.hasMore === false,
    `20d backward query with has_previous_page=false must resolve hasMore=false, got ${b20d.collections?.dmPageInfoByThreadId?.tid_20?.hasMore}`
  );

  // 20e: Store merge guard: undefined hasMore must not overwrite false, true resets exhausted=false
  const guardStore = new tco.Store(tco.DEFAULT_CONFIG);
  guardStore.commitDmPageInfo('tid_20', { hasMore: false, cursor: 'C1', fromInboxList: false });
  assert(guardStore.getDmPageInfo('tid_20').hasMore === false && guardStore.getDmPageInfo('tid_20').exhausted === true, '20e setup false');
  guardStore.commitDmPageInfo('tid_20', { hasMore: undefined, cursor: 'C2' });
  assert(guardStore.getDmPageInfo('tid_20').hasMore === false && guardStore.getDmPageInfo('tid_20').cursor === 'C2', '20e undefined hasMore must preserve false');
  guardStore.commitDmPageInfo('tid_20', { hasMore: true, fromInboxList: false });
  assert(guardStore.getDmPageInfo('tid_20').hasMore === true && guardStore.getDmPageInfo('tid_20').exhausted === false, '20e true hasMore must reset exhausted=false');

  // 21. DM Part A: threads_by_folder & unrelated empty connection page_info isolation + poll cursor protection
  casesRun++;
  const inboxWithActivePayload = {
    data: {
      threads_by_folder: {
        page_info: { has_previous_page: false, has_next_page: false },
        edges: [
          {
            node: {
              __typename: 'SlideThread',
              id: 'tid_21',
              as_micg_interface: {
                __isTHMessagingViewerThread: 'THViewer1To1Thread',
                id: 'tid_21',
                messages: {
                  page_info: { has_previous_page: false, has_next_page: false, start_cursor: 'INB_1' },
                  edges: []
                }
              }
            }
          }
        ]
      }
    }
  };
  const b21a = tco.RelayParser.normalizeDmPayload(inboxWithActivePayload, null, { activeThreadId: 'tid_21' });
  assert(
    b21a.collections?.dmPageInfoByThreadId?.tid_21?.hasMore !== false,
    `21a threads_by_folder must not set active thread hasMore=false, got ${b21a.collections?.dmPageInfoByThreadId?.tid_21?.hasMore}`
  );

  const emptyParticipantsPayload = {
    data: {
      participants: {
        edges: [],
        page_info: { has_previous_page: false, has_next_page: false }
      }
    }
  };
  const b21b = tco.RelayParser.normalizeDmPayload(emptyParticipantsPayload, null, { activeThreadId: 'tid_21' });
  assert(
    b21b.collections?.dmPageInfoByThreadId?.tid_21 === undefined,
    '21a unrelated empty participants connection must not emit dmPageInfoByThreadId for activeThreadId'
  );

  const sjsInboxBatch = tco.RelayParser.normalizeDmPayload(
    {
      data: {
        threads: [
          {
            __typename: 'SlideThread',
            id: 'tid_21',
            as_micg_interface: {
              __isTHMessagingViewerThread: 'THViewer1To1Thread',
              id: 'tid_21',
              participants: { nodes: [] },
              messages: { page_info: { has_previous_page: false, has_next_page: false } }
            }
          }
        ]
      }
    },
    { source: 'dm-inbox-sjs' }
  );
  assert(sjsInboxBatch.source === 'dm-inbox-sjs', `21b expected batch.source=dm-inbox-sjs, got ${sjsInboxBatch.source}`);
  assert(
    sjsInboxBatch.collections?.dmPageInfoByThreadId?.tid_21?.hasMore === undefined,
    `21b expected dm-inbox-sjs hasMore=undefined, got ${sjsInboxBatch.collections?.dmPageInfoByThreadId?.tid_21?.hasMore}`
  );

  const pollGuardStore = new tco.Store(tco.DEFAULT_CONFIG);
  pollGuardStore.commitDmPageInfo('tid_21', {
    cursor: 'CUR_OLD_21',
    startCursor: 'CUR_OLD_21',
    hasMore: true,
    oldestTimestampMs: 1730001000000,
    fromInboxList: false
  });
  pollGuardStore.commitDmPageInfo(
    'tid_21',
    {
      cursor: 'CUR_NEW_21',
      startCursor: 'CUR_NEW_21',
      hasMore: false,
      oldestTimestampMs: 1730005000000,
      fromInboxList: false
    },
    { source: 'dm-thread-sjs' }
  );
  const kept21 = pollGuardStore.getDmPageInfo('tid_21');
  assert(
    kept21.cursor === 'CUR_OLD_21' &&
    kept21.hasMore === true &&
    kept21.oldestTimestampMs === 1730001000000 &&
    kept21.exhausted === false,
    `21c poll guard failed: ${JSON.stringify(kept21)}`
  );

  // 22. Part B: Post detail URLs with trailing slug / media / encoded CJK characters
  casesRun++;
  const slugCases = [
    {
      path: '/@steven_wang_0871/post/DeYA0-iG2_f/',
      author: 'steven_wang_0871',
      id: 'DeYA0-iG2_f',
      clean: 'https://www.threads.com/@steven_wang_0871/post/DeYA0-iG2_f',
      expectDetail: true
    },
    {
      path: '/@steven_wang_0871/post/DeYA0-iG2_f/some-english-slug',
      author: 'steven_wang_0871',
      id: 'DeYA0-iG2_f',
      clean: 'https://www.threads.com/@steven_wang_0871/post/DeYA0-iG2_f',
      expectDetail: true
    },
    {
      path: '/@steven_wang_0871/post/DeYA0-iG2_f/%E4%B8%AD%E6%96%87%E6%A8%99%E9%A1%8C',
      author: 'steven_wang_0871',
      id: 'DeYA0-iG2_f',
      clean: 'https://www.threads.com/@steven_wang_0871/post/DeYA0-iG2_f',
      expectDetail: true
    },
    {
      path: '/@steven_wang_0871/post/DeYA0-iG2_f/media',
      author: 'steven_wang_0871',
      id: 'DeYA0-iG2_f',
      clean: 'https://www.threads.com/@steven_wang_0871/post/DeYA0-iG2_f',
      expectDetail: true
    },
    {
      path: '/post/DeYA0-iG2_f/some-slug',
      author: '',
      id: 'DeYA0-iG2_f',
      clean: 'https://www.threads.com/post/DeYA0-iG2_f',
      expectDetail: true
    },
    {
      path: '/@steven_wang_0871/post/DeYA0-iG2_f/activity',
      author: '',
      id: null,
      clean: null,
      expectDetail: false
    }
  ];

  for (const sc of slugCases) {
    drawerCtx.window.location.pathname = sc.path;
    const kind = drawerTco.FeedAdapter.getPageFeedKind();
    const info = drawerTco.FeedAdapter.getPostDetailInfo(sc.path);
    if (sc.expectDetail) {
      assert(kind === 'detail', `22 expected kind=detail for ${sc.path}, got ${kind}`);
      assert(info?.detailId === sc.id, `22 expected detailId=${sc.id} for ${sc.path}, got ${info?.detailId}`);
      assert(info?.detailAuthor === sc.author, `22 expected detailAuthor=${sc.author} for ${sc.path}, got ${info?.detailAuthor}`);
      const cleaned = drawerTco.FeedAdapter.buildCleanPostUrl(`https://www.threads.com${sc.path}`);
      assert(cleaned === sc.clean, `22 expected clean=${sc.clean}, got ${cleaned}`);
    } else {
      assert(kind !== 'detail' && info === null, `22 expected non-detail for ${sc.path}, got kind=${kind}`);
    }
  }
  drawerCtx.window.location.pathname = '/';

  // 23. DM cursor non-empty preference (before: null vs after), forward cross-direction & candidateTid precedence
  casesRun++;
  const pagOk = learnFn(
    {
      friendlyName: 'BarcelonaMessageListPaginationQuery',
      docId: '88888',
      variables: {
        after: 'AQHT_sample',
        before: null,
        first: 20,
        last: null,
        id: '23952312401088180'
      },
      lsd: 'LSD_23'
    },
    msgOnlyPayload
  );
  assert(pagOk === true, '23a expected BarcelonaMessageListPaginationQuery to be learned');
  const pagCached = inspectCacheFn().olderMessagesQuery;
  assert(
    pagCached?.cursorKey === 'after' && pagCached?.threadIdKey === 'id',
    `23a expected cursorKey=after and threadIdKey=id, got cursorKey=${pagCached?.cursorKey} threadIdKey=${pagCached?.threadIdKey}`
  );

  // Non-Pagination query must NOT overwrite an already-learned Pagination query
  const lowPriOk = learnFn(
    {
      friendlyName: 'SlideThreadMessagesCustomQuery',
      docId: '88889',
      variables: { thread_id: '23952312401088180', before: 'LOW_PRI' }
    },
    msgOnlyPayload
  );
  assert(
    lowPriOk === false && inspectCacheFn().olderMessagesQuery?.friendlyName === 'BarcelonaMessageListPaginationQuery',
    '23a non-Pagination query must not overwrite cached *Pagination* query'
  );

  // 23b: Initial container query with all-null cursors must NEVER be learned
  const containerLearned = learnFn(
    {
      friendlyName: 'BarcelonaMessageListContainerQuery',
      docId: '88890',
      variables: { after: null, before: null, id: '23952312401088180' }
    },
    msgOnlyPayload
  );
  assert(containerLearned === false, '23b BarcelonaMessageListContainerQuery with null cursors must not be learned');

  // 23c: Forward query receiving only has_previous_page=false (missing has_next_page) keeps hasMore=undefined
  const b23c = tco.RelayParser.normalizeDmPayload(
    makePageInfoResp({ has_previous_page: false }),
    {
      friendlyName: 'BarcelonaMessageListPaginationQuery',
      docId: '88888',
      variables: { id: 'tid_23', after: 'AQHT_1' }
    },
    { targetThreadId: 'tid_23' }
  );
  assert(
    b23c.collections?.dmPageInfoByThreadId?.tid_23?.hasMore === undefined,
    `23c forward query without has_next_page must keep hasMore=undefined, got ${b23c.collections?.dmPageInfoByThreadId?.tid_23?.hasMore}`
  );

  // 23d: Standalone DM message connection attaches to meta.variables.id before activeThreadId
  const b23d = tco.RelayParser.normalizeDmPayload(
    {
      data: {
        thread_messages: {
          page_info: { has_next_page: true, end_cursor: 'AQHT_NEXT' },
          edges: [
            { node: { __typename: 'SlideMessage', message_id: 'm23_1', timestamp_ms: 1730001000000, content: { text: 'meta tid msg' } } }
          ]
        }
      }
    },
    {
      friendlyName: 'BarcelonaMessageListPaginationQuery',
      variables: { id: 'tid_from_meta', after: 'AQHT_1' }
    },
    { activeThreadId: 'tid_from_url' }
  );
  assert(
    Boolean(b23d.collections?.dmMessageIdsByThreadId?.tid_from_meta?.includes('m23_1')) &&
    !b23d.collections?.dmMessageIdsByThreadId?.tid_from_url,
    '23d expected standalone DM messages attached to meta.variables.id (tid_from_meta) rather than activeThreadId (tid_from_url)'
  );

  // 24. Slide DM THMessageGifsContent (animated_media) GIF & Sticker parsing
  casesRun++;
  const gifPayload = {
    data: {
      thread_messages: {
        edges: [
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'm24_gif',
              timestamp_ms: 1730001000000,
              content: {
                __typename: 'THMessageGifsContent',
                animated_media: [
                  {
                    attachment_fbid: 'gif_1',
                    attachment_mp4_url: 'https://cdn.example.com/gif1.mp4',
                    attachment_webp_url: 'https://cdn.example.com/gif1.webp',
                    is_sticker: false,
                    preview_cdn_url: 'https://cdn.example.com/gif1_preview.jpg',
                    preview_height: 200,
                    preview_width: 320
                  }
                ]
              }
            }
          },
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'm24_sticker',
              timestamp_ms: 1730002000000,
              content: {
                __typename: 'THMessageGifsContent',
                as_th_message_gifs_content: {
                  animated_media: [
                    {
                      attachment_fbid: 'stk_1',
                      attachment_mp4_url: 'https://cdn.example.com/stk1.mp4',
                      attachment_webp_url: 'https://cdn.example.com/stk1.webp',
                      is_sticker: true,
                      preview_cdn_url: 'https://cdn.example.com/stk1_preview.jpg',
                      preview_height: 160,
                      preview_width: 160
                    }
                  ]
                }
              }
            }
          },
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'm24_mp4',
              timestamp_ms: 1730003000000,
              content: {
                __typename: 'THMessageGifsContent',
                animated_media: [
                  {
                    attachment_fbid: 'gif_2',
                    attachment_mp4_url: 'https://cdn.example.com/gif2.mp4',
                    attachment_webp_url: null,
                    is_sticker: false,
                    preview_cdn_url: 'https://cdn.example.com/gif2_preview.jpg',
                    preview_height: 240,
                    preview_width: 240
                  }
                ]
              }
            }
          }
        ]
      }
    }
  };

  const gifBatch = tco.RelayParser.normalizeDmPayload(
    gifPayload,
    { friendlyName: 'BarcelonaMessageListPaginationQuery', variables: { id: 'tid_24', after: 'C_24' } },
    { targetThreadId: 'tid_24' }
  );
  const m24Gif = gifBatch.entities.dmMessages?.m24_gif;
  const m24Sticker = gifBatch.entities.dmMessages?.m24_sticker;
  const m24Mp4 = gifBatch.entities.dmMessages?.m24_mp4;

  assert(
    m24Gif?.media?.length === 1 &&
    m24Gif.media[0].type === 'image' &&
    m24Gif.media[0].url === 'https://cdn.example.com/gif1.webp' &&
    m24Gif.media[0].alt === 'GIF' &&
    m24Gif.media[0].thumbUrl === 'https://cdn.example.com/gif1.webp' &&
    m24Gif.text === '',
    `24a GIF extraction failed: ${JSON.stringify(m24Gif)}`
  );
  assert(
    m24Sticker?.media?.length === 1 &&
    m24Sticker.media[0].type === 'image' &&
    m24Sticker.media[0].url === 'https://cdn.example.com/stk1.webp' &&
    m24Sticker.media[0].alt === 'Sticker' &&
    m24Sticker.text === '',
    `24a Sticker extraction failed: ${JSON.stringify(m24Sticker)}`
  );
  assert(
    m24Mp4?.media?.length === 1 &&
    m24Mp4.media[0].type === 'video' &&
    m24Mp4.media[0].url === 'https://cdn.example.com/gif2.mp4' &&
    m24Mp4.media[0].poster === 'https://cdn.example.com/gif2_preview.jpg' &&
    m24Mp4.media[0].alt === 'GIF' &&
    m24Mp4.text === '',
    `24b MP4 fallback failed: ${JSON.stringify(m24Mp4)}`
  );

  // 25. Slide DM inner content.placeholder (THTextPostAppLinkXMA + MessageDefaultXMAPlaceholder)
  casesRun++;
  const phPayload = {
    data: {
      thread_messages: {
        edges: [
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'm25_full',
              timestamp_ms: 1730001000000,
              content: {
                __typename: 'THTextPostAppLinkXMA',
                text_body: '',
                threads_post_json: null,
                xma: { __typename: 'MessagePlaceholderXMALayout' },
                placeholder: {
                  __typename: 'MessageDefaultXMAPlaceholder',
                  title: 'Unable to reply',
                  description: 'This post is unavailable.'
                }
              }
            }
          },
          {
            node: {
              __typename: 'SlideMessage',
              message_id: 'm25_empty',
              timestamp_ms: 1730002000000,
              content: {
                __typename: 'THTextPostAppLinkXMA',
                text_body: '',
                threads_post_json: null,
                xma: { __typename: 'MessagePlaceholderXMALayout' },
                placeholder: {
                  __typename: 'MessageDefaultXMAPlaceholder',
                  title: '',
                  description: ''
                }
              }
            }
          }
        ]
      }
    }
  };
  const phBatch = tco.RelayParser.normalizeDmPayload(
    phPayload,
    { friendlyName: 'BarcelonaMessageListPaginationQuery', variables: { id: 'tid_25', after: 'C_25' } },
    { targetThreadId: 'tid_25' }
  );
  const m25Full = phBatch.entities.dmMessages?.m25_full;
  const m25Empty = phBatch.entities.dmMessages?.m25_empty;
  assert(
    m25Full?.text === 'This message is unavailable.' && m25Full?.isUnavailable === true,
    `25a expected unified unavailable message, got text=${JSON.stringify(m25Full?.text)} isUnavailable=${m25Full?.isUnavailable}`
  );
  assert(
    m25Empty?.text === 'This message is unavailable.' && m25Empty?.isUnavailable === true,
    `25b expected unified unavailable message for empty placeholder, got text=${JSON.stringify(m25Empty?.text)} isUnavailable=${m25Empty?.isUnavailable}`
  );
  assert(
    m25Full?.text !== '[Attachment]' && m25Full?.text !== '[Media]' && m25Empty?.text !== '[Attachment]' && m25Empty?.text !== '[Media]',
    '25c unavailable placeholder must not fall back to [Attachment] or [Media]'
  );

  const schemaUnavail = tco.Schema.createDmMessageRecord({
    id: 'm25_schema',
    text: 'This message is unavailable.',
    isUnavailable: true
  });
  const schemaAvail = tco.Schema.createDmMessageRecord({
    id: 'm25_schema',
    text: 'This message is unavailable.'
  });
  assert(schemaUnavail.isUnavailable === true, '25d expected createDmMessageRecord to preserve isUnavailable=true');
  assert(schemaAvail.isUnavailable === false, '25d expected createDmMessageRecord to default isUnavailable=false');
  assert(
    tco.Schema.dmMessageSignature(schemaUnavail) !== tco.Schema.dmMessageSignature(schemaAvail),
    '25d expected dmMessageSignature to include isUnavailable'
  );

  // 26. Theme foundation & Modern Inbox switcher: DEFAULT_CONFIG, MailboxView data-theme & ChromeView controls
  casesRun++;
  assert(
    tco.DEFAULT_CONFIG?.theme === 'classic-mail',
    `26a expected DEFAULT_CONFIG.theme === "classic-mail", got ${tco.DEFAULT_CONFIG?.theme}`
  );
  const themeView = new tco.MailboxView({ ...tco.DEFAULT_CONFIG });
  themeView.mount();
  assert(
    themeView.root?.id === 'tco-app-root' && themeView.root?.dataset?.theme === 'classic-mail',
    `26a expected default data-theme="classic-mail" on #tco-app-root, got id=${themeView.root?.id} theme=${themeView.root?.dataset?.theme}`
  );
  themeView.applyConfig({ theme: 'modern-inbox' });
  assert(
    themeView.root?.dataset?.theme === 'modern-inbox',
    `26b expected applyConfig({ theme: 'modern-inbox' }) to update data-theme to "modern-inbox", got ${themeView.root?.dataset?.theme}`
  );
  themeView.applyConfig({ theme: '   ' });
  assert(
    themeView.root?.dataset?.theme === 'classic-mail',
    `26c expected blank theme to fall back to "classic-mail", got ${themeView.root?.dataset?.theme}`
  );
  themeView.applyConfig({ theme: undefined });
  assert(
    themeView.root?.dataset?.theme === 'classic-mail',
    `26d expected undefined theme to fall back to "classic-mail", got ${themeView.root?.dataset?.theme}`
  );
  const tbHtml = themeView.chromeView.titlebarMarkup();
  const folderPane26 = { innerHTML: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
  themeView.navView.renderFolders(folderPane26, new tco.Store({ uiLang: 'en' }));
  assert(
    tbHtml.includes('tco-modern-menu-btn') &&
    tbHtml.includes('tco-modern-brand') &&
    tbHtml.includes('tco-modern-icon-btn') &&
    tbHtml.includes('data-act="menu-view"') &&
    tbHtml.includes('data-act="menu-help"') &&
    tbHtml.includes('data-act="disable-mode"') &&
    folderPane26.innerHTML.includes('tco-modern-compose'),
    '26e expected modern titlebar controls in titlebarMarkup() and compose button in renderFolders()'
  );
  const mockLabel = { textContent: '' };
  const mockComposeBtn = { title: '', querySelector: (s) => (s === '.tco-modern-compose-label' ? mockLabel : null) };
  const mockViewBtn = { title: '' };
  const mockHelpBtn = { title: '' };
  const mockTbRoot = {
    querySelector(sel) {
      if (sel === '.tco-modern-compose') return mockComposeBtn;
      if (sel === '.tco-modern-icon-btn[data-act="menu-view"]') return mockViewBtn;
      if (sel === '.tco-modern-icon-btn[data-act="menu-help"]') return mockHelpBtn;
      return null;
    },
    querySelectorAll() { return []; }
  };
  themeView.chromeView.updateTitlebar(new tco.Store({ uiLang: 'en' }), mockTbRoot);
  assert(mockLabel.textContent === 'Compose' && mockComposeBtn.title === 'Compose', `26e expected EN Compose label, got ${mockLabel.textContent}`);
  themeView.chromeView.updateTitlebar(new tco.Store({ uiLang: 'zh-Hant' }), mockTbRoot);
  assert(mockLabel.textContent === '撰寫' && mockComposeBtn.title === '撰寫', `26e expected zh-Hant 撰寫 label, got ${mockLabel.textContent}`);
  themeView.unmount();

  // 27. Phase 1-B: Optimistic repost, reconciliation rollback & GraphQL-first toggleRepost
  casesRun++;
  let repDomClicks = 0;
  let repFetchCalls = 0;
  let repLastFetchUrl = '';
  let repLastFetchBody = '';
  const repMockBtn = {
    tagName: 'BUTTON',
    childNodes: [],
    getAttribute(attr) { return attr === 'aria-label' ? 'Repost' : null; },
    querySelector() { return null; },
    closest(sel) {
      if (sel === '[data-pressable-container="true"]') return repMockHost;
      if (sel === '[hidden]' || sel === '#tco-app-root' || sel === 'a[href*="login"]') return null;
      return null;
    },
    click() { repDomClicks++; }
  };
  const repMockAnchor = {
    tagName: 'A',
    getAttribute(attr) { return attr === 'href' ? '/@alice/post/P_REP_1' : null; },
    closest(sel) {
      if (sel === '[data-pressable-container="true"]') return repMockHost;
      return null;
    }
  };
  const repMockHost = {
    tagName: 'DIV',
    closest() { return null; },
    querySelectorAll(sel) {
      return sel.includes('button') ? [repMockBtn] : [];
    }
  };
  const repSandbox = {
    console,
    URL,
    URLSearchParams,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify' },
    document: {
      cookie: '',
      body: { contains: (n) => n === repMockHost },
      contains: (n) => n === repMockHost || n === repMockBtn,
      querySelector() { return null; },
      querySelectorAll(sel) {
        return sel.includes('/post/') ? [repMockAnchor] : [];
      }
    },
    fetch: (url, opts) => {
      repFetchCalls++;
      repLastFetchUrl = String(url || '');
      repLastFetchBody = String(opts?.body || '');
      return Promise.resolve({
        ok: true,
        status: 200,
        url: repLastFetchUrl,
        text: async () => JSON.stringify({
          data: {
            record: {
              repost: {
                text_post_app_info: {
                  share_info: {
                    reposted_post: {
                      text_post_app_info: {
                        repost_count: 4,
                        share_info: { is_reposted_by_viewer: true }
                      }
                    }
                  }
                }
              }
            }
          }
        })
      });
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  repSandbox.window = repSandbox;
  repSandbox.self = repSandbox;
  repSandbox.globalThis = repSandbox;
  const repCtx = vm.createContext(repSandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/feed-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, repCtx, { filename: rel });
  }
  const repTco = repCtx.window.TCO;
  const repStore = new repTco.Store(repTco.DEFAULT_CONFIG);
  const seedRepPost = repTco.Schema.createPostRecord({
    id: 'P_REP_1',
    pk: '777001',
    username: 'alice',
    text: 'Repostable post',
    reposts: 3,
    repostsLabel: '3'
  });
  repStore.upsertEntities({ posts: [seedRepPost] });

  // 27a: applyOptimisticRepost & reconcileRepostMutation({ ok: false }) rollback
  repStore.applyOptimisticRepost('P_REP_1', true, 4, 4500, '4');
  const optResolved = repStore.resolvePost('P_REP_1');
  assert(
    optResolved?.viewerState?.isReposted === true &&
    optResolved?.metrics?.reposts === 4 &&
    optResolved?.metrics?.repostsLabel === '4',
    `27a expected optimistic repost state, got ${JSON.stringify(optResolved?.viewerState)} / ${JSON.stringify(optResolved?.metrics)}`
  );
  const rbRes = repStore.reconcileRepostMutation('P_REP_1', { ok: false });
  const afterRb = repStore.resolvePost('P_REP_1');
  assert(
    rbRes?.rolledBack === true &&
    afterRb?.viewerState?.isReposted === false &&
    afterRb?.metrics?.reposts === 3 &&
    afterRb?.metrics?.repostsLabel === '3',
    `27a expected rollback on failure, got rb=${JSON.stringify(rbRes)} metrics=${JSON.stringify(afterRb?.metrics)}`
  );

  // 27b: handleRelayTapMessage RepostMutation failure triggers rollback
  repStore.applyOptimisticRepost('P_REP_1', true, 4, 4500, '4');
  repTco.FeedAdapter.handleRelayTapMessage({
    payload: { errors: [{ message: 'repost failed' }] },
    meta: { ok: false, friendlyName: 'BarcelonaRepostMutation', variables: { mediaID: '777001' } }
  });
  const afterTapRb = repStore.resolvePost('P_REP_1');
  assert(
    afterTapRb?.viewerState?.isReposted === false &&
    afterTapRb?.metrics?.reposts === 3 &&
    afterTapRb?.metrics?.repostsLabel === '3',
    `27b expected handleRelayTapMessage failure rollback, got ${JSON.stringify(afterTapRb?.viewerState)} / ${JSON.stringify(afterTapRb?.metrics)}`
  );

  // 27c: toggleRepost pure native GraphQL (cold-start default docId, zero DOM clicks), then cached override
  repTco.RelayClient.setTokens({ lsd: 'LSD_REP' });
  repTco.FeedAdapter.toggleRepost('P_REP_1', true);
  assert(
    repDomClicks === 0 &&
    repFetchCalls === 1 &&
    repLastFetchUrl.endsWith('/api/graphql') &&
    repLastFetchBody.includes('doc_id=29581270998169101') &&
    repLastFetchBody.includes('useTHCreateRepostMutation') &&
    repLastFetchBody.includes('ig_text_post_permalink') &&
    repLastFetchBody.includes('777001'),
    `27c expected cold-start pure GraphQL toggleRepost, got domClicks=${repDomClicks} fetchCalls=${repFetchCalls} body=${repLastFetchBody}`
  );
  repTco.FeedAdapter.handleRelayTapMessage({
    payload: { data: {} },
    meta: {
      ok: true,
      friendlyName: 'useTHCreateRepostMutation',
      docId: '99901',
      lsd: 'LSD_REP',
      variables: { mediaID: '777001', containerModule: 'ig_text_feed_timeline' }
    }
  });
  assert(
    repTco.FeedAdapter._inspectRelaySessionCache?.().repostQuery?.docId === '99901',
    '27c expected repostQuery docId=99901 to be cached'
  );
  repTco.FeedAdapter.toggleRepost('P_REP_1', true);
  assert(
    repFetchCalls === 2 &&
    repDomClicks === 0 &&
    repLastFetchUrl.endsWith('/api/graphql') &&
    repLastFetchBody.includes('doc_id=99901') &&
    repLastFetchBody.includes('lsd=LSD_REP') &&
    repLastFetchBody.includes('useTHCreateRepostMutation') &&
    repLastFetchBody.includes('ig_text_feed_timeline') &&
    repLastFetchBody.includes('777001'),
    `27c expected cached GraphQL toggleRepost dispatch, got fetchCalls=${repFetchCalls} domClicks=${repDomClicks} url=${repLastFetchUrl} body=${repLastFetchBody}`
  );

  // 28. Phase 2-A: Slide DM replied_to_message & reactions parsing, schema & signature
  casesRun++;
  const metaPayload28 = {
    data: {
      get_slide_mailbox_for_iris_subscription: { id: 'viewer_fb_28' },
      thread: {
        __typename: 'SlideThread',
        id: 'tid_28',
        as_micg_interface: {
          __isTHMessagingViewerThread: 'THViewer1To1Thread',
          id: 'tid_28',
          participants: {
            nodes: [
              { as_micg_interface: { __typename: 'THMessagingUser', id: 'viewer_fb_28', name: 'Me', username: 'me_user' } },
              { as_micg_interface: { __typename: 'THMessagingUser', id: 'partner_fb_28', name: 'Alice Chan', username: 'alice_c' } }
            ]
          },
          messages: {
            edges: [
              {
                node: {
                  __typename: 'SlideMessage',
                  message_id: 'm28_orig',
                  timestamp_ms: 1730001000000,
                  sender_fbid: 'partner_fb_28',
                  content: { __typename: 'THMessageTextContent', text_body: 'Original quoted message' }
                }
              },
              {
                node: {
                  __typename: 'SlideMessage',
                  as_micg_interface: {
                    message_id: 'm28_reply',
                    timestamp_ms: 1730002000000,
                    sender_fbid: 'viewer_fb_28',
                    is_sent_by_viewer: true,
                    content: { __typename: 'THMessageTextContent', text_body: 'Replying to you!' },
                    replied_to_message: {
                      __typename: 'SlideMessage',
                      as_micg_interface: {
                        message_id: 'm28_orig',
                        sender_fbid: 'partner_fb_28',
                        content: { __typename: 'THMessageTextContent', text_body: 'Original quoted message' }
                      }
                    },
                    reactions: {
                      edges: [
                        { node: { as_micg_interface: { reaction: '❤️', sender_fbid: 'partner_fb_28' } } },
                        { node: { reaction: '❤️', sender_fbid: 'viewer_fb_28', is_viewer: true } },
                        { node: { emoji: '😂', sender_fbid: 'partner_fb_28' } }
                      ]
                    }
                  }
                }
              }
            ]
          }
        }
      }
    }
  };

  const b28 = tco.RelayParser.normalizeDmPayload(
    metaPayload28,
    { friendlyName: 'BarcelonaMessageListContainerQuery', variables: { id: 'tid_28' } },
    { targetThreadId: 'tid_28' }
  );
  const m28Reply = b28.entities.dmMessages?.m28_reply;
  assert(
    m28Reply?.replyTo?.id === 'm28_orig' &&
    m28Reply?.replyTo?.senderName === 'Alice Chan' &&
    m28Reply?.replyTo?.isSelf === false &&
    m28Reply?.replyTo?.text === 'Original quoted message',
    `28a expected replyTo parsed cleanly, got ${JSON.stringify(m28Reply?.replyTo)}`
  );
  const rHeart = m28Reply?.reactions?.find((r) => r.emoji === '❤️');
  const rLaugh = m28Reply?.reactions?.find((r) => r.emoji === '😂');
  assert(
    m28Reply?.reactions?.length === 2 &&
    rHeart?.count === 2 &&
    rHeart?.viewerReacted === true &&
    Array.isArray(rHeart?.senderNames) &&
    rHeart.senderNames.includes('Alice Chan') &&
    rLaugh?.count === 1 &&
    rLaugh?.viewerReacted === false,
    `28a expected aggregated reactions, got ${JSON.stringify(m28Reply?.reactions)}`
  );

  const m28SchemaBase = tco.Schema.createDmMessageRecord({
    id: 'm28_s',
    text: 'hi',
    replyTo: { id: 'm28_orig', senderName: 'Alice Chan', isSelf: false, text: 'Original quoted message', hasMedia: false },
    reactions: [
      { emoji: '❤️', count: 2, senderNames: ['Alice Chan', 'Me'], viewerReacted: true },
      { emoji: '   ', count: 1 }
    ]
  });
  const m28SchemaReactChanged = tco.Schema.createDmMessageRecord({
    id: 'm28_s',
    text: 'hi',
    replyTo: { id: 'm28_orig', senderName: 'Alice Chan', isSelf: false, text: 'Original quoted message', hasMedia: false },
    reactions: [
      { emoji: '❤️', count: 1, senderNames: ['Alice Chan'], viewerReacted: false }
    ]
  });
  const m28SchemaReplyChanged = tco.Schema.createDmMessageRecord({
    id: 'm28_s',
    text: 'hi',
    replyTo: { id: 'm28_other', senderName: 'Alice Chan', isSelf: false, text: 'Different quoted text', hasMedia: false },
    reactions: [
      { emoji: '❤️', count: 2, senderNames: ['Alice Chan', 'Me'], viewerReacted: true }
    ]
  });
  assert(
    m28SchemaBase.reactions.length === 1 &&
    m28SchemaBase.replyTo?.id === 'm28_orig',
    `28b expected Schema to normalize replyTo & filter empty emoji, got ${JSON.stringify(m28SchemaBase)}`
  );
  assert(
    tco.Schema.dmMessageSignature(m28SchemaBase) !== tco.Schema.dmMessageSignature(m28SchemaReactChanged) &&
    tco.Schema.dmMessageSignature(m28SchemaBase) !== tco.Schema.dmMessageSignature(m28SchemaReplyChanged),
    '28b expected dmMessageSignature to reflect replyTo and reactions changes'
  );

  // 29. Phase 2-B: DM wrong_thread guard, empty send compatibility, and audio attachment parsing
  casesRun++;
  const dm2bSandbox = {
    console,
    URL,
    URLSearchParams,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    RegExp,
    JSON,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/messages/t/t1/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/messages/t/t1/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-verify' },
    document: {
      querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {}
  };
  dm2bSandbox.window = dm2bSandbox;
  dm2bSandbox.self = dm2bSandbox;
  dm2bSandbox.globalThis = dm2bSandbox;
  const dm2bCtx = vm.createContext(dm2bSandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/dm-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, dm2bCtx, { filename: rel });
  }
  const dm2bAdapter = dm2bCtx.window.TCO.DmAdapter;
  const wrongThreadRes = dm2bAdapter.sendDm('hi', { threadId: 't2' });
  assert(
    wrongThreadRes && wrongThreadRes.ok === false && wrongThreadRes.reason === 'wrong_thread',
    `29a expected wrong_thread when sending to t2 while on /messages/t/t1, got ${JSON.stringify(wrongThreadRes)}`
  );
  const emptySendRes = dm2bAdapter.sendDm('');
  assert(
    emptySendRes && emptySendRes.ok === false && emptySendRes.reason === 'empty',
    `29b expected empty reason for sendDm(''), got ${JSON.stringify(emptySendRes)}`
  );

  const audioDmPayload = {
    data: {
      thread: {
        __typename: 'SlideThread',
        id: 't1',
        as_micg_interface: {
          __isTHMessagingViewerThread: 'THViewer1To1Thread',
          id: 't1',
          messages: {
            edges: [
              {
                node: {
                  __typename: 'SlideMessage',
                  as_micg_interface: {
                    message_id: 'm29_audio',
                    timestamp_ms: 1730003000000,
                    sender_fbid: 'partner_fb_29',
                    content: {
                      __typename: 'THMessageMediaContent',
                      attachments: [
                        {
                          attachment_type: 'audio',
                          audio_url: 'https://cdn.example.com/voice-clip.mp4'
                        }
                      ]
                    }
                  }
                }
              }
            ]
          }
        }
      }
    }
  };
  const audioDmBatch = tco.RelayParser.normalizeDmPayload(audioDmPayload, null, { activeThreadId: 't1' });
  const audioDmMsg = audioDmBatch.entities?.dmMessages?.['m29_audio'];
  assert(
    audioDmMsg &&
    Array.isArray(audioDmMsg.media) &&
    audioDmMsg.media.length === 1 &&
    audioDmMsg.media[0].type === 'audio' &&
    audioDmMsg.media[0].url === 'https://cdn.example.com/voice-clip.mp4' &&
    audioDmMsg.text !== '[Media]',
    `29c expected audio media normalized without [Media] fallback, got ${JSON.stringify(audioDmMsg)}`
  );

  // 30. Round 2: Pure native GraphQL DM text send/reply (WmiSlideTextMessageMutation) & send_slide_text_message parsing
  casesRun++;
  const mkSyncThenR2 = (val) => {
    const th = {
      then(onFulfilled) {
        if (typeof onFulfilled !== 'function') return th;
        try {
          const res = onFulfilled(val);
          return res && typeof res.then === 'function' ? res : mkSyncThenR2(res);
        } catch (err) {
          return { then() { return this; }, catch(onRej) { const r = onRej(err); return r && typeof r.then === 'function' ? r : mkSyncThenR2(r); } };
        }
      },
      catch() { return th; },
      finally(cb) { if (typeof cb === 'function') cb(); return th; }
    };
    return th;
  };
  const runSyncR2 = (p) => {
    let out = null;
    if (p && typeof p.then === 'function') p.then((v) => { out = v; });
    return out;
  };
  const dm30Calls = [];
  let dm30ExecCalls = 0;
  let dm30QueryCalls = 0;
  let dm30MockResp = {
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    body: JSON.stringify({
      data: {
        send_slide_text_message: {
          thread_fbid: 'T30_FAKE',
          message_id: 'M30_SENT_1',
          timestamp_ms: 1730005000000,
          content: { __typename: 'THMessageTextContent', text: 'Hello fictional reply' }
        }
      }
    })
  };
  const dm30Sandbox = {
    console,
    URL,
    URLSearchParams,
    JSON,
    RegExp,
    Promise: Object.assign(function FakeSyncP(fn) {
      let resolved;
      try { fn((v) => { resolved = v; }, () => {}); } catch (_) {}
      return mkSyncThenR2(resolved);
    }, { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenR2(v)), reject: (e) => ({ then() { return this; }, catch(cb) { return mkSyncThenR2(cb(e)); } }) }),
    Set,
    Map,
    WeakSet,
    WeakMap,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Date,
    BigInt,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    document: {
      cookie: 'csrftoken=fake_csrf_30',
      contains() { return false; },
      execCommand() { dm30ExecCalls++; return true; },
      querySelector() { dm30QueryCalls++; return null; },
      querySelectorAll() { dm30QueryCalls++; return []; }
    },
    fetch: (url, opts) => {
      dm30Calls.push({ url, opts });
      const snap = { ...dm30MockResp };
      return mkSyncThenR2({
        ok: snap.ok,
        status: snap.status,
        url: snap.url,
        text: () => mkSyncThenR2(snap.body)
      });
    }
  };
  dm30Sandbox.window = dm30Sandbox;
  dm30Sandbox.self = dm30Sandbox;
  dm30Sandbox.globalThis = dm30Sandbox;
  const dm30Ctx = vm.createContext(dm30Sandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/dm-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, dm30Ctx, { filename: rel });
  }
  dm30Ctx.window.TCO.RelayClient.setTokens({ lsd: 'fake_lsd_30', fbDtsg: 'fake_dtsg_30' });
  const dm30Store = new dm30Ctx.window.TCO.Store();
  dm30Store.upsertDmData({
    threads: [{ id: 'T30_FAKE', name: 'Fictional User', preview: 'Hi', lastActivityAt: 1730004000000 }],
    activeThreadId: 'T30_FAKE'
  });
  dm30QueryCalls = 0;
  dm30ExecCalls = 0;
  const res30Reply = runSyncR2(dm30Ctx.window.TCO.DmAdapter.sendDmTextViaGraphql({
    threadId: 'T30_FAKE',
    text: 'Hello fictional reply',
    replyToId: 'M30_ORIG'
  }));
  const body30Reply = new URLSearchParams(dm30Calls[0]?.opts?.body || '');
  const vars30Reply = JSON.parse(body30Reply.get('variables') || '{}');
  assert(
    res30Reply?.ok === true &&
    res30Reply.via === 'graphql' &&
    res30Reply.messageId === 'M30_SENT_1' &&
    body30Reply.get('doc_id') === '29519499080993582' &&
    body30Reply.get('fb_api_req_friendly_name') === 'WmiSlideTextMessageMutation' &&
    vars30Reply.text_body?.sensitive_string_value === 'Hello fictional reply' &&
    vars30Reply.replied_to_message_id === 'M30_ORIG' &&
    vars30Reply.thread_fbid === 'T30_FAKE' &&
    vars30Reply.__relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider === false &&
    vars30Reply.__relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider === true &&
    vars30Reply.__relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider === false &&
    dm30ExecCalls === 0 &&
    dm30QueryCalls === 0,
    `30a pure GraphQL DM reply mismatch: res=${JSON.stringify(res30Reply)} vars=${JSON.stringify(vars30Reply)} exec=${dm30ExecCalls} dom=${dm30QueryCalls}`
  );
  // Plain send (no replyToId) -> replied_to_message_id: null; omitted text in response -> fallbackText preserved
  dm30MockResp = {
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    body: JSON.stringify({
      data: {
        send_slide_text_message: {
          thread_fbid: 'T30_FAKE',
          message_id: 'M30_SENT_2',
          timestamp_ms: 1730006000000
        }
      }
    })
  };
  const res30Plain = runSyncR2(dm30Ctx.window.TCO.DmAdapter.sendDmTextViaGraphql({
    threadId: 'T30_FAKE',
    text: 'Plain fictional message'
  }));
  const vars30Plain = JSON.parse(new URLSearchParams(dm30Calls[1]?.opts?.body || '').get('variables') || '{}');
  const ingested30 = dm30Store.getDmMessages('T30_FAKE').find((m) => m.id === 'M30_SENT_2');
  assert(
    res30Plain?.ok === true &&
    vars30Plain.replied_to_message_id === null &&
    ingested30?.text === 'Plain fictional message' &&
    ingested30?.isSelf === true,
    `30b fallbackText & isSelf mismatch: vars=${JSON.stringify(vars30Plain)} msg=${JSON.stringify(ingested30)}`
  );
  // readDmSnapshot reports canReply: true without any native DOM input
  dm30Sandbox.location.pathname = '/messages/t/T30_FAKE/';
  dm30Sandbox.location.href = 'https://www.threads.com/messages/t/T30_FAKE/';
  const snap30 = dm30Ctx.window.TCO.DmAdapter.readDmSnapshot();
  assert(
    snap30?.dm?.activeChat?.canReply === true,
    `30c expected canReply=true with zero DOM input, got ${JSON.stringify(snap30?.dm?.activeChat)}`
  );

  // 31. Round 2: Pure native GraphQL DM unsend (WmiSlideUnsendForEveryoneMessageMutation) + Store.removeDmMessage TTL
  casesRun++;
  const dm31Calls = [];
  let dm31MockResp = {
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    body: JSON.stringify({ data: { slide_unsend_message: true } })
  };
  const dm31Sandbox = {
    ...dm30Sandbox,
    fetch: (url, opts) => {
      dm31Calls.push({ url, opts });
      const snap = { ...dm31MockResp };
      return mkSyncThenR2({
        ok: snap.ok,
        status: snap.status,
        url: snap.url,
        text: () => mkSyncThenR2(snap.body)
      });
    }
  };
  dm31Sandbox.window = dm31Sandbox;
  dm31Sandbox.self = dm31Sandbox;
  dm31Sandbox.globalThis = dm31Sandbox;
  const dm31Ctx = vm.createContext(dm31Sandbox);
  for (const rel of [
    'app/config.js',
    'app/core/relay-client.js',
    'app/schema.js',
    'app/core/store.js',
    'app/extractors/dom-utils.js',
    'app/extractors/relay-parser.js',
    'app/extractors/dm-adapter.js'
  ]) {
    const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
    vm.runInContext(code, dm31Ctx, { filename: rel });
  }
  dm31Ctx.window.TCO.RelayClient.setTokens({ lsd: 'fake_lsd_31', fbDtsg: 'fake_dtsg_31' });
  const unsendOpt31 = runSyncR2(dm31Ctx.window.TCO.DmAdapter.unsendDm('opt-12345'));
  assert(
    unsendOpt31?.ok === false && unsendOpt31.reason === 'missing_id' && dm31Calls.length === 0,
    `31a expected opt-* unsend to return missing_id without fetch, got ${JSON.stringify(unsendOpt31)}`
  );
  const unsendOk31 = runSyncR2(dm31Ctx.window.TCO.DmAdapter.unsendDm('M31_FAKE'));
  const body31 = new URLSearchParams(dm31Calls[0]?.opts?.body || '');
  const vars31 = JSON.parse(body31.get('variables') || '{}');
  assert(
    unsendOk31?.ok === true &&
    unsendOk31.via === 'graphql' &&
    unsendOk31.messageId === 'M31_FAKE' &&
    body31.get('doc_id') === '29219538821013908' &&
    body31.get('fb_api_req_friendly_name') === 'WmiSlideUnsendForEveryoneMessageMutation' &&
    vars31.message_id === 'M31_FAKE' &&
    /^\d+$/.test(String(vars31.offline_threading_id || '')),
    `31b pure GraphQL unsend mismatch: res=${JSON.stringify(unsendOk31)} vars=${JSON.stringify(vars31)}`
  );
  dm31MockResp = { ok: true, status: 200, url: 'https://www.threads.com/api/graphql', body: JSON.stringify({ data: { slide_unsend_message: false } }) };
  const unsendFalse31 = runSyncR2(dm31Ctx.window.TCO.DmAdapter.unsendDm('M31_FAKE'));
  assert(unsendFalse31?.ok === false && unsendFalse31.reason === 'graphql_error', `31b slide_unsend_message:false must return graphql_error, got ${JSON.stringify(unsendFalse31)}`);
  dm31MockResp = { ok: true, status: 200, url: 'https://www.threads.com/login/', body: '' };
  const unsendLogin31 = runSyncR2(dm31Ctx.window.TCO.DmAdapter.unsendDm('M31_FAKE'));
  assert(unsendLogin31?.ok === false && unsendLogin31.reason === 'session_expired', `31b /login unsend must return session_expired, got ${JSON.stringify(unsendLogin31)}`);

  const store31 = new tco.Store();
  store31.upsertDmData({
    threads: [{ id: 't31s', name: 'Bob', preview: 'Second msg', lastActivityAt: 2000 }],
    messagesByThreadId: {
      t31s: [
        { id: 'm1', kind: 'message', isSelf: true, text: 'First msg', timestamp: 1000 },
        { id: 'm2', kind: 'message', isSelf: true, text: 'Second msg', timestamp: 2000 }
      ]
    },
    activeThreadId: 't31s'
  });
  const rmOk = store31.removeDmMessage('t31s', 'm2', { ttlMs: 10000 });
  const afterRmMsgs = store31.getDmMessages('t31s');
  const afterRmThread = store31.getDmThreads().find((t) => t.id === 't31s');
  assert(
    rmOk === true && afterRmMsgs.length === 1 && afterRmMsgs[0].id === 'm1' && afterRmThread?.preview === 'First msg',
    `31c expected removeDmMessage to remove m2 and update preview to First msg, got msgs=${JSON.stringify(afterRmMsgs)}, preview=${afterRmThread?.preview}`
  );
  store31.upsertDmData({
    messagesByThreadId: {
      t31s: [
        { id: 'm1', kind: 'message', isSelf: true, text: 'First msg', timestamp: 1000 },
        { id: 'm2', kind: 'message', isSelf: true, text: 'Second msg', timestamp: 2000 }
      ]
    }
  });
  assert(
    store31.getDmMessages('t31s').length === 1 && store31.getDmMessages('t31s')[0].id === 'm1',
    '31c expected _dmDeletedUntil TTL to prevent m2 resurrection on subsequent upsertDmData'
  );

  // 32. v1.7.2 Quick Fix: release-mode post reply, compose, QAT, Ribbon, Help & Drafts unified under Beta toggle
  casesRun++;
  const makeMiniPane = () => {
    const slot = {
      innerHTML: '',
      dataset: {},
      style: {},
      scrollTop: 0,
      children: [],
      childNodes: [],
      childElementCount: 0,
      isConnected: true,
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, on) { if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (on) this._set.add(c); else this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      appendChild() {},
      insertBefore() {},
      removeChild() {},
      replaceChild() {}
    };
    return slot;
  };
  const makeReadingPane = () => {
    const subjectEl = makeMiniPane();
    const mainEl = makeMiniPane();
    const repliesEl = makeMiniPane();
    const scroller = makeMiniPane();
    const shell = makeMiniPane();
    shell.dataset.postId = 'P_32';
    shell.querySelector = (sel) => {
      if (sel === '.tco-subject-bar') return subjectEl;
      if (sel === '.tco-reading-scroll') return scroller;
      if (sel === '.tco-detail-main') return mainEl;
      if (sel === '.tco-replies-list') return repliesEl;
      return null;
    };
    const pane = makeMiniPane();
    pane.querySelector = (sel) => {
      if (sel === '.tco-detail-shell') return shell;
      if (sel === '.tco-reading-scroll') return scroller;
      if (sel === '.tco-compose-wrap') return pane.innerHTML.includes('tco-compose-wrap') ? pane : null;
      return null;
    };
    return { pane, mainEl, repliesEl };
  };

  try {
    tco._forceDevBuild = false;
    const post32 = tco.Schema.createPostRecord({
      id: 'P_32',
      pk: '320001',
      username: 'alice',
      text: 'Hello release beta',
      replies: 1,
      repliesLabel: '1',
      url: 'https://www.threads.com/@alice/post/P_32'
    });
    const reply32 = tco.Schema.createPostRecord({
      id: 'R_32',
      pk: '320002',
      username: 'bob',
      text: 'Reply under beta',
      url: 'https://www.threads.com/@bob/post/R_32'
    });

    const mkStore32 = (betaOn) => {
      const s = new tco.Store({ enableBetaFeatures: betaOn });
      s.upsertEntities({ posts: [post32, reply32] });
      s.registerReplyIds(['R_32']);
      s.selectedId = 'P_32';
      s.hasUserSelectedPost = true;
      s.repliesOpenIds.add('P_32');
      s.commitReplies('P_32', ['R_32'], { open: true });
      return s;
    };

    const chrome32 = new tco.ChromeView();
    const runBetaCheck = (betaOn) => {
      const s32 = mkStore32(betaOn);
      const nav32 = new tco.NavView(s32);
      const ctx32 = { store: s32, videoMirror: { stop() {}, isActive() { return false; } } };
      const rObj = makeReadingPane();
      tco.FeedView.resetReadingCache();
      tco.FeedView.renderPostReading(ctx32, rObj.pane);
      const repliesHtml = tco.FeedView.renderRepliesHtml([reply32], false, true, 'P_32', s32);

      const composePane = makeReadingPane().pane;
      s32.readingOverlay = 'compose';
      tco.FeedView.resetReadingCache();
      tco.FeedView.renderCompose(ctx32, composePane);

      const qatBtn = { style: { display: '' } };
      const mockRoot = {
        querySelector() { return null; },
        querySelectorAll(sel) {
          return sel.includes('compose-reply') ? [qatBtn] : [];
        }
      };
      chrome32.updateTitlebar(s32, mockRoot);

      const ribbonHost = makeMiniPane();
      chrome32.renderRibbon(s32, ribbonHost);
      const modalSlot = makeMiniPane();
      chrome32.openHelp(s32, modalSlot);
      const folderSlot = makeMiniPane();
      nav32.renderFolders(folderSlot, s32);

      return {
        readingHasReply: rObj.mainEl.innerHTML.includes('data-act="compose-reply"'),
        replyItemHasReply: repliesHtml.includes('data-act="compose-reply"'),
        composeRendered: composePane.innerHTML.includes('id="tco-compose-input"'),
        overlayAfterCompose: s32.readingOverlay,
        qatDisplay: qatBtn.style.display,
        ribbonReplyDisabled: /data-act="compose-reply"[^>]*disabled/.test(ribbonHost.innerHTML),
        helpHasRN: modalSlot.innerHTML.includes('>R<') && modalSlot.innerHTML.includes('>N<'),
        hasDrafts: folderSlot.innerHTML.includes('data-folder="drafts"')
      };
    };

    const onRes = runBetaCheck(true);
    assert(
      onRes.readingHasReply &&
      onRes.replyItemHasReply &&
      onRes.composeRendered &&
      onRes.qatDisplay === '' &&
      !onRes.ribbonReplyDisabled &&
      onRes.helpHasRN &&
      onRes.hasDrafts,
      `32a release+Beta ON must enable all reply/compose entries, got ${JSON.stringify(onRes)}`
    );

    const offRes = runBetaCheck(false);
    assert(
      !offRes.readingHasReply &&
      !offRes.replyItemHasReply &&
      !offRes.composeRendered &&
      offRes.overlayAfterCompose === null &&
      offRes.qatDisplay === 'none' &&
      offRes.ribbonReplyDisabled &&
      !offRes.helpHasRN &&
      !offRes.hasDrafts,
      `32b release+Beta OFF must hide/disable all reply/compose entries, got ${JSON.stringify(offRes)}`
    );
  } finally {
    delete tco._forceDevBuild;
    tco.FeedView.resetReadingCache();
  }

  // 33. Classic Mail Dark Mode: resolveColorScheme, MailboxView data-color-scheme & tco-dark sync, popup STRINGS parity
  casesRun++;
  assert(
    tco.DEFAULT_CONFIG.colorScheme === 'light',
    `33a expected DEFAULT_CONFIG.colorScheme === "light", got ${tco.DEFAULT_CONFIG.colorScheme}`
  );
  assert(tco.resolveColorScheme({ colorScheme: 'dark' }) === 'dark', '33b dark -> dark');
  assert(tco.resolveColorScheme({ colorScheme: 'light' }) === 'light', '33c light -> light');
  assert(tco.resolveColorScheme({ colorScheme: 'system' }) === 'light', '33d system -> light');
  assert(tco.resolveColorScheme({ colorScheme: 'invalid' }) === 'light', '33e invalid -> light');
  assert(tco.resolveColorScheme({ colorScheme: '' }) === 'light', '33f empty -> light');
  assert(tco.resolveColorScheme({ colorScheme: null }) === 'light', '33g null -> light');
  assert(tco.resolveColorScheme({}) === 'light', '33h undefined -> light');

  const dmSchemeView = new tco.MailboxView({ ...tco.DEFAULT_CONFIG });
  dmSchemeView.mount();
  assert(
    dmSchemeView.root?.dataset?.theme === 'classic-mail' &&
    dmSchemeView.root?.dataset?.colorScheme === 'light' &&
    sandbox.document.documentElement.classList.contains('tco-dark') === false,
    `33i default mount mismatch: theme=${dmSchemeView.root?.dataset?.theme} scheme=${dmSchemeView.root?.dataset?.colorScheme} tco-dark=${sandbox.document.documentElement.classList.contains('tco-dark')}`
  );

  dmSchemeView.applyConfig({ colorScheme: 'dark' });
  assert(
    dmSchemeView.root?.dataset?.theme === 'classic-mail' &&
    dmSchemeView.root?.dataset?.colorScheme === 'dark' &&
    sandbox.document.documentElement.classList.contains('tco-dark') === true,
    `33j dark applyConfig mismatch: theme=${dmSchemeView.root?.dataset?.theme} scheme=${dmSchemeView.root?.dataset?.colorScheme} tco-dark=${sandbox.document.documentElement.classList.contains('tco-dark')}`
  );

  dmSchemeView.applyConfig({ colorScheme: 'light' });
  assert(
    dmSchemeView.root?.dataset?.theme === 'classic-mail' &&
    dmSchemeView.root?.dataset?.colorScheme === 'light' &&
    sandbox.document.documentElement.classList.contains('tco-dark') === false,
    `33k light applyConfig mismatch: theme=${dmSchemeView.root?.dataset?.theme} scheme=${dmSchemeView.root?.dataset?.colorScheme} tco-dark=${sandbox.document.documentElement.classList.contains('tco-dark')}`
  );
  dmSchemeView.unmount();

  const popupStringsObj = extractAssignedLiteral(
    path.join(EXTENSION_DIR, 'popup', 'popup.js'),
    /\bconst\s+STRINGS\s*=/,
    '{',
    '}',
    'popup STRINGS',
    []
  );
  if (popupStringsObj && popupStringsObj.en && popupStringsObj['zh-Hant']) {
    const enKeys = Object.keys(popupStringsObj.en).sort();
    const zhKeys = Object.keys(popupStringsObj['zh-Hant']).sort();
    assert(
      JSON.stringify(enKeys) === JSON.stringify(zhKeys),
      `33l popup STRINGS key mismatch: en=[${enKeys.join(',')}] zh=[${zhKeys.join(',')}]`
    );
  } else {
    throw new Error('33l failed to parse popup/popup.js STRINGS object');
  }

  // 34. UI cleanup regressions: no fake dropdowns, duplicates, zoom control, save-draft, or blank menu dividers
  casesRun++;
  const uiChrome = new tco.ChromeView();
  const titlebarHtml = uiChrome.titlebarMarkup();
  assert(
    !titlebarHtml.includes('title="Undo"') &&
    !titlebarHtml.includes('title="Reply All"') &&
    !titlebarHtml.includes('M6 4.5L3 7.2 6 10') &&
    !titlebarHtml.includes('M5.5 4.2L2 7.5l3.5 3.3'),
    '34a titlebarMarkup must omit Undo and duplicate Reply All buttons'
  );
  assert(
    titlebarHtml.includes('data-act="home"') &&
    titlebarHtml.includes('data-act="sync"') &&
    titlebarHtml.includes('data-act="compose-reply"') &&
    titlebarHtml.includes('data-act="menu-view" data-dd="1"'),
    '34b titlebarMarkup must keep home, sync, single Reply, and menu-view dropdown'
  );

  const chevDownSig = 'M2.5 4.2L6 7.8l3.5-3.6';
  for (const betaFlag of [false, true]) {
    const rbStore = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: betaFlag });
    const rbHost = { innerHTML: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
    uiChrome.renderRibbon(rbStore, rbHost);
    const rbHtml = rbHost.innerHTML;
    assert(
      !rbHtml.includes('tco-mini-stack') &&
      !rbHtml.includes('M6 10.8v11.7h16V10.8') &&
      !rbHtml.includes('M10 7.5L4.5 13l5.5 5.5') &&
      !rbHtml.includes('M1.5 1.5h6.5v6.5h-6.5z'),
      `34c ribbon (beta=${betaFlag}) must omit mini-stack, Archive, Reply All, and launcher decoration`
    );
    assert(
      rbHtml.includes('data-act="new-mail-menu"') === betaFlag,
      `34d ribbon new-mail-menu visibility mismatch for beta=${betaFlag}`
    );
    const btnMatches = rbHtml.match(/<button\b[\s\S]*?<\/button>/g) || [];
    for (const btn of btnMatches) {
      if (btn.includes(chevDownSig) && !btn.includes('data-act="toggle-ribbon"')) {
        assert(
          btn.includes('data-dd="1"'),
          `34e ribbon button has chevDown without data-dd="1" (beta=${betaFlag}): ${btn.slice(0, 140)}`
        );
      }
    }
  }

  const stStore = new tco.Store({ ...tco.DEFAULT_CONFIG });
  const stBar = { innerHTML: '' };
  uiChrome.renderStatus(stStore, null, { store: stStore }, stBar);
  assert(!stBar.innerHTML.includes('tco-zoom'), '34f renderStatus must omit static .tco-zoom control');

  const menuSlot = { innerHTML: '', querySelectorAll() { return []; } };
  uiChrome.openMenu({ getBoundingClientRect() { return { bottom: 40, left: 20 }; } }, [
    { label: 'One', run() {} },
    { divider: true },
    { label: 'Two', run() {} }
  ], menuSlot);
  assert(
    menuSlot.innerHTML.includes('class="tco-menu-sep"') &&
    (menuSlot.innerHTML.match(/<button\b/g) || []).length === 2,
    '34g renderMenu must render { divider: true } as .tco-menu-sep, not an empty button'
  );

  assert(tco.FeedView.module.actions['save-draft'] === undefined, '34h save-draft action handler must be removed');
  const cpStore = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true });
  const cpPost = tco.Schema.createPostRecord({ id: 'P_34', username: 'bob', text: 'Original post body' });
  cpStore.upsertEntities({ posts: [cpPost] });
  const makeCpPane = () => ({
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    querySelector() { return null; }
  });
  const cpCtx = { store: cpStore, videoMirror: { stop() {}, isActive() { return false; } } };
  cpStore.readingOverlay = 'compose';
  cpStore.composeMode = 'new';
  cpStore.composeTargetId = null;
  const newCpPane = makeCpPane();
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderCompose(cpCtx, newCpPane);
  assert(
    !newCpPane.innerHTML.includes('data-act="save-draft"') &&
    !/<input[^>]*type="text"(?![^>]*\breadonly\b)/i.test(newCpPane.innerHTML),
    '34i new-post compose must omit save-draft and any editable Subject input'
  );

  cpStore.composeMode = 'reply';
  cpStore.composeTargetId = 'P_34';
  const replyCpPane = makeCpPane();
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderCompose(cpCtx, replyCpPane);
  assert(
    !replyCpPane.innerHTML.includes('data-act="save-draft"') &&
    /readonly\s+value="Re:\s/.test(replyCpPane.innerHTML),
    '34j reply compose must omit save-draft and retain readonly Re: subject context'
  );
  tco.FeedView.resetReadingCache();

  // 35. Real Threads Save/Unsave GraphQL, Saved folder optimistic sync, anti-pollution & bookmark/flag separation
  casesRun++;
  const svRec = tco.RelayParser.relayPostToRecord({
    code: 'SAVE_A',
    pk: '888111222',
    taken_at: 1700000100,
    user: { username: 'alice' },
    caption: { text: 'Saved item' },
    has_viewer_saved: true
  });
  assert(svRec?.viewerState?.isSaved === true, `35a expected has_viewer_saved:true -> isSaved:true, got ${JSON.stringify(svRec?.viewerState)}`);

  const svBatch35 = tco.RelayParser.normalizeRelayPayload({
    data: {
      saved_posts: [
        { code: 'SAVE_IMP', pk: '888111223', taken_at: 1700000101, user: { username: 'alice' }, caption: { text: 'Implicit saved' } },
        { code: 'SAVE_EXP_F', pk: '888111224', taken_at: 1700000102, user: { username: 'bob' }, caption: { text: 'Explicit unsaved' }, has_viewer_saved: false }
      ]
    }
  }, null, { feedKey: 'saved', source: 'relay' });
  assert(
    svBatch35.entities.posts.SAVE_IMP?.viewerState?.isSaved === true &&
    svBatch35.entities.posts.SAVE_EXP_F?.viewerState?.isSaved === false,
    '35b /saved feed should auto-mark posts without explicit false as isSaved:true'
  );

  // 35c: Store optimistic save + Saved feed sync + rollback
  const svStore35 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  const svPost35 = tco.Schema.createPostRecord({ id: 'SV_1', pk: '999000111', username: 'carol', text: 'To save' });
  svStore35.upsertEntities({ posts: [svPost35] });
  svStore35.commitFeed(['SV_OLD'], { append: false, feedKind: 'saved' });
  svStore35.applyOptimisticSave('SV_1', true, 5000);
  assert(
    svStore35.getPost('SV_1')?.viewerState?.isSaved === true &&
    svStore35.collections.feedsByKey.saved[0] === 'SV_1' &&
    svStore35.collections.feedsByKey.saved.includes('SV_OLD'),
    `35c optimistic save should set isSaved and prepend to saved feed, got ${JSON.stringify(svStore35.collections.feedsByKey.saved)}`
  );
  const svRb = svStore35.reconcileSaveMutation('SV_1', { ok: false });
  assert(
    svRb?.rolledBack === true &&
    svStore35.getPost('SV_1')?.viewerState?.isSaved === false &&
    !svStore35.collections.feedsByKey.saved.includes('SV_1'),
    `35d failed save rollback must restore isSaved and remove from saved feed, got ${JSON.stringify(svStore35.collections.feedsByKey.saved)}`
  );
  svStore35.applyOptimisticSave('SV_1', true, 5000);
  svStore35.reconcileSaveMutation('SV_1', { ok: true, isSaved: true });
  svStore35.applyOptimisticSave('SV_1', false, 5000);
  assert(
    svStore35.getPost('SV_1')?.viewerState?.isSaved === false &&
    !svStore35.collections.feedsByKey.saved.includes('SV_1'),
    '35e optimistic unsave should clear isSaved and remove from saved feed'
  );
  const svUnRb = svStore35.reconcileSaveMutation('SV_1', { ok: false });
  assert(
    svUnRb?.rolledBack === true &&
    svStore35.getPost('SV_1')?.viewerState?.isSaved === true &&
    svStore35.collections.feedsByKey.saved[0] === 'SV_1',
    '35f failed unsave rollback must restore isSaved and saved feed position'
  );

  // 35g: FeedAdapter.toggleSave GraphQL requests, token auto-extraction & tap anti-pollution
  const svFetchCalls = [];
  const svSandbox = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Map, Set, WeakMap, WeakSet, Date, Math, RegExp, JSON, Promise, Array, Object, Number, String, Boolean, Error, TypeError, URLSearchParams,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
      body: { contains() { return false; } },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (String(sel).includes('script')) {
          return [{ textContent: '{"require":[["LSD",[],{"token":"lsd_tok_1"}],["DTSGInitialData",[],{"token":"dtsg_tok_1"}]]}' }];
        }
        return [];
      },
      addEventListener() {}, removeEventListener() {}
    },
    setTimeout: () => 0, clearTimeout: () => {},
    fetch(url, init) {
      svFetchCalls.push({ url, body: init?.body || '' });
      const params = new URLSearchParams(init?.body || '');
      const docId = params.get('doc_id');
      const isSaveCall = docId === '29589152237370538';
      return Promise.resolve({
        ok: true,
        url: 'https://www.threads.com/api/graphql',
        text: () => Promise.resolve('for (;;);' + JSON.stringify({ data: { data: { media: { has_viewer_saved: isSaveCall } } } }))
      });
    }
  };
  svSandbox.window = svSandbox;
  svSandbox.self = svSandbox;
  svSandbox.globalThis = svSandbox;
  const svCtx = vm.createContext(svSandbox);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    const abs = path.join(EXTENSION_DIR, rel);
    new vm.Script(fs.readFileSync(abs, 'utf8'), { filename: rel }).runInContext(svCtx);
  }
  const svTco = svSandbox.window.TCO;
  const svLiveStore = new svTco.Store(svTco.DEFAULT_CONFIG);
  svLiveStore.upsertEntities({
    posts: [
      svTco.Schema.createPostRecord({ id: 'SV_GQL', pk: '355500111222', username: 'dana', text: 'GraphQL save post' }),
      svTco.Schema.createPostRecord({ id: 'SV_NOPK', pk: '', username: 'dana', text: 'No pk post' })
    ]
  });
  svLiveStore.commitFeed(['SV_GQL'], { append: false, feedKind: 'for_you' });
  svTco.FeedAdapter.toggleSave('SV_NOPK', true);
  assert(
    svFetchCalls.length === 0,
    `35g missing numeric pk must refuse blind GraphQL call, got fetchCalls=${svFetchCalls.length}`
  );
  svTco.FeedAdapter.toggleSave('SV_GQL', true);
  svTco.FeedAdapter.toggleSave('SV_GQL', false);
  const saveParams = new URLSearchParams(svFetchCalls[0]?.body || '');
  const unsaveParams = new URLSearchParams(svFetchCalls[1]?.body || '');
  const saveVars = JSON.parse(saveParams.get('variables') || '{}');
  const unsaveVars = JSON.parse(unsaveParams.get('variables') || '{}');
  assert(
    svFetchCalls.length === 2 &&
    svFetchCalls[0].url.endsWith('/api/graphql') &&
    saveParams.get('doc_id') === '29589152237370538' &&
    saveParams.get('lsd') === 'lsd_tok_1' &&
    saveParams.get('fb_dtsg') === 'dtsg_tok_1' &&
    saveVars.media_id === '355500111222' &&
    saveVars.entry_point === 'feed_ufi' &&
    saveVars.module === 'ig_text_feed_timeline' &&
    unsaveParams.get('doc_id') === '29002350549447790' &&
    unsaveVars.media_id === '355500111222' &&
    unsaveVars.module === 'ig_text_feed_timeline',
    `35h toggleSave GraphQL payload mismatch: save=${saveParams.toString()} unsave=${unsaveParams.toString()}`
  );
  svTco.FeedAdapter.handleRelayTapMessage({
    meta: {
      ok: true,
      friendlyName: 'useBarcelonaSaveMutationSaveMutation',
      docId: '29589152237370538',
      variables: { media_id: '355500111222', module: 'ig_text_feed_timeline' }
    },
    payload: {
      data: {
        data: {
          media: { code: 'SV_GQL', pk: '355500111222', has_viewer_saved: true, user: { username: 'dana' }, taken_at: 1700000200 }
        }
      }
    }
  });
  assert(
    svLiveStore.getPost('SV_GQL')?.viewerState?.isSaved === true &&
    svLiveStore.collections.feedsByKey.for_you.length === 1 &&
    svLiveStore.collections.feedsByKey.saved.length === 1 &&
    svLiveStore.collections.feedsByKey.saved[0] === 'SV_GQL',
    '35i SaveMutation tap must reconcile state without overwriting feeds as full-page payload'
  );

  // 35j: Reading pane separates data-act="save" (bookmark) and data-act="flag" (local flag)
  const rdStore35 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  const rdPost35 = tco.Schema.createPostRecord({ id: 'P_SEP_35', pk: '444000111', username: 'eve', text: 'Separated buttons', isSaved: true });
  rdStore35.upsertEntities({ posts: [rdPost35] });
  rdStore35.selectedId = 'P_SEP_35';
  rdStore35.hasUserSelectedPost = true;
  rdStore35.flaggedIds.add('P_SEP_35');
  const mainEl35 = { innerHTML: '', querySelectorAll() { return []; }, querySelector() { return null; } };
  const repEl35 = { innerHTML: '', style: {}, children: [], querySelectorAll() { return []; }, querySelector() { return null; }, appendChild() {} };
  const pane35 = {
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    querySelector(sel) {
      if (sel === '.tco-detail-shell') {
        return {
          dataset: { postId: 'P_SEP_35' },
          querySelector: (s) => (s === '.tco-detail-main' ? mainEl35 : (s === '.tco-replies-list' ? repEl35 : null)),
          querySelectorAll() { return []; }
        };
      }
      return null;
    }
  };
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderPostReading({ store: rdStore35, videoMirror: { stop() {}, isActive() { return false; } } }, pane35);
  assert(
    /class="tco-pill-btn saved"[^>]*data-act="save"/.test(mainEl35.innerHTML) &&
    /class="tco-pill-btn flagged"[^>]*data-act="flag"/.test(mainEl35.innerHTML),
    `35j reading pane must render separate data-act="save" (.saved) and data-act="flag" (.flagged), got snippet=${mainEl35.innerHTML.slice(0, 600)}`
  );
  tco.FeedView.resetReadingCache();

  // 36. Phase 3-B Modern Inbox topology, dark compatibility, row actions & popup 4-way subtitle parity
  casesRun++;
  assert(
    tco.DEFAULT_CONFIG.theme === 'classic-mail' && tco.DEFAULT_CONFIG.colorScheme === 'light',
    `36a expected DEFAULT_CONFIG theme="classic-mail" & colorScheme="light", got ${tco.DEFAULT_CONFIG.theme}/${tco.DEFAULT_CONFIG.colorScheme}`
  );
  const mView = new tco.MailboxView({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox', colorScheme: 'light' });
  mView.mount();
  const mPost = tco.Schema.createPostRecord({ id: 'MI_P1', pk: '555000111', username: 'alice', text: 'Modern inbox test' });
  mView.store.upsertEntities({ posts: [mPost] });
  mView.store.commitFeed(['MI_P1'], { append: false, feedKind: 'for_you' });
  mView.syncLayoutAttrs();
  assert(
    mView.root?.dataset?.theme === 'modern-inbox' &&
    mView.root?.dataset?.view === 'feed' &&
    mView.root?.dataset?.modernPane === 'list',
    `36b expected modern feed initial pane="list", got ${JSON.stringify(mView.root?.dataset)}`
  );
  mView.store.selectedId = 'MI_P1';
  mView.store.hasUserSelectedPost = true;
  mView.syncLayoutAttrs();
  assert(
    mView.root?.dataset?.modernPane === 'reading',
    `36c expected modern feed with selected post pane="reading", got ${mView.root?.dataset?.modernPane}`
  );
  mView.dispatchAction('close-reading', { dataset: {} }, null);
  assert(
    mView.store.selectedId === null && mView.root?.dataset?.modernPane === 'list',
    `36d close-reading must return modern feed to list, got selected=${mView.store.selectedId} pane=${mView.root?.dataset?.modernPane}`
  );
  mView.store.selectedId = 'MI_P1';
  mView.store.hasUserSelectedPost = true;
  mView.syncLayoutAttrs();
  mView.handleKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert(
    mView.store.selectedId === null && mView.root?.dataset?.modernPane === 'list',
    '36e Escape key must return modern feed reading pane to list'
  );
  mView.store.folder = 'dm';
  mView.store.rail = 'mail';
  mView.syncLayoutAttrs();
  assert(
    mView.root?.dataset?.view === 'dm' && mView.root?.dataset?.modernPane === 'split',
    `36f modern DM must keep split topology, got ${JSON.stringify(mView.root?.dataset)}`
  );
  mView.store.folder = 'for_you';
  mView.store.selectedId = null;
  mView.store.readIds.add('MI_P1');
  const rowEv = { stopPropagation() {} };
  mView.dispatchAction('flag-row', { dataset: { id: 'MI_P1' } }, rowEv);
  assert(
    mView.store.flaggedIds.has('MI_P1') && mView.store.selectedId === null,
    '36g flag-row must toggle flag without opening post'
  );
  mView.dispatchAction('toggle-read-row', { dataset: { id: 'MI_P1' } }, rowEv);
  assert(
    !mView.store.readIds.has('MI_P1') && mView.store.selectedId === null,
    '36h toggle-read-row must toggle read state without opening post'
  );
  mView.applyConfig({ theme: 'modern-inbox', colorScheme: 'dark' });
  assert(
    mView.root?.dataset?.theme === 'modern-inbox' &&
    mView.root?.dataset?.colorScheme === 'dark' &&
    sandbox.document.documentElement.classList.contains('tco-dark') === true,
    '36i modern-inbox + dark mode must set both data attributes and html.tco-dark'
  );
  mView.unmount();

  assert(
    Boolean(popupStringsObj?.en?.appSubtitleModernDark) && Boolean(popupStringsObj?.['zh-Hant']?.appSubtitleModernDark),
    '36j popup STRINGS must define appSubtitleModernDark in both en and zh-Hant'
  );

  const modernAppSvg = tco.Icons.get('modernApp');
  const modernPencilSvg = tco.Icons.get('modernPencil');
  const tmRe36 = new RegExp(['micro' + 'soft', 'ex' + 'change', 'out' + 'look', 'g' + 'mail', 'goo' + 'gle'].join('|'), 'i');
  assert(
    modernAppSvg.includes('<svg') && modernPencilSvg.includes('<svg') &&
    !tmRe36.test(modernAppSvg) && !tmRe36.test(modernPencilSvg),
    '36k modernApp and modernPencil SVGs must exist and contain zero third-party trademark strings'
  );

  const tbHtml36 = mView.chromeView.titlebarMarkup();
  assert(
    tbHtml36.includes('tco-classic-only') && tbHtml36.includes('tco-modern-only'),
    '36l titlebarMarkup must include tco-classic-only and tco-modern-only icon wrappers'
  );

  const mockInp36 = { placeholder: '', value: '' };
  const mockBrand36 = { textContent: '' };
  const mockRoot36 = {
    querySelector(sel) {
      if (sel === '.tco-search-input') return mockInp36;
      if (sel === '.tco-modern-brand') return mockBrand36;
      return null;
    },
    querySelectorAll() { return []; }
  };
  mView.chromeView.updateTitlebar(new tco.Store({ uiLang: 'en', theme: 'modern-inbox' }), mockRoot36);
  assert(
    mockInp36.placeholder === 'Search in mail' && mockBrand36.textContent === 'Mail',
    `36m EN modern-inbox titlebar mismatch: placeholder="${mockInp36.placeholder}" brand="${mockBrand36.textContent}"`
  );
  mView.chromeView.updateTitlebar(new tco.Store({ uiLang: 'zh-Hant', theme: 'modern-inbox' }), mockRoot36);
  assert(
    mockInp36.placeholder === '搜尋郵件' && mockBrand36.textContent === '郵件',
    `36m zh-Hant modern-inbox titlebar mismatch: placeholder="${mockInp36.placeholder}" brand="${mockBrand36.textContent}"`
  );
  mView.chromeView.updateTitlebar(new tco.Store({ uiLang: 'en', theme: 'classic-mail' }), mockRoot36);
  assert(
    mockInp36.placeholder === 'Search',
    `36m classic-mail search placeholder must remain "Search", got "${mockInp36.placeholder}"`
  );

  const railSlotEn = { innerHTML: '' };
  mView.navView.renderRail(railSlotEn, new tco.Store({ uiLang: 'en', theme: 'modern-inbox' }));
  assert(
    railSlotEn.innerHTML.includes('class="tco-rail-icon"') &&
    railSlotEn.innerHTML.includes('tco-rail-label">Mail<') &&
    railSlotEn.innerHTML.includes('tco-rail-label">Chat<'),
    '36n EN renderRail must include .tco-rail-icon and short labels Mail/Chat'
  );
  const railSlotZh = { innerHTML: '' };
  mView.navView.renderRail(railSlotZh, new tco.Store({ uiLang: 'zh-Hant', theme: 'modern-inbox' }));
  assert(
    railSlotZh.innerHTML.includes('tco-rail-label">郵件<') &&
    railSlotZh.innerHTML.includes('tco-rail-label">私訊<'),
    '36n zh-Hant renderRail must include short labels 郵件/私訊'
  );
  const folderSlot36 = { innerHTML: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
  mView.navView.renderFolders(folderSlot36, new tco.Store({ uiLang: 'en', theme: 'modern-inbox' }));
  assert(
    folderSlot36.innerHTML.includes('tco-modern-compose') &&
    folderSlot36.innerHTML.includes('M17 3a2.83 2.83 0 1 1 4 4'),
    '36o renderFolders must use modernPencil icon inside .tco-modern-compose'
  );

  // 37. Legacy tab title migration & 6 UX upgrades (dynamic title, pager, floating compose dock, scroll memory, search/unread, compact popup)
  casesRun++;
  const legacyTitle37 = 'Inbox - ' + String.fromCharCode(79, 117, 116, 108, 111, 111, 107);
  assert(
    tco.Runtime.migrateLegacyTabTitle(legacyTitle37) === 'Inbox - Mail' &&
    tco.Runtime.migrateLegacyTabTitle('  ' + legacyTitle37.toLowerCase() + '  ') === 'Inbox - Mail' &&
    tco.Runtime.migrateLegacyTabTitle('My Custom Workspace') === 'My Custom Workspace',
    '37a migrateLegacyTabTitle must migrate legacy default title (case-insensitive) and preserve custom titles'
  );
  // Check worker.js onInstalled migrates legacy title while preserving custom title
  let workerInstalledHandler = null;
  let workerSavedData = { tabTitle: legacyTitle37 };
  const workerSetCalls = [];
  const workerCtx = vm.createContext({
    console: { warn() {}, info() {}, log() {} },
    chrome: {
      runtime: { onInstalled: { addListener(fn) { workerInstalledHandler = fn; } } },
      commands: { onCommand: { addListener() {} } },
      tabs: { query: async () => [], sendMessage: async () => {} },
      storage: {
        sync: {
          get: async () => ({ ...workerSavedData }),
          set: async (obj) => { workerSetCalls.push(obj); }
        }
      }
    }
  });
  new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, 'app/worker.js'), 'utf8'), { filename: 'app/worker.js' }).runInContext(workerCtx);
  assert(typeof workerInstalledHandler === 'function', '37a worker onInstalled handler must register');
  workerInstalledHandler();
  // Drain microtask queue check via preload.js cache migration as well
  const preloadStore37 = new Map([['tco-preload-cache', JSON.stringify({ enabled: true, disguiseTab: true, tabTitle: legacyTitle37, uiLang: 'en', colorScheme: 'light' })]]);
  const preloadHtml37 = makeSandboxNode('html');
  const preloadDoc37 = { title: 'Threads', documentElement: preloadHtml37 };
  const preloadCtx = vm.createContext({
    console,
    JSON,
    localStorage: {
      getItem: (k) => preloadStore37.get(k) || null,
      setItem: (k, v) => preloadStore37.set(k, v)
    },
    document: preloadDoc37,
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: () => 0
  });
  new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, 'app/preload.js'), 'utf8'), { filename: 'app/preload.js' }).runInContext(preloadCtx);
  assert(
    JSON.parse(preloadStore37.get('tco-preload-cache')).tabTitle === 'Inbox - Mail' &&
    preloadDoc37.title === 'Inbox - Mail',
    `37a preload.js must migrate legacy cached tabTitle, got cache=${preloadStore37.get('tco-preload-cache')} title=${preloadDoc37.title}`
  );
  // 37a custom title untouched in preload
  preloadStore37.set('tco-preload-cache', JSON.stringify({ enabled: true, disguiseTab: true, tabTitle: 'Project Alpha', uiLang: 'en', colorScheme: 'light' }));
  preloadDoc37.title = 'Threads';
  new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, 'app/preload.js'), 'utf8'), { filename: 'app/preload.js' }).runInContext(preloadCtx);
  assert(
    JSON.parse(preloadStore37.get('tco-preload-cache')).tabTitle === 'Project Alpha' &&
    preloadDoc37.title === 'Project Alpha',
    '37a preload.js must preserve non-legacy custom tabTitle'
  );
  const popupCode37 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.js'), 'utf8');
  assert(
    popupCode37.includes('String.fromCharCode(79, 117, 116, 108, 111, 111, 107)') &&
    popupCode37.includes('isLegacyTabTitle'),
    '37a popup/popup.js must include zero-literal legacy tab title migration'
  );

  // 37b: Dynamic tab title with folder label & unread count vs custom title
  const dynStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'en', tabTitle: 'Inbox - Mail', enableBetaFeatures: true });
  dynStore37.upsertEntities({
    posts: [
      tco.Schema.createPostRecord({ id: 'DT_1', username: 'u1', text: 'One' }),
      tco.Schema.createPostRecord({ id: 'DT_2', username: 'u2', text: 'Two' })
    ]
  });
  dynStore37.commitFeed(['DT_1', 'DT_2'], { append: false, feedKind: 'for_you' });
  dynStore37.folder = 'for_you';
  dynStore37.rail = 'mail';
  const dynTitleEn = tco.Runtime.computeTabTitle({ config: { uiLang: 'en', tabTitle: 'Inbox - Mail' }, store: dynStore37 });
  assert(dynTitleEn === '(2) For You - Mail', `37b expected "(2) For You - Mail", got "${dynTitleEn}"`);
  dynStore37.folder = 'saved';
  const dynTitleZh = tco.Runtime.computeTabTitle({ config: { uiLang: 'zh-Hant', tabTitle: 'Inbox - Mail' }, store: dynStore37 });
  assert(dynTitleZh === '已儲存 - 郵件', `37b expected "已儲存 - 郵件", got "${dynTitleZh}"`);
  const dynTitleCustom = tco.Runtime.computeTabTitle({ config: { uiLang: 'en', tabTitle: 'Work Notes' }, store: dynStore37 });
  assert(dynTitleCustom === 'Work Notes', `37b custom tabTitle must stay verbatim, got "${dynTitleCustom}"`);

  // 37c: Modern Inbox reading pager (2 / 3, prev-post, next-post, boundary disabled)
  const pgStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox', enableBetaFeatures: true });
  pgStore37.upsertEntities({
    posts: [
      tco.Schema.createPostRecord({ id: 'PG_1', username: 'a', text: 'Post 1', timestamp: 1700000300000 }),
      tco.Schema.createPostRecord({ id: 'PG_2', username: 'b', text: 'Post 2', timestamp: 1700000200000 }),
      tco.Schema.createPostRecord({ id: 'PG_3', username: 'c', text: 'Post 3', timestamp: 1700000100000 })
    ]
  });
  pgStore37.commitFeed(['PG_1', 'PG_2', 'PG_3'], { append: false, feedKind: 'for_you' });
  pgStore37.folder = 'for_you';
  pgStore37.selectedId = 'PG_1';
  pgStore37.hasUserSelectedPost = true;
  const makeModernPane37 = () => {
    const modernBarEl = { innerHTML: '' };
    const subjectEl = { innerHTML: '' };
    const mainEl = { innerHTML: '', querySelector() { return null; }, querySelectorAll() { return []; } };
    const repEl = { innerHTML: '', style: {}, children: [], childNodes: [], childElementCount: 0, appendChild() {}, insertBefore() {}, querySelector() { return null; }, querySelectorAll() { return []; } };
    const scrollerEl = { scrollTop: 0, isConnected: true, querySelector() { return null; }, querySelectorAll() { return []; } };
    const shellEl = {
      dataset: { postId: '' },
      querySelector(sel) {
        if (sel === '.tco-modern-read-toolbar') return modernBarEl;
        if (sel === '.tco-subject-bar') return subjectEl;
        if (sel === '.tco-reading-scroll') return scrollerEl;
        if (sel === '.tco-detail-main') return mainEl;
        if (sel === '.tco-replies-list') return repEl;
        return null;
      }
    };
    const pane = {
      innerHTML: '',
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      querySelector(sel) {
        if (sel === '.tco-detail-shell') return shellEl;
        if (sel === '.tco-reading-scroll') return scrollerEl;
        return null;
      }
    };
    return { pane, modernBarEl, mainEl, scrollerEl, shellEl };
  };
  const mp37 = makeModernPane37();
  const pgCtx37 = { store: pgStore37, root: { dataset: { modernPane: 'reading' }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} };
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderPostReading(pgCtx37, mp37.pane);
  assert(
    mp37.modernBarEl.innerHTML.includes('1 / 3') &&
    /data-act="prev-post"[^>]*disabled/.test(mp37.modernBarEl.innerHTML) &&
    !/data-act="next-post"[^>]*disabled/.test(mp37.modernBarEl.innerHTML),
    `37c pager at first post must show "1 / 3" with prev disabled, got ${mp37.modernBarEl.innerHTML}`
  );
  tco.FeedView.module.actions['next-post'](pgCtx37);
  assert(pgStore37.selectedId === 'PG_2', `37c next-post must advance to PG_2, got ${pgStore37.selectedId}`);
  tco.FeedView.renderPostReading(pgCtx37, mp37.pane);
  assert(
    mp37.modernBarEl.innerHTML.includes('2 / 3') &&
    !/data-act="prev-post"[^>]*disabled/.test(mp37.modernBarEl.innerHTML) &&
    !/data-act="next-post"[^>]*disabled/.test(mp37.modernBarEl.innerHTML),
    '37c pager at middle post must show "2 / 3" with both buttons enabled'
  );
  tco.FeedView.module.actions['next-post'](pgCtx37);
  tco.FeedView.renderPostReading(pgCtx37, mp37.pane);
  assert(
    pgStore37.selectedId === 'PG_3' &&
    mp37.modernBarEl.innerHTML.includes('3 / 3') &&
    /data-act="next-post"[^>]*disabled/.test(mp37.modernBarEl.innerHTML),
    '37c pager at last post must show "3 / 3" with next disabled'
  );
  tco.FeedView.module.actions['prev-post'](pgCtx37);
  assert(pgStore37.selectedId === 'PG_2', `37c prev-post must return to PG_2, got ${pgStore37.selectedId}`);

  // 37d: Modern Inbox floating compose dock vs Classic Mail inline compose
  const dockView37 = new tco.MailboxView({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox', enableBetaFeatures: true });
  dockView37.mount();
  const dockEl37 = {
    innerHTML: '',
    cardClasses: new Set(),
    querySelector(sel) {
      if (sel === '.tco-compose-dock') {
        const cls = this.cardClasses;
        return {
          classList: {
            toggle(n, force) {
              const next = force === undefined ? !cls.has(n) : Boolean(force);
              if (next) cls.add(n); else cls.delete(n);
              return next;
            },
            contains(n) { return cls.has(n); }
          },
          querySelector() { return null; }
        };
      }
      return null;
    }
  };
  dockView37.store.readingOverlay = 'compose';
  dockView37.store.composeMode = 'new';
  dockView37.syncLayoutAttrs();
  assert(
    dockView37.root.dataset.modernPane === 'list',
    `37d modern compose must NOT override modernPane to reading, got ${dockView37.root.dataset.modernPane}`
  );
  assert(
    dockView37.skeletonMarkup().includes('id="tco-compose-dock"'),
    '37d skeletonMarkup must include #tco-compose-dock'
  );
  tco.FeedView.renderComposeDock({ store: dockView37.store, root: dockView37.root }, dockEl37);
  assert(
    dockEl37.innerHTML.includes('class="tco-compose-dock') &&
    dockEl37.innerHTML.includes('data-act="toggle-compose-min"') &&
    dockEl37.innerHTML.includes('data-act="close-compose"') &&
    dockEl37.innerHTML.includes('id="tco-compose-send"'),
    '37d modern renderComposeDock must render floating compose card'
  );
  tco.FeedView.toggleComposeMinimized({ store: dockView37.store, root: { querySelector: () => dockEl37 } });
  assert(
    dockEl37.cardClasses.has('is-minimized'),
    '37d toggleComposeMinimized must toggle .is-minimized on .tco-compose-dock'
  );
  const classicDockEl37 = { innerHTML: 'stale' };
  const classicStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'classic-mail', enableBetaFeatures: true });
  classicStore37.readingOverlay = 'compose';
  tco.FeedView.renderComposeDock({ store: classicStore37 }, classicDockEl37);
  assert(classicDockEl37.innerHTML === '', '37d classic-mail must keep #tco-compose-dock empty');
  const classicPane37 = { innerHTML: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, querySelector() { return null; } };
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderPostReading({ store: classicStore37, videoMirror: { stop() {}, isActive() { return false; } } }, classicPane37);
  assert(classicPane37.innerHTML.includes('tco-compose-wrap'), '37d classic-mail must keep inline compose inside #tco-reading');
  dockView37.unmount();

  // 37e: Per-folder scroll memory
  const scStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox' });
  scStore37.upsertEntities({
    posts: [
      tco.Schema.createPostRecord({ id: 'SC_1', username: 'u', text: 'ForYou' }),
      tco.Schema.createPostRecord({ id: 'SC_2', username: 'u', text: 'Following' })
    ]
  });
  scStore37.commitFeed(['SC_1'], { append: false, feedKind: 'for_you' });
  scStore37.commitFeed(['SC_2'], { append: false, feedKind: 'following' });
  const scListEl = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; if (!v) this.children = []; },
    scrollTop: 320,
    isConnected: true,
    children: [],
    childNodes: [],
    appendChild() {},
    insertBefore(n) { this.children.push(n); return n; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const scRoot37 = { dataset: { modernPane: 'list' }, querySelector: (s) => (s === '#tco-list-scroll' ? scListEl : null) };
  scStore37.folder = 'for_you';
  scStore37.setActiveFeedKey('for_you', { silent: true });
  tco.FeedView.renderPostList({ store: scStore37, root: scRoot37 }, scListEl, [scStore37.getPost('SC_1')], { feedKey: 'for_you' });
  scListEl.scrollTop = 420;
  scStore37.folder = 'following';
  scStore37.setActiveFeedKey('following', { silent: true });
  tco.FeedView.renderPostList({ store: scStore37, root: scRoot37 }, scListEl, [scStore37.getPost('SC_2')], { feedKey: 'following' });
  assert(tco.FeedView.getFolderScrollTop('for_you') === 420, `37e expected for_you saved scroll 420, got ${tco.FeedView.getFolderScrollTop('for_you')}`);
  assert(scListEl.scrollTop === 0, `37e fresh following folder should start at 0, got ${scListEl.scrollTop}`);
  scListEl.scrollTop = 180;
  scStore37.folder = 'for_you';
  scStore37.setActiveFeedKey('for_you', { silent: true });
  tco.FeedView.renderPostList({ store: scStore37, root: scRoot37 }, scListEl, [scStore37.getPost('SC_1')], { feedKey: 'for_you' });
  assert(scListEl.scrollTop === 420, `37e returning to for_you must restore scroll 420, got ${scListEl.scrollTop}`);
  assert(tco.FeedView.getFolderScrollTop('following') === 180, `37e expected following saved scroll 180, got ${tco.FeedView.getFolderScrollTop('following')}`);
  // Guard: saveFolderScroll must NOT overwrite saved scroll when in modern reading pane
  scListEl.scrollTop = 0;
  tco.FeedView.saveFolderScroll({ store: scStore37, root: { dataset: { modernPane: 'reading' }, querySelector: () => scListEl } }, 'for_you');
  assert(tco.FeedView.getFolderScrollTop('for_you') === 420, '37e reading pane must NOT overwrite saved list scroll with 0');

  // 37f: / shortcut, safe HTML-escaping search highlight, toggle-unread-filter pill
  let searchFocused37 = false;
  let searchSelected37 = false;
  const mockSearchInp37 = {
    value: '',
    focus() { searchFocused37 = true; },
    select() { searchSelected37 = true; }
  };
  const keyView37 = new tco.MailboxView({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox' });
  keyView37.mount();
  const origQs37 = keyView37.root.querySelector;
  keyView37.root.querySelector = (sel) => (sel === '.tco-search-input' ? mockSearchInp37 : origQs37.call(keyView37.root, sel));
  keyView37.handleKeydown({ key: '/', ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {} });
  assert(searchFocused37 && searchSelected37, '37f pressing "/" must focus and select .tco-search-input');
  keyView37.unmount();

  const hlOut37 = tco.FeedView.highlightSearchText('A & B <x> "y"', 'a & b');
  assert(
    hlOut37 === '<mark class="tco-search-hl">A &amp; B</mark> &lt;x&gt; &quot;y&quot;',
    `37f highlightSearchText must safely escape HTML entities, got "${hlOut37}"`
  );

  const ufStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  ufStore37.folder = 'for_you';
  const ufHead37 = { innerHTML: '' };
  tco.FeedView.renderListHeader({ store: ufStore37 }, ufHead37);
  assert(ufHead37.innerHTML.includes('data-act="toggle-unread-filter"'), '37f renderListHeader must render .tco-unread-pill');
  tco.FeedView.module.actions['toggle-unread-filter']({ store: ufStore37, render() {} });
  assert(ufStore37.unreadOnly === true && ufStore37.filterMode === 'unread' && ufStore37.inboxTab === 'other', '37f toggle-unread-filter must enable unread filter');
  tco.FeedView.module.actions['toggle-unread-filter']({ store: ufStore37, render() {} });
  assert(ufStore37.unreadOnly === false && ufStore37.filterMode === 'all' && ufStore37.inboxTab === 'focused', '37f second toggle-unread-filter must reset to all/focused');

  // 37g: Compact popup HTML & help modal "/" shortcut
  const popupHtml37 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.html'), 'utf8');
  assert(
    /<details\s+class="card card-collapsible"\s+id="identity-details">/.test(popupHtml37) &&
    !/<details[^>]*id="identity-details"[^>]*\bopen\b/.test(popupHtml37) &&
    popupHtml37.includes('class="setting-row"'),
    '37g popup.html must collapse identity card by default and merge compact .setting-row layout'
  );
  const helpSlot37 = { innerHTML: '' };
  mView.chromeView.openHelp(new tco.Store({ ...tco.DEFAULT_CONFIG }), helpSlot37);
  assert(
    helpSlot37.innerHTML.includes('Focus search box') && helpSlot37.innerHTML.includes('>/</span>'),
    '37g help modal must list "/" search shortcut'
  );


  // 38. Saved & Liked GraphQL cursor pagination, liked tap filter & inner scroll fallback
  casesRun++;
  const savedPage1Batch = tco.RelayParser.normalizeRelayPayload({
    data: {
      xdt_text_app_viewer: {
        saved_media: {
          edges: [
            { node: { code: 'SP_1', pk: '701', taken_at: 1700001000, user: { username: 'alice' }, caption: { text: 'Saved 1' } } },
            { node: { code: 'SP_2', pk: '702', taken_at: 1700000900, user: { username: 'bob' }, caption: { text: 'Saved 2' } } }
          ],
          page_info: { end_cursor: 'CUR_SAVED_1', has_next_page: true }
        }
      }
    }
  }, { source: 'relay', friendlyName: 'BarcelonaSavedPageRefetchableQuery' }, { feedKey: 'saved', pathname: '/saved', source: 'relay' });
  assert(
    JSON.stringify(savedPage1Batch.collections.feedsByKey.saved) === JSON.stringify(['SP_1', 'SP_2']) &&
    savedPage1Batch.collections.feedPageInfoByKey.saved?.endCursor === 'CUR_SAVED_1' &&
    savedPage1Batch.collections.feedPageInfoByKey.saved?.hasNextPage === true,
    `36a saved_media page_info parse mismatch: ${JSON.stringify(savedPage1Batch.collections.feedPageInfoByKey)}`
  );

  const likedPage1Batch = tco.RelayParser.normalizeRelayPayload({
    data: {
      xdt_text_app_viewer: {
        liked_media: {
          edges: [
            { node: { code: 'LP_1', pk: '801', taken_at: 1700002000, user: { username: 'carol' }, caption: { text: 'Liked 1' } } }
          ],
          page_info: { end_cursor: 'CUR_LIKED_1', has_next_page: true }
        }
      }
    }
  }, { source: 'relay', friendlyName: 'BarcelonaLikedPageRefetchableQuery' }, { pathname: '/liked', source: 'relay' });
  assert(
    tco.RelayParser.hasLikedPayloadKeys({ data: { xdt_text_app_viewer: { liked_media: { edges: [] } } } }) === true &&
    JSON.stringify(likedPage1Batch.collections.feedsByKey.liked) === JSON.stringify(['LP_1']) &&
    likedPage1Batch.collections.feedPageInfoByKey.liked?.endCursor === 'CUR_LIKED_1' &&
    likedPage1Batch.collections.feedPageInfoByKey.liked?.hasNextPage === true,
    `36a liked_media page_info parse mismatch: ${JSON.stringify(likedPage1Batch.collections.feedPageInfoByKey)}`
  );

  // Preserve valid cursor when a later cursor-less batch arrives
  const keepCurStore36 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  keepCurStore36.ingestBatch(savedPage1Batch, { commitFeed: true, append: false });
  keepCurStore36.commitFeedPageInfo('saved', { endCursor: '' }, { silent: true });
  assert(
    keepCurStore36.getFeedPageInfo('saved')?.endCursor === 'CUR_SAVED_1' &&
    keepCurStore36.getFeedPageInfo('saved')?.hasNextPage === true,
    '36a store must preserve existing valid endCursor when incoming batch omits cursor'
  );

  // 36b & 36c: Isolated VM tests for /liked tap filter and fetchMoreFeed('saved') GraphQL append
  const pgFetchCalls36 = [];
  const pgSandbox36 = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Map, Set, WeakMap, WeakSet, Date, Math, RegExp, JSON, Promise, Array, Object, Number, String, Boolean, Error, TypeError, URLSearchParams,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/liked', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/liked' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
      body: { contains() { return false; } },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (String(sel).includes('script')) {
          return [{ textContent: '{"require":[["LSD",[],{"token":"lsd_pg_1"}],["DTSGInitialData",[],{"token":"dtsg_pg_1"}]]}' }];
        }
        return [];
      },
      addEventListener() {}, removeEventListener() {}
    },
    setTimeout: () => 0, clearTimeout: () => {},
    fetch(url, init) {
      pgFetchCalls36.push({ url, body: init?.body || '' });
      return Promise.resolve({
        ok: true,
        url: 'https://www.threads.com/api/graphql',
        text: () => Promise.resolve('for (;;);' + JSON.stringify({
          data: {
            xdt_text_app_viewer: {
              saved_media: {
                edges: [
                  { node: { code: 'SP_3', pk: '703', taken_at: 1700000800, user: { username: 'dave' }, caption: { text: 'Saved 3' } } }
                ],
                page_info: { end_cursor: 'CUR_SAVED_2', has_next_page: false }
              }
            }
          }
        }))
      });
    }
  };
  pgSandbox36.window = pgSandbox36;
  pgSandbox36.self = pgSandbox36;
  pgSandbox36.globalThis = pgSandbox36;
  const pgCtx36 = vm.createContext(pgSandbox36);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    const abs = path.join(EXTENSION_DIR, rel);
    new vm.Script(fs.readFileSync(abs, 'utf8'), { filename: rel }).runInContext(pgCtx36);
  }
  const pgTco36 = pgSandbox36.window.TCO;
  const pgLiveStore36 = new pgTco36.Store(pgTco36.DEFAULT_CONFIG);
  pgTco36.FeedAdapter.handleRelayTapMessage({
    meta: { ok: true, friendlyName: 'BarcelonaLikedPageRefetchableQuery', docId: '123456789', variables: { first: 4, after: 'INIT_L' } },
    payload: {
      data: {
        xdt_text_app_viewer: {
          liked_media: {
            edges: [
              { node: { code: 'LP_TAP_1', pk: '802', taken_at: 1700002100, user: { username: 'eve' }, caption: { text: 'Liked tap 1' } } }
            ],
            page_info: { end_cursor: 'CUR_LIKED_2', has_next_page: true }
          }
        }
      }
    }
  });
  assert(
    pgLiveStore36.collections.feedsByKey.liked.includes('LP_TAP_1') &&
    pgLiveStore36.getFeedPageInfo('liked')?.endCursor === 'CUR_LIKED_2',
    `36b /liked tap filter must accept BarcelonaLikedPageRefetchableQuery, got liked=${JSON.stringify(pgLiveStore36.collections.feedsByKey.liked)}`
  );

  pgLiveStore36.ingestBatch(savedPage1Batch, { commitFeed: true, append: false });
  const pgFetchPromise = pgTco36.FeedAdapter.fetchMoreFeed('saved');
  const pgParams = new URLSearchParams(pgFetchCalls36[0]?.body || '');
  const pgVars = JSON.parse(pgParams.get('variables') || '{}');
  assert(
    pgFetchPromise && typeof pgFetchPromise.then === 'function' &&
    pgFetchCalls36.length === 1 &&
    pgFetchCalls36[0].url.endsWith('/api/graphql') &&
    pgParams.get('doc_id') === '42109323065333184' &&
    pgParams.get('fb_api_req_friendly_name') === 'BarcelonaSavedPageRefetchableQuery' &&
    pgParams.get('lsd') === 'lsd_pg_1' &&
    pgParams.get('fb_dtsg') === 'dtsg_pg_1' &&
    pgVars.after === 'CUR_SAVED_1',
    `36c fetchMoreFeed("saved") request mismatch: calls=${pgFetchCalls36.length} params=${pgParams.toString()}`
  );
  // Simulate page 2 append into the same live store (matching fetchMoreFeed's append: true contract)
  const savedPage2Batch = pgTco36.RelayParser.normalizeRelayPayload({
    data: {
      xdt_text_app_viewer: {
        saved_media: {
          edges: [
            { node: { code: 'SP_3', pk: '703', taken_at: 1700000800, user: { username: 'dave' }, caption: { text: 'Saved 3' } } }
          ],
          page_info: { end_cursor: 'CUR_SAVED_2', has_next_page: false }
        }
      }
    }
  }, { source: 'relay', friendlyName: 'BarcelonaSavedPageRefetchableQuery' }, { feedKey: 'saved', pathname: '/saved', source: 'relay' });
  pgLiveStore36.ingestBatch(savedPage2Batch, { commitFeed: true, append: true });
  assert(
    JSON.stringify(pgLiveStore36.collections.feedsByKey.saved) === JSON.stringify(['SP_1', 'SP_2', 'SP_3']) &&
    pgLiveStore36.getFeedPageInfo('saved')?.endCursor === 'CUR_SAVED_2' &&
    pgLiveStore36.getFeedPageInfo('saved')?.hasNextPage === false,
    `36c saved page 2 append mismatch: saved=${JSON.stringify(pgLiveStore36.collections.feedsByKey.saved)} pi=${JSON.stringify(pgLiveStore36.getFeedPageInfo('saved'))}`
  );

  // 36d: Footer hides Load More when exhausted and avoids go-home when saved has valid endCursor
  const ftStore36 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  ftStore36.ingestBatch(savedPage1Batch, { commitFeed: true, append: false });
  ftStore36.folder = 'saved';
  ftStore36.setActiveFeedKey('saved', { silent: true });
  const ftScroll36 = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; if (!v) this.children = []; },
    scrollTop: 0,
    children: [],
    appendChild() {},
    insertBefore(n) { this.children.push(n); return n; },
    querySelectorAll() { return []; }
  };
  const origGetKind36 = tco.Extractor.getPageFeedKind;
  tco.Extractor.getPageFeedKind = () => 'other';
  const renderedBlocks36 = [];
  const origPatch36 = tco.Dom.patchKeyedChildren;
  tco.Dom.patchKeyedChildren = (_el, items) => { renderedBlocks36.length = 0; renderedBlocks36.push(...(items || [])); };
  try {
    tco.FeedView.renderPostList({ store: ftStore36 }, ftScroll36, ftStore36.getFeedPosts('saved'), { feedKey: 'saved', allowLoadMore: true });
    const footerOpen = renderedBlocks36.find((b) => b.key === 'footer');
    assert(footerOpen && footerOpen.html.includes('data-act="load-more"'), '36d saved with valid cursor must render data-act="load-more" even off-route');
    ftStore36.commitFeedPageInfo('saved', { endCursor: '', hasNextPage: false }, { silent: true });
    tco.FeedView.renderPostList({ store: ftStore36 }, ftScroll36, ftStore36.getFeedPosts('saved'), { feedKey: 'saved', allowLoadMore: true });
    const footerDone = renderedBlocks36.find((b) => b.key === 'footer');
    assert(!footerDone, '36d saved with hasNextPage=false must omit Load More footer');
  } finally {
    tco.Extractor.getPageFeedKind = origGetKind36;
    tco.Dom.patchKeyedChildren = origPatch36;
  }

  // 36e: Cross-folder anti-pollution (string values must NOT trigger hasSaved/hasLikedPayloadKeys)
  const savedWithLikedStr = {
    data: {
      nav_chain: 'BarcelonaLikedColumnPage',
      xdt_text_app_viewer: {
        saved_media: {
          edges: [{ node: { code: 'ONLY_SV', pk: '901', taken_at: 1700003000, user: { username: 's' }, caption: { text: 'Saved only' } } }],
          page_info: { end_cursor: 'CUR_SV_ONLY', has_next_page: true }
        }
      }
    }
  };
  assert(
    tco.RelayParser.hasSavedPayloadKeys(savedWithLikedStr) === true &&
    tco.RelayParser.hasLikedPayloadKeys(savedWithLikedStr) === false &&
    tco.RelayParser.inferFeedKey({ friendlyName: '' }, '/', savedWithLikedStr) === 'saved',
    '36e saved_media with BarcelonaLiked string must classify strictly as saved'
  );
  const likedWithSavedStr = {
    data: {
      nav_chain: 'BarcelonaSavedColumnPage',
      xdt_text_app_viewer: {
        liked_media: {
          edges: [{ node: { code: 'ONLY_LK', pk: '902', taken_at: 1700003100, user: { username: 'l' }, caption: { text: 'Liked only' } } }],
          page_info: { end_cursor: 'CUR_LK_ONLY', has_next_page: true }
        }
      }
    }
  };
  assert(
    tco.RelayParser.hasLikedPayloadKeys(likedWithSavedStr) === true &&
    tco.RelayParser.hasSavedPayloadKeys(likedWithSavedStr) === false &&
    tco.RelayParser.inferFeedKey({ friendlyName: '' }, '/', likedWithSavedStr) === 'liked',
    '36e liked_media with BarcelonaSaved string must classify strictly as liked'
  );

  // 36f: strictCollection isolates matching subtree and rejects missing collection
  const mixedBatch36f = tco.RelayParser.normalizeRelayPayload({
    data: {
      unrelated_feed: {
        edges: [{ node: { code: 'UNREL_1', pk: '903', taken_at: 1700003200, user: { username: 'x' }, caption: { text: 'Ignore me' } } }]
      },
      xdt_text_app_viewer: {
        liked_media: {
          edges: [{ node: { code: 'ONLY_LK_2', pk: '904', taken_at: 1700003300, user: { username: 'l' }, caption: { text: 'Keep me' } } }],
          page_info: { end_cursor: 'CUR_LK_STRICT', has_next_page: true }
        }
      }
    }
  }, { source: 'relay' }, { feedKey: 'liked', strictCollection: true, source: 'relay' });
  assert(
    JSON.stringify(mixedBatch36f.collections.feedsByKey.liked) === JSON.stringify(['ONLY_LK_2']) &&
    !mixedBatch36f.entities.posts.UNREL_1,
    `36f strictCollection must isolate liked_media subtree, got liked=${JSON.stringify(mixedBatch36f.collections.feedsByKey.liked)}`
  );
  const emptyStrict36f = tco.RelayParser.normalizeRelayPayload({
    data: {
      unrelated_feed: {
        edges: [{ node: { code: 'UNREL_2', pk: '905', taken_at: 1700003400, user: { username: 'x' }, caption: { text: 'Ignore me too' } } }]
      }
    }
  }, { source: 'relay' }, { feedKey: 'saved', strictCollection: true, source: 'relay' });
  assert(
    Object.keys(emptyStrict36f.entities.posts).length === 0 &&
    !(emptyStrict36f.collections.feedsByKey.saved || []).length,
    '36f strictCollection without matching key must return empty batch'
  );

  // 36g: Nested child page_info (has_next_page: false) must NOT overwrite main collection page_info
  const nestedPiBatch36g = tco.RelayParser.normalizeRelayPayload({
    data: {
      xdt_text_app_viewer: {
        saved_media: {
          edges: [{
            node: {
              code: 'NEST_PI_1',
              pk: '906',
              taken_at: 1700003500,
              user: { username: 'n' },
              caption: { text: 'Parent' },
              reply_connection: {
                edges: [],
                page_info: { end_cursor: null, has_next_page: false }
              }
            }
          }],
          page_info: { end_cursor: 'CUR_2', has_next_page: true }
        }
      }
    }
  }, { source: 'relay', friendlyName: 'BarcelonaSavedPageRefetchableQuery' }, { feedKey: 'saved', strictCollection: true, source: 'relay' });
  assert(
    nestedPiBatch36g.collections.feedPageInfoByKey.saved?.endCursor === 'CUR_2' &&
    nestedPiBatch36g.collections.feedPageInfoByKey.saved?.hasNextPage === true,
    `36g nested page_info must not overwrite main cursor, got ${JSON.stringify(nestedPiBatch36g.collections.feedPageInfoByKey.saved)}`
  );

  // 36h: Multi-page fetchMoreFeed (Page 1 -> Page 2 -> Page 3) with stale DOM script holding CUR_1
  const mpCalls36h = [];
  const staleDomScript = JSON.stringify({
    require: [[
      ['LSD', [], { token: 'lsd_mp_1' }],
      ['DTSGInitialData', [], { token: 'dtsg_mp_1' }]
    ]],
    data: {
      xdt_text_app_viewer: {
        saved_media: {
          edges: [{ node: { code: 'SP_STALE', pk: '910', taken_at: 1700004000, user: { username: 'a' }, caption: { text: 'Stale' } } }],
          page_info: { end_cursor: 'CUR_1', has_next_page: true }
        },
        liked_media: {
          edges: [{ node: { code: 'LP_STALE', pk: '920', taken_at: 1700004000, user: { username: 'a' }, caption: { text: 'Stale' } } }],
          page_info: { end_cursor: 'CUR_L1', has_next_page: true }
        }
      }
    }
  });
  const mpSandbox36h = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Map, Set, WeakMap, WeakSet, Date, Math, RegExp, JSON, Promise, Array, Object, Number, String, Boolean, Error, TypeError, URLSearchParams,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/saved', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/saved' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
      body: { contains() { return false; } },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (String(sel).includes('script')) return [{ textContent: staleDomScript }];
        return [];
      },
      addEventListener() {}, removeEventListener() {}
    },
    setTimeout: () => 0, clearTimeout: () => {},
    fetch(url, init) {
      mpCalls36h.push({ url, body: init?.body || '' });
      return Promise.resolve({ ok: true, url: 'https://www.threads.com/api/graphql', text: () => Promise.resolve('{}') });
    }
  };
  mpSandbox36h.window = mpSandbox36h;
  mpSandbox36h.self = mpSandbox36h;
  mpSandbox36h.globalThis = mpSandbox36h;
  const mpCtx36h = vm.createContext(mpSandbox36h);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(mpCtx36h);
  }
  const mpTco = mpSandbox36h.window.TCO;
  const mpStore = new mpTco.Store(mpTco.DEFAULT_CONFIG);
  // Saved: Page 1 -> Page 2 -> Page 3 (note: stale DOM still holds CUR_1!)
  mpStore.ingestBatch(mpTco.RelayParser.normalizeRelayPayload({
    data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: { code: 'MP_S1', pk: '951', taken_at: 1700005000, user: { username: 'u' }, caption: { text: 'S1' } } }], page_info: { end_cursor: 'CUR_1', has_next_page: true } } } }
  }, null, { feedKey: 'saved', strictCollection: true }), { commitFeed: true, append: false });
  mpTco.FeedAdapter.fetchMoreFeed('saved');
  const sCall1 = new URLSearchParams(mpCalls36h[0]?.body || '');
  // Simulate Page 2 response ingested with CUR_2, then clear loading flag so 2nd call proceeds
  mpStore.ingestBatch(mpTco.RelayParser.normalizeRelayPayload({
    data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: { code: 'MP_S2', pk: '952', taken_at: 1700004900, user: { username: 'u' }, caption: { text: 'S2' } } }], page_info: { end_cursor: 'CUR_2', has_next_page: true } } } }
  }, null, { feedKey: 'saved', strictCollection: true }), { commitFeed: true, append: true });
  // Also ensure in-flight doesn't block synchronous second test by using liked for clean second test or checking doc_id/cursor
  mpTco.FeedAdapter.fetchMoreFeed('liked'); // first hydrates CUR_L1 from DOM? No, let's seed CUR_L1 explicitly:
  assert(
    sCall1.get('doc_id') === '42109323065333184' &&
    JSON.parse(sCall1.get('variables') || '{}').after === 'CUR_1' &&
    !mpStore.collections.feedsByKey.saved.includes('SP_STALE'),
    `36h saved page 1->2 call mismatch: ${sCall1.toString()}`
  );
  // Seed liked Page 1 & verify DEFAULT_LIKED_PAGE_QUERY docId 29251222114573202 + append
  const mpCalls36h2 = [];
  mpSandbox36h.fetch = (url, init) => {
    mpCalls36h2.push({ url, body: init?.body || '' });
    return Promise.resolve({ ok: true, url: 'https://www.threads.com/api/graphql', text: () => Promise.resolve('{}') });
  };
  const mpSandbox36hB = { ...mpSandbox36h, window: null, self: null, globalThis: null };
  mpSandbox36hB.window = mpSandbox36hB;
  mpSandbox36hB.self = mpSandbox36hB;
  mpSandbox36hB.globalThis = mpSandbox36hB;
  const mpCtx36hB = vm.createContext(mpSandbox36hB);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(mpCtx36hB);
  }
  const mpTcoB = mpSandbox36hB.window.TCO;
  const mpStoreB = new mpTcoB.Store(mpTcoB.DEFAULT_CONFIG);
  mpStoreB.ingestBatch(mpTcoB.RelayParser.normalizeRelayPayload({
    data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: { code: 'MP_S1', pk: '961', taken_at: 1700005000, user: { username: 'u' }, caption: { text: 'S1' } } }, { node: { code: 'MP_S2', pk: '962', taken_at: 1700004900, user: { username: 'u' }, caption: { text: 'S2' } } }], page_info: { end_cursor: 'CUR_2', has_next_page: true } } } }
  }, null, { feedKey: 'saved', strictCollection: true }), { commitFeed: true, append: true });
  mpTcoB.FeedAdapter.fetchMoreFeed('saved');
  const sCall2 = new URLSearchParams(mpCalls36h2[0]?.body || '');
  assert(
    sCall2.get('doc_id') === '42109323065333184' &&
    JSON.parse(sCall2.get('variables') || '{}').after === 'CUR_2',
    `36h saved page 2->3 MUST send CUR_2 (not stale DOM CUR_1), got ${sCall2.toString()}`
  );
  mpStoreB.ingestBatch(mpTcoB.RelayParser.normalizeRelayPayload({
    data: { xdt_text_app_viewer: { liked_media: { edges: [{ node: { code: 'MP_L1', pk: '971', taken_at: 1700005100, user: { username: 'u' }, caption: { text: 'L1' } } }], page_info: { end_cursor: 'CUR_L2', has_next_page: true } } } }
  }, null, { feedKey: 'liked', strictCollection: true }), { commitFeed: true, append: false });
  mpTcoB.FeedAdapter.fetchMoreFeed('liked');
  const lCall2 = new URLSearchParams(mpCalls36h2[1]?.body || '');
  assert(
    lCall2.get('doc_id') === '29251222114573202' &&
    JSON.parse(lCall2.get('variables') || '{}').after === 'CUR_L2',
    `36h liked page 2->3 MUST send doc_id 29251222114573202 and CUR_L2, got ${lCall2.toString()}`
  );

  // 39. DM media temporary unlock re-render, re-blur & Lightbox lookup
  casesRun++;
  const dmStore37 = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: true, enableBetaFeatures: true });
  const dmMsg37 = tco.Schema.createDmMessageRecord({
    id: 'DM_IMG_37',
    kind: 'message',
    isSelf: false,
    text: '',
    timestamp: 1700006000000,
    hasMedia: true,
    media: [{
      type: 'image',
      url: 'https://cdn.example.com/full.jpg',
      thumbUrl: 'https://cdn.example.com/thumb.jpg',
      alt: 'Photo'
    }]
  });
  dmStore37.upsertDmData({
    threads: [tco.Schema.createDmThreadRecord({ id: 'TID_37', name: 'Alex', lastActivityAt: 1700006000000 })],
    messagesByThreadId: { TID_37: [dmMsg37] },
    activeThreadId: 'TID_37'
  });
  dmStore37.dmActiveThreadId = 'TID_37';
  dmStore37.dmChat = { threadId: 'TID_37', partnerName: 'Alex', canReply: true, messages: [dmMsg37] };

  const dmListEl37 = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; if (!v) this.children = []; },
    children: [],
    childNodes: [],
    appendChild() {},
    insertBefore(n) { this.children.push(n); return n; },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  const dmScrollEl37 = { scrollTop: 120, scrollHeight: 400, clientHeight: 200, isConnected: true, querySelectorAll() { return []; }, querySelector() { return null; } };
  const dmBannerEl37 = { innerHTML: '' };
  const dmOlderEl37 = { innerHTML: '' };
  const dmSubjEl37 = { textContent: '' };
  const dmViewEl37 = {
    dataset: { tid: 'TID_37' },
    querySelector(sel) {
      if (sel === '.tco-dm-scroll') return dmScrollEl37;
      if (sel === '.tco-dm-list') return dmListEl37;
      if (sel === '.tco-dm-banner') return dmBannerEl37;
      if (sel === '.tco-dm-older-slot') return dmOlderEl37;
      if (sel === '.tco-subject-text') return dmSubjEl37;
      return null;
    },
    querySelectorAll() { return []; }
  };
  const dmPane37 = {
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    querySelector(sel) { return sel === '.tco-dm-view' ? dmViewEl37 : null; }
  };
  const dmLightboxCalls37 = [];
  let dmListHtml37 = '';
  const origPatchDm37 = tco.Dom.patchKeyedChildren;
  const dmCtx37 = {
    store: dmStore37,
    root: { querySelector: () => null },
    videoMirror: { stop() {}, isActive() { return false; } },
    toast() {},
    openLightbox(imgs, idx) { dmLightboxCalls37.push({ imgs, idx }); },
    render() { tco.DmView.module.renderReading(dmCtx37, dmPane37); }
  };
  tco.Dom.patchKeyedChildren = (_el, items) => { dmListHtml37 = (items || []).map((it) => it.html).join(''); };
  try {
    tco.DmView.resetReadingCache();
    tco.DmView.module.renderReading(dmCtx37, dmPane37);
    assert(
      dmListHtml37.includes('tco-media-box blurred') &&
      dmListHtml37.includes('data-act="unlock-media"') &&
      dmListHtml37.includes('tco-media-mask'),
      `37a initial DM image must be blurred with unlock-media mask, got ${dmListHtml37}`
    );

    tco.DmView.module.actions['unlock-media'](dmCtx37, { dataset: { mkey: 'DM_IMG_37:0' } }, null);
    assert(
      !dmListHtml37.includes('tco-media-box blurred') &&
      !dmListHtml37.includes('tco-media-mask') &&
      dmListHtml37.includes('data-act="lightbox"') &&
      dmListHtml37.includes('tco-media-reblur-btn'),
      `37b unlock-media must re-render DM image unblurred with lightbox + reblur button, got ${dmListHtml37}`
    );

    tco.DmView.module.actions.lightbox(dmCtx37, { dataset: { id: 'DM_IMG_37', idx: '0' } });
    tco.FeedView.module.actions.lightbox(dmCtx37, { dataset: { id: 'DM_IMG_37', idx: '0' } });
    assert(
      dmLightboxCalls37.length === 2 &&
      dmLightboxCalls37[0].imgs[0].url === 'https://cdn.example.com/full.jpg' &&
      dmLightboxCalls37[1].imgs[0].url === 'https://cdn.example.com/full.jpg',
      `37c clicking unlocked DM image must open lightbox from both dm-view and feed-view, got ${dmLightboxCalls37.length}`
    );

    tco.DmView.module.actions['unlock-media'](dmCtx37, { dataset: { mkey: 'DM_IMG_37:0' } }, null);
    assert(
      dmListHtml37.includes('tco-media-box blurred') &&
      dmListHtml37.includes('data-act="unlock-media"'),
      '37d second unlock-media click must re-blur DM image'
    );
  } finally {
    tco.Dom.patchKeyedChildren = origPatchDm37;
    tco.DmView.resetReadingCache();
  }

  // 40. Modern Inbox single-line row alignment, attachment placement, preview deduplication & rail height
  casesRun++;
  const dedup40 = tco.FeedView.computeModernListPreview;
  assert(typeof dedup40 === 'function', '40a computeModernListPreview must be exported on TCO.FeedView');
  assert(dedup40('湯圓', '湯圓') === '', '40a identical short single-line text must return empty preview');
  assert(dedup40('HAKONE', 'HAKONE') === '', '40a identical English text must return empty preview');
  assert(dedup40('暖笠笠🤩', '  暖笠笠🤩  ') === '', '40a whitespace-normalized identical text must return empty preview');
  assert(dedup40('First line', 'First line   Second line') === 'Second line', '40a prefix overlap must strip subject prefix');
  const longSubj40 = 'A'.repeat(72) + '…';
  assert(dedup40(longSubj40, 'A'.repeat(72) + ' tail content') === 'tail content', '40a truncated subject prefix must be stripped cleanly');
  assert(dedup40('Title', 'Body content here') === 'Body content here', '40a distinct multi-line preview must be preserved');
  assert(dedup40('— Leading', '— Leading rest') === 'rest', '40a leading em-dash must be stripped cleanly');
  assert(dedup40('Leading', '— Another line') === 'Another line', '40a standalone leading em-dash must be stripped');
  assert(dedup40('Shared 2 image attachment(s)', '(This message contains media attachments)') === '', '40a EN pure-media duplicate placeholder must return empty');
  assert(dedup40('傳送了 3 張圖片附件', '（此郵件包含多媒體附件）') === '', '40a zh-Hant pure-media duplicate placeholder must return empty');
  assert(dedup40('傳送了 1 段影片附件', '（此郵件包含多媒體附件）') === '', '40a zh-Hant pure-video duplicate placeholder must return empty');
  assert(dedup40('Shared 1 image attachment(s)', '@alice: quoted reply text') === '@alice: quoted reply text', '40a pure-media subject with quoted preview must preserve quote');
  assert(dedup40('Shared 1 image attachment(s)', 'FW: bob: shared text') === 'FW: bob: shared text', '40a pure-media subject with FW preview must preserve preview');

  const rowBlocks40 = [];
  const origPatch40 = tco.Dom.patchKeyedChildren;
  tco.Dom.patchKeyedChildren = (_el, blocks) => {
    rowBlocks40.length = 0;
    for (const b of blocks) rowBlocks40.push(b);
  };
  try {
    const mkScroll40 = () => ({ scrollTop: 0, clientHeight: 400, scrollHeight: 800, isConnected: true, innerHTML: '' });
    const now40 = Date.now();
    const pShort40 = tco.Schema.createPostRecord({ id: 'MI_S40', pk: '400001', username: 'short_u', text: '湯圓', timestamp: now40 });
    const pMulti40 = tco.Schema.createPostRecord({
      id: 'MI_M40',
      pk: '400002',
      username: 'multi_u',
      text: 'Main Subject\nExtra body preview',
      hasMedia: true,
      media: [{ type: 'image', url: 'https://example.com/a.jpg' }],
      timestamp: now40 - 1000
    });
    const pMedia40 = tco.Schema.createPostRecord({
      id: 'MI_P40',
      pk: '400003',
      username: 'media_u',
      text: '',
      hasMedia: true,
      media: [{ type: 'image', url: 'https://example.com/b.jpg' }],
      timestamp: now40 - 2000
    });

    const mStore40 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'modern-inbox', uiLang: 'en' });
    mStore40.folder = 'for_you';
    mStore40.activeFeedKind = 'for_you';
    const mBatch40 = tco.Schema.createStandardBatch('test-40', 'for_you');
    for (const p of [pShort40, pMulti40, pMedia40]) mBatch40.entities.posts[p.id] = p;
    mBatch40.collections.feedsByKey.for_you = [pShort40.id, pMulti40.id, pMedia40.id];
    mStore40.ingestBatch(mBatch40, { commitFeed: true, append: false });
    const mScroll40 = mkScroll40();
    tco.FeedView.renderPostList({ store: mStore40, root: {} }, mScroll40, [pShort40, pMulti40, pMedia40], { feedKey: 'for_you' });

    const shortHtml40 = rowBlocks40.find((b) => b.key === 'p:MI_S40')?.html || '';
    const multiHtml40 = rowBlocks40.find((b) => b.key === 'p:MI_M40')?.html || '';
    const mediaHtml40 = rowBlocks40.find((b) => b.key === 'p:MI_P40')?.html || '';
    const idxOrder40 = [
      'tco-row-star',
      'tco-row-sender',
      'tco-row-content',
      'tco-row-subject',
      'tco-row-preview',
      'tco-row-right',
      'tco-row-meta',
      'tco-row-att',
      'tco-row-time'
    ].map((cls) => multiHtml40.indexOf(cls));
    assert(
      idxOrder40.every((i) => i >= 0) && idxOrder40.every((v, i) => i === 0 || v > idxOrder40[i - 1]),
      `40b modern-inbox row DOM order must be star < sender < content < subject < preview < right < meta < att < time, got ${JSON.stringify(idxOrder40)}`
    );
    const topMatch40 = multiHtml40.match(/<div class="tco-row-top">([\s\S]*?)<\/div>/);
    assert(
      topMatch40 && !topMatch40[1].includes('tco-row-badges') && !topMatch40[1].includes('tco-row-att') && !topMatch40[1].includes('<svg'),
      '40b modern-inbox .tco-row-top must contain only sender with no clip icon or badges before subject'
    );
    assert(shortHtml40.includes('class="tco-row-preview is-empty"></span>'), '40b short duplicate row must mark preview .is-empty');
    assert(mediaHtml40.includes('class="tco-row-preview is-empty"></span>'), '40b pure-media row must mark generic placeholder preview .is-empty');
    assert(
      multiHtml40.includes('class="tco-row-preview">Extra body preview</span>') && !multiHtml40.includes('tco-row-preview is-empty'),
      '40b multi-line row must keep non-empty preview without .is-empty'
    );

    const cStore40 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'classic-mail', uiLang: 'en' });
    cStore40.folder = 'for_you';
    cStore40.activeFeedKind = 'for_you';
    const cBatch40 = tco.Schema.createStandardBatch('test-40c', 'for_you');
    cBatch40.entities.posts[pShort40.id] = pShort40;
    cBatch40.collections.feedsByKey.for_you = [pShort40.id];
    cStore40.ingestBatch(cBatch40, { commitFeed: true, append: false });
    const cScroll40 = mkScroll40();
    tco.FeedView.renderPostList({ store: cStore40, root: {} }, cScroll40, [pShort40], { feedKey: 'for_you' });
    const cShortHtml40 = rowBlocks40.find((b) => b.key === 'p:MI_S40')?.html || '';
    assert(
      cShortHtml40.includes('tco-row-mid') &&
      cShortHtml40.includes('tco-row-badges') &&
      cShortHtml40.includes('<div class="tco-row-preview">湯圓</div>') &&
      !cShortHtml40.includes('tco-row-star') &&
      !cShortHtml40.includes('tco-row-content') &&
      !cShortHtml40.includes('tco-row-meta'),
      '40c classic-mail row markup and preview must remain unchanged'
    );
  } finally {
    tco.Dom.patchKeyedChildren = origPatch40;
  }

  const css40 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  assert(
    css40.includes('#tco-app-root[data-theme="modern-inbox"][data-modern-pane="list"] .tco-row-content') &&
    css40.includes('#tco-app-root[data-theme="modern-inbox"][data-modern-pane="list"] .tco-row-preview.is-empty') &&
    css40.includes('#tco-app-root[data-theme="modern-inbox"][data-modern-pane="list"] .tco-row-right') &&
    css40.includes('#tco-app-root[data-theme="modern-inbox"][data-modern-pane="list"] .tco-row:hover .tco-row-meta') &&
    /#tco-app-root\[data-theme="modern-inbox"\]\s*\.tco-rail\s*\{[^}]*overflow-y:\s*auto/s.test(css40) &&
    css40.includes('@media (max-height: 680px)'),
    '40d styles.css must scope single-line alignment rules and allow short-viewport rail scroll'
  );

  // 41. Direct GraphQL Like/Unlike mutations with built-in doc_ids, token hydration, requestData hygiene & liked folder sync/rollback
  casesRun++;
  const mkSyncThenable = (val, rejected = false) => ({
    then(onFulfilled, onRejected) {
      try {
        const next = rejected
          ? (onRejected ? onRejected(val) : val)
          : (onFulfilled ? onFulfilled(val) : val);
        if (rejected && !onRejected) return mkSyncThenable(val, true);
        if (next && typeof next.then === 'function') return next;
        return mkSyncThenable(next, false);
      } catch (err) {
        return mkSyncThenable(err, true);
      }
    },
    catch(onRejected) {
      return this.then(undefined, onRejected);
    },
    finally(onFinally) {
      if (typeof onFinally === 'function') onFinally();
      return this;
    }
  });
  const likeCalls41 = [];
  let likeFetchImpl41 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable('for (;;);{"data":{"xdt_like_media":{"ok":true}}}')
  });
  let domClicked41 = false;
  const lkSandbox41 = {
    console,
    URL,
    URLSearchParams,
    RegExp,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    fetch: (url, init) => {
      likeCalls41.push({ url, init });
      return likeFetchImpl41(url, init);
    },
    document: {
      body: { contains: () => true },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (String(sel).includes('script')) {
          return [{
            textContent: '{"LSD":[],"token_unused":1} ["LSD",[],{"token":"lsd_lk_41"}] ["DTSGInitialData",[],{"token":"dtsg_lk_41"}]'
          }];
        }
        return [];
      },
      createElement: () => ({ click() { domClicked41 = true; } })
    },
    window: null,
    self: null,
    globalThis: null
  };
  lkSandbox41.window = lkSandbox41;
  lkSandbox41.self = lkSandbox41;
  lkSandbox41.globalThis = lkSandbox41;
  const lkCtx41 = vm.createContext(lkSandbox41);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    const abs = path.join(EXTENSION_DIR, rel);
    new vm.Script(fs.readFileSync(abs, 'utf8'), { filename: rel }).runInContext(lkCtx41);
  }
  const lkTco41 = lkSandbox41.window.TCO;
  const lkStore41 = new lkTco41.Store(lkTco41.DEFAULT_CONFIG);
  const lkPost41 = lkTco41.Schema.createPostRecord({
    id: 'LK_41',
    pk: '3751234567890_99',
    username: 'liker41',
    text: 'Test like post',
    likes: 10,
    likesLabel: '10',
    isLiked: false
  });
  const lkBatch41 = lkTco41.Schema.createStandardBatch('test-41', 'for_you');
  lkBatch41.entities.posts.LK_41 = lkPost41;
  lkBatch41.collections.feedsByKey.for_you = ['LK_41'];
  lkStore41.ingestBatch(lkBatch41, { commitFeed: true, append: false });

  // 41a: built-in Like mutation without prior session cache + eager token hydration + liked folder sync
  lkStore41.applyOptimisticLike('LK_41', true, 11, 4500, '11');
  assert(
    lkStore41.collections.feedsByKey.liked?.[0] === 'LK_41' &&
    lkStore41.getPost('LK_41')?.viewerState?.isLiked === true,
    '41a applyOptimisticLike must prepend LK_41 to feedsByKey.liked'
  );
  let res41a = null;
  lkTco41.FeedAdapter.toggleLike('LK_41', true).then((r) => { res41a = r; });
  const p41a = new URLSearchParams(likeCalls41[0]?.init?.body || '');
  const v41a = JSON.parse(p41a.get('variables') || '{}');
  assert(
    likeCalls41.length === 1 &&
    p41a.get('doc_id') === '30280654201621603' &&
    p41a.get('fb_api_req_friendly_name') === 'useTHLikeMutationLikeMutation' &&
    p41a.get('lsd') === 'lsd_lk_41' &&
    p41a.get('fb_dtsg') === 'dtsg_lk_41' &&
    v41a.mediaID === '3751234567890' &&
    v41a.requestData?.container_module === 'ig_text_feed_timeline' &&
    v41a.requestData?.source_of_like === 'button' &&
    v41a.requestData?.client_position === 0 &&
    v41a.requestData?.query_text === null &&
    v41a.requestData?.search_session_id === null &&
    v41a.requestData?.serp_session_id === null &&
    !Object.prototype.hasOwnProperty.call(v41a.requestData || {}, 'logging_info_token') &&
    !Object.prototype.hasOwnProperty.call(v41a.requestData || {}, 'nav_chain') &&
    res41a?.ok === true &&
    res41a?.via === 'graphql' &&
    !domClicked41,
    `41a built-in Like mutation mismatch: res=${JSON.stringify(res41a)} params=${p41a.toString()}`
  );

  // 41b: polluted Like mutation tap must not pollute feed lists and stale tokens must be stripped
  const forYouBefore41b = (lkStore41.collections.feedsByKey.for_you || []).slice();
  lkTco41.FeedAdapter.handleRelayTapMessage({
    meta: {
      ok: true,
      friendlyName: 'useTHLikeMutationLikeMutation',
      docId: '30280654201621603',
      variables: {
        mediaID: '9999999999',
        requestData: {
          container_module: 'ig_text_feed_timeline',
          logging_info_token: 'STALE_LOG_TOKEN',
          nav_chain: 'BAD_NAV_CHAIN'
        }
      }
    },
    payload: {
      data: {
        mediaData: {
          edges: [{ node: { code: 'POLLUTED_FEED_ID', pk: '9999999999', user: { username: 'bad' }, caption: { text: 'bad' } } }]
        }
      }
    }
  });
  assert(
    JSON.stringify(lkStore41.collections.feedsByKey.for_you) === JSON.stringify(forYouBefore41b) &&
    !lkStore41.entities.posts.POLLUTED_FEED_ID,
    '41b Like mutation tap must not ingest payload into feeds'
  );
  likeCalls41.length = 0;
  lkTco41.FeedAdapter.toggleLike('LK_41', true);
  const v41b = JSON.parse(new URLSearchParams(likeCalls41[0]?.init?.body || '').get('variables') || '{}');
  assert(
    !Object.prototype.hasOwnProperty.call(v41b.requestData || {}, 'logging_info_token') &&
    !Object.prototype.hasOwnProperty.call(v41b.requestData || {}, 'nav_chain'),
    '41b toggleLike must strip stale logging_info_token and nav_chain from cached requestData'
  );

  // 41c: built-in Unlike mutation without prior unlikeQuery cache
  likeCalls41.length = 0;
  let res41c = null;
  lkTco41.FeedAdapter.toggleLike('LK_41', false).then((r) => { res41c = r; });
  const p41c = new URLSearchParams(likeCalls41[0]?.init?.body || '');
  const v41c = JSON.parse(p41c.get('variables') || '{}');
  assert(
    likeCalls41.length === 1 &&
    p41c.get('doc_id') === '41866168996315153' &&
    p41c.get('fb_api_req_friendly_name') === 'useTHLikeMutationUnlikeMutation' &&
    v41c.mediaID === '3751234567890' &&
    !Object.prototype.hasOwnProperty.call(v41c.requestData || {}, 'logging_info_token') &&
    !Object.prototype.hasOwnProperty.call(v41c.requestData || {}, 'nav_chain') &&
    res41c?.ok === true &&
    res41c?.via === 'graphql',
    `41c built-in Unlike mutation mismatch: res=${JSON.stringify(res41c)} params=${p41c.toString()}`
  );

  // 41d: /login redirect returns session_expired and rolls back isLiked, likes & liked list; HTTP 500 returns graphql_error with no DOM fallback
  lkStore41.reconcileLikeMutation('LK_41', { ok: true, liked: false, likes: 10, likesLabel: '10' });
  assert(!lkStore41.collections.feedsByKey.liked.includes('LK_41'), '41d setup must start unliked');
  lkStore41.applyOptimisticLike('LK_41', true, 11, 4500, '11');
  likeFetchImpl41 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/login?next=%2F',
    text: () => mkSyncThenable('')
  });
  let res41d = null;
  lkTco41.FeedAdapter.toggleLike('LK_41', true).then((r) => { res41d = r; });
  assert(
    res41d?.ok === false &&
    res41d?.reason === 'session_expired' &&
    lkStore41.getPost('LK_41')?.viewerState?.isLiked === false &&
    lkStore41.getPost('LK_41')?.metrics?.likes === 10 &&
    !lkStore41.collections.feedsByKey.liked.includes('LK_41'),
    `41d /login redirect must return session_expired and roll back liked state/list, got ${JSON.stringify(res41d)}`
  );

  lkStore41.applyOptimisticLike('LK_41', true, 11, 4500, '11');
  likeFetchImpl41 = () => mkSyncThenable({
    ok: false,
    status: 500,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable('Internal error')
  });
  let res41e = null;
  lkTco41.FeedAdapter.toggleLike('LK_41', true).then((r) => { res41e = r; });
  assert(
    res41e?.ok === false &&
    res41e?.reason === 'graphql_error' &&
    lkStore41.getPost('LK_41')?.viewerState?.isLiked === false &&
    !lkStore41.collections.feedsByKey.liked.includes('LK_41') &&
    !domClicked41,
    `41e HTTP 500 must return graphql_error, roll back, and never fall back to DOM click, got ${JSON.stringify(res41e)}`
  );

  // 42. Unlike removes post from Liked list immediately, blocks stale cache resurrection (Liked & Saved), and supports re-like/rollback
  casesRun++;
  const lkBatch42 = tco.RelayParser.normalizeRelayPayload({
    data: {
      xdt_text_app_viewer: {
        liked_media: {
          edges: [
            { node: { code: 'LK_IMP_42', pk: '420001', taken_at: 1730001001, user: { username: 'alice42' }, caption: { text: 'Implicit liked post' } } },
            { node: { code: 'LK_EXP_F_42', pk: '420002', taken_at: 1730001002, user: { username: 'bob42' }, caption: { text: 'Explicit unliked post' }, has_liked: false } }
          ]
        }
      }
    }
  }, null, { feedKey: 'liked', source: 'relay' });
  assert(
    lkBatch42.entities.posts.LK_IMP_42?.viewerState?.isLiked === true &&
    lkBatch42.entities.posts.LK_EXP_F_42?.viewerState?.isLiked === false,
    '42a /liked feed should auto-mark posts without explicit has_liked:false as isLiked:true'
  );

  // 42b: Unlike via actions.like removes row immediately, updates badge & keeps reading post visible
  const lkStore42 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  lkStore42.ingestBatch(lkBatch42, { commitFeed: true, append: false });
  lkStore42.folder = 'liked';
  lkStore42.setActiveFeedKey('liked', { silent: true });
  lkStore42.selectedId = 'LK_IMP_42';
  const renderedParts42 = [];
  const origToggleLike42 = tco.Extractor.toggleLike;
  tco.Extractor.toggleLike = () => mkSyncThenable({ ok: true, via: 'graphql' });
  try {
    const lkCtx42 = {
      store: lkStore42,
      root: { querySelector: () => null },
      toast() {},
      render(parts) { renderedParts42.push(Array.isArray(parts) ? parts.slice() : parts); }
    };
    assert(
      lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42'),
      '42b setup: LK_IMP_42 must be in liked feed'
    );
    tco.FeedView.module.actions.like(lkCtx42, { dataset: { id: 'LK_IMP_42' } });
    assert(
      !lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42') &&
      !lkStore42.getFolderFeedIds('liked').includes('LK_IMP_42') &&
      !tco.Nav.getVisiblePosts(lkStore42, 'liked').some((p) => p.id === 'LK_IMP_42') &&
      lkStore42.unlikedPostIds.has('LK_IMP_42') &&
      lkStore42.getPost('LK_IMP_42')?.viewerState?.isLiked === false &&
      renderedParts42.some((p) => Array.isArray(p) && p.includes('folders') && p.includes('list') && p.includes('reading') && p.includes('status')),
      '42b actions.like unlike must immediately drop post from liked getters, trigger folders/list/reading/status render, and keep post readable with isLiked:false'
    );
    const likedFolder42 = tco.Nav.getFolder('liked');
    assert(
      !likedFolder42.getBadge(lkStore42),
      `42b Liked badge must clear after unliking last post, got ${JSON.stringify(likedFolder42.getBadge(lkStore42))}`
    );

    // 42c: Re-ingesting stale /liked batch must NOT resurrect LK_IMP_42
    lkStore42.reconcileLikeMutation('LK_IMP_42', { ok: true, isLiked: false });
    const staleLiked42 = tco.RelayParser.normalizeRelayPayload({
      data: {
        xdt_text_app_viewer: {
          liked_media: {
            edges: [
              { node: { code: 'LK_IMP_42', pk: '420001', taken_at: 1730001001, user: { username: 'alice42' }, caption: { text: 'Implicit liked post' }, has_liked: true } }
            ]
          }
        }
      }
    }, null, { feedKey: 'liked', source: 'relay' });
    lkStore42.ingestBatch(staleLiked42, { commitFeed: true, append: false });
    assert(
      !lkStore42.collections.feedsByKey.liked.includes('LK_IMP_42') &&
      !lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42') &&
      lkStore42.getPost('LK_IMP_42')?.viewerState?.isLiked === false,
      '42c stale /liked batch must not resurrect unliked post or flip isLiked back to true'
    );

    // 42d: Re-liking clears unlikedPostIds and prepends back to liked list
    lkStore42.applyOptimisticLike('LK_IMP_42', true);
    assert(
      !lkStore42.unlikedPostIds.has('LK_IMP_42') &&
      lkStore42.collections.feedsByKey.liked[0] === 'LK_IMP_42' &&
      lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42'),
      '42d re-liking must clear unlikedPostIds and prepend back to liked feed'
    );
    lkStore42.reconcileLikeMutation('LK_IMP_42', { ok: true, isLiked: true });

    // 42e: Failed unlike rollback clears unlikedPostIds and restores post in liked list
    lkStore42.applyOptimisticLike('LK_IMP_42', false);
    assert(lkStore42.unlikedPostIds.has('LK_IMP_42') && !lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42'), '42e setup unliked');
    const rb42e = lkStore42.reconcileLikeMutation('LK_IMP_42', { ok: false });
    assert(
      rb42e?.rolledBack === true &&
      !lkStore42.unlikedPostIds.has('LK_IMP_42') &&
      lkStore42.getPost('LK_IMP_42')?.viewerState?.isLiked === true &&
      lkStore42.getFeedPosts('liked').some((p) => p.id === 'LK_IMP_42'),
      '42e failed unlike rollback must restore unlikedPostIds, isLiked:true, and liked list membership'
    );
  } finally {
    tco.Extractor.toggleLike = origToggleLike42;
  }

  // 42f: Symmetric saved anti-resurrection guard (unsavedPostIds)
  const svStore42 = new tco.Store({ ...tco.DEFAULT_CONFIG });
  const svBatch42 = tco.RelayParser.normalizeRelayPayload({
    data: {
      saved_posts: [
        { code: 'SV_42', pk: '420099', taken_at: 1730001099, user: { username: 'carol42' }, caption: { text: 'Saved item 42' } }
      ]
    }
  }, null, { feedKey: 'saved', source: 'relay' });
  svStore42.ingestBatch(svBatch42, { commitFeed: true, append: false });
  svStore42.applyOptimisticSave('SV_42', false);
  svStore42.reconcileSaveMutation('SV_42', { ok: true, isSaved: false });
  svStore42.ingestBatch(svBatch42, { commitFeed: true, append: false });
  assert(
    svStore42.unsavedPostIds.has('SV_42') &&
    !svStore42.collections.feedsByKey.saved.includes('SV_42') &&
    !svStore42.getFeedPosts('saved').some((p) => p.id === 'SV_42') &&
    svStore42.getPost('SV_42')?.viewerState?.isSaved === false,
    '42f stale /saved batch must not resurrect unsaved post or flip isSaved back to true'
  );
  svStore42.applyOptimisticSave('SV_42', true);
  assert(
    !svStore42.unsavedPostIds.has('SV_42') &&
    svStore42.getFeedPosts('saved').some((p) => p.id === 'SV_42'),
    '42f re-saving must clear unsavedPostIds and restore saved list membership'
  );

  // 43. v1.8.0 polish: Modern Inbox Primary/Other tabs, debug log gating, Popup NEW badge, Help modal Esc & README checks
  casesRun++;
  const mkHead43 = () => ({ innerHTML: '' });
  const tabCases43 = [
    { theme: 'modern-inbox', lang: 'en', f: '>Primary</button>', o: '>Other</button>' },
    { theme: 'modern-inbox', lang: 'zh-Hant', f: '>主要</button>', o: '>其他</button>' },
    { theme: 'classic-mail', lang: 'en', f: '>Focused</button>', o: '>Other</button>' },
    { theme: 'classic-mail', lang: 'zh-Hant', f: '>焦點</button>', o: '>其他</button>' }
  ];
  for (const tc of tabCases43) {
    const s43 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: tc.theme, uiLang: tc.lang });
    s43.folder = 'for_you';
    const h43 = mkHead43();
    tco.FeedView.renderListHeader({ store: s43 }, h43);
    assert(
      h43.innerHTML.includes('data-tab="focused"') &&
      h43.innerHTML.includes('data-tab="other"') &&
      h43.innerHTML.includes(tc.f) &&
      h43.innerHTML.includes(tc.o),
      `43a tab label mismatch for ${tc.theme}/${tc.lang}: ${h43.innerHTML}`
    );
  }

  // 43b: All console.debug/info in feed-adapter.js & runtime.js must be gated by TCO.isDevBuild; zero console.log
  for (const rel of ['app/extractors/feed-adapter.js', 'app/runtime.js']) {
    const lines43 = fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines43.length; i++) {
      const line = lines43[i];
      assert(!/\bconsole\.log\s*\(/.test(line), `43b ${rel}:${i + 1} must not contain console.log`);
      if (/\bconsole\.(debug|info)\s*\(/.test(line)) {
        const ctxWindow = lines43.slice(Math.max(0, i - 6), i + 1).join('\n');
        assert(
          ctxWindow.includes('TCO.isDevBuild'),
          `43b ${rel}:${i + 1} console.debug/info must be gated by TCO.isDevBuild`
        );
      }
    }
  }
  const faText43 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/extractors/feed-adapter.js'), 'utf8');
  assert(
    /TCO\.isDevBuild\?\.\(\)[\s\S]{0,160}\[TCO-SAVED-TAP\]/.test(faText43),
    '43b [TCO-SAVED-TAP] must remain gated by TCO.isDevBuild'
  );

  // 43c: Popup one-time NEW badge + Help modal Esc & J/K wording
  const popupHtml43 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.html'), 'utf8');
  const popupJs43 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.js'), 'utf8');
  const popupCss43 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.css'), 'utf8');
  assert(
    popupHtml43.includes('<span data-i18n="themeModern">Modern Inbox</span>') &&
    popupHtml43.includes('id="modern-theme-badge" hidden>NEW</span>') &&
    popupJs43.includes('tco_seen_modern_theme') &&
    popupJs43.includes('chrome.storage.local') &&
    popupCss43.includes('.badge-new') &&
    popupCss43.includes('.badge-new[hidden]'),
    '43c popup one-time NEW badge markup/storage/CSS incomplete'
  );
  const helpView43 = new tco.MailboxView({ ...tco.DEFAULT_CONFIG, uiLang: 'en' });
  const helpEn43 = { innerHTML: '' };
  helpView43.chromeView.openHelp(new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'en' }), helpEn43);
  const helpZh43 = { innerHTML: '' };
  helpView43.chromeView.openHelp(new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'zh-Hant' }), helpZh43);
  assert(
    helpEn43.innerHTML.includes('Clear search / close compose / back to list') &&
    helpEn43.innerHTML.includes('>Esc</span>') &&
    helpEn43.innerHTML.includes('>/</span>') &&
    helpEn43.innerHTML.includes('↑ / ↓ / J / K') &&
    helpZh43.innerHTML.includes('清空搜尋／關閉撰寫視窗／返回列表') &&
    helpZh43.innerHTML.includes('聚焦搜尋欄') &&
    helpZh43.innerHTML.includes('上一篇 / 下一篇（支援列表與閱讀頁）'),
    '43c Help modal must document /, Esc, and J/K clearly in both EN and zh-Hant'
  );

  // 43d: README updated for v1.8.0 and zero third-party trademark text
  const readme43 = fs.readFileSync(path.join(EXTENSION_DIR, 'README.md'), 'utf8');
  const tmRe43 = new RegExp(['micro' + 'soft', 'ex' + 'change', 'out' + 'look', 'g' + 'mail', 'goo' + 'gle'].join('|'), 'i');
  const cwsUrlRe43 = new RegExp('https://chromewebstore\\.goo' + 'gle\\.com/[^\\s)]+', 'gi');
  const badgeLogoRe43 = new RegExp('logo=goo' + 'glechrome', 'gi');
  const repoSlugRe43 = new RegExp('threads-out' + 'look', 'gi');
  const readmeClean43 = readme43
    .replace(cwsUrlRe43, '')
    .replace(badgeLogoRe43, '')
    .replace(repoSlugRe43, '');
  assert(
    /v1\.8\.\d+/.test(readme43) &&
    readme43.includes('Modern Inbox') &&
    readme43.includes('Classic Mail') &&
    readme43.includes('Dark') &&
    !tmRe43.test(readmeClean43),
    '43d README.md must highlight v1.8.x features with zero third-party trademarks'
  );

  // 44. Popup collapsible Keyboard Shortcuts guide card & STRINGS parity
  casesRun++;
  const popupHtml44 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.html'), 'utf8');
  const popupCss44 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.css'), 'utf8');
  const popupJs44 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.js'), 'utf8');
  assert(
    /<details\s+class="card card-collapsible"\s+id="shortcuts-details">/.test(popupHtml44) &&
    !/<details[^>]*id="shortcuts-details"[^>]*\bopen\b/.test(popupHtml44) &&
    popupHtml44.includes('id="shortcuts-summary"') &&
    popupHtml44.includes('id="shortcuts-list"') &&
    popupHtml44.includes('id="shortcut-hint"'),
    '44a popup.html must include collapsed-by-default #shortcuts-details, #shortcuts-summary, #shortcuts-list, and clickable #shortcut-hint'
  );
  assert(
    popupHtml44.indexOf('id="shortcuts-details"') > popupHtml44.indexOf('id="identity-details"'),
    '44a #shortcuts-details must appear below #identity-details'
  );
  assert(
    popupCss44.includes('.shortcut-list') &&
    popupCss44.includes('.shortcut-row') &&
    popupCss44.includes('.kbd') &&
    popupCss44.includes(':root[data-color-scheme="dark"] .kbd'),
    '44b popup.css must define .shortcut-list, .shortcut-row, .kbd and dark-mode .kbd styles'
  );
  const strMatch44 = popupJs44.match(/const STRINGS = (\{[\s\S]*?\n  \});/);
  assert(Boolean(strMatch44), '44c could not extract STRINGS from popup/popup.js');
  const stringsObj44 = vm.runInNewContext(`(${strMatch44[1]})`);
  const enKeys44 = Object.keys(stringsObj44.en || {}).sort();
  const zhKeys44 = Object.keys(stringsObj44['zh-Hant'] || {}).sort();
  assert(
    JSON.stringify(enKeys44) === JSON.stringify(zhKeys44),
    `44c popup STRINGS key parity mismatch: en=${enKeys44.length}, zh=${zhKeys44.length}`
  );
  for (const reqKey of ['shortcutsTitle', 'scToggle', 'scSearch', 'scNav', 'scEsc', 'scSpace', 'scLight', 'scReply', 'scNew']) {
    assert(
      enKeys44.includes(reqKey) && typeof stringsObj44.en[reqKey] === 'string' && typeof stringsObj44['zh-Hant'][reqKey] === 'string',
      `44c popup STRINGS missing shortcut key: ${reqKey}`
    );
  }

  // 45. Indented nested replies (reply_threads, self-thread, explicit reply_to_post_id), store preservation & Author badge
  casesRun++;
  const nestBatch45 = tco.RelayParser.normalizeRelayPayload({
    data: {
      data: {
        containing_thread: {
          thread_items: [
            { post: { pk: '450000', code: 'ROOT_45', taken_at: 1730005000, user: { pk: '900', username: 'OpAuthor' }, caption: { text: 'Root post 45' } } },
            { post: { pk: '450001', code: 'SELF_45', taken_at: 1730005010, user: { pk: '900', username: 'OpAuthor' }, caption: { text: 'Author self continuation' } } }
          ]
        },
        reply_threads: [
          {
            thread_items: [
              { post: { pk: '450010', code: 'R1_45', taken_at: 1730005020, user: { pk: '901', username: 'commenter1' }, caption: { text: 'Top level comment' } } },
              { post: { pk: '450011', code: 'R2_45', taken_at: 1730005030, user: { pk: '900', username: 'opauthor' }, caption: { text: 'Author nested reply' }, text_post_app_info: { reply_to_author: { username: 'commenter1' }, reply_to_post_id: '450010' } } },
              { post: { pk: '450012', code: 'R3_45', taken_at: 1730005040, user: { pk: '902', username: 'commenter2' }, caption: { text: 'Third level followup' }, text_post_app_info: { reply_to_author: { username: 'opauthor' }, reply_to_post_id: '450011' } } }
            ]
          },
          {
            thread_items: [
              { post: { pk: '450020', code: 'FLAT_PARENT_45', taken_at: 1730005050, user: { pk: '903', username: 'other_top' }, caption: { text: 'Other top reply' } } }
            ]
          },
          {
            thread_items: [
              { post: { pk: '450021', code: 'FLAT_CHILD_45', taken_at: 1730005060, user: { pk: '904', username: 'child_user' }, caption: { text: 'Explicit reply_to child' }, text_post_app_info: { reply_to_post_id: '450020', reply_to_author: { username: 'other_top' } } } }
            ]
          }
        ]
      }
    }
  }, { targetPostId: 'ROOT_45', targetPostPk: '450000', source: 'permalink_sjs' });
  const rSelf45 = nestBatch45.entities.posts.SELF_45;
  const r1_45 = nestBatch45.entities.posts.R1_45;
  const r2_45 = nestBatch45.entities.posts.R2_45;
  const r3_45 = nestBatch45.entities.posts.R3_45;
  const rFlatChild45 = nestBatch45.entities.posts.FLAT_CHILD_45;
  const order45 = nestBatch45.collections.repliesByPostId.ROOT_45 || [];
  assert(
    rSelf45?.isSelfThread === true && rSelf45?.depth === 1 && rSelf45?.parentReplyId === 'ROOT_45' && rSelf45?.replyGroupId === 'ROOT_45',
    `45a containing_thread self-continuation must mark isSelfThread/depth=1, got ${JSON.stringify(rSelf45?.thread)}`
  );
  assert(
    r1_45?.depth === 0 && r1_45?.parentReplyId === null && r1_45?.replyGroupId === 'R1_45' &&
    r2_45?.depth === 1 && r2_45?.parentReplyId === 'R1_45' && r2_45?.replyGroupId === 'R1_45' && r2_45?.thread?.isOp === true &&
    r3_45?.depth === 2 && r3_45?.parentReplyId === 'R2_45' && r3_45?.replyGroupId === 'R1_45',
    `45a reply_threads nesting mismatch: r1=${JSON.stringify(r1_45?.thread)} r2=${JSON.stringify(r2_45?.thread)} r3=${JSON.stringify(r3_45?.thread)}`
  );
  assert(
    rFlatChild45?.depth === 1 && rFlatChild45?.parentReplyId === 'FLAT_PARENT_45' &&
    order45.indexOf('FLAT_CHILD_45') === order45.indexOf('FLAT_PARENT_45') + 1,
    `45a explicit reply_to_post_id must reparent next to parent, order=${JSON.stringify(order45)}`
  );

  // 45b: Store merge must preserve nested hierarchy metadata against fallback depth=0 updates
  const st45 = new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'en' });
  st45.ingestBatch(nestBatch45, { commitFeed: false, detailId: 'ROOT_45' });
  const fallbackR2_45 = tco.Schema.createPostRecord({
    id: 'R2_45',
    pk: '450011',
    username: 'opauthor',
    text: 'Author nested reply updated',
    timestamp: 1730005030000
  });
  st45.upsertEntities({ posts: [fallbackR2_45] });
  const mergedR2_45 = st45.entities.posts.R2_45;
  assert(
    mergedR2_45?.depth === 1 && mergedR2_45?.parentReplyId === 'R1_45' && mergedR2_45?.replyGroupId === 'R1_45' && mergedR2_45?.thread?.depth === 1,
    `45b Store merge must preserve nested reply metadata, got ${JSON.stringify(mergedR2_45?.thread)}`
  );

  // 45c: Reading pane renders .is-nested, data-depth, .is-self-thread, and .tco-author-badge (EN & zh-Hant)
  const root45 = st45.getPost('ROOT_45');
  const repEn45 = tco.FeedView.renderRepliesHtml(st45.getReplies('ROOT_45'), false, false, 'ROOT_45', st45, root45);
  assert(
    repEn45.includes('class="tco-reply" data-depth="0"') &&
    repEn45.includes('class="tco-reply is-nested nested is-author-reply" data-depth="1"') &&
    repEn45.includes('class="tco-reply is-nested nested is-self-thread is-author-reply" data-depth="1"') &&
    repEn45.includes('<span class="tco-author-badge tco-op-badge">Author</span>') &&
    repEn45.includes('data-depth="2"'),
    '45c EN renderRepliesHtml must output nested classes, data-depth levels, self-thread class, and Author badge'
  );
  const stZh45 = new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'zh-Hant' });
  stZh45.ingestBatch(nestBatch45, { commitFeed: false, detailId: 'ROOT_45' });
  const repZh45 = tco.FeedView.renderRepliesHtml(stZh45.getReplies('ROOT_45'), false, false, 'ROOT_45', stZh45, stZh45.getPost('ROOT_45'));
  assert(
    repZh45.includes('<span class="tco-author-badge tco-op-badge">作者</span>'),
    '45c zh-Hant renderRepliesHtml must render 作者 badge'
  );

  // 45d: styles.css indentation, connector line, badge, and narrow-viewport rules
  const css45 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  assert(
    css45.includes('.tco-reply.is-nested[data-depth="1"]') &&
    css45.includes('.tco-reply.is-nested[data-depth="2"]') &&
    css45.includes('.tco-reply.is-nested::before') &&
    css45.includes('.tco-author-badge') &&
    css45.includes('margin-left: 18px;') &&
    css45.includes('margin-left: 30px;'),
    '45d styles.css must define indented depth rules, connector line, author badge, and narrow-viewport overrides'
  );

  // 46. Manual active refresh (GraphQL page-1 replace for Saved/Liked, prepend/no-store HTML for For You, re-entrancy, /login & Shift+R)
  casesRun++;
  const rfCalls46 = [];
  let rfFetchHandler46 = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
  const rfSandbox46 = {
    console,
    URL,
    URLSearchParams,
    RegExp,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    window: null,
    self: null,
    globalThis: null,
    fetch: (url, init) => {
      rfCalls46.push({ url, init });
      return rfFetchHandler46(url, init);
    },
    document: {
      body: { contains: () => true },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (String(sel).includes('script')) {
          return [{ textContent: '["LSD",[],{"token":"lsd_rf_46"}] ["DTSGInitialData",[],{"token":"dtsg_rf_46"}]' }];
        }
        return [];
      }
    }
  };
  rfSandbox46.window = rfSandbox46;
  rfSandbox46.self = rfSandbox46;
  rfSandbox46.globalThis = rfSandbox46;
  const rfCtx46 = vm.createContext(rfSandbox46);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    const abs = path.join(EXTENSION_DIR, rel);
    new vm.Script(fs.readFileSync(abs, 'utf8'), { filename: rel }).runInContext(rfCtx46);
  }
  const rfTco46 = rfSandbox46.window.TCO;
  const rfStore46 = new rfTco46.Store(rfTco46.DEFAULT_CONFIG);

  // Seed existing saved & liked items + one unsaved guard item
  const svSeed46 = rfTco46.RelayParser.normalizeRelayPayload({
    data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: { code: 'SV_OLD_46', pk: '4601', taken_at: 1730000100, user: { username: 'u1' }, caption: { text: 'old saved' } } }] } } }
  }, null, { feedKey: 'saved', strictCollection: true });
  rfStore46.ingestBatch(svSeed46, { commitFeed: true, append: false });
  rfStore46.applyOptimisticSave('SV_REMOVED_46', false);
  rfStore46.reconcileSaveMutation('SV_REMOVED_46', { ok: true, isSaved: false });

  // 46a: refreshFeed('saved') & refreshFeed('liked') hit page-1 doc_ids with after:null
  rfCalls46.length = 0;
  rfFetchHandler46 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable(JSON.stringify({
      data: {
        xdt_text_app_viewer: {
          saved_media: {
            edges: [
              { node: { code: 'SV_NEW_46', pk: '4602', taken_at: 1730000200, user: { username: 'u2' }, caption: { text: 'new saved' } } },
              { node: { code: 'SV_REMOVED_46', pk: '4603', taken_at: 1730000150, user: { username: 'u3' }, caption: { text: 'must stay removed' } } }
            ],
            page_info: { end_cursor: 'CUR_SV_P1_46', has_next_page: true }
          }
        }
      }
    }))
  });
  let svRes46 = null;
  rfTco46.FeedAdapter.refreshFeed('saved').then((r) => { svRes46 = r; });
  const svParams46 = new URLSearchParams(rfCalls46[0]?.init?.body || '');
  const svVars46 = JSON.parse(svParams46.get('variables') || '{}');
  assert(
    svParams46.get('doc_id') === '42109323065333184' &&
    svVars46.after === null &&
    svRes46?.ok === true &&
    svRes46?.addedCount === 1 &&
    JSON.stringify(rfStore46.getFeedIds('saved')) === JSON.stringify(['SV_NEW_46']) &&
    rfStore46.getFeedPageInfo('saved')?.endCursor === 'CUR_SV_P1_46',
    `46a refreshFeed(saved) mismatch: res=${JSON.stringify(svRes46)} ids=${JSON.stringify(rfStore46.getFeedIds('saved'))} vars=${JSON.stringify(svVars46)}`
  );

  rfCalls46.length = 0;
  rfFetchHandler46 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable(JSON.stringify({
      data: {
        xdt_text_app_viewer: {
          liked_media: {
            edges: [
              { node: { code: 'LK_NEW_46', pk: '4610', taken_at: 1730000210, user: { username: 'u4' }, caption: { text: 'new liked' } } }
            ],
            page_info: { end_cursor: 'CUR_LK_P1_46', has_next_page: true }
          }
        }
      }
    }))
  });
  let lkRes46 = null;
  rfTco46.FeedAdapter.refreshFeed('liked').then((r) => { lkRes46 = r; });
  const lkParams46 = new URLSearchParams(rfCalls46[0]?.init?.body || '');
  const lkVars46 = JSON.parse(lkParams46.get('variables') || '{}');
  assert(
    lkParams46.get('doc_id') === '29251222114573202' &&
    lkVars46.after === null &&
    lkRes46?.ok === true &&
    lkRes46?.addedCount === 1 &&
    JSON.stringify(rfStore46.getFeedIds('liked')) === JSON.stringify(['LK_NEW_46']) &&
    rfStore46.getFeedPageInfo('liked')?.endCursor === 'CUR_LK_P1_46',
    `46a refreshFeed(liked) mismatch: res=${JSON.stringify(lkRes46)} ids=${JSON.stringify(rfStore46.getFeedIds('liked'))}`
  );

  // 46b: refreshFeed('for_you') with no-store HTML fallback + cached GraphQL query prepend
  const fySeed46 = rfTco46.RelayParser.normalizeRelayPayload({
    data: { feedData: { edges: [{ node: { thread_items: [{ post: { pk: '4620', code: 'FY_OLD_46', taken_at: 1730000100, user: { pk: '10', username: 'f1' }, caption: { text: 'old fy' } } }] } }] } }
  }, { friendlyName: 'HomeTimelineQuery' });
  rfStore46.ingestBatch(fySeed46, { commitFeed: true, append: false });
  rfCalls46.length = 0;
  const htmlFy46 = `<script type="application/json">${JSON.stringify({
    data: { feedData: { edges: [{ node: { thread_items: [{ post: { pk: '4621', code: 'FY_HTML_46', taken_at: 1730000300, user: { pk: '11', username: 'f2' }, caption: { text: 'html fy' } } }] } }] } }
  })}</script>`;
  rfFetchHandler46 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/',
    text: () => mkSyncThenable(htmlFy46)
  });
  let fyHtmlRes46 = null;
  rfTco46.FeedAdapter.refreshFeed('for_you').then((r) => { fyHtmlRes46 = r; });
  assert(
    rfCalls46[0]?.init?.cache === 'no-store' &&
    fyHtmlRes46?.ok === true &&
    fyHtmlRes46?.via === 'html' &&
    fyHtmlRes46?.addedCount === 1 &&
    JSON.stringify(rfStore46.getFeedIds('for_you')) === JSON.stringify(['FY_HTML_46', 'FY_OLD_46']),
    `46b for_you HTML fallback must use no-store and prepend, got res=${JSON.stringify(fyHtmlRes46)} ids=${JSON.stringify(rfStore46.getFeedIds('for_you'))}`
  );

  // Cache HomeTimelineQuery and verify GraphQL prepend clears cursor
  rfTco46.FeedAdapter.handleRelayTapMessage({
    meta: { ok: true, friendlyName: 'BarcelonaFeedQuery', docId: '99887766', variables: { after: 'STALE_CUR', first: 6 } },
    payload: { data: {} }
  });
  rfCalls46.length = 0;
  rfFetchHandler46 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable(JSON.stringify({
      data: { feedData: { edges: [{ node: { thread_items: [{ post: { pk: '4622', code: 'FY_GQL_46', taken_at: 1730000400, user: { pk: '12', username: 'f3' }, caption: { text: 'gql fy' } } }] } }] } }
    }))
  });
  let fyGqlRes46 = null;
  rfTco46.FeedAdapter.refreshFeed('for_you').then((r) => { fyGqlRes46 = r; });
  const fyVars46 = JSON.parse(new URLSearchParams(rfCalls46[0]?.init?.body || '').get('variables') || '{}');
  assert(
    fyVars46.after === null &&
    fyGqlRes46?.ok === true &&
    fyGqlRes46?.via === 'graphql' &&
    fyGqlRes46?.addedCount === 1 &&
    JSON.stringify(rfStore46.getFeedIds('for_you')) === JSON.stringify(['FY_GQL_46', 'FY_HTML_46', 'FY_OLD_46']),
    `46b for_you GraphQL refresh must clear cursor and prepend, got res=${JSON.stringify(fyGqlRes46)} vars=${JSON.stringify(fyVars46)}`
  );

  // 46c: Re-entrancy deduplicates concurrent refreshFeed('saved') calls
  rfCalls46.length = 0;
  let releasePending46 = null;
  rfFetchHandler46 = () => ({
    then(onF) { releasePending46 = () => onF({ ok: true, status: 200, url: 'https://www.threads.com/api/graphql', text: () => mkSyncThenable('{}') }); return { then() { return this; }, catch() { return this; }, finally(fn) { this._fin = fn; return this; } }; }
  });
  const p46a = rfTco46.FeedAdapter.refreshFeed('saved');
  const p46b = rfTco46.FeedAdapter.refreshFeed('saved');
  assert(
    rfCalls46.length === 1 && p46a === p46b,
    `46c concurrent refreshFeed(saved) must share one in-flight request, calls=${rfCalls46.length}`
  );
  if (typeof p46a._fin === 'function') p46a._fin();
  if (typeof releasePending46 === 'function') releasePending46();

  // 46d: /login redirect returns session_expired
  rfCalls46.length = 0;
  rfFetchHandler46 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/login?next=%2Fliked',
    text: () => mkSyncThenable('')
  });
  let loginRes46 = null;
  rfTco46.FeedAdapter.refreshFeed('liked').then((r) => { loginRes46 = r; });
  assert(
    loginRes46?.ok === false && loginRes46?.reason === 'session_expired' && loginRes46?.addedCount === 0,
    `46d /login redirect must return session_expired, got ${JSON.stringify(loginRes46)}`
  );

  // 46e: Shift + R shortcut in Help modal, Popup STRINGS & spinner CSS
  const helpView46 = new tco.MailboxView({ ...tco.DEFAULT_CONFIG, uiLang: 'en' });
  const helpEn46 = { innerHTML: '' };
  helpView46.chromeView.openHelp(new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'en' }), helpEn46);
  const helpZh46 = { innerHTML: '' };
  helpView46.chromeView.openHelp(new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'zh-Hant' }), helpZh46);
  const css46 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  const popupJs46 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.js'), 'utf8');
  assert(
    helpEn46.innerHTML.includes('Refresh current feed') &&
    helpEn46.innerHTML.includes('Shift + R') &&
    helpZh46.innerHTML.includes('重新整理目前列表') &&
    popupJs46.includes('scRefresh') &&
    css46.includes('@keyframes tco-spin') &&
    css46.includes('.tco-refresh-btn.is-spinning'),
    '46e Shift + R shortcut docs, popup scRefresh, and refresh spinner CSS must be present'
  );

  // Case 47: Native Forward Post to DM (WmiSlideThreadsPostShareMutation) + cache isolation + reading pane UI
  casesRun += 1;
  const fwCalls47 = [];
  let fwFetchHandler47 = () => mkSyncThenable({ ok: true, status: 200, url: 'https://www.threads.com/api/graphql', text: () => mkSyncThenable('{}') });
  const fwSandbox47 = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    WeakMap,
    WeakSet,
    RegExp,
    URL,
    URLSearchParams,
    Number,
    String,
    Boolean,
    BigInt,
    Promise: Object.assign(function SyncPromiseProxy(...args) { return new Promise(...args); }, {
      resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)),
      reject: (e) => Promise.reject(e)
    }),
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
    window: null,
    self: null,
    globalThis: null,
    fetch: (url, init) => {
      fwCalls47.push({ url, init });
      return fwFetchHandler47(url, init);
    },
    document: {
      body: { contains: () => true },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (String(sel).includes('script')) {
          return [{ textContent: '["LSD",[],{"token":"lsd_fw_47"}] ["DTSGInitialData",[],{"token":"dtsg_fw_47"}]' }];
        }
        return [];
      }
    }
  };
  fwSandbox47.window = fwSandbox47;
  fwSandbox47.self = fwSandbox47;
  fwSandbox47.globalThis = fwSandbox47;
  const fwCtx47 = vm.createContext(fwSandbox47);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js', 'app/extractors/dm-adapter.js', 'app/extractors/index.js']) {
    const abs = path.join(EXTENSION_DIR, rel);
    new vm.Script(fs.readFileSync(abs, 'utf8'), { filename: rel }).runInContext(fwCtx47);
  }
  const fwTco47 = fwSandbox47.window.TCO;
  const fwStore47 = new fwTco47.Store(fwTco47.DEFAULT_CONFIG);
  fwTco47.Store = fwStore47;
  fwTco47.Store.getPost = (id) => fwStore47.postsById.get(id) || fwStore47.entities.posts[id] || null;
  fwTco47.Store.getDmThreads = () => fwStore47.collections.dmThreadIds.map((id) => fwStore47.entities.dmThreads[id]).filter(Boolean);
  fwTco47.Store.getDmMessages = (tid) => (fwStore47.collections.dmMessageIdsByThreadId[tid] || []).map((id) => fwStore47.entities.dmMessages[id]).filter(Boolean);
  fwTco47.Store.ingestBatch = fwStore47.ingestBatch.bind(fwStore47);
  fwTco47.Store.upsertDmData = fwStore47.upsertDmData.bind(fwStore47);

  fwStore47.entities.posts.FW_POST_47 = fwTco47.Schema.createPostRecord({
    id: 'FW_POST_47',
    pk: '37991122334455_987654321',
    url: 'https://www.threads.com/@alice/post/FW_POST_47',
    author: { username: 'alice' },
    content: { text: 'Hello from forward test' }
  });
  fwStore47.postsById.set('FW_POST_47', fwStore47.entities.posts.FW_POST_47);
  fwStore47.upsertDmData({
    threads: [{ id: '900123456', name: 'Bob', partnerUsername: 'bob', preview: 'hi', lastActivityAt: 1730000000000 }]
  });

  // 47a: sharePostToDm payload shape + local Store sync of THTextPostAppLinkXMA
  fwFetchHandler47 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/api/graphql',
    text: () => mkSyncThenable('for (;;);' + JSON.stringify({
      data: {
        send_slide_threads_post_share: {
          thread_fbid: '900123456',
          message: {
            __typename: 'SlideMessage',
            as_micg_interface: {
              message_id: 'mid_share_47',
              timestamp_ms: '1730000500000',
              is_sent_by_viewer: true,
              content: {
                __typename: 'THTextPostAppLinkXMA',
                text: 'Check this out',
                threads_post_json: JSON.stringify({
                  post: { code: 'FW_POST_47', user: { username: 'alice' }, caption: { text: 'Hello from forward test' } }
                })
              }
            }
          }
        }
      }
    }))
  });
  let fwRes47a = null;
  fwTco47.Extractor.sharePostToDm({ postId: 'FW_POST_47', threadId: '900123456', textBody: '  Check this out  ' }).then((r) => { fwRes47a = r; });
  const fwParams47a = new URLSearchParams(fwCalls47[0]?.init?.body || '');
  const fwVars47a = JSON.parse(fwParams47a.get('variables') || '{}');
  const fwMsgs47a = fwStore47.getDmMessages('900123456');
  assert(
    fwCalls47.length === 1 &&
    fwParams47a.get('doc_id') === '29652099357732624' &&
    fwParams47a.get('fb_api_req_friendly_name') === 'WmiSlideThreadsPostShareMutation' &&
    fwParams47a.get('lsd') === 'lsd_fw_47' &&
    fwParams47a.get('fb_dtsg') === 'dtsg_fw_47' &&
    fwVars47a.threads_post_igid === '37991122334455' &&
    fwVars47a.thread_fbid === '900123456' &&
    fwVars47a.recipient_fbids === null &&
    fwVars47a.text_body === 'Check this out' &&
    /^\d+$/.test(String(fwVars47a.offline_threading_id || '')) &&
    fwVars47a.__relay_internal__pv__BarcelonaReportedMessageCoverEnabledrelayprovider === false &&
    fwVars47a.__relay_internal__pv__BarcelonaMessagesHasLiveChatQnArelayprovider === true &&
    fwVars47a.__relay_internal__pv__BarcelonaHasLiveChatCardRedesignrelayprovider === false &&
    fwVars47a.logging_data?.nav_chain === 'BarcelonaHomeRoot:ig_text_feed_timeline:1:via_cold_start' &&
    fwRes47a?.ok === true &&
    fwRes47a?.messageId === 'mid_share_47' &&
    fwMsgs47a.some((m) => m.id === 'mid_share_47' && m.sharedPosts?.length > 0),
    `47a sharePostToDm payload or Store sync mismatch: res=${JSON.stringify(fwRes47a)} vars=${JSON.stringify(fwVars47a)} msgs=${JSON.stringify(fwMsgs47a)}`
  );

  // 47b: null text_body when note blank + missing_media_id guard
  fwCalls47.length = 0;
  let fwRes47b = null;
  fwTco47.DmAdapter.sharePostToDm({ postId: 'FW_POST_47', threadId: '900123456', textBody: '   ' }).then((r) => { fwRes47b = r; });
  const fwVars47b = JSON.parse(new URLSearchParams(fwCalls47[0]?.init?.body || '').get('variables') || '{}');
  let fwMissing47 = null;
  fwTco47.DmAdapter.sharePostToDm({ postId: 'NO_PK_47', threadId: '900123456' }).then((r) => { fwMissing47 = r; });
  assert(
    fwRes47b?.ok === true &&
    fwVars47b.text_body === null &&
    fwMissing47?.ok === false &&
    fwMissing47?.reason === 'missing_media_id',
    `47b blank note or missing_media_id mismatch: res=${JSON.stringify(fwRes47b)} text_body=${JSON.stringify(fwVars47b.text_body)} missing=${JSON.stringify(fwMissing47)}`
  );

  // 47c: Cache isolation — share/create mutations never overwrite olderMessagesQuery
  fwTco47.DmAdapter._learnDmQueryFromMeta(
    {
      friendlyName: 'BarcelonaMessageListPaginationQuery',
      docId: '111222333',
      variables: { thread_id: '900123456', before: 'CUR_OLD_47' }
    },
    [{ data: { messages: { edges: [{ node: { message_id: 'm1' } }] } } }]
  );
  fwTco47.DmAdapter._learnDmQueryFromMeta(
    {
      friendlyName: 'WmiSlideThreadsPostShareMutation',
      docId: '29652099357799999',
      variables: { thread_fbid: '900123456', before: 'POLLUTED_CUR', __relay_internal__pv__TestFlag: false }
    },
    [{ data: { messages: { edges: [{ node: { message_id: 'm2' } }] } } }]
  );
  fwTco47.DmAdapter._learnDmQueryFromMeta(
    {
      friendlyName: 'WmiSlideThreadMutationsCreate1To1Mutation',
      docId: '888999777',
      variables: { thread_fbid: '900123456', before: 'POLLUTED_CUR_2' }
    },
    [{ data: { messages: { edges: [{ node: { message_id: 'm3' } }] } } }]
  );
  const fwCache47 = fwTco47.DmAdapter._inspectPaginationCache();
  assert(
    fwCache47.olderMessagesQuery?.docId === '111222333' &&
    fwCache47.olderMessagesQuery?.friendlyName === 'BarcelonaMessageListPaginationQuery' &&
    fwCache47.sharePostQuery?.docId === '29652099357799999',
    `47c cache isolation failed: ${JSON.stringify(fwCache47)}`
  );

  // 47d: /login redirect returns session_expired
  fwFetchHandler47 = () => mkSyncThenable({
    ok: true,
    status: 200,
    url: 'https://www.threads.com/login?next=%2Fmessages',
    text: () => mkSyncThenable('')
  });
  let fwExpired47 = null;
  fwTco47.DmAdapter.sharePostToDm({ postId: 'FW_POST_47', threadId: '900123456' }).then((r) => { fwExpired47 = r; });
  assert(
    fwExpired47?.ok === false && fwExpired47?.reason === 'session_expired',
    `47d /login redirect must return session_expired, got ${JSON.stringify(fwExpired47)}`
  );

  // 47e: Reading pane contains data-act="forward-post" in both themes + modal CSS + I18N
  const makeModernPane47 = () => {
    const modernBarEl = { innerHTML: '' };
    const subjectEl = { innerHTML: '' };
    const mainEl = { innerHTML: '', querySelector() { return null; }, querySelectorAll() { return []; } };
    const repEl = { innerHTML: '', style: {}, children: [], childNodes: [], childElementCount: 0, appendChild() {}, insertBefore() {}, querySelector() { return null; }, querySelectorAll() { return []; } };
    const scrollerEl = { scrollTop: 0, isConnected: true, querySelector() { return null; }, querySelectorAll() { return []; } };
    const shellEl = {
      dataset: { postId: '' },
      querySelector(sel) {
        if (sel === '.tco-modern-read-toolbar') return modernBarEl;
        if (sel === '.tco-subject-bar') return subjectEl;
        if (sel === '.tco-reading-scroll') return scrollerEl;
        if (sel === '.tco-detail-main') return mainEl;
        if (sel === '.tco-replies-list') return repEl;
        return null;
      }
    };
    const pane = {
      innerHTML: '',
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      querySelector(sel) {
        if (sel === '.tco-detail-shell') return shellEl;
        if (sel === '.tco-reading-scroll') return scrollerEl;
        return null;
      }
    };
    return { pane, modernBarEl, mainEl };
  };
  const renderFwdCheck47 = (theme) => {
    const st = new tco.Store({ ...tco.DEFAULT_CONFIG, theme });
    st.entities.posts.RP_47 = tco.Schema.createPostRecord({
      id: 'RP_47',
      pk: '9988776655',
      url: 'https://www.threads.com/@bob/post/RP_47',
      author: { username: 'bob' },
      content: { text: 'Post body 47' }
    });
    st.postsById.set('RP_47', st.entities.posts.RP_47);
    st.selectedId = 'RP_47';
    const mp = makeModernPane47();
    tco.FeedView.resetReadingCache();
    tco.FeedView.renderPostReading({ store: st, root: { dataset: { theme }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} }, mp.pane);
    return mp;
  };
  const classicPane47 = renderFwdCheck47('classic-mail');
  const modernPane47 = renderFwdCheck47('modern-inbox');
  const css47 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  const classicHtml47 = classicPane47.mainEl.innerHTML;
  const modernHtml47 = modernPane47.modernBarEl.innerHTML;
  const hasNestedShareMenu47 = (html) => {
    const wrapIdx = html.indexOf('class="tco-share-menu-wrap"');
    const menuIdx = html.indexOf('class="tco-share-menu"');
    const fwdCount = (html.match(/data-act="forward-post"/g) || []).length;
    const copyCount = (html.match(/data-act="copy-link"/g) || []).length;
    const fwdIdx = html.indexOf('data-act="forward-post"');
    const copyIdx = html.indexOf('data-act="copy-link"');
    return (
      wrapIdx >= 0 &&
      menuIdx > wrapIdx &&
      html.includes('data-act="toggle-share-menu"') &&
      html.includes('aria-haspopup="menu"') &&
      fwdCount === 1 &&
      copyCount === 1 &&
      fwdIdx > menuIdx &&
      copyIdx > menuIdx &&
      html.includes('class="tco-share-menu-item"')
    );
  };
  assert(
    hasNestedShareMenu47(classicHtml47) &&
    hasNestedShareMenu47(modernHtml47) &&
    Boolean(tco.I18N.en.forward?.title && tco.I18N['zh-Hant'].forward?.title) &&
    Boolean(tco.I18N.en.reading?.shareMenuForward && tco.I18N['zh-Hant'].reading?.shareMenuForward) &&
    Boolean(tco.I18N.en.reading?.shareMenuCopyLink && tco.I18N['zh-Hant'].reading?.shareMenuCopyLink) &&
    css47.includes('.tco-share-menu-wrap') &&
    css47.includes('.tco-share-menu') &&
    css47.includes('.tco-share-menu-item') &&
    css47.includes('.tco-forward-backdrop') &&
    css47.includes('.tco-forward-modal') &&
    css47.includes('.tco-forward-quote') &&
    css47.includes('.tco-forward-chips') &&
    css47.includes('.tco-forward-list') &&
    css47.includes('.tco-forward-row'),
    '47e reading pane must nest forward-post and copy-link inside share menu (both themes), with I18N keys and CSS'
  );

  // Case 48: Emoji preservation, text_fragments fallback, grapheme-safe truncation, search highlight, and font fallback
  casesRun += 1;
  const hasLoneSurrogate48 = (str) => {
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) {
        const n = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (n < 0xDC00 || n > 0xDFFF) return true;
        i += 1;
      } else if (c >= 0xDC00 && c <= 0xDFFF) {
        return true;
      }
    }
    return false;
  };
  const shadedRe48 = /[\u2591-\u2593\uFFFD]/;
  const sampleEmojis48 = '🚨 🔥 👨‍👩‍👧‍👦 ❤️ 👍🏽 🇭🇰';

  // 48a: RelayParser preserves native emojis & falls back to clean text_fragments when caption has shaded blocks
  const batch48a = tco.RelayParser.normalizeRelayPayload({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '4801',
                    code: 'EMJ_OK_48',
                    taken_at: 1730001000,
                    user: { pk: '48', username: 'emjuser' },
                    caption: { text: `Check this ${sampleEmojis48} done!` }
                  }
                }
              ]
            }
          },
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '4802',
                    code: 'EMJ_FRAG_48',
                    taken_at: 1730001001,
                    user: { pk: '48', username: 'emjuser' },
                    caption: { text: 'Masked ▓▓▓ text' },
                    text_post_app_info: {
                      text_fragments: {
                        fragments: [
                          { plaintext: 'Clean ' },
                          { text_fragment: { plaintext: '🚨🔥❤️' } },
                          { link_fragment: { display_text: ' 👨‍👩‍👧‍👦' } }
                        ]
                      }
                    }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  }, { friendlyName: 'HomeTimelineQuery' });
  const okText48 = batch48a.entities.posts.EMJ_OK_48?.content?.text || '';
  const fragText48 = batch48a.entities.posts.EMJ_FRAG_48?.content?.text || '';
  assert(
    okText48.includes('🚨') &&
    okText48.includes('🔥') &&
    okText48.includes('👨‍👩‍👧‍👦') &&
    okText48.includes('❤️') &&
    okText48.includes('👍🏽') &&
    okText48.includes('🇭🇰') &&
    !shadedRe48.test(okText48) &&
    !hasLoneSurrogate48(okText48) &&
    fragText48 === 'Clean 🚨🔥❤️ 👨‍👩‍👧‍👦' &&
    !shadedRe48.test(fragText48),
    `48a emoji parsing/fallback failed: ok=${JSON.stringify(okText48)} frag=${JSON.stringify(fragText48)}`
  );

  // 48b: Grapheme-safe truncation at 71-73 and 119-121 boundaries + search highlighting
  const boundary72 = 'a'.repeat(71) + '👨‍👩‍👧‍👦' + '🚨' + 'end';
  const boundary120 = 'b'.repeat(119) + '🔥' + '👍🏽' + 'tail';
  const subj48 = tco.deriveSubject({ author: { username: 'emj' }, content: { text: boundary72 } }, { uiLang: 'en' });
  const prev48 = tco.derivePreview({ author: { username: 'emj' }, content: { text: boundary120 } }, 'en');
  const hl48 = tco.FeedView.highlightSearchText(`Alert ${sampleEmojis48} Keyword`, 'keyword');
  assert(
    subj48.includes('👨‍👩‍👧‍👦') &&
    !hasLoneSurrogate48(subj48) &&
    prev48.includes('🔥') &&
    !hasLoneSurrogate48(prev48) &&
    hl48.includes('<mark class="tco-search-hl">Keyword</mark>') &&
    hl48.includes('🚨') &&
    hl48.includes('👨‍👩‍👧‍👦') &&
    hl48.includes('🇭🇰') &&
    !hasLoneSurrogate48(hl48),
    `48b truncation/highlight broke emoji: subj=${JSON.stringify(subj48)} prev=${JSON.stringify(prev48)} hl=${JSON.stringify(hl48)}`
  );

  // 48c: Reading pane preserves emojis under both blurMedia: true and blurMedia: false across both themes
  for (const theme48 of ['classic-mail', 'modern-inbox']) {
    for (const blur48 of [true, false]) {
      const st48 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: theme48, blurMedia: blur48 });
      const p48 = tco.Schema.createPostRecord({
        id: 'EMJ_RD_48',
        pk: '4803',
        url: 'https://www.threads.com/@emj/post/EMJ_RD_48',
        author: { username: 'emj' },
        content: { text: `Post ${sampleEmojis48}` }
      });
      st48.entities.posts.EMJ_RD_48 = p48;
      st48.postsById.set('EMJ_RD_48', p48);
      st48.selectedId = 'EMJ_RD_48';
      const mp48 = makeModernPane47();
      tco.FeedView.resetReadingCache();
      tco.FeedView.renderPostReading(
        { store: st48, root: { dataset: { theme: theme48 }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
        mp48.pane
      );
      const rendered48 = mp48.mainEl.innerHTML;
      assert(
        rendered48.includes('🚨') &&
        rendered48.includes('👨‍👩‍👧‍👦') &&
        rendered48.includes('❤️') &&
        !shadedRe48.test(rendered48) &&
        !hasLoneSurrogate48(rendered48),
        `48c reading pane lost emoji for theme=${theme48} blurMedia=${blur48}`
      );
    }
  }

  // 48d: Color Emoji font fallback chain present in Classic, Modern, DM reaction, and Popup CSS
  const css48 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  const popupCss48 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.css'), 'utf8');
  const emojiFontCount48 = (css48.match(/Segoe UI Emoji/g) || []).length;
  assert(
    emojiFontCount48 >= 3 &&
    css48.includes('Apple Color Emoji') &&
    css48.includes('Noto Color Emoji') &&
    popupCss48.includes('Segoe UI Emoji') &&
    popupCss48.includes('Noto Color Emoji'),
    `48d color emoji font fallback missing in CSS (app count=${emojiFontCount48})`
  );

  // Case 49: giphy_media_info GIF & Sticker parsing, \uFFFC cleanup, blur/unlock rendering & CSS
  casesRun += 1;
  const batch49 = tco.RelayParser.normalizeRelayPayload({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '4901',
                    code: 'GIF_49',
                    taken_at: 1730002000,
                    user: { pk: '49', username: 'gifuser' },
                    caption: { text: 'Reaction \uFFFC🔥' },
                    text_post_app_info: {
                      giphy_media_info: {
                        is_sticker: false,
                        title: 'Excited wave',
                        first_party_cdn_proxied_images: {
                          fixed_height: { webp: 'https://proxied.example.com/gif.webp', width: '320', height: '200' }
                        },
                        images: {
                          fixed_height: { webp: 'https://media.example.com/gif.webp', width: '320', height: '200' }
                        }
                      }
                    }
                  }
                }
              ]
            }
          },
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '4902',
                    code: 'STICKER_ONLY_49',
                    taken_at: 1730002001,
                    user: { pk: '49', username: 'gifuser' },
                    caption: { text: '\uFFFC\uFFFC' },
                    text_post_app_info: {
                      giphy_media_info: {
                        is_sticker: true,
                        title: 'Thumbs sticker',
                        first_party_cdn_proxied_images: {
                          fixed_height: { webp: 'https://proxied.example.com/stk.webp', width: '160', height: '160' }
                        },
                        images: {
                          fixed_height: { webp: 'https://media.example.com/stk.webp', width: '160', height: '160' }
                        }
                      }
                    }
                  }
                },
                {
                  post: {
                    pk: '4903',
                    code: 'STICKER_REPLY_49',
                    taken_at: 1730002002,
                    user: { pk: '50', username: 'repuser' },
                    caption: { text: '\uFFFCReply 👨‍👩‍👧‍👦❤️' },
                    text_post_app_info: {
                      giphy_media_info: {
                        is_sticker: true,
                        title: 'Reply sticker',
                        images: {
                          original: { url: 'https://media.example.com/rep.gif', width: '150', height: '150' }
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  }, { friendlyName: 'HomeTimelineQuery' });

  const gifPost49 = batch49.entities.posts.GIF_49;
  const stkPost49 = batch49.entities.posts.STICKER_ONLY_49;
  const repPost49 = batch49.entities.posts.STICKER_REPLY_49;
  const gifM49 = gifPost49?.content?.media?.[0];
  const stkM49 = stkPost49?.content?.media?.[0];
  const repM49 = repPost49?.content?.media?.[0];
  const stkSubj49 = tco.deriveSubject(stkPost49, { uiLang: 'en' });
  assert(
    gifPost49?.content?.text === 'Reaction 🔥' &&
    gifPost49.content.media.length === 1 &&
    gifM49?.url === 'https://proxied.example.com/gif.webp' &&
    gifM49?.fallbackUrl === 'https://media.example.com/gif.webp' &&
    gifM49?.isGif === true &&
    gifM49?.isSticker === false &&
    stkPost49?.content?.text === '' &&
    !/[\uFFFC\u25A1\u2591-\u2593]/.test(stkSubj49) &&
    stkSubj49.includes('image attachment') &&
    stkM49?.url === 'https://proxied.example.com/stk.webp' &&
    stkM49?.fallbackUrl === 'https://media.example.com/stk.webp' &&
    stkM49?.isSticker === true &&
    stkM49?.isGif === true &&
    repPost49?.content?.text === 'Reply 👨‍👩‍👧‍👦❤️' &&
    repM49?.url === 'https://media.example.com/rep.gif' &&
    repM49?.isSticker === true,
    `49a giphy_media_info parsing/cleanup failed: gif=${JSON.stringify(gifM49)} stk=${JSON.stringify(stkM49)} subj=${JSON.stringify(stkSubj49)} rep=${JSON.stringify(repPost49?.content)}`
  );

  // 49b: Sticker blurMedia locked vs unlocked rendering + referrerpolicy + fallback attr
  const stLocked49 = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: true });
  const lockedHtml49 = tco.FeedView.renderMediaHtml(stkPost49.content.media, stkPost49.id, false, stkPost49.id, stLocked49);
  const stUnlocked49 = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: true });
  stUnlocked49.unlockedMediaKeys.add(`${stkPost49.id}:0`);
  const unlockedHtml49 = tco.FeedView.renderMediaHtml(stkPost49.content.media, stkPost49.id, false, stkPost49.id, stUnlocked49);
  const gifHtml49 = tco.FeedView.renderMediaHtml(gifPost49.content.media, gifPost49.id, true, gifPost49.id, stLocked49);
  const css49 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  assert(
    lockedHtml49.includes('is-sticker') &&
    lockedHtml49.includes('blurred') &&
    lockedHtml49.includes('data-act="unlock-media"') &&
    lockedHtml49.includes('referrerpolicy="no-referrer"') &&
    lockedHtml49.includes('data-fallback-src="https://media.example.com/stk.webp"') &&
    unlockedHtml49.includes('is-sticker') &&
    unlockedHtml49.includes('data-act="lightbox"') &&
    gifHtml49.includes('is-gif') &&
    !gifHtml49.includes('is-sticker') &&
    css49.includes('.tco-media-box.is-sticker') &&
    css49.includes('.tco-media-box.is-gif img'),
    `49b sticker/gif rendering or CSS failed`
  );

  // Case 50: inline_sticker fragments (DhR90FdkhB8 fixture), order preservation, blur/unlock, subject/preview & store merge protection
  casesRun += 1;
  const stkUrl50 = 'https://media1.giphy.com/media/v1/200.gif';
  const batch50 = tco.RelayParser.normalizeRelayPayload({
    data: {
      feedData: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '5001',
                    code: 'DhR90FdkhB8',
                    taken_at: 1730003000,
                    user: { pk: '50', username: 'stkposter' },
                    caption: { text: '▓▓▓' },
                    text_post_app_info: {
                      giphy_media_info: null,
                      text_fragments: {
                        fragments: [
                          {
                            fragment_type: 'inline_sticker',
                            plaintext: '□',
                            inline_sticker_fragment: { community_inline_sticker_id: 'c1', sticker_id: 's1', sticker_url: stkUrl50 }
                          },
                          {
                            fragment_type: 'inline_sticker',
                            plaintext: '□',
                            inline_sticker_fragment: { community_inline_sticker_id: 'c1', sticker_id: 's1', sticker_url: stkUrl50 }
                          },
                          {
                            fragment_type: 'inline_sticker',
                            plaintext: '□',
                            inline_sticker_fragment: { community_inline_sticker_id: 'c1', sticker_id: 's1', sticker_url: stkUrl50 }
                          }
                        ]
                      }
                    }
                  }
                },
                {
                  post: {
                    pk: '5002',
                    code: 'MIXED_STK_50',
                    taken_at: 1730003001,
                    user: { pk: '51', username: 'replier50' },
                    caption: { text: '笑死 ▓ 真的' },
                    text_post_app_info: {
                      text_fragments: {
                        fragments: [
                          { fragment_type: 'plaintext', plaintext: '笑死 ' },
                          {
                            fragment_type: 'inline_sticker',
                            plaintext: '□',
                            inline_sticker_fragment: { sticker_id: 's2', sticker_url: 'https://media1.giphy.com/media/v2/200.gif' }
                          },
                          { fragment_type: 'plaintext', plaintext: ' 真的' }
                        ]
                      }
                    }
                  }
                }
              ]
            }
          },
          {
            node: {
              thread_items: [
                {
                  post: {
                    pk: '5003',
                    code: 'USER_BOX_50',
                    taken_at: 1730003002,
                    user: { pk: '52', username: 'boxuser' },
                    caption: { text: '勾選 □ 完成' },
                    text_post_app_info: {
                      text_fragments: {
                        fragments: [
                          { fragment_type: 'plaintext', plaintext: '勾選 □ 完成' }
                        ]
                      }
                    }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  }, { friendlyName: 'HomeTimelineQuery' });

  const pureStk50 = batch50.entities.posts.DhR90FdkhB8;
  const mixedStk50 = batch50.entities.posts.MIXED_STK_50;
  const userBox50 = batch50.entities.posts.USER_BOX_50;

  assert(
    pureStk50?.content?.text === '' &&
    Array.isArray(pureStk50.content.inlineSegments) &&
    pureStk50.content.inlineSegments.length === 3 &&
    pureStk50.content.inlineSegments.every((s) => s.type === 'sticker' && s.url === stkUrl50) &&
    pureStk50.content.media.length === 0 &&
    pureStk50.hasMedia === true &&
    !/[\u2593\u25A1]/.test(pureStk50.content.text),
    `50a pure inline_sticker parsing failed: ${JSON.stringify(pureStk50?.content)}`
  );

  assert(
    mixedStk50?.content?.text === '笑死  真的' &&
    mixedStk50.content.inlineSegments.length === 3 &&
    mixedStk50.content.inlineSegments[0].type === 'text' &&
    mixedStk50.content.inlineSegments[0].text === '笑死 ' &&
    mixedStk50.content.inlineSegments[1].type === 'sticker' &&
    mixedStk50.content.inlineSegments[2].type === 'text' &&
    mixedStk50.content.inlineSegments[2].text === ' 真的' &&
    !mixedStk50.content.text.includes('□') &&
    userBox50?.content?.text === '勾選 □ 完成',
    `50b/d mixed inline_sticker or user-typed box failed: mixed=${JSON.stringify(mixedStk50?.content)} box=${JSON.stringify(userBox50?.content?.text)}`
  );

  // 50c: FeedView rendering pure sticker post (blurMedia locked + unlocked)
  const st50 = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'classic-mail', blurMedia: true });
  st50.entities.posts.DhR90FdkhB8 = pureStk50;
  st50.postsById.set('DhR90FdkhB8', pureStk50);
  st50.selectedId = 'DhR90FdkhB8';
  const mp50Locked = makeModernPane47();
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderPostReading(
    { store: st50, root: { dataset: { theme: 'classic-mail' }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
    mp50Locked.pane
  );
  const lockedHtml50 = mp50Locked.mainEl.innerHTML;
  st50.unlockedMediaKeys.add('DhR90FdkhB8:is:0');
  const mp50Unlocked = makeModernPane47();
  tco.FeedView.resetReadingCache();
  tco.FeedView.renderPostReading(
    { store: st50, root: { dataset: { theme: 'classic-mail' }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
    mp50Unlocked.pane
  );
  const unlockedHtml50 = mp50Unlocked.mainEl.innerHTML;
  assert(
    lockedHtml50.includes('tco-text is-sticker-only') &&
    (lockedHtml50.match(/tco-inline-sticker blurred/g) || []).length === 3 &&
    (lockedHtml50.match(/referrerpolicy="no-referrer"/g) || []).length === 3 &&
    !lockedHtml50.includes('▓▓▓') &&
    !lockedHtml50.includes('□□□') &&
    (unlockedHtml50.match(/tco-inline-sticker blurred/g) || []).length === 2,
    `50c inline_sticker rendering/blur/unlock failed`
  );

  // 50e: deriveSubject & derivePreview for pure sticker post
  const subjZh50 = tco.deriveSubject(pureStk50, { uiLang: 'zh-Hant' });
  const prevZh50 = tco.derivePreview(pureStk50, 'zh-Hant');
  const subjEn50 = tco.deriveSubject(pureStk50, { uiLang: 'en' });
  const prevEn50 = tco.derivePreview(pureStk50, 'en');
  assert(
    subjZh50 === '貼圖 × 3' &&
    prevZh50 === '傳送了 3 張貼圖' &&
    subjEn50 === '3 stickers' &&
    prevEn50 === 'Shared 3 sticker(s)',
    `50e subject/preview mismatch: ${JSON.stringify({ subjZh50, prevZh50, subjEn50, prevEn50 })}`
  );

  // 50f: Store merge preserves inlineSegments when stripped update arrives, and never copies old ▓▓▓ text over pure sticker
  const mergeStore50 = new tco.Store(tco.DEFAULT_CONFIG);
  const oldMasked50 = tco.Schema.createPostRecord({
    id: 'STK_MRG_50',
    pk: '5010',
    url: 'https://www.threads.com/@stk/post/STK_MRG_50',
    author: { username: 'stk' },
    text: '▓▓▓'
  });
  const bOld50 = tco.Schema.createStandardBatch('old', 'for_you');
  bOld50.entities.posts.STK_MRG_50 = oldMasked50;
  bOld50.collections.feedsByKey.for_you = ['STK_MRG_50'];
  mergeStore50.ingestBatch(bOld50, { commitFeed: true, append: false });

  const upgraded50 = tco.Schema.createPostRecord({
    id: 'STK_MRG_50',
    pk: '5010',
    url: 'https://www.threads.com/@stk/post/STK_MRG_50',
    author: { username: 'stk' },
    text: '',
    inlineSegments: [{ type: 'sticker', url: stkUrl50, alt: 'Sticker' }]
  });
  const bNew50 = tco.Schema.createStandardBatch('new', 'for_you');
  bNew50.entities.posts.STK_MRG_50 = upgraded50;
  mergeStore50.ingestBatch(bNew50, { commitFeed: false });
  const afterUpgrade50 = mergeStore50.getPost('STK_MRG_50');

  const stripped50 = tco.Schema.createPostRecord({
    id: 'STK_MRG_50',
    pk: '5010',
    url: 'https://www.threads.com/@stk/post/STK_MRG_50',
    author: { username: 'stk' },
    text: '▓▓▓',
    inlineSegments: []
  });
  const bStrip50 = tco.Schema.createStandardBatch('strip', 'for_you');
  bStrip50.entities.posts.STK_MRG_50 = stripped50;
  mergeStore50.ingestBatch(bStrip50, { commitFeed: false });
  const afterStrip50 = mergeStore50.getPost('STK_MRG_50');
  const css50 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  assert(
    afterUpgrade50.content.text === '' &&
    afterUpgrade50.content.inlineSegments.length === 1 &&
    afterStrip50.content.text === '' &&
    afterStrip50.content.inlineSegments.length === 1 &&
    css50.includes('.tco-inline-sticker') &&
    css50.includes('.tco-text.is-sticker-only'),
    `50f Store merge protection or CSS failed: up=${JSON.stringify(afterUpgrade50?.content)} strip=${JSON.stringify(afterStrip50?.content)}`
  );

  // Case 51: Native server-order Reply Sorting (TOP / RECENT only, per-post state, no client-side re-sorting)
  casesRun += 1;
  const mkRep51 = (id, ts, likes, likesLabel, opts = {}) => tco.Schema.createPostRecord({
    id,
    pk: String(Math.floor(ts / 1000)),
    url: `https://www.threads.com/@u/post/${id}`,
    author: { username: opts.username || 'u' },
    timestamp: ts,
    text: `Reply ${id}`,
    likes,
    likesLabel,
    depth: opts.depth || 0,
    parentReplyId: opts.parentReplyId || null,
    replyGroupId: opts.replyGroupId || null,
    isSelfThread: Boolean(opts.isSelfThread)
  });

  const grpA_root = mkRep51('A_ROOT', 3000, 50, '50', { replyGroupId: 'grpA' });
  const grpB_root = mkRep51('B_ROOT', 5000, 0, '1.2K', { replyGroupId: 'grpB' });
  assert(
    typeof tco.FeedView.parseReplyLikes === 'undefined' &&
    typeof tco.FeedView.sortRepliesGrouped === 'undefined',
    '51a client-side fake reply sorting helpers must be removed'
  );

  // 51b: Reading pane shows data-act="reply-sort" when replies > 1, hasNextPage, or sort === 'RECENT'
  const renderSortPillCheck51 = (repList, opts = {}) => {
    const st = new tco.Store({ ...tco.DEFAULT_CONFIG, theme: 'classic-mail' });
    const rootPost = tco.Schema.createPostRecord({
      id: 'POST_51',
      pk: '5100',
      url: 'https://www.threads.com/@op/post/POST_51',
      author: { username: 'op' },
      text: 'Root post 51'
    });
    st.entities.posts.POST_51 = rootPost;
    st.postsById.set('POST_51', rootPost);
    st.selectedId = 'POST_51';
    st.repliesOpenIds.add('POST_51');
    st.repliesById.set('POST_51', repList);
    if (opts.sort) st.setReplySort('POST_51', opts.sort);
    if (opts.hasNextPage) {
      st.collections.replyPageInfoByPostId.POST_51 = { endCursor: 'CUR_51', hasNextPage: true, loadingMore: false };
    }
    const mp = makeModernPane47();
    tco.FeedView.resetReadingCache();
    tco.FeedView.renderPostReading(
      { store: st, root: { dataset: { theme: 'classic-mail' }, querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
      mp.pane
    );
    return { mainHtml: mp.mainEl.innerHTML, store: st };
  };
  const r0_51 = renderSortPillCheck51([]);
  const r1_51 = renderSortPillCheck51([grpA_root]);
  const r1More_51 = renderSortPillCheck51([grpA_root], { hasNextPage: true });
  const r1Recent_51 = renderSortPillCheck51([grpA_root], { sort: 'RECENT' });
  const r2_51 = renderSortPillCheck51([grpA_root, grpB_root]);
  let menuItems51 = [];
  tco.FeedView.module.actions['reply-sort'](
    { store: r2_51.store, openMenu(_el, items) { menuItems51 = items || []; }, render() {}, renderAll() {} },
    {}
  );
  const css51 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  assert(
    !r0_51.mainHtml.includes('data-act="reply-sort"') &&
    !r1_51.mainHtml.includes('data-act="reply-sort"') &&
    r1More_51.mainHtml.includes('data-act="reply-sort"') &&
    r1Recent_51.mainHtml.includes('data-act="reply-sort"') &&
    r2_51.mainHtml.includes('data-act="reply-sort"') &&
    r2_51.mainHtml.includes('tco-reply-sort-pill') &&
    menuItems51.length === 2 &&
    menuItems51[0].label.startsWith('✓ ') &&
    !menuItems51[1].label.startsWith('✓ ') &&
    Boolean(tco.I18N.en.reading?.replySortBtn && tco.I18N['zh-Hant'].reading?.replySortBtn) &&
    Boolean(tco.I18N.en.reading?.replySortTop && tco.I18N['zh-Hant'].reading?.replySortTop) &&
    Boolean(tco.I18N.en.reading?.replySortRecent && tco.I18N['zh-Hant'].reading?.replySortRecent) &&
    Boolean(tco.I18N.en.reading?.replySortFailed && tco.I18N['zh-Hant'].reading?.replySortFailed) &&
    !tco.I18N.en.reading?.replySortDefault &&
    !tco.I18N.en.reading?.replySortOldest &&
    !tco.I18N.en.reading?.replySortLikes &&
    css51.includes('.tco-reply-sort-pill') &&
    css51.includes('.tco-replies-list.is-sorting'),
    '51b-e native reply-sort pill visibility, 2-option menu, I18N parity, or CSS check failed'
  );

  // 52. Spacebar blur passthrough, in-place reveal DOM preservation, media dimensions & scrollbar-gutter
  casesRun++;
  const mkClassList52 = (initial = []) => {
    const set = new Set(initial.filter(Boolean));
    return {
      contains(c) { return set.has(c); },
      add(c) { if (c) set.add(c); },
      remove(c) { set.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) { set.add(c); return true; }
        set.delete(c); return false;
      },
      toArray() { return Array.from(set); }
    };
  };
  const mkEl52 = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const dataset = Object.assign({}, opts.dataset || {});
    for (const [k, v] of attrs.entries()) {
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (!(camel in dataset)) dataset[camel] = String(v);
      }
    }
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      classList: mkClassList52(opts.classes || []),
      dataset,
      style: {},
      children: [],
      parentNode: null,
      isConnected: true,
      textContent: opts.textContent || '',
      title: opts.title || '',
      get src() { return attrs.get('src') || ''; },
      set src(v) { attrs.set('src', String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) {
        const sv = String(v);
        attrs.set(k, sv);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          dataset[camel] = sv;
        }
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          delete dataset[camel];
        }
      },
      appendChild(child) {
        if (!child) return child;
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      matches(sel) {
        if (!sel) return false;
        if (sel === 'img') return el.tagName === 'IMG';
        if (sel === 'video') return el.tagName === 'VIDEO';
        if (sel === '.tco-info-left span') return el.tagName === 'SPAN' && Boolean(el.parentNode?.classList?.contains('tco-info-left'));
        if (sel === '.tco-live-video .tco-live-bar') return el.classList.contains('tco-live-bar');
        const attrMatch = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i);
        if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
        if (sel.startsWith('#')) return el.id === sel.slice(1);
        if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
        return false;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children || []) {
            if (ch.matches?.(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      }
    };
    for (const ch of opts.children || []) el.appendChild(ch);
    return el;
  };

  // 52a: blurMedia: false -> Spacebar must NOT intercept or call preventDefault
  const store52a = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: false, uiLang: 'en' });
  const post52 = tco.Schema.createPostRecord({
    id: 'P52',
    pk: '520001',
    username: 'user52',
    text: 'Check media',
    hasMedia: true,
    media: [
      { type: 'image', url: 'https://cdn.example.com/52-full.jpg', thumbUrl: 'https://cdn.example.com/52-thumb.jpg', width: 800, height: 600 },
      { type: 'video', url: 'https://cdn.example.com/52.mp4', width: 720, height: 1280 }
    ],
    linkCards: [{ url: 'https://example.com/a', title: 'A', thumb: 'https://cdn.example.com/52-link.jpg' }],
    inlineSegments: [
      { type: 'text', text: 'hi ' },
      { type: 'sticker', url: 'https://media1.giphy.com/media/s52/200.gif', alt: 'Sticker' }
    ]
  });
  store52a.upsertEntities({ posts: [post52] });
  store52a.selectedId = post52.id;
  store52a.hasUserSelectedPost = true;
  let prevented52a = false;
  let renderCount52a = 0;
  const handled52a = tco.FeedView.module.onKeydown(
    { key: ' ', preventDefault() { prevented52a = true; } },
    { store: store52a, root: { querySelector: () => null }, render() { renderCount52a++; } }
  );
  assert(
    handled52a === false && !prevented52a && store52a.revealedIds.size === 0 && renderCount52a === 0,
    `52a Spacebar must pass through when blurMedia is false (handled=${handled52a}, prevented=${prevented52a}, renders=${renderCount52a})`
  );

  // 52b: blurMedia: true -> Spacebar & reveal toggle in place without replacing .tco-msg-card or <video>
  const store52b = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: true, hoverPeek: true, uiLang: 'en' });
  store52b.upsertEntities({ posts: [post52] });
  store52b.selectedId = post52.id;
  store52b.hasUserSelectedPost = true;
  const imgNode52 = mkEl52('img', {
    attrs: {
      src: 'https://cdn.example.com/52-thumb.jpg',
      'data-full-src': 'https://cdn.example.com/52-full.jpg',
      'data-thumb-src': 'https://cdn.example.com/52-thumb.jpg'
    }
  });
  const imgMask52 = mkEl52('div', { classes: ['tco-media-mask'] });
  const imgBox52 = mkEl52('div', {
    classes: ['tco-media-box', 'blurred', 'peek'],
    attrs: { 'data-act': 'unlock-media', 'data-key': 'P52', 'data-mkey': 'P52:0' },
    children: [imgNode52, imgMask52]
  });
  const vidNode52 = mkEl52('video', { attrs: { src: 'https://cdn.example.com/52.mp4' } });
  const vidMask52 = mkEl52('div', { classes: ['tco-media-mask'] });
  const vidBox52 = mkEl52('div', {
    classes: ['tco-media-box', 'blurred', 'peek'],
    attrs: { 'data-act': 'unlock-media', 'data-key': 'P52', 'data-mkey': 'P52:1', 'data-vnum': '1' },
    children: [vidNode52, vidMask52]
  });
  const linkThumb52 = mkEl52('div', { classes: ['tco-link-thumb', 'blurred', 'peek'] });
  const sticker52 = mkEl52('span', {
    classes: ['tco-inline-sticker', 'blurred', 'peek'],
    attrs: { 'data-act': 'unlock-media', 'data-mkey': 'P52:is:1' }
  });
  const infoText52 = mkEl52('span', { textContent: 'blocked' });
  const infoLeft52 = mkEl52('div', { classes: ['tco-info-left'], children: [infoText52] });
  const revealBtn52 = mkEl52('button', {
    classes: ['tco-btn'],
    attrs: { 'data-act': 'reveal', 'data-key': 'P52' },
    textContent: store52b.t().reading.downloadPics
  });
  const infoBar52 = mkEl52('div', {
    classes: ['tco-info-bar'],
    attrs: { 'data-media-summary': '1 image(s), 1 video(s)' },
    children: [infoLeft52, revealBtn52]
  });
  const msgCard52 = mkEl52('div', {
    classes: ['tco-msg-card'],
    children: [infoBar52, imgBox52, vidBox52, linkThumb52, sticker52]
  });
  const detailShell52 = mkEl52('div', {
    classes: ['tco-detail-shell'],
    attrs: { 'data-post-id': 'P52' },
    children: [msgCard52]
  });
  const scroller52 = mkEl52('div', {
    classes: ['tco-reading-scroll'],
    children: [detailShell52]
  });
  scroller52.scrollTop = 240;
  const readingPane52 = mkEl52('div', {
    classes: ['tco-reading-pane'],
    children: [scroller52]
  });
  readingPane52.id = 'tco-reading';
  const root52 = mkEl52('div', { children: [readingPane52] });
  let renderCount52b = 0;
  let prevented52b = false;
  const ctx52b = {
    store: store52b,
    root: root52,
    readingPane: readingPane52,
    render() { renderCount52b++; }
  };
  const handled52b = tco.FeedView.module.onKeydown(
    { key: ' ', preventDefault() { prevented52b = true; } },
    ctx52b
  );
  assert(
    handled52b === true &&
    prevented52b === true &&
    renderCount52b === 0 &&
    detailShell52.querySelector('.tco-msg-card') === msgCard52 &&
    detailShell52.querySelector('video') === vidNode52 &&
    !imgBox52.classList.contains('blurred') &&
    !vidBox52.classList.contains('blurred') &&
    imgBox52.getAttribute('data-act') === 'lightbox' &&
    vidBox52.getAttribute('data-act') === null &&
    imgNode52.src === 'https://cdn.example.com/52-full.jpg' &&
    !linkThumb52.classList.contains('blurred') &&
    !sticker52.classList.contains('blurred') &&
    revealBtn52.textContent === store52b.t().reading.hideContent &&
    scroller52.scrollTop === 240,
    `52b Spacebar reveal must toggle in place without replacing msg-card/video or re-rendering (renders=${renderCount52b}, act=${imgBox52.getAttribute('data-act')}, src=${imgNode52.src}, top=${scroller52.scrollTop})`
  );
  tco.FeedView.module.actions.reveal(ctx52b, revealBtn52, null);
  assert(
    renderCount52b === 0 &&
    detailShell52.querySelector('video') === vidNode52 &&
    imgBox52.classList.contains('blurred') &&
    vidBox52.classList.contains('blurred') &&
    imgBox52.getAttribute('data-act') === 'unlock-media' &&
    vidBox52.getAttribute('data-act') === 'unlock-media' &&
    imgNode52.src === 'https://cdn.example.com/52-thumb.jpg' &&
    linkThumb52.classList.contains('blurred') &&
    sticker52.classList.contains('blurred') &&
    infoText52.textContent === store52b.t().reading.blockedMsg('1 image(s), 1 video(s)') &&
    (revealBtn52.textContent === store52b.t().reading.downloadPics || revealBtn52.textContent === store52b.t().feedback.reblurred) &&
    scroller52.scrollTop === 240,
    '52b reveal action must re-blur in place without rebuilding DOM or moving scrollTop'
  );

  // 52b2: Spacebar & reveal re-blur must clear unlockedMediaKeys (including single-unlocked reply images)
  casesRun++;
  const store52b2 = new tco.Store({ ...tco.DEFAULT_CONFIG, blurMedia: true, hoverPeek: true, uiLang: 'en' });
  const post52r = tco.Schema.createPostRecord({
    id: 'P52R',
    pk: '520090',
    username: 'user52r',
    text: 'Thread with reply image'
  });
  const reply52r = tco.Schema.createPostRecord({
    id: 'R52_1',
    pk: '520091',
    username: 'replyuser52',
    text: 'Reply photo',
    hasMedia: true,
    media: [
      { type: 'image', url: 'https://cdn.example.com/52r-full.jpg', thumbUrl: 'https://cdn.example.com/52r-thumb.jpg', width: 800, height: 600 }
    ]
  });
  store52b2.upsertEntities({ posts: [post52r, reply52r] });
  store52b2.commitReplies(post52r.id, [reply52r.id], { merge: false, silent: true });
  store52b2.selectedId = post52r.id;
  store52b2.hasUserSelectedPost = true;
  store52b2.repliesOpenIds.add(post52r.id);
  const replyImgNode52 = mkEl52('img', {
    attrs: {
      src: 'https://cdn.example.com/52r-full.jpg',
      'data-full-src': 'https://cdn.example.com/52r-full.jpg',
      'data-thumb-src': 'https://cdn.example.com/52r-thumb.jpg'
    }
  });
  const replyReblurBtn52 = mkEl52('button', {
    classes: ['tco-media-reblur-btn'],
    attrs: { 'data-act': 'unlock-media', 'data-mkey': 'R52_1:0' }
  });
  const replyImgBox52 = mkEl52('div', {
    classes: ['tco-media-box'],
    attrs: { 'data-act': 'lightbox', 'data-key': 'P52R', 'data-mkey': 'R52_1:0' },
    children: [replyImgNode52, replyReblurBtn52]
  });
  const infoText52r = mkEl52('span', { textContent: 'blocked' });
  const infoLeft52r = mkEl52('div', { classes: ['tco-info-left'], children: [infoText52r] });
  const revealBtn52r = mkEl52('button', {
    classes: ['tco-btn'],
    attrs: { 'data-act': 'reveal', 'data-key': 'P52R' },
    textContent: store52b2.t().reading.downloadPics
  });
  const infoBar52r = mkEl52('div', {
    classes: ['tco-info-bar'],
    attrs: { 'data-media-summary': '1 image(s)' },
    children: [infoLeft52r, revealBtn52r]
  });
  const msgCard52r = mkEl52('div', {
    classes: ['tco-msg-card'],
    children: [infoBar52r, replyImgBox52]
  });
  const detailShell52r = mkEl52('div', {
    classes: ['tco-detail-shell'],
    attrs: { 'data-post-id': 'P52R' },
    children: [msgCard52r]
  });
  const scroller52r = mkEl52('div', {
    classes: ['tco-reading-scroll'],
    children: [detailShell52r]
  });
  const readingPane52r = mkEl52('div', {
    classes: ['tco-reading-pane'],
    children: [scroller52r]
  });
  readingPane52r.id = 'tco-reading';
  const root52r = mkEl52('div', { children: [readingPane52r] });
  let renderCount52b2 = 0;
  let prevented52b2 = false;
  const ctx52b2 = {
    store: store52b2,
    root: root52r,
    readingPane: readingPane52r,
    render() { renderCount52b2++; }
  };
  // Sub-case 1: single-unlocked reply image + Space re-blur
  store52b2.unlockedMediaKeys.add('R52_1:0');
  const handled52b2 = tco.FeedView.module.onKeydown(
    { key: ' ', preventDefault() { prevented52b2 = true; } },
    ctx52b2
  );
  assert(
    handled52b2 === true &&
    prevented52b2 === true &&
    renderCount52b2 === 0 &&
    !store52b2.revealedIds.has('P52R') &&
    !store52b2.unlockedMediaKeys.has('R52_1:0') &&
    store52b2.unlockedMediaKeys.size === 0 &&
    replyImgBox52.classList.contains('blurred') &&
    replyImgBox52.getAttribute('data-act') === 'unlock-media' &&
    replyImgNode52.src === 'https://cdn.example.com/52r-thumb.jpg',
    `52b2 sub-case 1: Space re-blur must clear single-unlocked reply image key and re-blur box (revealed=${store52b2.revealedIds.has('P52R')}, keys=${Array.from(store52b2.unlockedMediaKeys).join(',')}, blurred=${replyImgBox52.classList.contains('blurred')}, act=${replyImgBox52.getAttribute('data-act')}, src=${replyImgNode52.src})`
  );
  // Sub-case 2: full reveal + lingering unlockedMediaKeys + Space re-blur
  tco.FeedView.module.onKeydown({ key: ' ', preventDefault() {} }, ctx52b2);
  assert(
    store52b2.revealedIds.has('P52R') && !replyImgBox52.classList.contains('blurred'),
    '52b2 sub-case 2 setup: Space must reveal post and reply image'
  );
  store52b2.unlockedMediaKeys.add('R52_1:0');
  tco.FeedView.module.onKeydown({ key: ' ', preventDefault() {} }, ctx52b2);
  assert(
    renderCount52b2 === 0 &&
    !store52b2.revealedIds.has('P52R') &&
    store52b2.unlockedMediaKeys.size === 0 &&
    replyImgBox52.classList.contains('blurred'),
    '52b2 sub-case 2: Space re-blur from full reveal must clear lingering unlockedMediaKeys'
  );
  // Sub-case 3: actions.reveal Hide Content clears lingering unlockedMediaKeys
  tco.FeedView.module.onKeydown({ key: ' ', preventDefault() {} }, ctx52b2);
  assert(
    store52b2.revealedIds.has('P52R') && !replyImgBox52.classList.contains('blurred'),
    '52b2 sub-case 3 setup: Space must reveal post before clicking Hide Content'
  );
  store52b2.unlockedMediaKeys.add('R52_1:0');
  tco.FeedView.module.actions.reveal(ctx52b2, revealBtn52r, null);
  assert(
    renderCount52b2 === 0 &&
    !store52b2.revealedIds.has('P52R') &&
    store52b2.unlockedMediaKeys.size === 0 &&
    replyImgBox52.classList.contains('blurred') &&
    replyImgBox52.getAttribute('data-act') === 'unlock-media',
    '52b2 sub-case 3: reveal action Hide Content must clear lingering unlockedMediaKeys and re-blur box'
  );

  // 52c: relay-parser preserves image/video width & height and renderMediaHtml emits aspect-ratio attrs
  const mediaBatch52 = tco.RelayParser.normalizeRelayPayload({
    data: {
      feedData: {
        edges: [{
          node: {
            thread_items: [{
              post: {
                id: '520002_1',
                pk: '520002',
                code: 'DIM52',
                taken_at: 1730000200,
                user: { pk: '9952', username: 'dimuser' },
                caption: { text: 'dims test' },
                carousel_media: [
                  {
                    original_width: 1080,
                    original_height: 1350,
                    image_versions2: {
                      candidates: [{ url: 'https://cdn.example.com/dim-img.jpg', width: 1080, height: 1350 }]
                    }
                  },
                  {
                    video_versions: [{ url: 'https://cdn.example.com/dim-vid.mp4', width: 720, height: 1280 }],
                    image_versions2: {
                      candidates: [{ url: 'https://cdn.example.com/dim-poster.jpg', width: 720, height: 1280 }]
                    }
                  }
                ]
              }
            }]
          }
        }]
      }
    }
  }, { friendlyName: 'HomeTimelineQuery' });
  const parsed52 = mediaBatch52.entities.posts.DIM52 || Object.values(mediaBatch52.entities.posts || {})[0];
  assert(
    parsed52 &&
    parsed52.content.media[0]?.width === 1080 &&
    parsed52.content.media[0]?.height === 1350 &&
    parsed52.content.media[1]?.width === 720 &&
    parsed52.content.media[1]?.height === 1280,
    `52c relay-parser must preserve width/height on image and video items, got ${JSON.stringify(parsed52?.content?.media)}`
  );
  const mediaHtml52 = tco.FeedView.renderMediaHtml(parsed52.content.media, parsed52.id, false, parsed52.id, store52b);
  assert(
    mediaHtml52.includes('width="1080" height="1350"') &&
    mediaHtml52.includes('aspect-ratio:1080/1350') &&
    mediaHtml52.includes('width="720" height="1280"') &&
    mediaHtml52.includes('aspect-ratio:720/1280') &&
    !mediaHtml52.includes('tco-media-box  '),
    `52c renderMediaHtml must emit dimension & aspect-ratio attributes without double spaces, got ${mediaHtml52}`
  );

  // 52d: CSS scrollbar-gutter: stable & AGENTS.md Native Threads Parity principle
  const css52 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
  const readingScrollBlock52 = css52.match(/\.tco-reading-scroll\s*\{[^}]*\}/)?.[0] || '';
  const dmScrollBlock52 = css52.match(/\.tco-dm-scroll\s*\{[^}]*\}/)?.[0] || '';
  const agents52 = fs.readFileSync(path.join(ROOT_DIR, 'AGENTS.md'), 'utf8');
  assert(
    readingScrollBlock52.includes('scrollbar-gutter: stable') &&
    dmScrollBlock52.includes('scrollbar-gutter: stable') &&
    agents52.includes('Native Threads Parity'),
    '52d CSS scrollbar-gutter: stable or AGENTS.md Native Threads Parity principle missing'
  );

  // 53. Native server-side BarcelonaPostPageDownwardQuery reply sorting & direct_replies group parsing
  casesRun++;
  const mkSyncThen53 = (val, isErr = false) => ({
    then(onFul, onRej) {
      try {
        const res = isErr
          ? (typeof onRej === 'function' ? onRej(val) : undefined)
          : (typeof onFul === 'function' ? onFul(val) : val);
        if (isErr && typeof onRej !== 'function') return mkSyncThen53(val, true);
        if (res && typeof res.then === 'function') return res;
        return mkSyncThen53(res, false);
      } catch (e) {
        return mkSyncThen53(e, true);
      }
    },
    catch(onRej) { return isErr && typeof onRej === 'function' ? mkSyncThen53(onRej(val), false) : this; },
    finally(cb) { if (typeof cb === 'function') cb(); return this; }
  });

  const rsCalls53 = [];
  let rsMode53 = 'recent_ok';
  const rsSandbox53 = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Map, Set, WeakMap, WeakSet, Date, Math, RegExp, JSON, Promise, Array, Object, Number, String, Boolean, Error, TypeError, URLSearchParams,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/@op/post/RS53', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/@op/post/RS53' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
      body: { contains() { return false; } },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (String(sel).includes('script')) {
          return [{ textContent: '{"require":[["LSD",[],{"token":"lsd_rs_53"}],["DTSGInitialData",[],{"token":"dtsg_rs_53"}]]}' }];
        }
        return [];
      },
      addEventListener() {}, removeEventListener() {}
    },
    setTimeout: () => 0, clearTimeout: () => {},
    fetch(url, init) {
      rsCalls53.push({ url: String(url || ''), method: init?.method || 'GET', body: String(init?.body || '') });
      if (rsMode53 === 'login_redirect') {
        return mkSyncThen53({ ok: true, url: 'https://www.threads.com/login?next=/api/graphql', text: () => mkSyncThen53('') });
      }
      if (rsMode53 === 'top_error_then_html') {
        if (String(url).includes('/api/graphql')) {
          return mkSyncThen53({
            ok: true,
            url: 'https://www.threads.com/api/graphql',
            text: () => mkSyncThen53(JSON.stringify({ errors: [{ message: 'invalid enum TOP' }], data: null }))
          });
        }
        return mkSyncThen53({
          ok: true,
          url: 'https://www.threads.com/@op/post/RS53',
          text: () => mkSyncThen53('<script type="application/json" data-sjs>{"data":{"media":{"id":"3500123456789_10","pk":"3500123456789","code":"RS53","taken_at":1730000100,"user":{"pk":"10","username":"op"},"caption":{"text":"Root"},"text_post_app_info":{"direct_replies":{"edges":[{"node":{"posts":{"edges":[{"node":{"pk":"9101","code":"TOP_FB_1","taken_at":1730000150,"user":{"pk":"21","username":"fb1"},"caption":{"text":"Top fallback reply"}}}]}}}],"page_info":{"end_cursor":"CUR_FB_1","has_next_page":true}}}}}}</script>')
        });
      }
      return mkSyncThen53({
        ok: true,
        url: 'https://www.threads.com/api/graphql',
        text: () => mkSyncThen53('for (;;);' + JSON.stringify({
          data: {
            media: {
              id: '3500123456789_10',
              pk: '3500123456789',
              code: 'RS53',
              taken_at: 1730000100,
              user: { pk: '10', username: 'op' },
              caption: { text: 'Root 53' },
              text_post_app_info: {
                direct_replies: {
                  edges: [
                    {
                      node: {
                        posts: {
                          edges: [
                            { node: { pk: '8001', code: 'DR_G1_A', taken_at: 1730000300, user: { pk: '31', username: 'r1' }, caption: { text: 'Recent root 1' }, text_post_app_info: { reply_level: 0 } } },
                            { node: { pk: '8002', code: 'DR_G1_B', taken_at: 1730000310, user: { pk: '32', username: 'r2' }, caption: { text: 'Child reply 1' }, text_post_app_info: { reply_level: 1, reply_to_author: { username: 'r1' }, reply_to_post_id: '8001' } } },
                            { node: { pk: '8003', code: 'DR_G1_C', taken_at: 1730000320, user: { pk: '33', username: 'r3' }, caption: { text: 'Grandchild reply' }, text_post_app_info: { reply_level: 2, reply_to_author: { username: 'r2' }, reply_to_post_id: '8002' } } }
                          ]
                        }
                      }
                    }
                  ],
                  page_info: { end_cursor: 'CUR_RECENT_53', has_next_page: false }
                }
              }
            }
          }
        }))
      });
    }
  };
  rsSandbox53.window = rsSandbox53;
  rsSandbox53.self = rsSandbox53;
  rsSandbox53.globalThis = rsSandbox53;
  const rsCtx53 = vm.createContext(rsSandbox53);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
    new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(rsCtx53);
  }
  const rsTco53 = rsSandbox53.window.TCO;
  const rsStore53 = new rsTco53.Store(rsTco53.DEFAULT_CONFIG);
  const rootPost53 = rsTco53.Schema.createPostRecord({ id: 'RS53', pk: '3500123456789_10', username: 'op', text: 'Root 53' });
  rsStore53.upsertEntities({ posts: [rootPost53] });

  // 53a: verify POST /api/graphql payload, numeric postID, sortOrder RECENT, filterType all, and 63 pv flags
  const pvCount53 = Object.keys(rsTco53.FeedAdapter.DEFAULT_POST_PAGE_DOWNWARD_QUERY.pvFlags || {}).length;
  let res53a = null;
  rsTco53.FeedAdapter.fetchSortedPostReplies(rootPost53, 'RECENT').then((r) => { res53a = r; });
  const req53a = rsCalls53[0] || {};
  const params53a = new URLSearchParams(req53a.body || '');
  const vars53a = JSON.parse(params53a.get('variables') || '{}');
  assert(
    pvCount53 === 63 &&
    req53a.method === 'POST' &&
    req53a.url.endsWith('/api/graphql') &&
    params53a.get('doc_id') === '42055502267381915' &&
    params53a.get('fb_api_req_friendly_name') === 'BarcelonaPostPageDownwardQuery' &&
    params53a.get('fb_api_caller_class') === 'RelayModern' &&
    vars53a.sortOrder === 'RECENT' &&
    vars53a.filterType === 'all' &&
    vars53a.postID === '3500123456789' &&
    vars53a.__relay_internal__pv__BarcelonaHasPermalinkIndentationrelayprovider === true &&
    res53a?.ok === true &&
    res53a.replies.length === 3,
    `53a fetchSortedPostReplies RECENT payload mismatch: pv=${pvCount53} doc=${params53a.get('doc_id')} postID=${vars53a.postID} sort=${vars53a.sortOrder} res=${JSON.stringify({ ok: res53a?.ok, len: res53a?.replies?.length })}`
  );

  // 53b: RelayParser direct_replies.edges[].node.posts.edges group & depth extraction
  const drBatch53 = rsTco53.RelayParser.normalizeRelayPayload({
    data: {
      media: {
        id: '3500123456789_10',
        pk: '3500123456789',
        code: 'RS53',
        taken_at: 1730000100,
        user: { pk: '10', username: 'op' },
        caption: { text: 'Root 53' },
        text_post_app_info: {
          direct_replies: {
            edges: [
              {
                node: {
                  posts: {
                    edges: [
                      { node: { pk: '8101', code: 'G1_0', taken_at: 1730000400, user: { pk: '41', username: 'u1' }, caption: { text: 'g1 root' }, text_post_app_info: { reply_level: 0 } } },
                      { node: { pk: '8102', code: 'G1_1', taken_at: 1730000410, user: { pk: '42', username: 'u2' }, caption: { text: 'g1 child' }, text_post_app_info: { reply_level: 1, reply_to_author: { username: 'u1' }, reply_to_post_id: '8101' } } },
                      { node: { pk: '8103', code: 'G1_2', taken_at: 1730000420, user: { pk: '43', username: 'u3' }, caption: { text: 'g1 grand' }, text_post_app_info: { reply_level: 2, reply_to_author: { username: 'u2' }, reply_to_post_id: '8102' } } }
                    ]
                  }
                }
              }
            ],
            page_info: { end_cursor: 'DR_CUR_53', has_next_page: true }
          }
        }
      }
    }
  }, { friendlyName: 'BarcelonaPostPageDownwardQuery', targetPostId: 'RS53', targetPostPk: '3500123456789' });
  const drIds53 = drBatch53.collections.repliesByPostId.RS53 || [];
  const dr0 = drBatch53.entities.posts.G1_0;
  const dr1 = drBatch53.entities.posts.G1_1;
  const dr2 = drBatch53.entities.posts.G1_2;
  assert(
    drIds53.join(',') === 'G1_0,G1_1,G1_2' &&
    dr0?.thread?.depth === 0 && dr0?.thread?.replyGroupId === 'G1_0' &&
    dr1?.thread?.depth === 1 && dr1?.thread?.parentReplyId === 'G1_0' && dr1?.thread?.replyGroupId === 'G1_0' &&
    dr2?.thread?.depth === 2 && dr2?.thread?.parentReplyId === 'G1_1' && dr2?.thread?.replyGroupId === 'G1_0' &&
    drBatch53.collections.replyPageInfoByPostId.RS53?.endCursor === 'DR_CUR_53' &&
    drBatch53.collections.replyPageInfoByPostId.RS53?.hasNextPage === true,
    `53b direct_replies group parse failed: ids=${drIds53.join(',')} depths=${dr0?.thread?.depth},${dr1?.thread?.depth},${dr2?.thread?.depth}`
  );

  // 53c: Store.replaceDetailReplies replaces replies & pageInfo completely without mixing TOP and RECENT
  const topRep53 = rsTco53.Schema.createPostRecord({ id: 'TOP_ONLY_1', pk: '7001', username: 't1', text: 'Top 1' });
  rsStore53.replaceDetailReplies('RS53', [topRep53], { endCursor: 'TOP_CUR', hasNextPage: true }, 'TOP');
  assert(
    rsStore53.getReplySort('RS53') === 'TOP' &&
    rsStore53.getReplies('RS53').map((r) => r.id).join(',') === 'TOP_ONLY_1' &&
    rsStore53.getReplyPageInfo('RS53')?.hasNextPage === true,
    '53c initial TOP replace failed'
  );
  rsStore53.replaceDetailReplies('RS53', res53a.replies, { endCursor: '', hasNextPage: false }, 'RECENT');
  assert(
    rsStore53.getReplySort('RS53') === 'RECENT' &&
    rsStore53.getReplies('RS53').map((r) => r.id).join(',') === 'DR_G1_A,DR_G1_B,DR_G1_C' &&
    !rsStore53.getReplies('RS53').some((r) => r.id === 'TOP_ONLY_1') &&
    rsStore53.getReplyPageInfo('RS53')?.hasNextPage === false &&
    rsStore53.getCachedRepliesForSort('RS53', 'TOP')?.replyIds?.join(',') === 'TOP_ONLY_1' &&
    rsStore53.getCachedRepliesForSort('RS53', 'RECENT')?.replyIds?.join(',') === 'DR_G1_A,DR_G1_B,DR_G1_C',
    '53c RECENT replace must fully replace TOP replies and hide load-more when hasNextPage=false'
  );

  // 53d: /login redirect returns session_expired
  rsMode53 = 'login_redirect';
  let res53d = null;
  rsTco53.FeedAdapter.fetchSortedPostReplies(rootPost53, 'RECENT').then((r) => { res53d = r; });
  assert(
    res53d?.ok === false && res53d?.reason === 'session_expired',
    `53d login redirect must return session_expired, got ${JSON.stringify(res53d)}`
  );

  // 53e: TOP GraphQL error falls back to permalink HTML/SJS fetch
  rsMode53 = 'top_error_then_html';
  let res53e = null;
  rsTco53.FeedAdapter.fetchSortedPostReplies(rootPost53, 'TOP').then((r) => { res53e = r; });
  assert(
    res53e?.ok === true && res53e?.via === 'permalink_fallback' && res53e?.replies?.[0]?.id === 'TOP_FB_1',
    `53e TOP GraphQL error must fall back to permalink fetch, got ${JSON.stringify({ ok: res53e?.ok, via: res53e?.via, first: res53e?.replies?.[0]?.id })}`
  );

  // 54. DM single-image send deduplication, single 'change' dispatch, stopPropagation & in-flight lock
  casesRun++;
  const dmTimers54 = [];
  const fileInputEvents54 = [];
  const boxEvents54 = [];
  let sendBtnClicks54 = 0;

  class MockDataTransfer54 {
    constructor() {
      const list = [];
      this.items = { add(f) { list.push(f); } };
      this.files = list;
    }
    setData() {}
  }
  class MockEvent54 {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.clipboardData = init.clipboardData || null;
      this.defaultPrevented = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() {}
  }
  const fakeFileInput54 = {
    files: null,
    getAttribute(k) { return k === 'accept' ? 'image/*' : ''; },
    closest() { return null; },
    dispatchEvent(ev) { fileInputEvents54.push(ev?.type || ''); return true; }
  };
  const fakeSendBtn54 = {
    disabled: false,
    innerText: 'Send',
    textContent: 'Send',
    getAttribute() { return ''; },
    closest() { return null; },
    getBoundingClientRect() { return { top: 100, left: 200, width: 60, height: 30 }; },
    click() { sendBtnClicks54++; }
  };
  const fakeParent54 = {
    parentElement: null,
    closest() { return null; },
    querySelectorAll(sel) { return sel === 'input[type="file"]' ? [fakeFileInput54] : []; }
  };
  const fakeBox54 = {
    parentElement: fakeParent54,
    textContent: '',
    closest() { return null; },
    focus() {},
    blur() {},
    getBoundingClientRect() { return { top: 100, left: 20, width: 200, height: 40 }; },
    dispatchEvent(ev) { boxEvents54.push(ev?.type || ''); return true; }
  };
  const dmSandbox54 = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Map, Set, WeakMap, WeakSet, Date, Math, RegExp, JSON, Promise, Array, Object, Number, String, Boolean, Error, TypeError, URLSearchParams,
    DataTransfer: MockDataTransfer54,
    Event: MockEvent54,
    ClipboardEvent: MockEvent54,
    KeyboardEvent: MockEvent54,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { href: 'https://www.threads.com/messages/t/T54', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/messages/t/T54' },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
      body: { contains() { return true; } },
      contains() { return true; },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (sel === '[role="textbox"][contenteditable="true"]') return [fakeBox54];
        if (sel === 'button, [role="button"]') return [fakeSendBtn54];
        return [];
      },
      addEventListener() {}, removeEventListener() {}
    },
    setTimeout(cb, ms) {
      const id = dmTimers54.length + 1;
      dmTimers54.push({ id, cb, ms });
      return id;
    },
    clearTimeout() {}
  };
  dmSandbox54.window = dmSandbox54;
  dmSandbox54.self = dmSandbox54;
  dmSandbox54.globalThis = dmSandbox54;
  const dmCtx54 = vm.createContext(dmSandbox54);
  for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/dom-utils.js', 'app/extractors/dm-adapter.js']) {
    new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(dmCtx54);
  }
  const dmTco54 = dmSandbox54.window.TCO;
  const fileA54 = { name: 'photo.png', size: 12345, type: 'image/png', lastModified: 1730000000 };
  const fileACopy54 = { name: 'photo.png', size: 12345, type: 'image/png', lastModified: 1730000000 };

  // 54a: dedupeDmFiles + attachFilesToNativeDm dispatches ONLY single 'change' (zero 'input', zero 'paste')
  assert(dmTco54.DmAdapter.dedupeDmFiles([fileA54, fileA54, fileACopy54]).length === 1, '54a dedupeDmFiles must collapse identical files');
  dmTco54.DmAdapter.attachFilesToNativeDm([fileA54, fileA54, fileACopy54]);
  assert(
    fileInputEvents54.length === 1 &&
    fileInputEvents54[0] === 'change' &&
    fakeFileInput54.files.length === 1 &&
    boxEvents54.length === 0,
    `54a attachFilesToNativeDm must dispatch exactly one change event with 1 file, got events=${JSON.stringify(fileInputEvents54)} files=${fakeFileInput54.files?.length} box=${JSON.stringify(boxEvents54)}`
  );

  // 54b: sendDmMessage acquires sendLocked BEFORE async attachFilesToNativeDm completes
  fileInputEvents54.length = 0;
  dmTco54.DmAdapter.sendDmMessage({ threadId: 'T54', files: [fileA54] });
  const concurrentTextRes54 = dmTco54.DmAdapter.sendDm('should-be-blocked');
  dmTco54.DmAdapter.sendDmMessage({ threadId: 'T54', files: [fileA54] });
  assert(
    concurrentTextRes54?.ok === false &&
    concurrentTextRes54?.reason === 'busy' &&
    fileInputEvents54.length === 1 &&
    fileInputEvents54[0] === 'change' &&
    sendBtnClicks54 === 0,
    `54b sendLocked must block concurrent calls during async attach window (res=${JSON.stringify(concurrentTextRes54)}, events=${JSON.stringify(fileInputEvents54)}, clicks=${sendBtnClicks54})`
  );

  // 54c: dm-view paste/drop stopPropagation, multi-MIME collapse, dedupe, immediate drain & single-shot in-flight lock
  const origUrl54 = sandbox.URL;
  const origDmAdapter54 = tco.DmAdapter;
  sandbox.URL = {
    createObjectURL: () => 'blob:tco-test-54',
    revokeObjectURL: () => {}
  };
  let dmSendCalls54 = 0;
  let dmSendFilesLen54 = -1;
  let dmPendingCountInsideSend54 = -1;
  let dmFileInputValInsideSend54 = 'unset';
  let dmSendResolve54 = null;
  let dmSendFailSync54 = false;
  const mkListeners54 = () => {
    const map = {};
    return {
      addEventListener(type, fn) { (map[type] = map[type] || []).push(fn); },
      dispatch(type, ev) { for (const fn of map[type] || []) fn(ev); },
      count(type) { return (map[type] || []).length; }
    };
  };
  const viewL54 = mkListeners54();
  const inputL54 = mkListeners54();
  const fileL54 = mkListeners54();
  const fakeDmFileInput54 = {
    value: 'C:\\fakepath\\photo.png',
    addEventListener: fileL54.addEventListener.bind(fileL54)
  };
  const fakeDmInput54 = {
    value: '',
    addEventListener: inputL54.addEventListener.bind(inputL54),
    focus() {}
  };
  const fakeDmSendBtn54 = {
    disabled: false,
    isConnected: true,
    innerHTML: 'Send',
    textContent: 'Send',
    classList: { add() {}, remove() {}, toggle() {} },
    getAttribute() { return ''; },
    setAttribute() {},
    querySelector() { return null; }
  };
  const fakeFilesSlot54 = { innerHTML: '', classList: { add() {}, remove() {} } };
  const fakeReplySlot54 = { innerHTML: '' };
  const fakeDmView54 = {
    dataset: { tid: 'T54' },
    classList: { add() {}, remove() {}, contains(c) { return c === 'tco-dm-view'; } },
    contains() { return false; },
    addEventListener: viewL54.addEventListener.bind(viewL54),
    querySelector(sel) {
      if (sel === '.tco-dm-file-input') return fakeDmFileInput54;
      if (sel === '#tco-dm-input') return fakeDmInput54;
      if (sel === '#tco-dm-send' || sel === '.tco-dm-send') return fakeDmSendBtn54;
      if (sel === '.tco-dm-files-slot') return fakeFilesSlot54;
      if (sel === '.tco-dm-reply-slot') return fakeReplySlot54;
      if (sel === '.tco-dm-scroll') return null;
      if (sel === '.tco-dm-list') return { innerHTML: '', children: [], childNodes: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; }, querySelector() { return null; } };
      return null;
    }
  };
  const fakeDmPane54 = {
    innerHTML: '',
    classList: { add() {}, remove() {}, contains() { return false; } },
    addEventListener() {},
    querySelector(sel) {
      if (sel === '.tco-dm-view') return this.innerHTML ? fakeDmView54 : null;
      if (sel === '.tco-dm-file-input') return fakeDmFileInput54;
      if (sel === '#tco-dm-input') return fakeDmInput54;
      if (sel === '#tco-dm-send' || sel === '.tco-dm-send') return fakeDmSendBtn54;
      if (sel === '.tco-dm-scroll') return null;
      if (sel === '.tco-dm-list') return { innerHTML: '', children: [], childNodes: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; }, querySelector() { return null; } };
      return null;
    }
  };
  const dmStore54 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, uiLang: 'en' });
  dmStore54.dmActiveThreadId = 'T54';
  dmStore54.dmChat = { threadId: 'T54', partnerName: 'Pat', canReply: true, messages: [] };
  const dmViewCtx54 = {
    store: dmStore54,
    root: {
      querySelector(sel) {
        if (sel === '.tco-dm-view') return fakeDmView54;
        if (sel === '#tco-dm-input') return fakeDmInput54;
        if (sel === '#tco-dm-send' || sel === '.tco-dm-send') return fakeDmSendBtn54;
        return null;
      }
    },
    videoMirror: { stop() {}, isActive() { return false; } },
    toast() {},
    render() {},
    renderAll() {}
  };
  tco.DmAdapter = {
    getDmThreadId: () => 'T54',
    sendDmMessage(payload) {
      dmSendCalls54++;
      dmSendFilesLen54 = payload?.files?.length ?? -1;
      dmPendingCountInsideSend54 = tco.DmView._getPendingFileCount('T54');
      dmFileInputValInsideSend54 = fakeDmFileInput54.value;
      if (dmSendFailSync54) {
        return mkSyncThen53({ ok: false, reason: 'exception' });
      }
      return {
        then(onFul) {
          dmSendResolve54 = (v) => onFul(v);
          return mkSyncThen53(undefined);
        }
      };
    }
  };
  try {
    tco.DmView.resetReadingCache();
    tco.DmView.module.renderReading(dmViewCtx54, fakeDmPane54);
    assert(
      inputL54.count('paste') === 1 && viewL54.count('drop') === 1 && fileL54.count('change') === 1,
      '54c listeners must be bound once'
    );
    // Multi-MIME generic clipboard image paste must collapse to 1 file and stopPropagation
    let pastePrevented54 = false;
    let pasteStopped54 = false;
    const clipPng54 = { name: 'image.png', size: 5000, type: 'image/png', lastModified: 1730000100 };
    const clipJpg54 = { name: 'image.jpeg', size: 4200, type: 'image/jpeg', lastModified: 1730000100 };
    inputL54.dispatch('paste', {
      clipboardData: {
        items: [
          { kind: 'file', type: 'image/png', getAsFile: () => clipPng54 },
          { kind: 'file', type: 'image/jpeg', getAsFile: () => clipJpg54 }
        ]
      },
      preventDefault() { pastePrevented54 = true; },
      stopPropagation() { pasteStopped54 = true; }
    });
    assert(
      pastePrevented54 && pasteStopped54 && tco.DmView._getPendingFileCount('T54') === 1,
      `54c paste must stopPropagation and collapse generic multi-MIME entries to 1 file (count=${tco.DmView._getPendingFileCount('T54')})`
    );
    // Duplicate drop must stopPropagation and stay at 1 file
    let dropPrevented54 = false;
    let dropStopped54 = false;
    viewL54.dispatch('drop', {
      dataTransfer: { files: [clipPng54] },
      preventDefault() { dropPrevented54 = true; },
      stopPropagation() { dropStopped54 = true; }
    });
    assert(
      dropPrevented54 && dropStopped54 && tco.DmView._getPendingFileCount('T54') === 1,
      '54c drop must stopPropagation and dedupe identical image'
    );
    // Re-running renderReading on same mounted view must NOT double-bind listeners
    tco.DmView.resetReadingCache();
    tco.DmView.module.renderReading(dmViewCtx54, fakeDmPane54);
    assert(
      inputL54.count('paste') === 1 && viewL54.count('drop') === 1 && fileL54.count('change') === 1,
      `54c re-render must not double-bind listeners (paste=${inputL54.count('paste')}, drop=${viewL54.count('drop')}, change=${fileL54.count('change')})`
    );
    // Rapid double dm-send must invoke sendDmMessage exactly once and drain queue before resolve
    tco.DmView.module.actions['dm-send'](dmViewCtx54, fakeDmSendBtn54);
    tco.DmView.module.actions['dm-send'](dmViewCtx54, fakeDmSendBtn54);
    assert(
      dmSendCalls54 === 1 &&
      dmSendFilesLen54 === 1 &&
      dmPendingCountInsideSend54 === 0 &&
      dmFileInputValInsideSend54 === '',
      `54c rapid double dm-send must send once with 1 file and drain before await (calls=${dmSendCalls54}, files=${dmSendFilesLen54}, pending=${dmPendingCountInsideSend54}, val=${dmFileInputValInsideSend54})`
    );
    if (dmSendResolve54) dmSendResolve54({ ok: false, reason: 'exception' });
    assert(
      dmSendCalls54 === 1 && tco.DmView._getPendingFileCount('T54') === 0,
      '54c failed image send must not retry automatically and must leave queue drained'
    );
  } finally {
    sandbox.URL = origUrl54;
    tco.DmAdapter = origDmAdapter54;
    tco.DmView.resetReadingCache();
  }

  // 55. DM pure-image optimistic send renders local blob preview (no [Media] bubble), safe revoke & mergeDmHistory replacement
  casesRun++;
  const origUrl55 = sandbox.URL;
  const origPatchDm55 = tco.Dom.patchKeyedChildren;
  const revokedUrls55 = [];
  let dmListHtml55 = '';
  sandbox.URL = {
    createObjectURL: () => 'blob:tco-opt-55',
    revokeObjectURL(u) { revokedUrls55.push(String(u)); }
  };
  const dmStore55 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, blurMedia: true, uiLang: 'en' });
  dmStore55.dmActiveThreadId = 'T55';
  dmStore55.dmChat = { threadId: 'T55', partnerName: 'Sam', canReply: true, messages: [] };
  const dmListEl55 = {
    innerHTML: '',
    children: [],
    childNodes: [],
    appendChild() {},
    insertBefore() {},
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  const dmScrollEl55 = { scrollTop: 0, scrollHeight: 200, clientHeight: 200, isConnected: true, querySelectorAll() { return []; }, querySelector() { return null; } };
  const dmViewEl55 = {
    dataset: { tid: 'T55' },
    classList: { add() {}, remove() {}, contains(c) { return c === 'tco-dm-view'; } },
    querySelector(sel) {
      if (sel === '.tco-dm-scroll') return dmScrollEl55;
      if (sel === '.tco-dm-list') return dmListEl55;
      if (sel === '.tco-dm-banner') return { innerHTML: '' };
      if (sel === '.tco-dm-older-slot') return { innerHTML: '' };
      if (sel === '.tco-subject-text') return { textContent: '' };
      return null;
    },
    querySelectorAll() { return []; }
  };
  const dmPane55 = {
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    querySelector(sel) { return sel === '.tco-dm-view' ? dmViewEl55 : null; }
  };
  const dmCtx55 = {
    store: dmStore55,
    root: { querySelector: () => null },
    videoMirror: { stop() {}, isActive() { return false; } },
    toast() {},
    render() { tco.DmView.module.renderReading(dmCtx55, dmPane55); },
    renderAll() { tco.DmView.module.renderReading(dmCtx55, dmPane55); }
  };
  tco.Dom.patchKeyedChildren = (_el, items) => { dmListHtml55 = (items || []).map((it) => it.html).join(''); };
  try {
    tco.DmView.resetReadingCache();
    // 55a: pure-image success keeps local blob preview with empty bubble text and '[Media]' thread preview
    tco.DmView.finalizeDmSendResult(dmCtx55, {
      tid: 'T55',
      text: '',
      hadFiles: true,
      previewItems: [{ id: 'f55', file: { name: 'pic55.png' }, url: 'blob:tco-opt-55' }],
      res: { ok: true },
      viewEl: dmViewEl55
    });
    const optMsgs55 = dmStore55.getDmMessages('T55');
    const thread55 = dmStore55.getDmThreads().find((t) => t.id === 'T55');
    assert(
      optMsgs55.length === 1 &&
      String(optMsgs55[0].id).startsWith('opt-') &&
      optMsgs55[0].text === '' &&
      optMsgs55[0].hasMedia === true &&
      optMsgs55[0].media.length === 1 &&
      optMsgs55[0].media[0].url === 'blob:tco-opt-55' &&
      !revokedUrls55.includes('blob:tco-opt-55') &&
      tco.DmView._getOptBlobUrlCount('T55') === 1 &&
      thread55?.preview === '[Media]' &&
      dmListHtml55.includes('blob:tco-opt-55') &&
      dmListHtml55.includes('tco-media-box blurred') &&
      !dmListHtml55.includes('[Media]'),
      `55a pure-image optimistic send must show blurred blob preview without [Media] bubble (msgs=${JSON.stringify(optMsgs55)}, revoked=${JSON.stringify(revokedUrls55)}, preview=${thread55?.preview})`
    );

    // Upgrade to real server CDN image -> removes opt-*, updates HTML via lastReadingFp media URL sig, revokes blob:
    const realImg55 = tco.Schema.createDmMessageRecord({
      id: 'mid_real_55',
      kind: 'message',
      isSelf: true,
      text: '',
      timestamp: optMsgs55[0].timestamp + 1500,
      media: [{ type: 'image', url: 'https://cdn.example.com/real55.jpg' }],
      hasMedia: true
    });
    dmStore55.upsertDmData({ messagesByThreadId: { T55: [realImg55] }, activeThreadId: 'T55' });
    tco.DmView.module.renderReading(dmCtx55, dmPane55);
    const afterReal55 = dmStore55.getDmMessages('T55');
    assert(
      afterReal55.length === 1 &&
      afterReal55[0].id === 'mid_real_55' &&
      afterReal55[0].media[0]?.url === 'https://cdn.example.com/real55.jpg' &&
      dmListHtml55.includes('https://cdn.example.com/real55.jpg') &&
      !dmListHtml55.includes('blob:tco-opt-55') &&
      revokedUrls55.includes('blob:tco-opt-55') &&
      tco.DmView._getOptBlobUrlCount('T55') === 0,
      `55a real CDN image must replace opt-* bubble, re-render URL upgrade, and revoke blob: (msgs=${JSON.stringify(afterReal55)}, revoked=${JSON.stringify(revokedUrls55)})`
    );

    // 55b: failed send immediately revokes blob URL and inserts no optimistic message
    const failCountBefore55 = dmStore55.getDmMessages('T55').length;
    tco.DmView.finalizeDmSendResult(dmCtx55, {
      tid: 'T55',
      text: '',
      hadFiles: true,
      previewItems: [{ id: 'f55fail', file: { name: 'fail.png' }, url: 'blob:tco-fail-55' }],
      res: { ok: false, reason: 'exception' },
      viewEl: dmViewEl55
    });
    assert(
      revokedUrls55.includes('blob:tco-fail-55') &&
      dmStore55.getDmMessages('T55').length === failCountBefore55,
      '55b failed send must revoke temp blob URL immediately without adding optimistic message'
    );

    // 55c: Schema.mergeDmHistory & Store.upsertDmData optimistic pure-image replacement and media protection
    const olderMsg55 = tco.Schema.createDmMessageRecord({ id: 'OLD_55', isSelf: false, text: 'hi', timestamp: 1730000000000 });
    const optPure55 = tco.Schema.createDmMessageRecord({ id: 'opt-1730000010000', isSelf: true, text: '', timestamp: 1730000010000, media: [{ type: 'image', url: 'blob:local-55' }], hasMedia: true });
    const realCdn55 = tco.Schema.createDmMessageRecord({ id: 'REAL_55', isSelf: true, text: '', timestamp: 1730000012000, media: [{ type: 'image', url: 'https://cdn.example.com/55.jpg' }], hasMedia: true });
    const merged55 = tco.Schema.mergeDmHistory([olderMsg55, optPure55], [olderMsg55, realCdn55], false);
    const protected55 = tco.Schema.mergeDmHistory([realCdn55], [{ ...realCdn55, media: [], text: '[Media]', hasMedia: true }], false);
    dmStore55.upsertDmData({ messagesByThreadId: { T55: [{ ...realImg55, media: [], text: '[Media]', hasMedia: true }] }, activeThreadId: 'T55' });
    const storeProtected55 = dmStore55.getDmMessages('T55')[0];
    assert(
      merged55.length === 2 &&
      merged55[1].id === 'REAL_55' &&
      merged55[1].media[0]?.url === 'https://cdn.example.com/55.jpg' &&
      protected55[0].media[0]?.url === 'https://cdn.example.com/55.jpg' &&
      protected55[0].text === '' &&
      storeProtected55?.media?.[0]?.url === 'https://cdn.example.com/real55.jpg' &&
      storeProtected55?.text === '',
      `55c mergeDmHistory/upsertDmData reconciliation or media protection failed (merged=${JSON.stringify(merged55)}, prot=${JSON.stringify(protected55)}, store=${JSON.stringify(storeProtected55)})`
    );
  } finally {
    sandbox.URL = origUrl55;
    tco.Dom.patchKeyedChildren = origPatchDm55;
    tco.DmView.resetReadingCache();
  }

  // 56. DM message action buttons moved outside bubble into .tco-dm-msg-row (no size jump on confirm)
  casesRun++;
  const origPatchDm56 = tco.Dom.patchKeyedChildren;
  const dmItems56 = new Map();
  tco.Dom.patchKeyedChildren = (_el, items) => {
    dmItems56.clear();
    for (const it of items || []) dmItems56.set(it.key, it.html);
  };
  try {
    const dmStore56 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, uiLang: 'en' });
    dmStore56.dmActiveThreadId = 'T56';
    dmStore56.dmUnsendingId = 'mid.$armed';
    const msgSelf56 = tco.Schema.createDmMessageRecord({ id: 'mid.$abc', isSelf: true, text: 'Hi', timestamp: 1730000001000 });
    const msgOther56 = tco.Schema.createDmMessageRecord({ id: 'mid.$def', isSelf: false, text: 'Hello', timestamp: 1730000002000 });
    const msgOpt56 = tco.Schema.createDmMessageRecord({ id: 'opt-1730000099999', isSelf: true, text: 'Sending', timestamp: 1730000003000 });
    const msgArmed56 = tco.Schema.createDmMessageRecord({ id: 'mid.$armed', isSelf: true, text: 'Unsend me', timestamp: 1730000004000 });
    dmStore56.dmChat = { threadId: 'T56', partnerName: 'Alex', canReply: true, messages: [msgSelf56, msgOther56, msgOpt56, msgArmed56] };
    dmStore56.upsertDmData({ messagesByThreadId: { T56: [msgSelf56, msgOther56, msgOpt56, msgArmed56] }, activeThreadId: 'T56' });
    const dmListEl56 = { innerHTML: '', children: [], childNodes: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; }, querySelector() { return null; } };
    const dmViewEl56 = {
      dataset: { tid: 'T56' },
      classList: { add() {}, remove() {}, contains(c) { return c === 'tco-dm-view'; } },
      querySelector(sel) {
        if (sel === '.tco-dm-list') return dmListEl56;
        if (sel === '.tco-dm-scroll') return null;
        if (sel === '.tco-dm-banner') return { innerHTML: '' };
        if (sel === '.tco-dm-older-slot') return { innerHTML: '' };
        if (sel === '.tco-subject-text') return { textContent: '' };
        return null;
      },
      querySelectorAll() { return []; }
    };
    const dmPane56 = {
      innerHTML: '',
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener() {},
      querySelector(sel) { return sel === '.tco-dm-view' ? dmViewEl56 : null; }
    };
    tco.DmView.resetReadingCache();
    tco.DmView.module.renderReading(
      { store: dmStore56, root: { querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
      dmPane56
    );
    const htmlSelf56 = dmItems56.get('msg:mid.$abc') || '';
    const htmlOther56 = dmItems56.get('msg:mid.$def') || '';
    const htmlOpt56 = dmItems56.get('msg:opt-1730000099999') || '';
    const htmlArmed56 = dmItems56.get('msg:mid.$armed') || '';
    const extractHead56 = (html) => (html.match(/<div class="tco-dm-msg-head">([\s\S]*?)<\/div>/)?.[1] || '').trim();
    const selfHead56 = extractHead56(htmlSelf56);
    const otherHead56 = extractHead56(htmlOther56);
    const optHead56 = extractHead56(htmlOpt56);
    assert(
      htmlSelf56.includes('tco-dm-msg-row self') &&
      htmlSelf56.includes('tco-dm-msg-wrap') &&
      !selfHead56.includes('tco-dm-msg-actions') &&
      htmlSelf56.indexOf('tco-dm-msg-actions') > htmlSelf56.indexOf('class="tco-dm-msg ') &&
      htmlSelf56.includes('dm-react-toggle') &&
      htmlSelf56.includes('dm-reply-arm') &&
      htmlSelf56.includes('dm-unsend-arm'),
      `56a self message actions must sit below bubble right-aligned outside .tco-dm-msg-head, got ${htmlSelf56}`
    );
    assert(
      htmlOther56.includes('tco-dm-msg-row other') &&
      htmlOther56.includes('tco-dm-msg-wrap') &&
      !otherHead56.includes('tco-dm-msg-actions') &&
      htmlOther56.indexOf('tco-dm-msg-actions') > htmlOther56.indexOf('class="tco-dm-msg ') &&
      htmlOther56.includes('dm-react-toggle') &&
      htmlOther56.includes('dm-reply-arm') &&
      !htmlOther56.includes('dm-unsend-arm'),
      `56b other message actions must sit below bubble right-aligned without unsend, got ${htmlOther56}`
    );
    assert(
      htmlOpt56.includes('tco-dm-msg-row self') &&
      !optHead56.includes('tco-dm-msg-actions') &&
      !htmlOpt56.includes('tco-dm-msg-actions') &&
      !htmlOpt56.includes('dm-reply-arm') &&
      !htmlOpt56.includes('dm-unsend-arm'),
      `56c opt-* bubble header must not show actions, got ${htmlOpt56}`
    );
    assert(
      htmlArmed56.includes('tco-dm-msg-actions is-armed') &&
      htmlArmed56.includes('dm-unsend-confirm'),
      `56d armed unsend message must add is-armed class on .tco-dm-msg-actions, got ${htmlArmed56}`
    );
    const css56 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
    const rowBlock56 = css56.match(/\.tco-dm-msg-row\s*\{[^}]*\}/)?.[0] || '';
    const actionsBlock56 = css56.match(/\.tco-dm-msg-actions\s*\{[^}]*\}/)?.[0] || '';
    assert(
      Boolean(rowBlock56) &&
      !rowBlock56.includes('position: relative') &&
      actionsBlock56.includes('justify-content: flex-end') &&
      css56.includes('.tco-dm-msg-row:hover .tco-dm-msg-actions') &&
      css56.includes('.tco-dm-msg-row:focus-within .tco-dm-msg-actions') &&
      css56.includes('.tco-dm-msg-wrap:hover .tco-dm-msg-actions') &&
      css56.includes('.tco-dm-msg-actions.is-armed'),
      '56e CSS .tco-dm-msg-actions / .tco-dm-msg-row rules missing'
    );
  } finally {
    tco.Dom.patchKeyedChildren = origPatchDm56;
    tco.DmView.resetReadingCache();
  }

  // Case 57: Phase 1 refactor — TCO.RelayClient, toggleRepost migration, P0 compose attach dedupe, DM video height lock, static guardrails
  casesRun++;
  {
    // 57a: TCO.RelayClient contract
    const calls57 = [];
    let mockFetchImpl57 = () => Promise.resolve({ ok: true, status: 200, url: 'https://www.threads.com/api/graphql', text: () => Promise.resolve('for (;;);\n{"data":{"ok":1}}\n{"data":{"ok":2}}') });
    const rcSandbox57 = {
      console,
      URL,
      URLSearchParams,
      JSON,
      RegExp,
      Promise,
      Set,
      Map,
      WeakSet,
      WeakMap,
      Error,
      Object,
      Array,
      String,
      Number,
      Boolean,
      Math,
      Date,
      setTimeout,
      clearTimeout,
      location: { origin: 'https://www.threads.com', protocol: 'https:', pathname: '/', href: 'https://www.threads.com/' },
      document: {
        cookie: 'csrftoken=csrf%5Ftok',
        querySelector: () => null,
        querySelectorAll: () => []
      },
      fetch: (url, opts) => {
        calls57.push({ url, opts });
        return mockFetchImpl57(url, opts);
      }
    };
    rcSandbox57.window = rcSandbox57;
    rcSandbox57.self = rcSandbox57;
    rcSandbox57.globalThis = rcSandbox57;
    const rcCtx57 = vm.createContext(rcSandbox57);
    for (const rel of [
      'app/config.js',
      'app/core/relay-client.js',
      'app/schema.js',
      'app/core/store.js',
      'app/extractors/dom-utils.js',
      'app/extractors/relay-parser.js',
      'app/extractors/feed-adapter.js'
    ]) {
      const code = fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8');
      vm.runInContext(code, rcCtx57, { filename: rel });
    }
    const rc57 = rcSandbox57.TCO.RelayClient;
    assert(rc57 && typeof rc57.postGraphql === 'function', '57a TCO.RelayClient missing');
    rc57._resetForTest();
    rc57.setTokens({ lsd: 'lsd_tok_57', fbDtsg: 'dtsg_tok_57' });
    rc57.harvestPvFlags({ __relay_internal__pv__TestFlagrelayprovider: true, nonPv: 123 });
    assert(rc57.getTokens().lsd === 'lsd_tok_57' && rc57.getTokens().fbDtsg === 'dtsg_tok_57', '57a token cache mismatch');
    const mergedPv57 = rc57.mergePvFlags(
      { __relay_internal__pv__BaseFlagrelayprovider: false, __relay_internal__pv__TestFlagrelayprovider: false },
      { __relay_internal__pv__OverFlagrelayprovider: 'yes' }
    );
    assert(
      mergedPv57.__relay_internal__pv__BaseFlagrelayprovider === false &&
      mergedPv57.__relay_internal__pv__TestFlagrelayprovider === true &&
      mergedPv57.__relay_internal__pv__OverFlagrelayprovider === 'yes' &&
      mergedPv57.nonPv === undefined,
      `57a mergePvFlags mismatch: ${JSON.stringify(mergedPv57)}`
    );

    const parsedSingle57 = rc57.parseStreamedJson('for (;;); {"data":{"a":1}}');
    const parsedNdjson57 = rc57.parseStreamedJson('for (;;);\n{"data":{"a":1}}\n{"data":{"b":2}}');
    assert(parsedSingle57.length === 1 && parsedSingle57[0].data.a === 1, '57a parseStreamedJson single failed');
    assert(parsedNdjson57.length === 2 && parsedNdjson57[1].data.b === 2, '57a parseStreamedJson NDJSON failed');

    // Sync thenable assertion helper
    const makeSyncThen57 = (val) => {
      const th = {
        then(onFulfilled) {
          if (typeof onFulfilled !== 'function') return th;
          try {
            const res = onFulfilled(val);
            return res && typeof res.then === 'function' ? res : makeSyncThen57(res);
          } catch (err) {
            return { then() { return this; }, catch(onRej) { const r = onRej(err); return r && typeof r.then === 'function' ? r : makeSyncThen57(r); } };
          }
        },
        catch() { return th; }
      };
      return th;
    };
    const runSync57 = (p) => {
      let out = null;
      p.then((v) => { out = v; });
      return out;
    };
    const mkResp57 = (opts) => ({
      ok: opts.ok !== false,
      status: opts.status ?? 200,
      url: opts.url ?? 'https://www.threads.com/api/graphql',
      text: () => makeSyncThen57(opts.body ?? '')
    });
    const mkSyncFetch57 = (opts) => () => makeSyncThen57(mkResp57(opts));

    // Successful NDJSON postGraphql + headers check
    mockFetchImpl57 = mkSyncFetch57({ body: 'for (;;);\n{"data":{"x":1}}\n{"data":{"y":2}}' });
    let okRes57 = null;
    rc57.postGraphql({ friendlyName: 'TestQuery57', docId: '12345', variables: { foo: 'bar' } }).then((r) => { okRes57 = r; });
    const req57 = calls57[calls57.length - 1];
    assert(
      req57 &&
      req57.url === 'https://www.threads.com/api/graphql' &&
      req57.opts.headers['X-IG-App-ID'] === '238260118697367' &&
      req57.opts.headers['X-FB-Friendly-Name'] === 'TestQuery57' &&
      req57.opts.headers['X-FB-LSD'] === 'lsd_tok_57' &&
      req57.opts.headers['X-CSRFToken'] === 'csrf_tok' &&
      req57.opts.body.includes('fb_api_caller_class=RelayModern') &&
      req57.opts.body.includes('lsd=lsd_tok_57') &&
      req57.opts.body.includes('fb_dtsg=dtsg_tok_57'),
      `57a postGraphql headers/body mismatch: ${JSON.stringify(req57)}`
    );
    assert(okRes57 && okRes57.ok === true && okRes57.chunks.length === 2, `57a postGraphql NDJSON result mismatch: ${JSON.stringify(okRes57)}`);

    // 401 / 403 / /login -> session_expired
    for (const cfg of [{ ok: false, status: 401 }, { ok: false, status: 403 }, { ok: true, status: 200, url: 'https://www.threads.com/login/?next=/' }]) {
      mockFetchImpl57 = mkSyncFetch57(cfg);
      const r = runSync57(rc57.postGraphql({ friendlyName: 'AuthTest', docId: '1' }));
      assert(r && r.ok === false && r.reason === 'session_expired', `57a expected session_expired for ${JSON.stringify(cfg)}, got ${JSON.stringify(r)}`);
    }
    // 500 -> http_error
    mockFetchImpl57 = mkSyncFetch57({ ok: false, status: 500 });
    const r500 = runSync57(rc57.postGraphql({ friendlyName: 'Err500', docId: '1' }));
    assert(r500 && r500.ok === false && r500.reason === 'http_error' && r500.status === 500, `57a expected http_error 500, got ${JSON.stringify(r500)}`);
    // Empty body -> graphql_error
    mockFetchImpl57 = mkSyncFetch57({ ok: true, status: 200, body: '   ' });
    const rEmpty = runSync57(rc57.postGraphql({ friendlyName: 'Empty57', docId: '1' }));
    assert(rEmpty && rEmpty.ok === false && rEmpty.reason === 'graphql_error', `57a expected graphql_error for empty body, got ${JSON.stringify(rEmpty)}`);
    // AbortError -> aborted
    mockFetchImpl57 = () => ({ then() { return this; }, catch(cb) { const e = new Error('aborted'); e.name = 'AbortError'; return makeSyncThen57(cb(e)); } });
    const rAbort = runSync57(rc57.postGraphql({ friendlyName: 'Abort57', docId: '1' }));
    assert(rAbort && rAbort.ok === false && rAbort.reason === 'aborted', `57a expected aborted, got ${JSON.stringify(rAbort)}`);
    // Network error -> network_error
    mockFetchImpl57 = () => ({ then() { return this; }, catch(cb) { return makeSyncThen57(cb(new Error('offline'))); } });
    const rNet = runSync57(rc57.postGraphql({ friendlyName: 'Net57', docId: '1' }));
    assert(rNet && rNet.ok === false && rNet.reason === 'network_error', `57a expected network_error, got ${JSON.stringify(rNet)}`);

    // 57b: toggleRepost migrated — /login -> session_expired & NDJSON success; static zero direct /api/graphql fetch
    const store57 = new rcSandbox57.TCO.Store(rcSandbox57.TCO.DEFAULT_CONFIG);
    store57.upsertEntities({
      posts: [rcSandbox57.TCO.Schema.createPostRecord({ id: 'p57', pk: '111222333', username: 'fictional_57', text: 'Post 57' })]
    });
    rcSandbox57.TCO.FeedAdapter.handleRelayTapMessage({
      meta: { friendlyName: 'useTHCreateRepostMutation', docId: '999999', lsd: 'lsd_tok_57', fbDtsg: 'dtsg_tok_57', ok: true, variables: { mediaID: '111222333' } },
      payload: {}
    });
    mockFetchImpl57 = mkSyncFetch57({ ok: true, status: 200, url: 'https://www.threads.com/login/' });
    const repExp57 = runSync57(rcSandbox57.TCO.FeedAdapter.toggleRepost('p57', true));
    assert(repExp57 && repExp57.ok === false && repExp57.reason === 'session_expired', `57b toggleRepost /login must return session_expired, got ${JSON.stringify(repExp57)}`);
    mockFetchImpl57 = mkSyncFetch57({ ok: true, status: 200, body: 'for (;;);\n{"data":{"record":{"repost":{"text_post_app_info":{"share_info":{"reposted_post":{"text_post_app_info":{"repost_count":2,"share_info":{"is_reposted_by_viewer":true}}}}}}}}}\n{"extensions":{"is_final":true}}' });
    const repOk57 = runSync57(rcSandbox57.TCO.FeedAdapter.toggleRepost('p57', true));
    assert(repOk57 && repOk57.ok === true && repOk57.via === 'graphql', `57b toggleRepost NDJSON must succeed, got ${JSON.stringify(repOk57)}`);

    const faSrc57 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/extractors/feed-adapter.js'), 'utf8');
    const dmSrc57 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/extractors/dm-adapter.js'), 'utf8');
    assert(!/fetch\s*\([^)]*\/api\/graphql/.test(faSrc57), '57b feed-adapter.js must not call fetch("/api/graphql") directly');
    assert(!/fetch\s*\([^)]*\/api\/graphql/.test(dmSrc57), '57b dm-adapter.js must not call fetch("/api/graphql") directly');
    assert(!/FeedAdapter\??\.getRelayPvFlags/.test(dmSrc57), '57b dm-adapter.js must not call FeedAdapter.getRelayPvFlags');

    // 57c: P0-2 compose file attach dispatches strictly 1 change event (0 input) and deduplicates
    const fired57 = [];
    const added57 = [];
    rcSandbox57.DataTransfer = class {
      constructor() {
        this.files = [];
        this.items = { add: (f) => { added57.push(f); this.files = added57.slice(); } };
      }
    };
    rcSandbox57.Event = class {
      constructor(type, opts) { this.type = type; this.bubbles = Boolean(opts?.bubbles); }
    };
    const mockFileInput57 = {
      files: [],
      dispatchEvent(ev) { fired57.push(ev.type); }
    };
    const f1 = { name: 'photo.png', size: 100, type: 'image/png', lastModified: 1 };
    const f1dup = { name: 'photo.png', size: 100, type: 'image/png', lastModified: 1 };
    const f2 = { name: 'photo2.png', size: 200, type: 'image/png', lastModified: 2 };
    const attachOk57 = rcSandbox57.TCO.FeedAdapter._attachFilesToComposeInput(mockFileInput57, [f1, f1dup, f2]);
    assert(
      attachOk57 === true &&
      fired57.length === 1 &&
      fired57[0] === 'change' &&
      !fired57.includes('input') &&
      mockFileInput57.files.length === 2,
      `57c compose attach must fire single change event with deduped files, got ok=${attachOk57}, events=${JSON.stringify(fired57)}, count=${mockFileInput57.files.length}`
    );

    // 57d: P0-3 DM video box height lock retains minHeight until loadedmetadata
    const vidListeners57 = {};
    const mockVid57 = {
      readyState: 0,
      videoHeight: 0,
      addEventListener(type, fn) { vidListeners57[type] = fn; }
    };
    const mockBox57 = {
      dataset: { mkey: 'dm_vid_57' },
      style: { minHeight: '' },
      isConnected: true,
      querySelector(sel) { return sel === 'video' ? mockVid57 : null; }
    };
    const mockContainer57 = {
      querySelectorAll(sel) { return sel === '.tco-media-box[data-mkey]' ? [mockBox57] : []; }
    };
    const hMap57 = new Map([['dm_vid_57', 240]]);
    tco.DmView.applyDmMediaHeights(mockContainer57, hMap57);
    assert(mockBox57.style.minHeight === '240px', `57d video box must retain minHeight while readyState=0, got "${mockBox57.style.minHeight}"`);
    assert(typeof vidListeners57.loadedmetadata === 'function', '57d video box must listen for loadedmetadata');
    vidListeners57.loadedmetadata();
    assert(mockBox57.style.minHeight === '', `57d video box must clear minHeight on loadedmetadata, got "${mockBox57.style.minHeight}"`);

    // 57e: Static guardrails — snake_case reason codes + no hardcoded CJK/lang ternary UI strings in app/views/*.js
    const reasonRe57 = /reason\s*:\s*(['"`])([^'"`]+)\1/g;
    for (const sub of ['app/extractors', 'app/views']) {
      const dir = path.join(EXTENSION_DIR, sub);
      for (const fname of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
        const text = fs.readFileSync(path.join(dir, fname), 'utf8');
        let m;
        while ((m = reasonRe57.exec(text)) !== null) {
          const code = m[2];
          assert(
            /^[a-z][a-z0-9_]*$/.test(code) && code !== 'graphql_failed' && !code.includes('http_${'),
            `57e non-snake_case or deprecated reason code "${code}" in ${sub}/${fname}`
          );
        }
      }
    }
    const stripCommentsAndRegex57 = (code) => {
      let out = '';
      let i = 0;
      let prevNonWs = '';
      const regexAllowedAfter = new Set(['', '(', '[', '{', ',', ';', ':', '=', '?', '!', '&', '|', '^', '~', '+', '-', '*', '/', '%', '<', '>']);
      while (i < code.length) {
        const ch = code[i];
        const next = code[i + 1];
        if (ch === '/' && next === '*') {
          i += 2;
          while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++;
          i += 2;
          continue;
        }
        if (ch === '/' && next === '/') {
          i += 2;
          while (i < code.length && code[i] !== '\n') i++;
          continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') {
          const quote = ch;
          let buf = ch;
          i++;
          while (i < code.length) {
            const c = code[i];
            buf += c;
            if (c === '\\') {
              i++;
              if (i < code.length) buf += code[i];
            } else if (c === quote) {
              i++;
              break;
            }
            i++;
          }
          out += buf;
          prevNonWs = quote;
          continue;
        }
        if (ch === '/' && regexAllowedAfter.has(prevNonWs)) {
          i++;
          let inClass = false;
          while (i < code.length) {
            const c = code[i];
            if (c === '\\') { i += 2; continue; }
            if (c === '[') inClass = true;
            else if (c === ']') inClass = false;
            else if (c === '/' && !inClass) { i++; break; }
            else if (c === '\n') break;
            i++;
          }
          while (i < code.length && /[a-z]/i.test(code[i])) i++;
          out += ' ';
          prevNonWs = 'r';
          continue;
        }
        out += ch;
        if (!/\s/.test(ch)) prevNonWs = ch;
        i++;
      }
      return out;
    };
    const viewsDir57 = path.join(EXTENSION_DIR, 'app/views');
    for (const fname of fs.readdirSync(viewsDir57).filter((f) => f.endsWith('.js'))) {
      const stripped = stripCommentsAndRegex57(fs.readFileSync(path.join(viewsDir57, fname), 'utf8'));
      const cjkLit = stripped.match(/(['"`])[^'"`]*[\u4e00-\u9fff][^'"`]*\1/);
      assert(!cjkLit, `57e hardcoded CJK UI literal in app/views/${fname}: ${cjkLit?.[0]}`);
      const langTernary = stripped.match(/\b(?:store\.lang\(\)|lang)\s*===\s*['"]zh-Hant['"]\s*\?/);
      assert(!langTernary, `57e hardcoded lang === 'zh-Hant' ? ternary in app/views/${fname}`);
    }
  }

  // Case 58: Round 2 pure native GraphQL — Repost/Unrepost, dm-view flows, static dead-code checks
  casesRun++;
  {
    const mkThen58 = (val) => {
      const th = {
        then(onFulfilled) {
          if (typeof onFulfilled !== 'function') return th;
          try {
            const res = onFulfilled(val);
            return res && typeof res.then === 'function' ? res : mkThen58(res);
          } catch (err) {
            return { then() { return this; }, catch(onRej) { const r = onRej(err); return r && typeof r.then === 'function' ? r : mkThen58(r); } };
          }
        },
        catch() { return th; },
        finally(cb) { if (typeof cb === 'function') cb(); return th; }
      };
      return th;
    };
    const runSync58 = (p) => {
      let out = null;
      if (p && typeof p.then === 'function') p.then((v) => { out = v; });
      return out;
    };
    // 58a: Repost/Unrepost native GraphQL contract (strictly fictional IDs)
    const calls58 = [];
    let mockResp58 = { ok: true, status: 200, url: 'https://www.threads.com/api/graphql', body: '{}' };
    const sb58 = {
      console, URL, URLSearchParams, JSON, RegExp, Promise, Set, Map, WeakSet, WeakMap, Error,
      Object, Array, String, Number, Boolean, Math, Date, setTimeout, clearTimeout,
      location: { origin: 'https://www.threads.com', protocol: 'https:', pathname: '/', href: 'https://www.threads.com/' },
      document: { cookie: 'csrftoken=fake_58', querySelector: () => null, querySelectorAll: () => [] },
      fetch: (url, opts) => {
        calls58.push({ url, opts });
        const snap = { ...mockResp58 };
        return mkThen58({ ok: snap.ok, status: snap.status, url: snap.url, text: () => mkThen58(snap.body) });
      }
    };
    sb58.window = sb58; sb58.self = sb58; sb58.globalThis = sb58;
    const ctx58 = vm.createContext(sb58);
    for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/relay-parser.js', 'app/extractors/feed-adapter.js']) {
      vm.runInContext(fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8'), ctx58, { filename: rel });
    }
    ctx58.TCO.RelayClient.setTokens({ lsd: 'fake_lsd_58', fbDtsg: 'fake_dtsg_58' });
    const st58 = new ctx58.TCO.Store(ctx58.TCO.DEFAULT_CONFIG);
    st58.upsertEntities({ posts: [ctx58.TCO.Schema.createPostRecord({ id: 'P58_CODE', pk: '555000111', username: 'fictional_author', text: 'Sample post', reposts: 1 })] });

    mockResp58 = {
      ok: true, status: 200, url: 'https://www.threads.com/api/graphql',
      body: JSON.stringify({
        data: { record: { repost: { text_post_app_info: { share_info: { reposted_post: { text_post_app_info: { repost_count: 5, share_info: { is_reposted_by_viewer: true } } } } } } } }
      })
    };
    const repOn58 = runSync58(ctx58.TCO.FeedAdapter.toggleRepost('P58_CODE', true));
    const p58OnBody = new URLSearchParams(calls58[0]?.opts?.body || '');
    const p58OnVars = JSON.parse(p58OnBody.get('variables') || '{}');
    assert(
      repOn58?.ok === true && repOn58.reposts === 5 && repOn58.isReposted === true &&
      p58OnBody.get('doc_id') === '29581270998169101' &&
      p58OnVars.mediaID === '555000111' &&
      p58OnVars.containerModule === 'ig_text_post_permalink',
      `58a create repost failed: res=${JSON.stringify(repOn58)} vars=${JSON.stringify(p58OnVars)}`
    );

    mockResp58 = {
      ok: true, status: 200, url: 'https://www.threads.com/api/graphql',
      body: JSON.stringify({ data: { record: { __typename: 'XDTTextAppDeleteRepostResponse' } } })
    };
    const repOff58 = runSync58(ctx58.TCO.FeedAdapter.toggleRepost('P58_CODE', false));
    const p58OffBody = new URLSearchParams(calls58[1]?.opts?.body || '');
    const p58OffVars = JSON.parse(p58OffBody.get('variables') || '{}');
    assert(
      repOff58?.ok === true && repOff58.isReposted === false &&
      p58OffBody.get('doc_id') === '40518675027746527' &&
      p58OffVars.mediaID === '555000111',
      `58a delete repost failed: res=${JSON.stringify(repOff58)} vars=${JSON.stringify(p58OffVars)}`
    );

    // Missing pk with failed detail fetch -> missing_media_id
    mockResp58 = { ok: false, status: 404, url: 'https://www.threads.com/@u/post/NO_PK_58', body: '' };
    const repMissing58 = runSync58(ctx58.TCO.FeedAdapter.toggleRepost('NO_PK_58', true));
    assert(repMissing58?.ok === false && repMissing58.reason === 'missing_media_id', `58a expected missing_media_id, got ${JSON.stringify(repMissing58)}`);

    // /login -> session_expired
    mockResp58 = { ok: true, status: 200, url: 'https://www.threads.com/login/', body: '' };
    const repLogin58 = runSync58(ctx58.TCO.FeedAdapter.toggleRepost('P58_CODE', true));
    assert(repLogin58?.ok === false && repLogin58.reason === 'session_expired', `58a expected session_expired, got ${JSON.stringify(repLogin58)}`);

    // 58b: dm-view.js pure GraphQL send & unsend flows
    const origDmAdapter58 = tco.DmAdapter;
    const origRuntime58 = tco.Runtime;
    const origSetTimeout58 = sandbox.setTimeout;
    const origClearTimeout58 = sandbox.clearTimeout;
    const origPromise58 = sandbox.Promise;
    const toasts58 = [];
    const scheduled58 = [];
    let inboxCalls58 = 0;
    let threadFetchCalls58 = 0;
    let resyncCalls58 = 0;
    try {
      sandbox.setTimeout = (fn, ms) => { scheduled58.push({ fn, ms }); return scheduled58.length; };
      sandbox.clearTimeout = () => {};
      sandbox.Promise = { resolve: (v) => (v && typeof v.then === 'function' ? v : mkThen58(v)) };
      tco.Runtime = { ...(origRuntime58 || {}), resync() { resyncCalls58++; }, syncUnreadTabTitle() {} };
      tco.DmAdapter = {
        ...(origDmAdapter58 || {}),
        fetchDmInbox() { inboxCalls58++; return mkThen58({ ok: true }); },
        fetchDmThreadMessages() { threadFetchCalls58++; return mkThen58({ ok: true }); },
        unsendDm(mid) { return mkThen58({ ok: true, via: 'graphql', messageId: mid }); }
      };
      const dvStore58 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, uiLang: 'en' });
      dvStore58.upsertDmData({
        threads: [{ id: 'T58_VIEW', name: 'Fictional Peer', preview: 'Old', lastActivityAt: 1000 }],
        messagesByThreadId: { T58_VIEW: [{ id: 'M58_REAL_OLD', kind: 'message', isSelf: true, text: 'Old', timestamp: 1000 }] },
        activeThreadId: 'T58_VIEW'
      });
      const input58 = { value: 'Hi there' };
      const ctx58v = {
        store: dvStore58,
        root: { querySelector: () => null },
        videoMirror: { stop() {}, isActive() { return false; } },
        toast(m) { toasts58.push(m); },
        render() {}, renderAll() {}
      };
      const okSend58 = tco.DmView.finalizeDmSendResult(ctx58v, {
        tid: 'T58_VIEW', text: 'Hi there', hadFiles: false,
        res: { ok: true, via: 'graphql', messageId: 'M58_REAL_NEW', timestampMs: 2000 },
        input: input58
      });
      const msgsAfterSend58 = dvStore58.getDmMessages('T58_VIEW');
      assert(
        okSend58 === true &&
        input58.value === '' &&
        !msgsAfterSend58.some((m) => String(m.id || '').startsWith('opt-')) &&
        dvStore58.getDmThreads().find((t) => t.id === 'T58_VIEW')?.preview === 'Hi there' &&
        threadFetchCalls58 === 0 &&
        resyncCalls58 === 0,
        `58b pure GraphQL finalizeDmSendResult failed: msgs=${JSON.stringify(msgsAfterSend58)} threadFetch=${threadFetchCalls58} resync=${resyncCalls58}`
      );
      const inputFail58 = { value: 'Keep me' };
      const failSend58 = tco.DmView.finalizeDmSendResult(ctx58v, {
        tid: 'T58_VIEW', text: 'Keep me', hadFiles: false,
        res: { ok: false, reason: 'session_expired' },
        input: inputFail58
      });
      assert(
        failSend58 === false &&
        inputFail58.value === 'Keep me' &&
        toasts58.includes(dvStore58.t().toasts.sessionExpired),
        `58b failed send must preserve input & toast sessionExpired, got val=${inputFail58.value} toasts=${JSON.stringify(toasts58)}`
      );
      // confirmUnsend success removes message and calls fetchDmInbox once
      tco.DmView.confirmUnsend(ctx58v, 'M58_REAL_OLD');
      assert(
        dvStore58.getDmMessages('T58_VIEW').length === 0 &&
        inboxCalls58 === 1 &&
        resyncCalls58 === 0,
        `58b confirmUnsend success mismatch: msgs=${dvStore58.getDmMessages('T58_VIEW').length} inbox=${inboxCalls58} resync=${resyncCalls58}`
      );
      // confirmUnsend session_expired keeps message and toasts sessionExpired
      dvStore58.upsertDmData({ messagesByThreadId: { T58_VIEW: [{ id: 'M58_KEEP', kind: 'message', isSelf: true, text: 'Keep', timestamp: 3000 }] } });
      toasts58.length = 0;
      tco.DmAdapter.unsendDm = () => mkThen58({ ok: false, reason: 'session_expired' });
      tco.DmView.confirmUnsend(ctx58v, 'M58_KEEP');
      assert(
        dvStore58.getDmMessages('T58_VIEW').some((m) => m.id === 'M58_KEEP') &&
        toasts58.includes(dvStore58.t().toasts.sessionExpired),
        `58b confirmUnsend session_expired mismatch: toasts=${JSON.stringify(toasts58)}`
      );
    } finally {
      tco.DmAdapter = origDmAdapter58;
      tco.Runtime = origRuntime58;
      sandbox.setTimeout = origSetTimeout58;
      sandbox.clearTimeout = origClearTimeout58;
      sandbox.Promise = origPromise58;
    }

    // 58c: Static dead-code removal guardrails
    const dmSrc58 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/extractors/dm-adapter.js'), 'utf8');
    for (const deadSym of ['armNativeReply', 'hoverRowForToolbar', 'pickRowReplyButton', 'pickRowMoreButton', 'findNativeMsgRow', '_pickRowReplyButton', '_pickRowMoreButton', '_findNativeMsgRow']) {
      assert(!dmSrc58.includes(deadSym), `58c dm-adapter.js still contains dead legacy DOM symbol: ${deadSym}`);
    }
    const faSrc58 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/extractors/feed-adapter.js'), 'utf8');
    const repFnStart58 = faSrc58.indexOf('function toggleRepost(');
    const repFnEnd58 = faSrc58.indexOf('function toggleSave(');
    const repFnBody58 = faSrc58.slice(repFnStart58, repFnEnd58);
    assert(
      repFnStart58 > 0 && repFnEnd58 > repFnStart58 &&
      !repFnBody58.includes('triggerPostAction') &&
      !repFnBody58.includes('dismissGuestSignInDialog'),
      '58c toggleRepost must not contain legacy DOM fallback calls'
    );
  }

  // Case 59: Extension update prompt & stale-context refresh banner
  casesRun++;
  {
    // 59a: TCO.compareVersions matrix
    const cv59 = tco.compareVersions;
    assert(typeof cv59 === 'function', '59a TCO.compareVersions must exist');
    assert(cv59('1.8.2', '1.8.3') === -1, '59a 1.8.2 < 1.8.3');
    assert(cv59('1.8.3', '1.8.2') === 1, '59a 1.8.3 > 1.8.2');
    assert(cv59('1.9.0', '1.10.0') === -1, '59a 1.9.0 < 1.10.0');
    assert(cv59('1.8.3-dev.2', '1.8.3') === -1, '59a 1.8.3-dev.2 < 1.8.3');
    assert(cv59('1.8.3', '1.8.3-dev.2') === 1, '59a 1.8.3 > 1.8.3-dev.2');
    assert(cv59('1.8.3-dev.1', '1.8.3-dev.2') === -1, '59a 1.8.3-dev.1 < 1.8.3-dev.2');
    assert(cv59('1.8.3-dev.2 (1223-1705)', '1.8.3-dev.2') === 0, '59a build timestamp suffix stripped');
    assert(cv59('v1.8.3', '1.8.3') === 0, '59a leading v stripped');

    // 59b: worker.js update detection, throttling, stale cleanup, ack-before-reload
    let w59UpdateAvail = null;
    let w59MsgHandler = null;
    let w59ReqCalls = 0;
    let w59ReloadCalls = 0;
    let w59ReloadDelay = -1;
    let w59LastErr = null;
    let w59ReqStatus = 'no_update';
    let w59ReqDetails = {};
    const w59Local = new Map();
    const w59Timers = [];
    const w59Global = {
      console: { warn() {}, info() {}, log() {} },
      Date,
      Math,
      Number,
      String,
      Boolean,
      Object,
      Array,
      Promise,
      setTimeout(fn, ms) { w59Timers.push({ fn, ms }); return w59Timers.length; },
      clearTimeout() {},
      chrome: {
        runtime: {
          get lastError() { return w59LastErr; },
          getManifest: () => ({ version: '1.8.3' }),
          onInstalled: { addListener() {} },
          onStartup: { addListener() {} },
          onUpdateAvailable: { addListener(fn) { w59UpdateAvail = fn; } },
          onMessage: { addListener(fn) { w59MsgHandler = fn; } },
          requestUpdateCheck(cb) {
            w59ReqCalls++;
            cb(w59ReqStatus, w59ReqDetails);
          },
          reload() { w59ReloadCalls++; w59ReloadDelay = w59Timers.length ? w59Timers[w59Timers.length - 1].ms : 0; }
        },
        commands: { onCommand: { addListener() {} } },
        tabs: { query: async () => [], sendMessage: async () => {} },
        storage: {
          sync: { get: async () => ({}), set: async () => {} },
          local: {
            get: async (keys) => {
              const out = {};
              const arr = Array.isArray(keys) ? keys : [keys];
              for (const k of arr) if (w59Local.has(k)) out[k] = w59Local.get(k);
              return out;
            },
            set: async (obj) => {
              for (const [k, v] of Object.entries(obj || {})) w59Local.set(k, v);
            },
            remove: async (keys) => {
              for (const k of (Array.isArray(keys) ? keys : [keys])) w59Local.delete(k);
            }
          }
        }
      }
    };
    w59Global.globalThis = w59Global;
    const w59Ctx = vm.createContext(w59Global);
    new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, 'app/worker.js'), 'utf8'), { filename: 'app/worker.js' }).runInContext(w59Ctx);
    const wh59 = w59Global.__TCO_WORKER__;
    assert(wh59 && typeof w59UpdateAvail === 'function' && typeof w59MsgHandler === 'function', '59b worker listeners must register');

    // Sync-style verification of pure helpers via mock local storage
    assert(wh59.compareVersions('1.8.4', '1.8.3') === 1 && wh59.compareVersions('1.8.3', '1.8.3') === 0, '59b worker compareVersions parity');
    // onUpdateAvailable stores newer version only
    w59UpdateAvail({ version: '1.8.2' });
    assert(!w59Local.has(wh59.UPDATE_PENDING_KEY), '59b must ignore older version in onUpdateAvailable');
    w59UpdateAvail({ version: '1.8.4' });
    assert(w59Local.get(wh59.UPDATE_PENDING_KEY) === '1.8.4', '59b must record newer version in onUpdateAvailable');

    // TCO_APPLY_UPDATE acks { ok: true } BEFORE scheduling reload
    let w59Ack = null;
    w59MsgHandler({ type: 'TCO_APPLY_UPDATE' }, {}, (resp) => { w59Ack = resp; });
    assert(
      w59Ack?.ok === true && w59ReloadCalls === 0 && w59Timers.length >= 1 && w59Timers[w59Timers.length - 1].ms === 150,
      `59b TCO_APPLY_UPDATE must ack before delayed reload, got ack=${JSON.stringify(w59Ack)} reloads=${w59ReloadCalls}`
    );
    w59Timers[w59Timers.length - 1].fn();
    assert(w59ReloadCalls === 1, '59b delayed reload callback must invoke chrome.runtime.reload');

    // Throttle check & lastError swallowing in worker source contract
    const wSrc59 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/worker.js'), 'utf8');
    assert(
      wSrc59.includes('12 * 60 * 60 * 1000') &&
      wSrc59.includes('requestUpdateCheck') &&
      wSrc59.includes('onUpdateAvailable') &&
      wSrc59.includes('chrome.runtime?.lastError'),
      '59b worker.js must implement 12h throttled requestUpdateCheck, onUpdateAvailable, and lastError guard'
    );

    // 59c: runtime.js stale context detection & safeSendMessage
    let r59SendCalls = 0;
    const r59Sandbox = {
      console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
      URL, URLSearchParams, JSON, RegExp, Promise, Set, Map, WeakSet, WeakMap, Error,
      Object, Array, String, Number, Boolean, Math, Date,
      setTimeout: () => 0, clearTimeout: () => {},
      requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
      addEventListener() {}, removeEventListener() {}, postMessage() {},
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
      document: {
        readyState: 'loading',
        title: 'Threads',
        head: null,
        body: { contains: () => false, appendChild() {} },
        documentElement: makeSandboxNode('html'),
        contains: () => false,
        addEventListener() {}, removeEventListener() {},
        querySelector: () => null, querySelectorAll: () => []
      },
      MutationObserver: class { observe() {} disconnect() {} },
      chrome: {
        runtime: {
          id: 'ext_alive_59',
          lastError: null,
          getManifest: () => ({ version: '1.8.3' }),
          sendMessage: () => { r59SendCalls++; throw new Error('Extension context invalidated.'); },
          onMessage: { addListener() {} }
        },
        storage: {
          sync: { get: (_k, cb) => cb && cb({}) },
          local: { get: (_k, cb) => cb && cb({}) },
          onChanged: { addListener() {} }
        }
      }
    };
    r59Sandbox.window = r59Sandbox; r59Sandbox.self = r59Sandbox; r59Sandbox.globalThis = r59Sandbox;
    const r59Ctx = vm.createContext(r59Sandbox);
    for (const rel of ['app/config.js', 'app/runtime.js']) {
      vm.runInContext(fs.readFileSync(path.resolve(EXTENSION_DIR, rel), 'utf8'), r59Ctx, { filename: rel });
    }
    const rt59 = r59Sandbox.TCO.Runtime;
    assert(rt59.isContextInvalidatedError(new Error('Extension context invalidated.')) === true, '59c must detect invalidated error');
    assert(rt59.isContextInvalidatedError(new TypeError("Cannot read properties of undefined (reading 'sendMessage')")) === true, '59c must detect undefined sendMessage');
    assert(rt59.isContextInvalidatedError(new Error('Regular page script error')) === false, '59c must NOT match ordinary page errors');
    assert(rt59.isExtensionContextAlive() === true, '59c context should start alive');
    rt59.safeSendMessage({ type: 'TCO_CHECK_UPDATE' });
    assert(r59SendCalls === 1 && rt59.getUpdateState().contextInvalidated === true, '59c throwing invalidated error must markContextInvalidated');
    assert(rt59.markContextInvalidated() === false, '59c markContextInvalidated must be idempotent');
    rt59.safeSendMessage({ type: 'TCO_CHECK_UPDATE' });
    assert(r59SendCalls === 1, '59c safeSendMessage must stop calling chrome.runtime.sendMessage after invalidation');

    // 59d: UI banner & version pill rendering
    const origRt59 = tco.Runtime;
    const bannerSlot59 = { innerHTML: '', dataset: {} };
    const folderPane59 = { innerHTML: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {} } };
    const modalSlot59 = { innerHTML: '' };
    const uiStore59 = new tco.Store({ ...tco.DEFAULT_CONFIG, uiLang: 'en' });
    const chromeView59 = new tco.ChromeView();
    const navView59 = new tco.NavView(uiStore59);
    let mockUpState59 = { contextInvalidated: false, pendingUpdateVersion: '', dismissedPendingVersion: '', staleDismissed: false, applyingUpdate: false };
    try {
      tco.Runtime = { ...(origRt59 || {}), getUpdateState: () => ({ ...mockUpState59 }) };
      // Default: empty banner, no pill
      chromeView59.renderUpdateBanner(uiStore59, bannerSlot59);
      navView59.renderFolders(folderPane59, uiStore59);
      assert(bannerSlot59.innerHTML.trim() === '' && !folderPane59.innerHTML.includes('tco-ver-update-pill'), '59d default state must show no banner or pill');

      // Pending update: shows availableBanner + apply-update + pill in sidebar & help modal
      mockUpState59 = { contextInvalidated: false, pendingUpdateVersion: '1.9.0', dismissedPendingVersion: '', staleDismissed: false, applyingUpdate: false };
      chromeView59.renderUpdateBanner(uiStore59, bannerSlot59);
      navView59.renderFolders(folderPane59, uiStore59);
      chromeView59.openHelp(uiStore59, modalSlot59);
      assert(
        bannerSlot59.innerHTML.includes('1.9.0') &&
        bannerSlot59.innerHTML.includes('data-act="apply-update"') &&
        folderPane59.innerHTML.includes('tco-ver-update-pill') &&
        modalSlot59.innerHTML.includes('tco-ver-update-pill'),
        '59d pending update must render banner and both version pills'
      );

      // Dismissed banner hides banner but keeps version pills
      mockUpState59.dismissedPendingVersion = '1.9.0';
      chromeView59.renderUpdateBanner(uiStore59, bannerSlot59);
      navView59.renderFolders(folderPane59, uiStore59);
      assert(bannerSlot59.innerHTML.trim() === '' && folderPane59.innerHTML.includes('tco-ver-update-pill'), '59d dismissed banner must preserve version pill');

      // contextInvalidated overrides pendingUpdateVersion with refresh-tab
      mockUpState59 = { contextInvalidated: true, pendingUpdateVersion: '1.9.0', dismissedPendingVersion: '', staleDismissed: false, applyingUpdate: false };
      chromeView59.renderUpdateBanner(uiStore59, bannerSlot59);
      assert(
        bannerSlot59.innerHTML.includes('is-stale') &&
        bannerSlot59.innerHTML.includes('data-act="refresh-tab"') &&
        !bannerSlot59.innerHTML.includes('data-act="apply-update"'),
        '59d contextInvalidated must take priority over pendingUpdateVersion'
      );
    } finally {
      tco.Runtime = origRt59;
    }

    // 59e: manifest permissions unchanged & popup STRINGS exact parity
    const mf59 = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, 'manifest.json'), 'utf8'));
    assert(
      JSON.stringify(mf59.permissions) === '["storage"]',
      `59e manifest.json permissions must remain ["storage"], got ${JSON.stringify(mf59.permissions)}`
    );
    assert(
      JSON.stringify(mf59.host_permissions) === '["https://www.threads.com/*","https://threads.com/*","https://www.threads.net/*","https://threads.net/*"]',
      `59e manifest.json host_permissions must remain unchanged, got ${JSON.stringify(mf59.host_permissions)}`
    );
    const popSrc59 = fs.readFileSync(path.join(EXTENSION_DIR, 'popup/popup.js'), 'utf8');
    const popStrObj59 = new Function(`return (${popSrc59.match(/\bconst\s+STRINGS\s*=\s*(\{[\s\S]*?\n\s*\});/)[1]});`)();
    const enPopKeys59 = Object.keys(popStrObj59.en).sort();
    const zhPopKeys59 = Object.keys(popStrObj59['zh-Hant']).sort();
    assert(
      JSON.stringify(enPopKeys59) === JSON.stringify(zhPopKeys59),
      `59e popup STRINGS key parity mismatch: en=${enPopKeys59.length} zh=${zhPopKeys59.length}`
    );
  }

  // 60. Native feed & TOP reply pagination contract alignment (synthetic fixtures only)
  {
    casesRun++;
    const FEED_ONLY_PV_60 = [
      '__relay_internal__pv__BarcelonaHasLocalPopularInLabelrelayprovider',
      '__relay_internal__pv__BarcelonaHasLocalTrendLabelInFeedrelayprovider',
      '__relay_internal__pv__BarcelonaHasInlineReplyComposerrelayprovider'
    ];
    const PERMALINK_ONLY_PV_60 = [
      '__relay_internal__pv__BarcelonaHasActivityFeedTaskViewrelayprovider',
      '__relay_internal__pv__BarcelonaHasPermalinkReplyToReplyComposerrelayprovider',
      '__relay_internal__pv__BarcelonaHasPermalinkIndentationrelayprovider'
    ];
    const makeSynPost60 = (code, pk, text, user = 'syn_user') => ({
      code,
      pk: String(pk),
      taken_at: 1731000000 + Number(String(pk).slice(-3)),
      user: { pk: String(Number(pk) + 10000), username: user },
      caption: { text }
    });
    const makeFeedVm60 = (pathname = '/', opts60 = {}) => {
      const calls = [];
      let scrollCalls = 0;
      let fetchHandler = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
      const sbPromise = opts60.syncResolve
        ? { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)), reject: (e) => mkSyncThenable(e, true) }
        : Promise;
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        URL,
        URLSearchParams,
        RegExp,
        JSON,
        Map,
        Set,
        WeakMap,
        WeakSet,
        Date,
        Math,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Error,
        TypeError,
        Promise: sbPromise,
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: (fn) => fn(),
        scrollBy: () => { scrollCalls++; },
        scrollTo: () => {},
        location: { href: `https://www.threads.com${pathname}`, origin: 'https://www.threads.com', protocol: 'https:', pathname },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        window: null,
        self: null,
        globalThis: null,
        fetch: (url, init) => {
          calls.push({ url, init });
          return fetchHandler(url, init);
        },
        document: {
          body: { contains: () => true, scrollHeight: 4000 },
          documentElement: { scrollHeight: 4000 },
          querySelector: () => null,
          querySelectorAll: (sel) => {
            if (String(sel).includes('script')) {
              return [{ textContent: '["LSD",[],{"token":"syn_lsd_60"}] ["DTSGInitialData",[],{"token":"syn_dtsg_60"}]' }];
            }
            return [];
          },
          addEventListener() {},
          removeEventListener() {}
        }
      };
      sb.window = sb;
      sb.self = sb;
      sb.globalThis = sb;
      const ctx = vm.createContext(sb);
      for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
        new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
      }
      const vmTco = sb.window.TCO;
      const vmStore = new vmTco.Store(vmTco.DEFAULT_CONFIG);
      return {
        vmTco,
        vmStore,
        calls,
        getScrollCalls: () => scrollCalls,
        setHandler: (fn) => { fetchHandler = fn; }
      };
    };
    const countPvKeys60 = (vars) => Object.keys(vars || {}).filter((k) => k.startsWith('__relay_internal__pv__'));
    const mkGqlResp60 = (payload) => mkSyncThenable({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/graphql',
      text: () => mkSyncThenable(JSON.stringify(payload))
    });

    // 60a: for_you continuous 1 -> 2 -> 3 pagination (first: 10, page 2 = 7 items, page 3 = 6 items, all has_next_page: true)
    const fy60 = makeFeedVm60('/');
    const fySeed60 = fy60.vmTco.RelayParser.normalizeRelayPayload({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_FY_P1_1', '880000101', 'syn p1', 'syn_alpha') }] } }],
          page_info: { end_cursor: 'SYN_CUR_1', has_next_page: true }
        }
      }
    }, { friendlyName: 'BarcelonaForYouFeedQuery' }, { feedKey: 'for_you', pathname: '/' });
    fy60.vmStore.ingestBatch(fySeed60, { commitFeed: true, append: false });
    assert(
      fy60.vmStore.getFeedPageInfo('for_you')?.endCursor === 'SYN_CUR_1' &&
      fy60.vmStore.getFeedPageInfo('for_you')?.hasNextPage === true,
      '60a initial for_you seed must store SYN_CUR_1'
    );

    fy60.setHandler(() => mkGqlResp60({
      data: {
        feedData: {
          edges: Array.from({ length: 7 }, (_, i) => ({
            node: { thread_items: [{ post: makeSynPost60(`SYN_FY_P2_${i + 1}`, 880000201 + i, `syn p2 ${i + 1}`, 'syn_beta') }] }
          })),
          page_info: { end_cursor: 'SYN_CUR_2', has_next_page: true }
        }
      }
    }));
    let fyRes2 = null;
    fy60.vmTco.FeedAdapter.fetchMoreFeed('for_you').then((r) => { fyRes2 = r; });
    const fyParams2 = new URLSearchParams(fy60.calls[0]?.init?.body || '');
    const fyVars2 = JSON.parse(fyParams2.get('variables') || '{}');
    const fyPv2 = countPvKeys60(fyVars2);
    const fyViewInfo2 = JSON.parse(fyVars2.data?.feed_view_info || '[]');
    assert(
      fyParams2.get('doc_id') === '41928121083453437' &&
      fyParams2.get('fb_api_req_friendly_name') === 'BarcelonaFeedPaginationDirectQuery' &&
      fyVars2.after === 'SYN_CUR_1' &&
      fyVars2.before === null &&
      fyVars2.last === null &&
      fyVars2.first === 10 &&
      fyVars2.variant === 'for_you' &&
      fyVars2.data?.pagination_source === 'text_post_feed_threads' &&
      fyVars2.data?.reason === 'pagination' &&
      Array.isArray(fyViewInfo2) && fyViewInfo2.some((x) => x.media_id === '880000101' && x.version === 24) &&
      fyPv2.length === 63 &&
      FEED_ONLY_PV_60.every((k) => Object.prototype.hasOwnProperty.call(fyVars2, k)) &&
      PERMALINK_ONLY_PV_60.every((k) => !Object.prototype.hasOwnProperty.call(fyVars2, k)) &&
      fyRes2?.ok === true && fyRes2?.via === 'graphql' && fyRes2?.addedCount === 7 && fyRes2?.hasNextPage === true &&
      fy60.vmStore.getFeedPageInfo('for_you')?.endCursor === 'SYN_CUR_2',
      `60a for_you page 2 mismatch: doc=${fyParams2.get('doc_id')} pv=${fyPv2.length} res=${JSON.stringify(fyRes2)} pi=${JSON.stringify(fy60.vmStore.getFeedPageInfo('for_you'))}`
    );

    fy60.calls.length = 0;
    fy60.setHandler(() => mkGqlResp60({
      data: {
        feedData: {
          edges: Array.from({ length: 6 }, (_, i) => ({
            node: { thread_items: [{ post: makeSynPost60(`SYN_FY_P3_${i + 1}`, 880000301 + i, `syn p3 ${i + 1}`, 'syn_gamma') }] }
          })),
          page_info: { end_cursor: 'SYN_CUR_3', has_next_page: true }
        }
      }
    }));
    let fyRes3 = null;
    fy60.vmTco.FeedAdapter.fetchMoreFeed('for_you').then((r) => { fyRes3 = r; });
    const fyVars3 = JSON.parse(new URLSearchParams(fy60.calls[0]?.init?.body || '').get('variables') || '{}');
    assert(
      fyVars3.after === 'SYN_CUR_2' &&
      fyRes3?.ok === true && fyRes3?.addedCount === 6 && fyRes3?.hasNextPage === true &&
      fy60.vmStore.getFeedIds('for_you').length === 14 &&
      fy60.vmStore.getFeedPageInfo('for_you')?.endCursor === 'SYN_CUR_3',
      `60a for_you page 3 mismatch: after=${fyVars3.after} res=${JSON.stringify(fyRes3)} len=${fy60.vmStore.getFeedIds('for_you').length}`
    );

    // Ensure FeedView footer keeps load-more on for_you even off-route when cursor is present
    const origGetKind60 = tco.Extractor.getPageFeedKind;
    const origPatch60 = tco.Dom.patchKeyedChildren;
    const blocks60 = [];
    tco.Extractor.getPageFeedKind = () => 'other';
    tco.Dom.patchKeyedChildren = (_el, items) => { blocks60.length = 0; blocks60.push(...(items || [])); };
    try {
      const fvStore60 = new tco.Store({ ...tco.DEFAULT_CONFIG });
      fvStore60.folder = 'for_you';
      fvStore60.setActiveFeedKey('for_you', { silent: true });
      fvStore60.ingestBatch(fySeed60, { commitFeed: true, append: false });
      const fvScroll60 = { _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }, scrollTop: 0, children: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; } };
      tco.FeedView.renderPostList({ store: fvStore60 }, fvScroll60, fvStore60.getFeedPosts('for_you'), { feedKey: 'for_you', allowLoadMore: true });
      const ft60 = blocks60.find((b) => b.key === 'footer');
      assert(ft60 && ft60.html.includes('data-act="load-more"'), '60a for_you with valid cursor must render load-more button');
    } finally {
      tco.Extractor.getPageFeedKind = origGetKind60;
      tco.Dom.patchKeyedChildren = origPatch60;
    }

    // 60b: saved & liked updated doc_ids, first: 4, 63 feed PV flags, liked returns 15 items (> first: 4)
    const sl60 = makeFeedVm60('/saved');
    sl60.vmStore.ingestBatch(sl60.vmTco.RelayParser.normalizeRelayPayload({
      data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: makeSynPost60('SYN_SV_1', '880000401', 'syn saved 1') }], page_info: { end_cursor: 'SYN_SV_CUR_1', has_next_page: true } } } }
    }, null, { feedKey: 'saved', strictCollection: true }), { commitFeed: true, append: false });
    sl60.setHandler(() => mkGqlResp60({
      data: { xdt_text_app_viewer: { saved_media: { edges: [{ node: makeSynPost60('SYN_SV_2', '880000402', 'syn saved 2') }], page_info: { end_cursor: 'SYN_SV_CUR_2', has_next_page: true } } } }
    }));
    sl60.vmTco.FeedAdapter.fetchMoreFeed('saved');
    const svP60 = new URLSearchParams(sl60.calls[0]?.init?.body || '');
    const svV60 = JSON.parse(svP60.get('variables') || '{}');
    assert(
      svP60.get('doc_id') === '42109323065333184' &&
      svV60.first === 4 &&
      svV60.after === 'SYN_SV_CUR_1' &&
      countPvKeys60(svV60).length === 63 &&
      FEED_ONLY_PV_60.every((k) => Object.prototype.hasOwnProperty.call(svV60, k)) &&
      PERMALINK_ONLY_PV_60.every((k) => !Object.prototype.hasOwnProperty.call(svV60, k)),
      `60b saved contract mismatch: doc=${svP60.get('doc_id')} first=${svV60.first} pv=${countPvKeys60(svV60).length}`
    );

    sl60.calls.length = 0;
    sl60.vmStore.ingestBatch(sl60.vmTco.RelayParser.normalizeRelayPayload({
      data: { xdt_text_app_viewer: { liked_media: { edges: [{ node: makeSynPost60('SYN_LK_0', '880000500', 'syn liked 0') }], page_info: { end_cursor: 'SYN_LK_CUR_1', has_next_page: true } } } }
    }, null, { feedKey: 'liked', strictCollection: true }), { commitFeed: true, append: false });
    sl60.setHandler(() => mkGqlResp60({
      data: {
        xdt_text_app_viewer: {
          liked_media: {
            edges: Array.from({ length: 15 }, (_, i) => ({
              node: makeSynPost60(`SYN_LK_${i + 1}`, 880000501 + i, `syn liked ${i + 1}`)
            })),
            page_info: { end_cursor: 'SYN_LK_CUR_2', has_next_page: true }
          }
        }
      }
    }));
    let lkRes60 = null;
    sl60.vmTco.FeedAdapter.fetchMoreFeed('liked').then((r) => { lkRes60 = r; });
    const lkP60 = new URLSearchParams(sl60.calls[0]?.init?.body || '');
    const lkV60 = JSON.parse(lkP60.get('variables') || '{}');
    assert(
      lkP60.get('doc_id') === '29251222114573202' &&
      lkV60.first === 4 &&
      lkV60.after === 'SYN_LK_CUR_1' &&
      countPvKeys60(lkV60).length === 63 &&
      PERMALINK_ONLY_PV_60.every((k) => !Object.prototype.hasOwnProperty.call(lkV60, k)) &&
      lkRes60?.ok === true && lkRes60?.addedCount === 15 &&
      sl60.vmStore.getFeedPageInfo('liked')?.endCursor === 'SYN_LK_CUR_2',
      `60b liked contract mismatch: doc=${lkP60.get('doc_id')} first=${lkV60.first} res=${JSON.stringify(lkRes60)}`
    );

    // 60c: following cold-start GraphQL contract & variant routing isolation
    const fl60 = makeFeedVm60('/following', { syncResolve: true });
    fl60.vmStore.ingestBatch(fl60.vmTco.RelayParser.normalizeRelayPayload({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_FL_1', '880000601', 'syn fl 1') }] } }],
          page_info: { end_cursor: 'SYN_FL_CUR_1', has_next_page: true }
        }
      }
    }, { variables: { variant: 'following' } }, { pathname: '/following' }), { commitFeed: true, append: false });
    fl60.setHandler(() => mkGqlResp60({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_FL_CS_2', '880000609', 'syn fl cs 2') }] } }],
          page_info: { end_cursor: 'SYN_FL_CUR_1B', has_next_page: true }
        }
      }
    }));
    let flColdRes = null;
    fl60.vmTco.FeedAdapter.fetchMoreFeed('following').then((r) => { flColdRes = r; });
    const flColdP60 = new URLSearchParams(fl60.calls[0]?.init?.body || '');
    const flColdV60 = JSON.parse(flColdP60.get('variables') || '{}');
    assert(
      flColdRes?.ok === true &&
      flColdRes?.via === 'graphql' &&
      flColdP60.get('doc_id') === '41928121083453437' &&
      flColdP60.get('fb_api_req_friendly_name') === 'BarcelonaFeedPaginationDirectQuery' &&
      flColdV60.variant === 'following' &&
      flColdV60.after === 'SYN_FL_CUR_1' &&
      flColdV60.data?.pagination_source === 'text_post_feed_following' &&
      flColdV60.data?.reason === 'pagination' &&
      !Object.prototype.hasOwnProperty.call(flColdV60.data || {}, 'feed_view_info') &&
      countPvKeys60(flColdV60).length === 63 &&
      PERMALINK_ONLY_PV_60.every((k) => !Object.prototype.hasOwnProperty.call(flColdV60, k)),
      `60c cold-start following mismatch: res=${JSON.stringify(flColdRes)} doc=${flColdP60.get('doc_id')} data=${JSON.stringify(flColdV60.data)}`
    );
    fl60.calls.length = 0;

    // Learn following variant query and verify unrecognized variant does not overwrite either slot
    fl60.vmTco.FeedAdapter.handleRelayTapMessage({
      meta: { ok: true, friendlyName: 'BarcelonaFeedPaginationDirectQuery', docId: '77000000000000001', variables: { variant: 'for_you', after: 'SYN_X1', first: 10 } },
      payload: { data: {} }
    });
    fl60.vmTco.FeedAdapter.handleRelayTapMessage({
      meta: { ok: true, friendlyName: 'BarcelonaFeedPaginationDirectQuery', docId: '77000000000000002', variables: { variant: 'following', after: 'SYN_X2', first: 10 } },
      payload: { data: {} }
    });
    fl60.vmTco.FeedAdapter.handleRelayTapMessage({
      meta: { ok: true, friendlyName: 'BarcelonaFeedPaginationDirectQuery', docId: '77000000000000099', variables: { variant: 'custom_unknown', after: 'SYN_X3', first: 10 } },
      payload: { data: {} }
    });
    fl60.setHandler(() => mkGqlResp60({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_FL_2', '880000602', 'syn fl 2') }] } }],
          page_info: { end_cursor: 'SYN_FL_CUR_2', has_next_page: true }
        }
      }
    }));
    fl60.vmTco.FeedAdapter.fetchMoreFeed('following');
    const flP60 = new URLSearchParams(fl60.calls[0]?.init?.body || '');
    const flV60 = JSON.parse(flP60.get('variables') || '{}');
    fl60.calls.length = 0;
    fl60.vmStore.ingestBatch(fl60.vmTco.RelayParser.normalizeRelayPayload({
      data: { feedData: { edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_FY_ISO', '880000610', 'syn fy iso') }] } }], page_info: { end_cursor: 'SYN_FY_ISO_C1', has_next_page: true } } }
    }, { variables: { variant: 'for_you' } }, { pathname: '/' }), { commitFeed: true, append: false });
    fl60.vmTco.FeedAdapter.fetchMoreFeed('for_you');
    const fyIsoP60 = new URLSearchParams(fl60.calls[0]?.init?.body || '');
    assert(
      flP60.get('doc_id') === '77000000000000002' &&
      flV60.variant === 'following' &&
      fyIsoP60.get('doc_id') === '77000000000000001' &&
      fl60.vmTco.RelayParser.inferFeedKey({ variables: { variant: 'following' } }, '/', {}) === 'following' &&
      fl60.vmTco.RelayParser.inferFeedKey({ variables: { variant: 'for_you' } }, '/following', {}) === 'for_you',
      `60c variant routing isolation mismatch: followingDoc=${flP60.get('doc_id')} forYouDoc=${fyIsoP60.get('doc_id')}`
    );

    // 60d: GraphQL errors response must NOT mark feed exhausted
    const err60 = makeFeedVm60('/');
    err60.vmStore.ingestBatch(err60.vmTco.RelayParser.normalizeRelayPayload({
      data: { feedData: { edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_ER_1', '880000701', 'syn err seed') }] } }], page_info: { end_cursor: 'SYN_ER_CUR_1', has_next_page: true } } }
    }, { friendlyName: 'BarcelonaForYouFeedQuery' }, { feedKey: 'for_you', pathname: '/' }), { commitFeed: true, append: false });
    err60.setHandler(() => mkGqlResp60({ errors: [{ message: 'Synthetic transient failure' }], data: null }));
    let errRes60 = null;
    err60.vmTco.FeedAdapter.fetchMoreFeed('for_you').then((r) => { errRes60 = r; });
    assert(
      errRes60?.ok === false &&
      errRes60?.reason === 'graphql_error' &&
      errRes60?.addedCount === 0 &&
      errRes60?.hasNextPage === true &&
      err60.vmStore.getFeedPageInfo('for_you')?.hasNextPage === true &&
      err60.vmStore.getFeedPageInfo('for_you')?.endCursor === 'SYN_ER_CUR_1',
      `60d graphql errors anti-exhaustion mismatch: res=${JSON.stringify(errRes60)} pi=${JSON.stringify(err60.vmStore.getFeedPageInfo('for_you'))}`
    );

    // 60e: refreshFeed('for_you') must NOT hit pagination-only BarcelonaFeedPaginationDirectQuery with after:null
    const rf60 = makeFeedVm60('/');
    rf60.vmTco.FeedAdapter.handleRelayTapMessage({
      meta: { ok: true, friendlyName: 'BarcelonaFeedPaginationDirectQuery', docId: '41928121083453437', variables: { variant: 'for_you', after: 'SYN_CUR_OLD', first: 10, data: { reason: 'pagination' } } },
      payload: { data: {} }
    });
    const htmlSyn60 = `<script type="application/json">${JSON.stringify({
      data: { feedData: { edges: [{ node: { thread_items: [{ post: makeSynPost60('SYN_RF_HTML_1', '880000801', 'syn html refresh') }] } }] } }
    })}</script>`;
    rf60.setHandler(() => mkSyncThenable({ ok: true, status: 200, url: 'https://www.threads.com/', text: () => mkSyncThenable(htmlSyn60) }));
    let rfRes60 = null;
    rf60.vmTco.FeedAdapter.refreshFeed('for_you').then((r) => { rfRes60 = r; });
    assert(
      rf60.calls.length === 1 &&
      !String(rf60.calls[0]?.url || '').includes('/api/graphql') &&
      rf60.calls[0]?.init?.cache === 'no-store' &&
      rfRes60?.ok === true && rfRes60?.via === 'html' && rfRes60?.addedCount === 1,
      `60e refreshFeed(for_you) must skip pagination-only query and use HTML fallback, got url=${rf60.calls[0]?.url} res=${JSON.stringify(rfRes60)}`
    );

    // 60f: isDetailPayload guardrail for feedData envelope containing inline direct_replies
    const envBatch60 = tco.RelayParser.normalizeRelayPayload({
      data: {
        feedData: {
          edges: [{
            node: {
              thread_items: [{
                post: {
                  ...makeSynPost60('SYN_ENV_TOP', '880000901', 'top feed post', 'syn_top'),
                  text_post_app_info: {
                    direct_replies: {
                      edges: [{ node: { post: makeSynPost60('SYN_ENV_INLINE_REP', '880000902', 'inline reply', 'syn_rep') } }],
                      page_info: { end_cursor: 'SYN_SUB_CUR', has_next_page: false }
                    }
                  }
                }
              }]
            }
          }],
          page_info: { end_cursor: 'SYN_FEED_CUR', has_next_page: true }
        }
      }
    }, { friendlyName: 'BarcelonaFeedPaginationDirectQuery', variables: { variant: 'for_you' } }, { feedKey: 'for_you', pathname: '/' });
    assert(
      JSON.stringify(envBatch60.collections.feedsByKey.for_you) === JSON.stringify(['SYN_ENV_TOP']) &&
      !envBatch60.entities.posts.SYN_ENV_INLINE_REP &&
      envBatch60.collections.feedPageInfoByKey.for_you?.endCursor === 'SYN_FEED_CUR' &&
      envBatch60.collections.feedPageInfoByKey.for_you?.hasNextPage === true,
      `60f feed envelope with inline direct_replies mismatch: feeds=${JSON.stringify(envBatch60.collections.feedsByKey)} pi=${JSON.stringify(envBatch60.collections.feedPageInfoByKey)}`
    );

    // 60g: Sub-reply cursor anti-hijack in BarcelonaPostPageDownwardQuery
    const subHijackBatch60 = tco.RelayParser.normalizeRelayPayload({
      data: {
        media: {
          ...makeSynPost60('SYN_ROOT_60', '880001001', 'root post', 'syn_op'),
          text_post_app_info: {
            direct_replies: {
              edges: [{
                node: {
                  posts: {
                    edges: [{ node: { post: makeSynPost60('SYN_REP_60', '880001002', 'reply 1', 'syn_r1') } }],
                    page_info: { end_cursor: 'SYN_NESTED_CUR', has_next_page: true }
                  }
                }
              }],
              page_info: { end_cursor: null, has_next_page: false }
            }
          }
        }
      }
    }, { friendlyName: 'BarcelonaPostPageDownwardQuery', targetPostId: 'SYN_ROOT_60', targetPostPk: '880001001' }, { targetPostId: 'SYN_ROOT_60', detailOnly: true });
    assert(
      subHijackBatch60.collections.replyPageInfoByPostId.SYN_ROOT_60?.hasNextPage === false,
      `60g nested sub-reply cursor must NOT hijack top-level direct_replies.page_info, got ${JSON.stringify(subHijackBatch60.collections.replyPageInfoByPostId.SYN_ROOT_60)}`
    );

    // 60h: Cold-start TOP reply pagination uses DEFAULT_DIRECT_REPLIES_REFETCH_QUERY (29969942695965331)
    const rep60 = makeFeedVm60('/@syn_op/post/SYN_COLD_ROOT');
    rep60.vmStore.upsertEntities({ posts: [rep60.vmTco.Schema.createPostRecord({ id: 'SYN_COLD_ROOT', pk: '880001101', username: 'syn_op', text: 'root' })] });
    rep60.vmStore.commitReplies('SYN_COLD_ROOT', [], { merge: false, pageInfo: { endCursor: 'SYN_REP_CUR_1', hasNextPage: true } });
    rep60.vmStore.setReplySort('SYN_COLD_ROOT', 'TOP');
    rep60.setHandler(() => mkGqlResp60({
      data: {
        media: {
          ...makeSynPost60('SYN_COLD_ROOT', '880001101', 'root', 'syn_op'),
          text_post_app_info: {
            direct_replies: {
              edges: [{ node: { post: makeSynPost60('SYN_COLD_R2', '880001102', 'reply 2', 'syn_r2') } }],
              page_info: { end_cursor: 'SYN_REP_CUR_2', has_next_page: false }
            }
          }
        }
      }
    }));
    let repRes60 = null;
    rep60.vmTco.FeedAdapter.fetchMorePostReplies('SYN_COLD_ROOT').then((r) => { repRes60 = r; });
    const repP60 = new URLSearchParams(rep60.calls[0]?.init?.body || '');
    const repV60 = JSON.parse(repP60.get('variables') || '{}');
    assert(
      repP60.get('doc_id') === '29969942695965331' &&
      repP60.get('fb_api_req_friendly_name') === 'BarcelonaPostPageDirectRepliesRefetchQuery' &&
      repV60.after === 'SYN_REP_CUR_1' &&
      repV60.postID === '880001101' &&
      repV60.filterType === null &&
      repV60.prioritizedReplyID === null &&
      repV60.first === 4 &&
      repV60.sortOrder === 'TOP' &&
      countPvKeys60(repV60).length === 63 &&
      PERMALINK_ONLY_PV_60.every((k) => Object.prototype.hasOwnProperty.call(repV60, k)) &&
      FEED_ONLY_PV_60.every((k) => !Object.prototype.hasOwnProperty.call(repV60, k)) &&
      repRes60?.ok === true && repRes60?.addedCount === 1,
      `60h cold-start TOP reply refetch mismatch: doc=${repP60.get('doc_id')} vars=${JSON.stringify({ first: repV60.first, filterType: repV60.filterType, prioritizedReplyID: repV60.prioritizedReplyID, postID: repV60.postID, sortOrder: repV60.sortOrder })} pv=${countPvKeys60(repV60).length} res=${JSON.stringify(repRes60)}`
    );
  }

  // 61. Native following cold-start, inline_expansion, DM pagination defaults, mark-read & set-reaction (synthetic fixtures only)
  {
    casesRun++;
    const FEED_ONLY_PV_61 = [
      '__relay_internal__pv__BarcelonaHasLocalPopularInLabelrelayprovider',
      '__relay_internal__pv__BarcelonaHasLocalTrendLabelInFeedrelayprovider',
      '__relay_internal__pv__BarcelonaHasInlineReplyComposerrelayprovider'
    ];
    const PERMALINK_ONLY_PV_61 = [
      '__relay_internal__pv__BarcelonaHasActivityFeedTaskViewrelayprovider',
      '__relay_internal__pv__BarcelonaHasPermalinkReplyToReplyComposerrelayprovider',
      '__relay_internal__pv__BarcelonaHasPermalinkIndentationrelayprovider'
    ];
    const mkSynPost61 = (code, pk, text, user = 'syn_author') => ({
      code,
      pk: String(pk),
      taken_at: 1732000000 + Number(String(pk).slice(-3)),
      user: { pk: String(Number(pk) + 20000), username: user },
      caption: { text }
    });
    const mkGqlResp61 = (payload) => mkSyncThenable({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/graphql',
      text: () => mkSyncThenable(JSON.stringify(payload))
    });
    const mkFullVm61 = (pathname = '/', opts61 = {}) => {
      const calls = [];
      let handler = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
      const sbPromise = opts61.syncResolve
        ? { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)), reject: (e) => mkSyncThenable(e, true) }
        : Promise;
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        URL,
        URLSearchParams,
        RegExp,
        JSON,
        Map,
        Set,
        WeakMap,
        WeakSet,
        Date,
        Math,
        BigInt,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Error,
        TypeError,
        Promise: sbPromise,
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: (fn) => fn(),
        scrollBy: () => {},
        scrollTo: () => {},
        location: { href: `https://www.threads.com${pathname}`, origin: 'https://www.threads.com', protocol: 'https:', pathname },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        window: null,
        self: null,
        globalThis: null,
        fetch: (url, init) => {
          calls.push({ url, init });
          return handler(url, init);
        },
        document: {
          body: { contains: () => true, scrollHeight: 4000 },
          documentElement: { scrollHeight: 4000 },
          cookie: 'csrftoken=syn_csrf_61',
          querySelector: () => null,
          querySelectorAll: (sel) => {
            if (String(sel).includes('script')) {
              return [{ textContent: '["LSD",[],{"token":"syn_lsd_61"}] ["DTSGInitialData",[],{"token":"syn_dtsg_61"}]' }];
            }
            return [];
          },
          addEventListener() {},
          removeEventListener() {}
        }
      };
      sb.window = sb;
      sb.self = sb;
      sb.globalThis = sb;
      const ctx = vm.createContext(sb);
      for (const rel of [
        'app/config.js',
        'app/core/relay-client.js',
        'app/schema.js',
        'app/extractors/relay-parser.js',
        'app/core/store.js',
        'app/extractors/dom-utils.js',
        'app/extractors/feed-adapter.js',
        'app/extractors/dm-adapter.js'
      ]) {
        new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
      }
      const vmTco = sb.window.TCO;
      const vmStore = new vmTco.Store(vmTco.DEFAULT_CONFIG);
      return { vmTco, vmStore, calls, setHandler: (fn) => { handler = fn; } };
    };
    const pvKeysOf61 = (vars) => Object.keys(vars || {}).filter((k) => k.startsWith('__relay_internal__pv__'));

    // 61a: following cold-start fetchMoreFeed & refreshFeed (BarcelonaFeedDirectQuery)
    const fl61 = mkFullVm61('/following');
    fl61.vmStore.ingestBatch(fl61.vmTco.RelayParser.normalizeRelayPayload({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: mkSynPost61('SYN_FL61_1', '890000101', 'syn fl 1') }] } }],
          page_info: { end_cursor: 'SYN_FL61_CUR_1', has_next_page: true }
        }
      }
    }, { variables: { variant: 'following' } }, { pathname: '/following' }), { commitFeed: true, append: false });
    fl61.setHandler(() => mkGqlResp61({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: mkSynPost61('SYN_FL61_2', '890000102', 'syn fl 2') }] } }],
          page_info: { end_cursor: 'SYN_FL61_CUR_2', has_next_page: true }
        }
      }
    }));
    let flMoreRes61 = null;
    fl61.vmTco.FeedAdapter.fetchMoreFeed('following').then((r) => { flMoreRes61 = r; });
    const flMoreP61 = new URLSearchParams(fl61.calls[0]?.init?.body || '');
    const flMoreV61 = JSON.parse(flMoreP61.get('variables') || '{}');
    assert(
      flMoreP61.get('doc_id') === '41928121083453437' &&
      flMoreV61.variant === 'following' &&
      flMoreV61.data?.pagination_source === 'text_post_feed_following' &&
      !Object.prototype.hasOwnProperty.call(flMoreV61.data || {}, 'feed_view_info') &&
      pvKeysOf61(flMoreV61).length === 63 &&
      flMoreRes61?.ok === true && flMoreRes61?.addedCount === 1,
      `61a following fetchMoreFeed mismatch: doc=${flMoreP61.get('doc_id')} data=${JSON.stringify(flMoreV61.data)} res=${JSON.stringify(flMoreRes61)}`
    );

    fl61.calls.length = 0;
    fl61.setHandler(() => mkGqlResp61({
      data: {
        feedData: {
          edges: [{ node: { thread_items: [{ post: mkSynPost61('SYN_FL61_TOP', '890000199', 'syn fl top') }] } }],
          page_info: { end_cursor: 'SYN_FL61_TOP_CUR', has_next_page: true }
        }
      }
    }));
    let flRfRes61 = null;
    fl61.vmTco.FeedAdapter.refreshFeed('following').then((r) => { flRfRes61 = r; });
    const flRfP61 = new URLSearchParams(fl61.calls[0]?.init?.body || '');
    const flRfV61 = JSON.parse(flRfP61.get('variables') || '{}');
    assert(
      flRfP61.get('doc_id') === '41997246296532698' &&
      flRfP61.get('fb_api_req_friendly_name') === 'BarcelonaFeedDirectQuery' &&
      flRfV61.variant === 'following' &&
      flRfV61.data?.pagination_source === 'text_post_feed_following' &&
      flRfV61.data?.reason === 'cold_start_fetch' &&
      !Object.prototype.hasOwnProperty.call(flRfV61, 'after') &&
      pvKeysOf61(flRfV61).length === 63 &&
      flRfRes61?.ok === true && flRfRes61?.via === 'graphql' &&
      fl61.vmStore.getFeedIds('following')[0] === 'SYN_FL61_TOP',
      `61a following refreshFeed mismatch: doc=${flRfP61.get('doc_id')} vars=${JSON.stringify({ variant: flRfV61.variant, data: flRfV61.data, hasAfter: Object.prototype.hasOwnProperty.call(flRfV61, 'after') })} res=${JSON.stringify(flRfRes61)}`
    );

    // 61b: expandSubRepliesViaGraphql & relay-parser inline_expansion (must not overwrite top-level replyPageInfo)
    const exp61 = mkFullVm61('/@syn_op/post/SYN_EXP_ROOT');
    exp61.vmStore.upsertEntities({
      posts: [
        exp61.vmTco.Schema.createPostRecord({ id: 'SYN_EXP_ROOT', pk: '890000201', username: 'syn_op', text: 'root' }),
        exp61.vmTco.Schema.createPostRecord({ id: 'SYN_EXP_PARENT', pk: '890000202', username: 'syn_p', text: 'parent reply' })
      ]
    });
    exp61.vmStore.commitReplies('SYN_EXP_ROOT', ['SYN_EXP_PARENT'], { merge: false, pageInfo: { endCursor: 'SYN_TOP_REP_CUR', hasNextPage: false } });
    exp61.setHandler(() => mkGqlResp61({
      data: {
        media: {
          ...mkSynPost61('SYN_EXP_ROOT', '890000201', 'root', 'syn_op'),
          text_post_app_info: {
            inline_expansion: {
              edges: [{
                node: {
                  posts: {
                    edges: [{ node: { post: mkSynPost61('SYN_EXP_CHILD', '890000203', 'expanded child', 'syn_c') } }],
                    page_info: { end_cursor: 'SYN_INLINE_SUB_CUR', has_next_page: true }
                  }
                }
              }],
              page_info: { end_cursor: 'SYN_INLINE_CUR', has_next_page: true }
            }
          }
        }
      }
    }));
    let expRes61 = null;
    exp61.vmTco.FeedAdapter.expandSubRepliesViaGraphql({ permalinkPostId: 'SYN_EXP_ROOT', postId: 'SYN_EXP_PARENT' }).then((r) => { expRes61 = r; });
    const expP61 = new URLSearchParams(exp61.calls[0]?.init?.body || '');
    const expV61 = JSON.parse(expP61.get('variables') || '{}');
    assert(
      expP61.get('doc_id') === '29507276528965275' &&
      expP61.get('fb_api_req_friendly_name') === 'BarcelonaPostPageThreadViewSectionInlineExpansionQuery' &&
      expV61.after === null &&
      expV61.expansionType === 'default' &&
      expV61.permalinkPostID === '890000201' &&
      expV61.postID === '890000202' &&
      pvKeysOf61(expV61).length === 63 &&
      PERMALINK_ONLY_PV_61.every((k) => Object.prototype.hasOwnProperty.call(expV61, k)) &&
      FEED_ONLY_PV_61.every((k) => !Object.prototype.hasOwnProperty.call(expV61, k)) &&
      expRes61?.ok === true &&
      expRes61?.via === 'graphql' &&
      expRes61?.replies?.some((r) => r.id === 'SYN_EXP_CHILD') &&
      exp61.vmStore.getReplyPageInfo('SYN_EXP_ROOT')?.hasNextPage === false,
      `61b inline_expansion mismatch: doc=${expP61.get('doc_id')} res=${JSON.stringify(expRes61)} pi=${JSON.stringify(exp61.vmStore.getReplyPageInfo('SYN_EXP_ROOT'))}`
    );

    // 61c: extractSlideReactions supports msg_reactions (direct & inside normalizeDmPayload)
    const msgRx61 = tco.RelayParser.extractSlideReactions({
      msg_reactions: {
        edges: [
          { node: { reaction: '🔥', sender_fbid: 'syn_fb_1', sender: { id: 'syn_fb_1', username: 'syn_alice' } } },
          { node: { reaction: '🔥', sender_fbid: 'syn_fb_2', sender: { id: 'syn_fb_2', username: 'syn_bob' } } }
        ]
      }
    }, null, null, 'syn_fb_1', '', '');
    assert(
      msgRx61.length === 1 && msgRx61[0].emoji === '🔥' && msgRx61[0].count === 2 && msgRx61[0].viewerReacted === true,
      `61c extractSlideReactions(msg_reactions) mismatch: ${JSON.stringify(msgRx61)}`
    );
    const dmRxBatch61 = tco.RelayParser.normalizeDmPayload({
      data: {
        get_slide_thread: {
          id: 'SYN_TID_RX',
          messages: {
            edges: [{
              node: {
                as_micg_interface: {
                  message_id: 'SYN_MID_RX_1',
                  timestamp_ms: '1732000100000',
                  text: 'hello syn',
                  msg_reactions: [{ reaction: '👍', sender_fbid: 'syn_fb_9' }]
                }
              }
            }]
          }
        }
      }
    }, { friendlyName: 'BarcelonaMessageListContainerQuery' }, { activeThreadId: 'SYN_TID_RX' });
    assert(
      dmRxBatch61.entities.dmMessages.SYN_MID_RX_1?.reactions?.[0]?.emoji === '👍',
      `61c normalizeDmPayload msg_reactions mismatch: ${JSON.stringify(dmRxBatch61.entities.dmMessages.SYN_MID_RX_1?.reactions)}`
    );

    // 61d: markDmThreadReadViaGraphql ignores is_unread:true quirk & learnDmQueryFromMeta caches without polluting olderMessagesQuery
    const dm61 = mkFullVm61('/messages/t/SYN_TID_61', { syncResolve: true });
    dm61.vmStore.upsertDmData({
      threads: [{ id: 'SYN_TID_61', name: 'Syn Partner', lastActivityAt: 1732000200000, unread: true }]
    });
    const learnedMarkRead61 = dm61.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'WmiSlideThreadMutationsMarkReadMutation',
      docId: '28922846890740640',
      variables: { thread_fbid: 'SYN_TID_61', timestamp_ms: '1732000200000' }
    }, { data: { slide_mark_thread_read: {} } });
    assert(
      learnedMarkRead61 === false &&
      dm61.vmTco.DmAdapter._inspectPaginationCache().olderMessagesQuery === null &&
      dm61.vmTco.DmAdapter._inspectPaginationCache().markReadMutation?.docId === '28922846890740640',
      '61d learnDmQueryFromMeta must cache markReadMutation and return false'
    );
    dm61.vmStore.markDmThreadRead('SYN_TID_61');
    dm61.setHandler(() => mkGqlResp61({
      data: {
        slide_mark_thread_read: {
          as_micg_interface: { id: 'SYN_TID_61', is_unread: true }
        }
      }
    }));
    let mrRes61 = null;
    dm61.vmTco.DmAdapter.markDmThreadReadViaGraphql('SYN_TID_61', 1732000200000).then((r) => { mrRes61 = r; });
    const mrP61 = new URLSearchParams(dm61.calls[0]?.init?.body || '');
    const mrV61 = JSON.parse(mrP61.get('variables') || '{}');
    assert(
      mrP61.get('doc_id') === '28922846890740640' &&
      mrP61.get('fb_api_req_friendly_name') === 'WmiSlideThreadMutationsMarkReadMutation' &&
      mrV61.thread_fbid === 'SYN_TID_61' &&
      mrV61.timestamp_ms === '1732000200000' &&
      typeof mrV61.timestamp_ms === 'string' &&
      pvKeysOf61(mrV61).length === 0 &&
      mrRes61?.ok === true &&
      dm61.vmStore.entities.dmThreads.SYN_TID_61?.unread === false,
      `61d markDmThreadReadViaGraphql mismatch: res=${JSON.stringify(mrRes61)} vars=${JSON.stringify(mrV61)} unread=${dm61.vmStore.entities.dmThreads.SYN_TID_61?.unread}`
    );

    // 61e: setDmMessageReactionViaGraphql (docId 30181807461409156, 0 PV flags, rejects opt-* & empty)
    const learnedRx61 = dm61.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'WmiSlideSetReactionMutation',
      docId: '30181807461409156',
      variables: { message_id: 'SYN_MID_61', reaction: '❤️' }
    }, { data: { slide_set_reaction: {} } });
    assert(
      learnedRx61 === false &&
      dm61.vmTco.DmAdapter._inspectPaginationCache().olderMessagesQuery === null &&
      dm61.vmTco.DmAdapter._inspectPaginationCache().setReactionMutation?.docId === '30181807461409156',
      '61e learnDmQueryFromMeta must cache setReactionMutation and return false'
    );
    let rxOptRes61 = null;
    dm61.vmTco.DmAdapter.setDmMessageReactionViaGraphql('opt-temp-1', '👍').then((r) => { rxOptRes61 = r; });
    let rxEmptyRes61 = null;
    dm61.vmTco.DmAdapter.setDmMessageReactionViaGraphql('SYN_MID_61', '  ').then((r) => { rxEmptyRes61 = r; });
    dm61.calls.length = 0;
    dm61.setHandler(() => mkGqlResp61({
      data: {
        slide_set_reaction: {
          as_micg_interface: {
            msg_reactions: [{ reaction: '😄', sender_fbid: 'syn_viewer' }]
          }
        }
      }
    }));
    let rxRes61 = null;
    dm61.vmTco.DmAdapter.setDmMessageReactionViaGraphql('SYN_MID_61', '😄').then((r) => { rxRes61 = r; });
    const rxP61 = new URLSearchParams(dm61.calls[0]?.init?.body || '');
    const rxV61 = JSON.parse(rxP61.get('variables') || '{}');
    assert(
      rxOptRes61?.ok === false && rxOptRes61?.reason === 'missing_id' &&
      rxEmptyRes61?.ok === false && rxEmptyRes61?.reason === 'empty' &&
      rxP61.get('doc_id') === '30181807461409156' &&
      rxP61.get('fb_api_req_friendly_name') === 'WmiSlideSetReactionMutation' &&
      rxV61.message_id === 'SYN_MID_61' &&
      rxV61.reaction === '😄' &&
      Boolean(rxV61.offline_threading_id) &&
      rxV61.logging_data?.nav_chain === 'BarcelonaMessagesColumn:ig_text_feed_slide_chat:2:entrypoint_inbox' &&
      pvKeysOf61(rxV61).length === 0 &&
      rxRes61?.ok === true &&
      rxRes61?.reactions?.[0]?.emoji === '😄',
      `61e setDmMessageReactionViaGraphql mismatch: opt=${JSON.stringify(rxOptRes61)} empty=${JSON.stringify(rxEmptyRes61)} res=${JSON.stringify(rxRes61)} vars=${JSON.stringify(rxV61)}`
    );

    // 61f: extractDmPageInfo keeps hasMore:true for after/end_cursor older-message queries even when has_previous_page:false
    for (const fn of ['BarcelonaMessageListContainerQuery', 'BarcelonaMessageListPaginationQuery']) {
      const piBatch61 = tco.RelayParser.normalizeDmPayload({
        data: {
          fetch__SlideThread: {
            id: 'SYN_TID_PI',
            messages: {
              edges: [{
                node: {
                  as_micg_interface: {
                    message_id: 'SYN_MID_PI_1',
                    timestamp_ms: '1732000300000',
                    text: 'syn old msg'
                  }
                }
              }],
              page_info: {
                has_previous_page: false,
                has_next_page: true,
                start_cursor: 'SYN_DM_START_1',
                end_cursor: 'SYN_DM_OLD_1'
              }
            }
          }
        }
      }, { friendlyName: fn, variables: { id: 'SYN_TID_PI', after: null } }, { activeThreadId: 'SYN_TID_PI' });
      const pi61 = piBatch61.collections.dmPageInfoByThreadId.SYN_TID_PI;
      assert(
        pi61?.endCursor === 'SYN_DM_OLD_1' && pi61?.hasMore === true,
        `61f ${fn} must keep endCursor & hasMore:true when has_next_page:true & has_previous_page:false, got ${JSON.stringify(pi61)}`
      );
    }
  }

  // 62. Follow/unfollow GraphQL, DM remove reaction GraphQL, and DM emoji reaction UI (synthetic fixtures only)
  {
    casesRun++;
    const mkGqlResp62 = (payload) => mkSyncThenable({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/graphql',
      text: () => mkSyncThenable(JSON.stringify(payload))
    });
    const mkVm62 = (pathname = '/') => {
      const calls = [];
      let handler = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        URL,
        URLSearchParams,
        RegExp,
        JSON,
        Map,
        Set,
        WeakMap,
        WeakSet,
        Date,
        Math,
        BigInt,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Error,
        TypeError,
        Promise: { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)), reject: (e) => mkSyncThenable(e, true) },
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: (fn) => fn(),
        scrollBy: () => {},
        scrollTo: () => {},
        location: { href: `https://www.threads.com${pathname}`, origin: 'https://www.threads.com', protocol: 'https:', pathname },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        window: null,
        self: null,
        globalThis: null,
        fetch: (url, init) => {
          calls.push({ url, init });
          return handler(url, init);
        },
        document: {
          body: { contains: () => true, scrollHeight: 4000 },
          documentElement: { scrollHeight: 4000 },
          cookie: 'csrftoken=syn_csrf_62',
          querySelector: () => null,
          querySelectorAll: (sel) => {
            if (String(sel).includes('script')) {
              return [{ textContent: '["LSD",[],{"token":"syn_lsd_62"}] ["DTSGInitialData",[],{"token":"syn_dtsg_62"}]' }];
            }
            return [];
          },
          addEventListener() {},
          removeEventListener() {}
        }
      };
      sb.window = sb;
      sb.self = sb;
      sb.globalThis = sb;
      const ctx = vm.createContext(sb);
      for (const rel of [
        'app/config.js',
        'app/core/relay-client.js',
        'app/schema.js',
        'app/extractors/relay-parser.js',
        'app/core/store.js',
        'app/extractors/dom-utils.js',
        'app/extractors/feed-adapter.js',
        'app/extractors/dm-adapter.js'
      ]) {
        new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
      }
      const vmTco = sb.window.TCO;
      const vmStore = new vmTco.Store(vmTco.DEFAULT_CONFIG);
      return { vmTco, vmStore, calls, setHandler: (fn) => { handler = fn; } };
    };
    const pvKeysOf62 = (vars) => Object.keys(vars || {}).filter((k) => k.startsWith('__relay_internal__pv__'));

    // 62a: FeedAdapter.toggleFollowUser (follow / unfollow / invalid uid / dynamic cache)
    const fw62 = mkVm62('/');
    let badUidRes62 = null;
    let emptyUidRes62 = null;
    fw62.vmTco.FeedAdapter.toggleFollowUser('not_numeric', true).then((r) => { badUidRes62 = r; });
    fw62.vmTco.FeedAdapter.toggleFollowUser('', false).then((r) => { emptyUidRes62 = r; });
    assert(
      badUidRes62?.ok === false && badUidRes62?.reason === 'missing_id' &&
      emptyUidRes62?.ok === false && emptyUidRes62?.reason === 'missing_id' &&
      fw62.calls.length === 0,
      `62a invalid targetUserId must return missing_id without fetching, got ${JSON.stringify({ badUidRes62, emptyUidRes62 })}`
    );

    fw62.setHandler(() => mkGqlResp62({
      data: { data: { user: { id: '990000111', follower_count: 1234, friendship_status: { following: true } } } }
    }));
    let followRes62 = null;
    fw62.vmTco.FeedAdapter.toggleFollowUser('990000111', true, {
      mediaIdAttribution: '880000111',
      containerModule: 'ig_text_feed_profile',
      rankingInfoToken: 'syn_rank_tok_62'
    }).then((r) => { followRes62 = r; });
    const fP62 = new URLSearchParams(fw62.calls[0]?.init?.body || '');
    const fV62 = JSON.parse(fP62.get('variables') || '{}');
    assert(
      fP62.get('doc_id') === '29191664367151041' &&
      fP62.get('fb_api_req_friendly_name') === 'useTHFollowMutationFollowMutation' &&
      fV62.target_user_id === '990000111' &&
      fV62.media_id_attribution === '880000111' &&
      fV62.container_module === 'ig_text_feed_profile' &&
      fV62.ranking_info_token === 'syn_rank_tok_62' &&
      fV62.canonical_supp_nav_chain_with_topic_tag_media_id === null &&
      pvKeysOf62(fV62).length === 0 &&
      followRes62?.ok === true && followRes62?.following === true && followRes62?.followerCount === 1234 && followRes62?.via === 'graphql',
      `62a follow mismatch: doc=${fP62.get('doc_id')} vars=${JSON.stringify(fV62)} res=${JSON.stringify(followRes62)}`
    );

    fw62.calls.length = 0;
    fw62.setHandler(() => mkGqlResp62({
      data: { data: { user: { id: '990000111', follower_count: 1233, friendship_status: { following: false } } } }
    }));
    let unfollowRes62 = null;
    fw62.vmTco.FeedAdapter.toggleFollowUser('990000111', false).then((r) => { unfollowRes62 = r; });
    const uP62 = new URLSearchParams(fw62.calls[0]?.init?.body || '');
    const uV62 = JSON.parse(uP62.get('variables') || '{}');
    assert(
      uP62.get('doc_id') === '29317651704572539' &&
      uP62.get('fb_api_req_friendly_name') === 'useTHFollowMutationUnfollowMutation' &&
      uV62.target_user_id === '990000111' &&
      !Object.prototype.hasOwnProperty.call(uV62, 'canonical_supp_nav_chain_with_topic_tag_media_id') &&
      pvKeysOf62(uV62).length === 0 &&
      unfollowRes62?.ok === true && unfollowRes62?.following === false && unfollowRes62?.followerCount === 1233 && unfollowRes62?.via === 'graphql',
      `62a unfollow mismatch: doc=${uP62.get('doc_id')} vars=${JSON.stringify(uV62)} res=${JSON.stringify(unfollowRes62)}`
    );

    fw62.vmTco.FeedAdapter.handleRelayTapMessage({
      meta: { ok: true, friendlyName: 'useTHFollowMutationFollowMutation', docId: '29191664999999999', variables: { container_module: 'ig_text_feed_timeline' } },
      payload: { data: {} }
    });
    assert(
      fw62.vmTco.FeedAdapter._inspectRelaySessionCache().followQuery?.docId === '29191664999999999' &&
      fw62.vmTco.FeedAdapter._inspectRelaySessionCache().followQuery?.containerModule === 'ig_text_feed_timeline',
      '62a updateRelaySessionCache must learn followQuery docId & containerModule'
    );

    // 62b: DmAdapter.removeDmMessageReactionViaGraphql (docId 39784047317877706, 0 PV flags, opt-* guard, cache isolation)
    const rm62 = mkVm62('/messages/t/SYN_TID_62');
    const learnedRm62 = rm62.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'WmiSlideRemoveReactionMutation',
      docId: '39784047317877706',
      variables: { message_id: 'SYN_MID_62' }
    }, { data: { slide_remove_reaction: {} } });
    assert(
      learnedRm62 === false &&
      rm62.vmTco.DmAdapter._inspectPaginationCache().olderMessagesQuery === null &&
      rm62.vmTco.DmAdapter._inspectPaginationCache().removeReactionMutation?.docId === '39784047317877706',
      '62b learnDmQueryFromMeta must cache removeReactionMutation and return false'
    );
    let rmOptRes62 = null;
    let rmEmptyRes62 = null;
    rm62.vmTco.DmAdapter.removeDmMessageReactionViaGraphql('opt-123').then((r) => { rmOptRes62 = r; });
    rm62.vmTco.DmAdapter.removeDmMessageReactionViaGraphql('').then((r) => { rmEmptyRes62 = r; });
    rm62.calls.length = 0;
    rm62.setHandler(() => mkGqlResp62({
      data: { slide_remove_reaction: { as_micg_interface: { msg_reactions: [] } } }
    }));
    let rmRes62 = null;
    rm62.vmTco.DmAdapter.removeDmMessageReactionViaGraphql('SYN_MID_62').then((r) => { rmRes62 = r; });
    const rmP62 = new URLSearchParams(rm62.calls[0]?.init?.body || '');
    const rmV62 = JSON.parse(rmP62.get('variables') || '{}');
    assert(
      rmOptRes62?.ok === false && rmOptRes62?.reason === 'missing_id' &&
      rmEmptyRes62?.ok === false && rmEmptyRes62?.reason === 'missing_id' &&
      rmP62.get('doc_id') === '39784047317877706' &&
      rmP62.get('fb_api_req_friendly_name') === 'WmiSlideRemoveReactionMutation' &&
      rmV62.message_id === 'SYN_MID_62' &&
      Boolean(rmV62.offline_threading_id) &&
      pvKeysOf62(rmV62).length === 0 &&
      rmRes62?.ok === true && Array.isArray(rmRes62?.reactions) && rmRes62.reactions.length === 0,
      `62b removeDmMessageReactionViaGraphql mismatch: opt=${JSON.stringify(rmOptRes62)} res=${JSON.stringify(rmRes62)} vars=${JSON.stringify(rmV62)}`
    );

    // 62c: dm-view.js reaction picker toggle, set/remove switching, pill remove & failure rollback
    const origSetRx62 = tco.DmAdapter.setDmMessageReactionViaGraphql;
    const origRmRx62 = tco.DmAdapter.removeDmMessageReactionViaGraphql;
    const origPatch62 = tco.Dom.patchKeyedChildren;
    const rxCalls62 = [];
    const rxToasts62 = [];
    const rxBlocks62 = [];
    tco.Dom.patchKeyedChildren = (_el, items) => { rxBlocks62.length = 0; rxBlocks62.push(...(items || [])); };
    try {
      const uiStore62 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, displayName: 'Syn Me' });
      const seedMsg62 = tco.Schema.createDmMessageRecord({
        id: 'SYN_UI_MID_62',
        kind: 'message',
        isSelf: false,
        text: 'hello syn ui',
        timestamp: 1732500000000,
        reactions: []
      });
      uiStore62.upsertDmData({
        threads: [tco.Schema.createDmThreadRecord({ id: 'SYN_UI_TID_62', name: 'Syn Peer', lastActivityAt: 1732500000000 })],
        messagesByThreadId: { SYN_UI_TID_62: [seedMsg62] },
        activeThreadId: 'SYN_UI_TID_62'
      });
      const dummyList62 = { innerHTML: '', children: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; } };
      const readingPane62 = {
        innerHTML: '',
        classList: { add() {}, remove() {}, contains() { return false; } },
        querySelector(sel) { return sel === '.tco-dm-list' ? dummyList62 : null; },
        querySelectorAll() { return []; }
      };
      const uiCtx62 = {
        store: uiStore62,
        root: { querySelector: (sel) => (sel === '#tco-reading' ? readingPane62 : null), querySelectorAll: () => [] },
        toast: (msg) => rxToasts62.push(msg),
        render: (parts) => {
          if (Array.isArray(parts) && parts.includes('reading')) {
            tco.DmView.module.renderReading(uiCtx62, readingPane62);
          }
        },
        videoMirror: { stop() {}, isActive() { return false; } }
      };
      tco.DmView.resetReadingCache();
      tco.DmView.module.actions['dm-react-toggle'](uiCtx62, { dataset: { mid: 'SYN_UI_MID_62' } });
      const openHtml62 = rxBlocks62.map((b) => b.html).join('\n');
      assert(
        tco.DmView._getReactionPickerMid() === 'SYN_UI_MID_62' &&
        openHtml62.includes('tco-dm-react-picker') &&
        ['❤️', '😂', '😮', '😢', '🙏', '👍'].every((em) => openHtml62.includes(`data-emoji="${em}"`)),
        '62c dm-react-toggle must render floating picker with 6 quick emojis'
      );
      tco.DmView.module.actions['dm-react-toggle'](uiCtx62, { dataset: { mid: 'SYN_UI_MID_62' } });
      const closedHtml62 = rxBlocks62.map((b) => b.html).join('\n');
      assert(
        tco.DmView._getReactionPickerMid() === '' && !closedHtml62.includes('tco-dm-react-picker'),
        '62c second dm-react-toggle must close picker'
      );

      // Set reaction (optimistic + API ok)
      tco.DmAdapter.setDmMessageReactionViaGraphql = (mid, emoji) => {
        rxCalls62.push({ op: 'set', mid, emoji });
        return mkSyncThenable({ ok: true, messageId: mid, reaction: emoji, reactions: [{ emoji, count: 1, senderNames: ['Syn Me'], viewerReacted: true }] });
      };
      tco.DmAdapter.removeDmMessageReactionViaGraphql = (mid) => {
        rxCalls62.push({ op: 'remove', mid });
        return mkSyncThenable({ ok: true, messageId: mid, reactions: [] });
      };
      tco.DmView.toggleDmReaction(uiCtx62, 'SYN_UI_MID_62', '❤️');
      assert(
        rxCalls62.length === 1 && rxCalls62[0].op === 'set' && rxCalls62[0].emoji === '❤️' &&
        uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions.some((r) => r.emoji === '❤️' && r.viewerReacted),
        `62c set reaction failed: calls=${JSON.stringify(rxCalls62)} rx=${JSON.stringify(uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions)}`
      );

      // Same emoji via pill click removes reaction
      tco.DmView.module.actions['dm-react-pill'](uiCtx62, { dataset: { mid: 'SYN_UI_MID_62', emoji: '❤️' } });
      assert(
        rxCalls62.length === 2 && rxCalls62[1].op === 'remove' &&
        uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions.length === 0,
        `62c pill remove failed: calls=${JSON.stringify(rxCalls62)} rx=${JSON.stringify(uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions)}`
      );

      // Failure rollback + I18N toast
      tco.DmAdapter.setDmMessageReactionViaGraphql = (mid, emoji) => {
        rxCalls62.push({ op: 'set-fail', mid, emoji });
        return mkSyncThenable({ ok: false, reason: 'graphql_error' });
      };
      tco.DmView.toggleDmReaction(uiCtx62, 'SYN_UI_MID_62', '👍');
      assert(
        uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions.length === 0 &&
        rxToasts62.includes(uiStore62.t().dm.reactFail),
        `62c failure must roll back reactions and show reactFail toast, got rx=${JSON.stringify(uiStore62.entities.dmMessages.SYN_UI_MID_62.reactions)} toasts=${JSON.stringify(rxToasts62)}`
      );
    } finally {
      tco.DmAdapter.setDmMessageReactionViaGraphql = origSetRx62;
      tco.DmAdapter.removeDmMessageReactionViaGraphql = origRmRx62;
      tco.Dom.patchKeyedChildren = origPatch62;
    }
  }

  // 63. DM inline header actions, double-click heart reaction toggle, and right-click context menu (synthetic fixtures only)
  {
    casesRun++;
    const origSetRx63 = tco.DmAdapter.setDmMessageReactionViaGraphql;
    const origRmRx63 = tco.DmAdapter.removeDmMessageReactionViaGraphql;
    const origPatch63 = tco.Dom.patchKeyedChildren;
    const origWin63 = sandbox.window;
    const origDocCreate63 = sandbox.document.createElement;
    const origNav63 = sandbox.navigator;
    const rxCalls63 = [];
    const toasts63 = [];
    const copied63 = [];
    const blocks63 = [];
    tco.Dom.patchKeyedChildren = (_el, items) => { blocks63.length = 0; blocks63.push(...(items || [])); };
    try {
      const store63 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true, uiLang: 'en', displayName: 'Syn Me' });
      const msgSelf63 = tco.Schema.createDmMessageRecord({ id: 'SYN_M_SELF_63', isSelf: true, text: 'Syn self text', timestamp: 1732600001000, reactions: [] });
      const msgOther63 = tco.Schema.createDmMessageRecord({ id: 'SYN_M_OTHER_63', isSelf: false, text: 'Syn other text', timestamp: 1732600002000, reactions: [] });
      store63.upsertDmData({
        threads: [tco.Schema.createDmThreadRecord({ id: 'SYN_T_63', name: 'Syn Peer', lastActivityAt: 1732600002000 })],
        messagesByThreadId: { SYN_T_63: [msgSelf63, msgOther63] },
        activeThreadId: 'SYN_T_63'
      });
      const appendedNodes63 = [];
      const dummyList63 = { innerHTML: '', children: [], appendChild() {}, insertBefore() {}, querySelectorAll() { return []; }, addEventListener() {} };
      const pane63 = {
        innerHTML: '',
        classList: { add() {}, remove() {}, contains() { return false; } },
        querySelector(sel) { return sel === '.tco-dm-list' ? dummyList63 : null; },
        querySelectorAll() { return []; }
      };
      const hostRoot63 = {
        querySelector: (sel) => (sel === '#tco-reading' ? pane63 : null),
        querySelectorAll: () => [],
        appendChild(n) { appendedNodes63.push(n); return n; }
      };
      const ctx63 = {
        store: store63,
        root: hostRoot63,
        toast: (m) => toasts63.push(m),
        render: (parts) => { if (Array.isArray(parts) && parts.includes('reading')) tco.DmView.module.renderReading(ctx63, pane63); },
        videoMirror: { stop() {}, isActive() { return false; } }
      };

      // 63a: Below-bubble right-aligned actions inside .tco-dm-msg-wrap
      tco.DmView.resetReadingCache();
      tco.DmView.module.renderReading(ctx63, pane63);
      const selfHtml63 = blocks63.find((b) => b.key === 'msg:SYN_M_SELF_63')?.html || '';
      const otherHtml63 = blocks63.find((b) => b.key === 'msg:SYN_M_OTHER_63')?.html || '';
      const selfHead63 = selfHtml63.match(/<div class="tco-dm-msg-head">([\s\S]*?)<\/div>/)?.[1] || '';
      const otherHead63 = otherHtml63.match(/<div class="tco-dm-msg-head">([\s\S]*?)<\/div>/)?.[1] || '';
      const css63 = fs.readFileSync(path.join(EXTENSION_DIR, 'app/styles.css'), 'utf8');
      assert(
        selfHtml63.includes('tco-dm-msg-wrap') &&
        otherHtml63.includes('tco-dm-msg-wrap') &&
        !selfHead63.includes('tco-dm-msg-actions') &&
        !otherHead63.includes('tco-dm-msg-actions') &&
        selfHtml63.indexOf('tco-dm-msg-actions') > selfHtml63.indexOf('class="tco-dm-msg ') &&
        otherHtml63.indexOf('tco-dm-msg-actions') > otherHtml63.indexOf('class="tco-dm-msg ') &&
        css63.includes('min-width: 26px;') &&
        css63.includes('justify-content: flex-end;') &&
        css63.includes('.tco-dm-ctx-menu'),
        '63a actions must sit below bubble right-aligned inside .tco-dm-msg-wrap with hitbox & ctx menu CSS'
      );

      // 63b: Double-click toggles ❤️ reaction and ignores interactive elements
      tco.DmAdapter.setDmMessageReactionViaGraphql = (mid, emoji) => {
        rxCalls63.push({ op: 'set', mid, emoji });
        return mkSyncThenable({ ok: true, messageId: mid, reaction: emoji, reactions: [{ emoji, count: 1, senderNames: ['Syn Me'], viewerReacted: true }] });
      };
      tco.DmAdapter.removeDmMessageReactionViaGraphql = (mid) => {
        rxCalls63.push({ op: 'remove', mid });
        return mkSyncThenable({ ok: true, messageId: mid, reactions: [] });
      };
      const mkBubbleEl63 = (mid) => ({
        dataset: { mid },
        classList: { contains: () => false }
      });
      const ignoredRes63 = tco.DmView._handleDmMsgDblclick(ctx63, {
        target: { closest: (sel) => (sel.includes('button') ? {} : mkBubbleEl63('SYN_M_OTHER_63')) }
      });
      assert(ignoredRes63 === null && rxCalls63.length === 0, '63b dblclick on interactive/media child must be ignored');

      tco.DmView._handleDmMsgDblclick(ctx63, {
        target: { closest: (sel) => (sel.includes('tco-dm-msg[data-mid]') ? mkBubbleEl63('SYN_M_OTHER_63') : null) }
      });
      assert(
        rxCalls63.length === 1 && rxCalls63[0].op === 'set' && rxCalls63[0].emoji === '❤️' &&
        store63.entities.dmMessages.SYN_M_OTHER_63.reactions.some((r) => r.emoji === '❤️' && r.viewerReacted),
        `63b first dblclick must set heart, got ${JSON.stringify(rxCalls63)}`
      );
      tco.DmView._handleDmMsgDblclick(ctx63, {
        target: { closest: (sel) => (sel.includes('tco-dm-msg[data-mid]') ? mkBubbleEl63('SYN_M_OTHER_63') : null) }
      });
      assert(
        rxCalls63.length === 2 && rxCalls63[1].op === 'remove' &&
        store63.entities.dmMessages.SYN_M_OTHER_63.reactions.length === 0,
        `63b second dblclick must remove heart, got ${JSON.stringify(rxCalls63)}`
      );

      // 63c: Context menu (self vs other, text selection passthrough, viewport clamp, single popover, Esc, copy)
      const selfCtxHtml63 = tco.DmView._buildDmContextMenuHtml(ctx63, msgSelf63);
      const otherCtxHtml63 = tco.DmView._buildDmContextMenuHtml(ctx63, msgOther63);
      assert(
        ['❤️', '😂', '😮', '😢', '🙏', '👍'].every((em) => selfCtxHtml63.includes(`data-emoji="${em}"`)) &&
        selfCtxHtml63.includes('dm-ctx-reply') &&
        selfCtxHtml63.includes('dm-ctx-copy') &&
        selfCtxHtml63.includes('dm-ctx-unsend') &&
        otherCtxHtml63.includes('dm-ctx-reply') &&
        otherCtxHtml63.includes('dm-ctx-copy') &&
        !otherCtxHtml63.includes('dm-ctx-unsend'),
        '63c context menu items mismatch between self and other messages'
      );

      // Text selection passthrough
      sandbox.window = { ...origWin63, innerWidth: 800, innerHeight: 600, getSelection: () => ({ toString: () => 'selected text', removeAllRanges() {} }) };
      let prevented63 = false;
      const skippedSel63 = tco.DmView._handleDmMsgContextMenu(ctx63, {
        clientX: 790,
        clientY: 590,
        preventDefault() { prevented63 = true; },
        stopPropagation() {},
        target: { closest: (sel) => (sel.includes('tco-dm-msg[data-mid]') ? mkBubbleEl63('SYN_M_SELF_63') : null) }
      });
      assert(skippedSel63 === null && !prevented63, '63c contextmenu with active text selection must pass through');

      // Open context menu near bottom-right corner -> clamped & closes emoji picker
      sandbox.window = { ...origWin63, innerWidth: 800, innerHeight: 600, getSelection: () => ({ toString: () => '', removeAllRanges() {} }) };
      sandbox.document.createElement = () => ({
        className: '',
        innerHTML: '',
        dataset: {},
        style: {},
        setAttribute() {},
        remove() {},
        getBoundingClientRect: () => ({ width: 220, height: 180 })
      });
      tco.DmView.module.actions['dm-react-toggle'](ctx63, { dataset: { mid: 'SYN_M_SELF_63' } });
      assert(tco.DmView._getReactionPickerMid() === 'SYN_M_SELF_63', '63c picker should open before contextmenu');
      const openedMenu63 = tco.DmView._handleDmMsgContextMenu(ctx63, {
        clientX: 790,
        clientY: 590,
        preventDefault() { prevented63 = true; },
        stopPropagation() {},
        target: { closest: (sel) => (sel.includes('tco-dm-msg[data-mid]') ? mkBubbleEl63('SYN_M_SELF_63') : null) }
      });
      assert(
        prevented63 &&
        openedMenu63 &&
        tco.DmView._getReactionPickerMid() === '' &&
        tco.DmView._getContextMenuState().open === true &&
        parseInt(openedMenu63.style.left, 10) <= 800 - 220 - 8 &&
        parseInt(openedMenu63.style.top, 10) <= 600 - 180 - 8,
        `63c contextmenu clamp/single-popover failed: left=${openedMenu63?.style?.left} top=${openedMenu63?.style?.top}`
      );

      // Escape closes context menu
      const escHandled63 = tco.DmView.module.onKeydown({ key: 'Escape', preventDefault() {} }, ctx63);
      assert(escHandled63 === true && tco.DmView._getContextMenuState().open === false, '63c Escape must close context menu');

      // Copy text action writes to clipboard & toasts
      sandbox.navigator = { clipboard: { writeText: (t) => { copied63.push(t); return mkSyncThenable(undefined); } } };
      tco.DmView.module.actions['dm-ctx-copy'](ctx63, { dataset: { mid: 'SYN_M_SELF_63' } });
      assert(
        copied63[0] === 'Syn self text' && toasts63.includes(store63.t().dm.copied),
        `63c dm-ctx-copy failed: copied=${JSON.stringify(copied63)} toasts=${JSON.stringify(toasts63)}`
      );
    } finally {
      tco.DmAdapter.setDmMessageReactionViaGraphql = origSetRx63;
      tco.DmAdapter.removeDmMessageReactionViaGraphql = origRmRx63;
      tco.Dom.patchKeyedChildren = origPatch63;
      sandbox.window = origWin63;
      sandbox.document.createElement = origDocCreate63;
      sandbox.navigator = origNav63;
      tco.DmView._closeDmContextMenu();
      tco.DmView.resetReadingCache();
    }
  }

  // 64. Native REST text post/reply (POST /api/v1/media/configure_text_only_post/) — synthetic fixtures only
  {
    casesRun++;
    const mkRestVm64 = () => {
      const calls = [];
      let handler = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        URL,
        URLSearchParams,
        RegExp,
        JSON,
        Map,
        Set,
        WeakMap,
        WeakSet,
        Date,
        Math,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Error,
        TypeError,
        Promise: { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)), reject: (e) => mkSyncThenable(e, true) },
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: (fn) => fn(),
        location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        window: null,
        self: null,
        globalThis: null,
        fetch: (url, init) => {
          calls.push({ url, init });
          return handler(url, init);
        },
        document: {
          body: { contains: () => true },
          cookie: 'csrftoken=syn_csrf_64',
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener() {},
          removeEventListener() {}
        }
      };
      sb.window = sb;
      sb.self = sb;
      sb.globalThis = sb;
      const ctx = vm.createContext(sb);
      for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js']) {
        new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
      }
      return { vmTco: sb.window.TCO, calls, setHandler: (fn) => { handler = fn; } };
    };

    const rest64 = mkRestVm64();
    const uuidRe64 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    // 64a: New text post with emoji
    rest64.setHandler(() => mkSyncThenable({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: () => mkSyncThenable(JSON.stringify({ status: 'ok', media: { id: 'syn_m_1', pk: '9900001', permalink: 'https://www.threads.com/@syn/post/SYN1' } }))
    }));
    let newPostRes64 = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'hello syn 🚀' }).then((r) => { newPostRes64 = r; });
    const npCall64 = rest64.calls[0];
    const npParams64 = new URLSearchParams(npCall64?.init?.body || '');
    const npInfo64 = JSON.parse(npParams64.get('text_post_app_info') || '{}');
    assert(
      npCall64?.url === 'https://www.threads.com/api/v1/media/configure_text_only_post/' &&
      npCall64?.init?.method === 'POST' &&
      npCall64?.init?.headers?.['X-IG-App-ID'] === '238260118697367' &&
      npCall64?.init?.headers?.['X-CSRFToken'] === 'syn_csrf_64' &&
      npParams64.get('caption') === 'hello syn 🚀' &&
      npParams64.get('container_module') === 'ig_text_feed_timeline' &&
      npParams64.get('barcelona_source_reply_id') === '' &&
      npParams64.get('audience') === 'default' &&
      npParams64.get('publish_mode') === 'text_post' &&
      npParams64.get('creator_geo_gating_info') === '{"whitelist_country_codes":[]}' &&
      npParams64.get('is_upload_type_override_allowed') === '1' &&
      npParams64.get('music_failures_supported') === '1' &&
      npParams64.get('should_include_permalink') === 'true' &&
      /^\d+$/.test(npParams64.get('upload_id') || '') &&
      npInfo64.entry_point === 'top_of_feed' &&
      !Object.prototype.hasOwnProperty.call(npInfo64, 'reply_id') &&
      uuidRe64.test(npInfo64.composer_session_id || '') &&
      uuidRe64.test(npInfo64.self_thread_context_id || '') &&
      newPostRes64?.ok === true && newPostRes64?.via === 'rest' && newPostRes64?.media?.id === 'syn_m_1',
      `64a new text post REST mismatch: url=${npCall64?.url} module=${npParams64.get('container_module')} info=${JSON.stringify(npInfo64)} res=${JSON.stringify(newPostRes64)}`
    );

    // 64b: Reply with numeric replyToPk
    rest64.calls.length = 0;
    let replyRes64 = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'ok syn', replyToPk: '1234567890123456789' }).then((r) => { replyRes64 = r; });
    const rpParams64 = new URLSearchParams(rest64.calls[0]?.init?.body || '');
    const rpInfo64 = JSON.parse(rpParams64.get('text_post_app_info') || '{}');
    assert(
      rpParams64.get('container_module') === 'ig_text_post_permalink' &&
      rpParams64.get('barcelona_source_reply_id') === '' &&
      rpInfo64.entry_point === 'create_reply' &&
      rpInfo64.reply_id === '1234567890123456789' &&
      replyRes64?.ok === true && replyRes64?.via === 'rest',
      `64b reply REST mismatch: module=${rpParams64.get('container_module')} srcReply=${rpParams64.get('barcelona_source_reply_id')} info=${JSON.stringify(rpInfo64)}`
    );

    // 64c: Validation (non-numeric replyToPk -> missing_id; empty -> empty)
    rest64.calls.length = 0;
    let badReplyRes64 = null;
    let emptyRes64 = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'hi', replyToPk: 'abc_non_numeric' }).then((r) => { badReplyRes64 = r; });
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: '   ' }).then((r) => { emptyRes64 = r; });
    assert(
      badReplyRes64?.ok === false && badReplyRes64?.reason === 'missing_id' &&
      emptyRes64?.ok === false && emptyRes64?.reason === 'empty' &&
      rest64.calls.length === 0,
      `64c validation mismatch: bad=${JSON.stringify(badReplyRes64)} empty=${JSON.stringify(emptyRes64)} calls=${rest64.calls.length}`
    );

    // 64d: Error mapping (401 -> session_expired, status:fail -> api_error, throw -> network_error)
    rest64.setHandler(() => mkSyncThenable({ ok: false, status: 401, url: 'https://www.threads.com/api/v1/media/configure_text_only_post/', text: () => mkSyncThenable('') }));
    let e401 = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'test' }).then((r) => { e401 = r; });
    rest64.setHandler(() => mkSyncThenable({ ok: true, status: 200, url: 'https://www.threads.com/api/v1/media/configure_text_only_post/', text: () => mkSyncThenable(JSON.stringify({ status: 'fail' })) }));
    let eFail = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'test' }).then((r) => { eFail = r; });
    rest64.setHandler(() => mkSyncThenable(new Error('net down'), true));
    let eNet = null;
    rest64.vmTco.FeedAdapter.publishTextPostViaRest({ text: 'test' }).then((r) => { eNet = r; });
    assert(
      e401?.ok === false && e401?.reason === 'session_expired' &&
      eFail?.ok === false && eFail?.reason === 'api_error' &&
      eNet?.ok === false && eNet?.reason === 'network_error',
      `64d error mapping mismatch: e401=${JSON.stringify(e401)} eFail=${JSON.stringify(eFail)} eNet=${JSON.stringify(eNet)}`
    );
  }

  // 65. Native DM mailbox/container GraphQL reads & sidebar toggleFollowUser wiring (synthetic fixtures only)
  {
    casesRun++;
    const mkDmReadVm65 = (pathname = '/messages') => {
      const calls = [];
      let handler = () => mkSyncThenable({ ok: false, status: 500, url: '', text: () => mkSyncThenable('') });
      const sb = {
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        URL,
        URLSearchParams,
        RegExp,
        JSON,
        Map,
        Set,
        WeakMap,
        WeakSet,
        Date,
        Math,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Error,
        TypeError,
        BigInt,
        Promise: { resolve: (v) => (v && typeof v.then === 'function' ? v : mkSyncThenable(v)), reject: (e) => mkSyncThenable(e, true) },
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: (fn) => fn(),
        location: { href: `https://www.threads.com${pathname}`, origin: 'https://www.threads.com', protocol: 'https:', pathname },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        window: null,
        self: null,
        globalThis: null,
        fetch: (url, init) => {
          calls.push({ url, init });
          return handler(url, init);
        },
        document: {
          body: { contains: () => true },
          cookie: 'csrftoken=syn_csrf_65',
          visibilityState: 'visible',
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener() {},
          removeEventListener() {}
        }
      };
      sb.window = sb;
      sb.self = sb;
      sb.globalThis = sb;
      const ctx = vm.createContext(sb);
      for (const rel of ['app/config.js', 'app/core/relay-client.js', 'app/schema.js', 'app/extractors/relay-parser.js', 'app/core/store.js', 'app/extractors/dom-utils.js', 'app/extractors/dm-adapter.js']) {
        new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
      }
      sb.window.TCO.RelayClient.setTokens({ lsd: 'SYN_LSD_65', fbDtsg: 'SYN_DTSG_65' });
      const vmStore = new sb.window.TCO.Store(sb.window.TCO.DEFAULT_CONFIG);
      return { vmTco: sb.window.TCO, vmStore, calls, setHandler: (fn) => { handler = fn; } };
    };
    const pvKeysOf65 = (obj) => Object.keys(obj || {}).filter((k) => k.startsWith('__relay_internal__pv__'));
    const uuidRe65 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const mkGql65 = (obj) => mkSyncThenable({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/graphql',
      text: () => mkSyncThenable('for (;;);\n' + JSON.stringify(obj))
    });

    // 65a: fetchDmInbox -> 30199686439643339, fetchMoreDmInbox -> 29370363039281326, fallback & 401 guard
    const dm65 = mkDmReadVm65('/messages');
    const learnedMb65 = dm65.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'BarcelonaMessagesThreadListMailboxQuery',
      docId: '30199686439643339',
      variables: { folder: 'INBOX' }
    }, null);
    const learnedMbPage65 = dm65.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'BarcelonaMessagesThreadListPaginationQuery',
      docId: '29370363039281326',
      variables: { id: 'SYN_MB_65', after: 'SYN_MB_C0' }
    }, null);
    const learnedCont65 = dm65.vmTco.DmAdapter._learnDmQueryFromMeta({
      friendlyName: 'BarcelonaMessageListContainerQuery',
      docId: '30381779834772706',
      variables: { thread_fbid: 'SYN_TID_65' }
    }, null);
    const cache65 = dm65.vmTco.DmAdapter._inspectPaginationCache();
    assert(
      learnedMb65 === false && learnedMbPage65 === false && learnedCont65 === false &&
      cache65.olderMessagesQuery === null &&
      cache65.mailboxQuery?.docId === '30199686439643339' &&
      cache65.mailboxPageQuery?.docId === '29370363039281326' &&
      cache65.containerQuery?.docId === '30381779834772706',
      `65a learnDmQueryFromMeta caching mismatch: ${JSON.stringify(cache65)}`
    );

    dm65.setHandler(() => mkGql65({
      data: {
        get_slide_mailbox_for_iris_subscription: {
          id: 'SYN_MB_65',
          threads_by_folder: {
            edges: [{
              node: {
                __typename: 'SlideThread',
                id: 'SYN_TID_65_A',
                as_micg_interface: {
                  __isTHMessagingViewerThread: true,
                  id: 'SYN_TID_65_A',
                  thread_title: 'Syn Inbox A',
                  timestamp_ms: '1732100000000',
                  participants: { nodes: [] }
                }
              }
            }],
            page_info: { end_cursor: 'SYN_MB_CUR_1', has_next_page: true }
          }
        }
      }
    }));
    let inboxRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmInbox().then((r) => { inboxRes65 = r; });
    const mbParams65 = new URLSearchParams(dm65.calls[0]?.init?.body || '');
    const mbVars65 = JSON.parse(mbParams65.get('variables') || '{}');
    assert(
      mbParams65.get('doc_id') === '30199686439643339' &&
      mbParams65.get('fb_api_req_friendly_name') === 'BarcelonaMessagesThreadListMailboxQuery' &&
      mbVars65.folder === 'INBOX' &&
      mbVars65.is_unfiltered === true &&
      uuidRe65.test(mbVars65.device_id_for_iris_subscription || '') &&
      pvKeysOf65(mbVars65).length === 11 &&
      inboxRes65?.ok === true && inboxRes65?.via === 'graphql' &&
      inboxRes65?.mailboxId === 'SYN_MB_65' &&
      inboxRes65?.endCursor === 'SYN_MB_CUR_1' &&
      inboxRes65?.hasMore === true &&
      Boolean(dm65.vmStore.entities.dmThreads.SYN_TID_65_A),
      `65a fetchDmInbox mismatch: doc=${mbParams65.get('doc_id')} pv=${pvKeysOf65(mbVars65).length} res=${JSON.stringify(inboxRes65)}`
    );

    dm65.calls.length = 0;
    dm65.setHandler(() => mkGql65({
      data: {
        fetch__SlideMailbox: {
          id: 'SYN_MB_65',
          threads_by_folder: {
            edges: [{
              node: {
                __typename: 'SlideThread',
                id: 'SYN_TID_65_B',
                as_micg_interface: {
                  __isTHMessagingViewerThread: true,
                  id: 'SYN_TID_65_B',
                  thread_title: 'Syn Inbox B',
                  timestamp_ms: '1732090000000',
                  participants: { nodes: [] }
                }
              }
            }],
            page_info: { end_cursor: 'SYN_MB_CUR_2', has_next_page: false }
          }
        }
      }
    }));
    let moreInboxRes65 = null;
    dm65.vmTco.DmAdapter.fetchMoreDmInbox().then((r) => { moreInboxRes65 = r; });
    const mbpParams65 = new URLSearchParams(dm65.calls[0]?.init?.body || '');
    const mbpVars65 = JSON.parse(mbpParams65.get('variables') || '{}');
    assert(
      mbpParams65.get('doc_id') === '29370363039281326' &&
      mbpParams65.get('fb_api_req_friendly_name') === 'BarcelonaMessagesThreadListPaginationQuery' &&
      mbpVars65.after === 'SYN_MB_CUR_1' &&
      mbpVars65.before === null &&
      mbpVars65.first === 10 &&
      mbpVars65.folder === 'INBOX' &&
      mbpVars65.last === null &&
      mbpVars65.id === 'SYN_MB_65' &&
      pvKeysOf65(mbpVars65).length === 11 &&
      moreInboxRes65?.ok === true && moreInboxRes65?.via === 'graphql' &&
      moreInboxRes65?.endCursor === 'SYN_MB_CUR_2' &&
      moreInboxRes65?.hasMore === false &&
      Boolean(dm65.vmStore.entities.dmThreads.SYN_TID_65_B),
      `65a fetchMoreDmInbox mismatch: doc=${mbpParams65.get('doc_id')} vars=${JSON.stringify(mbpVars65)} res=${JSON.stringify(moreInboxRes65)}`
    );

    // HTTP 500 on GraphQL -> falls back to /messages HTML
    dm65.calls.length = 0;
    dm65.setHandler((url) => {
      if (String(url).includes('/api/graphql')) {
        return mkSyncThenable({ ok: false, status: 500, url, text: () => mkSyncThenable('') });
      }
      return mkSyncThenable({ ok: true, status: 200, url: 'https://www.threads.com/messages', text: () => mkSyncThenable('<html></html>') });
    });
    let fbInboxRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmInbox().then((r) => { fbInboxRes65 = r; });
    assert(
      dm65.calls.length === 2 &&
      String(dm65.calls[1].url).endsWith('/messages') &&
      fbInboxRes65?.ok === true && fbInboxRes65?.via === 'html',
      `65a fetchDmInbox HTML fallback mismatch: calls=${dm65.calls.map((c) => c.url).join(',')} res=${JSON.stringify(fbInboxRes65)}`
    );

    // HTTP 401 -> session_expired, NO HTML fallback
    dm65.calls.length = 0;
    dm65.setHandler(() => mkSyncThenable({ ok: false, status: 401, url: 'https://www.threads.com/api/graphql', text: () => mkSyncThenable('') }));
    let authInboxRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmInbox().then((r) => { authInboxRes65 = r; });
    assert(
      dm65.calls.length === 1 && authInboxRes65?.ok === false && authInboxRes65?.reason === 'session_expired',
      `65a fetchDmInbox 401 guard mismatch: calls=${dm65.calls.length} res=${JSON.stringify(authInboxRes65)}`
    );

    // 65b: fetchDmThreadMessages -> 30381779834772706, read_receipts, fallback & 401 guard
    dm65.calls.length = 0;
    dm65.setHandler(() => mkGql65({
      data: {
        get_slide_thread: {
          id: 'SYN_TID_65_A',
          read_receipts: [{ user_fbid: 'syn_u_1', timestamp_ms: '1732100001000' }],
          messages: {
            edges: [{
              node: {
                as_micg_interface: {
                  message_id: 'SYN_MSG_65_1',
                  timestamp_ms: '1732100001000',
                  text: 'hello syn container',
                  is_sent_by_viewer: false
                }
              }
            }],
            page_info: { end_cursor: 'SYN_MSG_CUR_1', has_next_page: true, has_previous_page: false }
          }
        }
      }
    }));
    let thRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmThreadMessages('SYN_TID_65_A').then((r) => { thRes65 = r; });
    const thParams65 = new URLSearchParams(dm65.calls[0]?.init?.body || '');
    const thVars65 = JSON.parse(thParams65.get('variables') || '{}');
    assert(
      thParams65.get('doc_id') === '30381779834772706' &&
      thParams65.get('fb_api_req_friendly_name') === 'BarcelonaMessageListContainerQuery' &&
      thVars65.thread_fbid === 'SYN_TID_65_A' &&
      pvKeysOf65(thVars65).length === 7 &&
      thRes65?.ok === true && thRes65?.via === 'graphql' &&
      thRes65?.messagesCount === 1 &&
      thRes65?.endCursor === 'SYN_MSG_CUR_1' &&
      thRes65?.hasMore === true &&
      Array.isArray(thRes65?.readReceipts) && thRes65.readReceipts.length === 1 &&
      dm65.vmStore.getDmPageInfo('SYN_TID_65_A')?.endCursor === 'SYN_MSG_CUR_1' &&
      dm65.vmStore.getDmPageInfo('SYN_TID_65_A')?.hasMore === true,
      `65b fetchDmThreadMessages mismatch: doc=${thParams65.get('doc_id')} pv=${pvKeysOf65(thVars65).length} res=${JSON.stringify(thRes65)}`
    );

    dm65.calls.length = 0;
    dm65.setHandler(() => mkSyncThenable({ ok: false, status: 401, url: 'https://www.threads.com/api/graphql', text: () => mkSyncThenable('') }));
    let authThRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmThreadMessages('SYN_TID_65_A').then((r) => { authThRes65 = r; });
    assert(
      dm65.calls.length === 1 && authThRes65?.ok === false && authThRes65?.reason === 'session_expired',
      `65b fetchDmThreadMessages 401 guard mismatch: calls=${dm65.calls.length} res=${JSON.stringify(authThRes65)}`
    );

    // 65c: fetchDmThreadMessages parses ALL edges (4 messages) and falls back to HTML when GraphQL returns errors with 0 messages
    dm65.calls.length = 0;
    dm65.setHandler(() => mkGql65({
      data: {
        get_slide_thread: {
          id: 'SYN_TID_65_4',
          messages: {
            edges: [1, 2, 3, 4].map((n) => ({
              node: {
                as_micg_interface: {
                  message_id: `SYN_MSG_65_E${n}`,
                  timestamp_ms: String(1732100000000 + n * 1000),
                  text: `edge msg ${n}`,
                  is_sent_by_viewer: n % 2 === 0
                }
              }
            })),
            page_info: { end_cursor: 'SYN_MSG_CUR_4', has_next_page: false, has_previous_page: false }
          }
        }
      }
    }));
    let th4Res65 = null;
    dm65.vmTco.DmAdapter.fetchDmThreadMessages('SYN_TID_65_4').then((r) => { th4Res65 = r; });
    assert(
      th4Res65?.ok === true && th4Res65?.via === 'graphql' &&
      th4Res65?.messagesCount === 4 &&
      (dm65.vmStore.getDmMessages('SYN_TID_65_4') || []).length === 4,
      `65c fetchDmThreadMessages must parse all 4 edges, got ${JSON.stringify(th4Res65)} len=${(dm65.vmStore.getDmMessages('SYN_TID_65_4') || []).length}`
    );

    dm65.calls.length = 0;
    dm65.setHandler((url) => {
      if (String(url).includes('/api/graphql')) {
        return mkGql65({ errors: [{ message: 'syn fail' }], data: { get_slide_thread: { id: 'SYN_TID_65_ERR' } } });
      }
      return mkSyncThenable({ ok: true, status: 200, url: 'https://www.threads.com/messages/t/SYN_TID_65_ERR/', text: () => mkSyncThenable('<html></html>') });
    });
    let thErrRes65 = null;
    dm65.vmTco.DmAdapter.fetchDmThreadMessages('SYN_TID_65_ERR').then((r) => { thErrRes65 = r; });
    assert(
      dm65.calls.length >= 2 &&
      String(dm65.calls[1].url).includes('/messages/t/SYN_TID_65_ERR/') &&
      thErrRes65?.ok === true && thErrRes65?.via === 'html',
      `65c GraphQL errors with 0 messages must fall back to HTML, calls=${dm65.calls.map((c) => c.url).join(',')} res=${JSON.stringify(thErrRes65)}`
    );

    // 65d: store.upsertDmData preserves fullName against handle-only update
    dm65.vmStore.upsertDmData({
      threads: [{ id: 'SYN_TID_NAME', name: 'Syn Display Name', partnerUsername: 'syn_handle', lastActivityAt: 1732100001000 }]
    });
    dm65.vmStore.upsertDmData({
      threads: [{ id: 'SYN_TID_NAME', name: 'syn_handle', partnerUsername: 'syn_handle', lastActivityAt: 1732100002000 }]
    });
    assert(
      dm65.vmStore.entities.dmThreads.SYN_TID_NAME?.name === 'Syn Display Name',
      `65d store must preserve fullName over handle-only name, got ${dm65.vmStore.entities.dmThreads.SYN_TID_NAME?.name}`
    );

    // 65e: dm-view.js unifies displayName in right header & bubble sender while keeping <handle@threads.mail>
    const origPatchDm65 = tco.Dom.patchKeyedChildren;
    try {
      const dmStore65 = new tco.Store({ ...tco.DEFAULT_CONFIG, enableBetaFeatures: true });
      dmStore65.upsertDmData({
        threads: [{ id: 'SYN_TID_VIEW', name: 'Syn Display Name', partnerUsername: 'syn_handle', lastActivityAt: 1732100001000 }],
        messagesByThreadId: {
          SYN_TID_VIEW: [{ id: 'SYN_M_V1', kind: 'message', isSelf: false, text: 'hello syn', timestamp: 1732100001000 }]
        }
      });
      dmStore65.dmActiveThreadId = 'SYN_TID_VIEW';
      dmStore65.dmChat = {
        threadId: 'SYN_TID_VIEW',
        partnerName: 'syn_handle',
        partnerUsername: 'syn_handle',
        canReply: true,
        messages: [{ id: 'SYN_M_V1', kind: 'message', isSelf: false, text: 'hello syn', timestamp: 1732100001000 }]
      };
      const items65 = new Map();
      tco.Dom.patchKeyedChildren = (_el, items) => {
        for (const it of items) items65.set(it.key, it.html);
      };
      const dmListEl65 = { addEventListener() {}, querySelectorAll() { return []; }, querySelector() { return null; } };
      const pane65 = {
        innerHTML: '',
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        addEventListener() {},
        querySelector(sel) { return sel === '.tco-dm-list' ? dmListEl65 : null; }
      };
      tco.DmView.resetReadingCache();
      tco.DmView.module.renderReading(
        { store: dmStore65, root: { querySelector: () => null }, videoMirror: { stop() {}, isActive() { return false; } }, render() {}, renderAll() {} },
        pane65
      );
      const otherHtml65 = items65.get('msg:SYN_M_V1') || '';
      assert(
        pane65.innerHTML.includes('Syn Display Name') &&
        pane65.innerHTML.includes('&lt;syn_handle@threads.mail&gt;') &&
        otherHtml65.includes('<span class="tco-dm-sender">Syn Display Name</span>'),
        `65e dm-view header/bubble displayName mismatch: header=${pane65.innerHTML.slice(0, 500)} bubble=${otherHtml65}`
      );
    } finally {
      tco.Dom.patchKeyedChildren = origPatchDm65;
      tco.DmView.resetReadingCache();
    }

  }

  return casesRun;
}

async function runAsyncFixtureTests() {
  let asyncCases = 0;
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  // 66. Async integration tests: cold-start loadOlderDm (30080395308231162) & createNewPost/replyToPost REST-first + fallback (synthetic fixtures only)
  const mkAsyncVm66 = (pathname, scripts) => {
    const calls = [];
    let domQueries = 0;
    let handler = async () => ({ ok: false, status: 500, url: '', text: async () => '' });
    const sb = {
      console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
      URL,
      URLSearchParams,
      RegExp,
      JSON,
      Map,
      Set,
      WeakMap,
      WeakSet,
      Date,
      Math,
      Object,
      Array,
      Number,
      String,
      Boolean,
      Error,
      TypeError,
      BigInt,
      Promise,
      setTimeout: (fn) => { setTimeout(fn, 0); return 0; },
      clearTimeout: () => {},
      requestAnimationFrame: (fn) => fn(),
      location: { href: `https://www.threads.com${pathname}`, origin: 'https://www.threads.com', protocol: 'https:', pathname },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      window: null,
      self: null,
      globalThis: null,
      fetch: (url, init) => {
        calls.push({ url: String(url), init });
        return handler(url, init);
      },
      document: {
        body: { contains: () => true },
        cookie: 'csrftoken=syn_csrf_66',
        visibilityState: 'visible',
        querySelector: (sel) => {
          if (!/jazoest|lsd|fb_dtsg/i.test(String(sel || ''))) domQueries++;
          return null;
        },
        querySelectorAll: (sel) => {
          if (!/script/i.test(String(sel || ''))) domQueries++;
          return [];
        },
        addEventListener() {},
        removeEventListener() {}
      }
    };
    sb.window = sb;
    sb.self = sb;
    sb.globalThis = sb;
    const ctx = vm.createContext(sb);
    for (const rel of scripts) {
      new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(ctx);
    }
    sb.window.TCO.RelayClient?.setTokens?.({ lsd: 'SYN_LSD_66', fbDtsg: 'SYN_DTSG_66' });
    const vmStore = new sb.window.TCO.Store(sb.window.TCO.DEFAULT_CONFIG);
    return {
      vmTco: sb.window.TCO,
      vmStore,
      calls,
      getDomQueries: () => domQueries,
      resetCounts: () => { calls.length = 0; domQueries = 0; },
      setHandler: (fn) => { handler = fn; }
    };
  };

  // 66a: loadOlderDm cold-start uses DEFAULT_DM_OLD_MESSAGES_QUERY (30080395308231162)
  asyncCases++;
  {
    const dm66 = mkAsyncVm66('/messages/t/SYN_TID_66', [
      'app/config.js', 'app/core/relay-client.js', 'app/schema.js',
      'app/extractors/relay-parser.js', 'app/core/store.js',
      'app/extractors/dom-utils.js', 'app/extractors/dm-adapter.js'
    ]);
    dm66.vmStore.upsertDmData({
      threads: [{ id: 'SYN_TID_66', name: 'Syn Old Partner', lastActivityAt: 1732200000000 }],
      messagesByThreadId: {
        SYN_TID_66: [{ id: 'SYN_M_NEW', kind: 'message', isSelf: false, text: 'newest syn', timestamp: 1732200000000 }]
      }
    });
    dm66.vmStore.commitDmPageInfo('SYN_TID_66', {
      endCursor: 'SYN_OLD_CUR_1',
      hasNextPage: true,
      hasPreviousPage: false,
      hasMore: true,
      fromInboxList: false
    });
    dm66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/graphql',
      text: async () => 'for (;;);\n' + JSON.stringify({
        data: {
          fetch__SlideThread: {
            id: 'SYN_TID_66',
            messages: {
              edges: [{
                node: {
                  as_micg_interface: {
                    message_id: 'SYN_M_OLD',
                    timestamp_ms: '1732199000000',
                    text: 'older syn msg',
                    is_sent_by_viewer: false
                  }
                }
              }],
              page_info: { end_cursor: 'SYN_OLD_CUR_2', has_next_page: true, has_previous_page: false }
            }
          }
        }
      })
    }));
    const oldRes66 = await dm66.vmTco.DmAdapter.loadOlderDm('SYN_TID_66');
    const oldP66 = new URLSearchParams(dm66.calls[0]?.init?.body || '');
    const oldV66 = JSON.parse(oldP66.get('variables') || '{}');
    const oldPvCount66 = Object.keys(oldV66).filter((k) => k.startsWith('__relay_internal__pv__')).length;
    assert(
      dm66.vmTco.DmAdapter._inspectPaginationCache().olderMessagesQuery === null &&
      oldP66.get('doc_id') === '30080395308231162' &&
      oldP66.get('fb_api_req_friendly_name') === 'BarcelonaMessageListPaginationQuery' &&
      oldV66.id === 'SYN_TID_66' &&
      oldV66.after === 'SYN_OLD_CUR_1' &&
      oldV66.before === null &&
      oldV66.first === 20 &&
      oldV66.has_live_chats === true &&
      oldV66.last === null &&
      oldPvCount66 === 7 &&
      oldRes66?.ok === true && oldRes66?.via === 'graphql' && oldRes66?.addedCount === 1 && oldRes66?.hasMore === true,
      `66a loadOlderDm cold-start mismatch: doc=${oldP66.get('doc_id')} pv=${oldPvCount66} vars=${JSON.stringify(oldV66)} res=${JSON.stringify(oldRes66)}`
    );
  }

  // 66b & 66c: createNewPost / replyToPost REST-first, file bypass, api_error fallback, 401 no-fallback
  asyncCases++;
  {
    const fd66 = mkAsyncVm66('/', [
      'app/config.js', 'app/core/relay-client.js', 'app/schema.js',
      'app/extractors/relay-parser.js', 'app/core/store.js',
      'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js'
    ]);
    fd66.vmStore.ingestBatch({
      schemaVersion: fd66.vmTco.Schema.SCHEMA_VERSION,
      entities: {
        posts: {
          SYN_CODE_66: fd66.vmTco.Schema.createPostRecord({ id: 'SYN_CODE_66', pk: '9900006601', text: 'seed syn', author: { username: 'syn_author' } })
        },
        users: {},
        replies: {},
        dmThreads: {},
        dmMessages: {}
      },
      collections: { feedIds: ['SYN_CODE_66'], feedsByKey: { for_you: ['SYN_CODE_66'] } }
    }, { commitFeed: true });

    // 66b: createNewPost pure text -> REST only, zero DOM queries
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({ status: 'ok', media: { id: 'syn_np_1' } })
    }));
    const npOk = await fd66.vmTco.FeedAdapter.createNewPost('hello syn post');
    assert(
      npOk?.ok === true && npOk?.via === 'rest' && fd66.calls.length === 1 && fd66.getDomQueries() === 0,
      `66b createNewPost REST-first mismatch: res=${JSON.stringify(npOk)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // createNewPost with local image -> skip REST, enter DOM flow
    fd66.resetCounts();
    const npFile = await fd66.vmTco.FeedAdapter.createNewPost('with img', [{ name: 'syn.png' }]);
    assert(
      fd66.calls.length === 0 && fd66.getDomQueries() > 0 && npFile?.ok === false && npFile?.reason === 'no_create_button',
      `66b createNewPost file bypass mismatch: res=${JSON.stringify(npFile)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // createNewPost REST api_error -> fallback to DOM flow
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({ status: 'fail' })
    }));
    const npFallback = await fd66.vmTco.FeedAdapter.createNewPost('fallback post');
    assert(
      fd66.calls.length === 1 && fd66.getDomQueries() > 0 && npFallback?.ok === false && npFallback?.reason === 'no_create_button',
      `66b createNewPost api_error fallback mismatch: res=${JSON.stringify(npFallback)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // createNewPost REST 401 -> session_expired, NO DOM fallback
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: false,
      status: 401,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => ''
    }));
    const npAuth = await fd66.vmTco.FeedAdapter.createNewPost('auth expired post');
    assert(
      fd66.calls.length === 1 && fd66.getDomQueries() === 0 && npAuth?.ok === false && npAuth?.reason === 'session_expired',
      `66b createNewPost 401 guard mismatch: res=${JSON.stringify(npAuth)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // 66c: replyToPost pure text -> REST with reply_id, zero DOM queries, NO optimistic insert into Store
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({
        status: 'ok',
        media: {
          id: '9900006699_111',
          pk: '9900006699',
          code: 'SYN_REP_CODE_66',
          taken_at: 1735000000,
          caption: { text: 'hello syn reply' },
          user: { username: 'syn_viewer', full_name: 'Syn Viewer' },
          permalink: 'https://www.threads.com/@syn_viewer/post/SYN_REP_CODE_66'
        }
      })
    }));
    const rpOk = await fd66.vmTco.FeedAdapter.replyToPost('SYN_CODE_66', 'hello syn reply');
    const rpParams66 = new URLSearchParams(fd66.calls[0]?.init?.body || '');
    const rpInfo66 = JSON.parse(rpParams66.get('text_post_app_info') || '{}');
    const rpList66 = fd66.vmStore.getReplies('SYN_CODE_66');
    const rpParent66 = fd66.vmStore.getPost('SYN_CODE_66');
    assert(
      rpOk?.ok === true && rpOk?.via === 'rest' &&
      fd66.calls.length === 1 && fd66.getDomQueries() === 0 &&
      rpInfo66.reply_id === '9900006601' &&
      rpInfo66.entry_point === 'create_reply' &&
      rpOk?.threadRootId === 'SYN_CODE_66' &&
      rpOk?.submittedReplyPk === '9900006699' &&
      rpOk?.submittedReplyCode === 'SYN_REP_CODE_66' &&
      !('replyPost' in rpOk) &&
      rpList66.length === 0 &&
      fd66.vmStore.getFeedIds('for_you').length === 1 &&
      rpParent66?.metrics?.replies === 0,
      `66c replyToPost REST-first mismatch: res=${JSON.stringify(rpOk)} info=${JSON.stringify(rpInfo66)} replies=${JSON.stringify(rpList66.map((r) => r.id))} feed=${JSON.stringify(fd66.vmStore.getFeedIds('for_you'))} count=${rpParent66?.metrics?.replies} dom=${fd66.getDomQueries()}`
    );

    // Minimal media response still returns threadRootId and empty submittedReplyPk without local insert
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({ status: 'ok', media: { id: 'syn_min_1' } })
    }));
    const rpMin = await fd66.vmTco.FeedAdapter.replyToPost('SYN_CODE_66', 'minimal syn reply');
    assert(
      rpMin?.ok === true &&
      rpMin?.via === 'rest' &&
      rpMin?.threadRootId === 'SYN_CODE_66' &&
      rpMin?.submittedReplyPk === '' &&
      rpMin?.submittedReplyCode === '' &&
      fd66.vmStore.getReplies('SYN_CODE_66').length === 0 &&
      fd66.vmStore.getFeedIds('for_you').length === 1,
      `66c minimal media mismatch: res=${JSON.stringify(rpMin)} replies=${fd66.vmStore.getReplies('SYN_CODE_66').length}`
    );

    // replyToPost with local image -> skip REST, enter DOM flow
    fd66.resetCounts();
    const rpFile = await fd66.vmTco.FeedAdapter.replyToPost('SYN_CODE_66', 'with img', [{ name: 'syn.png' }]);
    assert(
      fd66.calls.length === 0 && fd66.getDomQueries() > 0 && rpFile?.ok === false && rpFile?.reason === 'no_reply_button',
      `66c replyToPost file bypass mismatch: res=${JSON.stringify(rpFile)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // replyToPost REST api_error -> fallback to DOM flow
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({ status: 'fail' })
    }));
    const rpFallback = await fd66.vmTco.FeedAdapter.replyToPost('SYN_CODE_66', 'fallback reply');
    assert(
      fd66.calls.length === 1 && fd66.getDomQueries() > 0 && rpFallback?.ok === false && rpFallback?.reason === 'no_reply_button',
      `66c replyToPost api_error fallback mismatch: res=${JSON.stringify(rpFallback)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );

    // replyToPost REST 401 -> session_expired, NO DOM fallback
    fd66.resetCounts();
    fd66.setHandler(async () => ({
      ok: false,
      status: 401,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => ''
    }));
    const rpAuth = await fd66.vmTco.FeedAdapter.replyToPost('SYN_CODE_66', 'auth expired reply');
    assert(
      fd66.calls.length === 1 && fd66.getDomQueries() === 0 && rpAuth?.ok === false && rpAuth?.reason === 'session_expired',
      `66c replyToPost 401 guard mismatch: res=${JSON.stringify(rpAuth)} calls=${fd66.calls.length} dom=${fd66.getDomQueries()}`
    );
  }

  // 66d: sidebar-view.js prefers toggleFollowUser when numeric userId exists; rolls back on failure; falls back without userId
  asyncCases++;
  {
    const sb66 = mkAsyncVm66('/', [
      'app/config.js', 'app/schema.js', 'app/core/dom.js',
      'app/core/store.js', 'app/core/view-registry.js', 'app/views/sidebar-view.js'
    ]);
    const followGqlCalls = [];
    const followDomCalls = [];
    const toasts = [];
    sb66.vmStore.folder = 'suggested';
    sb66.vmStore.sidebarSuggested = [
      { id: 'syn_sb_num', kind: 'suggested', username: 'syn_user_num', userId: '990000651', isFollowing: false },
      { id: 'syn_sb_nonum', kind: 'suggested', username: 'syn_user_nonum', isFollowing: false }
    ];
    const sbCtx = {
      store: sb66.vmStore,
      render() {},
      renderAll() {},
      toast(msg) { toasts.push(msg); }
    };
    const drain = () => new Promise((resolve) => setTimeout(resolve, 0));

    // Success path with numeric userId
    sb66.vmStore.selectedSidebarId = 'syn_sb_num';
    sb66.vmTco.Extractor = {
      toggleFollowUser: async (uid, shouldFollow, opts) => {
        followGqlCalls.push({ uid, shouldFollow, opts });
        return { ok: true, following: shouldFollow, via: 'graphql' };
      },
      followSidebarEntry: (id) => {
        followDomCalls.push(id);
        return true;
      }
    };
    sb66.vmTco.SidebarView.module.actions['sidebar-follow'](sbCtx);
    await drain();
    assert(
      followGqlCalls.length === 1 &&
      followGqlCalls[0].uid === '990000651' &&
      followGqlCalls[0].shouldFollow === true &&
      followDomCalls.length === 0 &&
      sb66.vmStore.sidebarSuggested[0].isFollowing === true,
      `66d sidebar numeric toggleFollowUser mismatch: gql=${JSON.stringify(followGqlCalls)} dom=${JSON.stringify(followDomCalls)} isFollowing=${sb66.vmStore.sidebarSuggested[0].isFollowing}`
    );

    // Failure rollback path (after followInFlight released)
    followGqlCalls.length = 0;
    sb66.vmTco.Extractor.toggleFollowUser = async (uid, shouldFollow) => {
      followGqlCalls.push({ uid, shouldFollow });
      return { ok: false, reason: 'graphql_error' };
    };
    sb66.vmTco.SidebarView.module.actions['sidebar-follow'](sbCtx);
    await drain();
    assert(
      followGqlCalls.length === 1 &&
      followGqlCalls[0].shouldFollow === false &&
      sb66.vmStore.sidebarSuggested[0].isFollowing === true,
      `66d sidebar toggleFollowUser failure must roll back isFollowing to true, got ${sb66.vmStore.sidebarSuggested[0].isFollowing}`
    );

    // session_expired rollback + toast
    followGqlCalls.length = 0;
    toasts.length = 0;
    sb66.vmTco.Extractor.toggleFollowUser = async () => ({ ok: false, reason: 'session_expired' });
    sb66.vmTco.SidebarView.module.actions['sidebar-follow'](sbCtx);
    await drain();
    assert(
      sb66.vmStore.sidebarSuggested[0].isFollowing === true && toasts.length === 1,
      `66d sidebar session_expired must roll back and toast, isFollowing=${sb66.vmStore.sidebarSuggested[0].isFollowing} toasts=${toasts.length}`
    );

    // Missing numeric userId falls back to followSidebarEntry
    followGqlCalls.length = 0;
    followDomCalls.length = 0;
    sb66.vmStore.selectedSidebarId = 'syn_sb_nonum';
    sb66.vmTco.SidebarView.module.actions['sidebar-follow'](sbCtx);
    await drain();
    assert(
      followGqlCalls.length === 0 &&
      followDomCalls.length === 1 &&
      followDomCalls[0] === 'syn_sb_nonum',
      `66d sidebar without numeric userId must fall back to followSidebarEntry, gql=${JSON.stringify(followGqlCalls)} dom=${JSON.stringify(followDomCalls)}`
    );
  }

  // 67. Server-authoritative re-fetch after REST reply (zero optimistic insert, 1x 700ms retry, tree parity) & canonical pk dedupe / *Mutation guard
  asyncCases++;
  {
    const timers67 = [];
    let timerId67 = 1;
    let restHandler67 = async () => ({ ok: false, status: 500, url: '', text: async () => '' });
    const sb67 = {
      console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
      URL,
      URLSearchParams,
      RegExp,
      JSON,
      Map,
      Set,
      WeakMap,
      WeakSet,
      Date,
      Math,
      Object,
      Array,
      Number,
      String,
      Boolean,
      Error,
      TypeError,
      BigInt,
      Promise,
      setTimeout: (fn, ms) => {
        const id = timerId67++;
        timers67.push({ id, fn, ms: Number(ms) || 0, cleared: false });
        return id;
      },
      clearTimeout: (id) => {
        const t = timers67.find((x) => x.id === id);
        if (t) t.cleared = true;
      },
      requestAnimationFrame: (fn) => fn(),
      location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { userAgent: 'node-verify' },
      window: null,
      self: null,
      globalThis: null,
      fetch: (url, init) => restHandler67(url, init),
      document: {
        body: { contains: () => true },
        cookie: 'csrftoken=syn_csrf_67',
        visibilityState: 'visible',
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {}
      }
    };
    sb67.window = sb67;
    sb67.self = sb67;
    sb67.globalThis = sb67;
    const vmCtx67 = vm.createContext(sb67);
    const scripts67 = [
      'app/config.js', 'app/core/icons.js', 'app/core/dom.js',
      'app/core/relay-client.js', 'app/schema.js',
      'app/extractors/relay-parser.js', 'app/core/store.js',
      'app/core/view-registry.js', 'app/nav/registry.js',
      'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js',
      'app/views/feed-view.js'
    ];
    for (const rel of scripts67) {
      new vm.Script(fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8'), { filename: rel }).runInContext(vmCtx67);
    }
    const tco67 = sb67.window.TCO;
    tco67.RelayClient?.setTokens?.({ lsd: 'SYN_LSD_67', fbDtsg: 'SYN_DTSG_67' });
    const store67 = new tco67.Store({ ...tco67.DEFAULT_CONFIG, enableBetaFeatures: true });
    tco67.Store.setActive?.(store67);

    const topic67 = tco67.Schema.createPostRecord({
      id: 'SYN_DUP_TOPIC',
      pk: '9912345678',
      timestamp: 1735000020000,
      author: { username: 'syn_topic_author' },
      content: { text: 'Synthetic topic body' },
      metrics: { likes: 3, replies: 1, reposts: 0 }
    });
    const oldRep67 = tco67.Schema.createPostRecord({
      id: 'SYN_OLD_REP',
      pk: '9911111111',
      timestamp: 1735000040000,
      author: { username: 'syn_other' },
      content: { text: 'Old top-level reply' },
      thread: { depth: 0, parentReplyId: null }
    });
    store67.ingestBatch({
      schemaVersion: tco67.Schema.SCHEMA_VERSION,
      entities: {
        posts: { SYN_DUP_TOPIC: topic67, SYN_OLD_REP: oldRep67 },
        users: {},
        dmThreads: {},
        dmMessages: {}
      },
      collections: {
        feedIds: ['SYN_DUP_TOPIC'],
        feedsByKey: { for_you: ['SYN_DUP_TOPIC'] },
        repliesByPostId: { SYN_DUP_TOPIC: ['SYN_OLD_REP'] }
      }
    }, { commitFeed: true });
    store67.selectedId = 'SYN_DUP_TOPIC';
    store67.hasUserSelectedPost = true;
    store67.composeMode = 'reply';
    store67.composeTargetId = 'SYN_DUP_TOPIC';
    store67.composeDraftByKey.set('reply:SYN_DUP_TOPIC', 'syn reply body');

    restHandler67 = async () => ({
      ok: true,
      status: 200,
      url: 'https://www.threads.com/api/v1/media/configure_text_only_post/',
      text: async () => JSON.stringify({
        status: 'ok',
        media: {
          pk: '9987654321',
          id: '9987654321_44444',
          code: 'SYN_NEW_REP',
          taken_at: 1735000080,
          caption: { text: 'syn reply body' },
          user: { username: 'syn_viewer' }
        }
      })
    });

    const refetchCalls67 = [];
    let resolveCall1 = null;
    tco67.Extractor = {
      replyToPost: tco67.FeedAdapter.replyToPost,
      fetchPostDetailReplies: (post, opts) => {
        refetchCalls67.push({ id: post?.id, opts });
        if (refetchCalls67.length === 1) {
          return new Promise((resolve) => { resolveCall1 = resolve; });
        }
        return Promise.resolve({
          ok: true,
          mainPost: tco67.Schema.createPostRecord({
            id: '9912345678_55555',
            pk: '9912345678',
            timestamp: 1735000080000,
            author: { username: 'syn_topic_author' },
            content: { text: 'Synthetic topic body' },
            metrics: { likes: 4, replies: 2, reposts: 0 }
          }),
          replies: [
            tco67.Schema.createPostRecord({
              id: 'SYN_OLD_REP',
              pk: '9911111111',
              timestamp: 1735000040000,
              author: { username: 'syn_other' },
              content: { text: 'Old top-level reply' },
              thread: { depth: 0, parentReplyId: null }
            }),
            tco67.Schema.createPostRecord({
              id: 'SYN_CHILD_REP',
              pk: '9922222222',
              timestamp: 1735000060000,
              author: { username: 'syn_child' },
              content: { text: 'Nested child reply' },
              thread: { depth: 1, parentReplyId: 'SYN_OLD_REP' }
            }),
            tco67.Schema.createPostRecord({
              id: 'SYN_NEW_REP',
              pk: '9987654321',
              timestamp: 1735000080000,
              author: { username: 'syn_viewer' },
              content: { text: 'syn reply body' },
              thread: { depth: 0, parentReplyId: null }
            })
          ],
          pageInfo: { endCursor: '', hasNextPage: false, loadingMore: false }
        });
      }
    };

    const renderedParts67 = [];
    const toasts67 = [];
    const ctx67 = {
      store: store67,
      root: null,
      render: (parts) => renderedParts67.push(parts),
      toast: (msg) => toasts67.push(msg)
    };
    const flushMicrotasks = async (n = 8) => {
      for (let i = 0; i < n; i++) await Promise.resolve();
    };

    // 67a: Submit reply via FeedView.submitCompose -> immediate silent re-fetch, no optimistic insert, no blank clear
    tco67.FeedView.submitCompose(ctx67);
    await flushMicrotasks(12);
    assert(
      refetchCalls67.length === 1 &&
      refetchCalls67[0].id === 'SYN_DUP_TOPIC' &&
      refetchCalls67[0].opts?.refresh === true &&
      store67.getFeedPosts('for_you').length === 1 &&
      store67.getReplies('SYN_DUP_TOPIC').map((r) => r.id).join(',') === 'SYN_OLD_REP' &&
      !store67.postsById.has('SYN_NEW_REP') &&
      toasts67.length === 1,
      `67a pre-resolve state mismatch: calls=${refetchCalls67.length} feed=${JSON.stringify(store67.getFeedIds('for_you'))} replies=${JSON.stringify(store67.getReplies('SYN_DUP_TOPIC').map((r) => r.id))} toasts=${toasts67.length}`
    );

    // Resolve call 1 without submitted reply (index lag) -> compound mainPost merges in place & 1x 700ms retry scheduled
    resolveCall1({
      ok: true,
      mainPost: tco67.Schema.createPostRecord({
        id: '9912345678_55555',
        pk: '9912345678',
        timestamp: 1735000080000,
        author: { username: 'syn_topic_author' },
        content: { text: 'Synthetic topic body' },
        metrics: { likes: 3, replies: 1, reposts: 0 }
      }),
      replies: [oldRep67],
      pageInfo: { endCursor: '', hasNextPage: false, loadingMore: false }
    });
    await flushMicrotasks(12);
    const retryTimers67 = timers67.filter((t) => !t.cleared && t.ms === 700);
    assert(
      store67.getFeedPosts('for_you').length === 1 &&
      store67.getFeedPosts('for_you')[0].id === 'SYN_DUP_TOPIC' &&
      retryTimers67.length === 1,
      `67a index-lag retry schedule mismatch: feed=${JSON.stringify(store67.getFeedIds('for_you'))} retryTimers=${retryTimers67.length}`
    );

    // Fire the 700ms retry timer -> server-authoritative reply tree applied, canonical pk dedupe preserved, no 3rd retry
    retryTimers67[0].fn();
    await flushMicrotasks(12);
    const repTree67 = store67.getReplies('SYN_DUP_TOPIC');
    const afterFeed67a = store67.getFeedPosts('for_you');
    const extraRetryTimers67 = timers67.filter((t) => !t.cleared && t.ms === 700).slice(1);
    assert(
      refetchCalls67.length === 2 &&
      afterFeed67a.length === 1 &&
      afterFeed67a[0].id === 'SYN_DUP_TOPIC' &&
      afterFeed67a[0].metrics.replies === 2 &&
      afterFeed67a[0].metrics.likes === 4 &&
      repTree67.map((r) => r.id).join(',') === 'SYN_OLD_REP,SYN_CHILD_REP,SYN_NEW_REP' &&
      repTree67.map((r) => r.thread?.depth || 0).join(',') === '0,1,0' &&
      repTree67.map((r) => r.thread?.parentReplyId || 'null').join(',') === 'null,SYN_OLD_REP,null' &&
      !store67.getFeedIds('for_you').includes('SYN_NEW_REP') &&
      extraRetryTimers67.length === 0,
      `67a authoritative refetch mismatch: calls=${refetchCalls67.length} feedLen=${afterFeed67a.length} metrics=${JSON.stringify(afterFeed67a[0]?.metrics)} tree=${JSON.stringify(repTree67.map((r) => ({ id: r.id, d: r.thread?.depth, p: r.thread?.parentReplyId })))} extraRetries=${extraRetryTimers67.length}`
    );

    // 67b: Subsequent compound/bare numeric re-fetch & prepend dedupe + *Mutation tap guard on '/'
    store67.ingestBatch({
      schemaVersion: tco67.Schema.SCHEMA_VERSION,
      entities: {
        posts: {
          '9912345678_55555': tco67.Schema.createPostRecord({
            id: '9912345678_55555',
            pk: '9912345678',
            timestamp: 1735000100000,
            author: { username: 'syn_topic_author' },
            content: { text: 'Synthetic topic body' },
            metrics: { likes: 5, replies: 2, reposts: 0 }
          }),
          '9912345678': tco67.Schema.createPostRecord({
            id: '9912345678',
            pk: '9912345678',
            timestamp: 1735000140000,
            author: { username: 'syn_topic_author' },
            content: { text: 'Synthetic topic body' },
            metrics: { likes: 6, replies: 2, reposts: 0 }
          }),
          '9987654321_44444': tco67.Schema.createPostRecord({
            id: '9987654321_44444',
            pk: '9987654321',
            timestamp: 1735000080000,
            author: { username: 'syn_viewer' },
            content: { text: 'syn reply body' }
          })
        },
        users: {},
        dmThreads: {},
        dmMessages: {}
      },
      collections: {
        feedIds: ['9912345678_55555', '9912345678', '9987654321_44444'],
        feedsByKey: { for_you: ['9912345678_55555', '9912345678', '9987654321_44444'] }
      }
    }, { commitFeed: true, append: true });

    const afterFeed67b = store67.getFeedPosts('for_you');
    assert(
      afterFeed67b.length === 1 &&
      afterFeed67b[0].id === 'SYN_DUP_TOPIC' &&
      afterFeed67b[0].metrics.replies === 2 &&
      afterFeed67b[0].metrics.likes === 6 &&
      store67.getPost('9912345678_55555')?.id === 'SYN_DUP_TOPIC' &&
      store67.getPost('9912345678')?.id === 'SYN_DUP_TOPIC' &&
      !store67.postsById.has('9987654321_44444'),
      `67b compound/numeric pk dedupe mismatch: len=${afterFeed67b.length} ids=${JSON.stringify(afterFeed67b.map((p) => p.id))} metrics=${JSON.stringify(afterFeed67b[0]?.metrics)}`
    );

    store67.commitFeed(['9912345678_55555', 'SYN_DUP_TOPIC'], { prepend: true, feedKind: 'for_you' });
    assert(
      store67.getFeedPosts('for_you').length === 1 &&
      store67.getFeedPosts('for_you')[0].id === 'SYN_DUP_TOPIC',
      `67b prepend dedupe mismatch: ids=${JSON.stringify(store67.getFeedIds('for_you'))}`
    );

    tco67.FeedAdapter.handleRelayTapMessage({
      meta: {
        ok: true,
        friendlyName: 'BarcelonaCreateReplyMutation',
        variables: {}
      },
      payload: {
        data: {
          xdt_create_reply: {
            media: {
              code: 'SYN_MUT_LEAK',
              pk: '9955551111',
              taken_at: 1735000200,
              user: { username: 'syn_viewer' },
              caption: { text: 'mutation reply leak test' }
            }
          }
        }
      }
    });
    assert(
      store67.getFeedIds('for_you').length === 1 &&
      !store67.getFeedIds('for_you').includes('SYN_MUT_LEAK'),
      `67b *Mutation tap leaked into for_you feed: ids=${JSON.stringify(store67.getFeedIds('for_you'))}`
    );
  }

  return asyncCases;
}

function runMainWorldSmokeTest(manifest, errors) {
  const groups = Array.isArray(manifest?.content_scripts) ? manifest.content_scripts : [];
  let loadedCount = 0;

  for (let idx = 0; idx < groups.length; idx++) {
    const group = groups[idx];
    if (group?.world !== 'MAIN' || !Array.isArray(group?.js)) continue;

    class MockXHR {
      open() {}
      send() {}
      addEventListener() {}
    }

    const sandbox = {
      console,
      URL,
      WeakSet,
      JSON,
      RegExp,
      location: { href: 'https://www.threads.com/', origin: 'https://www.threads.com', protocol: 'https:', pathname: '/' },
      MutationObserver: class { observe() {} disconnect() {} },
      XMLHttpRequest: MockXHR,
      fetch: async () => ({ ok: true, clone: () => ({ text: async () => '' }) }),
      postMessage() {},
      addEventListener() {},
      removeEventListener() {},
      document: {
        readyState: 'loading',
        documentElement: makeSandboxNode('html'),
        addEventListener() {},
        querySelectorAll() { return []; }
      }
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    const ctx = vm.createContext(sandbox);
    for (const rel of group.js) {
      if (typeof rel !== 'string') continue;
      const fullPath = path.resolve(EXTENSION_DIR, rel.trim());
      if (!fs.existsSync(fullPath)) continue;
      try {
        const code = fs.readFileSync(fullPath, 'utf8');
        vm.runInContext(code, ctx, { filename: rel });
        loadedCount++;
      } catch (err) {
        errors.push(`MAIN-world script smoke test failed at ${rel}: ${err.stack || err.message}`);
        return loadedCount;
      }
    }
  }

  return loadedCount;
}

function flattenI18nLeaves(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenI18nLeaves(v, key, out);
    } else {
      out.set(key, v);
    }
  }
  return out;
}

function checkI18nParity(tco, errors) {
  const i18n = tco?.I18N;
  if (!i18n || typeof i18n !== 'object') return 0;

  const en = i18n.en;
  const zh = i18n['zh-Hant'];
  if (!en || typeof en !== 'object' || Object.keys(en).length === 0) {
    errors.push('TCO.I18N.en is missing or empty');
    return 0;
  }
  if (!zh || typeof zh !== 'object' || Object.keys(zh).length === 0) {
    errors.push('TCO.I18N["zh-Hant"] is missing or empty');
    return 0;
  }

  const enMap = flattenI18nLeaves(en);
  const zhMap = flattenI18nLeaves(zh);

  const missingInZh = Array.from(enMap.keys()).filter((k) => !zhMap.has(k));
  const extraInZh = Array.from(zhMap.keys()).filter((k) => !enMap.has(k));

  if (missingInZh.length) {
    errors.push(`TCO.I18N["zh-Hant"] missing ${missingInZh.length} key(s): ${missingInZh.join(', ')}`);
  }
  if (extraInZh.length) {
    errors.push(`TCO.I18N["zh-Hant"] has ${extraInZh.length} extra key(s): ${extraInZh.join(', ')}`);
  }

  for (const [key, enVal] of enMap.entries()) {
    if (!zhMap.has(key)) continue;
    const zhVal = zhMap.get(key);
    if (typeof enVal !== typeof zhVal || Array.isArray(enVal) !== Array.isArray(zhVal)) {
      errors.push(`TCO.I18N type mismatch at "${key}": en=${Array.isArray(enVal) ? 'array' : typeof enVal} vs zh-Hant=${Array.isArray(zhVal) ? 'array' : typeof zhVal}`);
      continue;
    }
    if (typeof enVal === 'string') {
      if ((enVal.trim() === '') !== (zhVal.trim() === '')) {
        errors.push(`TCO.I18N empty string mismatch at "${key}"`);
      }
    } else if (Array.isArray(enVal)) {
      if (enVal.length !== zhVal.length) {
        errors.push(`TCO.I18N array length mismatch at "${key}": en=${enVal.length} vs zh-Hant=${zhVal.length}`);
      } else {
        for (let i = 0; i < enVal.length; i++) {
          if (typeof enVal[i] === 'string' && typeof zhVal[i] === 'string' && ((enVal[i].trim() === '') !== (zhVal[i].trim() === ''))) {
            errors.push(`TCO.I18N empty array item mismatch at "${key}[${i}]"`);
          }
        }
      }
    }
  }

  return enMap.size;
}

export function verify({ throwOnError = true } = {}) {
  const errors = [];
  const checkedFiles = new Set();

  const pkg = readJsonFile(PACKAGE_JSON_PATH, 'package.json', errors);
  const manifest = readJsonFile(MANIFEST_JSON_PATH, 'manifest.json', errors);

  if (pkg) {
    if (typeof pkg.version !== 'string' || pkg.version.trim() === '') {
      errors.push('package.json must define a non-empty string "version"');
    }
  }

  if (manifest) {
    if (manifest.manifest_version !== 3) {
      errors.push(
        `manifest.json must set manifest_version to 3 (found ${JSON.stringify(manifest.manifest_version)})`
      );
    }

    if (typeof manifest.name !== 'string' || manifest.name.trim() === '') {
      errors.push('manifest.json must define a non-empty string "name"');
    }

    if (typeof manifest.version !== 'string' || !EXTENSION_VERSION_RE.test(manifest.version)) {
      errors.push(
        `manifest.json has invalid version ${JSON.stringify(manifest.version)} (expected 1 to 4 dot-separated integers)`
      );
    } else if (pkg && typeof pkg.version === 'string') {
      const base = pkg.version.trim();
      const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const isExact = manifest.version === base;
      const isDevStamp = new RegExp(`^${escapedBase}\\.[1-9]\\d*$`).test(manifest.version);
      if (!isExact && !isDevStamp) {
        errors.push(
          `Version mismatch: manifest.json is "${manifest.version}" but package.json is "${base}"`
        );
      } else if (
        isDevStamp &&
        (typeof manifest.version_name !== 'string' || !manifest.version_name.startsWith(`${base}-dev.`))
      ) {
        errors.push(
          `Dev build version "${manifest.version}" requires manifest.version_name starting with "${base}-dev."`
        );
      }
    }

    if (manifest.icons !== undefined) {
      validateIconMap(manifest.icons, 'manifest.icons', checkedFiles, errors);
    } else {
      errors.push('manifest.json must define "icons"');
    }

    if (manifest.action && typeof manifest.action === 'object') {
      if (manifest.action.default_icon !== undefined) {
        validateIconMap(manifest.action.default_icon, 'manifest.action.default_icon', checkedFiles, errors);
      }
      if (typeof manifest.action.default_popup === 'string') {
        const popupAbsPath = checkReferencedFile(
          manifest.action.default_popup,
          'manifest.action.default_popup',
          EXTENSION_DIR,
          checkedFiles,
          errors
        );
        if (popupAbsPath) {
          validatePopupHtml(popupAbsPath, checkedFiles, errors);
        }
      } else {
        errors.push('manifest.json must define "action.default_popup"');
      }
    } else {
      errors.push('manifest.json must define "action"');
    }

    if (manifest.background && typeof manifest.background === 'object') {
      if (typeof manifest.background.service_worker === 'string') {
        checkReferencedFile(
          manifest.background.service_worker,
          'manifest.background.service_worker',
          EXTENSION_DIR,
          checkedFiles,
          errors
        );
      } else {
        errors.push('manifest.json must define "background.service_worker"');
      }
    } else {
      errors.push('manifest.json must define "background"');
    }

    if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
      manifest.content_scripts.forEach((group, idx) => {
        if (!group || typeof group !== 'object') {
          errors.push(`manifest.content_scripts[${idx}] must be an object`);
          return;
        }
        if (group.css !== undefined) {
          if (!Array.isArray(group.css)) {
            errors.push(`manifest.content_scripts[${idx}].css must be an array`);
          } else {
            group.css.forEach((cssPath, cssIdx) => {
              checkReferencedFile(
                cssPath,
                `manifest.content_scripts[${idx}].css[${cssIdx}]`,
                EXTENSION_DIR,
                checkedFiles,
                errors
              );
            });
          }
        }
        if (group.js !== undefined) {
          if (!Array.isArray(group.js)) {
            errors.push(`manifest.content_scripts[${idx}].js must be an array`);
          } else {
            group.js.forEach((jsPath, jsIdx) => {
              checkReferencedFile(
                jsPath,
                `manifest.content_scripts[${idx}].js[${jsIdx}]`,
                EXTENSION_DIR,
                checkedFiles,
                errors
              );
            });
          }
        }
      });
    } else {
      errors.push('manifest.json must define a non-empty "content_scripts" array');
    }
  }

  const jsFiles = [];
  for (const dirName of RUNTIME_JS_DIRS) {
    const dirPath = path.join(EXTENSION_DIR, dirName);
    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
      jsFiles.push(...collectJsFiles(dirPath));
    } else {
      errors.push(`Missing ${dirName}/ directory`);
    }
  }
  if (jsFiles.length === 0) {
    errors.push('No .js files found under app/ or popup/');
  }

  for (const jsFile of jsFiles) {
    const relPath = normalizePosix(path.relative(ROOT_DIR, jsFile));
    const check = spawnSync(process.execPath, ['--check', jsFile], {
      encoding: 'utf8',
    });
    if (check.error) {
      errors.push(`Failed to run node --check on ${relPath}: ${check.error.message}`);
    } else if (check.status !== 0) {
      const detail = (check.stderr || check.stdout || `exit code ${check.status}`).trim();
      errors.push(`Syntax error in ${relPath}:\n${detail}`);
    }
  }

  let smokeLoadedCount = 0;
  let i18nKeyCount = 0;
  let fixtureCases = 0;
  if (manifest) {
    checkOrphanAppJs(manifest, errors);
    checkConfigAndPatternsParity(manifest, errors);
    const smoke = runContentScriptSmokeTest(manifest, errors);
    runMainWorldSmokeTest(manifest, errors);
    smokeLoadedCount = smoke.loadedCount;
    i18nKeyCount = checkI18nParity(smoke.tco, errors);
    fixtureCases = runOfflineFixtureTests(smoke.tco, errors, smoke.sandbox);
  }

  const result = {
    ok: errors.length === 0,
    version: manifest?.version ?? null,
    versionName: manifest?.version_name ?? null,
    manifest,
    checkedFiles: Array.from(checkedFiles).sort(),
    jsFiles: jsFiles.map((filePath) => normalizePosix(path.relative(EXTENSION_DIR, filePath))),
    smokeLoadedCount,
    i18nKeyCount,
    fixtureCases,
    errors,
  };

  if (!result.ok && throwOnError) {
    const err = new Error(`Verification failed with ${errors.length} error(s):\n- ${errors.join('\n- ')}`);
    err.errors = errors;
    throw err;
  }

  return result;
}

if (isDirectRun(import.meta.url)) {
  (async () => {
    try {
      const result = verify();
      const asyncCases = await runAsyncFixtureTests();
      const totalFixtures = result.fixtureCases + asyncCases;
      console.log(
        `[verify] OK — v${result.versionName || result.version} (${result.checkedFiles.length} referenced files verified, ${result.jsFiles.length} JS syntax OK, 0 orphan app JS, config/patterns parity OK, ${result.smokeLoadedCount}-script vm smoke OK, ${result.i18nKeyCount} i18n keys parity OK, ${totalFixtures} offline fixtures OK)`
      );
    } catch (err) {
      console.error('[verify] FAILED:');
      const list = Array.isArray(err?.errors) ? err.errors : [err?.message || String(err)];
      for (const message of list) {
        console.error(`  - ${message}`);
      }
      process.exit(1);
    }
  })();
}
