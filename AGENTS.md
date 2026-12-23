# AGENTS.md — Architecture & Contributor Contract / AI 代理與貢獻者工程契約

This document defines the exact architecture, module contracts, invariants, and verification rules for **Working with Threads** (`threads-outlook`). Read this file completely before making any changes.

本文件定義 **Working with Threads**（`threads-outlook`）的完整架構、模組契約、關鍵不變量與驗證規範。進行任何修改前請務必詳閱。

---

## 0. Core Product Principle — Native Threads Parity First / 核心產品原則：跟貼原生 Threads（最高優先級）

1. **Native Threads Parity First (`跟貼原生 Threads`)**: Every functional behavior — Relay/GraphQL payload parsing, mutations (Like, Repost, Save, Reply, Forward), pagination, feed ordering (`/saved`, `/liked`, replies), nested reply hierarchy, media/GIF/sticker rendering, and DM features — **MUST** follow real native Threads server APIs and observed production behavior as the authoritative source of truth.
2. **Presentation-Only Disguise (`外觀層偽裝`)**: Mail-workspace styling (`classic-mail` / `modern-inbox`) applies strictly to the UI/presentation layer. Never guess undocumented endpoints, fake frontend-only mutations without server sync, or silently reorder/strip native Threads semantics without explicit user opt-in.
3. **Payload-First Investigation (`封包優先排查`)**: Whenever Threads changes a response shape or behavior, inspect real captured payloads first, then update `app/extractors/relay-parser.js` / `app/extractors/feed-adapter.js` / `app/extractors/dm-adapter.js` together with offline regression fixtures in `tools/verify.mjs`.

1. **跟貼原生 Threads 為最高原則**：所有功能行為——包括 Relay／GraphQL 封包解析、互動寫入（讚好／轉發／收藏／回覆／轉寄）、分頁游標、列表排序（`/saved`、`/liked`、回覆）、巢狀回覆層級、媒體／GIF／貼圖渲染與私訊（DM）——**必須**以真實原生 Threads 伺服器 API 與實測行為作為唯一權威依據。
2. **僅於介面層套用郵件風格**：工作區主題（`classic-mail`／`modern-inbox`）只負責視覺呈現；嚴禁猜測未驗證端點、以純前端假狀態取代伺服器同步，或在使用者未主動選擇下擅自改寫原生排序與語意。
3. **實測封包優先**：每當 Threads 調整回傳結構或行為時，先檢查實際攔截封包，再同步更新解析器／轉接器並補上 `tools/verify.mjs` 離線回歸測試。

---

## 1. Module Map, Script Load Order & Data Pipeline / 模組對應表、載入順序與資料管線

All extension code lives at the repository root (`manifest.json`, `app/`, `popup/`, `assets/`) with **zero bundler and zero external dependencies**. Content scripts attach to the shared `window.TCO` namespace via IIFE wrappers and load in a strict 21-file DAG order under `content_scripts[1].js`.

**Normalized Data Pipeline**: `app/net-tap.js` (`MAIN` world) passively intercepts GraphQL/Relay responses and `<script type="application/json" data-sjs>` SSR preloaders via zero-clone `rawText` bridging → `app/extractors/feed-adapter.js` & `app/extractors/dm-adapter.js` parse payloads through `TCO.RelayParser` (`app/extractors/relay-parser.js`) and commit normalized entities (`posts`, `users`, `replies`, `dmThreads`, `dmMessages`) via `TCO.Store.ingestBatch()` → `TCO.Store` batches UI updates into `requestAnimationFrame` slice notifications (`feed`, `reading`, `chrome`, `contacts`, `dm`). DOM scraping is retained only for interactive DOM writes and post-action fallbacks.

所有擴充功能程式碼均位於儲存庫根目錄（`manifest.json`、`app/`、`popup/`、`assets/`），採**無打包器、零外部依賴**架構；內容腳本透過 IIFE 掛載於共用命名空間 `window.TCO`，並依 `content_scripts[1].js` 中嚴格的 21 檔 DAG 順序載入。資料管線由 `app/net-tap.js`（`MAIN` world）被動攔截 Relay／GraphQL 與 `data-sjs` 預載封包，經 `TCO.RelayParser` 解析並透過 `TCO.Store.ingestBatch()` 統一寫入標準化 Store，再以 `requestAnimationFrame` 切片通知驅動局部繪製。

### Exact `manifest.json` Load Order / 嚴格載入順序

| Execution Context / 執行環境 | File / 檔案 | Load Timing / 載入時機 | Responsibility (EN / 繁中) |
|---|---|---|---|
| Background Service Worker | `app/worker.js` | MV3 event-driven | Initializes `DEFAULT_CONFIG` in `chrome.storage.sync` on install; handles `toggle-mailbox-view` (`Alt+Shift+O` / `MacCtrl+Shift+O`) and broadcasts `TCO_PATCH_CONFIG` to all Threads tabs. / 安裝時初始化預設設定，監聽全域快速鍵並廣播設定變更。 |
| Content Script (Stage 1, Isolated) | `app/styles.css` | `document_start` | Dual-theme stylesheet (`data-theme="classic-mail"` & `data-theme="modern-inbox"`, each with `data-color-scheme="light|dark"`) built on `--tco-*` semantic tokens, nested reply indentation connectors, `.tco-share-menu`, `.tco-forward-modal`, refresh spinner, and `tco-boot` / `tco-ready` / `tco-dark` root visibility rules. / 雙主題（經典郵件／現代收件匣）× 淺／深色 `--tco-*` 語意 Token 樣式表，含回覆縮排連接線、分享選單、轉寄彈窗、旋轉載入與啟動遮罩規則。 |
| Content Script (Stage 1, Isolated) | `app/preload.js` | `document_start` | Reads `localStorage['tco-preload-cache']`, applies `tco-boot` (plus `tco-lang-zh` and `tco-dark`) before first paint, locks initial `document.title` if `disguiseTab` is enabled, migrates legacy default tab titles, and clears `tco-boot` after a 10s failsafe. / 於首次繪製前套用防閃爍遮罩（含深色 `tco-dark`）、舊預設標題遷移與標題鎖定，並設 10 秒防卡死保險。 |
| Content Script (Stage 1, `MAIN`) | `app/net-tap.js` | `document_start` (`world: "MAIN"`) | Passive Relay/GraphQL (`fetch`/`XHR`) and `<script type="application/json" data-sjs>` tap with ring buffer, `tco-net-tap-ready` handshake, 8s initial `MutationObserver` auto-disconnect, and zero-clone `rawText` bridging (Home, Following, Liked, Saved, Search, Replies, Slide DM, and mutations). / `MAIN` 世界被動網絡攔截器，含環狀緩衝、就緒握手與零複製 `rawText` 橋接。 |
| Stage 2, #1 | `app/config.js` | `document_end` | Defines `TCO.CACHE_KEY`, `TCO.VERSION`, `TCO.VERSION_DISPLAY`, `TCO.getBuildVersion()`, `TCO.isDevBuild()`, `TCO.isBetaActive()`, `TCO.resolveColorScheme()`, `TCO.DEFAULT_CONFIG` (12 keys), `TCO.AVATAR_PALETTE`, pure helpers, and `TCO.I18N` (`en`, `zh-Hant`, 326 keys parity) + `TCO.I18N.register(ns, dictByLang)`. / 定義版本與 Beta／診斷門控、外觀解析、12 鍵預設設定、格式化工具與雙語字典（326 keys 同步）。 |
| Stage 2, #2 | `app/schema.js` | `document_end` | Pure schema normalization & validation (`SCHEMA_VERSION = '1.0'`, `createPostRecord` incl. `repostedPost`/`parentPost`/`isSaved`/`depth`, `hasPostChanged`, `preserveVideoPosters`, `dmMessageSignature` incl. `isUnavailable`/`replyTo`/`reactions`, `mergeDmHistory`). / 純結構驗證與標準化貼文（含轉發／上層脈絡／收藏／回覆縮排）、影片海報保留與 DM 歷史合併演算法。 |
| Stage 2, #3 | `app/extractors/relay-parser.js` | `document_end` | Normalizes Meta Relay/GraphQL & split-preloader JSON (Home, Following, Liked, Saved with strict key filtering, Search, Quoted/Reposted/Parent chains, nested `reply_threads` depth & self-thread hierarchy, pagination `replyPageInfo`, Slide DM `THMessageGifsContent` / `THTextPostAppLinkXMA` / `send_slide_threads_post_share` / `replied_to_message` / `reactions`) into canonical batch payloads for `TCO.Store.ingestBatch()`. / 解析 Meta Relay／GraphQL、巢狀回覆縮排、嚴格 Saved/Liked 鍵名與 Slide 私訊結構。 |
| Stage 2, #4 | `app/core/icons.js` | `document_end` | Defines `TCO.Icons` SVG registry (`TCO.Icons.get(name)`) covering all Ribbon/titlebar/action icons, original Classic Mail & Modern Inbox branding SVGs, Threads card icons, and 16px folder icons. / 集中管理所有介面、雙主題原創品牌與導覽列 SVG 圖示。 |
| Stage 2, #5 | `app/core/dom.js` | `document_end` | Defines `TCO.Dom`: `setHtml`, `patchKeyedChildren`, `preserveScroll`, and button feedback helpers (`flashButtonState`, `restoreButtonState`). / 提供差異 HTML 寫入、鍵值子節點更新、捲動維持與按鈕即時回饋工具。 |
| Stage 2, #6 | `app/core/store.js` | `document_end` | Defines `TCO.Store`: normalized `entities` + `collections` (`feedsByKey.{for_you,following,liked,saved}`, `feedPageInfoByKey`, `dmPageInfoByThreadId`) + `pending` (`likes`, `reposts`, `saves`) + anti-resurrection guards (`unlikedPostIds`, `unsavedPostIds`) + `ui`, unified `ingestBatch()` (preserving native API order for `saved`/`liked` and reply indentation fields on merge), memory eviction cap, `navGen` race guard, and `requestAnimationFrame` slice subscriptions. / 統一標準化狀態容器、分路由快取桶與分頁狀態、樂觀更新與防復活保護、`rAF` 切片通知。 |
| Stage 2, #7 | `app/core/view-registry.js` | `document_end` | Defines `TCO.ViewRegistry` (`register`, `get`, `all`, `findActionHandler`, `findActionOwner`) for pluggable view modules (`{ id, ingest?, getStatusSummary?, renderList, renderReading, actions, onKeydown?, onLeave? }`). / 可擴充檢視模組註冊表與動作路由。 |
| Stage 2, #8 | `app/extractors/dom-utils.js` | `document_end` | Defines `TCO.ExtractUtils`: shared DOM helpers (`isForeign('#tco-app-root')`, `ownedBy`, `controlLabel`, bilingual regex constants), shared node-index `Map` caches, and `pruneCaches()`. / 共用 DOM 隔離輔助函式、雙語正則與節點快取清理。 |
| Stage 2, #9 | `app/extractors/feed-adapter.js` | `document_end` | Defines `TCO.FeedAdapter`: receives `tco-net-tap` messages into `TCO.RelayParser` + `TCO.Store.ingestBatch()`, fetches background permalink replies & cursor pagination, multi-page `saved`/`liked` GraphQL pagination (`fetchMoreFeed`), manual `refreshFeed` (prepend + `no-store` HTML fallback), direct GraphQL `toggleLike`/`toggleRepost`/`toggleSave`, read-only token/pk helpers (`getMediaPkByCode`, `getRelayPvFlags`, `getRelayTokens`), `replyToPost`/`createNewPost` (Beta), and `getLiveVideo`. / 動態牆攔截匯入、多頁分頁、主動刷新 `refreshFeed`、直連 GraphQL 讚／轉發／收藏與共用 token helper。 |
| Stage 2, #10 | `app/extractors/dm-adapter.js` | `document_end` | Defines `TCO.DmAdapter` (Beta opt-in via `TCO.isBetaActive`): fetches `/messages` Slide DM inbox/thread JSON (`ensureDmThreadsLoaded`), dual-track GraphQL + SPA `loadOlderDm` pagination with strict query blacklist, native SPA thread sync (`ensureNativeDmPage`/`ensureNativeDmThread`), Lexical-safe `sendDm` with reply targeting & image attachments, two-step `unsendDm`, tiered background polling, and native `sharePostToDm` (`WmiSlideThreadsPostShareMutation` with required Relay PV flags and isolated `sharePostQuery` cache). / 私訊預載與按需載入、雙軌歷史分頁、Lexical 回覆／附圖、兩段式收回、分級輪詢與原生貼文卡片轉寄 `sharePostToDm`。 |
| Stage 2, #11 | `app/extractors/index.js` | `document_end` | Defines `TCO.Extractor` facade: assembles `snapshotPage()` and exposes all extractor, navigation, `refreshFeed`, `toggleSave`, `sharePostToDm`, and `ensureDmThreadsLoaded` methods. / 統一擷取器門面，封裝 `snapshotPage()` 與全部操作方法。 |
| Stage 2, #12 | `app/nav/registry.js` | `document_end` | Defines `TCO.Nav` declarative registry: `RAIL_ITEMS` (`mail`, `dm`, `contacts`, `todo`), `FOLDER_SECTIONS` (`favorites`: `for_you`, `following`, `liked`, `saved`, `dm`; `mailbox`: `attachments`, `priority`, `trending`, `suggested`, `sent`, `drafts`, `deleted` — zero duplicate IDs), and single-source-of-truth `getVisiblePosts(store, folderId, options)`. / 宣告式導覽軌與資料夾註冊表，統一徽章與清單篩選來源。 |
| Stage 2, #13 | `app/views/video-mirror.js` | `document_end` | Defines `TCO.VideoMirror`: MSE `captureStream` / `mozCaptureStream` live video state machine (`toggle`, `toggleMute`, `toggleFullscreen`, `detach`, `reattach`, `stop`, `pauseBackgroundVideos`). / 獨立 MSE 串流影片鏡像播放器與背景影片暫停控制。 |
| Stage 2, #14 | `app/views/chrome-view.js` | `document_end` | Defines `TCO.ChromeView`: Title Bar, Classic Mail Ribbon (official tabs & Home groups only), unified `renderStatus()`, Dropdown Menus, Help Modal (with `Shift + R`, `/`, Beta toggle, and build version), Media Lightbox, and Toast notifications. / 外框元件（標題列、官方功能區、統一狀態列、下拉選單、快捷鍵說明視窗、燈箱與提示）。 |
| Stage 2, #15 | `app/views/nav-view.js` | `document_end` | Defines `TCO.NavView`: renders `#tco-rail` from `TCO.Nav.RAIL_ITEMS` and `#tco-folders` from `TCO.Nav.FOLDER_SECTIONS` with collapsible `.tco-folder-heading` buttons, Modern Inbox Compose button, live badges, and build version label. / 渲染左側導覽軌、現代主題撰寫鈕與可摺疊資料夾樹。 |
| Stage 2, #16 | `app/views/feed-view.js` | `document_end` | Registers `'feed'` in `TCO.ViewRegistry` (`TCO.FeedView`): renders Classic Mail split list/reading and Modern Inbox single-row list ↔ full-page reading, `Focused/Other` (`Primary/Other`), Unread pill, `/` search highlighting, per-folder scroll memory, `↻` `triggerManualRefresh`, nested reply indentation + `Author` badge, repost/parent chain in-place navigation, paper-plane `.tco-share-menu` (hosting `forward-post` + `copy-link`), non-focus-losing `#tco-forward-modal` contact picker, media blur/unlock/Lightbox/videoMirror, and Beta compose/floating dock. / 動態牆、雙主題閱讀區、主動刷新、巢狀回覆縮排、小飛機分享選單與轉寄聯絡人彈窗模組。 |
| Stage 2, #17 | `app/views/dm-view.js` | `document_end` | Registers `'dm'` in `TCO.ViewRegistry` (`TCO.DmView`): Beta DM thread list & virtualized `.tco-dm-view` chat, scroll-anchored load-older, reply-to-message quote jumping, reactions, GIFs/stickers, audio playback, temporary media unlock + Lightbox, image paste/drop attachments, Lexical-safe quick reply, and two-step inline Unsend. / 私訊對話清單與閱讀窗格檢視模組（Beta）。 |
| Stage 2, #18 | `app/views/sidebar-view.js` | `document_end` | Registers `'sidebar'` in `TCO.ViewRegistry` (`TCO.SidebarView`): renders `Trending` & `Suggested` folders and reading cards + `sidebar-open` / `sidebar-follow` actions. / 熱門趨勢與推薦追蹤檢視模組。 |
| Stage 2, #19 | `app/views/contacts-view.js` | `document_end` | Registers `'contacts'` and `'todo'` in `TCO.ViewRegistry` (`TCO.ContactsView`): renders People directory derived from `TCO.Store` and Flagged/To-Do list reusing `TCO.FeedView`. / 連絡人名錄與已標記待辦事項檢視模組。 |
| Stage 2, #20 | `app/views/shell.js` | `document_end` | Defines `TCO.MailboxView`: orchestrator owning `store`, `videoMirror`, `navView`, `chromeView`, `#tco-app-root` (`data-theme`, `data-color-scheme`, `data-modern-pane`), `#tco-forward-modal`, delegated events, `navGen`-guarded routing, active-folder re-click refresh, `Shift + R` / `/` / `Esc` capture-phase keydown priority (forward modal → share menu → lightbox/help → menu), and `feedOrder` getter. / 協調殼層，管理主題屬性、路由切換、快捷鍵優先順序、主動刷新與轉寄彈窗容器。 |
| Stage 2, #21 | `app/runtime.js` | `document_end` | Defines `TCO.Runtime`: loads `chrome.storage.sync`, syncs `tco-preload-cache`, maintains dynamic tab title & theme-matched SVG favicon, watches `document.body` mutations + 800ms `location.href` SPA polling, pauses background videos when hidden, suspends/resumes cleanly on `/messages` when Beta is OFF, and handles `chrome.runtime.onMessage` + `chrome.storage.onChanged`. / 管理啟動生命週期、設定持久化、動態分頁偽裝與主題 Favicon、SPA 監聽與跨腳本訊息。 |
| Action Popup | `popup/popup.html`, `popup.css`, `popup.js` | On toolbar click | Compact bilingual Light/Dark popup reading/writing `chrome.storage.sync`, toggling `uiLang`, `colorScheme`, `theme` (`classic-mail` / `modern-inbox`), privacy options, `enableBetaFeatures`, collapsible Mailbox Identity & Keyboard Shortcuts cards (39 `STRINGS` keys parity), probing active Threads tab via `TCO_GET_STATE`, and broadcasting `TCO_PATCH_CONFIG`. / 精簡雙語淺／深色工具列設定彈窗（39 keys 同步），含預設收合的身分設定與快捷鍵說明卡。 |
| Assets | `assets/icon-{16,48,128}.png` | Extension icons | Original blue mail envelope × `@` toolbar and store icons referenced in `manifest.json` and `popup/popup.html`. / 擴充功能圖示資產。 |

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

### Beta Feature Gate & Dev Diagnostics (`TCO.isBetaActive()` & `TCO.isDevBuild()`) / Beta 功能開關與開發版診斷門控
- Defined in `app/config.js`:
  - `TCO.isBetaActive(cfg)`: returns `Boolean(cfg?.enableBetaFeatures)` (default `false`). Controls opt-in Beta features across **both** release and `-dev` builds: Direct Messages (`dm` rail/folder, tiered background polling 8s/30s/60s, unread badges/tab title) and in-app Compose/Reply (`drafts`, floating compose dock, `N`/`R` shortcuts). Turning it OFF stops DM polling immediately, clears unread title prefixes, and auto-suspends the overlay on `/messages`.
  - `TCO.isDevBuild()`: returns `TCO._forceDevBuild` when boolean (for unit tests), otherwise checks `/-dev\b/i.test(TCO.VERSION_DISPLAY || TCO.VERSION || manifest?.version_name || '')`. Gates `[TCO-*]` diagnostic logging (such as `[TCO-DM-SHAPE]`, `[TCO-DM-PAGE]`, `[TCO-DM-SEND-SHAPE]`) so release builds stay quiet.

### `DEFAULT_CONFIG` Parity Contract / 預設設定一致契約

`DEFAULT_CONFIG` is declared in **three** files and **MUST remain byte-for-byte key/value identical** across all three:
1. `app/worker.js` (`DEFAULT_CONFIG`)
2. `app/config.js` (`TCO.DEFAULT_CONFIG`)
3. `popup/popup.js` (`DEFAULT_CONFIG`)

以下 12 個設定鍵值於上述三個檔案中**必須完全一致**：

| Key | Default Value | Type | Description (EN / 繁中) |
|---|---|---|---|
| `enabled` | `true` | `boolean` | Global Classic Mail workspace overlay toggle / 全站啟用經典郵件工作區介面 |
| `blurMedia` | `true` | `boolean` | Blur images, link thumbs & videos by default / 預設模糊圖片、縮圖與影片 |
| `hoverPeek` | `true` | `boolean` | Slightly reveal blurred media on hover / 滑鼠懸停時微預覽模糊媒體 |
| `disguiseTab` | `true` | `boolean` | Mask browser tab title & SVG favicon / 偽裝瀏覽器分頁標題與圖示 |
| `blankReadingOnStart` | `true` | `boolean` | Start with a blank reading pane until a post is selected / 啟動時保持右側閱讀窗格空白 |
| `enableBetaFeatures` | `false` | `boolean` | Opt-in gate for Direct Messages & in-app Compose/Reply (Beta) / 私訊 DM 與內建撰寫回覆（Beta）功能開關 |
| `accountEmail` | `'work@company.com'` | `string` | Mailbox account address shown in folder tree, profile tooltip & stock tab title / 顯示於資料夾樹、個人頭像提示與預設分頁標題的帳號電郵 |
| `displayName` | `'Current User'` | `string` | Recipient display name in reading pane & profile badge initial / 閱讀窗格收件者顯示名稱與頭像字首 |
| `tabTitle` | `'Inbox - Mail'` | `string` | Custom tab title (stock titles auto-expand with `accountEmail`; legacy defaults auto-migrate) / 自訂分頁標題（預設值自動帶入帳號電郵，並自動遷移舊版標題） |
| `uiLang` | `'en'` | `'en' \| 'zh-Hant'` | Active UI language / 目前介面語言 |
| `colorScheme` | `'light'` | `'light' \| 'dark'` | Active appearance mode across main workspace & popup / 主介面與彈窗外觀模式（淺色／深色） |
| `theme` | `'classic-mail'` | `'classic-mail' \| 'modern-inbox'` | Active workspace layout theme / 工作區介面主題（經典郵件／現代收件匣） |

### Preload Cache (`localStorage`) & Root Classes / 預載快取與根元素類別
- Storage key: `tco-preload-cache` (`TCO.CACHE_KEY`), storing `{ enabled, disguiseTab, tabTitle, uiLang, colorScheme, theme }`.
- `document.documentElement` classes:
  - `tco-boot`: Applied by `app/preload.js` at `document_start`, removed once `app/runtime.js` mounts (or after 10s failsafe).
  - `tco-ready`: Applied while overlay is mounted and active.
  - `tco-lang-zh`: Applied when active and `uiLang === 'zh-Hant'`.
  - `tco-dark`: Applied when `colorScheme === 'dark'` (prevents white flash before mount).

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

1. **Dual Themes & Trademark-Safe Copy / 雙主題與合規文案原則**：Supports `data-theme="classic-mail"` and `data-theme="modern-inbox"`, each with `data-color-scheme="light"` and `data-color-scheme="dark"`, styled exclusively via semantic `--tco-*` tokens. Keep all source files, CSS, docs, UI strings, and tests free of third-party mail-client or vendor trademarks (use neutral names `Classic Mail` / `Modern Inbox` / `Mail`).
2. **Official Classic Mail Ribbon Labels Only / 僅使用標準功能區標籤**：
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
# run 21-script + MAIN-world node:vm smoke tests, 326 i18n keys parity, and 47 offline fixtures
npm run check

# Run verify() and package root runtime files into:
#   dist/threads-outlook-v<version>.zip
#   dist/threads-outlook.zip
npm run build

# Sync package.json version into manifest.json & app/config.js (or bump semver + sync)
npm run sync-version
npm run bump:dev     # 1.8.1.N + version_name: "1.8.1-dev.N (MMDD-HHMM)"
npm run bump:patch   # also: bump:minor, bump:major
```

> **Packager Exclusions / 封裝排除規則**: `tools/pack.mjs` packages root runtime files (`manifest.json`, `app/`, `popup/`, `assets/`, `LICENSE`) while automatically skipping `*.old`, `*.md`, `tools/`, `docs/`, dotfiles, and `Thumbs.db`.

### Automated GitHub Actions Releases / GitHub Actions 自動發佈流程

- **`.github/workflows/release.yml`**: Triggered on `v*` tag push or `workflow_dispatch`; verifies tag parity against `package.json`, runs `npm run check` and `npm run build`, extracts matching `CHANGELOG.md` notes, uploads `threads-outlook-dist`, and publishes the GitHub Release attaching `dist/threads-outlook-vX.Y.Z.zip` and `dist/threads-outlook.zip`.
- **`.github/workflows/cws-publish.yml`**: Triggered on clean `v*` release tags (automatically skipping `-dev`/prerelease tags) or manual `workflow_dispatch` (`auto_publish` input); runs strict version guard, `npm run check`, `npm run build`, and uploads/submits to Chrome Web Store via `chrome-webstore-upload-cli` (API v2, requiring 5 repository secrets: `CWS_EXTENSION_ID`, `CWS_PUBLISHER_ID`, `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`).

### Manual Browser QA Checklist / 手動瀏覽器驗收清單

Run through these checks in Chrome and/or Edge (Load Unpacked → repository root containing `manifest.json`) before any release:

- [ ] **Boot & Disguise / 啟動與分頁偽裝**：Open `https://www.threads.com/`; verify zero native-UI flash (`tco-boot` → `tco-ready`, plus `tco-dark` in Dark mode), theme-matched SVG favicon, and disguised tab title.
- [ ] **Dual Themes & Light/Dark / 雙主題與淺深色模式**：Switch between `Classic Mail` and `Modern Inbox`, and between `Light` and `Dark` in both the View menu and Popup; verify layout, contrast, single-row alignment, and floating compose dock.
- [ ] **Feed Switching, Order & Manual Refresh / 動態路由、原生順序與主動刷新**：Click `For You`, `Following`, `Liked`, and `Saved`; confirm native API order in `Liked`/`Saved`, multi-page `Load More`, and manual refresh via `↻`, active-folder re-click, or `Shift + R`.
- [ ] **Search, Replies & Author Badge / 搜尋、巢狀回覆縮排與作者標記**：Press `/` to search with highlights, toggle Unread pill, expand nested replies and confirm indentation + connector lines + `Author` badge on author replies, and test repost/parent chain in-place navigation with `← Back to previous post`.
- [ ] **Share Menu & Forward via DM / 小飛機分享選單與轉寄私訊**：Open the reading pane paper-plane share menu, verify `Forward via DM` and `Copy link`, test contact search without losing focus, multi-select chips, optional note (`Ctrl/Cmd+Enter`), and `Esc` close order.
- [ ] **Direct GraphQL Like/Save/Repost / 直連 GraphQL 互動**：Verify Like/Unlike, Save/Unsave, and Repost sync properly with zero false sign-in prompts and immediate removal + anti-resurrection in `Liked`/`Saved`.
- [ ] **Privacy Blur, Lightbox & MSE Video / 模糊遮罩、燈箱與影片**：Confirm default media blur, hover peek, `Space` reveal/hide (preserving scroll position), single-click temporary unlock (re-blurring on post switch), Lightbox (`←`/`→`/`Esc`), and MSE video mirroring.
- [ ] **Beta Opt-in & Global Toggle (`Alt+Shift+O`) / Beta 開關與全站開關**：Verify `enableBetaFeatures` defaults to `false`; enabling unlocks DM (tiered polling, unread badges, reply quotes, reactions, GIFs, media unlock, Lexical-safe reply, two-step Unsend) and in-app Compose/Reply; press `Alt+Shift+O` to cleanly unmount and restore native Threads.

---

## 6. Contributing & Verification Gate / 貢獻規範與驗證關卡

- **Pull Request Workflow**：Open pull requests against the active integration branch (`dev`) rather than committing directly to `main`; keep commits focused and atomic.
- **Verification Gate**：Run `npm run check` before committing any change and ensure all syntax, config/i18n parity, VM smoke, and offline fixture checks pass. Only run `npm run build` when producing distribution zip archives.
- **Repository Hygiene**：Inspect `git status` and `git diff` prior to staging to ensure no `.env` files, secrets/tokens, local backups (`*.old`), untracked local notes (`AGENTS.local.md`), or packaged `.zip` artifacts are committed.
