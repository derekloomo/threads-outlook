# Threads Classic Outlook

**繁體中文** | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**將 Threads 網頁版（`threads.com` / `threads.net`）偽裝為傳統版 Microsoft 365 桌面版 Outlook（Windows 11 Fluent 淺色單一主題），100% 於瀏覽器本機運行、零外部伺服器、零帳號憑證存取，兼顧辦公視覺低調與雙語操作體驗。**

---

## 功能一覽（v1.4.0）

### 穩定核心功能（Stable Core）
- **標準化 JSON 動態牆**：透過被動攔截（`app/net-tap.js`）結合標準化 Store，支援 **為你推薦（`/`）**、**追蹤中（`/following`）**、**已讚好（`/liked`）**、**已儲存（`/saved`）**、**搜尋**與**引用貼文**，並自動以 DOM 擷取作後備。
- **免跳轉即時回覆與分頁載入**：點擊「**載入回覆**」於背景擷取同源回覆並原地展開，不切換頁面或跳動捲軸；長串文支援「**載入更多回覆**」分頁（cursor pagination）。
- **穩定按讚與安全交互**：以數值 `pk` 發送讚好狀態並附失敗自動回滾、未登入彈窗防護，以及背景焦點陷阱攔截。
- **Classic Outlook 偽裝與隱私防護**：
  - Style B 藍信封 × `@` 融合圖示，配合 `disguiseTab` 分頁標題與純 Outlook 圖示偽裝。
  - **啟動安全著陸（Safe Landing）**：預設啟動時保持右側閱讀窗格空白，避免露出圖片或文字。
  - **未讀藍條與按鈕即時回饋**：支援左藍條未讀標示、`Mark as unread` 及按鈕即時狀態回饋（如 `已讚好 ✓`、`已同步 ✓`）。
  - **媒體模糊與單擊暫時解鎖**：圖片／縮圖／影片預設模糊；滑鼠懸停微預覽，**單擊個別圖片暫時解鎖**（切換貼文或按 `Esc` 自動重新模糊），支援燈箱瀏覽與 MSE 影片即時鏡像。
  - **雙語切換**：於工具列彈出視窗即時切換 **繁體中文** / **English**。

### Beta 實驗功能（需於設定手動開啟，預設關閉）
> 於工具列彈出視窗或「說明／設定」視窗勾選 **「啟用 Beta 實驗功能（發文／回覆與 DM 私訊）」** 即可解鎖：
- **直接發文與回覆（`N` / `R`）**：支援撰寫新貼文及回覆指定貼文，可附加**最多 10 張圖片**並附縮圖預覽，按 `Ctrl+Enter`／`Cmd+Enter` 送出。
- **私人訊息（DM）**：由標準化 Store 驅動的對話清單與聊天窗格（支援兩段式「收回」防止誤觸，保留 DOM 擷取作後備）。

---

## 安裝教學（Chrome / Edge）

1. 前往 **[GitHub Releases](../../releases)** 下載最新版 `threads-outlook-v1.4.0.zip`（或直接複製儲存庫）。
2. 將壓縮檔解壓縮至一個**不會刪除或移動的固定資料夾**（例如 `C:\Extensions\threads-outlook`）。
3. 開啟 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge），開啟右上角／左側「**開發人員模式**」。
4. 點擊「**載入未封裝項目**」，直接選取解壓縮後的根目錄（包含 `manifest.json` 的資料夾）。
5. 於瀏覽器如常登入 [threads.com](https://www.threads.com/)，按 `F5` 重新整理分頁即可使用（按 `Alt+Shift+O` 或點擊工具列圖示可隨時開關）。

---

## 鍵盤快速鍵

| 快速鍵 | 功能說明 |
|---|---|
| `Alt+Shift+O`（macOS：`MacCtrl+Shift+O`） | 全域開關傳統版 Outlook 介面 |
| `J` / `K` 或 `↑` / `↓` | 切換上一封／下一封貼文 |
| `Space` | 切換顯示或隱藏目前貼文圖片與影片 |
| `Esc` | 關閉燈箱、說明視窗或選單 |
| **`Esc × 2`**（連按兩下） | **老闆鍵（Boss Key）**：瞬間清空閱讀窗並重新模糊所有媒體 |
| `R` / `N` / `Ctrl+Enter` *(Beta)* | 回覆貼文／撰寫新貼文／送出（需先開啟 Beta 功能） |

---

## 私隱與免責聲明

- **100% 本機執行**：所有介面與資料映射皆於你的瀏覽器本機完成，絕不上傳帳號密碼、Cookie 或貼文／私訊內容，無任何遙測追蹤。
- **非官方專案**：本專案為獨立開源作品，與 **Meta Platforms, Inc.（Threads）** 及 **Microsoft Corporation（Outlook）** 無任何隸屬或授權關係；若因網頁改版引致異常，可隨時按 `Alt+Shift+O` 切回原版。

---

## 開發文件與版本紀錄

- 開發、架構、測試與發佈流程：[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- 更新紀錄：[`CHANGELOG.md`](CHANGELOG.md)
- 授權條款：[`LICENSE`](LICENSE)（MIT）
