<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

**繁體中文** | [English](README.en.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**將 Threads 網頁版（`threads.com` / `threads.net`）變成低調安靜的經典桌面郵件閱讀介面——完全在你的瀏覽器內運行，不經任何外部伺服器，也不會存取你的帳號密碼。**

---

## 功能亮點（v1.7.0）

- **像收發電郵一樣看 Threads**：三欄式經典郵件版面，支援「**為你推薦**」、「**追蹤中**」、「**已讚好**」、「**已儲存**」（保留你原本的收藏與按讚順序）與搜尋分頁，也支援直接開啟分享貼文網址。

- **原貼文脈絡與一鍵返回**：看轉發或回覆串文時會顯示上層原貼文與連接線；點擊任何原貼文都能直接在右側閱讀，看完再一鍵 **「← 返回上一篇」**。

- **就地展開留言與流暢互動**：點擊「**載入回覆**」與「**載入更多回覆**」直接於同畫面展開，不跳頁也不打斷閱讀；按讚與轉發即時反應，操作更順手。

- **貼心隱私保護**：
  - **預設空白閱讀區**：剛開啟時右側保持空白，點選貼文後才顯示內容。
  - **圖片與影片預設模糊**：滑鼠移過去會微微透出預覽，按 `Space` 或點擊單張圖片即可暫時看清（切換貼文會自動恢復模糊），支援大圖預覽與直接播放影片。
  - **低調分頁偽裝**：可將瀏覽器分頁名稱與小圖示換成一般郵件樣式，在辦公室使用更自在。

- **私訊 DM（Beta）功能**：預設關閉，需要時可於右上角擴充功能設定開啟；支援傳訊、引用回覆點擊跳轉、表情符號反應、GIF／貼圖、圖片與影片，並提供左側未讀紅點與分頁未讀提示。

- **雙語切換與快速鍵**：隨時在擴充功能設定切換 **繁體中文** / **English**，並可用 `J` / `K` 切換貼文、`N` 切回原版 Threads 發文。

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

- **100% 本機運行**：所有畫面調整皆於你的瀏覽器內完成，絕不收集、儲存或上傳你的帳號資料、Cookie、貼文或私訊內容，亦無任何追蹤分析。詳情請見 [`PRIVACY.md`](PRIVACY.md)。
- **非官方專案**：本專案為獨立開源作品，與 **Meta Platforms, Inc.（Threads）** 無任何隸屬或授權關係；若因網頁改版引致異常，可隨時按 `Alt+Shift+O` 切回原版。

---

## 開發文件與版本紀錄

- 隱私政策：[`PRIVACY.md`](PRIVACY.md)
- 開發、架構、測試與發佈流程：[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- 更新紀錄：[`CHANGELOG.md`](CHANGELOG.md)
- 授權條款：[`LICENSE`](LICENSE)（MIT）
