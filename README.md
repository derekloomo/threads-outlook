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

## 功能亮點（v1.8.1）

- **雙介面主題自由切換**：
  - **Classic Mail**：熟悉的三欄式桌面郵件排版，支援「**為你推薦**」、「**追蹤中**」、「**已讚好**」、「**已儲存**」與搜尋分頁。
  - **Modern Inbox**：標準單行收件匣列表（`Primary / Other` / `主要／其他`）↔ 整頁閱讀模式、右下角浮動撰寫／回覆視窗、上下篇快速切換，私訊 DM 維持左右雙欄。

- **完整 Light / Dark 深色模式**：主介面與 Popup 設定面板同步支援淺色／深色即時切換，重新整理零閃白。

- **真正同步 Threads 互動與多頁翻頁**：書籤收藏（Save/Unsave）與按讚（Like/Unlike）直接同步至 Threads，取消後即時移除並防止舊快取回灌；`Saved` 與 `Liked` 支援游標連續多頁載入並保留原生順序。

- **原生回覆縮排與手動主動刷新（v1.8.1）**：
  - **回覆縮排與作者標記**：回覆區保留巢狀留言與作者自續串層級，以縮排＋左側連接線呈現，並在原貼文作者的回覆旁加上低調「**作者**」標記（完整支援雙主題淺／深色模式）。
  - **手動主動刷新**：點擊列表右上角 `↻` 按鈕、再點一次左欄當前資料夾，或按 `Shift + R`，即可直接向伺服器拉取最新貼文（支援 `For You`、`Following`、`Saved`、`Liked` 與 `DM`），並附旋轉動畫與結果提示。

- **原生貼文卡片轉寄私訊（v1.8.1）**：閱讀區小飛機分享選單內整合「**轉寄至私訊**」與「**複製貼文連結**」；支援搜尋私訊聯絡人、多選收件人、選填附言與按需自動載入對話清單，直接發送原生貼文卡片至 DM。

- **閱讀與搜尋效率升級**：按 `/` 快速聚焦搜尋欄並安全高亮關鍵字、一鍵未讀過濾膠囊、各資料夾獨立記憶捲動位置；轉發與回覆串文完整呈現上層脈絡並支援原地切換與「← 返回上一篇」。

- **貼心隱私保護與精簡設定**：
  - **預設空白閱讀區**與**媒體預設模糊**（懸停微預覽，按 `Space` 或點擊暫時看清，支援 Lightbox 大圖檢視與影片播放）。
  - **動態分頁偽裝**：可將瀏覽器分頁標題與圖示換成低調郵件樣式。
  - **精簡版 Popup**：快速切換語言、外觀模式、主題、私隱設定與快捷鍵說明（身分欄位預設收合）。

- **私訊 DM（Beta）功能**：預設關閉，需要時可於設定手動開啟；支援傳訊、引用回覆跳轉、表情符號反應、GIF／貼圖、圖片與影片，並提供左側未讀紅點與分頁未讀提示。

---

## 安裝教學（Chrome / Edge）

### Chrome Web Store 一鍵安裝（推薦）

1. 前往 **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)**，點擊「**加到 Chrome**」（同樣適用於 Edge 及其他 Chromium 瀏覽器）。
2. 於瀏覽器如常登入 [threads.com](https://www.threads.com/)，按 `F5` 重新整理分頁即可使用（按 `Alt+Shift+O` 或點擊工具列圖示可隨時開關）。

### 手動／開發人員安裝

1. 前往 **[GitHub Releases](../../releases)** 下載最新版 `threads-outlook-v1.8.1.zip`（或直接複製儲存庫）。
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
| `N` | 暫時切換回原版 Threads 撰寫新貼文（或開啟撰寫視窗） |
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
