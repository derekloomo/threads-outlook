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
│   └── workflows/release.yml       # Automated verify, ZIP pack, CHANGELOG extraction & Release
├── AGENTS.md                       # Bilingual contributor & AI agent engineering contract
├── CHANGELOG.md                    # Release notes parsed automatically by release.yml
├── PRIVACY.md                      # Bilingual privacy policy (zero data collection, local-only)
├── README.md / README.en.md        # End-user quick start guides (zh-HK / English)
├── LICENSE                         # MIT License
├── package.json                    # Scripts & metadata (zero dependencies)
├── manifest.json                   # MV3 manifest at repo root (MAIN + ISOLATED load order)
├── assets/                         # Style B icons (blue mail envelope × Threads @)
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
├── app/
│   ├── styles.css                  # Single Win11 Fluent Light Classic Mail stylesheet
│   ├── preload.js                  # document_start anti-flicker cover & title lock
│   ├── net-tap.js                  # MAIN-world document_start passive Relay/Slide/direct_v2 tap (ring buffer + rawText)
│   ├── config.js                   # VERSION, isDevBuild/isBetaActive, DEFAULT_CONFIG & TCO.I18N (+ register)
│   ├── schema.js                   # Pure record normalizers, hasPostChanged & mergeDmHistory
│   ├── core/
│   │   ├── icons.js                # TCO.Icons SVG library
│   │   ├── dom.js                  # TCO.Dom (setHtml, patchKeyedChildren, preserveScroll, flashButtonState)
│   │   ├── store.js                # TCO.Store normalized store (feedsByKey, ingestBatch, exportStandardJson, rAF slices)
│   │   └── view-registry.js        # TCO.ViewRegistry view modules & action dispatch
│   ├── extractors/
│   │   ├── relay-parser.js         # TCO.RelayParser normalizes Relay, split-preloader & Slide DM payloads
│   │   ├── dom-utils.js            # TCO.ExtractUtils DOM isolation, URL helpers & cache pruning
│   │   ├── feed-adapter.js         # TCO.FeedAdapter Relay ingestion, native SPA tab switching & /liked SSR fallback
│   │   ├── dm-adapter.js           # TCO.DmAdapter (-dev + Beta) Slide/direct_v2 DM fetch, Lexical reply & Unsend
│   │   └── index.js                # TCO.Extractor unified facade
│   ├── nav/registry.js             # TCO.Nav declarative rail/folder registry & filtering
│   ├── views/
│   │   ├── video-mirror.js         # TCO.VideoMirror MSE live video stream mirror
│   │   ├── chrome-view.js          # Titlebar, Ribbon, Statusbar, Modal, Lightbox, Toast & -dev Beta toggle
│   │   ├── nav-view.js             # Rail & collapsible folder tree (hides dm & drafts outside -dev)
│   │   ├── feed-view.js            # 'feed' view module (slice selectors, keyed replies, -dev Beta compose)
│   │   ├── dm-view.js              # 'dm' view module (-dev Beta Store-backed DM inbox/chat)
│   │   ├── sidebar-view.js         # 'sidebar' view module (Trending & Suggested)
│   │   ├── contacts-view.js        # 'contacts' & 'todo' view modules
│   │   └── shell.js                # TCO.MailboxView orchestrator, focus-trap guard, native handoff & routing
│   ├── runtime.js                  # Slice rAF flush, tab disguise, /messages release auto-suspend & video pause
│   └── worker.js                   # MV3 background service worker & global Alt+Shift+O command
├── popup/
│   ├── popup.html / popup.css / popup.js
├── tools/
│   ├── verify.mjs                  # Automated static + 21-script vm smoke + i18n parity + 16 offline fixtures
│   ├── pack.mjs                    # Pure-JS CRC32 + node:zlib ZIP packager
│   └── sync-version.mjs            # Syncs package.json version into manifest.json & app/config.js (--dev supported)
└── dist/                           # Generated release ZIPs (git-ignored)
```

### Strict Script Load Order (`manifest.json`) / 嚴格腳本載入順序

1. **`MAIN` world (`document_start`)**: `app/net-tap.js`
2. **`ISOLATED` world (`document_start`)**: `app/styles.css`, `app/preload.js`
3. **`ISOLATED` world (`document_end`, strict 21-file DAG)**:
   `config.js` → `schema.js` → `extractors/relay-parser.js` → `core/{icons,dom,store,view-registry}.js` → `extractors/{dom-utils,feed-adapter,dm-adapter,index}.js` → `nav/registry.js` → `views/{video-mirror,chrome-view,nav-view,feed-view,dm-view,sidebar-view,contacts-view,shell}.js` → `runtime.js`

---

## 3. Data Pipeline & Architecture / 資料管線與架構

- **Normalized JSON Store (`TCO.Store`)**:
  - Canonical `entities` (`users`, `posts`, `replies`, `dmThreads`, `dmMessages`), isolated `collections` (`feedsByKey.{for_you,following,liked,saved}`, `repliesByPostId`, `replyPageInfoByPostId`, `dmThreadIds`, `dmMessageIdsByThreadId`), `pending` (4.5s optimistic Like lock `likes`, `replies`), and `ui` state.
  - Commits normalized payloads through `TCO.Store.ingestBatch()`, supports `exportStandardJson()`, and coalesces slice notifications (`'feed'`, `'reading'`, `'chrome'`, `'contacts'`, `'dm'`) via `requestAnimationFrame`.
- **Passive Relay & Direct Interception (`app/net-tap.js` + `TCO.RelayParser`)**:
  - Extracts `<script type="application/json" data-sjs>` blocks (with an 8s initial `MutationObserver` auto-disconnect) and wraps same-origin `/api/graphql`, `/graphql/query`, and `/api/v1/direct_v2` `fetch` / `XHR` responses.
  - Bridges zero-clone `rawText` payloads (supporting `for (;;);` prefixes and multi-line NDJSON) with ring buffering, `tco-net-tap-ready` handshake, and request metadata (`fb_api_req_friendly_name`, `doc_id`, `variables`, `lsd`, `fb_dtsg`) via `window.postMessage({ source: 'tco-net-tap' })`.
  - Parsed by `app/extractors/relay-parser.js` across For You (`/`), Following (`/following`), Liked (`/liked` + `BarcelonaLikedPageViewerQuery`), Saved (`/saved`), Search, Quoted Posts, split-preloader replies (`BarcelonaPostPageTargetQuery` / `DownwardQuery`), cursor reply pagination, and Slide/Direct DM payloads.
- **Optimistic Mutations & Dev-Only Gating**:
  - Preserves numeric `PostRecord.pk` so direct GraphQL Like mutations send exact `media_id`, reconciling/rolling back automatically on failure and auto-dismissing guest sign-in dialogs.
  - Capture-phase `keydown` and `focusin` guards in `shell.js` stop hidden Threads portals/dialogs from trapping shortcuts while preserving native Lexical focus during `-dev` `composeSending` / `dmSending`.
  - **DM & Dev Gating (`TCO.isBetaActive()` / `TCO.isDevBuild()`)**: `enableBetaFeatures` (`false` by default) controls Direct Messages (Beta) opt-in across both release and `-dev` builds (with tiered background polling and unread badges/title indicator), while leaving `/messages` auto-suspended when OFF. In-app Compose/Reply (`drafts`, `N`/`R`) and `[TCO-DM-SHAPE]` diagnostics remain gated to `-dev` builds; release builds route `New email` / `N` directly to Threads' native composer.

---

## 4. Local Verification / 本機驗證

```bash
npm run check
```

`tools/verify.mjs` enforces:
1. `manifest.json` and `package.json` version parity + valid file references.
2. `node --check` syntax validation on all `.js` files under `app/` and `popup/`.
3. Zero orphan `.js` files under `app/` (every file must be loaded by `manifest.json` or `worker.js`).
4. Byte-for-byte parity of `DEFAULT_CONFIG` and `THREADS_PATTERNS` across `app/worker.js`, `app/config.js`, `popup/popup.js`, and `manifest.json`.
5. `node:vm` sandbox execution of the full 21-script `ISOLATED` DAG and the `MAIN`-world `app/net-tap.js` tap.
6. 100% key and type parity between `TCO.I18N.en` and `TCO.I18N['zh-Hant']`.
7. Offline Relay/permalink/Slide DM JSON fixture & release-gating tests (16 cases).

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
4. **Review Docs, Update `CHANGELOG.md`, Squash-Merge `dev` → `main` & Tag**:
   - Review all tracked `.md` documentation against the release code and add `## [X.Y.Z] - YYYY-MM-DD` notes to `CHANGELOG.md`.
   - Commit and push `dev`, checkout `main` and squash-merge (`git merge --squash dev && git commit -m "release: vX.Y.Z"`), create tag `vX.Y.Z`, and push `origin main` + `origin vX.Y.Z`.
   - `.github/workflows/release.yml` automatically runs `npm run check`, `npm run build`, extracts the matching `CHANGELOG.md` section to `$RUNNER_TEMP/release_notes.md` (falling back to `--generate-notes`), uploads artifacts, and publishes the GitHub Release.
   - Always switch back to `dev` (`git checkout dev`) after tagging.
