# Threads Classic Outlook

[繁體中文](README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D%2022.2-339933.svg)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**Classic Microsoft 365 Desktop Outlook (Windows 11 Fluent Light) workspace overlay for Threads, with real functional Threads feed folders (For You / Following / Liked / Saved), direct post replying & composing, Direct Messages with two-step Unsend, privacy controls, and full English / Traditional Chinese bilingual UI.**

---

## Table of Contents

1. [Overview & Key Features](#1-overview--key-features)
2. [End-User Installation, Onboarding & Privacy Guide](#2-end-user-installation-onboarding--privacy-guide)
3. [Developer Deployment & Release Workflow](#3-developer-deployment--release-workflow)
4. [AI Agent Onboarding & Architecture Contract](#4-ai-agent-onboarding--architecture-contract)
5. [License & Inspiration](#5-license--inspiration)

---

## 1. Overview & Key Features

**Threads Classic Outlook** is a clean-room, zero-dependency Manifest V3 browser extension for Google Chrome and Microsoft Edge. It runs on `threads.com` and `threads.net`, projecting Threads feeds, Following, Liked, Saved posts, replies, sidebar panels, and Direct Messages into a faithful **Classic Microsoft 365 Desktop Outlook (Win11 Fluent Light)** three-pane layout strictly within your local browser DOM without proxying or reading account credentials.

### Stable Core Capabilities

- **Normalized JSON Store & Passive Relay Interception (`app/net-tap.js`)**:
  - A passive `MAIN`-world network tap (`app/net-tap.js`) intercepts initial `<script data-sjs>` payloads and same-origin GraphQL (`/api/graphql`, `/graphql/query`) responses into a normalized `TCO.Store` (`entities` / `collections` / `pending` / `ui` + `'feed'` / `'reading'` / `'chrome'` / `'dm'` slice subscriptions) covering **For You** (`/`), **Following** (`/following`), **Search**, and **Quoted Posts**, keeping DOM scraping as a fallback.
- **Zero-Jump Background Detail Fetch & Cursor Reply Pagination**:
  - Clicking **Load replies** fetches the post permalink's Relay JSON in the background and merges replies directly into `repliesByPostId` in place without navigating the page or jumping scroll—backed by pre-filtered mega-thread JSON parsing, immediate inline button feedback, and Relay `cursor` pagination (**Load more replies**) for long threads.
- **Optimistic Like Reconciliation, Mutation Rollback & Safe Interactions**:
  - Likes/unlikes send same-origin GraphQL mutations using the preserved numeric media `pk` (`media_id`), protected by a 4.5s optimistic cooldown and `tabular-nums` alignment so counts never flicker or bounce, with automatic rollback and guest sign-in dialog prevention.
  - **Background Focus-Trap Protection**: Capture-phase `keydown` & `focusin` guards stop hidden Threads dialogs/portals from stealing keyboard shortcuts.
- **Classic Microsoft 365 Desktop Outlook UX & Stealth**:
  - Full Desktop Outlook chrome: Quick Access Toolbar, global Search, collapsible official Ribbon (`File`, `Home`, `Send / Receive`, `Folder`, `View`, `Help`), Navigation Rail (`Mail`, `Direct Messages [BETA]`, `Contacts`, `To Do`, `More Apps`), collapsible Folder Pane, local calendar-midnight grouping (`Today`, `Yesterday`, `This Week`, `Older`), clean subjects without `[EXT]` clutter, and static Exchange status bar.
  - **Style B Branding & Tab Disguise**: Features the Classic Outlook blue envelope × Threads `@` emblem in the toolbar and titlebar, while `disguiseTab` keeps browser tab title (default `Inbox - <accountEmail> - Outlook`) and SVG favicon pure Outlook alongside a `document_start` anti-flicker cover.
  - **Safe-Landing Blank Reading Pane (`blankReadingOnStart`)**: Keeps the right reading pane blank on startup until you select a post; includes unread left blue bars, **Mark as unread**, direct inline button feedback (`flashButtonState`), and **`Esc × 2` Boss Key** to clear the reading pane and re-blur unlocked media.
  - **Privacy Controls, Click-to-Unlock & MSE Video Mirroring**: Blurs images, link thumbnails, and videos by default; hover peeks, clicking any individual blurred media temporarily unlocks it (auto-reblurring on post switch / `Esc`), with lightbox navigation (`←` / `→`) and live MSE `captureStream` video mirroring.
  - **Bilingual UI (`English` / `繁體中文`)**: Instant switching from the extension popup with 100% automated key-parity verification.

### Beta Features (Opt-In via Settings — `enableBetaFeatures: false` by default)

> Posting and Direct Messages are gated behind **Settings → Enable Beta features (Posting & Direct Messages)** (`BETA` badge) and remain off until opted in:

- **Direct New Post & Reply Composer (with Multi-Image Attachments)**:
  - Opting into Beta unlocks Ribbon **New Email** / `N`, QAT & reading-card **Reply** / `R`, supporting up to **10 image attachments** with thumbnail previews and `Ctrl+Enter` / `Cmd+Enter` submission while preserving drafts and selected files on failure.
- **Direct Messages (`/messages` & `/messages/t/<ID>`)**:
  - Powered by the normalized `TCO.Store` (`dmThreads` / `dmMessages` / `dmMessageIdsByThreadId` + `'dm'` slice subscription) and `app/net-tap.js` interception of `direct_v2` / GraphQL payloads (with `/messages` DOM scraping as fallback), virtualized history merging, auto-load older messages, Lexical-safe quick reply, and 3.5s two-step Unsend without synthetic `Escape`.

### Ribbon Tabs & Home Groups

| Ribbon Tab | Action |
|---|---|
| **File** | Sync all folders, Load more messages, Return to original Threads |
| **Home** | Return to For You Inbox & display official Classic Outlook Home Ribbon |
| **Send / Receive** | Trigger immediate DOM resync |
| **Folder** | Collapse or expand the Folder Pane |
| **View** | Toggle Blur Media, Hover Peek, and Folder Pane |
| **Help** | Open Keyboard Shortcuts & Help dialog |

**Home Ribbon Groups (Official Outlook Labels Only)**: `New` · `Delete` · `Respond` · `Quick Steps` · `Move` · `Tags` · `Find` · `Speech` · `Language`

### Keyboard Shortcuts

| Shortcut | Scope | Action |
|---|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Global | Toggle Classic Outlook overlay on all Threads tabs |
| `Esc` | Overlay | Close Lightbox, Help dialog, or open dropdown menu |
| `Esc × 2` | Global (Overlay) | **Boss Key**: clear reading pane to blank state & re-blur unlocked media |
| `↑` / `↓` or `k` / `j` | List Pane | Select previous / next item (Mail, DM, Contacts, To Do) |
| `R` *(Beta)* | Overlay | Reply to currently selected post (requires Beta opt-in) |
| `N` *(Beta)* | Overlay | Compose a new top-level Threads post (requires Beta opt-in) |
| `Space` | Reading Pane | Reveal or hide blurred images & videos in current post or DM |
| `←` / `→` | Lightbox | Previous / next image |
| `Enter` / `Shift+Enter` *(Beta)* | DM Reply Box | Send DM reply / Insert newline (requires Beta opt-in) |
| `Ctrl+Enter` (`Cmd+Enter` on macOS) *(Beta)* | Compose / Reply Pane | Publish new post or reply directly to Threads (requires Beta opt-in) |

---

## 2. End-User Installation, Onboarding & Privacy Guide

### Installation

- **Sideload from GitHub Releases (Google Chrome / Microsoft Edge)**:
  1. Download the latest `threads-outlook-vX.Y.Z.zip` (or `threads-outlook.zip`) from **GitHub Releases**.
  2. Unzip it into a **permanent folder that you will not delete or move** (for example, `C:\Extensions\threads-outlook` — deleting or moving that folder prevents the browser from loading the extension after restart). *If installing directly from cloned source, select the repository root folder containing `manifest.json` directly.*
  3. Open your browser's Extensions page:
     - **Google Chrome**: navigate to `chrome://extensions/`
     - **Microsoft Edge**: navigate to `edge://extensions/`
  4. Enable **Developer mode** (top-right toggle in Chrome; left sidebar toggle in Edge).
  5. Click **Load unpacked** and select the unzipped permanent folder (or the repository root folder containing `manifest.json`).
- **Chrome Web Store (Placeholder)**: Once published on the Chrome Web Store, you will be able to install directly via **Add to Chrome** without manual sideloading.

### First-Time Setup

1. Sign in to `https://www.threads.com/` normally in your browser (**no separate login** is required inside the extension).
2. If you already had Threads tabs open before installing, press `F5` to refresh those tabs so the Classic Outlook overlay activates.
3. Pin **Threads Classic Outlook** to your browser toolbar for one-click access to toggles and settings.

### Quick Start & Privacy Controls

- **Toolbar Popup & Quick Toggle**: Click the toolbar extension icon (or press `Alt+Shift+O` / `MacCtrl+Shift+O` on macOS) to toggle Outlook mode globally, switch language (`English` / `繁體中文`), and customize Account Email, Display Name, and Custom Tab Title.
- **Blur Media, Click-to-Unlock & Boss Key**: Images, link thumbnails, and videos are blurred by default; hover slightly peeks, clicking an individual blurred item temporarily reveals it (auto-reblurring on post switch or `Esc × 2` Boss Key), and pressing `Space` or clicking **Download pictures** toggles the full post or DM thread.
- **Tab Disguise (`disguiseTab`) & Safe-Landing Blank Pane**: Keeps the right reading pane blank by default on startup, disguises browser tab title and SVG favicon as pure Outlook, and uses a `document_start` preload cover so native Threads never flashes during page load.
- **Posting & Direct Messages (Beta Opt-In, off by default)**: Enable **Beta features** in the popup or in-app Help/Settings dialog to unlock direct posting/replying (up to 10 image attachments, `Ctrl+Enter` / `Cmd+Enter` submission) and the `Direct Messages` inbox/chat with 3.5s two-step Unsend.
- **Updating & Customizing Shortcuts**: To update, overwrite your permanent unzipped folder with the new release ZIP (or pull latest source), click **Reload** in `chrome://extensions/` or `edge://extensions/`, and refresh open Threads tabs. Customize global shortcuts at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`.

### Privacy & Security

- **100% Client-Side Execution**: All UI rendering and DOM mapping run strictly locally inside your browser with zero external relay servers.
- **Zero Data Harvesting**: The extension never accesses, logs, stores, or transmits passwords, cookies, session credentials, posts, or DM contents, and includes zero telemetry or analytics.
- **Native Browser Preferences Only**: Only your display, language, and disguise settings are stored locally via `chrome.storage.sync` and `localStorage`.

### Known Limitations & Disclaimer

- **Threads Web DOM Dependency**: Because the extension maps the live Threads web frontend DOM, Meta UI updates may temporarily affect certain actions (such as replying, liking, or DM extraction). You can press `Alt+Shift+O` anytime to return to native Threads and report issues via **GitHub Issues**.
- **Non-Affiliation Disclaimer**: This project is an independent open-source community project and is not affiliated with, endorsed by, or officially connected to **Meta Platforms, Inc. (Threads)** or **Microsoft Corporation (Outlook / Microsoft 365)**.

---

## 3. Developer Deployment & Release Workflow

### Prerequisites

- **Node.js `>= 22.2`** (native ESM + `node:zlib`, **zero external runtime or build dependencies**, no `npm install` needed).
- All source and documentation files use **UTF-8 without BOM**.

### Directory Layout (Modular `core/` + `extractors/` + `nav/` + `views/` Architecture)

```text
threads-outlook/
├── .github/
│   └── workflows/
│       └── release.yml               # Automated check, ZIP build & GitHub Release workflow
├── AGENTS.md                         # AI agent & contributor engineering contract (bilingual)
├── LICENSE                           # MIT License
├── README.md                         # Traditional Chinese documentation (default)
├── README.en.md                      # English documentation (this file)
├── package.json                      # Scripts & package metadata (zero dependencies)
├── .gitignore
├── tools/
│   ├── verify.mjs                    # Manifest, parity, syntax, orphan JS, i18n & vm smoke validator
│   ├── pack.mjs                      # Pure-JS CRC32 + node:zlib ZIP packager (runtime files only)
│   └── sync-version.mjs              # Syncs package.json version into manifest.json
├── dist/                             # Generated release archives (git-ignored)
│   ├── threads-outlook-v<ver>.zip
│   └── threads-outlook.zip
├── manifest.json                     # MV3 manifest at repo root (MAIN world + ISOLATED strict load order)
├── assets/                           # Style B icons (Outlook blue envelope × Threads @ emblem)
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
├── app/
│   ├── styles.css                    # Single Win11 Fluent Light Classic Outlook stylesheet
│   ├── preload.js                    # document_start anti-flicker cover & title guard
│   ├── net-tap.js                    # MAIN-world document_start passive Relay JSON & GraphQL tap
│   ├── config.js                     # DEFAULT_CONFIG, pure helpers, TCO.I18N (+ register)
│   ├── schema.js                     # User/post/sidebar/DM normalizers, poster preservation & DM merge
│   ├── core/
│   │   ├── icons.js                  # TCO.Icons SVG library (Style B titlebar + Threads actions)
│   │   ├── dom.js                    # TCO.Dom (setHtml, patchKeyedChildren, preserveScroll, flashButtonState)
│   │   ├── store.js                  # TCO.Store normalized JSON store (entities/collections/pending/ui + slices)
│   │   └── view-registry.js          # TCO.ViewRegistry view modules & action dispatch
│   ├── extractors/
│   │   ├── dom-utils.js              # TCO.ExtractUtils DOM helpers, safeParseUrl & cache pruning
│   │   ├── feed-adapter.js           # TCO.FeedAdapter Relay JSON normalizer, background detail fetch & DOM fallback
│   │   ├── dm-adapter.js             # TCO.DmAdapter DM reader, Lexical reply & Unsend
│   │   └── index.js                  # TCO.Extractor facade (snapshotPage + all action APIs)
│   ├── nav/
│   │   └── registry.js               # TCO.Nav declarative rail/folder registry & filtering
│   ├── views/
│   │   ├── video-mirror.js           # TCO.VideoMirror MSE live video state machine
│   │   ├── chrome-view.js            # TCO.ChromeView titlebar, ribbon, static statusbar, modal, toast
│   │   ├── nav-view.js               # TCO.NavView rail & collapsible folder tree
│   │   ├── feed-view.js              # 'feed' view module (slice selectors, keyed replies, compose & attachments)
│   │   ├── dm-view.js                # 'dm' view module (threads, in-place chat, unsend)
│   │   ├── sidebar-view.js           # 'sidebar' view module (Trending & Suggested)
│   │   ├── contacts-view.js          # 'contacts' & 'todo' view modules
│   │   └── shell.js                  # TCO.MailboxView thin orchestrator, Boss Key & route guard
│   ├── runtime.js                    # TCO.Runtime slice subscriptions, tab disguise, relaxed polling & messaging
│   └── worker.js                     # MV3 background service worker & global shortcut
└── popup/
    ├── popup.html                    # Extension popup markup
    ├── popup.css                     # Popup Fluent Light styles
    └── popup.js                      # Popup state sync & tab messaging
```

### Verification & Build Commands

```bash
# 1. Run full automated verification via tools/verify.mjs:
#    - manifest.json & package.json version parity, asset existence, and `node --check` JS syntax
#    - Orphan `.js` check under app/
#    - DEFAULT_CONFIG & THREADS_PATTERNS parity across worker.js, config.js, popup.js, manifest.json
#    - Node `vm` 20-script DAG load-order smoke test
#    - 100% `en` vs `zh-Hant` key parity check on TCO.I18N
npm run check

# 2. Run verification and package runtime files (manifest.json, app/, assets/, popup/) into dist/
#    Outputs: dist/threads-outlook-v<ver>.zip and dist/threads-outlook.zip
npm run build
```

### Version Bump & Automated GitHub Actions Release

1. Bump and synchronize the version across `package.json` and `manifest.json`:
   ```bash
   npm run bump:patch   # or bump:minor / bump:major
   # Or after editing package.json manually:
   npm run sync-version
   ```
2. Perform the Manual Browser QA checklist (see [`AGENTS.md`](AGENTS.md)) on Chrome/Edge, then commit the release changes and push a matching semver tag `vX.Y.Z` (e.g., `v1.3.0`):
   ```bash
   git tag vX.Y.Z
   git push origin main --follow-tags
   ```
3. **Automated GitHub Actions Release (`.github/workflows/release.yml`)**:
   - Triggered automatically when pushing any `v*` tag (and also supports manual `workflow_dispatch` runs for build artifact testing).
   - Runs on `ubuntu-latest` with Node.js `22` (`permissions: contents: write`).
   - Verifies that the pushed tag `vX.Y.Z` matches `package.json` (while `npm run check` verifies `manifest.json` matches `package.json`).
   - Executes `npm run check` and `npm run build` to produce:
     - `dist/threads-outlook-vX.Y.Z.zip` (versioned release archive)
     - `dist/threads-outlook.zip` (latest unversioned archive)
     - Both archives exclude `*.old`, `*.md`, dotfiles, and `Thumbs.db`.
   - Uploads `dist/*.zip` as a workflow artifact (`threads-outlook-dist`) and automatically creates (or updates via `--clobber`) a GitHub Release titled `Threads Classic Outlook vX.Y.Z` with auto-generated release notes and both ZIP files attached.

---

## 4. AI Agent Onboarding & Architecture Contract

External AI coding agents and contributors **must read [`AGENTS.md`](AGENTS.md) before editing any code**.

### Quick Architecture Summary

- **Global Namespace, Relay JSON Tap & Strict DAG Load Order**: Content scripts share `window.TCO` (zero bundler, IIFE modules).
  - `document_start` (`MAIN` world): `app/net-tap.js` (parses `<script data-sjs>` & same-origin GraphQL JSON and relays via `postMessage`)
  - `document_start` (`ISOLATED` world): `app/styles.css`, `app/preload.js`
  - `document_end` (strict 20-file order):
    `app/config.js` → `app/schema.js` → `app/core/icons.js` → `app/core/dom.js` → `app/core/store.js` → `app/core/view-registry.js` → `app/extractors/dom-utils.js` → `app/extractors/feed-adapter.js` → `app/extractors/dm-adapter.js` → `app/extractors/index.js` → `app/nav/registry.js` → `app/views/video-mirror.js` → `app/views/chrome-view.js` → `app/views/nav-view.js` → `app/views/feed-view.js` → `app/views/dm-view.js` → `app/views/sidebar-view.js` → `app/views/contacts-view.js` → `app/views/shell.js` → `app/runtime.js`
  - Background MV3 Service Worker: `app/worker.js`
  - Action Popup: `popup/popup.html`, `popup/popup.css`, `popup/popup.js`
- **Normalized JSON Store & Slice Subscriptions (`TCO.Store`)**: Canonical `entities` (`users`, `posts`, `dmThreads`, `dmMessages`), `collections` (`feedIds`, `repliesByPostId`, `dmThreadIds`, `dmMessageIdsByThreadId`), `pending` (4.5s optimistic like lock `likes`, `replies`), and `ui` state with `'feed'` / `'reading'` / `'chrome'` / `'dm'` slice subscriptions and rAF-coalesced rendering.
- **Declarative Navigation & Single Source of Truth (`TCO.Nav`)**: Every rail item and folder is declared in `app/nav/registry.js` with zero duplicate IDs; folder badges and message list views both use `TCO.Nav.getVisiblePosts()`.
- **Message Contract**:
  - `TCO_PATCH_CONFIG`: Broadcasts partial config updates from `worker.js` / `popup.js` to content scripts.
  - `TCO_GET_STATE`: Probes `{ enabled, itemCount }` from the active Threads tab for popup status display.
- **DOM Adapter Boundaries**:
  - Every Threads DOM selector and write interaction belongs strictly in `app/extractors/` and must ignore `#tco-app-root` (`ExtractUtils.isForeign`).
  - Preserve all Threads DM invariants: virtualized `[role="grid"]` overlap merging (`mergeDmHistory`), async Lexical reconciliation before paste fallback in `sendDm`, single `Enter` keydown submission, and two-step Unsend without dispatching synthetic `Escape`.
- **Automated Gates & Manual QA**: Always run `npm run check` (`tools/verify.mjs` static checks, `node:vm` 20-script load-order smoke test, and bilingual i18n parity check) before committing, and follow the full verification & browser QA checklist in [`AGENTS.md`](AGENTS.md) after every behavioral change.

---

## 5. License & Inspiration

### MIT License

Copyright (c) 2026 derekloomo

This project is licensed under the **MIT License** — see the [`LICENSE`](LICENSE) file for full details.

### Inspiration

Inspired by community mailbox skins and classic desktop productivity workspaces.
