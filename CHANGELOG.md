# Changelog

All notable changes to **Working with Threads** (`threads-outlook`) are documented in this file.

> **Version Heading Convention**: Each released version uses `## [X.Y.Z] - YYYY-MM-DD`. Pushing tag `vX.Y.Z` automatically extracts the matching section in [`.github/workflows/release.yml`](.github/workflows/release.yml) for GitHub Release notes, falling back to `--generate-notes` when absent.

## [Unreleased]

## [1.6.3] - 2026-12-17

- **修復 `/saved` 空白與非收藏貼文汙染 / Fix `/saved` Empty State & Feed Contamination**：放寬 [`app/net-tap.js`](app/net-tap.js) 對 Saved query／鍵名的攔截並於 [`app/extractors/relay-parser.js`](app/extractors/relay-parser.js) 支援深度掃描與 `saved_posts`／`saved_media` 抽取；於 [`app/extractors/feed-adapter.js`](app/extractors/feed-adapter.js) 與 [`app/runtime.js`](app/runtime.js) 收緊 `saved_sjs` 過濾、禁止僅憑 pathname 盲目歸類，並在 SPA 切換或重整後自動背景補抓 `/saved`。
- **保留 `/saved` 與 `/liked` 原生 API 順序 / Preserve Native API Order for `/saved` & `/liked`**：於 [`app/core/store.js`](app/core/store.js) 與 [`app/views/feed-view.js`](app/views/feed-view.js) 取消預設模式下的發布時間分組與舊 ID 重排，嚴格依 Threads 原生收藏／按讚順序呈現。
- **回歸測試補齊 / Saved Classification Regression Tests**：於 [`tools/verify.mjs`](tools/verify.mjs) 補齊 `/saved` 嚴格分類與巢狀 `BarcelonaSaved`／`saved_posts` 測試。

## [1.6.2] - 2026-12-17

- **修復切換媒體模糊時閱讀窗格跳回頂部 / Preserve Scroll Position on Media Blur Toggle**：修復在貼文（[`app/views/feed-view.js`](app/views/feed-view.js)）與 DM（[`app/views/dm-view.js`](app/views/dm-view.js)）閱讀窗格中，按 `Space` 或點擊顯示／隱藏媒體按鈕切換模糊時捲動條跳回頂部的問題，重繪前後與 `requestAnimationFrame` 皆保留原捲動位置並防止圖片高度塌陷與誤觸載入舊訊息。
- **README 視覺展示更新 / README Visual Updates**：於 [`README.md`](README.md) 與 [`README.en.md`](README.en.md) 頂部補上擴充功能圖示並同步 `v1.6.2` 版本說明。

## [1.6.1] - 2026-12-17

- **修復正式版 DM（Beta）入口無法進入問題 / Fix Release Build DM Navigation Gate**：移除 [`app/views/shell.js`](app/views/shell.js) `navigateToFolder` 殘留的 dev-build 閘門攔截，確保 `1.6.x` 正式版可隨時點擊進入 Direct Messages（Beta）頁面；開啟 Beta 後立即拉取收件匣並同步刷新左側導覽列未讀徽章（[nav-view.js](app/views/nav-view.js)、[dm-view.js](app/views/dm-view.js)）。

## [1.6.0] - 2026-12-17

- **正式開放 Direct Messages（Beta）功能 / Direct Messages (Beta) Opt-In Release**：正式版設定（Popup／檢視選單／說明視窗）開放「啟用私訊 DM（Beta）」開關（`enableBetaFeatures` 預設為 `false`），`TCO.isBetaActive()` 僅控管 DM Beta，不影響其他核心閱讀與動態功能；啟用後提供經典三欄式私訊閱讀與回覆，關閉時立即停止輪詢並清除未讀標題。
- **Slide DM 全類型訊息解析 / Slide DM Content, Media & Link Card Parsing**：支援 `text_body` 等多種純文字與附言欄位、`THMessageImagesContent` 與 `*_cdn_url` 圖片／影片附件，以及 `THTextPostAppLinkXMA`（`threads_post_json` 與 `MessageStandardXMALayout`）分享貼文卡片；`-dev` 診斷 log（`[TCO-DM-SHAPE]`）嚴格限定於開發建置。
- **分級背景輪詢與未讀提示 / Tiered DM Polling & Unread Indicators**：改用自適應分級背景輪詢（DM 可見 8s、非 DM 分頁可見 30s、隱藏 60s，具防重入鎖與前景恢復補抓），新增左側導覽列未讀紅點徽章（`1–9`／`9+`）、分頁標題 `(${unreadCount}) ` 動態前綴與樂觀已讀。
- **DM 穩定性與 `/post/<post_id>` 修復 / DM Reliability & Permalink Fix**：修正 DM 對話排序跳動、新發訊樂觀即時顯示與貼底鎖定、`no-store` 跨分頁更新、防止 `Thread XXXX` 覆蓋真實標題與誤觸整頁重整，並支援 `/post/<post_id>` 與 `/t/<post_id>` 詳情直開渲染。
- **Chrome Web Store 連結與社群模板 / CWS Link & GitHub Issue Forms**：於雙語 README 加入 Chrome Web Store 一鍵安裝徽章與連結，並新增中英文雙語 `.github/ISSUE_TEMPLATE/` 問題回報與功能建議表單。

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
