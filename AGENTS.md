# AGENTS.md — Architecture & Contributor Contract / AI 代理與貢獻者工程契約

This document defines the exact architecture, module contracts, invariants, and verification rules for **Working with Threads** (`threads-outlook`). Read this file completely before making any changes.

本文件定義 **Working with Threads**（`threads-outlook`）的完整架構、模組契約、關鍵不變量與驗證規範。進行任何修改前請務必詳閱。

---

## 1. Module Map, Script Load Order & Data Pipeline / 模組對應表、載入順序與資料管線

All extension code lives at the repository root (`manifest.json`, `app/`, `popup/`, `assets/`) with **zero bundler and zero external dependencies**. Content scripts attach to the shared `window.TCO` namespace via IIFE wrappers and load in a strict 21-file DAG order under `content_scripts[1].js`.

**Normalized Data Pipeline**: `app/net-tap.js` (`MAIN` world) passively intercepts GraphQL/Relay responses and `<script type="application/json" data-sjs>` SSR preloaders via zero-clone `rawText` bridging → `app/extractors/feed-adapter.js` & `app/extractors/dm-adapter.js` parse payloads through `TCO.RelayParser` (`app/extractors/relay-parser.js`) and commit normalized entities (`posts`, `users`, `replies`, `dmThreads`, `dmMessages`) via `TCO.Store.ingestBatch()` → `TCO.Store` batches UI updates into `requestAnimationFrame` slice notifications (`feed`, `reading`, `chrome`, `contacts`, `dm`). DOM scraping is retained only for interactive DOM writes and post-action fallbacks.

所有擴充功能程式碼均位於儲存庫根目錄（`manifest.json`、`app/`、`popup/`、`assets/`），採**無打包器、零外部依賴**架構；內容腳本透過 IIFE 掛載於共用命名空間 `window.TCO`，並依 `content_scripts[1].js` 中嚴格的 21 檔 DAG 順序載入。資料管線由 `app/net-tap.js`（`MAIN` world）被動攔截 Relay／GraphQL 與 `data-sjs` 預載封包，經 `TCO.RelayParser` 解析並透過 `TCO.Store.ingestBatch()` 統一寫入標準化 Store，再以 `requestAnimationFrame` 切片通知驅動局部繪製。

### Exact `manifest.json` Load Order / 嚴格載入順序

| Execution Context / 執行環境 | File / 檔案 | Load Timing / 載入時機 | Responsibility (EN / 繁中) |
|---|---|---|---|
| Background Service Worker | `app/worker.js` | MV3 event-driven | Initializes `DEFAULT_CONFIG` in `chrome.storage.sync` on install; handles `toggle-mailbox-view` (`Alt+Shift+O` / `MacCtrl+Shift+O`) and broadcasts `TCO_PATCH_CONFIG` to all Threads tabs. / 安裝時初始化預設設定，監聽全域快速鍵並廣播設定變更。 |
| Content Script (Stage 1, Isolated) | `app/styles.css` | `document_start` | Single Win11 Fluent Light Classic Outlook stylesheet (`tco-*` tokens & classes, collapsible `.tco-folder-heading`, `content-visibility: auto` rows, `tco-boot` / `tco-ready` root visibility rules). / 單一 Win11 Fluent 淺色傳統版 Outlook 樣式表、可摺疊資料夾標題與啟動遮罩規則。 |
| Content Script (Stage 1, Isolated) | `app/preload.js` | `document_start` | Reads `localStorage['tco-preload-cache']`, applies `tco-boot` (and `tco-lang-zh`) before first paint, locks initial `document.title` if `disguiseTab` is enabled, and clears `tco-boot` after a 10s failsafe. / 於首次繪製前套用防閃爍遮罩與標題鎖定，並設 10 秒防卡死保險。 |
| Content Script (Stage 1, `MAIN`) | `app/net-tap.js` | `document_start` (`world: "MAIN"`) | Passive Relay/GraphQL (`fetch`/`XHR`) and `<script type="application/json" data-sjs>` tap with ring buffer, `tco-net-tap-ready` handshake, 8s initial `MutationObserver` auto-disconnect, and zero-clone `rawText` bridging (Home, Following, `BarcelonaLikedPageViewerQuery`, Search, Replies, Slide DM, and mutations). / `MAIN` 世界被動網絡攔截器，含環狀緩衝、就緒握手與零複製 `rawText` 橋接。 |
| Stage 2, #1 | `app/config.js` | `document_end` | Defines `TCO.CACHE_KEY`, `TCO.VERSION`, `TCO.VERSION_DISPLAY`, `TCO.getBuildVersion()`, `TCO.isDevBuild()`, `TCO.isBetaActive()`, `TCO.DEFAULT_CONFIG` (10 keys), `TCO.AVATAR_PALETTE`, pure helpers (`hashColor`, `escapeHtml`, `linkify`, `formatDuration`, `parseCompactCount`, `computeBucket`, `formatTimestamp`, `deriveSubject`, `derivePreview`), and `TCO.I18N` (`en`, `zh-Hant`) + `TCO.I18N.register(ns, dictByLang)`. / 定義版本與 `-dev`/Beta 門控、預設設定、格式化工具與可擴充雙語字典。 |
| Stage 2, #2 | `app/schema.js` | `document_end` | Pure schema normalization & validation (`SCHEMA_VERSION = '1.0'`, `createPostRecord`, `hasPostChanged`, `preserveVideoPosters`, `dmMessageSignature`, `mergeDmHistory`). / 純結構驗證與標準化貼文、影片海報保留與 DM 歷史合併演算法。 |
| Stage 2, #3 | `app/extractors/relay-parser.js` | `document_end` | Normalizes Meta Relay/GraphQL & split-preloader JSON (`BarcelonaPostPageTargetQuery`, `BarcelonaPostPageDownwardQuery`, `BarcelonaLikedPageViewerQuery`, Home/Following/Search/Quoted posts, pagination `replyPageInfo`, and Slide DM `get_slide_mailbox_*` / `SlideThread` / `SlideMessage`) into canonical batch payloads for `TCO.Store.ingestBatch()`. / 解析 Meta Relay／GraphQL 與分離式預載／Slide 私訊結構並輸出標準化批次資料。 |
| Stage 2, #4 | `app/core/icons.js` | `document_end` | Defines `TCO.Icons` SVG registry (`TCO.Icons.get(name)`) covering all Ribbon/titlebar/action icons, Style B Outlook × `@` branding icon, Threads card icons, and Fluent 16px folder icons. / 集中管理所有 Outlook 與導覽列 SVG 圖示。 |
| Stage 2, #5 | `app/core/dom.js` | `document_end` | Defines `TCO.Dom`: `setHtml`, `patchKeyedChildren`, `preserveScroll`, and button feedback helpers (`flashButtonState`, `restoreButtonState`). / 提供差異 HTML 寫入、鍵值子節點更新、捲動維持與按鈕即時回饋工具。 |
| Stage 2, #6 | `app/core/store.js` | `document_end` | Defines `TCO.Store`: normalized `entities` + `collections` (`feedsByKey.{for_you,following,liked,saved}`) + `pending` + `ui`, unified `ingestBatch()`, memory eviction cap, `exportStandardJson()`, `getVisiblePosts` / `getFolderFeedIds()`, `navGen` race guard, and `requestAnimationFrame` slice subscriptions. / 統一標準化狀態容器、分路由快取桶、`ingestBatch()` 與 `rAF` 切片通知。 |
| Stage 2, #7 | `app/core/view-registry.js` | `document_end` | Defines `TCO.ViewRegistry` (`register`, `get`, `all`, `findActionHandler`, `findActionOwner`) for pluggable view modules (`{ id, ingest?, getStatusSummary?, renderList, renderReading, actions, onKeydown?, onLeave? }`). / 可擴充檢視模組註冊表與動作路由。 |
| Stage 2, #8 | `app/extractors/dom-utils.js` | `document_end` | Defines `TCO.ExtractUtils`: shared DOM helpers (`isForeign('#tco-app-root')`, `ownedBy`, `controlLabel`, bilingual regex constants), shared node-index `Map` caches, and `pruneCaches()`. / 共用 DOM 隔離輔助函式、雙語正則與節點快取清理。 |
| Stage 2, #9 | `app/extractors/feed-adapter.js` | `document_end` | Defines `TCO.FeedAdapter`: receives `tco-net-tap` messages into `TCO.RelayParser` + `TCO.Store.ingestBatch()`, fetches background permalink replies & cursor pagination (`fetchPostDetailReplies`, `fetchMorePostReplies`), drives zero-reload native SPA switching (`navigateFeed`, including `0x0` collapsed-sidebar anchors), `/liked` SSR fallback (`fetchLikedFeedFromHtml`), `toggleLike` (numeric `pk`), `replyToPost`/`createNewPost` (`-dev` + Beta), and `getLiveVideo`. / 動態牆攔截匯入、背景回覆分頁、零重載原生 SPA 切換與互動轉接器。 |
| Stage 2, #10 | `app/extractors/dm-adapter.js` | `document_end` | Defines `TCO.DmAdapter` (`-dev` + Beta only): fetches `/messages` Slide DM inbox/thread JSON into `TCO.Store`, provides `navigateMessages`, `openDmThread`, `loadOlderDm`, `scrollDmLatest`, Lexical-safe `sendDm`, and two-step `unsendDm`. / 私訊預載與列表／對話擷取、Lexical 安全回覆與兩段式收回驅動（限 `-dev`）。 |
| Stage 2, #11 | `app/extractors/index.js` | `document_end` | Defines `TCO.Extractor` facade: assembles `snapshotPage()` (with `feedKind`, `rawText` fallback, and periodic `pruneCaches()`) and exposes extractor & navigation methods. / 統一擷取器門面，封裝 `snapshotPage()` 與全部操作方法。 |
| Stage 2, #12 | `app/nav/registry.js` | `document_end` | Defines `TCO.Nav` declarative registry: `RAIL_ITEMS` (`mail`, `dm`, `contacts`, `todo`), `FOLDER_SECTIONS` (`favorites`: `for_you`, `following`, `liked`, `saved`, `dm`; `mailbox`: `attachments`, `priority`, `trending`, `suggested`, `sent`, `drafts`, `deleted` — zero duplicate IDs), and single-source-of-truth `getVisiblePosts(store, folderId, options)`. / 宣告式導覽軌與資料夾註冊表，統一徽章與清單篩選來源。 |
| Stage 2, #13 | `app/views/video-mirror.js` | `document_end` | Defines `TCO.VideoMirror`: MSE `captureStream` / `mozCaptureStream` live video state machine (`toggle`, `toggleMute`, `toggleFullscreen`, `detach`, `reattach`, `stop`, `pauseBackgroundVideos`). / 獨立 MSE 串流影片鏡像播放器與背景影片暫停控制。 |
| Stage 2, #14 | `app/views/chrome-view.js` | `document_end` | Defines `TCO.ChromeView`: Title Bar, Classic Outlook Ribbon (`File`, `Home`, `Send / Receive`, `Folder`, `View`, `Help` + official Home groups only), unified `renderStatus()`, Dropdown Menus, Help Modal (`-dev`-only Beta shortcuts/toggle), Media Lightbox, and Toast notifications. / 外框元件（標題列、官方功能區、統一狀態列、下拉選單、說明視窗、燈箱與提示）。 |
| Stage 2, #15 | `app/views/nav-view.js` | `document_end` | Defines `TCO.NavView`: renders `#tco-rail` from `TCO.Nav.RAIL_ITEMS` and `#tco-folders` from `TCO.Nav.FOLDER_SECTIONS` with collapsible `.tco-folder-heading` buttons, live badges, build version label, and release gating (omitting `dm` & `drafts` when `!TCO.isDevBuild()`). / 渲染左側導覽軌與可摺疊資料夾樹（含正式版 `-dev` 入口隱藏）。 |
| Stage 2, #16 | `app/views/feed-view.js` | `document_end` | Registers `'feed'` in `TCO.ViewRegistry` (`TCO.FeedView`): renders feed & mailbox filter folders, Focused/Other tabs, date buckets, targeted row patching, Safe-Landing blank pane, detail + nested replies (`Load replies` / `Load more replies`), media blur/click-to-unlock/Lightbox/videoMirror, and `-dev` Beta compose overlay. / 動態牆、回覆串與條件式撰寫疊層檢視模組。 |
| Stage 2, #17 | `app/views/dm-view.js` | `document_end` | Registers `'dm'` in `TCO.ViewRegistry` (`TCO.DmView`): `-dev` Beta DM thread list & virtualized `.tco-dm-view` chat, scroll-anchored load-older, Lexical-safe quick reply, two-step inline Unsend, and `onLeave` video cleanup. / 私訊對話清單與閱讀窗格檢視模組（限 `-dev` Beta）。 |
| Stage 2, #18 | `app/views/sidebar-view.js` | `document_end` | Registers `'sidebar'` in `TCO.ViewRegistry` (`TCO.SidebarView`): renders `Trending` & `Suggested` folders and reading cards + `sidebar-open` / `sidebar-follow` actions. / 熱門趨勢與推薦追蹤檢視模組。 |
| Stage 2, #19 | `app/views/contacts-view.js` | `document_end` | Registers `'contacts'` and `'todo'` in `TCO.ViewRegistry` (`TCO.ContactsView`): renders People directory derived from `TCO.Store` and Flagged/To-Do list reusing `TCO.FeedView`. / 連絡人名錄與已標記待辦事項檢視模組。 |
| Stage 2, #20 | `app/views/shell.js` | `document_end` | Defines `TCO.MailboxView`: thin orchestrator owning `store`, `videoMirror`, `navView`, `chromeView`, `#tco-app-root`, delegated events, `navGen`-guarded routing & `ingestSnapshot`, action dispatch via `TCO.ViewRegistry`, native composer handoff in release builds, and `feedOrder` getter for `runtime.js`. / 精簡協調殼層，負責路由切換、快照分派、事件委派與動作分流。 |
| Stage 2, #21 | `app/runtime.js` | `document_end` | Defines `TCO.Runtime` (`setEnabled`, `setOption`, `resync`, `getView`): loads `chrome.storage.sync`, syncs `tco-preload-cache`, maintains tab title & Outlook SVG favicon (`MutationObserver`), watches `document.body` mutations + 800ms `location.href` SPA polling, pauses background videos when hidden, suspends/resumes cleanly on `/messages` in release builds, and handles `chrome.runtime.onMessage` + `chrome.storage.onChanged`. / 管理啟動生命週期、設定持久化、分頁偽裝、SPA 監聽、正式版 `/messages` 自動暫停與跨腳本訊息。 |
| Action Popup | `popup/popup.html`, `popup.css`, `popup.js` | On toolbar click | Bilingual Fluent Light popup reading/writing `chrome.storage.sync`, probing active Threads tab via `TCO_GET_STATE`, broadcasting `TCO_PATCH_CONFIG`, displaying `version_name || version`, and hiding `enableBetaFeatures` in non-`-dev` builds. / 工具列設定彈窗，負責同步設定、查詢狀態與正式版隱藏 Beta 開關。 |
| Assets | `assets/icon-{16,48,128}.png` | Extension icons | Style B (Outlook envelope × `@`) toolbar and store icons referenced in `manifest.json` and `popup/popup.html`. / 擴充功能圖示資產。 |

> **Dependency Rule / 依賴規則**: Never reorder `content_scripts[1].js` in `manifest.json`. Each layer depends strictly on earlier layers in the 21-file DAG (`config` & `schema` → `relay-parser` → `core/*` → `extractors/*` → `nav/registry` → `views/*` → `views/shell` → `runtime`).
> 嚴禁任意調動 `manifest.json` 中 21 個 `document_end` 腳本的 DAG 載入順序。

---

## 2. Declarative Navigation, Dev-Only Gate & Shared Contracts / 宣告式導覽、開發版門控與共用契約

### `TCO.Nav` Declarative Registry (`app/nav/registry.js`)
- **`RAIL_ITEMS`**: `mail` (`viewType: 'feed'`), `dm` (`viewType: 'dm'`, `targetFolder: 'dm'`, hidden when `!TCO.isDevBuild()`), `contacts` (`viewType: 'contacts'`), `todo` (`viewType: 'todo'`). Active state is computed via `item.isActive(store)` and is decoupled from `store.readingOverlay`.
- **`FOLDER_SECTIONS`** (zero duplicate IDs across sections; both sections are collapsible via `.tco-folder-heading` + `store.collapsedSections`):
  - `favorites`:
    - `for_you` (`For You` / `為你推薦`, route `/`, `feedKind: 'for_you'`, `showInboxTabs: true`, unread badge)
    - `following` (`Following` / `追蹤中`, route `/following`, `feedKind: 'following'`, unread badge)
    - `liked` (`Liked` / `已讚好`, route `/liked`, `feedKind: 'liked'`, count badge)
    - `saved` (`Saved` / `已儲存`, route `/saved`, `feedKind: 'saved'`, count badge)
    - `dm` (`Direct Messages` / `私訊`, route `/messages/`, `viewType: 'dm'`, unread/thread count badge; `-dev` build only)
  - `mailbox` (section label = `config.accountEmail`):
    - `attachments` (`Attachments` / `含附件`, predicate: media or link cards)
    - `priority` (`Priority` / `重要追蹤`, predicate: flagged or high engagement)
    - `trending` (`Trending` / `熱門趨勢`, `viewType: 'sidebar'`, `sidebarKind: 'trending'`)
    - `suggested` (`Suggested` / `推薦追蹤`, `viewType: 'sidebar'`, `sidebarKind: 'suggested'`)
    - `sent` (`Sent` / `已傳送`, predicate: `store.sentIds`)
    - `drafts` (`Drafts` / `草稿`, `isOverlay: 'compose'`; `-dev` build only)
    - `deleted` (`Deleted` / `已刪除`, `includeDeleted: true`, predicate: `store.deletedIds`)
- **Single Source of Truth**: Both folder badges (`getBadge(store)`) and list rendering (`feed-view.js`, `contacts-view.js`) MUST call `TCO.Nav.getVisiblePosts(store, folderId, options)`.
- **Navigation Race Guard (`navGen`)**: `shell.js` increments `store.nextNavGen()` and tracks `_pendingNav` on explicit folder/DM switches so stale snapshots from the previous Threads route never overwrite or pull the user back.

### Dev-Only Feature Gate (`TCO.isDevBuild()` & `TCO.isBetaActive()`) / 開發版限定功能門控
- Defined in `app/config.js`:
  - `TCO.isDevBuild()`: returns `TCO._forceDevBuild` when boolean (for unit tests), otherwise checks `/-dev\b/i.test(TCO.VERSION_DISPLAY || TCO.VERSION || manifest?.version_name || '')`.
  - `TCO.isBetaActive(cfg)`: returns `Boolean(cfg?.enableBetaFeatures)` (controls Direct Messages Beta opt-in across both release and `-dev` builds without affecting core feed/reading features).
- **Release vs. `-dev` Behavior**:
  - **Direct Messages (Beta)**: Controlled by `TCO.isBetaActive(cfg)` (`enableBetaFeatures: false` by default). The Beta toggle is available in Popup, View menu, and Help modal; turning it on unlocks the `dm` rail/folder, tiered background DM polling (8s/30s/60s), unread badges, and tab title indicator; turning it off stops DM polling immediately, clears unread title prefixes, and auto-suspends the overlay on `/messages`.
  - **Dev-Only Features (`TCO.isDevBuild()`)**: Release builds keep `drafts`, in-app `compose-reply` / `N` / `R` shortcuts, and `[TCO-DM-SHAPE]` diagnostic logging strictly disabled, routing `New email` / `N` directly to Threads' native composer. `-dev` builds (via `npm run bump:dev`) unlock in-app Compose/Reply testing and `[TCO-DM-SHAPE]` diagnostics.

### `DEFAULT_CONFIG` Parity Contract / 預設設定一致契約

`DEFAULT_CONFIG` is declared in **three** files and **MUST remain byte-for-byte key/value identical** across all three:
1. `app/worker.js` (`DEFAULT_CONFIG`)
2. `app/config.js` (`TCO.DEFAULT_CONFIG`)
3. `popup/popup.js` (`DEFAULT_CONFIG`)

以下 10 個設定鍵值於上述三個檔案中**必須完全一致**：

| Key | Default Value | Type | Description (EN / 繁中) |
|---|---|---|---|
| `enabled` | `true` | `boolean` | Global Classic Mail workspace overlay toggle / 全站啟用經典郵件工作區介面 |
| `blurMedia` | `true` | `boolean` | Blur images, link thumbs & videos by default / 預設模糊圖片、縮圖與影片 |
| `hoverPeek` | `true` | `boolean` | Slightly reveal blurred media on hover / 滑鼠懸停時微預覽模糊媒體 |
| `disguiseTab` | `true` | `boolean` | Mask browser tab title & SVG favicon / 偽裝瀏覽器分頁標題與圖示 |
| `blankReadingOnStart` | `true` | `boolean` | Start with a blank reading pane until a post is selected / 啟動時保持右側閱讀窗格空白 |
| `enableBetaFeatures` | `false` | `boolean` | Opt-in gate for Direct Messages (Beta) (and in-app Compose/Reply on `-dev` builds; keep key parity everywhere) / 私訊 DM（Beta）功能開關（於 `-dev` 建置同時解鎖內建發文；三檔鍵值須保持一致） |
| `accountEmail` | `'work@company.com'` | `string` | Mailbox account address shown in folder tree, profile tooltip & stock tab title / 顯示於資料夾樹、個人頭像提示與預設分頁標題的帳號電郵 |
| `displayName` | `'Current User'` | `string` | Recipient display name in reading pane & profile badge initial / 閱讀窗格收件者顯示名稱與頭像字首 |
| `tabTitle` | `'Inbox - Mail'` | `string` | Custom tab title (stock titles `'Inbox - Mail'`, `'收件匣 - 郵件'`, `'郵件 - 收件匣'` auto-expand with `accountEmail`) / 自訂分頁標題（內建預設值會自動帶入帳號電郵） |
| `uiLang` | `'en'` | `'en' \| 'zh-Hant'` | Active UI language / 目前介面語言 |

### Preload Cache (`localStorage`) & Root Classes / 預載快取與根元素類別
- Storage key: `tco-preload-cache` (`TCO.CACHE_KEY`), storing `{ enabled, disguiseTab, tabTitle, uiLang }`.
- `document.documentElement` classes:
  - `tco-boot`: Applied by `app/preload.js` at `document_start`, removed once `app/runtime.js` mounts (or after 10s failsafe).
  - `tco-ready`: Applied while overlay is mounted and active.
  - `tco-lang-zh`: Applied when active and `uiLang === 'zh-Hant'`.

### Runtime Message Contracts / 執行期訊息契約

All messages travel over `chrome.tabs.sendMessage` → `chrome.runtime.onMessage` (handled in `app/runtime.js`):

| Message Type | Sender(s) / 發送端 | Request Payload / 請求格式 | Response / 回應格式 | Behavior (EN / 繁中) |
|---|---|---|---|---|
| `TCO_PATCH_CONFIG` | `app/worker.js`, `popup/popup.js` | `{ type: 'TCO_PATCH_CONFIG', patch: Partial<Config> }` | `{ ok: true }` | Merges `patch`, updates `tco-preload-cache`, enables/disables or re-renders `MailboxView` and tab disguise. Also triggered via `chrome.storage.onChanged` (`sync`). / 套用部分設定更新、刷新快取與介面，並與 `chrome.storage.sync` 變更監聽互補。 |
| `TCO_GET_STATE` | `popup/popup.js` | `{ type: 'TCO_GET_STATE' }` | `{ enabled: boolean, itemCount: number }` | Probes active Threads tab (`view?.feedOrder?.length || 0`) so popup renders live connection status and synced item count. / 供彈窗查詢目前分頁連線狀態與已同步項目數。 |

### Host Scope & Commands / 網域與快速鍵契約
- Host patterns (identical across `manifest.json`, `app/worker.js`, `popup/popup.js`):
  - `https://www.threads.com/*`, `https://threads.com/*`, `https://www.threads.net/*`, `https://threads.net/*`
- Manifest command: `toggle-mailbox-view` (`default: "Alt+Shift+O"`, `mac: "MacCtrl+Shift+O"`).

---

## 3. Critical Threads SPA & DM Invariants / 關鍵 Threads SPA 與私訊 (DM) 不變量

Do **not** break any of the following invariants when modifying `app/schema.js`, `app/extractors/*`, `app/views/*`, or `app/runtime.js`:

修改核心模組時，**絕對不可破壞**以下五項不變量：

### 3.1 Virtualized `[role="grid"]` History Overlap Merge / 虛擬化訊息網格重疊合併 (`-dev` DM)
- **Why**: Threads Direct Messages (`/messages/t/<ID>`) mounts only a virtualized slice (~20 rows) inside `[role="grid"]`. Simply replacing the array on each scrape loses newer messages when scrolling up, or loses older messages when scrolling down.
- **Invariant (`TCO.Schema.mergeDmHistory` + `app/views/dm-view.js`)**:
  1. Each message is keyed by `dmMessageSignature` (`kind`, `isSelf`, `text`, media URLs/posters, shared post URLs joined by `\x1f`).
  2. `mergeDmHistory(existing, incoming, preferPrepend)` executes in strict 5-stage priority:
     - **Stage 1 (In-window slice)**: If `incoming[0]` and `incoming[last]` match inside `existing` within `±4` length tolerance, replace that span in place (preserves Unsend deletions and normal re-scrapes).
     - **Stage 2 (Prepend overlap)**: Tail of `incoming` overlaps head of `existing` (scrolled up / loaded older).
     - **Stage 3 (Append overlap)**: Head of `incoming` overlaps tail of `existing` (new message / scrolled down).
     - **Stage 4 (Contiguous anchor)**: Longest contiguous overlap `>= 2` messages stitches head and tail.
     - **Stage 5 (Disjoint fallback)**: Prepends when `preferPrepend` is true (within `dmOlderWindowUntil` = 4500ms after `pullOlderDm`), otherwise appends.
  3. During in-place `.tco-dm-view` updates in `app/views/dm-view.js`, preserve the user's scroll position via `scroller.scrollTop = prevTop + (scroller.scrollHeight - prevH)` and never destroy `#tco-dm-input` focus or draft text.

- **中文重點**：Threads 私訊的 `[role="grid"]` 僅掛載約 20 筆虛擬化視窗切片。必須維持 `mergeDmHistory` 的五階段重疊合併邏輯、`dmOlderWindowUntil`（4500ms）前置優先視窗、`.tco-dm-view` 原地更新（不破壞輸入框），以及載入舊訊息後的 `scrollTop` 補償。

### 3.2 Lexical-Safe Quick Reply & Single Enter Keydown / Lexical 安全快速回覆與單次 Enter 送出 (`-dev` DM)
- **Why**: Threads DM uses a Meta Lexical `contenteditable` editor (`[role="textbox"][contenteditable="true"]`). Lexical reconciles DOM text asynchronously after `document.execCommand('insertText')`; checking `textContent` synchronously and firing a fallback `paste` immediately causes duplicated messages, and firing multiple Enter events causes duplicate sends.
- **Invariant (`app/extractors/dm-adapter.js` `sendDm` & `app/views/dm-view.js`)**:
  1. `#tco-dm-input` keydown handler in `app/views/dm-view.js` MUST guard `!e.shiftKey && !e.isComposing && !e.repeat` and call `preventDefault()` + `stopPropagation()`.
  2. `sendDm(text)` maintains a `sendLocked` re-entrancy guard (450ms cooldown) and defers focus/selection by 25ms.
  3. Inserts via `document.execCommand('insertText', false, clean)`, then **waits 55ms for Lexical async DOM reconciliation** before testing `!(box.textContent || '').trim()`.
  4. Only if the editor is still empty after 55ms does it dispatch a synthetic `ClipboardEvent('paste')` with `DataTransfer` (waiting another 60ms before submitting).
  5. Submission clicks an adjacent enabled native `Send`/`傳送`/`發送` button if present; otherwise dispatches a **single** `KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })` (never duplicate `keypress`/`keyup` Enter submits), then blurs and calls `scrollDmLatest()` after 60ms.

- **中文重點**：Threads 私訊輸入框為 Lexical 編輯器。必須保留 `sendLocked` 防重複鎖、`execCommand('insertText')` 後 **等待 55ms 非同步調和** 才於空內容時觸發 `paste` 備援，以及「優先點擊原生傳送鈕、否則僅派發單次 `Enter` `keydown`」機制，避免雙重貼字或重複送出。

### 3.3 Two-Step Unsend Without Dispatching Escape / 兩段式收回且嚴禁派發 Escape (`-dev` DM)
- **Why**: `app/views/shell.js` registers a global capture-phase `keydown` listener for `Escape` (to close Lightbox, Help modal, and dropdown menus), and Threads' native modal/menu stack listens for `Escape` globally. Dismissing Threads' popup menu by calling `moreBtn.click()` avoids unintended global `Escape` side effects.
- **Invariant (`app/views/dm-view.js` + `app/extractors/dm-adapter.js` `unsendDm`)**:
  1. UI requires two steps: first click arms `store.dmUnsendingId` (3.5s auto-reset timer, showing confirm/cancel controls); second click executes `unsendDm(msgId)`.
  2. `unsendDm(msgId)` dispatches `mouseover` on the cached DM row (`dmRowIndex`), clicks the row's `More` / `More options` (`更多` / `更多選項`) control, polls (up to 750ms) for the `Unsend` / `收回` menu item, clicks it, and polls (up to 650ms) for the confirmation button inside `[role="dialog"]` / `[role="alertdialog"]`.
  3. If the menu item is not found, dismiss the menu by calling `moreBtn.click()` — **NEVER** dispatch a synthetic `KeyboardEvent('keydown', { key: 'Escape' })`.

- **中文重點**：收回訊息採 3.5 秒兩段式確認；原生端失敗關閉選單時只能再次點擊 `moreBtn.click()`，**絕對不可派發虛擬 `Escape` 鍵**，以免干擾全域 `Escape` 鍵盤監聽器或原生彈窗狀態。

### 3.4 MSE Live Video Mirroring / MSE 即時影片串流鏡像
- Threads `<video>` elements frequently use `blob:` MSE sources that cannot be re-fetched via URL.
- `app/extractors/feed-adapter.js` & `app/extractors/dm-adapter.js` index live video nodes in `videoNodeIndex` (`liveKey`); `app/schema.js` preserves poster frames via `preserveVideoPosters`.
- `app/views/video-mirror.js` (`TCO.VideoMirror`) mirrors streams using `orig.captureStream()` / `mozCaptureStream()` onto `.tco-live-video-el`, keeping `orig.muted = true` initially, detaching/reattaching seamlessly across same-post re-renders (`detach()` / `reattach()`), pauses hidden background `<video>` nodes on `visibilitychange`, and calls `stop()` on view leave (`onLeave`), navigation, or unmount.

### 3.5 DOM Isolation & SPA Resilience / DOM 隔離與 SPA 穩定性
- All extension DOM MUST remain inside `#tco-app-root`. Every query in `app/extractors/*` MUST filter out `#tco-app-root` (`ExtractUtils.isForeign`) and `[hidden]` ancestors.
- `app/runtime.js` ignores mutations originating inside `#tco-app-root`, cleanly unmounts/remounts `#tco-app-root` if the SPA clears `document.body`, polls `location.href` every 800ms to catch pushState transitions (`for_you` ↔ `following` ↔ `liked` ↔ `saved` ↔ `detail` ↔ `dm`), and suspends the overlay cleanly on `/messages` in non-`-dev` builds (auto-remounting when navigating away).

---

## 4. Clean-Room & UI Boundaries / 潔淨室與介面邊界規範

1. **Single Theme & Trademark-Safe Copy / 單一主題與合規文案原則**：Classic Desktop Mail workspace — **Windows 11 Fluent Light** only. Keep all user-facing UI strings (`manifest.json`, `app/config.js`, `popup/`, `PRIVACY.md`) free of `Microsoft`, `Outlook`, `Exchange`, or `M365` trademarks (Windows system font fallback `'Microsoft JhengHei UI'` in CSS excepted). Do not introduce alternate themes, dark mode palettes, or unrelated mail-client skins.
2. **Official Outlook Ribbon Labels Only / 僅使用官方 Outlook 功能區標籤**：
   - Tabs: `File` (`檔案`), `Home` (`常用`), `Send / Receive` (`傳送/接收`), `Folder` (`資料夾`), `View` (`檢視`), `Help` (`說明`).
   - Home Groups: `New` (`新增`), `Delete` (`刪除`), `Respond` (`回應`), `Quick Steps` (`快速步驟`), `Move` (`移動`), `Tags` (`標記`), `Find` (`尋找`), `Speech` (`語音`), `Language` (`語言`).
   - Strictly never introduce organization-specific, internal workplace, or non-official custom Ribbon labels.
3. **100% Clean-Room & MIT Licensed / 潔淨室原創與 MIT 授權**：All code, styles, icons, and docs must be original work licensed under MIT (`Copyright (c) 2026 derekloomo`). Never copy code from or link to unlicensed third-party repositories.
4. **Zero Secrets & Privacy First / 零機密外洩**：Never hardcode personal accounts, tokens, cookies, or corporate identities. Never add external analytics/CDNs or outbound requests outside Threads' own origin; keep `host_permissions` limited strictly to `threads.com` and `threads.net`.
5. **File Hygiene / 檔案整潔**：
   - Save all text files as **UTF-8 without BOM**.
   - Never commit `dist/`, `node_modules/`, `chrome-extension/`, `*.old`, `AGENTS.local.md`, `*.log`, `.DS_Store`, or `Thumbs.db`.
   - Maintain bilingual support (`en` + `zh-Hant`) for any new user-facing string in `app/config.js` (`TCO.I18N` / `TCO.I18N.register`) and `popup/popup.js` (`STRINGS`).

---

## 5. Verification, Packaging & Manual Browser QA / 驗證、封裝與手動瀏覽器 QA

### Automated CLI Checks (Node.js `>= 22.2`) / 自動化命令列驗證

```bash
# Validate manifest.json, version match with package.json,
# referenced files, syntax-check app/**/*.js & popup/**/*.js,
# run 21-script + MAIN-world node:vm smoke tests, i18n parity, and 16 offline fixtures
npm run check

# Run verify() and package root runtime files into:
#   dist/threads-outlook-v<version>.zip
#   dist/threads-outlook.zip
npm run build

# Sync package.json version into manifest.json & app/config.js (or bump semver + sync)
npm run sync-version
npm run bump:dev     # 1.5.0.N + version_name: "1.5.0-dev.N (MMDD-HHMM)"
npm run bump:patch   # also: bump:minor, bump:major
```

> **Packager Exclusions / 封裝排除規則**: `tools/pack.mjs` packages root runtime files (`manifest.json`, `app/`, `popup/`, `assets/`, `LICENSE`) while automatically skipping `*.old`, `*.md`, `tools/`, dotfiles, and `Thumbs.db`.

### Automated GitHub Actions Release (`.github/workflows/release.yml`) / GitHub Actions 自動發佈流程

- **Triggers / 觸發條件**: Pushing any `v*` tag (`vX.Y.Z` matching `package.json` and `manifest.json`) or manual `workflow_dispatch`.
- **Pipeline / 執行流程**: Runs on `ubuntu-latest` with Node.js `22` (`permissions: contents: write`), verifies tag parity against `package.json`, runs `npm run check` and `npm run build`, extracts matching release notes from `CHANGELOG.md` (with fallback to `--generate-notes`), uploads `dist/*.zip` as a workflow artifact (`threads-outlook-dist`), and on `v*` tags creates or updates (`--clobber`) the GitHub Release attaching `dist/threads-outlook-vX.Y.Z.zip` and `dist/threads-outlook.zip`.

### Manual Browser QA Checklist / 手動瀏覽器驗收清單

Run through these checks in Chrome and/or Edge (Load Unpacked → repository root containing `manifest.json`) before any release:

- [ ] **Boot & Disguise / 啟動與分頁偽裝**：Open `https://www.threads.com/`; verify zero native-UI flash (`tco-boot` → `tco-ready`), Outlook SVG favicon, and disguised tab title.
- [ ] **Release Gating & Native Handoff / 正式版門控與原生切換**：On a release build (`!TCO.isDevBuild()`), verify Beta toggle, DM rail/folder, and Drafts are hidden; click `New email` or press `N` to switch cleanly to Threads' native composer; visit `/messages` and verify the overlay suspends cleanly and restores automatically when returning to feeds.
- [ ] **Popup & Language Switch / 彈窗與雙語切換**：Open toolbar popup; verify live connection status + item count; switch `English` ↔ `繁體中文` and confirm Ribbon, folders, reading pane, and timestamps update immediately.
- [ ] **Functional Left Nav Bar & Real Threads Routes / 功能性左側導覽列與真實動態路由**：Click `For You / 為你推薦` (`/`), `Following / 追蹤中` (`/following`), `Liked / 已讚好` (`/liked`), and `Saved / 已儲存` (`/saved`); verify zero full-page reload SPA switching and that each loads its real Threads content into its own feed bucket without wiping other folders; toggle collapsible section headers (`Favorites` / account email).
- [ ] **Feed, Filtering & Sorting / 動態牆、篩選與排序**：Verify date buckets, `Focused` / `Other` tabs, `Filter` (`Has Attachments`), `Sort` (`By Likes`, `By Replies`), search box, `↑`/`↓` (`k`/`j`) navigation, and infinite scroll (`Load more messages`).
- [ ] **Replies, Sidebar, Contacts & To Do / 回覆串、側邊欄、連絡人與待辦事項**：Click `Load replies` to expand nested replies in place without scroll jump, test `Load more replies` cursor pagination, test Like/Repost/Copy Link, check `Trending` and `Suggested` folders, and verify `Contacts` and `To Do` rail views.
- [ ] **Privacy Blur, Lightbox & MSE Video / 模糊遮罩、燈箱與影片**：Confirm media is blurred by default, hover peek works, `Space` toggles reveal/hide, single-clicking an image unlocks it temporarily (re-blurring on post switch), clicking revealed images opens Lightbox (`←`/`→`/`Esc`), `Esc` cleanly closes Lightbox/Help/Menus, and `blob:` videos mirror cleanly via play/pause/seek/mute/fullscreen and pause when backgrounded.
- [ ] **Global Toggle (`Alt+Shift+O`) / 全站開關**：Press `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS); verify clean unmount back to native Threads with original title/favicon restored, and press again to re-enable.
- [ ] **[Dev-build only (`-dev`)] Beta Posting & Direct Messages (`/messages`) / 僅限 `-dev` 開發版測試**：Enable Beta features on a `-dev` build; test `New` (`N`) / `Reply` (`R`) compose with image attachments; switch to `Direct Messages` (`/messages/t/<ID>`), scroll up to load older messages cleanly, send a reply (`Enter` sends once; `Shift+Enter` adds newline; IME composition does not send), and verify two-step **Unsend** (`Unsend` → `Confirm Unsend?`).

---

## 6. Contributing & Verification Gate / 貢獻規範與驗證關卡

- **Pull Request Workflow**：Open pull requests against the active integration branch (`dev`) rather than committing directly to `main`; keep commits focused and atomic.
- **Verification Gate**：Run `npm run check` before committing any change and ensure all syntax, config/i18n parity, VM smoke, and offline fixture checks pass. Only run `npm run build` when producing distribution zip archives.
- **Repository Hygiene**：Inspect `git status` and `git diff` prior to staging to ensure no `.env` files, secrets/tokens, local backups (`*.old`), untracked local notes (`AGENTS.local.md`), or packaged `.zip` artifacts are committed.
