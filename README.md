# 🟡 Kuya Cam · Multi-Camera Live Monitor

A CCTV-style dashboard for six live camera streams. It uses native Node.js server components, has no external npm dependencies, and relays MPEG-DASH (`.mpd`) media from the configured stream sources.

---

## ⚡ Direct-from-Akamai Architecture

Kuya Cam connects directly to the broadcast source on Akamai CDN (`absp-live.akamaized.net`), eliminating third-party proxy lag and Cloudflare bot challenges:

```
┌────────────────────────────────┐
│   Broadcast Cameras (1 to 6)   │
└───────────────┬────────────────┘
                ▼
┌────────────────────────────────┐
│     Akamai Edge CDN Live       │
│   (absp-live.akamaized.net)    │
└───────────────┬────────────────┘
                │ Direct Chunks (sub-25ms Keep-Alive HTTP Pool)
                ▼
┌────────────────────────────────┐
│     Local Kuya Cam Relay       │  ◄── In-Place PSSH Box Neutralization
│   (Node.js Core · server.js)   │  ◄── Manual Akamai Token Updates
└───────────────┬────────────────┘  ◄── In-Memory Segment Cache
                │ Clean W3C ClearKey DASH
                ▼
┌────────────────────────────────┐
│     Google Shaka Player        │  ◄── Full Uncapped 1080p
│    (Multi-Grid UI · app.js)    │  ◄── Real-Time Telemetry & Watchdog
└────────────────────────────────┘
```

### Key Technical Innovations
1. **Direct Akamai CDN Chunk Relay**: Media chunks stream straight from Akamai with persistent HTTP Keep-Alive socket pooling (`maxSockets: 64`), achieving **<25ms chunk delivery latency**.
2. **Direct Akamai Manifests**: The local relay fetches manifests and media directly from Akamai. No pbbcollab.com runtime requests or proxy fallback are used.
3. **Manual Akamai Token Updates**: Paste a current N_m3u8DL-RE command, manifest URL, or `hdntl=...` token in the dashboard when a token expires.
4. **In-Place PSSH Neutralization**: Cam 4 (MAIN LIVE) media segments contain an oversized 696-byte PlayReady PSSH box inside `moof` that crashes browser MP4 parsers. Kuya Cam neutralizes this in-place by converting `"pssh"` to a standard `"free"` padding atom in microseconds without altering byte alignment, allowing clean W3C ClearKey decoding.
5. **Phantom Tier Filtering**: Filters out broken/unhosted upstream 480p representations to prevent ABR startup stalls.
6. **Real-Time Stream Health Telemetry**: Live per-camera buffer cushion monitoring (`4.0s - 7.0s buf`), bitrate telemetry (`4.1 Mbps`), dropped frame tracking, and system-wide health indicator (`● 4/4 LIVE`).
7. **Web Audio Compressor & Boost**: Real-time dynamic audio compressor soft-limiter with 1x, 3x, 6x, and 10x volume boost.

---

## 📹 Channel Roster & ClearKey DRM Table

| Channel | Camera Name | Resolution | ClearKey KID | ClearKey KEY |
| :---: | :--- | :---: | :--- | :--- |
| **CAM 01** | All Access (Rooms & Activity) | **1080p** | `b75e0a8315d0499b834c00a3d5b91935` | `39876c3c4f32a11dee56078febbb67dd` |
| **CAM 02** | Dining Area (Kitchen & Dining) | **1080p** | `ea6588d030c94ca89925ac0c49974430` | `3e6de4afee1eff8e14f9506b76ac9ee6` |
| **CAM 03** | External Den (Garden & Pool) | **1080p** | `b750a40736a24e60b5a4f256208b92c5` | `af07292597f692726dcac2bd297ddf8e` |
| **CAM 04** | Main Live (24/7 Broadcast) | **1080p** | `1044e7ece2d741bcafe80d8613da104f` | `f5e17f169ff05ea40c5d3f065f523942` |
| **CAM 05** | All Access 3.0 | **1080p** | `b75e0a8315d0499b834c00a3d5b91935` | `39876c3c4f32a11dee56078febbb67dd` |
| **CAM 06** | House Talk | **1080p** | `b75e0a8315d0499b834c00a3d5b91935` | `39876c3c4f32a11dee56078febbb67dd` |

---

## 🚀 Quickstart

### Requirements

- **Node.js 18 or newer** (an active LTS release is recommended). `npm` is included with the Node.js installer.
- A modern browser with Media Source Extensions support.
- Internet access to the configured stream sources and the player libraries loaded from their CDNs.

The server has no external npm package dependencies, so `npm install` is not required.

```bash
# Clone the repository, then enter its directory
git clone https://github.com/BinaryCipher/kuyacam.git
cd kuyacam

# Confirm Node.js and start the server
node --version
npm start

# Open http://localhost:3000 in a browser
```

The server listens on port `3000` by default. Set the `PORT` environment variable to use another port. It binds to all network interfaces, so run it only on a trusted network and do not expose it directly to the public internet.

The local server fetches manifests and media directly from Akamai; it does not use pbbcollab.com. Runtime tokens are stored in the local, git-ignored `tokens.json` file. Do not commit that file or paste signed stream URLs into public issues.

On first use, open **🔑 Tokens** in the dashboard and paste a current N_m3u8DL-RE command, manifest URL, or `hdntl` token. A command's `User-Agent` header is used when present. Tokens are not refreshed automatically; paste a fresh command/token and choose **Validate & Apply** when one expires.

### Tests

Run the built-in Node.js tests with:

```bash
npm test
```

---

## ⌨️ Controls & Shortcuts

| Action | Control / Shortcut |
| :--- | :--- |
| **Switch Main Camera** | Camera buttons in the header or press Keys `1`–`6` |
| **Focus Camera** | Click on any camera tile, or click the `FOCUS` button on hover bar |
| **Toggle Layouts** | `Grid` (2x2), `Top` (Main on top), `Side` (Main on left), `2-Up`, `Single` |
| **Resize Layout Splits** | Drag the vertical divider in **Side** layout or horizontal divider in **Top** layout |
| **Zoom in / out** | Mouse wheel over video, or hover bar `−` / `+` |
| **Pan around** | Click and drag video when zoomed |
| **Reset Zoom** | Double-click video or click `1.0×` |
| **Audio Solo** | `Solo` button (unmuting one camera automatically mutes the other three) |
| **Audio Boost** | Cycle `⚡ 1x` → `⚡ 3x` → `⚡ 6x` → `⚡ 10x` (or press Key `B`) |
| **Hide / Show Cam 4** | Click `Cam 4: ON/OFF` in header, or press Key `H`, or click `HIDE` on Cam 4 tile |
| **Fit Mode** | Toggle `contain` (letterbox) vs `cover` (fill frame) |
| **Fullscreen** | Click `⛶` or press Key `F` |
| **Picture-in-Picture** | Click `PiP` button in header to pop out the active main feed |
| **Reload Feeds** | Press Key `R` or click `↻ All` |

---

---

## 📂 Project Structure

```
d:\kuyacam\
├── server.js          # Native HTTP server relaying manifests and chunks
├── provider.js        # Direct Akamai CDN stream provider & PSSH neutralizer
├── app.js             # Client application, multi-stream Shaka manager & telemetry
├── index.html         # CCTV surveillance dashboard UI
├── styles.css         # Dark surveillance theme, responsive grid & animations
├── config.js          # Default camera manifests & ClearKey credentials
├── test/              # Node.js tests
└── package.json       # Node.js project manifest (zero dependencies)
```
