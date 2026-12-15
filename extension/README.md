# Threads Classic Outlook — Extension Quick Start / 擴充功能快速安裝指南

This `extension/` directory is the **Manifest V3 load-unpacked package** for **Threads Classic Outlook** (Classic Microsoft 365 Desktop Outlook · Win11 Fluent Light theme).

此 `extension/` 資料夾即為 **Threads Classic Outlook** 的 **Manifest V3 未封裝擴充功能目錄**（傳統版 Microsoft 365 桌面版 Outlook · Win11 Fluent 淺色主題）。

For full documentation, build scripts, and architecture contracts, see the root [`../README.md`](../README.md) and [`../AGENTS.md`](../AGENTS.md).
完整功能說明、建置流程與架構契約請參閱根目錄的 [`../README.md`](../README.md) 與 [`../AGENTS.md`](../AGENTS.md)。

---

## Load Unpacked in Chrome or Edge / 於 Chrome 或 Edge 載入未封裝項目

### English
1. Open the Extensions management page:
   - **Chrome**: `chrome://extensions/`
   - **Edge**: `edge://extensions/`
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select **this `extension/` folder** (the directory containing `manifest.json`).
4. Open `https://www.threads.com/` (or `https://www.threads.net/`).
5. Click the **Threads Classic Outlook** toolbar icon to switch UI language (`English` / `繁體中文`), configure privacy blur, edit mailbox identity, or toggle **Work Offline**.

### 繁體中文
1. 開啟瀏覽器擴充功能管理頁面：
   - **Chrome**：`chrome://extensions/`
   - **Edge**：`edge://extensions/`
2. 開啟「**開發人員模式**」。
3. 點擊「**載入未封裝項目**」，並選擇**此 `extension/` 資料夾**（內含 `manifest.json`）。
4. 開啟 `https://www.threads.com/`（或 `https://www.threads.net/`）即可開始使用。
5. 點擊瀏覽器工具列上的 **Threads Classic Outlook** 圖示，即可切換語言（`English` / `繁體中文`）、設定圖片／影片模糊、自訂信箱顯示名稱與分頁標題，或切換離線工作模式。

---

## Keyboard Shortcuts / 鍵盤快速鍵

| Shortcut / 快速鍵 | Action (English) | 功能（繁體中文） |
|---|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Toggle Classic Outlook overlay globally on Threads tabs | 全站開關傳統版 Outlook 介面 |
| `Esc` | Close Lightbox / Help / Menu, or toggle Work Offline (Boss Key) | 關閉燈箱／說明／選單，或切換離線工作（老闆鍵） |
| `↑` / `↓` or `k` / `j` | Select previous / next message | 切換上一封／下一封郵件 |
| `Space` | Reveal or hide blurred images & videos in current post or DM | 顯示或隱藏目前貼文或私訊中的圖片與影片 |
| `←` / `→` | Previous / next image in Lightbox | 於燈箱檢視中切換上／下一張圖片 |
| `Enter` / `Shift+Enter` | Send DM reply / Insert newline in DM composer | 於私訊回覆框傳送訊息／換行 |

> **Customize Global Shortcut / 自訂全域快速鍵**: Visit `chrome://extensions/shortcuts` (Chrome) or `edge://extensions/shortcuts` (Edge) to rebind `Alt+Shift+O` if needed.
> 如需更改 `Alt+Shift+O`，請前往 `chrome://extensions/shortcuts`（Chrome）或 `edge://extensions/shortcuts`（Edge）重新指派。
