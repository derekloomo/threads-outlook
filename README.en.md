<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

[繁體中文](README.md) | **English**

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**Turns Threads (`threads.com` / `threads.net`) into a calm, distraction-free classic desktop mail reading workspace — running 100% locally in your browser with zero external servers and zero access to your login credentials.**

---

## Screenshots

| Classic Mail Theme | Modern Inbox Theme |
|---|---|
| ![Classic Mail theme](./docs/screenshots/classic-mail-v1.8.1.png) | ![Modern Inbox theme](./docs/screenshots/modern-inbox-v1.8.1.png) |

---

## Key Features (v1.8.5)

- **Dual Themes (Light & Dark)**:
  - **Classic Mail**: Familiar three-pane desktop mail layout supporting **For You**, **Following**, **Liked**, **Saved**, and search tabs.
  - **Modern Inbox**: Single-line inbox list (`Primary / Other`) ↔ full-page reading view, floating bottom-right compose/reply dock (Beta), and quick previous/next post navigation while keeping DM split-pane.

- **Full Light / Dark Mode**: Synchronized Light and Dark palettes across the main workspace and toolbar Popup with flicker-free page loading.

- **Native API Sync & Multi-Page Pagination**: `For You`, `Following` (incl. cold-start refresh), `Saved`, and `Liked` all use native GraphQL cursor pagination preserving native order; Like/Unlike, Save/Unsave, Repost/Unrepost, Follow/Unfollow (suggested sidebar cards), and plain-text Post/Reply (REST) connect directly to native endpoints. REST replies perform an immediate flicker-free server-authoritative re-fetch to preserve server reply order and nested tree depth, paired with canonical `pk` in-place deduplication and a home-feed `*Mutation` tap guard to prevent duplicate posts.

- **Reply Experience, Stickers/GIFs & Scroll Stability**:
  - **Server-Side Sorting & Nested Hierarchy**: Native server-side `Top` / `Recent` reply sorting, indented nested replies with vertical connector lines, subtle **Author** badge, and sub-reply `inline_expansion`.
  - **Inline Stickers, GIFs & Zero Jitter**: Renders inline stickers, animated GIFs, and transparent stickers in place (with full blur-media support) while locking video heights and scrollbar layout to prevent jitter.

- **Manual Active Refresh & Native Forward via DM**:
  - Click the `↻` toolbar button, re-click the active sidebar folder, or press `Shift + R` to fetch fresh posts directly from the server (`For You`, `Following`, `Saved`, `Liked`, and `DM`) with spinning progress and toast feedback.
  - The reading pane paper-plane share menu combines **Forward via DM** and **Copy link**—sending native post cards with contact search, multi-recipient selection, optional notes, and on-demand DM conversation loading.

- **Beta Features (Off by Default — Opt-In via "Enable Beta Features (DM, Post, Reply, Drafts)" in Settings)**:
  - **Direct Messages**: Inbox and thread view (native GraphQL cold-start/pagination, tiered background polling, unread tab title prefix, plain-text send/reply, unsend, mark-read sync, and emoji set/remove reactions); bottom-right **mouse-hover floating action pill** on message bubbles (emoji reactions, reply, self-message unsend, hidden at rest with zero extra vertical spacing; direction-aware emoji picker expansion with elevated `z-index` to prevent edge clipping), double-click `❤️` toggle, and right-click context menu (quick reactions, Reply, Copy, Unsend); unified full display names (keeping `<handle@threads.mail>` subtitle) and smooth centered loading overlay pinned to bottom before reveal.
  - **Built-in Post & Reply Composer**: Classic Mail reading-pane compose overlay, Modern Inbox floating bottom-right compose dock, and Classic Mail Ribbon **New Items** dropdown menu.
  - **Reply Buttons**: Title-bar QAT quick reply button, Classic Mail Ribbon Reply button, Modern Inbox reading-header Reply button, post thread-bar Reply button, and per-reply card Reply button.
  - **Drafts Folder**: Sidebar `drafts` folder (with `BETA` badge).
  - **Keyboard Shortcuts**: `R` (reply to selected post) and `N` (open built-in composer; falls back to native Threads composer when Beta is off).

- **Search, Privacy Controls & Runtime Update Prompt**:
  - Press `/` to focus search with keyword highlighting, filter unread items in one click, keep per-folder scroll positions, inspect reposted sources and parent thread chains in place, and jump back with **Back to previous post**.
  - **Blank Reading Pane on Start**, **Media Blur by Default** (hover peek, `Space` in-place toggle or click to temporarily reveal, Lightbox, and inline video playback), and **Dynamic Tab Disguise**.
  - **Compact Popup & Update Banner**: Quick language, appearance, theme, privacy toggles, collapsible Identity and Keyboard Shortcuts cards, plus an extension update prompt and stale-context refresh banner.

---

## Installation (Chrome / Edge)

### Chrome Web Store One-Click Install (Recommended)

1. Open **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)** and click **Add to Chrome** (also works on Edge and other Chromium browsers).
2. Sign in normally on [threads.com](https://www.threads.com/) and press `F5` to activate (press `Alt+Shift+O` or click the toolbar icon anytime to toggle).

### Manual / Developer Installation

1. Download the latest `threads-outlook-v1.8.5.zip` from **[GitHub Releases](../../releases)** (or clone this repository).
2. Unzip the archive into a **permanent folder that you will not move or delete** (e.g., `C:\Extensions\working-with-threads`).
3. Open `chrome://extensions/` (Chrome) or `edge://extensions/` (Edge) and enable **Developer mode**.
4. Click **Load unpacked**, select the unzipped root folder (the folder containing `manifest.json`), and refresh [threads.com](https://www.threads.com/) (`F5`).

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Toggle Classic Mail workspace overlay globally |
| `J` / `K` or `↑` / `↓` | Select previous / next item (list & reading) |
| `/` | Focus search box |
| `Shift + R` | Refresh current feed |
| `Space` | Reveal or hide blurred media in the current item |
| `R` | Reply to selected item (requires Beta) |
| `N` | Open built-in composer (Beta), or switch to native Threads composer when Beta is off |
| `Esc` | Clear search / close share menu, modal, compose, or return to list |

---

## Privacy & Disclaimer

- **100% Local & Private**: Everything happens locally inside your browser—your preferences stay on your device, and no browsing history, cookies, credentials, or messages are ever collected or sent anywhere. See [`PRIVACY.md`](PRIVACY.md).
- **Non-Affiliation**: Independent open-source project not affiliated with **Meta Platforms, Inc. (Threads)**. Press `Alt+Shift+O` anytime to return to native Threads.

---

## Developer Docs & Changelog

- Privacy policy: [`PRIVACY.md`](PRIVACY.md)
- Architecture, verification, build & release workflow: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- License: [`LICENSE`](LICENSE) (MIT)
