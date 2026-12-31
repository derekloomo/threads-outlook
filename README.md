<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

**繁體中文** | [English](README.en.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**將 Threads 網頁版（`threads.com` / `threads.net`）變成低調安靜的經典桌面郵件閱讀介面——完全在你的瀏覽器內運行，不經任何外部伺服器，也不會存取你的帳號密碼。**

---

## 介面預覽

| Classic Mail 經典郵件主題 | Modern Inbox 現代收件匣主題 |
|---|---|
| ![Classic Mail 經典郵件主題](./docs/screenshots/classic-mail-v1.8.1.png) | ![Modern Inbox 現代收件匣主題](./docs/screenshots/modern-inbox-v1.8.1.png) |

---

## 功能亮點（v1.8.6）

- **雙介面主題自由切換**：
  - **Classic Mail**：熟悉的三欄式桌面郵件排版，支援「**為你推薦**」、「**追蹤中**」、「**已讚好**」、「**已儲存**」與搜尋分頁。
  - **Modern Inbox**：標準單行收件匣列表（`Primary / Other` / `主要／其他`）↔ 整頁閱讀模式、右下角浮動撰寫／回覆視窗（Beta）、上下篇快速切換，私訊 DM 維持左右雙欄。

- **完整 Light / Dark 深色模式**：主介面與 Popup 設定面板同步支援淺色／深色即時切換，重新整理零閃白。

- **原生 API 同步與全分頁連續翻頁**：`For You`、`Following`（含冷啟動刷新）、`Saved`、`Liked` 全部採用原生 GraphQL 游標分頁並保留原生順序；按讚、收藏、轉發、追蹤／取消追蹤（側欄推薦帳號）及純文字發文與回覆（REST）全面直連原生介面。REST 回覆成功後採無閃爍伺服器權威靜默重拉以對齊回覆順序與樹狀層級，並以 canonical `pk` 原地合併去重及首頁 `*Mutation` 隔離防止雙胞胎貼文。

- **回覆區體驗升級與貼圖／GIF 原位渲染**：
  - **伺服器端排序與縮排脈絡**：直連原生伺服器端「熱門／最新」留言排序，保留巢狀回覆縮排連接線與「**作者**」標記，並支援子回覆 `inline_expansion` 展開。
  - **貼圖、GIF 與防捲動抖動**：支援行內貼圖、動態 GIF 與透明貼圖原位渲染（完整相容模糊媒體），並鎖定影片高度與捲軸版面避免跳動。

- **手動主動刷新與原生轉寄私訊**：
  - 點擊列表右上角 `↻` 按鈕、再點一次左欄當前資料夾，或按 `Shift + R`，即可直接向伺服器拉取最新貼文（支援 `For You`、`Following`、`Saved`、`Liked` 與 `DM`），附旋轉動畫與結果提示。
  - 閱讀區小飛機分享選單內整合「**轉寄至私訊**」與「**複製貼文連結**」，支援搜尋私訊聯絡人、多選收件人、選填附言與按需自動載入對話清單。

- **Beta 實驗功能（預設關閉，可於設定「啟用 Beta 功能（私訊、發文、回覆、草稿）」手動開啟）**：
  - **Direct Messages（私訊）**：收件匣與對話檢視（冷啟動／翻頁、背景分級輪詢、未讀分頁標題前綴、純文字傳訊／回覆、收回訊息、已讀同步與表情反應寫入／取消，全數走原生 GraphQL）；訊息氣泡右下角 **mouse hover 浮動操作膠囊**（Emoji 反應、回覆、本人訊息收回，平時隱藏不佔垂直空間；依對方／本人訊息方向自適應展開 Emoji 選單並提升 `z-index` 防裁切）、雙擊氣泡快速加／取消 `❤️` 與右鍵選單（快捷反應／回覆／複製／收回）；統一完整顯示名稱（保留 `<handle@threads.mail>` 副標）與平滑置中載入初始化貼底顯示。
  - **內建發文與回覆編輯器（Built-in Post & Reply Composer）**：Classic Mail 閱讀區覆蓋編輯器、Modern Inbox 右下角浮動撰寫窗及 Classic Mail Ribbon「新增項目」下拉選單。
  - **各處回覆按鈕（Reply Buttons）**：標題列 QAT 快速回覆鈕、Classic Mail Ribbon 回覆鈕、Modern Inbox 閱讀頁頂部工具列回覆鈕、貼文串列工具列回覆鈕及單則留言卡片回覆鈕。
  - **草稿資料夾（Drafts Folder）**：側欄 `drafts` 資料夾（附 `BETA` 標籤）。
  - **鍵盤快捷鍵（Keyboard Shortcuts）**：`R`（回覆目前貼文）與 `N`（開啟內建撰寫視窗；Beta 關閉時 `N` 會暫時切回原生 Threads 撰寫框）。

- **閱讀效率、隱私保護與執行期更新提醒**：
  - 按 `/` 快速聚焦搜尋欄並高亮關鍵字、一鍵未讀過濾膠囊、各資料夾獨立記憶捲動位置；轉發與回覆串文完整呈現上層脈絡並支援原地切換與「← 返回上一篇」。
  - **預設空白閱讀區**、**媒體預設模糊**（懸停微預覽，按 `Space` 原地切換或點擊暫時解鎖，支援 Lightbox 大圖檢視與影片播放）與**動態分頁偽裝**。
  - **精簡版 Popup 與更新提醒**：快速切換語言、外觀、主題、私隱設定與快捷鍵說明，並內建擴充功能更新提醒與舊環境重新整理橫幅。

---

## 安裝教學（Chrome / Edge）

### Chrome Web Store 一鍵安裝（推薦）

1. 前往 **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)**，點擊「**加到 Chrome**」（同樣適用於 Edge 及其他 Chromium 瀏覽器）。
2. 於瀏覽器如常登入 [threads.com](https://www.threads.com/)，按 `F5` 重新整理分頁即可使用（按 `Alt+Shift+O` 或點擊工具列圖示可隨時開關）。

### 手動／開發人員安裝

1. 前往 **[GitHub Releases](../../releases)** 下載最新版 `threads-outlook-v1.8.6.zip`（或直接複製儲存庫）。
2. 將壓縮檔解壓縮至一個**不會刪除或移動的固定資料夾**（例如 `C:\Extensions\working-with-threads`）。
3. 開啟 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge），開啟「**開發人員模式**」。
4. 點擊「**載入未封裝項目**」，選取解壓縮後的根目錄（包含 `manifest.json` 的資料夾），再於 [threads.com](https://www.threads.com/) 按 `F5` 啟用。

---

## 鍵盤快速鍵

| 快速鍵 | 功能說明 |
|---|---|
| `Alt+Shift+O`（macOS：`MacCtrl+Shift+O`） | 全域開關經典郵件閱讀工作區 |
| `J` / `K` 或 `↑` / `↓` | 切換上一篇／下一篇（支援列表與閱讀頁） |
| `/` | 聚焦搜尋欄 |
| `Shift + R` | 手動重新整理目前貼文列表 |
| `Space` | 切換顯示或隱藏目前貼文圖片與影片 |
| `R` | 回覆目前選取貼文（需啟用 Beta） |
| `N` | 開啟內建新貼文撰寫視窗（Beta）；未啟用 Beta 時暫時切回原版 Threads 撰寫 |
| `Esc` | 清空搜尋／關閉撰寫視窗／燈箱／返回列表 |

---

## 私隱與免責聲明

- **100% 本機運行**：所有畫面調整皆於你的瀏覽器內完成，絕不收集、儲存或上傳你的帳號資料、Cookie、貼文或私訊內容，亦無任何追蹤分析。詳情請見 [`PRIVACY.md`](PRIVACY.md)。
- **非官方專案**：本專案為獨立開源作品，與 **Meta Platforms, Inc.（Threads）** 無任何隸屬或授權關係；若因網頁改版引致異常，可隨時按 `Alt+Shift+O` 切回原版。

---

## 開發文件與版本紀錄

- 隱私政策：[`PRIVACY.md`](PRIVACY.md)
- 開發、架構、測試與發佈流程：[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- 更新紀錄：[`CHANGELOG.md`](CHANGELOG.md)
- 授權條款：[`LICENSE`](LICENSE)（MIT）
