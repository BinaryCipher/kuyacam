# Kuya Cam · Multi-Cam Monitor (Vercel Deployment Guide)

A lightweight, professional CCTV-style multi-camera streaming monitor built for **Vercel**.
Features native playback of **MPEG-DASH (`.mpd`)** feeds with **ClearKey DRM (`kid` and `key`)** via **Google Shaka Player**, with zero stream links hardcoded in code.

---

## 🔒 Security Architecture (No Streams in Git / Code)

To keep your stream URLs, manifests, KIDs, and KEYs 100% private and protected from scrapers:
1. **Zero Streams in Source Code**: No production URLs or encryption keys exist in `config.js`, `app.js`, or `index.html`.
2. **Serverless API (`/api/streams`)**: A secure Vercel Serverless Function reads the streams from **Vercel Environment Variables** on demand.
3. **AES-256 Encryption Support**: You can store the configuration encrypted using AES-256 (`STREAMS_ENCRYPTED` + `STREAMS_SECRET`).
4. **Anti-Scraping / Cache Restrictions**: API responses enforce `Cache-Control: no-store` so stream feeds are never cached on public CDNs.
5. **Optional Viewer Passkey / PIN Gate**: Set `VIEWER_PASSKEY` to require an access PIN before feeds can be decrypted and loaded.

---

## 🚀 How to Deploy to Vercel

### Step 1: Push to GitHub / GitLab / Bitbucket
Push the `d:\kuyacam` directory to a new private or public repository.
*(Note: Because no stream URLs or keys are in the code, your repository is completely safe).*

### Step 2: Import into Vercel
1. Go to [vercel.com](https://vercel.com) and log in.
2. Click **"Add New..."** -> **"Project"**.
3. Import your repository.

### Step 3: Configure Environment Variables in Vercel
Before clicking "Deploy", go to **Environment Variables** (or after deployment under **Settings -> Environment Variables**):

#### Option A: Plain JSON (Simple & Secure)
| Key | Value | Description |
| :--- | :--- | :--- |
| `STREAMS_CONFIG` | `[{"id":"cam-1",...}]` | Full 4-cam JSON configuration. |

> **Tip:** You can generate this JSON directly from the app: Open **Settings (⚙)** -> Click **"📋 Copy JSON"**.

#### Option B: AES-256 Encrypted (Maximum Security)
| Key | Value | Description |
| :--- | :--- | :--- |
| `STREAMS_ENCRYPTED` | `U2FsdGVkX1+...` | AES-256 encrypted payload string. |
| `STREAMS_SECRET` | `YourPassphrase` | Decryption secret key. |

> **Tip:** You can generate both variables automatically: Open **Settings (⚙)** -> Click **"🔐 Encrypt for Vercel"**. It copies both ready-to-paste lines to your clipboard.

#### Optional: Viewer Passkey / PIN Gate
| Key | Value | Description |
| :--- | :--- | :--- |
| `VIEWER_PASSKEY` | `your_secret_pin` | Viewers must enter this passkey to unlock feeds. |

### Step 4: Click Deploy
Vercel will build and deploy your project in seconds with global SSL and serverless API execution.

---

## 🎛️ Local Development & Testing

```bash
# Using Vercel CLI (Recommended for testing serverless API locally):
npm i -g vercel
vercel dev

# Or using standard static server:
python -m http.server 8080 --directory d:\kuyacam
```
Navigate to: `http://localhost:3000` (or `http://localhost:8080`).

---

## ⌨️ Controls & Shortcuts

| Action | Control / Shortcut |
| :--- | :--- |
| **Switch Main Cam** | Buttons `1` `2` `3` `4` or press Keys `1`–`4` |
| **Drag Layout Divider** | Drag vertical divider in **Side** view or horizontal divider in **Top** view |
| **Zoom in / out** | Mouse wheel over video or keys `+` / `-` |
| **Pan around** | Click and drag video when zoomed |
| **Reset Zoom** | Double-click video or press key `0` |
| **Audio Boost** | Cycle `⚡ 1x` -> `⚡ 3x` -> `⚡ 6x` -> `⚡ 10x` (or press `B`) |
| **Audio Solo** | `Solo` button (unmuting one camera mutes the other three) |
| **Hide / Show Cam 4** | Click `Cam 4: ON/OFF` in header or press key `H` |
| **Reveal Header** | Hover mouse at the top edge of screen |
| **Fullscreen** | Click `⛶` or press key `F` |
