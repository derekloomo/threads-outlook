# Changelog

All notable changes to **Working with Threads** (`threads-outlook`) are documented in this file.

> **Version Heading Convention**: Each released version uses `## [X.Y.Z] - YYYY-MM-DD`. Pushing tag `vX.Y.Z` automatically extracts the matching section in [`.github/workflows/release.yml`](.github/workflows/release.yml) for GitHub Release notes, falling back to `--generate-notes` when absent.

## [Unreleased]

## [1.8.6] - 2026-12-31

- **修復 `Space` 鍵與 Hide Content 無法重新模糊單張解鎖媒體**：修正 `FeedView` 按下 `Space` 鍵及點擊 `reveal`（Hide Content / Download Pictures）時未同步清除 `store.unlockedMediaKeys` 的問題；當貼文或留言圖片先前經手動單張點開後，按 `Space` 會立即清除解鎖鍵並原地重新套用 `.blurred` 模糊遮罩（不再誤觸全篇解鎖），同步於 `tools/verify.mjs` 新增離線回歸測試（共 70 組）。

---

- **Fix Spacebar & Hide Content Re-Blur for Manually Unlocked Media**: Clears `store.unlockedMediaKeys` when pressing `Space` (including when only individual post/reply media items are temporarily unlocked) or clicking the `reveal` toolbar button in `FeedView`, ensuring manually unlocked post and reply images immediately re-blur in place instead of staying unblurred or revealing the entire thread; adds offline regression coverage in `tools/verify.mjs` (70 offline fixtures total).

## [1.8.5] - 2026-12-28

- **Beta 開關雙語文案全面對齊**：將主介面 View 選單、說明彈窗、Ribbon 停用提示、DM 佔位頁與 Popup 設定面板中的 Beta 標籤與停用提示文字，從僅提及私訊更新為完整涵蓋所有受 `isBetaActive` 門控的功能（私訊、發文、回覆、草稿與 `R` / `N` 快捷鍵）。
- **雙語文件與發佈資訊同步**：同步更新 `README.md`、`README.en.md`（完整列出 5 大類 Beta 門控功能、最新 `v1.8.4`–`v1.8.5` 改動亮點與 `R` / `N` 快捷鍵說明）、`docs/DEVELOPMENT.md` 與 `AGENTS.md`（對齊 69 組離線測試與最新版本範例）。

---

- **Aligned Bilingual Beta Toggle Copy**: Updates Beta toggle labels and disabled-state notices across the View menu, Help modal, Ribbon disabled tooltip, DM placeholder, and toolbar Popup to cover all features gated by `isBetaActive` (Direct Messages, built-in post/reply composer, drafts folder, and `R` / `N` shortcuts).
- **Documentation & Release Metadata Sync**: Updates `README.md` and `README.en.md` with the complete 5-category Beta feature scope, recent `v1.8.4`–`v1.8.5` highlights, and `R` / `N` shortcut docs, plus updates `docs/DEVELOPMENT.md` and `AGENTS.md` to reflect 69 offline fixtures and current version examples.

## [1.8.4] - 2026-12-28

- **原生 REST 回覆改採伺服器權威靜默重拉**：移除易出錯的手寫本地 optimistic reply 插入，改於 REST 回覆成功後立即靜默重新拉取同一貼文詳情與回覆串（拉取期間不清空畫面、遇索引延遲最多重試 1 次），確保回覆順序與樹狀縮排完全對齊伺服器，並修復 `hasPostChanged()` 數值指標比較以即時更新 `replyCount`。
- **Feed Canonical `pk` 去重與 Mutation 隔離**：在 `Store` 全面統一以純數字 `pk` 原地合併更新貼文與回覆（消除回覆或 re-fetch 帶回複合 ID／時間差造成的雙胞胎貼文），並於首頁攔截補上 `!isMutation` 防護防止 GraphQL mutation 回應誤寫入動態牆列表。
- **DM Emoji 選單防裁切與文件同步**：依對方／本人訊息方向修正 DM Emoji 選單展開方向與 `z-index` 層級，避免貼近左邊界時遭截斷或與操作列重疊，同步更新 `README`、`DEVELOPMENT.md` 與 `AGENTS.md` 文件。

---

- **Server-Authoritative Silent Re-fetch After REST Replies**: Replaces manual local optimistic reply insertion with an immediate flicker-free thread re-fetch (`fetchPostDetailReplies`, with at most one short retry on index lag), keeping reply order and nested tree hierarchy aligned with the server and fixing numeric metric diffing in `hasPostChanged()` so `replyCount` updates reliably.
- **Canonical `pk` Feed Deduplication & Mutation Guard**: Unifies in-place post and reply merging by canonical numeric `pk` in `Store` (preventing duplicate feed rows when replies or re-fetches return compound IDs or updated timestamps) and adds a `!isMutation` guard on home-feed Relay tap commits.
- **DM Emoji Picker Alignment & Docs Sync**: Aligns DM emoji picker expansion direction by message side (`.other` expands right, `.self` expands left) with elevated `z-index` to prevent edge clipping and overlap, and updates `README`, `DEVELOPMENT.md`, and `AGENTS.md`.

## [1.8.3] - 2026-12-24

- **全面對齊原生 GraphQL／REST 契約與共用架構**：新增共用 `TCO.RelayClient` 與統一 `TCO.ERR` 錯誤碼，將動態牆翻頁（`For You`、`Following`、`Saved`、`Liked`）、`Following` 冷啟動、熱門留言翻頁、子回覆展開（`inline_expansion`）、轉發／取消轉發、追蹤／取消追蹤（接通側欄推薦帳號）、純文字發文與回覆（`POST /api/v1/media/configure_text_only_post/`）全面升級為原生 API，並修復 `page_info` 接力、`isDetailPayload` 誤判與子回覆游標覆蓋等分頁問題。
- **DM 私訊全流程原生化與互動升級**：接通收件匣冷啟動與分頁、對話冷啟動與舊訊息翻頁、純文字發送／回覆、收回訊息、已讀同步及表情反應寫入／取消原生 GraphQL；新增氣泡右下角懸停浮動操作膠囊（不佔額外垂直空間）、Emoji 快捷反應選單、雙擊氣泡快速加／取消 `❤️` 與右鍵選單（快捷反應／回覆／複製／收回）。
- **DM 顯示名稱統一、氣泡打磨與流暢初始化體驗**：統一左側清單、右側標題與訊息氣泡優先顯示完整名稱（保留 `<handle@threads.mail>` 副標）並防止僅含 handle 的封包覆蓋；優化氣泡圓角、間距與淺／深色層次；將首次開啟稀疏對話的自動補齊與使用者向上捲動載入舊訊息徹底分離，於初始化期間顯示置中載入浮層，補齊並貼底後一次過柔和淡入，消除畫面跳動。
- **執行期更新提醒與離線驗證護欄**：新增擴充功能更新提醒與舊環境重新整理橫幅，同步補齊至 68 組離線單元與非同步整合測試及全項目護欄。

---

- **Full Native GraphQL / REST Parity & Shared Core**: Introduces shared `TCO.RelayClient` and unified `TCO.ERR` error codes, migrating feed pagination (`For You`, `Following`, `Saved`, `Liked`), `Following` cold-start refresh, top reply pagination, sub-reply `inline_expansion`, Repost/Unrepost, Follow/Unfollow (wired into suggested sidebar cards), and plain-text Post/Reply (`POST /api/v1/media/configure_text_only_post/`) to native APIs while fixing `page_info` chaining, `isDetailPayload` false positives, and nested cursor hijacking.
- **Native DM Pipeline & Rich Interactions**: Wires native GraphQL for DM inbox cold-start/pagination, thread container/older-message pagination, plain-text send/reply, unsend, mark-read sync, and emoji set/remove reactions; adds a zero-spacing floating hover action pill at the bottom-right of bubbles, quick emoji picker, double-click `❤️` toggle, and right-click context menu (quick reactions, Reply, Copy, Unsend).
- **Unified DM Display Names, Bubble Polish & Smooth Thread Open**: Unifies full display names across the inbox list, reading header, and bubble senders (keeping `<handle@threads.mail>` as subtitle) while preventing handle-only overwrites; refines bubble padding, radii, and Light/Dark depth; separates sparse-thread init backfill from user scroll-up older-message loading with a centered loading overlay revealed smoothly only after bottom pinning.
- **Runtime Update Prompt & Expanded Offline Verification**: Adds an extension update prompt and stale-context refresh banner, backed by 68 offline unit and async integration fixtures with full repository guardrails.

## [1.8.2] - 2026-12-23

- **貼圖、GIF 與 Emoji 解析渲染**：支援原生行內貼圖（`inline_sticker`）原位渲染與動態 GIF／透明貼圖顯示，補齊彩色 Emoji 字體後備並防截斷損毀，修復純貼圖貼文與回覆誤顯為 `□□□` 或 `▓▓▓` 佔位字元的問題，完整相容模糊媒體保護、列表中性貼圖標籤與淺／深色主題。
- **原生伺服器端留言排序**：貼文閱讀區改為直連原生 `BarcelonaPostPageDownwardQuery` 提供「熱門（預設）／最新」per-post 排序與快取切換，補齊 `direct_replies` 回覆群組解析並加入柔和過渡效果。
- **閱讀區捲軸穩定化與原生對齊原則**：修正未開啟模糊媒體時空白鍵誤攔截問題，切換顯示／隱藏媒體改為就地更新不重建影片節點；統一捲軸恢復機制、補齊 `scrollbar-gutter: stable` 與 `overflow-anchor: none`，並鎖定影片高度與媒體比例以消除捲軸抖動；同步於 `AGENTS.md` 確立「跟貼原生 Threads」最高開發原則。
- **DM 圖片發送修復、本地預覽與氣泡外側操作列**：修復發送單張圖片時因重複派發事件導致實際寄出兩張圖片的問題；移除發送純圖片時暫存氣泡誤顯 `[Media]` 的現象，改為保留本地 `blob:` 預覽圖並於伺服器確認後自動升級為正式 CDN 圖片與安全回收；將回覆與收回操作列移至氣泡外側（滑鼠懸停／鍵盤聚焦／確認收回時顯示），消除發送確認前後氣泡突然放大的跳動。

---

- **Stickers, GIFs & Emoji Rendering**: Renders native inline stickers (`inline_sticker`) in place alongside animated GIFs and transparent stickers, adds color emoji font fallbacks with grapheme-safe truncation, and fixes `□□□` / `▓▓▓` placeholder text on sticker-only posts and replies with full blur-media support and clean list previews.
- **Native Server-Side Reply Sorting**: Switches reply sorting to the native server-side `BarcelonaPostPageDownwardQuery` (`Top` / `Recent`) with per-post cached state, grouped `direct_replies` parsing, and smooth transition feedback.
- **Reading-Pane Scroll Stability & Native-Parity Principle**: Fixes spacebar handling when media blur is off, toggles blur in place without rebuilding video nodes, unifies scroll restoration, locks video heights and media aspect ratios, adds `scrollbar-gutter: stable` and `overflow-anchor: none`, and establishes Native Threads Parity First in `AGENTS.md`.
- **DM Image Reliability, Local Previews & Outer Bubble Actions**: Prevents duplicate actual image sends in DM chat, displays local image previews instead of transient `[Media]` text until server CDN URLs arrive (with safe blob URL cleanup), and moves reply/unsend actions outside message bubbles on hover/focus/confirm to eliminate bubble size jumps.

## [1.8.1] - 2026-12-23

- **貼文回覆原生縮排與作者標記**：回覆區支援原生縮排層級（Indentation）與左側連接線，保留 `reply_threads` 巢狀回覆與作者自續串父子關係，並於原貼文作者的回覆旁加上低調「作者／Author」標記（完整適配 Classic Mail 與 Modern Inbox 淺／深色模式）。
- **手動主動刷新貼文列表**：升級列表右上角 `↻` 重新整理按鈕直接向伺服器拉取最新貼文（支援 `For You`、`Following`、`Saved`、`Liked` 與 `DM`），同步支援再點一次左欄當前資料夾與鍵盤快捷鍵觸發，附旋轉載入狀態、新貼文置頂與 Toast 結果回饋（同步更新主介面與 Popup 快捷鍵說明）。
- **原生貼文卡片轉寄私訊（整合至小飛機選單）**：於貼文閱讀區小飛機分享選單中並列「轉寄至私訊（Forward via DM）」與「複製貼文連結」，直連 `WmiSlideThreadsPostShareMutation` 發送原生貼文卡片，支援搜尋私訊聯絡人、多選收件人、選填附言與按需自動載入 DM 對話清單，並確保分享快取與純文字私訊發送完全隔離。

---

- **Native Nested Reply Indentation & Author Badge**: Renders nested replies and author self-threads with indentation and vertical connector lines preserving `reply_threads` parent-child hierarchy, plus a subtle `Author` badge on post author replies across Classic Mail and Modern Inbox (Light & Dark modes).
- **Manual Active Feed Refresh**: Upgrades the `↻` list toolbar button to fetch fresh posts directly from the server for `For You`, `Following`, `Saved`, `Liked`, and `DM`, also triggered by re-clicking the active sidebar folder or pressing the keyboard shortcut, with spinning progress, top-prepending, toast feedback, and updated main/Popup shortcut guides.
- **Native Forward via DM Post Card Sharing**: Adds `WmiSlideThreadsPostShareMutation` post card forwarding nested inside the reading pane paper-plane share menu alongside Copy Link, supporting DM contact search, multi-recipient selection, optional notes, on-demand contact loading, and full cache isolation from plain-text DM sends.

## [1.8.0] - 2026-12-22

- **全新現代收件匣（Modern Inbox）主題**：支援淺色／深色雙外觀，帶來清爽淺藍灰配色、原創現代信封圖示與動態分頁 Favicon、側欄頂部撰寫鈕、左細欄文字標籤、`主要／其他` 分頁、單行列表 ↔ 整頁閱讀切換，並維持私訊 DM 左右雙欄體驗。
- **六項核心 UX 升級**：現代主題專屬右下角浮動撰寫／回覆視窗（支援最小化）、閱讀頁 `‹ / ›` 與 `J / K` 上下篇切換、各資料夾獨立捲動位置記憶、`/` 快速聚焦搜尋與關鍵字安全高亮、一鍵「未讀」過濾膠囊、動態分頁標題與舊版預設標題自動遷移。
- **精簡版 Popup 與快捷鍵說明卡**：合併語言與外觀設定卡、將「信箱身分設定」改為預設收合摺疊區、新增預設收合的「快捷鍵說明」摺疊卡與現代主題一次性 `NEW` 標記。
- **讚好直連 GraphQL 與清單防復活保護**：升級讚好／取消讚好為內置預設 GraphQL 直連與即時 Token 補捉，修正誤彈登入提示問題，並確保取消讚好後立即從「已讚好」清單移除且防止舊快取回灌（同步保護「已儲存」清單）。
- **正式版打磨與文件更新**：將正式版多餘偵錯 Console 日誌全面加上開發版保護、補齊快捷鍵說明彈窗並更新 `README.md`。

---

- **New Modern Inbox Theme (Light & Dark)**: Introduces a clean blue-neutral palette, original modern envelope icon and dynamic tab favicon, sidebar Compose button, labeled navigation rail, Primary/Other tabs, single-line list to full-page reading layout, and split-pane DM preservation.
- **Six Major UX Upgrades**: Adds a bottom-right floating compose/reply dock with minimize support, in-reading `‹ / ›` and `J / K` post navigation, per-folder scroll memory, `/` quick search with keyword highlighting, one-click Unread filter pill, dynamic tab titles, and automatic migration of legacy default tab titles.
- **Compact Popup & Shortcuts Guide**: Unifies Language/Appearance into a compact card, adds collapsible Mailbox Identity and Keyboard Shortcuts cards, and introduces a one-time `NEW` theme badge.
- **Direct GraphQL Likes & Anti-Resurrection**: Upgrades Like/Unlike to direct GraphQL mutations with built-in fallback IDs and instant token hydration to eliminate false sign-in prompts, immediately removing unliked posts from the Liked folder with stale-cache protection (mirrored for Saved).
- **Production Polish & Docs**: Gates debug console logs for release builds, completes the shortcut help modal, and refreshes `README.md`.

## [1.7.4] - 2026-12-22

- **修復「已儲存」與「已讚好」連續載入更多**：支援 GraphQL 游標連續多頁翻頁與內層捲動容器相容，點擊 Load More 可順暢載入後續貼文。
- **嚴格隔離資料夾解析與分頁保護**：將「已儲存」與「已讚好」資料解析完全分離，防止貼文跨資料夾混亂污染，並避免巢狀分頁資料覆蓋主清單游標。
- **修復私訊圖片點擊暫時解鎖與 Lightbox**：在私訊內點擊模糊圖片暫時解鎖後會即時顯示圖片、保留對話捲動位置，並補齊圖片載入失敗後備與大圖 Lightbox 檢視。

---

- **Fixed Multi-Page Load More in Saved & Liked**: Added GraphQL cursor-based multi-page pagination with inner scroll container fallback so Load More continuously loads older posts.
- **Strict Saved & Liked Isolation**: Isolated Saved and Liked payload parsing to prevent cross-folder post mixing and protected main list pagination cursors from nested overrides.
- **Fixed DM Temporary Media Unlock & Lightbox**: Clicking blurred images in Direct Messages now immediately reveals them while preserving chat scroll position, with image error fallback and Lightbox support.

## [1.7.3] - 2026-12-21

- **深色模式**：新增經典郵件深色主題，支援淺色／深色即時切換、設定視窗深色同步、重新整理零閃白與圖示深色相容。
- **原生書籤收藏同步**：主閱讀區書籤按鈕現在直接同步 Threads 的儲存／取消儲存並即時更新「已儲存」資料夾，與本機後續追蹤旗標清楚分離。
- **介面精簡清理**：移除介面中無實際功能的按鈕、假下拉箭咀、重複操作與靜態裝飾元件，畫面更簡潔俐落。

---

- **Classic Mail Dark Mode**: Added a full dark theme with instant Light/Dark switching, synchronized dark popup, flicker-free loading, and dark-compatible icons.
- **Real Threads Save/Unsave Sync**: Wired the reading pane bookmark button directly to Threads Save/Unsave with live Saved folder sync, cleanly separated from local follow-up flags.
- **UI Cleanup**: Removed non-functional buttons, fake dropdown arrows, duplicate controls, and static decorative clutter across the interface.

## [1.7.2] - 2026-12-21

- **修復正式版貼文回覆與撰寫入口**：啟用 Beta 功能後，現在會正常顯示主閱讀區貼文回覆、內置撰寫按鈕與草稿資料夾，並可直接使用 `R` / `N` 快捷鍵。

---

- **Fixed Post Reply & Compose in Release Builds**: Enabling Beta features now properly shows the in-pane Reply button, Compose controls, Drafts folder, and `R` / `N` shortcuts in release builds.

## [1.7.1] - 2026-12-18

繁體中文

Direct Messages（Beta）回覆區補強：支援指定訊息回覆（輸入框上方顯示回覆預覽條，按 `Esc` 可取消；支援純文字、媒體與分享貼文卡片引用定位，相容無 `aria-label` 的原生回覆按鈕）；支援附圖傳送（選檔、輸入框貼上圖片、拖放圖片，單次上限 10 張，支援純圖或圖文混送與預覽移除）；新增音訊／語音訊息解析與原生 `<audio>` 播放器渲染；新增跨對話防誤送保護（送出前核對目前對話 ID，避免快速切換對話時誤送對象）。

修復 DM Unsend（收回訊息）：補齊原生工具列 hover 觸發、`<svg><title>More</title></svg>` 按鈕辨識與選單／確認視窗輪詢機制，並加上對話 ID 核對；Store 新增 `removeDmMessage` 與短期防復活保護，收回後立即自畫面移除並更新對話預覽，不被背景輪詢覆蓋還原。

English

Direct Messages (Beta) Composer Upgrades: Add reply-to-message composing with preview bar (`Esc` to cancel) and reliable targeting for text, media, and shared posts (including unlabeled native reply buttons); support image attachments (file picker, paste, and drag-and-drop up to 10 images, image-only or mixed sends with thumbnail removal); add audio/voice message parsing and inline `<audio>` playback; add wrong-thread send protection.

Fix DM Unsend: Restore unsend reliability with proper toolbar hover triggering, `<svg><title>More</title></svg>` button detection, menu/dialog polling, and thread ID verification, paired with immediate Store removal (`removeDmMessage`) and a short-term anti-resurrection guard so background polling does not restore unsent messages.

## [1.7.0] - 2026-12-18

繁體中文

原貼文脈絡與閱讀窗格原地導航：完整顯示轉發原貼文、回覆串文的上層原貼文鏈（含垂直連接線）與引用卡片；點擊原貼文可直接於閱讀窗格原地切換，並支援「← 返回上一篇」退回。

閱讀區去 DOM 化與互動升級：轉發改採背景優先樂觀更新與失敗自動回滾，回覆展開與載入更多優先採用背景資料載入，操作更流暢。

Direct Messages（Beta）全面強化：歷史訊息升級為背景優先混合分頁，支援捲頂自動載入與防跳動捲軸鎖定，並防止背景輪詢覆蓋已翻頁進度；新增引用回覆（點擊跳轉高亮）、表情回應膠囊、GIF／動態貼圖與不可用訊息低調卡片。

貼文連結與可擴充主題地基：支援帶尾段文字（含中文網址與媒體路徑）的 `/post/<ID>/...` 貼文直開連結，並建立可擴充的語意化主題樣式架構。

English

Original Post Context & In-Pane Navigation: Displays reposted sources, ancestor thread chains with vertical connectors, and quoted cards—click any original post to view it in place with "Back to previous post" history navigation.

JSON-First Reading Actions: Upgraded Repost to background-first optimistic updates with automatic failure rollback, and prioritized background data loading for expanding and paginating replies.

Direct Messages (Beta) Upgrades: Hybrid background pagination with scroll-top auto-load, anti-jump scroll locking, and poll cursor protection; adds clickable reply-to quotes with jump highlight, reaction pills, GIFs/animated stickers, and styled unavailable message cards.

Permalink & Extensible Theme Foundation: Supports `/post/<ID>/<slug>` URLs (including encoded CJK slugs and `/media`) and introduces an extensible semantic CSS theme architecture.

## [1.6.3] - 2026-12-17

繁體中文

修復「已儲存」空白與雜訊：修正已儲存頁面無法顯示貼文及混入非收藏貼文的問題，確保僅顯示真實收藏內容。

保留原生收藏與按讚排序：已儲存與已讚好列表嚴格依 Threads 原生收藏／按讚順序顯示，不再以貼文發布時間重排。

English

Fixed Saved Feed: Resolved empty Saved pages and feed contamination so only actual saved posts appear.

Native Saved & Liked Order: Saved and Liked feeds now keep your Threads save/like order instead of re-sorting by post publish time.

## [1.6.2] - 2026-12-17

繁體中文

修復閱讀窗格跳頂：修正於貼文與私訊（DM）按 Space 或切換媒體模糊時畫面跳回頂部的問題。

穩定 DM 捲動行為：切換模糊時保留原捲動位置，不再誤觸貼底或載入舊訊息。

更新文件與圖示：於中英文 README 補上擴充功能圖示並同步 v1.6.2 說明。

English

Fixed Scroll Jump: Reading panes in Feed and DM views now keep your scroll position when toggling media blur with Space or the media button.

Stable DM Scroll: Prevents toggling blur from accidentally jumping to the bottom or loading older messages.

README Updates: Added the extension icon to both READMEs and synced v1.6.2 docs.

## [1.6.1] - 2026-12-17

繁體中文

修復私訊入口點擊問題：修正正式版無法直接點擊進入私訊（DM）Beta 頁面的狀況。

即時同步未讀徽章：啟用私訊 Beta 功能後即時同步對話收件匣與左側導覽列未讀數量提示。

English

Fixed DM Entry in Release Builds: Resolved an issue preventing users from opening Direct Messages (Beta) in release builds.

Instant Inbox Sync: Immediately refreshes inbox threads and left-navigation unread badges when Direct Messages (Beta) is enabled.

## [1.6.0] - 2026-12-17

繁體中文

私訊 DM（Beta）：預設關閉，可於「設定」手動開啟，提供經典三欄式私訊閱讀與快速回覆。

完整內容解析：支援純文字、圖片／影片附件與分享貼文卡片，顯示完整對話內容。

即時未讀提醒：加入分級背景同步、左側導覽列未讀紅點及分頁標題提示，點開對話即時清除。

詳情直開與體驗修正：支援直接開啟貼文連結閱讀詳情，並改善 DM 排序、發訊捲動與誤觸重整問題。

商店連結與問題回報：於 README 加入 Chrome Web Store 一鍵安裝入口，並新增雙語問題回報表單。

English

Direct Messages (Beta): Disabled by default and opt-in via Settings, adding classic three-pane DM reading and quick reply.

Rich Message Parsing: Properly renders plain text, image/video attachments, and shared post cards in conversations.

Live Unread Alerts: Tiered background sync with left-nav unread badges and tab title indicators that clear immediately when opened.

Direct Permalinks & Stability: Fixed direct post links alongside DM ordering, send-scroll, and unexpected refresh issues.

Store Link & Templates: Added Chrome Web Store install badge in README and bilingual issue report templates.

## [1.5.0] - 2026-12-16

繁體中文

更名與最小化權限：正式更名為 Working with Threads，精簡瀏覽器權限並採用純淨經典郵件介面用語。

獨立動態牆分頁：為你推薦、追蹤中、已讚好與已儲存各分頁獨立運作，切換快速且無需整頁重載。

長串文即時分頁：支援背景展開回覆與「載入更多回覆」接續閱讀，保留當前捲動位置。

效能與流暢度優化：優化介面更新節奏與按需媒體載入，切換更輕快並於分頁隱藏時自動暫停背景影片。

精簡正式版體驗：移除雙擊 Esc 快捷切換，點擊新郵件／私訊可順暢搭配原版介面使用。

English

Rebranded with Minimal Permissions: Renamed to Working with Threads, trimmed unnecessary permissions, and aligned UI copy around Classic Mail.

Independent Feed Tabs: For You, Following, Liked, and Saved tabs stay isolated and switch cleanly without full-page reloads.

Instant Reply Pagination: Expands nested replies in place and supports seamless "Load more replies" pagination without losing scroll position.

Performance Improvements: Smoother list updates, adaptive media loading, and automatic background video pausing when tabs are hidden.

Streamlined Release Experience: Removed double-Esc shortcut and seamlessly hands off new posts and messages to native views in release builds.

## [1.4.0] - 2026-12-16

繁體中文

全新背景資料體驗：流暢閱讀為你推薦、追蹤中、搜尋與引用貼文，徹底減少畫面跳動與漏帖。

即時展開長串文：背景抓取回覆並支援分頁載入更多留言，閱讀串文不跳頁。

穩定按讚與即時回饋：按讚、書籤與複製等操作於按鈕上即時顯示狀態提示，大幅提升互動穩定度。

隱私控制強化：啟動保持空白閱讀窗格，並支援單擊個別圖片或影片暫時解鎖預覽。

Beta 實驗功能門控：實驗性功能預設關閉，可依需求於設定中手動開啟。

English

Smoother Feed & Reading Experience: Seamless reading across Home, Following, Search, and Quoted Posts with fewer jumps and missing items.

Instant Replies & Pagination: Fetches thread replies in the background and loads additional pages inline without leaving your reading view.

Stable Likes & Instant Feedback: Reliable interaction handling with direct on-button status feedback across actions.

Enhanced Privacy Controls: Starts with a blank reading pane by default and supports click-to-temporarily-reveal for individual media items.

Beta Opt-In Gate: Experimental features stay off by default and can be toggled on anytime in Settings.
