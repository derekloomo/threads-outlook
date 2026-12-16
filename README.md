# Threads Classic Outlook

**繁體中文** | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D%2022.2-339933.svg)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**將 Threads 轉換為傳統版 Microsoft 365 桌面版 Outlook（Windows 11 Fluent 淺色單一主題）工作介面，原生支援 Threads 真實動態分頁（為你推薦／追蹤中／已讚好／已儲存）、直接回覆與發佈貼文、私人訊息 (DM) 與兩段式收回、媒體隱私模糊及英文／繁體中文雙語介面。**

---

## 目錄

1. [專案簡介與核心功能](#1-專案簡介與核心功能)
2. [一般使用者安裝、上手教學與私隱說明](#2-一般使用者安裝上手教學與私隱說明)
3. [開發者建置與發佈流程](#3-開發者建置與發佈流程)
4. [AI 代理協作指南與架構契約](#4-ai-代理協作指南與架構契約)
5. [授權條款與靈感來源](#5-授權條款與靈感來源)

---

## 1. 專案簡介與核心功能

**Threads Classic Outlook** 是一款以潔淨室方式原創開發、零外部依賴的 Manifest V3 瀏覽器擴充功能（支援 Google Chrome 與 Microsoft Edge）。它運作於 `threads.com` 及 `threads.net`，將 Threads 的動態牆、追蹤動態、已讚好／已儲存貼文、回覆串、側邊欄與私人訊息即時映射為**傳統版 Microsoft 365 桌面版 Outlook（Win11 Fluent 淺色單一主題）**三欄式介面，全程僅在瀏覽器本機操作 DOM，不存取或傳送任何帳號憑證。

### 核心功能

- **傳統版 Microsoft 365 桌面版 Outlook（Win11 Fluent 淺色單一主題）與乾淨主旨**：
  - 完整呈現標題列與快速存取工具列、全域搜尋列、可摺疊官方功能區（`檔案`、`常用`、`傳送/接收`、`資料夾`、`檢視`、`說明`）、左側導覽軌（`郵件`、`私訊`、`連絡人`、`待辦事項`、`更多應用程式`）、可摺疊分組資料夾樹、依嚴格本機日曆午夜分組的郵件清單（`今天`、`昨天`、`本週`、`更早`）、閱讀窗格與靜態 Exchange 狀態列。
  - **啟動安全著陸（Safe-Landing Blank Reading Pane）**：預設啟動時保持右側閱讀窗格空白（`blankReadingOnStart`），直至使用者親自點選貼文才展開內容，避免一開啟即露出圖片或敏感文字。
  - **未讀藍色指示條與即時按鈕回饋**：新同步項目預設顯示經典 Outlook 左側藍條（`Mark as unread` 支援隨時手動標回未讀）；所有操作按鈕（同步、傳送、複製連結、標記已讀／未讀、旗標、顯示／隱藏媒體）透過 `flashButtonState` 直接在按鈕上顯示 `傳送中…`／`已傳送 ✓` 等即時回饋並配合浮動 Toast 提示，不再靜默吞入底部狀態列。
  - 郵件主旨保持乾淨 Outlook 風格顯示，不加上 `[EXT]` 外部前綴標籤。
- **真實功能性左側導覽列與 Threads 路由同步**：
  - **我的最愛（可摺疊）**：直接對應 Threads 真實頁面與獨立快取桶，彼此切換不互相覆蓋，並附 `navGen` 競態防護，杜絕舊頁面快照把使用者拉回錯誤資料夾：
    - **為你推薦（For You）** → `/`（支援「焦點／其他」分頁與未讀計數）
    - **追蹤中（Following）** → `/following`
    - **已讚好（Liked）** → `/liked`
    - **已儲存（Saved）** → `/saved`
    - **私訊（Direct Messages）** → `/messages/`
  - **帳號信箱資料夾（可摺疊，零重複 ID）**：`含附件`、`重要追蹤`、`熱門趨勢`、`推薦追蹤`、`已傳送`、`草稿`（獨立撰寫／回覆疊層，支援撰寫新貼文及直接回覆貼文，不破壞左側導覽軌選取狀態）、`已刪除`。
- **雙語介面（`English` / `繁體中文`）**：
  - 可於擴充功能彈出視窗即時切換英文（`en`）與繁體中文（`zh-Hant`），涵蓋功能區、資料夾、時間格式、選單、提示訊息與設定視窗（並經自動化檢查確保雙語鍵值 100% 一致）。
- **直接回覆及發佈 Threads 貼文（支援多圖附件）**：
  - 於快速存取工具列、常用功能區（「回應」群組）、貼文閱讀卡或回覆卡點擊「**回覆**」（或按快速鍵 `R`），即可開啟 Outlook 回覆窗格（自動帶入 `@username` 收件者、`Re:` 主旨、原貼文引文摘要與各目標獨立草稿保留）；按 `N`、於功能區點擊「**新增電子郵件**」或由「草稿」資料夾則可撰寫全新串文。
  - 新貼文與回覆均支援**最多 10 張圖片附件**（附即時縮圖預覽列與單張移除按鈕，亦支援純圖片無文字發佈）；按下「**傳送**」或 `Ctrl+Enter`（macOS 為 `Cmd+Enter`）即透過 Lexical 安全輸入與提交驅動發佈至 Threads，成功後在按鈕顯示 `已傳送 ✓`、清除草稿／圖片並排程重同步；若發佈失敗則完整保留文字與已選圖片。
- **Relay JSON 攔截、標準化 Store 與背景即時詳情擷取**：
  - **四層標準化 JSON 資料管線**：透過 `MAIN` world 的被動網絡攔截器（`app/net-tap.js`）監聽初始 `<script data-sjs>` 及同源 GraphQL（`/api/graphql`、`/graphql/query`）回應，解析並寫入標準化 `TCO.Store`（`entities` / `collections` / `pending` / `ui` + `'feed'` / `'reading'` / `'chrome'` / `'dm'` 切片訂閱），DOM 擷取保留作為後備方案。
  - **免跳轉背景載入回覆（`fetchPostDetailReplies`）**：點擊「**載入回覆**」時優先直接背景抓取該貼文永久連結的 Relay JSON 並合併至 `repliesByPostId`，原地展開巢狀回覆串且完全不切換 SPA 頁面或造成捲動跳位（僅於無 JSON 資料時才退回 SPA 導覽）；配合 4.5 秒樂觀讚好鎖與等寬數字（`tabular-nums`），按讚數字零抖動、零回彈。
  - **動態牆與貼文過濾防護**：支援捲動載入更多貼文、篩選（`全部`、`未讀取`、`含附件`）、排序（`依日期`、`依讚數`、`依回覆數`）、寄件者／話題篩選與即時搜尋；嚴格排除 `[role="dialog"]`（例如 Post activity 按讚名單）、懸浮用戶卡與底部「更多／推薦串文」區塊，防止非貼文內容或回覆污染動態牆。
  - 整合 Threads 側邊欄為「熱門趨勢」與「推薦追蹤」資料夾（支援一鍵追蹤及載入相關貼文），並於「連絡人」與「待辦事項」檢視中整理寄件者與已標記貼文。
- **私人訊息 Direct Messages（`/messages` 與 `/messages/t/<ID>`）**：
  - 透過導覽軌或「私訊」資料夾檢視對話清單、對話內容（準確區分對方與自己傳送的訊息並以設定的 `displayName`／「`我`」標示）、分享的貼文卡片與圖片／影片附件；切換回其他資料夾時正確保留目標資料夾。
  - **虛擬化歷史合併**：將 Threads `[role="grid"]` 僅掛載約 20 列的虛擬化視窗切片無縫合併至各對話累積歷史，向上捲動載入舊訊息時保留底部最新訊息，同時即時反映新訊息與收回刪除。
  - **自動載入較早訊息**：捲動至對話頂部或點擊「**載入較早訊息**」即可自動觸發向上載入，並維持目前捲動位置不跳動。
  - **Lexical 安全快速回覆**：原地更新對話清單而不破壞輸入框焦點與草稿；支援 `Enter` 傳送／`Shift+Enter` 換行、輸入法組字（IME）防護、等待 Lexical 非同步狀態調和後才啟用剪貼簿備援、以及單次 Enter 送出機制。
  - **兩段式收回（Unsend）**：點擊「**收回**」→ 3.5 秒確認視窗「**確定收回？**」，自動操作原生選單與確認對話框，全程不派發虛擬 `Escape` 鍵。
- **媒體隱私防護、單擊暫時解鎖與 MSE 串流影片鏡像**：
  - **預設模糊與懸停微預覽**：圖片、連結縮圖與影片預設套用模糊遮罩；支援滑鼠懸停微預覽，亦可直接**單擊個別模糊媒體**暫時檢視原圖（切換貼文、按下 `Esc` 或 Boss Key 時自動重新模糊），或按 `Space`／點擊「**顯示內容**」切換整篇顯示狀態。
  - **圖片燈箱檢視**：點擊已顯示的圖片即可於燈箱中放大檢視，支援 `←` / `→` 切換與 `Esc` 關閉。
  - **MSE 影片即時鏡像**：由獨立 `VideoMirror` 模組透過 `captureStream()` / `mozCaptureStream()` 將 Threads 的 `blob:` MSE 串流影片即時鏡像至閱讀窗格播放器，提供播放／暫停、進度條拖曳、靜音切換（預設靜音）與全螢幕播放。
- **分頁偽裝、雙擊 Esc 老闆鍵、Style B 品牌圖示與無閃爍啟動**：
  - 工具列與標題列採用 Style B 融合圖示（Classic Outlook 藍信封 × Threads `@` 標誌）；啟用分頁偽裝（`disguiseTab`）時，瀏覽器分頁標題維持純 Outlook 格式（預設 `收件匣 - <accountEmail> - Outlook`）並套用純 Outlook SVG 圖示。
  - 連續按兩下 **`Esc × 2`（Boss Key）** 可瞬間清空閱讀窗格、還原空白著陸畫面並重新模糊所有已暫時解鎖媒體；`document_start` 配合 `localStorage` 預載遮罩與 10 秒保險，確保載入瞬間絕不露出原生 Threads 畫面。

### 功能區分頁與常用群組

| 功能區分頁 | 功能說明 |
|---|---|
| **檔案（File）** | 同步所有資料夾、載入更多郵件、切換回原版 Threads |
| **常用（Home）** | 返回「為你推薦」收件匣並顯示傳統版常用功能區 |
| **傳送/接收（Send / Receive）** | 立即同步最新貼文與私訊 |
| **資料夾（Folder）** | 摺疊或展開左側資料夾窗格 |
| **檢視（View）** | 切換媒體模糊、懸停預覽與資料夾窗格 |
| **說明（Help）** | 開啟鍵盤快速鍵說明視窗 |

**常用功能區群組（僅採用官方 Outlook 標籤）**：`新增` · `刪除` · `回應` · `快速步驟` · `移動` · `標記` · `尋找` · `語音` · `語言`

### 鍵盤快速鍵

| 快速鍵 | 作用範圍 | 功能說明 |
|---|---|---|
| `Alt+Shift+O`（macOS 為 `MacCtrl+Shift+O`） | 全域 | 全站開關傳統版 Outlook 介面 |
| `Esc` | 介面內 | 關閉燈箱、說明視窗或已開啟的下拉選單 |
| `Esc × 2` | 全域（介面內） | **老闆鍵（Boss Key）**：清空閱讀窗格、隱藏所有暫時解鎖媒體並回到空白著陸頁 |
| `↑` / `↓` 或 `k` / `j` | 清單窗格 | 切換上一封或下一封項目（郵件／私訊／連絡人／待辦事項） |
| `R` | 介面內 | 回覆目前選取的貼文 |
| `N` | 介面內 | 開啟撰寫窗格發佈新串文 |
| `Space` | 閱讀窗格 | 顯示或隱藏目前貼文或私訊中的圖片與影片 |
| `←` / `→` | 燈箱檢視 | 切換上一張或下一張圖片 |
| `Enter` / `Shift+Enter` | 私訊回覆框 | 傳送私訊回覆／插入換行 |
| `Ctrl+Enter`（macOS 為 `Cmd+Enter`） | 撰寫／回覆窗格 | 直接發佈貼文或回覆至 Threads |

---

## 2. 一般使用者安裝、上手教學與私隱說明

### 安裝教學

- **從 GitHub Releases 側載安裝（Google Chrome / Microsoft Edge）**：
  1. 前往本儲存庫的 **GitHub Releases** 下載最新版 `threads-outlook-vX.Y.Z.zip`（或 `threads-outlook.zip`）。
  2. 將壓縮檔解壓縮至一個**不會刪除或移動的固定資料夾**（例如 `C:\Extensions\threads-outlook`；若日後刪除或移動該資料夾，瀏覽器重啟後將無法載入擴充功能）。*若直接複製／下載本儲存庫原始碼，可直接選取包含 `manifest.json` 的儲存庫根目錄（無需再進入子資料夾）。*
  3. 開啟瀏覽器擴充功能管理頁面：
     - **Google Chrome**：前往 `chrome://extensions/`
     - **Microsoft Edge**：前往 `edge://extensions/`
  4. 開啟「**開發人員模式**」（Chrome 位於右上角；Edge 位於左側欄）。
  5. 點擊「**載入未封裝項目**」，並直接選取剛才解壓縮的固定資料夾（或包含 `manifest.json` 的儲存庫根目錄）。
- **Chrome 線上應用程式商店（預留）**：日後如上架 Chrome Web Store，直接點擊「加到 Chrome」即可完成安裝，無需上述手動側載步驟。

### 首次使用

1. 直接在瀏覽器如常登入 `https://www.threads.com/`（**無需**在擴充功能內另外輸入帳號或密碼）。
2. 若安裝擴充功能前已開啟 Threads 分頁，請按 `F5` 重新整理分頁，傳統版 Outlook 介面便會即時啟用。
3. 建議將 **Threads Classic Outlook** 釘選至瀏覽器工具列，方便隨時開關與調整設定。

### 功能與保命設定速覽

- **工具列開關與即時設定**：點擊工具列擴充功能圖示（或按全域快速鍵 `Alt+Shift+O`／macOS `MacCtrl+Shift+O`）即可一鍵開關 Outlook 介面、即時切換語言（`English` / `繁體中文`），以及自訂信箱電郵、顯示名稱與分頁標題。
- **媒體模糊、單擊暫時檢視與老闆鍵**：圖片、連結縮圖及影片預設套用模糊遮罩；滑鼠懸停可微預覽，單擊單張模糊圖片可暫時檢視（切換貼文或按 `Esc × 2` 老闆鍵即自動清空並重新模糊），或按 `Space`／點擊「**顯示內容**」整篇切換。
- **分頁偽裝（`disguiseTab`）與安全著陸空白頁**：預設啟動時保持右側閱讀窗格空白，且自動將分頁標題與圖示偽裝為純 Outlook 樣式，配合啟動前預載遮罩，避免打開分頁瞬間露出 Threads 原生畫面。
- **直接回覆與發佈貼文（含多圖附件）**：按 `R` 或點擊「**回覆**」開啟 Outlook 回覆窗格，按 `N` 或「**新增電子郵件**」開啟新串文窗格；支援附加最多 10 張圖片並以 `Ctrl+Enter`／`Cmd+Enter` 直接送出，按鈕即時顯示發佈進度。
- **私訊（DM）與兩段式收回**：於「私訊」資料夾直接閱讀與回覆對話；點擊「**收回**」後設有 3.5 秒兩段式確認防止誤觸。
- **更新與自訂快速鍵**：更新時以新版 Release 壓縮檔覆蓋原固定資料夾（或拉取最新原始碼），回到 `chrome://extensions/` 或 `edge://extensions/` 點擊「**重新載入**」，再重新整理已開啟的 Threads 分頁即可；如需修改快速鍵，請前往 `chrome://extensions/shortcuts` 或 `edge://extensions/shortcuts`。

### 私隱與安全

- **100% 瀏覽器本機執行**：所有介面渲染與 DOM 映射完全在你的瀏覽器本機執行，不經過任何第三方中繼伺服器。
- **零資料收集**：不存取、記錄、儲存或上傳任何帳號密碼、Cookie、登入憑證、貼文或私訊內容，亦不含任何遙測（Telemetry）或追蹤分析腳本。
- **僅本機偏好儲存**：僅透過瀏覽器原生的 `chrome.storage.sync` 及 `localStorage` 儲存外觀、語言與分頁偽裝設定。

### 已知限制與免責聲明

- **網頁 DOM 結構依賴**：本擴充功能透過解析 Threads 網頁版前端 DOM 運作；若 Meta 更新 Threads 網頁結構，個別功能（例如回覆、按讚或私訊擷取）可能暫時受影響。如遇異常，可隨時按 `Alt+Shift+O` 切換回原版 Threads 繼續操作，並歡迎透過 **GitHub Issues** 回報。
- **非官方聲明**：本專案為獨立開源社群作品，與 **Meta Platforms, Inc.（Threads）** 及 **Microsoft Corporation（Outlook / Microsoft 365）** 並無任何隸屬、合作或官方授權關係。

---

## 3. 開發者建置與發佈流程

### 環境需求

- **Node.js `>= 22.2`**（原生 ESM 與 `node:zlib`，**零外部執行期與建置期依賴**，無需執行 `npm install`）。
- 所有原始碼與文件一律採用 **UTF-8（無 BOM）** 編碼。

### 專案目錄結構（模組化 `core/` + `extractors/` + `nav/` + `views/` 架構）

```text
threads-outlook/
├── .github/
│   └── workflows/
│       └── release.yml               # 自動驗證、打包 ZIP 與 GitHub Release 工作流程
├── AGENTS.md                         # AI 代理與貢獻者工程契約（雙語）
├── LICENSE                           # MIT 授權條款
├── README.md                         # 繁體中文主文件（本檔）
├── README.en.md                      # 英文完整文件
├── package.json                      # 腳本與套件中繼資料（零外部依賴）
├── .gitignore
├── tools/
│   ├── verify.mjs                    # manifest、版本、語法、孤兒 JS、設定／i18n 一致性與 vm 冒煙驗證器
│   ├── pack.mjs                      # 純 JS CRC32 + node:zlib ZIP 封裝工具（僅打包擴充執行檔案）
│   └── sync-version.mjs              # 同步 package.json 版本至 manifest.json
├── dist/                             # 產生的發佈壓縮檔（git 忽略）
│   ├── threads-outlook-v<ver>.zip
│   └── threads-outlook.zip
├── manifest.json                     # MV3 清單（直接置於根目錄；MAIN world + ISOLATED 嚴格載入順序）
├── assets/                           # Style B 擴充功能圖示（Outlook 藍信封 × Threads @）
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
├── app/
│   ├── styles.css                    # 單一 Win11 Fluent 淺色傳統版 Outlook 樣式表
│   ├── preload.js                    # document_start 防閃爍遮罩與標題鎖定
│   ├── net-tap.js                    # MAIN world document_start 被動 Relay JSON / GraphQL 攔截器
│   ├── config.js                     # DEFAULT_CONFIG、純工具函式、TCO.I18N（含 register）
│   ├── schema.js                     # 用戶／貼文／側邊欄／私訊實體標準化、海報保留與 DM 歷史合併
│   ├── core/
│   │   ├── icons.js                  # TCO.Icons SVG 圖示庫（含 Style B 標題列與 Threads 操作圖示）
│   │   ├── dom.js                    # TCO.Dom（setHtml、patchKeyedChildren、preserveScroll、flashButtonState）
│   │   ├── store.js                  # TCO.Store 標準化 JSON Store（entities/collections/pending/ui + 切片訂閱）
│   │   └── view-registry.js          # TCO.ViewRegistry 檢視模組註冊與動作分派
│   ├── extractors/
│   │   ├── dom-utils.js              # TCO.ExtractUtils DOM 輔助、安全 URL 解析與快取清理
│   │   ├── feed-adapter.js           # TCO.FeedAdapter Relay JSON 正規化、背景詳情抓取與 DOM 後備驅動
│   │   ├── dm-adapter.js             # TCO.DmAdapter 私訊擷取、Lexical 回覆與兩段式收回
│   │   └── index.js                  # TCO.Extractor 統一門面（snapshotPage 與全部操作 API）
│   ├── nav/
│   │   └── registry.js               # TCO.Nav 宣告式導覽軌／資料夾註冊表與單一篩選來源
│   ├── views/
│   │   ├── video-mirror.js           # TCO.VideoMirror MSE 串流影片鏡像狀態機
│   │   ├── chrome-view.js            # TCO.ChromeView 標題列、功能區、靜態狀態列、燈箱、選單與提示
│   │   ├── nav-view.js               # TCO.NavView 導覽軌與可摺疊資料夾樹渲染
│   │   ├── feed-view.js              # 'feed' 檢視模組（動態牆、切片選取器、鍵值回覆、撰寫與附件疊層）
│   │   ├── dm-view.js                # 'dm' 檢視模組（對話清單、原地更新、捲動錨點、收回）
│   │   ├── sidebar-view.js           # 'sidebar' 檢視模組（熱門趨勢與推薦追蹤）
│   │   ├── contacts-view.js          # 'contacts' 與 'todo' 檢視模組（連絡人與待辦事項）
│   │   └── shell.js                  # TCO.MailboxView 精簡協調層、Boss Key 與路由分派
│   ├── runtime.js                    # TCO.Runtime 切片訂閱 rAF 重繪、分頁偽裝、放寬輪詢與訊息
│   └── worker.js                     # MV3 背景 Service Worker 與全域快速鍵
└── popup/
    ├── popup.html                    # 彈出設定視窗結構
    ├── popup.css                     # 彈出視窗 Fluent 淺色樣式
    └── popup.js                      # 彈出視窗狀態同步與分頁通訊
```

### 驗證與打包指令

```bash
# 1. 執行 tools/verify.mjs 完整自動化驗證：
#    - manifest.json 與 package.json 版本一致性、所有引用檔案存在性與 `node --check` 語法檢查
#    - 檢查 app/ 下無未引用孤兒 .js 檔案
#    - 檢查 worker.js / config.js / popup.js 的 DEFAULT_CONFIG 與 THREADS_PATTERNS 完全一致
#    - 於 Node vm 沙盒依 manifest 順序執行全部 20 個 content scripts 冒煙測試
#    - 檢查 TCO.I18N 的 en 與 zh-Hant 全部雙語鍵值 100% 一致
npm run check

# 2. 自動先執行驗證，再以純 JS CRC32 + node:zlib 打包至 dist/
#    僅封裝 manifest.json、app/、assets/、popup/ 執行期檔案，排除開發與文件檔案
npm run build
```

### 版本升級與 GitHub Actions 自動發佈流程

1. 升級並同步 `package.json` 與 `manifest.json` 的版本號：
   ```bash
   npm run bump:patch   # 或 bump:minor / bump:major
   # 若手動修改 package.json 後，可執行：
   npm run sync-version
   ```
2. 於 Chrome / Edge 完成手動瀏覽器 QA 驗收清單（詳見 [`AGENTS.md`](AGENTS.md)），提交版本異動後建立並推送對應版本號的標籤 `vX.Y.Z`（例如 `v1.3.0`）：
   ```bash
   git tag vX.Y.Z
   git push origin main --follow-tags
   ```
3. **GitHub Actions 自動發佈工作流程（`.github/workflows/release.yml`）**：
   - 推送任何 `v*` 標籤時自動觸發（亦支援手動 `workflow_dispatch` 觸發建置與下載構建產物）。
   - 於 `ubuntu-latest` 搭配 Node.js `22` 執行（`permissions: contents: write`）。
   - 自動檢查標籤 `vX.Y.Z` 是否與 `package.json` 版本一致（`npm run check` 同時驗證 `manifest.json` 與 `package.json` 版本一致）。
   - 自動執行 `npm run check` 與 `npm run build` 產生兩個發佈壓縮檔（自動排除 `*.old`、`*.md`、隱藏檔及 `Thumbs.db`）：
     - `dist/threads-outlook-vX.Y.Z.zip`（含版本號發佈封裝）
     - `dist/threads-outlook.zip`（最新版固定檔名封裝）
   - 上傳 `dist/*.zip` 作為 Workflow Artifact（`threads-outlook-dist`），並自動建立（或以 `--clobber` 更新）名為 `Threads Classic Outlook vX.Y.Z` 的 GitHub Release，附加自動產生的版本說明與上述兩個 ZIP 壓縮檔。

---

## 4. AI 代理協作指南與架構契約

外部 AI 開發代理與貢獻者在修改任何程式碼前，**必須先詳閱 [`AGENTS.md`](AGENTS.md)**。

### 架構摘要

- **全域命名空間、Relay JSON 攔截與嚴格 DAG 載入順序**：內容腳本以無打包 IIFE 模式共用 `window.TCO`。
  - `document_start`（`MAIN` world）：`app/net-tap.js`（解析 `<script data-sjs>` 及同源 GraphQL JSON 並經 `postMessage` 轉發）
  - `document_start`（`ISOLATED` world）：`app/styles.css`、`app/preload.js`
  - `document_end`（嚴格 20 檔依序載入）：
    `app/config.js` → `app/schema.js` → `app/core/icons.js` → `app/core/dom.js` → `app/core/store.js` → `app/core/view-registry.js` → `app/extractors/dom-utils.js` → `app/extractors/feed-adapter.js` → `app/extractors/dm-adapter.js` → `app/extractors/index.js` → `app/nav/registry.js` → `app/views/video-mirror.js` → `app/views/chrome-view.js` → `app/views/nav-view.js` → `app/views/feed-view.js` → `app/views/dm-view.js` → `app/views/sidebar-view.js` → `app/views/contacts-view.js` → `app/views/shell.js` → `app/runtime.js`
  - 背景 Service Worker：`app/worker.js`
  - 彈出設定視窗：`popup/popup.html`、`popup.css`、`popup.js`
- **標準化 JSON Store 與切片訂閱（`TCO.Store`）**：以 `entities`（`users`、`posts`）、`collections`（`feedIds`、`repliesByPostId`）、`pending`（4.5 秒樂觀讚好鎖 `likes`、`replies`）及 `ui` 管理狀態，並支援 `'feed'`／`'reading'`／`'chrome'`／`'dm'` 切片訂閱與 rAF 合併重繪。
- **宣告式導覽與單一篩選來源（`TCO.Nav`）**：所有導覽軌與資料夾均定義於 `app/nav/registry.js`；資料夾未讀徽章與清單篩選共用 `TCO.Nav.getVisiblePosts()`，保證零重複 ID 且計數完全一致。
- **訊息契約**：
  - `TCO_PATCH_CONFIG`：由 `worker.js` 或 `popup.js` 廣播設定更新至所有 Threads 分頁。
  - `TCO_GET_STATE`：由 `popup.js` 查詢目前分頁的 `{ enabled, itemCount }` 狀態。
- **DOM 轉接邊界**：
  - 所有針對 Threads 原生 DOM 的查詢與互動必須集中於 `app/extractors/`，並一律透過 `ExtractUtils.isForeign` 排除 `#tco-app-root`。
  - 嚴格維護 DM 核心不變量：`[role="grid"]` 虛擬化重疊合併、Lexical 非同步調和後才使用貼上備援、單次 `Enter` 送出，以及兩段式收回絕不派發虛擬 `Escape`。
- **自動化閘門與手動 QA**：每次異動提交前必須執行 `npm run check`（通過 `tools/verify.mjs` 全部靜態檢查、`node:vm` 20 檔載入冒煙測試及雙語 i18n 一致性驗證），並依 [`AGENTS.md`](AGENTS.md) 中的完整檢查清單於瀏覽器逐項驗證。

---

## 5. 授權條款與靈感來源

### MIT 授權條款

Copyright (c) 2026 derekloomo

本專案採用 **MIT 授權條款**釋出，完整內容請參閱 [`LICENSE`](LICENSE)。

### 靈感來源

靈感源自社群信箱介面設計與經典桌面辦公介面。
