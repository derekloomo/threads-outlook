# Threads Classic Outlook

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](extension/manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D%2022.2-339933.svg)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**Classic Microsoft 365 Desktop Outlook (Windows 11 Fluent Light) workspace overlay for Threads, featuring Direct Messages, privacy controls, and full English / Traditional Chinese bilingual UI.**

**將 Threads 轉換為傳統版 Microsoft 365 桌面版 Outlook（Windows 11 Fluent 淺色單一主題）工作介面，完整支援私人訊息 (DM)、媒體隱私模糊及英文／繁體中文雙語介面。**

---

## Table of Contents / 目錄

1. [Overview & Key Features / 專案簡介與核心功能](#1-overview--key-features--專案簡介與核心功能)
2. [End-User Deployment / 一般使用者安裝與部署](#2-end-user-deployment--一般使用者安裝與部署)
3. [Developer Deployment & Release Workflow / 開發者建置與發佈流程](#3-developer-deployment--release-workflow--開發者建置與發佈流程)
4. [AI Agent Onboarding & Architecture Contract / AI 代理協作指南與架構契約](#4-ai-agent-onboarding--architecture-contract--ai-代理協作指南與架構契約)
5. [License & Inspiration / 授權條款與靈感來源](#5-license--inspiration--授權條款與靈感來源)

---

## 1. Overview & Key Features / 專案簡介與核心功能

### English

**Threads Classic Outlook** is a clean-room, zero-dependency Manifest V3 browser extension for Google Chrome and Microsoft Edge. It runs on `threads.com` and `threads.net`, projecting Threads feeds, replies, sidebar panels, and Direct Messages into a faithful **Classic Microsoft 365 Desktop Outlook (Win11 Fluent Light)** three-pane layout without modifying or proxying your account credentials.

#### Core Capabilities
- **Classic Microsoft 365 Desktop Outlook (Win11 Fluent Light Single Theme)**: Title bar with Quick Access Toolbar and search box, collapsible official Outlook Ribbon (`File`, `Home`, `Send / Receive`, `Folder`, `View`, `Help`), Navigation Rail (`Mail`, `People`, `Tasks`, `Notes`, `More Apps`), Folder Pane, Message List with date buckets (`Today`, `Yesterday`, `This Week`, `Older`), Reading Pane, and Exchange-style Status Bar.
- **Bilingual UI (`English` / `繁體中文`)**: Instant switching between English (`en`) and Traditional Chinese (`zh-Hant`) from the extension popup—covering the Ribbon, folders, timestamps, menus, toasts, and popup controls.
- **Feed, Replies & Sidebar Integration**:
  - Multi-column feed discovery, continuous scroll loading, filtering (`All`, `Unread`, `Has Attachments`), sorting (`By Date`, `By Likes`, `By Replies`), author scoping, and full-text search.
  - Inline threaded replies with OP badge, nested sub-reply expansion, like/repost synchronization, quoted post cards, and external link previews.
  - Dedicated folders for Threads sidebar panels: `03_Trending Topics` and `04_Suggested Contacts` (with one-click Follow and topic/author filtering), plus `01_Priority`, `02_Attachments`, `Sent Items`, `Deleted Items`, and `Drafts`.
- **Direct Messages (`/messages` & `/messages/t/<ID>`)**:
  - Full conversation list and reading pane mapped to the `Direct Messages` folder, including shared post cards and media attachments.
  - **Virtualized History Merge**: Merges Threads' virtualized `[role="grid"]` DOM slices (~20 mounted rows) into continuous per-thread history so scrolling up to older messages never discards newer messages, while still reflecting incoming messages and deletions.
  - **Auto-Load Older Messages**: Scroll to the top of the conversation (or click **Load older**) to pull earlier history with scroll-position preservation.
  - **Lexical-Safe Quick Reply**: Per-thread draft retention, `Enter` to send / `Shift+Enter` for newline, IME composition guard, async Lexical reconciliation before paste fallback, and single-dispatch submission.
  - **Two-Step Unsend**: Click **Unsend** → **Confirm Unsend?** (3.5s safety window) to trigger Threads' native Unsend menu and dialog without sending synthetic `Escape` keys.
- **Privacy Controls, Lightbox & MSE Live Video Mirroring**:
  - **Blur & Hover Peek**: Blurs images, link thumbnails, and videos by default; optionally peek on hover or press `Space` / click **Download pictures** to toggle visibility per post or DM thread.
  - **Lightbox Gallery**: Click any revealed image to browse in a modal lightbox using `←` / `→` and `Esc`.
  - **MSE Live Video Mirroring**: Mirrors `blob:` Media Source Extensions videos directly from Threads' live `<video>` nodes via `captureStream()` / `mozCaptureStream()`, with play/pause, seek bar, mute toggle (muted by default), and fullscreen support.
- **Tab Title & Favicon Disguise + Zero-Flicker Boot**: Replaces the browser tab title (default `Inbox - <accountEmail> - Outlook` / `收件匣 - <accountEmail> - Outlook`, or a custom title) and injects an Outlook SVG favicon. A `document_start` preload cache (`localStorage`) covers the tab before initial paint with a 10-second failsafe.

### 繁體中文

**Threads Classic Outlook** 是一款以潔淨室方式原創開發、零外部依賴的 Manifest V3 瀏覽器擴充功能（支援 Chrome 與 Microsoft Edge）。它運作於 `threads.com` 及 `threads.net`，將 Threads 動態牆、回覆串、側邊欄與私人訊息即時映射為**傳統版 Microsoft 365 桌面版 Outlook（Win11 Fluent 淺色單一主題）**三欄式介面，全程僅在瀏覽器本機操作 DOM，不存取或傳送任何帳號憑證。

#### 核心功能
- **傳統版 Microsoft 365 桌面版 Outlook（Win11 Fluent 淺色單一主題）**：完整呈現標題列與快速存取工具列、全域搜尋列、可摺疊官方功能區（`檔案`、`常用`、`傳送/接收`、`資料夾`、`檢視`、`說明`）、左側導覽軌（`郵件`、`連絡人`、`工作`、`記事`、`更多應用程式`）、資料夾樹、依日期分組的郵件清單（`今天`、`昨天`、`本週`、`更早`）、閱讀窗格與 Exchange 狀態列。
- **雙語介面（`English` / `繁體中文`）**：可於擴充功能彈出視窗即時切換英文（`en`）與繁體中文（`zh-Hant`），涵蓋功能區、資料夾、時間格式、選單、提示訊息與設定視窗。
- **動態牆、回覆串與側邊欄整合**：
  - 自動偵測多欄主動態牆、捲動載入更多貼文、支援篩選（`全部`、`未讀取`、`含附件`）、排序（`依日期`、`依讚數`、`依回覆數`）、寄件者篩選與即時關鍵字搜尋。
  - 閱讀窗格內直接展開討論串回覆、標示原作者徽章、展開子回覆、同步按讚與轉發、顯示引用貼文與外部連結預覽卡。
  - 整合 Threads 側邊欄為專屬資料夾：`03_最新趨勢話題` 與 `04_追蹤建議`（支援一鍵追蹤及載入相關貼文），並提供 `01_重點追蹤`、`02_含附件郵件`、`寄件備份`、`已刪除的項目` 與 `草稿`。
- **私人訊息 Direct Messages（`/messages` 與 `/messages/t/<ID>`）**：
  - 透過 `私人訊息 (DM)` 資料夾檢視對話清單、對話內容、分享的貼文卡片與圖片／影片附件。
  - **虛擬化歷史合併**：將 Threads `[role="grid"]` 僅掛載約 20 列的虛擬化視窗切片無縫合併至各對話累積歷史，向上捲動載入舊訊息時保留底部最新訊息，同時即時反映新訊息與收回刪除。
  - **自動載入較早訊息**：捲動至對話頂部或點擊「**載入較早訊息**」即可自動觸發向上載入，並維持目前捲動位置不跳動。
  - **Lexical 安全快速回覆**：支援各對話獨立保留草稿、`Enter` 傳送／`Shift+Enter` 換行、輸入法組字（IME）防護、等待 Lexical 非同步狀態同步後才啟用剪貼簿備援、以及單次 Enter 送出機制。
  - **兩段式收回（Unsend）**：點擊「**收回**」→ 3.5 秒確認視窗「**確定收回？**」，自動操作原生選單與確認對話框，全程不派發虛擬 `Escape` 鍵。
- **媒體隱私防護、燈箱與 MSE 串流影片鏡像**：
  - **預設模糊與懸停預覽**：圖片、連結縮圖與影片預設套用模糊遮罩；支援滑鼠懸停微預覽，並可按 `Space` 或點擊「**顯示內容**」逐篇或逐對話切換顯示。
  - **圖片燈箱檢視**：點擊已顯示的圖片即可於燈箱中放大檢視，支援 `←` / `→` 切換與 `Esc` 關閉。
  - **MSE 影片即時鏡像**：針對 Threads 的 `blob:` MSE 串流影片，透過 `captureStream()` / `mozCaptureStream()` 即時鏡像至閱讀窗格播放器，提供播放／暫停、進度條拖曳、靜音切換（預設靜音）與全螢幕播放。
- **分頁標題與圖示偽裝＋無閃爍啟動**：自動將瀏覽器分頁標題替換為 Outlook 格式（預設 `收件匣 - <accountEmail> - Outlook` 或自訂標題）並換上 Outlook SVG 圖示；於 `document_start` 讀取 `localStorage` 快取先行遮罩，避免載入瞬間露出原生畫面（附 10 秒防卡死保護）。

### Ribbon Tabs & Home Groups / 功能區分頁與常用群組

| Ribbon Tab (EN / 繁中) | Action / 功能 |
|---|---|
| **File / 檔案** | Sync all folders, Load more messages, Return to original Threads / 同步所有資料夾、載入更多郵件、切換回原版 Threads |
| **Home / 常用** | Return to Inbox & display official Classic Outlook Home Ribbon / 返回收件匣並顯示傳統版常用功能區 |
| **Send / Receive / 傳送/接收** | Trigger immediate DOM resync / 立即同步最新貼文與私訊 |
| **Folder / 資料夾** | Collapse or expand the Folder Pane / 摺疊或展開左側資料夾窗格 |
| **View / 檢視** | Toggle Blur Media, Hover Peek, `[External]` prefix, and Folder Pane / 切換媒體模糊、懸停預覽、外部前綴與資料夾窗格 |
| **Help / 說明** | Open Keyboard Shortcuts & Help dialog / 開啟鍵盤快速鍵說明視窗 |

**Home Ribbon Groups (Official Outlook Labels Only / 僅採用官方 Outlook 標籤)**：`New (新增)` · `Delete (刪除)` · `Respond (回應)` · `Quick Steps (快速步驟)` · `Move (移動)` · `Tags (標記)` · `Find (尋找)` · `Speech (語音)` · `Language (語言)`

### Keyboard Shortcuts / 鍵盤快速鍵

| Shortcut / 快速鍵 | Scope / 作用範圍 | Action (EN / 繁中) |
|---|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Global / 全域 | Toggle Classic Outlook overlay on all Threads tabs / 全站開關傳統版 Outlook 介面 |
| `Esc` | Overlay / 介面內 | Close Lightbox, Help dialog, or open dropdown menu / 關閉燈箱、說明視窗或已開啟的下拉選單 |
| `↑` / `↓` or `k` / `j` | Message List / 郵件清單 | Select previous / next message / 切換上一封或下一封郵件 |
| `Space` | Reading Pane / 閱讀窗格 | Reveal or hide blurred images & videos in current post or DM / 顯示或隱藏目前貼文或私訊中的圖片與影片 |
| `←` / `→` | Lightbox / 燈箱檢視 | Previous / next image / 切換上一張或下一張圖片 |
| `Enter` / `Shift+Enter` | DM Reply Box / 私訊回覆框 | Send DM reply / Insert newline / 傳送私訊回覆／換行 |

---

## 2. End-User Deployment / 一般使用者安裝與部署

### Load Unpacked from Release ZIP or Source (Chrome / Edge) / 從發佈壓縮檔或原始碼載入未封裝項目

#### English
1. Download the latest `threads-outlook-vX.Y.Z.zip` (or `threads-outlook.zip`) from **GitHub Releases** and extract it to a folder, **or** clone this repository to obtain the `extension/` directory containing `manifest.json`.
2. Open your browser's Extensions page:
   - **Google Chrome**: navigate to `chrome://extensions/`
   - **Microsoft Edge**: navigate to `edge://extensions/`
3. Enable **Developer mode** (top-right toggle in Chrome; left sidebar toggle in Edge).
4. Click **Load unpacked** and select the extracted release folder (or the **`extension/`** folder from source — the directory containing `manifest.json`, **not** the repository root).
5. Pin **Threads Classic Outlook** to the toolbar, then open `https://www.threads.com/`.
6. Click the extension icon to configure:
   - **Display Language**: `English` or `繁體中文`
   - **Privacy & Display**: Blur media, Hover peek, `[External]` / `[外部郵件]` subject prefix, Tab title & icon disguise
   - **Mailbox Identity**: Account Email, Display Name, and Custom Tab Title

#### 繁體中文
1. 從 **GitHub Releases** 下載最新版的 `threads-outlook-vX.Y.Z.zip`（或 `threads-outlook.zip`）並解壓縮，**或**複製本儲存庫以取得內含 `manifest.json` 的 `extension/` 資料夾。
2. 開啟瀏覽器擴充功能管理頁面：
   - **Google Chrome**：前往 `chrome://extensions/`
   - **Microsoft Edge**：前往 `edge://extensions/`
3. 開啟「**開發人員模式**」（Chrome 位於右上角；Edge 位於左側欄）。
4. 點擊「**載入未封裝項目**」，並選擇解壓縮後的資料夾（或原始碼中的 **`extension/`** 資料夾，即包含 `manifest.json` 的目錄，**而非**儲存庫根目錄）。
5. 將 **Threads Classic Outlook** 釘選至瀏覽器工具列，接著開啟 `https://www.threads.com/` 即可自動套用。
6. 點擊工具列上的擴充功能圖示，即可即時設定：
   - **顯示語言**：`English` 或 `繁體中文`
   - **私隱與顯示**：預設模糊圖片及影片、滑鼠懸停預覽、主旨外部郵件前綴、偽裝分頁標題及圖示
   - **信箱身分設定**：帳號電郵、顯示名稱、自訂分頁標題

### Updating & Customizing Shortcuts / 更新與自訂快速鍵

#### English
- **Updating**: Pull the latest changes (or replace the extracted folder with the new release ZIP contents), return to `chrome://extensions/` or `edge://extensions/`, click the **Reload** icon on **Threads Classic Outlook**, and refresh open Threads tabs.
- **Shortcut Setup**: Open `chrome://extensions/shortcuts` (Chrome) or `edge://extensions/shortcuts` (Edge), locate **Threads Classic Outlook → Toggle Classic Outlook mailbox overlay on Threads tabs**, and customize `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) if it conflicts with another tool.

#### 繁體中文
- **更新擴充功能**：拉取最新程式碼（或以新版 Release 壓縮檔覆蓋原解壓縮目錄），回到 `chrome://extensions/` 或 `edge://extensions/` 點擊 **Threads Classic Outlook** 的「**重新載入**」按鈕，再重新整理已開啟的 Threads 分頁即可。
- **自訂快速鍵**：前往 `chrome://extensions/shortcuts`（Chrome）或 `edge://extensions/shortcuts`（Edge），找到 **Threads Classic Outlook** 的開關項目，即可依需要調整 `Alt+Shift+O`（macOS 為 `MacCtrl+Shift+O`）。

---

## 3. Developer Deployment & Release Workflow / 開發者建置與發佈流程

### Prerequisites / 環境需求

- **Node.js `>= 22.2`** (native ESM + `node:zlib`, **zero external runtime or build dependencies** / 零外部執行期與建置期依賴，無需 `npm install`).
- All source and documentation files use **UTF-8 without BOM**.

### Directory Layout / 專案目錄結構

```text
threads-outlook/
├── .github/
│   └── workflows/
│       └── release.yml       # Automated check, ZIP build & GitHub Release workflow
├── AGENTS.md                 # AI agent & contributor engineering contract
├── LICENSE                   # MIT License
├── README.md                 # Bilingual documentation (this file)
├── package.json              # Scripts & package metadata (zero dependencies)
├── .gitignore
├── tools/
│   ├── verify.mjs            # Manifest, file-existence & `node --check` validator
│   ├── pack.mjs              # Pure-JS CRC32 + zlib ZIP packager
│   └── sync-version.mjs      # Syncs package.json version into extension/manifest.json
├── dist/                     # Generated release archives (git-ignored)
│   ├── threads-outlook-v<ver>.zip
│   └── threads-outlook.zip
└── extension/                # Load-unpacked target directory (MV3)
    ├── README.md             # Quick-start unpacked guide
    ├── manifest.json         # MV3 manifest
    ├── assets/
    │   ├── icon-16.png
    │   ├── icon-48.png
    │   └── icon-128.png
    ├── app/
    │   ├── styles.css        # Single Win11 Fluent Light Classic Outlook stylesheet
    │   ├── preload.js        # document_start anti-flicker cover & title guard
    │   ├── config.js         # DEFAULT_CONFIG, utilities, I18N (en / zh-Hant)
    │   ├── schema.js         # Post record schema, poster preservation & DM merge
    │   ├── extractor.js      # Threads SPA DOM scraper & action drivers (Feed/DM)
    │   ├── renderer.js       # TCO.MailboxView UI, Lightbox & MSE video mirror
    │   ├── runtime.js        # Storage, tab disguise, SPA observers & messaging
    │   └── worker.js         # MV3 background service worker & global shortcut
    └── popup/
        ├── popup.html        # Extension popup markup
        ├── popup.css         # Popup Fluent Light styles
        └── popup.js          # Popup state sync & tab messaging
```

### Verification & Build Commands / 驗證與打包指令

#### English
```bash
# 1. Validate manifest.json, version parity with package.json,
#    referenced asset/script paths, and JS syntax via `node --check`
npm run check

# 2. Run verification and build pure-JS release ZIPs into dist/
#    Outputs: dist/threads-outlook-v<ver>.zip and dist/threads-outlook.zip
npm run build
```

#### 繁體中文
```bash
# 1. 驗證 manifest.json、與 package.json 的版本一致性、
#    所有引用檔案是否存在，以及對 extension/ 下全部 .js 執行 `node --check` 語法檢查
npm run check

# 2. 自動先執行驗證，再以純 JS CRC32 + node:zlib 打包至 dist/
#    產出檔案：dist/threads-outlook-v<ver>.zip 與 dist/threads-outlook.zip
npm run build
```

### Version Bump & Automated GitHub Actions Release / 版本升級與 GitHub Actions 自動發佈流程

#### English
1. Bump and synchronize the version across `package.json` and `extension/manifest.json`:
   ```bash
   npm run bump:patch   # or bump:minor / bump:major
   # Or after editing package.json manually:
   npm run sync-version
   ```
2. Perform the Manual Browser QA checklist (see [`AGENTS.md`](AGENTS.md)) on Chrome/Edge, then commit the release changes and push a matching semver tag `vX.Y.Z` (e.g., `v1.1.0`):
   ```bash
   git tag vX.Y.Z
   git push origin main --follow-tags
   ```
3. **Automated GitHub Actions Release (`.github/workflows/release.yml`)**:
   - Triggered automatically when pushing any `v*` tag (and also supports manual `workflow_dispatch` runs for build artifact testing).
   - Runs on `ubuntu-latest` with Node.js `22` (`permissions: contents: write`).
   - Verifies that the pushed tag `vX.Y.Z` matches `package.json` (while `npm run check` verifies `extension/manifest.json` matches `package.json`).
   - Executes `npm run check` and `npm run build` to produce:
     - `dist/threads-outlook-vX.Y.Z.zip` (versioned release archive)
     - `dist/threads-outlook.zip` (latest unversioned archive)
     - Both archives exclude `*.old`, `*.md`, dotfiles, and `Thumbs.db`.
   - Uploads `dist/*.zip` as a workflow artifact (`threads-outlook-dist`) and automatically creates (or updates via `--clobber`) a GitHub Release titled `Threads Classic Outlook vX.Y.Z` with auto-generated release notes and both ZIP files attached.

#### 繁體中文
1. 升級並同步 `package.json` 與 `extension/manifest.json` 的版本號：
   ```bash
   npm run bump:patch   # 或 bump:minor / bump:major
   # 若手動修改 package.json 後，可執行：
   npm run sync-version
   ```
2. 於 Chrome / Edge 完成手動瀏覽器 QA 驗收清單（詳見 [`AGENTS.md`](AGENTS.md)），提交版本異動後建立並推送對應版本號的標籤 `vX.Y.Z`（例如 `v1.1.0`）：
   ```bash
   git tag vX.Y.Z
   git push origin main --follow-tags
   ```
3. **GitHub Actions 自動發佈工作流程（`.github/workflows/release.yml`）**：
   - 推送任何 `v*` 標籤時自動觸發（亦支援手動 `workflow_dispatch` 觸發建置與下載構建產物）。
   - 於 `ubuntu-latest` 搭配 Node.js `22` 執行（`permissions: contents: write`）。
   - 自動檢查標籤 `vX.Y.Z` 是否與 `package.json` 版本一致（`npm run check` 同時驗證 `extension/manifest.json` 與 `package.json` 版本一致）。
   - 自動執行 `npm run check` 與 `npm run build` 產生兩個發佈壓縮檔（自動排除 `*.old`、`*.md`、隱藏檔及 `Thumbs.db`）：
     - `dist/threads-outlook-vX.Y.Z.zip`（含版本號發佈封裝）
     - `dist/threads-outlook.zip`（最新版固定檔名封裝）
   - 上傳 `dist/*.zip` 作為 Workflow Artifact（`threads-outlook-dist`），並自動建立（或以 `--clobber` 更新）名為 `Threads Classic Outlook vX.Y.Z` 的 GitHub Release，附加自動產生的版本說明與上述兩個 ZIP 壓縮檔。

---

## 4. AI Agent Onboarding & Architecture Contract / AI 代理協作指南與架構契約

### English

External AI coding agents and contributors **must read [`AGENTS.md`](AGENTS.md) before editing any code**.

#### Quick Architecture Summary
- **Global Namespace & Load Order**: Content scripts share `window.TCO` (zero bundler, IIFE modules).
  - `document_start`: `app/styles.css`, `app/preload.js`
  - `document_end` (strict order): `app/config.js` → `app/schema.js` → `app/extractor.js` → `app/renderer.js` → `app/runtime.js`
  - Background MV3 Service Worker: `app/worker.js`
  - Action Popup: `popup/popup.html`, `popup/popup.css`, `popup/popup.js`
- **Module Responsibilities**:
  - `config.js`: `TCO.DEFAULT_CONFIG`, `TCO.CACHE_KEY`, HTML/time/count utilities, `TCO.I18N` (`en`, `zh-Hant`).
  - `schema.js`: `TCO.Schema` (`createPostRecord`, `hasPostChanged`, `preserveVideoPosters`, `dmMessageSignature`, `mergeDmHistory`).
  - `extractor.js`: `TCO.Extractor` (read-only DOM scrapers + action drivers for Feed, Replies, Sidebar, Live Video, and DM).
  - `renderer.js`: `TCO.MailboxView` (three-pane Outlook UI, keyed list reconciliation, Lightbox, MSE live video mirror, keyboard handling).
  - `runtime.js`: `TCO.Runtime` (boot lifecycle, `chrome.storage.sync`, `localStorage` preload cache, tab title/favicon guard, SPA `MutationObserver` + URL polling, runtime message listener).
- **Message Contract**:
  - `TCO_PATCH_CONFIG`: Broadcasts partial config updates from `worker.js` / `popup.js` to content scripts.
  - `TCO_GET_STATE`: Probes `{ enabled, itemCount }` from the active Threads tab for popup status display.
- **DOM Adapter Boundaries**:
  - Every Threads DOM selector and write interaction belongs strictly in `app/extractor.js` and must ignore `#tco-app-root` (`isForeign`).
  - Preserve all Threads DM invariants: virtualized `[role="grid"]` overlap merging (`mergeDmHistory`), async Lexical reconciliation before paste fallback in `sendDm`, single `Enter` keydown submission, and two-step Unsend without dispatching synthetic `Escape`.
- **Manual QA Checklist**: Follow the full verification & browser QA checklist in [`AGENTS.md`](AGENTS.md) after every behavioral change.

### 繁體中文

外部 AI 開發代理與貢獻者在修改任何程式碼前，**必須先詳閱 [`AGENTS.md`](AGENTS.md)**。

#### 架構摘要
- **全域命名空間與載入順序**：內容腳本以無打包 IIFE 模式共用 `window.TCO`。
  - `document_start`：`app/styles.css`、`app/preload.js`
  - `document_end`（嚴格依序）：`app/config.js` → `app/schema.js` → `app/extractor.js` → `app/renderer.js` → `app/runtime.js`
  - 背景 Service Worker：`app/worker.js`
  - 彈出設定視窗：`popup/popup.html`、`popup/popup.css`、`popup/popup.js`
- **模組職責劃分**：
  - `config.js`：`TCO.DEFAULT_CONFIG`、`TCO.CACHE_KEY`、文字／時間／數值格式化工具與雙語字典 `TCO.I18N`。
  - `schema.js`：`TCO.Schema`（貼文資料結構、影片縮圖保留、DM 虛擬化歷史合併演算法）。
  - `extractor.js`：`TCO.Extractor`（Threads DOM 擷取器與動態牆／回覆／側邊欄／影片／私訊操作驅動）。
  - `renderer.js`：`TCO.MailboxView`（Outlook 三欄介面、鍵值差異更新、燈箱、MSE 影片鏡像與快捷鍵處理）。
  - `runtime.js`：`TCO.Runtime`（啟動生命週期、`chrome.storage.sync` 同步、分頁偽裝、SPA 監聽與訊息派發）。
- **訊息契約**：
  - `TCO_PATCH_CONFIG`：由 `worker.js` 或 `popup.js` 廣播設定更新至所有 Threads 分頁。
  - `TCO_GET_STATE`：由 `popup.js` 查詢目前分頁的 `{ enabled, itemCount }` 狀態。
- **DOM 轉接邊界**：
  - 所有針對 Threads DOM 的查詢與互動必須集中於 `app/extractor.js`，並一律排除 `#tco-app-root`。
  - 嚴格維護 DM 核心不變量：`[role="grid"]` 虛擬化重疊合併、Lexical 非同步調和後才使用貼上備援、單次 `Enter` 送出，以及兩段式收回絕不派發虛擬 `Escape`。
- **手動瀏覽器 QA**：每次行為異動後，請依 [`AGENTS.md`](AGENTS.md) 中的完整檢查清單逐項驗證。

---

## 5. License & Inspiration / 授權條款與靈感來源

### MIT License / MIT 授權條款

Copyright (c) 2026 derekloomo

This project is licensed under the **MIT License** — see the [`LICENSE`](LICENSE) file for full details.
本專案採用 **MIT 授權條款**釋出，完整內容請參閱 [`LICENSE`](LICENSE)。

### Inspiration / 靈感來源

Inspired by community mailbox skins and classic desktop productivity workspaces / 靈感源自社群信箱介面設計與經典桌面辦公介面。
