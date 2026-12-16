# Threads Classic Outlook

[繁體中文](README.md) | **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-0f6cbd.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-107c10.svg)](manifest.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-424242.svg)](package.json)

**A client-side Chrome & Edge (Manifest V3) extension that disguises Threads (`threads.com` / `threads.net`) as Classic Microsoft 365 Desktop Outlook (Windows 11 Fluent Light) — 100% local execution with zero external servers, zero credential access, and full English / Traditional Chinese bilingual support.**

---

## Features (v1.4.0)

### Stable Core
- **Normalized JSON Feed**: Passive payload interception (`app/net-tap.js`) backed by a normalized Store supports **For You (`/`), Following (`/following`), Liked (`/liked`), Saved (`/saved`), Search, and Quoted Posts**, with DOM scraping kept as fallback.
- **Zero-Jump Background Replies & Cursor Pagination**: Clicking **Load replies** fetches and expands nested replies in place without page navigation or scroll jumps, with **Load more replies** cursor pagination for long threads.
- **Reliable Likes & Safe Interactions**: Sends Likes with preserved numeric `pk` (`media_id`), automatic rollback on mutation errors, guest sign-in dialog prevention, and background focus-trap guards.
- **Classic Outlook Disguise & Privacy Controls**:
  - **Style B Branding & Tab Disguise**: Outlook envelope × `@` icon alongside `disguiseTab` pure Outlook tab title and favicon masking.
  - **Safe-Landing Blank Reading Pane**: Starts with a blank reading pane by default so media and post content stay hidden until selected.
  - **Unread Blue Bar & Inline Feedback**: Classic left unread bar, **Mark as unread**, and direct button status feedback (`Liked ✓`, `Synced ✓`).
  - **Media Blur & Click-to-Unlock**: Blurs images, link thumbnails, and videos by default; hover slightly peeks, clicking an individual image temporarily reveals it (auto-reblurring on post switch or `Esc`), with lightbox navigation and live MSE video mirroring.
  - **Bilingual UI**: Switch instantly between **English** and **繁體中文** from the toolbar popup.

### Beta Features (Opt-In via Settings, Off by Default)
> Enable **Enable Beta features (Posting & Direct Messages)** in the toolbar popup or in-app Help/Settings dialog to unlock:
- **Direct New Post & Reply Composer (`N` / `R`)**: Publish new posts or reply inline with up to **10 image attachments**, thumbnail previews, and `Ctrl+Enter` / `Cmd+Enter` submission.
- **Direct Messages (DM)**: Normalized Store-backed DM inbox and chat pane with two-step **Unsend** protection (with DOM scraping kept as fallback).

---

## Installation (Chrome / Edge)

1. Download the latest `threads-outlook-v1.4.0.zip` from **[GitHub Releases](../../releases)** (or clone this repository).
2. Unzip the archive into a **permanent folder that you will not move or delete** (e.g., `C:\Extensions\threads-outlook`).
3. Open `chrome://extensions/` (Chrome) or `edge://extensions/` (Edge) and enable **Developer mode**.
4. Click **Load unpacked** and select the unzipped root folder (the folder containing `manifest.json`).
5. Sign in normally on [threads.com](https://www.threads.com/) and press `F5` to activate (press `Alt+Shift+O` or click the toolbar icon anytime to toggle).

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Alt+Shift+O` (`MacCtrl+Shift+O` on macOS) | Toggle Classic Outlook overlay globally |
| `J` / `K` or `↑` / `↓` | Select previous / next item |
| `Space` | Reveal or hide blurred media in the current item |
| `Esc` | Close lightbox, dialog, or dropdown menu |
| **`Esc × 2`** (double-press) | **Boss Key**: clear reading pane & re-blur all media immediately |
| `R` / `N` / `Ctrl+Enter` *(Beta)* | Reply / New Post / Submit (requires Beta opt-in) |

---

## Privacy & Disclaimer

- **100% Local Execution**: Everything runs inside your local browser with zero external relays, zero credential or cookie collection, and zero analytics/telemetry.
- **Non-Affiliation**: Independent open-source project not affiliated with **Meta Platforms, Inc. (Threads)** or **Microsoft Corporation (Outlook)**. Press `Alt+Shift+O` anytime to return to native Threads.

---

## Developer Docs & Changelog

- Architecture, verification, build & release workflow: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) · [`AGENTS.md`](AGENTS.md)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- License: [`LICENSE`](LICENSE) (MIT)
