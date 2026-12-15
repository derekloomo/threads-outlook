# AGENTS.md — Architecture & Contributor Contract / AI 代理與貢獻者工程契約

This document defines the exact architecture, module contracts, invariants, and verification rules for **Threads Classic Outlook**. Read this file completely before making any changes.

本文件定義 **Threads Classic Outlook** 的完整架構、模組契約、關鍵不變量與驗證規範。進行任何修改前請務必詳閱。

---

## 1. Module Map & Script Load Order / 模組對應表與腳本載入順序

All extension code lives under `extension/` with **zero bundler and zero external dependencies**. Content scripts attach to the shared `window.TCO` namespace via IIFE wrappers and load in a strict 20-file DAG order under `content_scripts[1].js`.

所有擴充功能程式碼均位於 `extension/`，採**無打包器、零外部依賴**架構；內容腳本透過 IIFE 掛載於共用命名空間 `window.TCO`，並依 `content_scripts[1].js` 中嚴格的 20 檔 DAG 順序載入。

### Exact `extension/manifest.json` Load Order / 嚴格載入順序

| Execution Context / 執行環境 | File / 檔案 | Load Timing / 載入時機 | Responsibility (EN / 繁中) |
|---|---|---|---|
| Background Service Worker | `extension/app/worker.js` | MV3 event-driven | Initializes `DEFAULT_CONFIG` in `chrome.storage.sync` on install; handles `toggle-mailbox-view` (`Alt+Shift+O` / `MacCtrl+Shift+O`) and broadcasts `TCO_PATCH_CONFIG` to all Threads tabs. / 安裝時初始化預設設定，監聽全域快速鍵並廣播設定變更。 |
| Content Script (Stage 1) | `extension/app/styles.css` | `document_start` | Single Win11 Fluent Light Classic Outlook stylesheet (`tco-*` tokens & classes, collapsible `.tco-folder-heading`, `tco-boot` / `tco-ready` root visibility rules). / 單一 Win11 Fluent 淺色傳統版 Outlook 樣式表、可摺疊資料夾標題與啟動遮罩規則。 |
| Content Script (Stage 1) | `extension/app/preload.js` | `document_start` | Reads `localStorage['tco-preload-cache']`, applies `tco-boot` (and `tco-lang-zh`) before first paint, locks initial `document.title` if `disguiseTab` is enabled, and clears `tco-boot` after a 10s failsafe. / 於首次繪製前套用防閃爍遮罩與標題鎖定，並設 10 秒防卡死保險。 |
| Stage 2, #1 | `extension/app/config.js` | `document_end` | Defines `TCO.CACHE_KEY`, `TCO.DEFAULT_CONFIG` (9 keys), `TCO.AVATAR_PALETTE`, pure helpers (`hashColor`, `escapeHtml`, `linkify`, `formatDuration`, `parseCompactCount`, `computeBucket`, `formatTimestamp`, `deriveSubject`, `derivePreview`), and `TCO.I18N` (`en`, `zh-Hant`) + `TCO.I18N.register(ns, dictByLang)`. / 定義預設設定、格式化工具與可擴充雙語字典。 |
| Stage 2, #2 | `extension/app/schema.js` | `document_end` | Defines `TCO.Schema` (`SCHEMA_VERSION = '1.0'`, `createPostRecord`, `hasPostChanged`, `preserveVideoPosters`, `dmMessageSignature`, `mergeDmHistory`). / 定義標準貼文結構、影片海報保留與 DM 歷史合併演算法。 |
| Stage 2, #3 | `extension/app/core/icons.js` | `document_end` | Defines `TCO.Icons` SVG registry (`TCO.Icons.get(name)`) covering all Ribbon/titlebar/action icons plus Fluent 16px icons for `for_you`, `following`, `liked`, `saved`, `dm`, `railDm`, `chevDown`, `chevRight`. / 集中管理所有 Outlook 與導覽列 SVG 圖示。 |
| Stage 2, #4 | `extension/app/core/dom.js` | `document_end` | Defines `TCO.Dom`: `setHtml(el, html)`, `patchKeyedChildren(container, items, keyFn?, renderHtmlFn?)`, and `preserveScroll(el, mutateFn)`. / 提供差異 HTML 寫入、鍵值子節點更新與捲動維持工具。 |
| Stage 2, #5 | `extension/app/core/store.js` | `document_end` | Defines `TCO.Store`: centralized state with isolated per-feed buckets (`feeds.{for_you,following,liked,saved}`), `postsById`, `readingOverlay` (decoupled from `rail`), `collapsedSections`, `navGen` race guard, `ingestFeed()`, `getFolderFeedIds()`, `getAllCachedPosts()`, `subscribe()`/`notify()`. / 集中式狀態容器，支援分路由快取桶、獨立撰寫疊層與 `navGen` 競態防護。 |
| Stage 2, #6 | `extension/app/core/view-registry.js` | `document_end` | Defines `TCO.ViewRegistry` (`register`, `get`, `all`, `findActionHandler`, `findActionOwner`) for pluggable view modules (`{ id, ingest?, getStatusSummary?, renderList, renderReading, actions, onKeydown?, onLeave? }`). / 可擴充檢視模組註冊表與動作路由。 |
| Stage 2, #7 | `extension/app/extractors/dom-utils.js` | `document_end` | Defines `TCO.ExtractUtils`: shared DOM helpers (`isForeign('#tco-app-root')`, `ownedBy`, `controlLabel`, bilingual regex constants), shared node-index `Map` caches, and `pruneCaches()`. / 共用 DOM 隔離輔助函式、雙語正則與節點快取清理。 |
| Stage 2, #8 | `extension/app/extractors/feed-adapter.js` | `document_end` | Defines `TCO.FeedAdapter`: feed/multi-column/detail/reply/sidebar scraping across all 4 feed routes (`for_you` `/`, `following` `/following`, `liked` `/liked`, `saved` `/saved`), `getPageFeedKind()`, `navigateFeed(kind)` (SPA click first, `location.href` fallback), post action triggers, and `getLiveVideo`. / 動態牆、回覆串、側邊欄與四種真實動態路由偵測／導覽轉接器。 |
| Stage 2, #9 | `extension/app/extractors/dm-adapter.js` | `document_end` | Defines `TCO.DmAdapter`: `/messages` & `/messages/t/<ID>` conversation scraping, `navigateMessages`, `openDmThread`, `loadOlderDm`, `scrollDmLatest`, Lexical-safe `sendDm`, and two-step `unsendDm`. / 私訊列表與對話擷取、Lexical 安全回覆與兩段式收回驅動。 |
| Stage 2, #10 | `extension/app/extractors/index.js` | `document_end` | Defines `TCO.Extractor` facade: assembles `snapshotPage()` (with `feedKind` and periodic `pruneCaches()`) and exposes all 24 extractor & navigation methods. / 統一擷取器門面，封裝 `snapshotPage()` 與全部操作方法。 |
| Stage 2, #11 | `extension/app/nav/registry.js` | `document_end` | Defines `TCO.Nav` declarative registry: `RAIL_ITEMS` (`mail`, `dm`, `contacts`, `todo`), `FOLDER_SECTIONS` (`favorites`: `for_you`, `following`, `liked`, `saved`, `dm`; `mailbox`: `attachments`, `priority`, `trending`, `suggested`, `sent`, `drafts`, `deleted` — zero duplicate IDs), and single-source-of-truth `getVisiblePosts(store, folderId, options)`. / 宣告式導覽軌與資料夾註冊表，統一徽章與清單篩選來源。 |
| Stage 2, #12 | `extension/app/views/video-mirror.js` | `document_end` | Defines `TCO.VideoMirror`: MSE `captureStream` / `mozCaptureStream` live video state machine (`toggle`, `toggleMute`, `toggleFullscreen`, `detach`, `reattach`, `stop`, `isActive`). / 獨立 MSE 串流影片鏡像播放器狀態機。 |
| Stage 2, #13 | `extension/app/views/chrome-view.js` | `document_end` | Defines `TCO.ChromeView`: Title Bar, Classic Outlook Ribbon (`File`, `Home`, `Send / Receive`, `Folder`, `View`, `Help` + official Home groups only), unified `renderStatus()` using active view's `getStatusSummary(ctx)`, Dropdown Menus, Help Modal, Media Lightbox, and Toast notifications. / 外框元件（標題列、官方功能區、統一狀態列、下拉選單、說明視窗、燈箱與提示）。 |
| Stage 2, #14 | `extension/app/views/nav-view.js` | `document_end` | Defines `TCO.NavView`: renders `#tco-rail` from `TCO.Nav.RAIL_ITEMS` and `#tco-folders` from `TCO.Nav.FOLDER_SECTIONS` with interactive collapsible `.tco-folder-heading` buttons and live badges. / 渲染左側導覽軌與可摺疊資料夾樹。 |
| Stage 2, #15 | `extension/app/views/feed-view.js` | `document_end` | Registers `'feed'` in `TCO.ViewRegistry` (`TCO.FeedView`): renders all feed & mailbox filter folders, Focused/Other tabs, date buckets, keyed row patching, detail + nested replies, media blur/Lightbox/videoMirror, and inline compose overlay (`readingOverlay === 'compose'`). / 動態牆、回覆串與撰寫疊層檢視模組。 |
| Stage 2, #16 | `extension/app/views/dm-view.js` | `document_end` | Registers `'dm'` in `TCO.ViewRegistry` (`TCO.DmView`): renders DM thread list, virtualized in-place `.tco-dm-view` chat, scroll-anchored load-older, Lexical-safe quick reply, two-step inline Unsend, and `onLeave` video cleanup. / 私訊對話清單與閱讀窗格檢視模組。 |
| Stage 2, #17 | `extension/app/views/sidebar-view.js` | `document_end` | Registers `'sidebar'` in `TCO.ViewRegistry` (`TCO.SidebarView`): renders `Trending` & `Suggested` folders and reading cards + `sidebar-open` / `sidebar-follow` actions. / 熱門趨勢與推薦追蹤檢視模組。 |
| Stage 2, #18 | `extension/app/views/contacts-view.js` | `document_end` | Registers `'contacts'` and `'todo'` in `TCO.ViewRegistry` (`TCO.ContactsView`): renders People directory derived from cached posts and Flagged/To-Do list reusing `TCO.FeedView`. / 連絡人名錄與已標記待辦事項檢視模組。 |
| Stage 2, #19 | `extension/app/views/shell.js` | `document_end` | Defines `TCO.MailboxView`: thin orchestrator owning `store`, `videoMirror`, `navView`, `chromeView`, `#tco-app-root`, delegated events, `navGen`-guarded routing & `ingestSnapshot`, action dispatch via `TCO.ViewRegistry`, and `feedOrder` getter for `runtime.js`. / 精簡協調殼層，負責路由切換、快照分派、事件委派與 `runtime.js` 相容介面。 |
| Stage 2, #20 | `extension/app/runtime.js` | `document_end` | Defines `TCO.Runtime` (`setEnabled`, `setOption`, `resync`, `getView`): loads `chrome.storage.sync`, syncs `tco-preload-cache`, maintains tab title & Outlook SVG favicon (`MutationObserver`), watches `document.body` mutations + 500ms `location.href` SPA polling, and handles `chrome.runtime.onMessage` + `chrome.storage.onChanged`. / 管理啟動生命週期、設定持久化、分頁偽裝、SPA 監聽與跨腳本訊息。 |
| Action Popup | `extension/popup/popup.html`, `popup.css`, `popup.js` | On toolbar click | Bilingual Fluent Light popup reading/writing `chrome.storage.sync`, probing active Threads tab via `TCO_GET_STATE`, and broadcasting `TCO_PATCH_CONFIG`. / 工具列設定彈窗，負責同步設定與查詢目前分頁狀態。 |
| Assets | `extension/assets/icon-{16,48,128}.png` | Extension icons | Extension toolbar and store icons referenced in `manifest.json` and `popup.html`. / 擴充功能圖示資產。 |

> **Dependency Rule / 依賴規則**: Never reorder `content_scripts[1].js` in `manifest.json`. Each layer depends strictly on earlier layers in the 20-file DAG (`config` & `schema` → `core/*` → `extractors/*` → `nav/registry` → `views/*` → `views/shell` → `runtime`).
> 嚴禁任意調動 `manifest.json` 中 20 個 `document_end` 腳本的 DAG 載入順序。

---

## 2. Declarative Navigation & Shared Contracts / 宣告式導覽與共用契約

### `TCO.Nav` Declarative Registry (`extension/app/nav/registry.js`)
- **`RAIL_ITEMS`**: `mail` (`viewType: 'feed'`), `dm` (`viewType: 'dm'`, `targetFolder: 'dm'`), `contacts` (`viewType: 'contacts'`), `todo` (`viewType: 'todo'`). Active state is computed via `item.isActive(store)` and is decoupled from `store.readingOverlay`.
- **`FOLDER_SECTIONS`** (zero duplicate IDs across sections; both sections are collapsible via `.tco-folder-heading` + `store.collapsedSections`):
  - `favorites`:
    - `for_you` (`For You` / `為你推薦`, route `/`, `feedKind: 'for_you'`, `showInboxTabs: true`, unread badge)
    - `following` (`Following` / `追蹤中`, route `/following`, `feedKind: 'following'`, unread badge)
    - `liked` (`Liked` / `已讚好`, route `/liked`, `feedKind: 'liked'`, count badge)
    - `saved` (`Saved` / `已儲存`, route `/saved`, `feedKind: 'saved'`, count badge)
    - `dm` (`Direct Messages` / `私訊`, route `/messages/`, `viewType: 'dm'`, unread/thread count badge)
  - `mailbox` (section label = `config.accountEmail`):
    - `attachments` (`Attachments` / `含附件`, predicate: media or link cards)
    - `priority` (`Priority` / `重要追蹤`, predicate: flagged or high engagement)
    - `trending` (`Trending` / `熱門趨勢`, `viewType: 'sidebar'`, `sidebarKind: 'trending'`)
    - `suggested` (`Suggested` / `推薦追蹤`, `viewType: 'sidebar'`, `sidebarKind: 'suggested'`)
    - `sent` (`Sent` / `已傳送`, predicate: `store.sentIds`)
    - `drafts` (`Drafts` / `草稿`, `isOverlay: 'compose'`)
    - `deleted` (`Deleted` / `已刪除`, `includeDeleted: true`, predicate: `store.deletedIds`)
- **Single Source of Truth**: Both folder badges (`getBadge(store)`) and list rendering (`feed-view.js`, `contacts-view.js`) MUST call `TCO.Nav.getVisiblePosts(store, folderId, options)`.
- **Navigation Race Guard (`navGen`)**: `shell.js` increments `store.nextNavGen()` and tracks `_pendingNav` on explicit folder/DM switches so stale snapshots from the previous Threads route never overwrite or pull the user back. Leaving DM to any mailbox filter/sidebar folder navigates Threads to `/` while preserving the user's chosen `store.folder`.

### `DEFAULT_CONFIG` Parity Contract / 預設設定一致契約

`DEFAULT_CONFIG` is declared in **three** files and **MUST remain byte-for-byte key/value identical** across all three:
1. `extension/app/worker.js` (`DEFAULT_CONFIG`)
2. `extension/app/config.js` (`TCO.DEFAULT_CONFIG`)
3. `extension/popup/popup.js` (`DEFAULT_CONFIG`)

以下 9 個設定鍵值於上述三個檔案中**必須完全一致**：

| Key | Default Value | Type | Description (EN / 繁中) |
|---|---|---|---|
| `enabled` | `true` | `boolean` | Global Classic Outlook overlay toggle / 全站啟用傳統版 Outlook 介面 |
| `blurMedia` | `true` | `boolean` | Blur images, link thumbs & videos by default / 預設模糊圖片、縮圖與影片 |
| `hoverPeek` | `true` | `boolean` | Slightly reveal blurred media on hover / 滑鼠懸停時微預覽模糊媒體 |
| `externalPrefix` | `true` | `boolean` | Prefix mail subjects with `[External] ` / `[外部郵件] ` / 主旨加上外部郵件前綴 |
| `disguiseTab` | `true` | `boolean` | Mask browser tab title & SVG favicon / 偽裝瀏覽器分頁標題與圖示 |
| `accountEmail` | `'work@company.com'` | `string` | Mailbox account address shown in folder tree, profile tooltip & stock tab title / 顯示於資料夾樹、個人頭像提示與預設分頁標題的帳號電郵 |
| `displayName` | `'Current User'` | `string` | Recipient display name in reading pane & profile badge initial / 閱讀窗格收件者顯示名稱與頭像字首 |
| `tabTitle` | `'Inbox - Outlook'` | `string` | Custom tab title (stock titles `'Inbox - Outlook'`, `'收件匣 - Outlook'`, `'郵件 - Outlook'` auto-expand with `accountEmail`) / 自訂分頁標題（內建預設值會自動帶入帳號電郵） |
| `uiLang` | `'en'` | `'en' \| 'zh-Hant'` | Active UI language / 目前介面語言 |

### Preload Cache (`localStorage`) & Root Classes / 預載快取與根元素類別
- Storage key: `tco-preload-cache` (`TCO.CACHE_KEY`), storing `{ enabled, disguiseTab, tabTitle, uiLang }`.
- `document.documentElement` classes:
  - `tco-boot`: Applied by `preload.js` at `document_start`, removed once `runtime.js` mounts (or after 10s failsafe).
  - `tco-ready`: Applied while overlay is mounted and active.
  - `tco-lang-zh`: Applied when active and `uiLang === 'zh-Hant'`.

### Runtime Message Contracts / 執行期訊息契約

All messages travel over `chrome.tabs.sendMessage` → `chrome.runtime.onMessage` (handled in `extension/app/runtime.js`):

| Message Type | Sender(s) / 發送端 | Request Payload / 請求格式 | Response / 回應格式 | Behavior (EN / 繁中) |
|---|---|---|---|---|
| `TCO_PATCH_CONFIG` | `worker.js`, `popup.js` | `{ type: 'TCO_PATCH_CONFIG', patch: Partial<Config> }` | `{ ok: true }` | Merges `patch`, updates `tco-preload-cache`, enables/disables or re-renders `MailboxView` and tab disguise. Also triggered via `chrome.storage.onChanged` (`sync`). / 套用部分設定更新、刷新快取與介面，並與 `chrome.storage.sync` 變更監聽互補。 |
| `TCO_GET_STATE` | `popup.js` | `{ type: 'TCO_GET_STATE' }` | `{ enabled: boolean, itemCount: number }` | Probes active Threads tab (`view?.feedOrder?.length || 0`) so popup renders live connection status and synced item count. / 供彈窗查詢目前分頁連線狀態與已同步項目數。 |

### Host Scope & Commands / 網域與快速鍵契約
- Host patterns (identical across `manifest.json`, `worker.js`, `popup.js`):
  - `https://www.threads.com/*`, `https://threads.com/*`, `https://www.threads.net/*`, `https://threads.net/*`
- Manifest command: `toggle-mailbox-view` (`default: "Alt+Shift+O"`, `mac: "MacCtrl+Shift+O"`).

---

## 3. Critical Threads SPA & DM Invariants / 關鍵 Threads SPA 與私訊 (DM) 不變量

Do **not** break any of the following invariants when modifying `schema.js`, `extractors/*`, `views/*`, or `runtime.js`:

修改核心模組時，**絕對不可破壞**以下五項不變量：

### 3.1 Virtualized `[role="grid"]` History Overlap Merge / 虛擬化訊息網格重疊合併
- **Why**: Threads Direct Messages (`/messages/t/<ID>`) mounts only a virtualized slice (~20 rows) inside `[role="grid"]`. Simply replacing the array on each scrape loses newer messages when scrolling up, or loses older messages when scrolling down.
- **Invariant (`TCO.Schema.mergeDmHistory` + `views/dm-view.js`)**:
  1. Each message is keyed by `dmMessageSignature` (`kind`, `isSelf`, `text`, media URLs/posters, shared post URLs joined by `\x1f`).
  2. `mergeDmHistory(existing, incoming, preferPrepend)` executes in strict 5-stage priority:
     - **Stage 1 (In-window slice)**: If `incoming[0]` and `incoming[last]` match inside `existing` within `±4` length tolerance, replace that span in place (preserves Unsend deletions and normal re-scrapes).
     - **Stage 2 (Prepend overlap)**: Tail of `incoming` overlaps head of `existing` (scrolled up / loaded older).
     - **Stage 3 (Append overlap)**: Head of `incoming` overlaps tail of `existing` (new message / scrolled down).
     - **Stage 4 (Contiguous anchor)**: Longest contiguous overlap `>= 2` messages stitches head and tail.
     - **Stage 5 (Disjoint fallback)**: Prepends when `preferPrepend` is true (within `dmOlderWindowUntil` = 4500ms after `pullOlderDm`), otherwise appends.
  3. During in-place `.tco-dm-view` updates in `views/dm-view.js`, preserve the user's scroll position via `scroller.scrollTop = prevTop + (scroller.scrollHeight - prevH)` and never destroy `#tco-dm-input` focus or draft text.

- **中文重點**：Threads 私訊的 `[role="grid"]` 僅掛載約 20 筆虛擬化視窗切片。必須維持 `mergeDmHistory` 的五階段重疊合併邏輯、`dmOlderWindowUntil`（4500ms）前置優先視窗、`.tco-dm-view` 原地更新（不破壞輸入框），以及載入舊訊息後的 `scrollTop` 補償。

### 3.2 Lexical-Safe Quick Reply & Single Enter Keydown / Lexical 安全快速回覆與單次 Enter 送出
- **Why**: Threads DM uses a Meta Lexical `contenteditable` editor (`[role="textbox"][contenteditable="true"]`). Lexical reconciles DOM text asynchronously after `document.execCommand('insertText')`; checking `textContent` synchronously and firing a fallback `paste` immediately causes duplicated messages, and firing multiple Enter events causes duplicate sends.
- **Invariant (`extractors/dm-adapter.js` `sendDm` & `views/dm-view.js`)**:
  1. `#tco-dm-input` keydown handler in `views/dm-view.js` MUST guard `!e.shiftKey && !e.isComposing && !e.repeat` and call `preventDefault()` + `stopPropagation()`.
  2. `sendDm(text)` maintains a `sendLocked` re-entrancy guard (450ms cooldown) and defers focus/selection by 25ms.
  3. Inserts via `document.execCommand('insertText', false, clean)`, then **waits 55ms for Lexical async DOM reconciliation** before testing `!(box.textContent || '').trim()`.
  4. Only if the editor is still empty after 55ms does it dispatch a synthetic `ClipboardEvent('paste')` with `DataTransfer` (waiting another 60ms before submitting).
  5. Submission clicks an adjacent enabled native `Send`/`傳送`/`發送` button if present; otherwise dispatches a **single** `KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })` (never duplicate `keypress`/`keyup` Enter submits), then blurs and calls `scrollDmLatest()` after 60ms.

- **中文重點**：Threads 私訊輸入框為 Lexical 編輯器。必須保留 `sendLocked` 防重複鎖、`execCommand('insertText')` 後 **等待 55ms 非同步調和** 才於空內容時觸發 `paste` 備援，以及「優先點擊原生傳送鈕、否則僅派發單次 `Enter` `keydown`」機制，避免雙重貼字或重複送出。

### 3.3 Two-Step Unsend Without Dispatching Escape / 兩段式收回且嚴禁派發 Escape
- **Why**: `views/shell.js` registers a global capture-phase `keydown` listener for `Escape` (to close Lightbox, Help modal, and dropdown menus), and Threads' native modal/menu stack listens for `Escape` globally. Dismissing Threads' popup menu by calling `moreBtn.click()` avoids unintended global `Escape` side effects.
- **Invariant (`views/dm-view.js` + `extractors/dm-adapter.js` `unsendDm`)**:
  1. UI requires two steps: first click arms `store.dmUnsendingId` (3.5s auto-reset timer, showing confirm/cancel controls); second click executes `unsendDm(msgId)`.
  2. `unsendDm(msgId)` dispatches `mouseover` on the cached DM row (`dmRowIndex`), clicks the row's `More` / `More options` (`更多` / `更多選項`) control, polls (up to 750ms) for the `Unsend` / `收回` menu item, clicks it, and polls (up to 650ms) for the confirmation button inside `[role="dialog"]` / `[role="alertdialog"]`.
  3. If the menu item is not found, dismiss the menu by calling `moreBtn.click()` — **NEVER** dispatch a synthetic `KeyboardEvent('keydown', { key: 'Escape' })`.

- **中文重點**：收回訊息採 3.5 秒兩段式確認；原生端失敗關閉選單時只能再次點擊 `moreBtn.click()`，**絕對不可派發虛擬 `Escape` 鍵**，以免干擾全域 `Escape` 鍵盤監聽器或原生彈窗狀態。

### 3.4 MSE Live Video Mirroring / MSE 即時影片串流鏡像
- Threads `<video>` elements frequently use `blob:` MSE sources that cannot be re-fetched via URL.
- `extractors/feed-adapter.js` & `extractors/dm-adapter.js` index live video nodes in `videoNodeIndex` (`liveKey`); `schema.js` preserves poster frames via `preserveVideoPosters`.
- `views/video-mirror.js` (`TCO.VideoMirror`) mirrors streams using `orig.captureStream()` / `mozCaptureStream()` onto `.tco-live-video-el`, keeping `orig.muted = true` initially, detaching/reattaching seamlessly across same-post re-renders (`detach()` / `reattach()`), and calling `stop()` on view leave (`onLeave`), navigation, or unmount.

### 3.5 DOM Isolation & SPA Resilience / DOM 隔離與 SPA 穩定性
- All extension DOM MUST remain inside `#tco-app-root`. Every query in `extractors/*` MUST filter out `#tco-app-root` (`ExtractUtils.isForeign`) and `[hidden]` ancestors.
- `runtime.js` ignores mutations originating inside `#tco-app-root`, remounts `#tco-app-root` if the SPA clears `document.body`, and polls `location.href` every 500ms to catch pushState transitions (`for_you` ↔ `following` ↔ `liked` ↔ `saved` ↔ `detail` ↔ `dm`).

---

## 4. Clean-Room & UI Boundaries / 潔淨室與介面邊界規範

1. **Single Theme Only / 單一主題原則**：Classic Microsoft 365 Desktop Outlook — **Windows 11 Fluent Light** only. Do not introduce alternate themes, dark mode palettes, or unrelated mail-client skins.
2. **Official Outlook Ribbon Labels Only / 僅使用官方 Outlook 功能區標籤**：
   - Tabs: `File` (`檔案`), `Home` (`常用`), `Send / Receive` (`傳送/接收`), `Folder` (`資料夾`), `View` (`檢視`), `Help` (`說明`).
   - Home Groups: `New` (`新增`), `Delete` (`刪除`), `Respond` (`回應`), `Quick Steps` (`快速步驟`), `Move` (`移動`), `Tags` (`標記`), `Find` (`尋找`), `Speech` (`語音`), `Language` (`語言`).
   - Strictly never introduce organization-specific, internal workplace, or non-official custom Ribbon labels.
3. **100% Clean-Room & MIT Licensed / 潔淨室原創與 MIT 授權**：All code, styles, icons, and docs must be original work licensed under MIT (`Copyright (c) 2026 derekloomo`). Never copy code from or link to unlicensed third-party repositories.
4. **Zero Secrets & Privacy First / 零機密外洩**：Never hardcode personal accounts, tokens, cookies, or corporate identities. Never add network requests or external analytics/CDNs; keep `host_permissions` limited strictly to `threads.com` and `threads.net`.
5. **File Hygiene / 檔案整潔**：
   - Save all text files as **UTF-8 without BOM**.
   - Never commit `dist/`, `node_modules/`, `*.old`, `*.log`, `.DS_Store`, or `Thumbs.db`.
   - Maintain bilingual support (`en` + `zh-Hant`) for any new user-facing string in `config.js` (`TCO.I18N` / `TCO.I18N.register`) and `popup.js` (`STRINGS`).

---

## 5. Verification, Packaging & Manual Browser QA / 驗證、封裝與手動瀏覽器 QA

### Automated CLI Checks (Node.js `>= 22.2`) / 自動化命令列驗證

```bash
# Validate manifest.json, version match with package.json,
# referenced files, and syntax-check every extension/**/*.js file
npm run check

# Run verify() and package extension/ into:
#   dist/threads-outlook-v<version>.zip
#   dist/threads-outlook.zip
npm run build

# Sync package.json version into extension/manifest.json (or bump semver + sync)
npm run sync-version
npm run bump:patch   # also: bump:minor, bump:major
```

> **Packager Exclusions / 封裝排除規則**: `tools/pack.mjs` zips `extension/` while automatically skipping `*.old`, `*.md`, dotfiles, and `Thumbs.db`.

### Automated GitHub Actions Release (`.github/workflows/release.yml`) / GitHub Actions 自動發佈流程

- **Triggers / 觸發條件**: Pushing any `v*` tag (`vX.Y.Z` matching `package.json` and `extension/manifest.json`) or manual `workflow_dispatch`.
- **Pipeline / 執行流程**: Runs on `ubuntu-latest` with Node.js `22` (`permissions: contents: write`), verifies tag parity against `package.json`, runs `npm run check` and `npm run build`, uploads `dist/*.zip` as a workflow artifact (`threads-outlook-dist`), and on `v*` tags creates or updates (`--clobber`) the GitHub Release attaching `dist/threads-outlook-vX.Y.Z.zip` and `dist/threads-outlook.zip`.

### Manual Browser QA Checklist / 手動瀏覽器驗收清單

Run through these checks in Chrome and/or Edge (Load Unpacked → `extension/`) before any release:

- [ ] **Boot & Disguise / 啟動與分頁偽裝**：Open `https://www.threads.com/`; verify zero native-UI flash (`tco-boot` → `tco-ready`), Outlook SVG favicon, and disguised tab title.
- [ ] **Popup & Language Switch / 彈窗與雙語切換**：Open toolbar popup; verify live connection status + item count; switch `English` ↔ `繁體中文` and confirm Ribbon, folders, reading pane, and timestamps update immediately.
- [ ] **Functional Left Nav Bar & Real Threads Routes / 功能性左側導覽列與真實動態路由**：Click `For You / 為你推薦` (`/`), `Following / 追蹤中` (`/following`), `Liked / 已讚好` (`/liked`), `Saved / 已儲存` (`/saved`), and `Direct Messages / 私訊` (`/messages/`); verify each loads its real Threads content into its own feed bucket without wiping other folders; toggle collapsible section headers (`Favorites` / account email); switch from `DM` to `Attachments` or `Trending` and confirm the target folder is preserved (not reset).
- [ ] **Feed, Filtering & Sorting / 動態牆、篩選與排序**：Verify date buckets, `Focused` / `Other` tabs, `Filter` (`Has Attachments`), `Sort` (`By Likes`, `By Replies`), search box, `↑`/`↓` (`k`/`j`) navigation, and infinite scroll (`Load more messages`).
- [ ] **Replies, Sidebar, Contacts & To Do / 回覆串、側邊欄、連絡人與待辦事項**：Open a post's replies (`View replies`), expand nested sub-replies, test Like/Repost/Copy Link, check `Trending` and `Suggested` folders, and verify `Contacts` and `To Do` rail views + `Drafts` compose overlay (rail highlight stays intact).
- [ ] **Privacy Blur, Lightbox & MSE Video / 模糊遮罩、燈箱與影片**：Confirm media is blurred by default, hover peek works, `Space` toggles reveal/hide, clicking revealed images opens Lightbox (`←`/`→`/`Esc`), `Esc` cleanly closes Lightbox/Help/Menus, and `blob:` videos mirror cleanly via play/pause/seek/mute/fullscreen and stop on navigation.
- [ ] **Direct Messages (`/messages`) / 私人訊息**：Switch to `Direct Messages`, open a conversation (`/messages/t/<ID>`), scroll to top to auto-load older messages (verify newer messages remain at bottom without scroll jump), send a reply (`Enter` sends once; `Shift+Enter` adds newline; IME composition does not send), and test two-step **Unsend** (`Unsend` → `Confirm Unsend?`).
- [ ] **Global Toggle (`Alt+Shift+O`) / 全站開關**：Press `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS); verify clean unmount back to native Threads with original title/favicon restored, and press again to re-enable.

## GitHub Handoff & Branch Workflow
- **Working Branch**: All implementation commits from `agy` must be pushed to `dev` (`origin/dev`), never directly to `main`. `main` is updated only via Squash and merge after verification.
- **Verification Gate**: Always run `npm run check` before committing. Only run `npm run build` when explicitly requested by the user.
- **Public Repo Hygiene**: Always inspect `git status` and `git diff` before staging to ensure no `.env` files, tokens/keys, personal paths/data, or packaged `.zip` artifacts are committed.
