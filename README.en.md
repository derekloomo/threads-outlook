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

## Key Features (v1.8.1)

- **Dual Themes (Light & Dark)**:
  - **Classic Mail**: Familiar three-pane desktop mail layout supporting **For You**, **Following**, **Liked**, **Saved**, and search tabs.
  - **Modern Inbox**: Single-line inbox list (`Primary / Other`) ↔ full-page reading view, floating bottom-right compose/reply dock, and quick previous/next post navigation while keeping DM split-pane.

- **Full Light / Dark Mode**: Synchronized Light and Dark palettes across the main workspace and toolbar Popup with flicker-free page loading.

- **Real Threads Sync & Multi-Page Pagination**: Save/Unsave and Like/Unlike sync directly with Threads, removing unliked/unsaved items right away with stale-cache protection; `Saved` and `Liked` support cursor-based multi-page loading while preserving native order.

- **Nested Reply Indentation & Manual Feed Refresh (v1.8.1)**:
  - **Nested Replies & Author Badge**: Preserves nested reply threads and author self-threads with indentation, vertical connector lines, and a subtle **Author** badge across both themes (Light & Dark).
  - **Manual Active Refresh**: Click the `↻` toolbar button, re-click the active sidebar folder, or press `Shift + R` to fetch fresh posts directly from the server (`For You`, `Following`, `Saved`, `Liked`, and `DM`) with spinning progress and toast feedback.

- **Native Forward via DM (v1.8.1)**: The reading pane paper-plane share menu now combines **Forward via DM** and **Copy link**—sending native post cards with contact search, multi-recipient selection, optional notes, and on-demand DM conversation loading.

- **Search, Navigation & Post Context**: Press `/` to focus search with keyword highlighting, filter unread items in one click, keep per-folder scroll positions, inspect reposted sources and parent thread chains in place, and jump back with **Back to previous post**.

- **Built-In Privacy Controls & Compact Popup**:
  - **Blank Reading Pane on Start** and **Media Blur by Default** (hover to peek slightly, press `Space` or click to temporarily reveal, with Lightbox viewing and inline video playback).
  - **Dynamic Tab Disguise**: Masks your browser tab title and icon as a low-key mail tab.
  - **Compact Popup**: Quick language, appearance, theme, privacy toggles, and collapsible Identity and Keyboard Shortcuts cards.

- **Direct Messages (Beta)**: Off by default and opt-in from Settings—adds a three-pane inbox with quick reply, clickable reply quotes, emoji reactions, GIFs/stickers, photo/video support, auto-loading older messages on scroll, and unread badges.

---

## Installation (Chrome / Edge)

### Chrome Web Store One-Click Install (Recommended)

1. Open **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)** and click **Add to Chrome** (also works on Edge and other Chromium browsers).
2. Sign in normally on [threads.com](https://www.threads.com/) and press `F5` to activate (press `Alt+Shift+O` or click the toolbar icon anytime to toggle).

### Manual / Developer Installation

1. Download the latest `threads-outlook-v1.8.1.zip` from **[GitHub Releases](../../releases)** (or clone this repository).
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
| `N` | Switch to native Threads composer (or open compose dock) |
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
