/*
 * PBB LIVE STREAM — standalone static player
 *
 * Zero dependencies. No Cloudflare, no Workers, no bridge iframe, no sealed
 * vault, no CDN, no API calls. The only network traffic is the Akamai DASH
 * manifest and .mp4 segments for the selected camera.
 *
 * Requires a secure context for WebCrypto (https:// or http://localhost).
 *
 * Usage:
 *   <script src="pbb-stream.js"></script>
 *   <script>new PBBStream({ mount: document.body }).start(1);</script>
 */
(function (global) {
  "use strict";

  /* ------------------------------------------------------------------
   * 1. Camera table — plaintext config, embedded keys. No fetch needed.
   * ------------------------------------------------------------------ */
  // Optional backup MPD source. Set window.PBB_FALLBACK_MPD to a real static
  // manifest URL if the primary Akamai source is unavailable.
  var FALLBACK_MPD_URL = "https://pbbcollab.com/api/live/mpd/all.mpd?srv=s1";

  var PBB_CAMERAS = [
    {
      id: 1,
      name: "All Access Live",
      alias: "all",
      mpdUrl: "https://pbbcollab.com/api/live/mpd/all.mpd",
      keyId: "b75e0a8315d0499b834c00a3d5b91935",
      key: "39876c3c4f32a11dee56078febbb67dd"
    },
    {
      id: 2,
      name: "Dining Area",
      alias: "din",
      mpdUrl: "https://pbbcollab.com/api/live/mpd/din.mpd",
      keyId: "ea6588d030c94ca89925ac0c49974430",
      key: "3e6de4afee1eff8e14f9506b76ac9ee6"
    },
    {
      id: 3,
      name: "External Den",
      alias: "ext",
      mpdUrl: "https://pbbcollab.com/api/live/mpd/ext.mpd",
      keyId: "b750a40736a24e60b5a4f256208b92c5",
      key: "af07292597f692726dcac2bd297ddf8e"
    },
    {
      id: 4,
      name: "Living Area",
      alias: "main",
      mpdUrl: "https://pbbcollab.com/api/live/mpd/main.mpd",
      keyId: "1044e7ece2d741bcafe80d8613da104f",
      key: "f5e17f169ff05ea40c5d3f065f523942"
    }
  ];

  /* ------------------------------------------------------------------
   * 2. Byte / box helpers
   * ------------------------------------------------------------------ */
  function readAscii4(u8, off) {
    return String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
  }

  function writeAscii4(u8, off, str) {
    u8[off] = str.charCodeAt(0);
    u8[off + 1] = str.charCodeAt(1);
    u8[off + 2] = str.charCodeAt(2);
    u8[off + 3] = str.charCodeAt(3);
  }

  function toUint8Array(data) {
    if (!data) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    return new Uint8Array(0);
  }

  function cleanHexString(str) {
    return String(str || "").replace(/[^0-9a-fA-F]/g, "").toLowerCase();
  }

  function hexToBytes(hexStr) {
    var clean = cleanHexString(hexStr);
    var out = new Uint8Array(clean.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  /* ------------------------------------------------------------------
   * 3. Init segment: neutralise encryption boxes so MSE accepts the init
   *    while the sample data is decrypted in JavaScript.
   * ------------------------------------------------------------------ */
  function cleanMp4InitInPlace(u8) {
    if (!u8 || u8.byteLength < 32) return u8;
    var view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

    function walk(start, end) {
      var off = start;
      while (off + 8 <= end) {
        var sz = view.getUint32(off, false);
        var tp = readAscii4(u8, off + 4);
        if (sz === 0) sz = end - off;
        if (sz < 8 || off + sz > end) break;

        if (tp === "pssh" || tp === "sinf") {
          writeAscii4(u8, off + 4, "free");
          u8.fill(0, off + 8, off + sz);
        } else if (tp === "encv") {
          writeAscii4(u8, off + 4, "avc1");
          walk(off + 86, off + sz);
        } else if (tp === "enca") {
          writeAscii4(u8, off + 4, "mp4a");
          walk(off + 36, off + sz);
        } else if (tp === "stsd") {
          walk(off + 16, off + sz);
        } else if (tp === "moov" || tp === "trak" || tp === "mdia" || tp === "minf" || tp === "stbl") {
          walk(off + 8, off + sz);
        }
        off += sz;
      }
    }

    walk(0, u8.byteLength);
    return u8;
  }

  /* ------------------------------------------------------------------
   * 4. Segment decryption: AES-128-CTR with IVs pulled from `senc`.
   *    Encryption metadata boxes are turned into `free` boxes in place.
   * ------------------------------------------------------------------ */
  async function decryptMp4SegmentInPlace(u8, cryptoKey) {
    if (!u8 || u8.byteLength < 32) return u8;
    var view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var off = 0;
    var decryptJobs = [];

    while (off + 8 <= u8.byteLength) {
      var sz = view.getUint32(off, false);
      var tp = readAscii4(u8, off + 4);
      if (sz === 0) sz = u8.byteLength - off;
      if (sz < 8 || off + sz > u8.byteLength) break;

      if (tp === "moov") {
        cleanMp4InitInPlace(u8.subarray(off, off + sz));
      } else if (tp === "moof") {
        var moofOffset = off;
        var moofEnd = off + sz;
        var trafList = [];
        var p = moofOffset + 8;

        while (p + 8 <= moofEnd) {
          var bsz = view.getUint32(p, false);
          var btp = readAscii4(u8, p + 4);
          if (bsz === 0) bsz = moofEnd - p;
          if (bsz < 8 || p + bsz > moofEnd) break;

          if (btp === "pssh") {
            writeAscii4(u8, p + 4, "free");
            u8.fill(0, p + 8, p + bsz);
          } else if (btp === "traf") {
            var trafEnd = p + bsz;
            var tfhdDefaultSampleSize = 0;
            var trunBox = null;
            var sencBox = null;
            var q = p + 8;

            while (q + 8 <= trafEnd) {
              var csz = view.getUint32(q, false);
              var ctp = readAscii4(u8, q + 4);
              if (csz === 0) csz = trafEnd - q;
              if (csz < 8 || q + csz > trafEnd) break;

              if (ctp === "tfhd") {
                var flags = view.getUint32(q + 8, false) & 0xffffff;
                var r = q + 16;
                if (flags & 0x01) r += 8;
                if (flags & 0x02) r += 4;
                if (flags & 0x08) r += 4;
                if (flags & 0x10 && r + 4 <= q + csz) tfhdDefaultSampleSize = view.getUint32(r, false);
              } else if (ctp === "trun") {
                trunBox = { offset: q, size: csz };
              } else if (ctp === "senc") {
                sencBox = { offset: q, size: csz };
              } else if (ctp === "pssh" || ctp === "saio" || ctp === "saiz" || ctp === "sbgp" || ctp === "sgpd") {
                writeAscii4(u8, q + 4, "free");
                u8.fill(0, q + 8, q + csz);
              }
              q += csz;
            }

            if (trunBox && sencBox) trafList.push({
              tfhdDefaultSampleSize: tfhdDefaultSampleSize,
              trunBox: trunBox,
              sencBox: sencBox
            });
          }
          p += bsz;
        }

        for (var ti = 0; ti < trafList.length; ti++) {
          var trun = trafList[ti].trunBox;
          var senc = trafList[ti].sencBox;
          var defaultSize = trafList[ti].tfhdDefaultSampleSize;
          var trunFlags = view.getUint32(trun.offset + 8, false) & 0xffffff;
          var sampleCount = view.getUint32(trun.offset + 12, false);
          if (sampleCount > 100000) break;

          var tPos = trun.offset + 16;
          var dataOffset = 0;
          if (trunFlags & 0x01) {
            dataOffset = view.getInt32(tPos, false);
            tPos += 4;
          }
          if (trunFlags & 0x04) tPos += 4;

          var sampleSizes = new Uint32Array(sampleCount);
          for (var i = 0; i < sampleCount; i++) {
            if (trunFlags & 0x100) tPos += 4;
            if (trunFlags & 0x200) {
              sampleSizes[i] = view.getUint32(tPos, false);
              tPos += 4;
            } else {
              sampleSizes[i] = defaultSize;
            }
            if (trunFlags & 0x400) tPos += 4;
            if (trunFlags & 0x800) tPos += 4;
          }

          var sencFlags = view.getUint32(senc.offset + 8, false) & 0xffffff;
          var sencCount = view.getUint32(senc.offset + 12, false);
          var sPos = senc.offset + 16;
          var mediaCursor = moofOffset + dataOffset;
          var count = Math.min(sampleCount, sencCount);

          for (var j = 0; j < count; j++) {
            var iv = new Uint8Array(16);
            iv.set(u8.subarray(sPos, sPos + 8), 0);
            sPos += 8;
            var sampleSize = sampleSizes[j];

            if (sencFlags & 0x02) {
              var subCount = view.getUint16(sPos, false);
              sPos += 2;
              var ranges = [];
              var totalEnc = 0;
              var subCursor = mediaCursor;
              for (var k = 0; k < subCount; k++) {
                var clearBytes = view.getUint16(sPos, false);
                var encBytes = view.getUint32(sPos + 2, false);
                sPos += 6;
                subCursor += clearBytes;
                if (encBytes > 0 && subCursor + encBytes <= u8.byteLength) {
                  if (encBytes > u8.byteLength) break;
                  ranges.push({ start: subCursor, len: encBytes });
                  totalEnc += encBytes;
                }
                subCursor += encBytes;
              }

              if (totalEnc > 0 && totalEnc <= u8.byteLength) {
                var cipherBuf;
                if (ranges.length === 1) {
                  cipherBuf = u8.subarray(ranges[0].start, ranges[0].start + ranges[0].len);
                } else {
                  cipherBuf = new Uint8Array(totalEnc);
                  var cOff = 0;
                  for (var ri = 0; ri < ranges.length; ri++) {
                    cipherBuf.set(u8.subarray(ranges[ri].start, ranges[ri].start + ranges[ri].len), cOff);
                    cOff += ranges[ri].len;
                  }
                }
                (function (buf, ivBuf, outRanges) {
                  decryptJobs.push(
                    global.crypto.subtle
                      .decrypt({ name: "AES-CTR", counter: ivBuf, length: 64 }, cryptoKey, buf)
                      .then(function (plainAb) {
                        var plain = new Uint8Array(plainAb);
                        var po = 0;
                        for (var x = 0; x < outRanges.length; x++) {
                          u8.set(plain.subarray(po, po + outRanges[x].len), outRanges[x].start);
                          po += outRanges[x].len;
                        }
                      })
                  );
                })(cipherBuf, iv, ranges);
              }
            } else if (sampleSize > 0 && mediaCursor + sampleSize <= u8.byteLength) {
              var targetOffset = mediaCursor;
              var slice = u8.subarray(targetOffset, targetOffset + sampleSize);
              (function (buf, ivBuf, dest) {
                decryptJobs.push(
                  global.crypto.subtle
                    .decrypt({ name: "AES-CTR", counter: ivBuf, length: 64 }, cryptoKey, buf)
                    .then(function (plainAb) { u8.set(new Uint8Array(plainAb), dest); })
                );
              })(slice, iv, targetOffset);
            }
            mediaCursor += sampleSize;
          }

          writeAscii4(u8, senc.offset + 4, "free");
          u8.fill(0, senc.offset + 8, senc.offset + senc.size);
        }
      }
      off += sz;
    }

    if (decryptJobs.length) await Promise.all(decryptJobs);
    return u8;
  }

  /* ------------------------------------------------------------------
   * 4b. Shift absolute timestamps so a segment starts at zero while the
   *     spacing between its fragments (CMAF segments carry 2+) is kept.
   *     timestampOffset is then applied per segment number.
   * ------------------------------------------------------------------ */
  function normalizeMp4SegmentToZeroTimeInPlace(u8) {
    if (!u8 || u8.byteLength < 16) return u8;
    var view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var tfdtBoxes = [];

    (function walk(start, end, depth) {
      if (depth > 8) return;
      var off = start;
      while (off + 8 <= end) {
        var sz = view.getUint32(off, false);
        var tp = readAscii4(u8, off + 4);
        if (sz === 0) sz = end - off;
        if (sz < 8 || off + sz > end) break;

        if (tp === "sidx" && sz >= 28) {
          var sv = u8[off + 8];
          view.setUint32(off + 20, 0, false);
          view.setUint32(off + 24, 0, false);
          if (sv === 1 && sz >= 36) {
            view.setUint32(off + 28, 0, false);
            view.setUint32(off + 32, 0, false);
          }
        } else if (tp === "tfdt" && sz >= 16) {
          tfdtBoxes.push({ offset: off, size: sz, version: u8[off + 8] });
        } else if (tp === "moov" || tp === "trak" || tp === "mdia" || tp === "minf" ||
                   tp === "stbl" || tp === "edts" || tp === "mvex" || tp === "moof" || tp === "traf") {
          walk(off + 8, off + sz, depth + 1);
        }
        off += sz;
      }
    })(0, u8.byteLength, 0);

    if (!tfdtBoxes.length) return u8;

    function readTfdt(box) {
      if (box.version === 1 && box.size >= 20) {
        return view.getUint32(box.offset + 12, false) * 4294967296 + view.getUint32(box.offset + 16, false);
      }
      return view.getUint32(box.offset + 12, false);
    }

    var base = readTfdt(tfdtBoxes[0]);
    for (var i = 0; i < tfdtBoxes.length; i++) {
      var b = tfdtBoxes[i];
      var value = Math.max(0, readTfdt(b) - base);
      if (b.version === 1 && b.size >= 20) {
        view.setUint32(b.offset + 12, Math.floor(value / 4294967296), false);
        view.setUint32(b.offset + 16, value >>> 0, false);
      } else {
        view.setUint32(b.offset + 12, value >>> 0, false);
      }
    }
    return u8;
  }

  /* ------------------------------------------------------------------
   * 5. Manifest parsing — first Period only (the live one).
   * ------------------------------------------------------------------ */
  function isAbsoluteUrl(u) { return /^https?:\/\//i.test(String(u || "")); }

  function resolveMedia(media, base) {
    if (!media) return "";
    if (isAbsoluteUrl(media)) return media;
    if (media.charAt(0) === "/") {
      try {
        var baseObj = new URL(base, global.location ? global.location.href : "https://localhost");
        return baseObj.origin + media;
      } catch (e) {
        return media;
      }
    }
    return base + media;
  }

  // The signed MPD gives absolute media URLs (with an hdntl token) but a bare
  // init filename. Rebuild the init URL from the media URL so it inherits the
  // same signed query string.
  function resolveInit(init, media, base) {
    if (!init) return "";
    if (isAbsoluteUrl(init)) return init;
    if (init.charAt(0) === "/") {
      try {
        var baseObj = new URL(base, global.location ? global.location.href : "https://localhost");
        return baseObj.origin + init;
      } catch (e) {
        return init;
      }
    }
    if (!isAbsoluteUrl(media)) return resolveMedia(init, base);
    var query = "";
    var qi = init.indexOf("?");
    if (qi >= 0) query = init.slice(qi);
    else if (media.indexOf("?") >= 0) query = media.slice(media.indexOf("?"));
    var name = init.split("?")[0];
    var mediaPath = media.split("?")[0];
    return mediaPath.replace(/[^/]+$/, "") + name + query;
  }

  function parseIsoDuration(str) {
    var m = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(str || "");
    if (!m) return 0;
    return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
  }

  function parseMpd(text, baseUrl, nowMs, wantedHeight) {
    var doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("Invalid MPD XML");

    var mpd = doc.getElementsByTagName("MPD")[0];
    if (!mpd) throw new Error("No MPD element");
    var astMs = Date.parse(mpd.getAttribute("availabilityStartTime") || "") || Date.now();
    var now = Number(nowMs) || Date.now();

    var periods = mpd.getElementsByTagName("Period");
    if (!periods.length) throw new Error("No Period in MPD");

    // Pick the last Period that has already started. Live channels add new
    // Periods with fresh startNumbers while keeping the old ones in the MPD.
    var periodIndex = 0;
    var periodStartMs = astMs;
    for (var pi = 0; pi < periods.length; pi++) {
      var startMs = astMs + parseIsoDuration(periods[pi].getAttribute("start")) * 1000;
      if (startMs <= now + 3000) {
        periodIndex = pi;
        periodStartMs = startMs;
      }
    }
    var period = periods[periodIndex];

    function readTemplate(adaptation, wantedHeight, tplBase) {
      var reps = adaptation.getElementsByTagName("Representation");
      var rep = null;
      if (wantedHeight) {
        var lowestRep = null;
        var lowestHeight = Infinity;
        var bestHeight = 0;
        for (var ri = 0; ri < reps.length; ri++) {
          var height = Number(reps[ri].getAttribute("height"));
          if (height <= 0) continue;
          if (height < lowestHeight) {
            lowestRep = reps[ri];
            lowestHeight = height;
          }
          if (height <= wantedHeight && height > bestHeight) {
            rep = reps[ri];
            bestHeight = height;
          }
        }
        if (!rep) rep = lowestRep;
      }
      if (!rep) rep = reps[0];
      var tmpl = rep ? rep.getElementsByTagName("SegmentTemplate")[0] : null;
      if (!tmpl) tmpl = adaptation.getElementsByTagName("SegmentTemplate")[0];
      if (!tmpl) return null;

      return {
        timescale: Number(tmpl.getAttribute("timescale")) || 90000,
        duration: Number(tmpl.getAttribute("duration")) || 0,
        startNumber: Number(tmpl.getAttribute("startNumber")) || 0,
        media: resolveMedia(tmpl.getAttribute("media") || "", tplBase),
        initialization: resolveInit(
          tmpl.getAttribute("initialization") || "",
          resolveMedia(tmpl.getAttribute("media") || "", tplBase),
          tplBase
        ),
        codecs: rep ? (rep.getAttribute("codecs") || "") : ""
      };
    }

    var sets = period.getElementsByTagName("AdaptationSet");
    var videoTpl = null;
    var audioTpl = null;
    for (var i = 0; i < sets.length; i++) {
      var mime = sets[i].getAttribute("mimeType") || "";
      if (mime.indexOf("video") === 0 && !videoTpl) videoTpl = readTemplate(sets[i], wantedHeight, baseUrl);
      if (mime.indexOf("audio") === 0 && !audioTpl) audioTpl = readTemplate(sets[i], 0, baseUrl);
    }
    if (!videoTpl) throw new Error("No video SegmentTemplate");
    if (!audioTpl) throw new Error("No audio SegmentTemplate");

    return {
      availabilityStartTime: mpd.getAttribute("availabilityStartTime") || "",
      publishTime: mpd.getAttribute("publishTime") || "",
      periodIndex: periodIndex,
      periodStartMs: periodStartMs,
      baseUrl: baseUrl,
      video: videoTpl,
      audio: audioTpl,
      segmentSeconds: videoTpl.duration / videoTpl.timescale
    };
  }

  /* ------------------------------------------------------------------
   * 6. Player
   * ------------------------------------------------------------------ */
  function PBBStream(options) {
    var o = options || {};
    this.mount = o.mount || null;
    this.cameras = o.cameras || PBB_CAMERAS;
    this.video = o.video || null;
    this.quality = Number(o.quality) || 0;
    this.server = String(o.server || "s1").toLowerCase();
    this.useConfiguredManifest = Boolean(o.useConfiguredManifest);
    if (!/^s[1-4]$/.test(this.server)) this.server = "s1";
    this.mediaSource = null;
    this.buffers = {};
    this.cryptoKey = null;
    this.manifest = null;
    this.camera = null;
    this.nextNumber = 0;
    this.running = false;
    this.pumpTimer = 0;
    this.refreshTimer = 0;
    this.fetchCache = { videoInit: null, audioInit: null };
    this.gen = 0;
    if (!this.video) this._buildUI();
  }

  PBBStream.prototype.setServer = function (srv) {
    var clean = String(srv || "").toLowerCase();
    if (/^s[1-4]$/.test(clean)) {
      this.server = clean;
    }
  };

  PBBStream.prototype._buildUI = function () {
    var self = this;
    var wrap = document.createElement("div");
    wrap.className = "pbb-stream";
    wrap.style.cssText = "background:#0b0b0d;color:#ddd;font:13px/1.4 system-ui,sans-serif;padding:12px;border-radius:8px;max-width:960px;";
    this.mount = this.mount || document.body;

    var video = document.createElement("video");
    video.controls = true;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.style.cssText = "width:100%;background:#000;border-radius:4px;";
    wrap.appendChild(video);

    var bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin:10px 0;";
    this.cameras.forEach(function (cam) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = cam.id + " — " + cam.name;
      b.style.cssText = "background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:6px 10px;cursor:pointer;";
      b.addEventListener("click", function () { self.start(cam.id).catch(function (e) { self.log("ERROR " + e.message); }); });
      bar.appendChild(b);
    });
    wrap.appendChild(bar);

    var log = document.createElement("pre");
    log.style.cssText = "margin:0;min-height:80px;max-height:160px;overflow:auto;color:#7f8;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;";
    wrap.appendChild(log);

    this.mount.appendChild(wrap);
    this.video = video;
    this.logEl = log;
  };

  PBBStream.prototype.log = function (msg) {
    if (!this.logEl) return;
    var line = "[" + new Date().toISOString().slice(11, 19) + "] " + msg;
    this.logEl.textContent += (this.logEl.textContent ? "\n" : "") + line;
    this.logEl.scrollTop = this.logEl.scrollHeight;
  };

  PBBStream.prototype._fetch = async function (url) {
    var lastErr;
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        var ctrl = new AbortController();
        var timer = setTimeout(function () { ctrl.abort(); }, 12000);
        var res;
        try {
          res = await fetch(url, {
            method: "GET",
            headers: { "Accept": "*/*" },
            mode: "cors",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            cache: "no-store",
            signal: ctrl.signal
          });
        } finally {
          clearTimeout(timer);
        }
        if (res.status === 403) {
          throw new Error("Stream temporarily blocked (HTTP 403) — wait a moment, then reload.");
        }
        if (!res.ok) throw new Error("HTTP " + res.status + " for " + url.split("/").pop());
        return { bytes: new Uint8Array(await res.arrayBuffer()), date: res.headers.get("Date") };
      } catch (e) {
        lastErr = e;
        if (String(e && e.message || "").indexOf("403") >= 0) throw e;
        if (attempt < 2) await new Promise(function (r) { setTimeout(r, 300 * (attempt + 1)); });
      }
    }
    throw lastErr || new Error("fetch failed");
  };

  PBBStream.prototype.start = async function (camId, srv) {
    this.gen++;
    await this.stop();

    if (srv && /^s[1-4]$/i.test(srv)) {
      this.server = String(srv).toLowerCase();
    }
    var currentSrv = this.server || "s1";

    this.camera = this.cameras.filter(function (c) { return c.id === Number(camId); })[0];
    if (!this.camera) throw new Error("Unknown camera " + camId);

    if (!global.crypto || !global.crypto.subtle) throw new Error("WebCrypto unavailable — use https:// or http://localhost");
    this.cryptoKey = await global.crypto.subtle.importKey(
      "raw", hexToBytes(this.camera.key), { name: "AES-CTR" }, false, ["decrypt"]
    );

    this.log("camera " + this.camera.id + " — " + this.camera.name + " (" + currentSrv.toUpperCase() + ")");
    var mpdUrlUsed = this.camera.mpdUrl;
    if (!this.useConfiguredManifest && mpdUrlUsed) {
      if (mpdUrlUsed.indexOf("srv=") === -1) {
        mpdUrlUsed += (mpdUrlUsed.indexOf("?") === -1 ? "?" : "&") + "srv=" + currentSrv;
      } else {
        mpdUrlUsed = mpdUrlUsed.replace(/srv=s[1-4]/i, "srv=" + currentSrv);
      }
    }
    var mpdRes;
    try {
      mpdRes = await this._fetch(mpdUrlUsed);
    } catch (e) {
      if (this.useConfiguredManifest) throw e;
      var alias = this.camera.alias || (this.camera.id === 1 ? "all" : this.camera.id === 2 ? "din" : this.camera.id === 3 ? "ext" : "main");
      var fallback = `https://pbbcollab.com/api/live/mpd/${alias}.mpd?srv=${currentSrv}`;
      this.log("primary source failed — trying fallback (" + currentSrv.toUpperCase() + ")");
      mpdUrlUsed = fallback;
      mpdRes = await this._fetch(mpdUrlUsed);
    }
    this.mpdUrlUsed = mpdUrlUsed;
    var mpdText = new TextDecoder().decode(mpdRes.bytes);
    var base = mpdUrlUsed.slice(0, mpdUrlUsed.lastIndexOf("/") + 1);
    this.serverDate = mpdRes.date ? Date.parse(mpdRes.date) : Date.now();
    this.serverLastSync = Date.now();
    this.manifest = parseMpd(mpdText, base, this.serverDate, this.quality);
    this.log("manifest ok — period " + (this.manifest.periodIndex + 1) + " — seg=" +
             this.manifest.segmentSeconds.toFixed(3) + "s");

    var vCodec = "video/mp4; codecs=\"" + (this.manifest.video.codecs || "avc1.4d4028") + "\"";
    var aCodec = "audio/mp4; codecs=\"" + (this.manifest.audio.codecs || "mp4a.40.2") + "\"";
    if (!global.MediaSource || !MediaSource.isTypeSupported(vCodec)) throw new Error("MSE unsupported: " + vCodec);

    var ms = new MediaSource();
    this.mediaSource = ms;
    this.video.src = URL.createObjectURL(ms);
    await new Promise(function (resolve, reject) {
      ms.addEventListener("sourceopen", resolve, { once: true });
      ms.addEventListener("error", function () { reject(new Error("MediaSource error")); }, { once: true });
    });

    this.buffers.video = ms.addSourceBuffer(vCodec);
    this.buffers.audio = ms.addSourceBuffer(aCodec);
    this.buffers.video.mode = "segments";
    this.buffers.audio.mode = "segments";

    var videoInit = toUint8Array((await this._fetch(this.manifest.video.initialization)).bytes);
    var audioInit = toUint8Array((await this._fetch(this.manifest.audio.initialization)).bytes);
    this.fetchCache.videoInit = cleanMp4InitInPlace(videoInit);
    this.fetchCache.audioInit = cleanMp4InitInPlace(audioInit);

    await this._append("video", this.fetchCache.videoInit);
    await this._append("audio", this.fetchCache.audioInit);
    this.log("init segments appended");

    this.running = true;
    this.nextNumber = this._currentNumber() - 1;
    this.baseNumber = this.nextNumber;
    this._pump();
    this.video.play().catch(function () {});

    var self = this;
    this.pumpTimer = setInterval(function () {
      if (self.pumping && Date.now() - self.pumping < 10000) return; // a slow pump must not overlap, but a hung one must not block forever
      var t = self.pumping = Date.now();
      self._pump().catch(function (e) { self.log("pump: " + e.message); }).then(function () { if (self.pumping === t) self.pumping = 0; });
    }, 2000);
    this.refreshTimer = setInterval(function () { self._refreshManifest().catch(function () {}); }, 60000);
    return this;
  };

  PBBStream.prototype.stop = function () {
    this.gen++;
    this.running = false;
    clearInterval(this.pumpTimer);
    clearInterval(this.refreshTimer);
    this.pumpTimer = 0;
    this.refreshTimer = 0;
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }
    if (this.mediaSource && this.mediaSource.readyState === "open") {
      try { this.mediaSource.endOfStream(); } catch (e) {}
    }
    this.mediaSource = null;
    this.buffers = {};
    return Promise.resolve();
  };

  PBBStream.prototype._currentNumber = function () {
    var m = this.manifest;
    var serverNow = this.serverDate + (Date.now() - (this.serverLastSync || Date.now()));
    var elapsed = Math.max(0, (serverNow - m.periodStartMs) / 1000);
    return m.video.startNumber + Math.floor(elapsed / m.segmentSeconds) - 2;
  };

  PBBStream.prototype._refreshManifest = async function () {
    if (!this.running) return;
    var currentSrv = this.server || "s1";
    var refreshUrl = this.mpdUrlUsed || this.camera.mpdUrl;
    if (!this.useConfiguredManifest && refreshUrl) {
      if (refreshUrl.indexOf("srv=") === -1) {
        refreshUrl += (refreshUrl.indexOf("?") === -1 ? "?" : "&") + "srv=" + currentSrv;
      } else {
        refreshUrl = refreshUrl.replace(/srv=s[1-4]/i, "srv=" + currentSrv);
      }
    }
    var res = await this._fetch(refreshUrl);
    var serverNow = res.date ? Date.parse(res.date) : Date.now();
    var m = parseMpd(new TextDecoder().decode(res.bytes), this.manifest.baseUrl, serverNow, this.quality);
    if (!m.video.startNumber) return;
    if (m.periodStartMs !== this.manifest.periodStartMs) {
      this.log("period rollover -> period " + (m.periodIndex + 1) + " (start " + m.video.startNumber + ")");
      this.nextNumber = m.video.startNumber;
      await this._append("video", this.fetchCache.videoInit);
      await this._append("audio", this.fetchCache.audioInit);
    }
    this.manifest = m;
    this.serverDate = serverNow;
    this.serverLastSync = Date.now();
  };

  PBBStream.prototype._append = function (type, u8, gen) {
    if (gen !== undefined && gen !== this.gen) return Promise.resolve();
    var sb = this.buffers[type];
    if (!sb) return Promise.resolve();

    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("append timeout (" + type + ")")); }, 10000);
      var onUpdateEnd = function () {
        clearTimeout(timer);
        sb.removeEventListener("updateend", onUpdateEnd);
        sb.removeEventListener("error", onError);
        resolve();
      };
      var onError = function (e) {
        clearTimeout(timer);
        sb.removeEventListener("updateend", onUpdateEnd);
        sb.removeEventListener("error", onError);
        reject(new Error("SourceBuffer error (" + type + ")"));
      };
      sb.addEventListener("updateend", onUpdateEnd, { once: true });
      sb.addEventListener("error", onError, { once: true });
      try {
        sb.appendBuffer(u8);
      } catch (e) {
        clearTimeout(timer);
        sb.removeEventListener("updateend", onUpdateEnd);
        sb.removeEventListener("error", onError);
        reject(e);
      }
    });
  };

  PBBStream.prototype._pump = async function () {
    if (!this.running || !this.manifest) return;
    var gen = this.gen;
    var m = this.manifest;
    var target = this._currentNumber();

    if (target - this.nextNumber > 3) {
      this.log("catch-up: skip " + (target - this.nextNumber - 2) + " segments");
      this.nextNumber = target - 2;
      this.baseNumber = this.nextNumber;
    }
    if (this.nextNumber < m.video.startNumber) {
      this.nextNumber = m.video.startNumber;
      this.baseNumber = this.nextNumber;
    }

    var appended = 0;
    for (var n = this.nextNumber; n <= target && appended < 3 && this.running; n++) {
      var vUrl = m.video.media.replace("$Number$", String(n));
      var aUrl = m.audio.media.replace("$Number$", String(n));

      try {
        var vRes = await this._fetch(vUrl);
        var aRes = await this._fetch(aUrl);
        if (gen !== this.gen || !this.running) return;
        var vSeg = await decryptMp4SegmentInPlace(toUint8Array(vRes.bytes), this.cryptoKey);
        var aSeg = await decryptMp4SegmentInPlace(toUint8Array(aRes.bytes), this.cryptoKey);
        if (gen !== this.gen || !this.running) return;

        // Preserve encoder-synchronized broadcast timestamps!
        // Do NOT normalize to zero time, which corrupts audio frames (4.010s / 3.989s)
        // and destroys encoder presentation sync.
        await this._append("video", vSeg, gen);
        await this._append("audio", aSeg, gen);
        if (gen !== this.gen || !this.running) return;
        this.nextNumber = n + 1;
        appended++;
      } catch (e) {
        if (gen !== this.gen) return;
        this.log("segment " + n + ": " + e.message);
        this.nextNumber = n + 1;
      }
    }

    var vb = this.buffers.video;
    if (vb && vb.buffered.length) {
      var cur = this.video.currentTime;
      var activeRange = vb.buffered.length - 1;
      var start = vb.buffered.start(activeRange);
      var end = vb.buffered.end(activeRange);
      if (cur < start || cur > end + 1) {
        try { this.video.currentTime = start; } catch (e) {}
      } else if (this.video.readyState < 2 && end - cur < 0.5) {
        // starved at the live end: rewind two segments to rebuild a cushion (was: rewind to the buffer start)
        try { this.video.currentTime = Math.max(start, end - 2 * m.segmentSeconds); } catch (e) {}
      } else if (end - cur > 3 * m.segmentSeconds) {
        // drifted behind live (cushion grew past 3 segments): trim back to 2 so the delay can't pile up
        try { this.video.currentTime = end - 2 * m.segmentSeconds; } catch (e) {}
      }
      var oldStart = vb.buffered.start(0);
      if (cur - oldStart > 60 && !vb.updating && this.buffers.audio && !this.buffers.audio.updating) {
        var pruneUpTo = cur - 30;
        try {
          vb.remove(oldStart, pruneUpTo);
          this.buffers.audio.remove(oldStart, pruneUpTo);
        } catch (ignore) {}
      }
    }
  };

  global.PBBStream = PBBStream;
  global.PBB_CAMERAS = PBB_CAMERAS;
  global.PBBCore = {
    decodeVaultless: null,
    cleanMp4InitInPlace: cleanMp4InitInPlace,
    decryptMp4SegmentInPlace: decryptMp4SegmentInPlace,
    normalizeMp4SegmentToZeroTimeInPlace: normalizeMp4SegmentToZeroTimeInPlace,
    parseMpd: parseMpd,
    hexToBytes: hexToBytes
  };

  /* Auto-start when a mount point with data-pbb-stream is present. */
  document.addEventListener("DOMContentLoaded", function () {
    var mount = document.querySelector("[data-pbb-stream]");
    if (!mount) return;
    var cam = Number(mount.getAttribute("data-camera") || 1);
    var player = new PBBStream({ mount: mount });
    player.start(cam).catch(function (e) { player.log("ERROR " + e.message); });
  });
})(window);
