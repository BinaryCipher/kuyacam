# 🟡 Kuya Cam · 4-Camera Surveillance Monitor

A high-performance, CCTV-style multi-camera live monitoring dashboard. Features native, uncapped **1080p MPEG-DASH (`.mpd`)** playback with hardware-accelerated **W3C ClearKey DRM** decoding, zero external npm dependencies, and direct-from-CDN live chunk delivery.

---

## ⚡ Direct-from-Akamai Architecture

Kuya Cam connects directly to the broadcast source on Akamai CDN (`absp-live.akamaized.net`), eliminating third-party proxy lag and Cloudflare bot challenges:

```
┌────────────────────────────────┐
│   Broadcast Cameras (1 to 4)   │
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
│   (Node.js Core · server.js)   │  ◄── Automatic Akamai Token Rotation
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
2. **Dynamic Akamai Token Rotation**: Automatically discovers and refreshes signed Akamai Edge security tokens (`hdntl=...`) without dropping active video frames.
3. **In-Place PSSH Neutralization**: Cam 4 (MAIN LIVE) media segments contain an oversized 696-byte PlayReady PSSH box inside `moof` that crashes browser MP4 parsers. Kuya Cam neutralizes this in-place by converting `"pssh"` to a standard `"free"` padding atom in microseconds without altering byte alignment, allowing clean W3C ClearKey decoding.
4. **Phantom Tier Filtering**: Filters out broken/unhosted upstream 480p representations to prevent ABR startup stalls.
5. **Real-Time Stream Health Telemetry**: Live per-camera buffer cushion monitoring (`4.0s - 7.0s buf`), bitrate telemetry (`4.1 Mbps`), dropped frame tracking, and system-wide health indicator (`● 4/4 LIVE`).
6. **Web Audio Compressor & Boost**: Real-time dynamic audio compressor soft-limiter with 1x, 3x, 6x, and 10x volume boost.

---

## 📹 Channel Roster & ClearKey DRM Table

| Channel | Camera Name | Resolution | ClearKey KID | ClearKey KEY |
| :---: | :--- | :---: | :--- | :--- |
| **CAM 01** | All Access (Rooms & Activity) | **1080p** | `b75e0a8315d0499b834c00a3d5b91935` | `39876c3c4f32a11dee56078febbb67dd` |
| **CAM 02** | Dining Area (Kitchen & Dining) | **1080p** | `ea6588d030c94ca89925ac0c49974430` | `3e6de4afee1eff8e14f9506b76ac9ee6` |
| **CAM 03** | External Den (Garden & Pool) | **1080p** | `b750a40736a24e60b5a4f256208b92c5` | `af07292597f692726dcac2bd297ddf8e` |
| **CAM 04** | Main Live (24/7 Broadcast) | **1080p** | `1044e7ece2d741bcafe80d8613da104f` | `f5e17f169ff05ea40c5d3f065f523942` |

---

## 🚀 Quickstart

Kuya Cam has **zero external npm dependencies**—it runs on native Node.js core modules.

```bash
# 1. Clone or navigate to the repository
cd d:\kuyacam

# 2. Start the local streaming server
npm start
# or: node server.js

# 3. Open in your browser
# http://localhost:3000
```

---

## ⌨️ Controls & Shortcuts

| Action | Control / Shortcut |
| :--- | :--- |
| **Switch Main Camera** | Buttons `1` `2` `3` `4` in header or press Keys `1`–`4` |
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

## 🛠️ Diagnostics & Verification

Kuya Cam includes an isolated diagnostic utility for inspecting player attachment, buffer ranges, and box parsing:

- **Cam 4 Shaka Diagnostic**: Open `http://localhost:3000/test_cam4.html` to inspect real-time Shaka player events, buffer ranges, readyStates, and frame demuxing.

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
├── test_cam4.html     # Single-channel diagnostic test player
└── package.json       # Node.js project manifest (zero dependencies)
```
