# Changelog

All notable changes to **Threads Classic Outlook** are documented in this file.

> **Version Heading Convention**: Each released version uses `## [X.Y.Z] - YYYY-MM-DD`. Pushing tag `vX.Y.Z` automatically extracts the matching section in [`.github/workflows/release.yml`](.github/workflows/release.yml) for GitHub Release notes, falling back to `--generate-notes` when absent.

## [Unreleased]

## [1.4.0] - 2026-12-16

- **架構與標準化 Store / Architecture & Normalized Store**：新增 `MAIN`-world 被動網絡攔截器 [`app/net-tap.js`](app/net-tap.js) 與標準化 `TCO.Store`（`entities` / `collections` / `pending` / `ui` + 切片訂閱），原生覆蓋為你推薦、追蹤中、搜尋與引用貼文（保留 DOM 擷取作後備）。
- **背景回覆與 Cursor 分頁 / Background Replies & Cursor Pagination**：點擊「載入回覆」背景抓取永久連結 Relay JSON 原地展開，配合預先文字過濾高速解析與長串文 `Load more replies` cursor 分頁，免 SPA 跳轉及捲動跳位。
- **讚好協調、防呆與焦點防護 / Like Reconciliation & Stability Guards**：保留數值 `PostRecord.pk` 傳送精確 `media_id` 並支援 4.5 秒樂觀鎖與失敗自動回滾，攔截未登入提示窗、加入按鈕即時回饋（`flashButtonState`）與背景焦點陷阱防護。
- **Classic Outlook 體驗與偽裝 / Classic Outlook UX & Stealth**：採用 Style B 藍信封 × `@` 圖示、啟動安全著陸空白閱讀窗、未讀藍條與標記未讀、單擊個別媒體暫時解鎖與 `Esc × 2` Boss Key。
- **Beta 實驗功能門控 / Beta Opt-In Gate (`enableBetaFeatures: false`)**：發文／回覆（支援最多 10 張圖片附件）與標準化 Store 驅動的 DM 私訊預設關閉並加上 `BETA` 標記，可於設定手動開啟。
