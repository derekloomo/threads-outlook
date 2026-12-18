<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

**繁體中文** | [English](README.en.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**將 Threads 網頁版（`threads.com` / `threads.net`）轉換為傳統桌面郵件閱讀工作區（Windows 11 Fluent 淺色單一主題），100% 於瀏覽器本機運行、零外部伺服器、零帳號憑證存取，兼顧辦公視覺低調與雙語操作體驗。**

---

## 功能一覽（v1.7.0）

- **標準化 JSON 動態牆與詳情直開**：透過被動攔截（`app/net-tap.js`）結合標準化 Store，支援 **為你推薦（`/`）**、**追蹤中（`/following`）**、**已讚好（`/liked`）**、**已儲存（`/saved`）**（保留原生收藏／按讚順序）、**搜尋**、**引用貼文**與 `/post/<post_id>/<slug>`（含中文編碼與 `/media`）詳情直開，並以 DOM 擷取作後備。
- **原貼文脈絡與閱讀區原地導航**：顯示轉發原貼文、回覆串文的上層原貼文鏈（垂直連接線）與引用卡片；點擊原貼文可在閱讀窗格原地切換，並以「← 返回上一篇」退回。
- **免跳轉回覆、分頁與互動升級**：點擊「**載入回覆**」於背景優先抓取同源回覆並支援「**載入更多回覆**」分頁；讚好與轉發均採背景優先樂觀更新與失敗自動回滾，並攔截背景焦點陷阱與未登入彈窗。
- **Direct Messages（Beta）三欄式私訊與互動補強**：預設關閉，可於工具列設定開啟「**啟用私訊 DM（Beta 實驗功能）**」；支援純文字、GIF／動態貼圖、圖片／影片附件、分享貼文卡片、不可用訊息低調卡片、引用回覆（點擊跳轉高亮）、表情回應膠囊、捲頂自動載入較早訊息與防跳動鎖定，以及左側導覽列未讀徽章（`1–9`／`9+`）與分頁標題提示。關閉時切至 `/messages` 會自動暫停介面並還原原版 Threads 私訊。
- **原版 Threads 發文無縫切換**：點擊工具列「**新郵件**」或按 `N` 會自動切回原版 Threads 發文視窗。
- **經典郵件偽裝與隱私防護**：
  - Style B 藍信封 × `@` 融合圖示，配合 `disguiseTab` 分頁標題與郵件圖示偽裝。
  - **啟動安全著陸（Safe Landing）**：預設啟動時保持右側閱讀窗格空白，避免露出圖片或文字。
  - **未讀藍條與按鈕即時回饋**：支援左藍條未讀標示、`Mark as unread` 及按鈕即時狀態回饋（如 `已讚好 ✓`、`已同步 ✓`）。
  - **媒體模糊與單擊暫時解鎖**：圖片／縮圖／影片預設模糊；滑鼠懸停微預覽，**單擊個別圖片暫時解鎖**（切換貼文時自動重新模糊），支援燈箱瀏覽與 MSE 影片即時鏡像。
  - **雙語切換**：於工具列彈出視窗即時切換 **繁體中文** / **English**。

---

## 安裝教學（Chrome / Edge）

### Chrome Web Store 一鍵安裝（推薦）

1. 前往 **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)**，點擊「**加到 Chrome**」（同樣適用於 Microsoft Edge 及其他 Chromium 瀏覽器）。
2. 於瀏覽器如常登入 [threads.com](https://www.threads.com/)，按 `F5` 重新整理分頁即可使用（按 `Alt+Shift+O` 或點擊工具列圖示可隨時開關）。

### 手動／開發人員安裝

1. 前往 **[GitHub Releases](../../releases)** 下載最新版 `threads-outlook-v1.7.0.zip`（或直接複製儲存庫）。
2. 將壓縮檔解壓縮至一個**不會刪除或移動的固定資料夾**（例如 `C:\Extensions\working-with-threads`）。
3. 開啟 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge），開啟「**開發人員模式**」。
4. 點擊「**載入未封裝項目**」，選取解壓縮後的根目錄（包含 `manifest.json` 的資料夾），再於 [threads.com](https://www.threads.com/) 按 `F5` 啟用。

---

## 鍵盤快速鍵

| 快速鍵 | 功能說明 |
|---|---|
| `Alt+Shift+O`（macOS：`MacCtrl+Shift+O`） | 全域開關經典郵件閱讀工作區 |
| `J` / `K` 或 `↑` / `↓` | 切換上一封／下一封貼文 |
| `Space` | 切換顯示或隱藏目前貼文圖片與影片 |
| `N` | 暫時切換回原版 Threads 撰寫新貼文 |
| `Esc` | 關閉燈箱、說明視窗或選單 |

---

## 私隱與免責聲明

- **100% 本機執行**：僅要求 `storage` 權限與 `threads.com` / `threads.net` 網站權限（不含 `tabs` 權限）；所有介面與資料映射皆於你的瀏覽器本機完成，絕不上傳帳號密碼、Cookie 或貼文／私訊內容，無任何遙測追蹤。詳見 [`PRIVACY.md`](PRIVACY.md)。
- **非官方專案**：本專案為獨立開源作品，與 **Meta Platforms, Inc.（Threads）** 無任何隸屬或授權關係；若因網頁改版引致異常，可隨時按 `Alt+Shift+O` 切回原版。

---

## 開發文件與版本紀錄

- 隱私政策：[`PRIVACY.md`](PRIVACY.md)
- 開發、架構、測試與發佈流程：[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- 更新紀錄：[`CHANGELOG.md`](CHANGELOG.md)
- 授權條款：[`LICENSE`](LICENSE)（MIT）
