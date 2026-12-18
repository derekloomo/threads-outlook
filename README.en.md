<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

[繁體中文](README.md) | **English**

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**A client-side Chrome & Edge (Manifest V3) extension that transforms Threads (`threads.com` / `threads.net`) into a Classic Desktop Mail reading workspace (Windows 11 Fluent Light) — 100% local execution with zero external servers, zero credential access, and full English / Traditional Chinese bilingual support.**

---

## Features (v1.7.0)

- **Normalized JSON Feed & Direct Permalinks**: Passive payload interception (`app/net-tap.js`) backed by a normalized Store supports **For You (`/`), Following (`/following`), Liked (`/liked`), Saved (`/saved`)** (preserving native save/like ordering), **Search, Quoted Posts**, and direct `/post/<post_id>/<slug>` permalinks (including encoded CJK slugs and `/media`), with DOM scraping kept as fallback.
- **Original Post Context & In-Pane Navigation**: Displays reposted sources, ancestor thread chains with vertical connectors, and quoted cards—click any original post to view it in place with a **Back to previous post** history bar.
- **Zero-Jump Replies & Safe Background Actions**: Background-first **Load replies** expansion and **Load more replies** pagination; Like and Repost run background-first optimistic updates with automatic failure rollback, guest sign-in protection, and background focus-trap guards.
- **Direct Messages (Beta) Opt-In Workspace**: Disabled by default; enable **Enable Direct Messages (Beta)** in Settings to unlock the classic three-pane DM workspace with reply-to quote jump highlighting, reaction pills, GIFs/animated stickers, image/video attachments, shared-post cards, styled unavailable cards, scroll-top auto-load older pagination with anti-jump scroll locking, quick reply, tiered background polling, left-nav unread badges (`1–9` / `9+`), and tab title indicators. When disabled, visiting `/messages` suspends the overlay cleanly for native Threads DM.
- **Seamless Native Composer Handoff**: Clicking **New email** or pressing `N` switches directly to Threads' native composer.
- **Classic Mail Disguise & Privacy Controls**:
  - **Style B Branding & Tab Disguise**: Blue mail envelope × `@` icon alongside `disguiseTab` neutral mail tab title and favicon masking.
  - **Safe-Landing Blank Reading Pane**: Starts with a blank reading pane by default so media and post content stay hidden until selected.
  - **Unread Blue Bar & Inline Feedback**: Classic left unread bar, **Mark as unread**, and direct button status feedback (`Liked ✓`, `Synced ✓`).
  - **Media Blur & Click-to-Unlock**: Blurs images, link thumbnails, and videos by default; hover slightly peeks, clicking an individual image temporarily reveals it (auto-reblurring on post switch), with lightbox navigation and live MSE video mirroring.
  - **Bilingual UI**: Switch instantly between **English** and **繁體中文** from the toolbar popup.

---

## Installation (Chrome / Edge)

### Chrome Web Store One-Click Install (Recommended)

1. Open **[Chrome Web Store — Working with Threads](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)** and click **Add to Chrome** (also works on Microsoft Edge and other Chromium browsers).
2. Sign in normally on [threads.com](https://www.threads.com/) and press `F5` to activate (press `Alt+Shift+O` or click the toolbar icon anytime to toggle).

### Manual / Developer Installation

1. Download the latest `threads-outlook-v1.7.0.zip` from **[GitHub Releases](../../releases)** (or clone this repository).
2. Unzip the archive into a **permanent folder that you will not move or delete** (e.g., `C:\Extensions\working-with-threads`).
3. Open `chrome://extensions/` (Chrome) or `edge://extensions/` (Edge) and enable **Developer mode**.
4. Click **Load unpacked**, select the unzipped root folder (the folder containing `manifest.json`), and refresh [threads.com](https://www.threads.com/) (`F5`).

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Toggle Classic Mail workspace overlay globally |
| `J` / `K` or `↑` / `↓` | Select previous / next item |
| `Space` | Reveal or hide blurred media in the current item |
| `N` | Temporarily switch to native Threads to compose a new post |
| `Esc` | Close lightbox, dialog, or dropdown menu |

---

## Privacy & Disclaimer

- **100% Local Execution**: Requires only `storage` and `threads.com` / `threads.net` host permissions (no `tabs` permission). Everything runs inside your local browser with zero external relays, zero credential or cookie collection, and zero analytics/telemetry. See [`PRIVACY.md`](PRIVACY.md).
- **Non-Affiliation**: Independent open-source project not affiliated with **Meta Platforms, Inc. (Threads)**. Press `Alt+Shift+O` anytime to return to native Threads.

---

## Developer Docs & Changelog

- Privacy policy: [`PRIVACY.md`](PRIVACY.md)
- Architecture, verification, build & release workflow: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- License: [`LICENSE`](LICENSE) (MIT)
