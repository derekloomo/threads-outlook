<img src="./assets/icon-128.png" alt="Working with Threads" width="96" height="96" />

# Working with Threads

[繁體中文](README.md) | **English**

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Working_with_Threads-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/working-with-threads/naimijgbnpollekohkcjfcohkndjokeo)

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**Turns Threads (`threads.com` / `threads.net`) into a calm, distraction-free classic desktop mail reading workspace — running 100% locally in your browser with zero external servers and zero access to your login credentials.**

---

## Key Features (v1.7.0)

- **Read Threads Like Email**: Clean three-pane layout supporting **For You**, **Following**, **Liked**, **Saved** (keeping your original save/like order), search results, and direct links to shared posts.

- **Original Post Context & Quick Return**: Displays reposted sources and parent thread chains so you never lose context—click any original post to read it in place and jump back with **Back to previous post**.

- **Inline Replies & Smooth Interactions**: Expand replies and load more comments right inside the reading pane without leaving the page or losing your scroll position; likes and reposts respond right away.

- **Built-In Privacy Controls**:
  - **Blank Reading Pane on Start**: Keeps the reading area empty until you click a post.
  - **Media Blur by Default**: Blurs photos, link thumbnails, and videos automatically; hover to peek slightly, or press `Space` / click a single image to temporarily reveal it (re-blurs when switching posts), with full-size image viewing and inline video playback.
  - **Low-Key Tab Disguise**: Masks your browser tab title and icon to look like a regular mail tab.

- **Direct Messages (Beta)**: Off by default and opt-in from the extension popup—adds a three-pane inbox with quick reply, clickable reply quotes, emoji reactions, GIFs/stickers, photo/video support, auto-loading older messages on scroll, and unread badges.

- **Bilingual UI & Shortcuts**: Switch between **English** and **繁體中文** anytime from the toolbar popup, browse posts with `J` / `K`, or press `N` to compose in native Threads.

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

- **100% Local & Private**: Everything happens locally inside your browser—your preferences stay on your device, and no browsing history, cookies, credentials, or messages are ever collected or sent anywhere. See [`PRIVACY.md`](PRIVACY.md).
- **Non-Affiliation**: Independent open-source project not affiliated with **Meta Platforms, Inc. (Threads)**. Press `Alt+Shift+O` anytime to return to native Threads.

---

## Developer Docs & Changelog

- Privacy policy: [`PRIVACY.md`](PRIVACY.md)
- Architecture, verification, build & release workflow: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- License: [`LICENSE`](LICENSE) (MIT)
