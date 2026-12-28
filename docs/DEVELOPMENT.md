# Development, Architecture & Release Guide / 開發、架構與發佈指南

> Contributor & AI-agent invariants live in [`AGENTS.md`](../AGENTS.md). Please read `AGENTS.md` before modifying code.
> 貢獻者與 AI 代理工程契約詳見 [`AGENTS.md`](../AGENTS.md)，修改任何程式碼前請務必先詳閱。

---

## 1. Prerequisites / 環境需求

- **Node.js `>= 22.2`** (native ESM + `node:zlib`, **zero external runtime or build dependencies**, no `npm install` required).
- All source and documentation files MUST use **UTF-8 without BOM**.

---

## 2. Repository & Module Layout / 專案目錄與模組架構

```text
threads-outlook/
├── .github/
│   ├── ISSUE_TEMPLATE/             # Bilingual GitHub Issue Forms (bug, feature, config)
│   ├── workflows/
│   │   ├── release.yml             # Automated verify, ZIP pack, CHANGELOG extraction & GitHub Release
│   │   └── cws-publish.yml         # Automated Chrome Web Store API v2 publish (skips -dev/prerelease tags)
├── docs/
│   ├── DEVELOPMENT.md              # Architecture, verification & release guide
│   └── screenshots/                # README preview screenshots (excluded from release ZIP)
├── AGENTS.md                       # Bilingual contributor & AI agent engineering contract
├── CHANGELOG.md                    # Release notes parsed automatically by release.yml
├── PRIVACY.md                      # Bilingual privacy policy (zero data collection, local-only)
├── README.md / README.en.md        # End-user quick start guides (zh-HK / English)
├── LICENSE                         # MIT License
├── package.json                    # Scripts & metadata (zero dependencies)
├── manifest.json                   # MV3 manifest at repo root (MAIN + ISOLATED load order)
├── assets/                         # Original blue mail envelope × Threads @ icons
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
├── app/
│   ├── styles.css                  # Dual-theme (classic-mail / modern-inbox) × Light/Dark stylesheet
│   ├── preload.js                  # document_start anti-flicker cover (incl. tco-dark) & title lock
│   ├── net-tap.js                  # MAIN-world document_start passive Relay/Slide/direct_v2 tap
│   ├── config.js                   # VERSION, ERR codes, UPDATE_PENDING_KEY, isDevBuild/isBetaActive, DEFAULT_CONFIG & TCO.I18N (349 keys)
│   ├── schema.js                   # Pure record normalizers, nested replies, hasPostChanged & mergeDmHistory
│   ├── core/
│   │   ├── relay-client.js         # TCO.RelayClient shared GraphQL/REST transport, tokens & PV flags cache
│   │   ├── icons.js                # TCO.Icons SVG library
│   │   ├── dom.js                  # TCO.Dom (setHtml, patchKeyedChildren, preserveScroll, flashButtonState)
│   │   ├── store.js                # TCO.Store normalized store (feedsByKey, pageInfo, anti-resurrection, rAF slices)
│   │   └── view-registry.js        # TCO.ViewRegistry view modules & action dispatch
│   ├── extractors/
│   │   ├── relay-parser.js         # TCO.RelayParser (Relay, strict Saved/Liked, nested/inline replies, Slide DM & msg_reactions)
│   │   ├── dom-utils.js            # TCO.ExtractUtils DOM isolation, URL helpers & cache pruning
│   │   ├── feed-adapter.js         # TCO.FeedAdapter (full GraphQL pagination, inline_expansion, follow/unfollow & REST text post/reply)
│   │   ├── dm-adapter.js           # TCO.DmAdapter (native GraphQL inbox/thread/older, text send, unsend, mark-read, reactions & sharePostToDm)
│   │   └── index.js                # TCO.Extractor unified facade
│   ├── nav/registry.js             # TCO.Nav declarative rail/folder registry & filtering
│   ├── views/
│   │   ├── video-mirror.js         # TCO.VideoMirror MSE live video stream mirror
│   │   ├── chrome-view.js          # Titlebar, Ribbon, Statusbar, Modal, Lightbox, Help & Toast
│   │   ├── nav-view.js             # Rail, Modern Compose button & collapsible folder tree
│   │   ├── feed-view.js            # 'feed' view module (dual themes, refresh, nested replies, share menu, forward modal)
│   │   ├── dm-view.js              # 'dm' view module (hover action pill, dblclick heart, ctx menu, init loading overlay & scroll-up loadOlder)
│   │   ├── sidebar-view.js         # 'sidebar' view module (Trending & Suggested; prefers native toggleFollowUser)
│   │   ├── contacts-view.js        # 'contacts' & 'todo' view modules
│   │   └── shell.js                # TCO.MailboxView orchestrator, theme attrs, Esc priority & routing
│   ├── runtime.js                  # Slice rAF flush, dynamic tab disguise/favicon, update prompt banner & video pause
│   └── worker.js                   # MV3 background service worker, Alt+Shift+O command & update check/apply
├── popup/
│   ├── popup.html / popup.css / popup.js  # Compact Light/Dark popup (44 STRINGS keys incl. update prompt)
├── tools/
│   ├── verify.mjs                  # Static + 22-script vm smoke + i18n parity (349 keys) + 68 offline sync/async fixtures
│   ├── pack.mjs                    # Pure-JS CRC32 + node:zlib ZIP packager
│   └── sync-version.mjs            # Syncs package.json version into manifest.json & app/config.js (--dev supported)
└── dist/                           # Generated release ZIPs (git-ignored)
```

### Strict Script Load Order (`manifest.json`) / 嚴格腳本載入順序

1. **`MAIN` world (`document_start`)**: `app/net-tap.js`
2. **`ISOLATED` world (`document_start`)**: `app/styles.css`, `app/preload.js`
3. **`ISOLATED` world (`document_end`, strict 22-file DAG)**:
   `config.js` → `core/relay-client.js` → `schema.js` → `extractors/relay-parser.js` → `core/{icons,dom,store,view-registry}.js` → `extractors/{dom-utils,feed-adapter,dm-adapter,index}.js` → `nav/registry.js` → `views/{video-mirror,chrome-view,nav-view,feed-view,dm-view,sidebar-view,contacts-view,shell}.js` → `runtime.js`

---

## 3. Data Pipeline & Architecture / 資料管線與架構

- **Normalized JSON Store (`TCO.Store`)**:
  - Canonical `entities` (`users`, `posts`, `replies`, `dmThreads`, `dmMessages`), isolated `collections` (`feedsByKey.{for_you,following,liked,saved}`, `feedPageInfoByKey`, `repliesByPostId`, `replyPageInfoByPostId`, `dmThreadIds`, `dmMessageIdsByThreadId`, `dmPageInfoByThreadId`), `pending` (`likes`, `reposts`, `saves` optimistic locks), anti-resurrection sets (`unlikedPostIds`, `unsavedPostIds`), and `ui` state.
  - Preserves native API order for `saved`/`liked`, preserves nested reply indentation fields (`depth`, `parentReplyId`, `replyGroupId`, `isSelfThread`, `replyToUsername`) on merge, and coalesces slice notifications via `requestAnimationFrame`.
- **Passive Relay & Direct Interception (`app/net-tap.js` + `TCO.RelayParser`)**:
  - Extracts `<script type="application/json" data-sjs>` blocks (with an 8s initial `MutationObserver` auto-disconnect) and wraps same-origin `/api/graphql`, `/graphql/query`, and `/api/v1/direct_v2` `fetch` / `XHR` responses.
  - Bridges zero-clone `rawText` payloads (supporting `for (;;);` prefixes and multi-line NDJSON) with ring buffering, `tco-net-tap-ready` handshake, and request metadata via `window.postMessage({ source: 'tco-net-tap' })`.
  - Parses For You, Following, Liked, Saved (strict Saved key classification), Search, Quoted/Reposted/Parent chains, nested `reply_threads` hierarchy, cursor pagination, and Slide DM payloads (incl. GIFs, XMA cards, `replied_to_message`, `reactions`, and `send_slide_threads_post_share`).
- **Shared Transport (`TCO.RelayClient`) & Native GraphQL / REST Actions**:
  - All GraphQL and REST calls share `TCO.RelayClient` (`postGraphql` / `postRest`), centralizing `lsd` / `fb_dtsg` / `csrftoken` / `jazoest` extraction, PV flag harvesting, streamed JSON chunk parsing, and unified `TCO.ERR.*` error codes.
  - Supports native GraphQL feed pagination (`for_you`, `following`, `saved`, `liked`), `following` cold-start refresh, top reply pagination, sub-reply `inline_expansion`, `toggleLike`, `toggleRepost`, `toggleSave`, `toggleFollowUser`, and REST plain-text `publishTextPostViaRest` (`POST /api/v1/media/configure_text_only_post/`).
  - DM pipelines use native GraphQL for inbox cold-start/pagination, thread container/older-message pagination, plain-text send/reply, unsend, mark-read sync, emoji set/remove reactions, and `sharePostToDm` (retaining DOM file-input bridging only for local media attachments).
  - **Beta Gating & Diagnostics (`TCO.isBetaActive()` / `TCO.isDevBuild()`)**: `enableBetaFeatures` (`false` by default) controls Direct Messages (Beta) and in-app Compose/Reply across both release and `-dev` builds; `TCO.isDevBuild()` gates `[TCO-*]` diagnostic logging only.

---

## 4. Local Verification / 本機驗證

```bash
npm run check
```

`tools/verify.mjs` enforces:
1. `manifest.json` and `package.json` version parity + valid file references.
2. `node --check` syntax validation on all `.js` files under `app/` and `popup/`.
3. Zero orphan `.js` files under `app/` (every file must be loaded by `manifest.json` or `worker.js`).
4. Byte-for-byte parity of `DEFAULT_CONFIG` (12 keys) and `THREADS_PATTERNS` across `app/worker.js`, `app/config.js`, `popup/popup.js`, and `manifest.json`.
5. `node:vm` sandbox execution of the full 22-script `ISOLATED` DAG and the `MAIN`-world `app/net-tap.js` tap.
6. 100% key and type parity between `TCO.I18N.en` and `TCO.I18N['zh-Hant']` (349 keys).
7. Offline Relay/permalink/Slide DM/share/REST JSON fixture & async integration tests (68 cases).

---

## 5. Version Bump, Packaging & Release Workflow / 版本升級、封裝與發佈流程

1. **Develop & Verify on `dev`**:
   ```bash
   # All implementation & doc commits go to dev, never directly to main
   npm run check
   ```
2. **Bump & Sync Version**:
   ```bash
   # Option A: bump release version via npm scripts
   npm run bump:patch   # or bump:minor / bump:major

   # Option B: edit package.json (3-part SemVer X.Y.Z), then sync manifest.json & app/config.js
   npm run sync-version

   # Option C: stamp a -dev build (X.Y.Z.N + "X.Y.Z-dev.N (MMDD-HHMM)") to unlock Dev Beta testing
   npm run bump:dev
   ```
3. **Package Local ZIP (`dist/`)**:
   ```bash
   npm run build        # runs verify.mjs, then tools/pack.mjs
   ```
   Generates `dist/threads-outlook-v<ver>.zip` and `dist/threads-outlook.zip` (packaging only `manifest.json`, `app/`, `assets/`, `popup/`, `LICENSE`, and excluding `*.old`, `*.md`, dotfiles, and `Thumbs.db`).
4. **Review Docs, Update `CHANGELOG.md`, Merge `dev` → `main` & Tag**:
   - Review all tracked `.md` documentation against the release code and add `## [X.Y.Z] - YYYY-MM-DD` notes to `CHANGELOG.md`.
   - Commit and push `dev`, checkout `main` and merge `dev`, create annotated tag `vX.Y.Z`, and push `origin main` + `origin vX.Y.Z`.
   - `.github/workflows/release.yml` automatically runs `npm run check`, `npm run build`, extracts the matching `CHANGELOG.md` section, uploads artifacts, and publishes the GitHub Release.
   - `.github/workflows/cws-publish.yml` automatically verifies clean `vX.Y.Z` tags (skipping `-dev`/prerelease tags), builds, uploads, and submits to Chrome Web Store via API v2 (`chrome-webstore-upload-cli`).
   - Always switch back to `dev` (`git checkout dev`) after tagging.
