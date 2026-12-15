# AGENTS.md — Architecture & Contributor Contract / AI 代理與貢獻者工程契約

This document defines the exact architecture, module contracts, invariants, and verification rules for **Threads Classic Outlook**. Read this file completely before making any changes.

本文件定義 **Threads Classic Outlook** 的完整架構、模組契約、關鍵不變量與驗證規範。進行任何修改前請務必詳閱。

---

## 1. Module Map & Script Load Order / 模組對應表與腳本載入順序

All extension code lives under `extension/` with **zero bundler and zero external dependencies**. Content scripts attach to the shared `window.TCO` namespace via IIFE wrappers.

所有擴充功能程式碼均位於 `extension/`，採**無打包器、零外部依賴**架構；內容腳本透過 IIFE 掛載於共用命名空間 `window.TCO`。

### Exact `extension/manifest.json` Load Order / 嚴格載入順序

| Execution Context / 執行環境 | File / 檔案 | Load Timing / 載入時機 | Responsibility (EN / 繁中) |
|---|---|---|---|
| Background Service Worker | `extension/app/worker.js` | MV3 event-driven | Initializes `DEFAULT_CONFIG` in `chrome.storage.sync` on install; handles `toggle-mailbox-view` (`Alt+Shift+O` / `MacCtrl+Shift+O`) and broadcasts `TCO_PATCH_CONFIG` to all Threads tabs. / 安裝時初始化預設設定，監聽全域快速鍵並廣播設定變更。 |
| Content Script (Stage 1) | `extension/app/styles.css` | `document_start` | Single Win11 Fluent Light Classic Outlook stylesheet (`tco-*` tokens & classes, `tco-boot` / `tco-ready` root visibility rules). / 單一 Win11 Fluent 淺色傳統版 Outlook 樣式表與啟動遮罩規則。 |
| Content Script (Stage 1) | `extension/app/preload.js` | `document_start` | Reads `localStorage['tco-preload-cache']`, applies `tco-boot` (and `tco-lang-zh`) before first paint, locks initial `document.title` if `disguiseTab` is enabled, and clears `tco-boot` after a 10s failsafe. / 於首次繪製前套用防閃爍遮罩與標題鎖定，並設 10 秒防卡死保險。 |
| Content Script (Stage 2, #1) | `extension/app/config.js` | `document_end` | Defines `TCO.CACHE_KEY`, `TCO.DEFAULT_CONFIG`, `TCO.AVATAR_PALETTE`, pure helpers (`hashColor`, `escapeHtml`, `linkify`, `formatDuration`, `parseCompactCount`, `computeBucket`, `formatTimestamp`, `deriveSubject`, `derivePreview`), and `TCO.I18N` (`en`, `zh-Hant`). / 定義預設設定、格式化工具與完整英／繁中字典。 |
| Content Script (Stage 2, #2) | `extension/app/schema.js` | `document_end` | Defines `TCO.Schema` (`SCHEMA_VERSION = '1.0'`, `createPostRecord`, `hasPostChanged`, `preserveVideoPosters`, `dmMessageSignature`, `mergeDmHistory`). / 定義標準貼文結構、影片海報保留與 DM 歷史合併演算法。 |
| Content Script (Stage 2, #3) | `extension/app/extractor.js` | `document_end` | Defines `TCO.Extractor`: DOM scrapers (`snapshotPage`, feed/detail/sidebar/DM readers) and DOM action drivers (`triggerPostAction`, `openPostDetail`, `navigateHome`, `navigateBack`, `scrollFeedDown`, `openNativeComposer`, `expandSubReplies`, `loadMoreReplies`, `openSidebarEntry`, `followSidebarEntry`, `getLiveVideo`, `navigateMessages`, `openDmThread`, `loadOlderDm`, `scrollDmLatest`, `sendDm`, `unsendDm`). / 唯一直接操作 Threads 原生 DOM 的擷取與動作驅動層。 |
| Content Script (Stage 2, #4) | `extension/app/renderer.js` | `document_end` | Defines `TCO.MailboxView`: mounts `#tco-app-root`, renders Title Bar, Ribbon, Rail, Folders, keyed List (`reconcileChildren`), Reading Pane, DM Chat, Lightbox, Help modal, Dropdown menus, and MSE Live Video mirroring (`captureStream`). / 負責整體 Outlook 三欄介面、鍵值差異更新、燈箱與 MSE 影片鏡像。 |
| Content Script (Stage 2, #5) | `extension/app/runtime.js` | `document_end` | Defines `TCO.Runtime` (`setEnabled`, `setOption`, `resync`, `getView`): loads `chrome.storage.sync`, syncs `tco-preload-cache`, maintains tab title & Outlook SVG favicon (`MutationObserver`), watches `document.body` mutations + 500ms `location.href` SPA polling, and handles `chrome.runtime.onMessage` + `chrome.storage.onChanged`. / 管理啟動生命週期、設定持久化、分頁偽裝、SPA 監聽與跨腳本訊息。 |
| Action Popup | `extension/popup/popup.html`, `popup.css`, `popup.js` | On toolbar click | Bilingual Fluent Light popup reading/writing `chrome.storage.sync`, probing active Threads tab via `TCO_GET_STATE`, and broadcasting `TCO_PATCH_CONFIG`. / 工具列設定彈窗，負責同步設定與查詢目前分頁狀態。 |
| Assets | `extension/assets/icon-{16,48,128}.png` | Extension icons | Extension toolbar and store icons referenced in `manifest.json` and `popup.html`. / 擴充功能圖示資產。 |

> **Dependency Rule / 依賴規則**: Never reorder `document_end` scripts in `manifest.json`. `runtime.js` depends on `config.js`, `schema.js`, `extractor.js`, and `renderer.js` already being attached to `window.TCO`.
> 嚴禁任意調動 `manifest.json` 中 `document_end` 的腳本順序；`runtime.js` 依賴前述模組皆已先行註冊至 `window.TCO`。

---

## 2. Shared State & Message Contracts / 共用狀態與訊息契約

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
| `TCO_GET_STATE` | `popup.js` | `{ type: 'TCO_GET_STATE' }` | `{ enabled: boolean, itemCount: number }` | Probes active Threads tab so popup renders live connection status and synced item count. / 供彈窗查詢目前分頁連線狀態與已同步項目數。 |

### Host Scope & Commands / 網域與快速鍵契約
- Host patterns (identical across `manifest.json`, `worker.js`, `popup.js`):
  - `https://www.threads.com/*`, `https://threads.com/*`, `https://www.threads.net/*`, `https://threads.net/*`
- Manifest command: `toggle-mailbox-view` (`default: "Alt+Shift+O"`, `mac: "MacCtrl+Shift+O"`).

---

## 3. Critical Threads SPA & DM Invariants / 關鍵 Threads SPA 與私訊 (DM) 不變量

Do **not** break any of the following invariants when modifying `schema.js`, `extractor.js`, `renderer.js`, or `runtime.js`:

修改核心模組時，**絕對不可破壞**以下五項不變量：

### 3.1 Virtualized `[role="grid"]` History Overlap Merge / 虛擬化訊息網格重疊合併
- **Why**: Threads Direct Messages (`/messages/t/<ID>`) mounts only a virtualized slice (~20 rows) inside `[role="grid"]`. Simply replacing the array on each scrape loses newer messages when scrolling up, or loses older messages when scrolling down.
- **Invariant (`TCO.Schema.mergeDmHistory` + `MailboxView.ingestSnapshot`)**:
  1. Each message is keyed by `dmMessageSignature` (`kind`, `isSelf`, `text`, media URLs/posters, shared post URLs joined by `\x1f`).
  2. `mergeDmHistory(existing, incoming, preferPrepend)` executes in strict 5-stage priority:
     - **Stage 1 (In-window slice)**: If `incoming[0]` and `incoming[last]` match inside `existing` within `±4` length tolerance, replace that span in place (preserves Unsend deletions and normal re-scrapes).
     - **Stage 2 (Prepend overlap)**: Tail of `incoming` overlaps head of `existing` (scrolled up / loaded older).
     - **Stage 3 (Append overlap)**: Head of `incoming` overlaps tail of `existing` (new message / scrolled down).
     - **Stage 4 (Contiguous anchor)**: Longest contiguous overlap `>= 2` messages stitches head and tail.
     - **Stage 5 (Disjoint fallback)**: Prepends when `preferPrepend` is true (within `olderWindowUntil` = 4500ms after `pullOlderDm`), otherwise appends.
  3. During prepend updates in `renderer.js`, preserve the user's scroll position via `scroller.scrollTop = prevTop + (scroller.scrollHeight - prevH)`.

- **中文重點**：Threads 私訊的 `[role="grid"]` 僅掛載約 20 筆虛擬化視窗切片。必須維持 `mergeDmHistory` 的五階段重疊合併邏輯與 `olderWindowUntil`（4500ms）前置優先視窗，並在載入舊訊息後補償 `scrollTop`，以同時保留舊／新歷史並正確反映收回刪除。

### 3.2 Lexical-Safe Quick Reply & Single Enter Keydown / Lexical 安全快速回覆與單次 Enter 送出
- **Why**: Threads DM uses a Meta Lexical `contenteditable` editor (`[role="textbox"][contenteditable="true"]`). Lexical reconciles DOM text asynchronously after `document.execCommand('insertText')`; checking `textContent` synchronously and firing a fallback `paste` immediately causes duplicated messages, and firing multiple Enter events causes duplicate sends.
- **Invariant (`TCO.Extractor.sendDm` & `renderer.js`)**:
  1. `#tco-dm-input` keydown handler in `renderer.js` MUST guard `!e.shiftKey && !e.isComposing && !e.repeat` and call `preventDefault()` + `stopPropagation()`.
  2. `sendDm(text)` maintains a `sendLocked` re-entrancy guard (450ms cooldown) and defers focus/selection by 25ms.
  3. Inserts via `document.execCommand('insertText', false, clean)`, then **waits 55ms for Lexical async DOM reconciliation** before testing `!(box.textContent || '').trim()`.
  4. Only if the editor is still empty after 55ms does it dispatch a synthetic `ClipboardEvent('paste')` with `DataTransfer` (waiting another 60ms before submitting).
  5. Submission clicks an adjacent enabled native `Send`/`傳送`/`發送` button if present; otherwise dispatches a **single** `KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })` (never duplicate `keypress`/`keyup` Enter submits), then blurs and calls `scrollDmLatest()` after 60ms.

- **中文重點**：Threads 私訊輸入框為 Lexical 編輯器。必須保留 `sendLocked` 防重複鎖、`execCommand('insertText')` 後 **等待 55ms 非同步調和** 才於空內容時觸發 `paste` 備援，以及「優先點擊原生傳送鈕、否則僅派發單次 `Enter` `keydown`」機制，避免雙重貼字或重複送出。

### 3.3 Two-Step Unsend Without Dispatching Escape / 兩段式收回且嚴禁派發 Escape
- **Why**: `renderer.js` registers a global capture-phase `keydown` listener for `Escape` (to close Lightbox, Help modal, and dropdown menus), and Threads' native modal/menu stack listens for `Escape` globally. Dismissing Threads' popup menu by calling `moreBtn.click()` avoids unintended global `Escape` side effects.
- **Invariant (`renderer.js` `dm-unsend` + `TCO.Extractor.unsendDm`)**:
  1. UI requires two clicks: first click arms `confirmUnsendId` (3.5s auto-reset timer, label flips to `Confirm Unsend?` / `確定收回？`); second click executes `unsendDm(msgId)`.
  2. `unsendDm(msgId)` dispatches `mouseover` on the cached DM row (`dmRowIndex`), clicks the row's `More` / `More options` (`更多` / `更多選項`) control, polls (up to 750ms) for the `Unsend` / `收回` menu item, clicks it, and polls (up to 650ms) for the confirmation button inside `[role="dialog"]` / `[role="alertdialog"]`.
  3. If the menu item is not found, dismiss the menu by calling `moreBtn.click()` — **NEVER** dispatch a synthetic `KeyboardEvent('keydown', { key: 'Escape' })`.

- **中文重點**：收回訊息採 3.5 秒兩段式確認；原生端失敗關閉選單時只能再次點擊 `moreBtn.click()`，**絕對不可派發虛擬 `Escape` 鍵**，以免干擾全域 `Escape` 鍵盤監聽器或原生彈窗狀態。

### 3.4 MSE Live Video Mirroring / MSE 即時影片串流鏡像
- Threads `<video>` elements frequently use `blob:` MSE sources that cannot be re-fetched via URL.
- `extractor.js` indexes live video nodes in `videoNodeIndex` (`liveKey`); `schema.js` preserves poster frames via `preserveVideoPosters`.
- `renderer.js` mirrors streams using `orig.captureStream()` / `mozCaptureStream()` onto `.tco-live-video-el`, keeping `orig.muted = true` initially, detaching/reattaching seamlessly across same-post re-renders (`detachLiveVideo` / `attachLiveVideo`), and calling `stopLiveVideo()` on navigation or unmount.

### 3.5 DOM Isolation & SPA Resilience / DOM 隔離與 SPA 穩定性
- All extension DOM MUST remain inside `#tco-app-root`. Every query in `extractor.js` MUST filter out `#tco-app-root` (`isForeign`) and `[hidden]` ancestors.
- `runtime.js` ignores mutations originating inside `#tco-app-root`, remounts `#tco-app-root` if the SPA clears `document.body`, and polls `location.href` every 500ms to catch pushState transitions (`feed` ↔ `detail` ↔ `dm`).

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
   - Maintain bilingual support (`en` + `zh-Hant`) for any new user-facing string in `config.js` (`TCO.I18N`) and `popup.js` (`STRINGS`).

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
- [ ] **Feed, Filtering & Sorting / 動態牆、篩選與排序**：Verify date buckets, `All` / `Unread` tabs, `Filter` (`Has Attachments`), `Sort` (`By Likes`, `By Replies`), search box, `↑`/`↓` (`k`/`j`) navigation, and infinite scroll (`Load more messages`).
- [ ] **Replies & Sidebar / 回覆串與側邊欄**：Open a post's replies (`View replies`), expand nested sub-replies, test Like/Repost/Copy Link, and check `03_Trending Topics` and `04_Suggested Contacts` folders.
- [ ] **Privacy Blur, Lightbox & MSE Video / 模糊遮罩、燈箱與影片**：Confirm media is blurred by default, hover peek works, `Space` toggles reveal/hide, clicking revealed images opens Lightbox (`←`/`→`/`Esc`), `Esc` cleanly closes Lightbox/Help/Menus, and `blob:` videos mirror cleanly via play/pause/seek/mute/fullscreen.
- [ ] **Direct Messages (`/messages`) / 私人訊息**：Switch to `Direct Messages`, open a conversation (`/messages/t/<ID>`), scroll to top to auto-load older messages (verify newer messages remain at bottom without scroll jump), send a reply (`Enter` sends once; `Shift+Enter` adds newline; IME composition does not send), and test two-step **Unsend** (`Unsend` → `Confirm Unsend?`).
- [ ] **Global Toggle (`Alt+Shift+O`) / 全站開關**：Press `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS); verify clean unmount back to native Threads with original title/favicon restored, and press again to re-enable.

## GitHub Handoff & Branch Workflow
- **Working Branch**: All implementation commits from `agy` must be pushed to `dev` (`origin/dev`), never directly to `main`. `main` is updated only via Squash and merge after verification.
- **Verification Gate**: Always run `npm run check` before committing. Only run `npm run build` when explicitly requested by the user.
- **Public Repo Hygiene**: Always inspect `git status` and `git diff` before staging to ensure no `.env` files, tokens/keys, personal paths/data, or packaged `.zip` artifacts are committed.
