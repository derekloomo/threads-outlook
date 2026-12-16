# Changelog

All notable changes to **Threads Classic Outlook** are documented in this file.

> **Version Heading Convention**: Each released version must use a level-2 heading in the form `## [X.Y.Z] - YYYY-MM-DD` (or `## X.Y.Z`). Pushing tag `vX.Y.Z` automatically extracts the matching section in `.github/workflows/release.yml` as the GitHub Release notes, falling back to auto-generated notes if no matching section exists.

## [Unreleased]

## [1.4.0] - 2026-12-16

### 架構與效能升級 / Architecture & Performance
- **標準化 JSON Store 與被動 Relay 攔截（`app/net-tap.js`）**：新增執行於 `MAIN` world 的被動網絡攔截器，解析初始 `<script data-sjs>` 及同源 GraphQL（`/api/graphql`、`/graphql/query`）回應並寫入標準化 `TCO.Store`（`entities` / `collections` / `pending` / `ui` + `'feed'` / `'reading'` / `'chrome'` / `'dm'` 切片訂閱與 rAF 合併重繪），原生支援為你推薦、追蹤中、搜尋與引用貼文，DOM 擷取保留作後備方案。
- **Normalized JSON Store & Passive Relay Tap (`app/net-tap.js`)**: Added a passive `MAIN`-world network tap parsing `<script data-sjs>` and same-origin GraphQL payloads into normalized `TCO.Store` slices across Home, Following, Search, and Quoted Posts, with DOM scraping kept as fallback.
- **免跳轉背景詳情擷取與 Cursor 分頁**：點擊「載入回覆」直接背景抓取同源永久連結 Relay JSON 原地合併回覆，支援預先文字過濾高速解析、即時按鈕載入回饋，以及長串文 Relay `cursor` 分頁（`Load more replies`）。
- **Zero-Jump Background Detail Fetch & Cursor Pagination**: Fetching replies loads permalink Relay JSON in the background with pre-filtered parsing, immediate loading feedback, and Relay `cursor` pagination (`Load more replies`) without SPA page jumps.

### 互動與穩定性修復 / Interaction & Stability Fixes
- **樂觀讚好協調與數值 `pk` 保留**：保留 `PostRecord.pk` 以數值 `media_id` 發送直接 GraphQL Like 請求，配合 4.5 秒樂觀鎖與 `tabular-nums` 防止數字抖動，並在失敗時自動回滾與自動偵測／關閉未登入提示窗。
- **Optimistic Like Reconciliation & Numeric `pk`**: Preserved numeric `pk` on `PostRecord` so direct GraphQL Likes send the exact `media_id`, backed by a 4.5s optimistic cooldown, automatic rollback on error, and guest sign-in prompt dismissal.
- **焦點陷阱防護與零捲動跳位**：以 capture-phase `keydown` / `focusin` 攔截背景原生對話框搶奪鍵盤焦點、鎖定閱讀窗格捲動錨點，並於按鈕上顯示 `flashButtonState` 即時回饋。
- **Focus-Trap Guard, Inline Feedback & Zero Scroll Jumps**: Added capture-phase focus/keyboard guards against hidden native portals, scroll anchoring in the reading pane, and inline button state feedback via `flashButtonState`.

### Classic Outlook 偽裝與操作體驗 / Classic Outlook UX & Stealth
- **Style B 融合圖示與安全著陸**：採用 Classic Outlook 藍信封 × Threads `@` 融合圖示，預設啟動空白閱讀窗格（`blankReadingOnStart`）、未讀藍條與標記為未讀、`J`/`K` 與 `↑`/`↓` 導覽、單擊個別模糊媒體暫時解鎖（切換貼文或按 `Esc` 自動重新模糊）及 `Esc × 2` Boss Key 瞬間清空閱讀窗並重新模糊媒體。
- **Classic Outlook Branding & Boss Key**: Updated to Style B envelope × `@` icon, safe-landing blank reading pane (`blankReadingOnStart`), unread blue bars + mark-as-unread, click-to-temporarily-unlock blurred media with auto-reblur, and `Esc × 2` Boss Key.

### Beta 實驗功能（需於設定手動開啟）/ Beta Features (Opt-in via Settings, Off by Default)
- **功能門控（`enableBetaFeatures: false`）**：發文／回覆與 DM 私訊預設關閉並加上 `BETA` 標記，可於工具列彈出視窗或「說明／設定」視窗開啟。
- **Beta Opt-In Gate (`enableBetaFeatures: false`)**: Posting and Direct Messages are gated off by default with `BETA` badges and can be unlocked from Settings.
- **直接發文與回覆（`N` / `R`）**：支援附加最多 10 張圖片、即時縮圖預覽與 `Ctrl+Enter`／`Cmd+Enter` 送出（失敗時保留文字與已選圖片）。
- **Direct New Post & Reply Composer (`N` / `R`)**: Supports up to 10 image attachments with thumbnail previews and `Ctrl+Enter` / `Cmd+Enter` submission while preserving drafts on failure.
- **標準化 Store 驅動私人訊息（DM）**：透過 `net-tap.js` 攔截 `direct_v2`／GraphQL 對話資料寫入 `TCO.Store`（`dmThreads` / `dmMessages` / `dmMessageIdsByThreadId` + `'dm'` 切片訂閱），保留 DOM 擷取為後備並支援兩段式收回。
- **Normalized Store-Backed Direct Messages**: Intercepts `direct_v2` / GraphQL DM payloads into `TCO.Store` (`dmThreads`, `dmMessages`, `'dm'` slice) with DOM fallback and two-step Unsend.
