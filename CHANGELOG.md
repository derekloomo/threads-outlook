# Changelog

All notable changes to **Working with Threads** (`threads-outlook`) are documented in this file.

> **Version Heading Convention**: Each released version uses `## [X.Y.Z] - YYYY-MM-DD`. Pushing tag `vX.Y.Z` automatically extracts the matching section in [`.github/workflows/release.yml`](.github/workflows/release.yml) for GitHub Release notes, falling back to `--generate-notes` when absent.

## [Unreleased]

## [1.5.0] - 2026-12-16

- **標準化 JSON 管線與解析重構 / Standardized JSON Pipeline & Relay Parser**：將 Meta 封包解析拆離至 [`app/extractors/relay-parser.js`](app/extractors/relay-parser.js)，於 [`app/net-tap.js`](app/net-tap.js) 加入 ring buffer、`tco-net-tap-ready` 握手及零克隆 `rawText`（支援 `for (;;);` 與多行 NDJSON）橋接，並由 `TCO.Store.ingestBatch()` 統一匯入與驅動 16 項離線測試。
- **動態牆分頁隔離與「已讚好」切換修復 / Multi-Tab Feed Isolation & Liked SPA Fix**：嚴格隔離 `for_you`、`following`、`liked`、`saved` 動態牆快取桶並改用原生 SPA 導覽（支援 `0x0` 摺疊側欄連結與選單模擬，零整頁重載）；新增 `BarcelonaLikedPageViewerQuery` 辨識、過濾側欄雜訊並透過 `/liked` SSR JSON 主動補齊，修復切換「已讚好」分頁時顯示錯誤貼文的問題。
- **回覆分頁與分離式預載支援 / Split-Preloader Replies & Cursor Pagination**：全面禁止載入回覆觸發整頁重整，支援 `BarcelonaPostPageTargetQuery` 與 `BarcelonaPostPageDownwardQuery`（`edges[].node.media` / `direct_replies`），並於首頁背景自動預載 `fetchMorePostReplies` 查詢範本與保護頂層分頁游標。
- **效能優化與執行期精簡 / Runtime Performance Optimizations**：加入 `Store` `requestAnimationFrame` 通知合併、單列原地 DOM 修補、`.tco-row` CSS `content-visibility: auto`、模糊縮圖轉高清延遲載入、`MutationObserver` 8 秒自動中斷，以及分頁隱藏時暫停背景原生影片。
- **正式版精簡與 Beta／Boss Key 調整 / Release Scope, Beta Gate & Boss Key Removal**：移除雙擊 `Esc` 老闆鍵（Boss Key）；將 Beta 開關、DM 私訊與內建發文／回覆嚴格限定於 `-dev` 建置版本，正式版點擊「新郵件」／按 `N` 會直接切回原版 Threads 發文，前往 `/messages` 則自動暫停 Outlook 外觀以使用原版私訊並於返回時恢復。
- **Beta DM Slide 架構、版本標記與文件 / Dev Build Versioning, Slide DM & Docs**：支援 Threads Slide 私訊結構（`get_slide_mailbox_*`、`SlideThread`、`SlideMessage`，僅限 `-dev` 建置啟用），新增 `npm run bump:dev` 開發版標記與 UI／主控台版本顯示，並精簡雙語 README 與自動化 GitHub Release 流程。
- **Chrome Web Store 合規與隱私精簡 / CWS Compliance & Minimal Permissions**：擴充功能名稱更名為 **Working with Threads**，移除多餘 `"tabs"` 權限（僅保留 `storage` 與 Threads 網域權限），介面文案與預載標題去商標化為 `Classic Mail`／`Inbox - Mail`，並新增雙語 [`PRIVACY.md`](PRIVACY.md)。

## [1.4.0] - 2026-12-16

- **架構與標準化 Store / Architecture & Normalized Store**：新增 `MAIN`-world 被動網絡攔截器 [`app/net-tap.js`](app/net-tap.js) 與標準化 `TCO.Store`（`entities` / `collections` / `pending` / `ui` + 切片訂閱），原生覆蓋為你推薦、追蹤中、搜尋與引用貼文（保留 DOM 擷取作後備）。
- **背景回覆與 Cursor 分頁 / Background Replies & Cursor Pagination**：點擊「載入回覆」背景抓取永久連結 Relay JSON 原地展開，配合預先文字過濾高速解析與長串文 `Load more replies` cursor 分頁，免 SPA 跳轉及捲動跳位。
- **讚好協調、防呆與焦點防護 / Like Reconciliation & Stability Guards**：保留數值 `PostRecord.pk` 傳送精確 `media_id` 並支援 4.5 秒樂觀鎖與失敗自動回滾，攔截未登入提示窗、加入按鈕即時回饋（`flashButtonState`）與背景焦點陷阱防護。
- **Classic Outlook 體驗與偽裝 / Classic Outlook UX & Stealth**：採用 Style B 藍信封 × `@` 圖示、啟動安全著陸空白閱讀窗、未讀藍條與標記未讀、單擊個別媒體暫時解鎖與 `Esc × 2` Boss Key。
- **Beta 實驗功能門控 / Beta Opt-In Gate (`enableBetaFeatures: false`)**：發文／回覆（支援最多 10 張圖片附件）與標準化 Store 驅動的 DM 私訊預設關閉並加上 `BETA` 標記，可於設定手動開啟。
