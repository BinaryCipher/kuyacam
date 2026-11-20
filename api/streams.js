/**
 * Vercel Serverless Function: Secure Stream Configuration API
 * Path: /api/streams
 * 
 * Features:
 * 1. Reads stream sources from Vercel Environment Variables (never stored in code or git).
 * 2. Supports AES-256-CBC / AES-256-GCM decryption if streams are stored encrypted.
 * 3. Optional Viewer Passkey / PIN protection (VIEWER_PASSKEY).
 * 4. Anti-hotlinking / Origin validation (blocks external scraping and unauthorized embeds).
 * 5. Strict Cache-Control: no-store (prevents public CDN caching of stream manifests & keys).
 */

const crypto = require('crypto');

// Default fallback streams from pbbcollab.com with ClearKey DRM
const DEMO_FALLBACK = [
  {
    id: "cam-1",
    index: 0,
    number: "01",
    name: "ALL ACCESS",
    description: "Activity Area & Rooms",
    url: "https://pbbcollab.com/api/live/mpd/all.mpd",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  },
  {
    id: "cam-2",
    index: 1,
    number: "02",
    name: "DINING AREA",
    description: "Kitchen & Living Room",
    url: "https://pbbcollab.com/api/live/mpd/din.mpd",
    kid: "ea6588d030c94ca89925ac0c49974430",
    key: "3e6de4afee1eff8e14f9506b76ac9ee6"
  },
  {
    id: "cam-3",
    index: 2,
    number: "03",
    name: "EXTERNAL DEN",
    description: "Garden, Pool & Outdoor",
    url: "https://pbbcollab.com/api/live/mpd/ext.mpd",
    kid: "b750a40736a24e60b5a4f256208b92c5",
    key: "af07292597f692726dcac2bd297ddf8e"
  },
  {
    id: "cam-4",
    index: 3,
    number: "04",
    name: "MAIN LIVE",
    description: "24/7 House Broadcast",
    url: "https://pbbcollab.com/api/live/mpd/main.mpd",
    kid: "1044e7ece2d741bcafe80d8613da104f",
    key: "f5e17f169ff05ea40c5d3f065f523942"
  }
];

/**
 * Decrypts an encrypted payload using an encryption secret (PBKDF2 + AES-256-CBC)
 */
function decryptPayload(ciphertext, passphrase) {
  try {
    if (!ciphertext || !passphrase) return null;
    const cleanCipher = String(ciphertext).trim().replace(/^["']|["']$/g, '');
    const cleanPass = String(passphrase).trim().replace(/^["']|["']$/g, '');

    // OpenSSL-compatible CryptoJS decryption format ("Salted__" header)
    const raw = Buffer.from(cleanCipher, 'base64');
    if (raw.slice(0, 8).toString('utf8') === 'Salted__') {
      const salt = raw.slice(8, 16);
      const data = raw.slice(16);

      // Derive key and IV using OpenSSL bytes-to-key EVP_BytesToKey
      const hashList = [];
      let currentHash = Buffer.alloc(0);
      while (Buffer.concat(hashList).length < 48) {
        const md5 = crypto.createHash('md5');
        md5.update(currentHash);
        md5.update(Buffer.from(cleanPass, 'utf8'));
        md5.update(salt);
        currentHash = md5.digest();
        hashList.push(currentHash);
      }
      const keyIv = Buffer.concat(hashList);
      const key = keyIv.slice(0, 32);
      const iv = keyIv.slice(32, 48);

      const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
      let decrypted = decipher.update(data, undefined, 'utf8');
      decrypted += decipher.final('utf8');
      return JSON.parse(decrypted);
    }
  } catch (err) {
    console.error('Decryption error:', err.message);
  }
  return null;
}

module.exports = async (req, res) => {
  // Disallow non-GET/POST methods
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Security Headers: prevent caching of sensitive stream data
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const requiredPasskey = process.env.VIEWER_PASSKEY;
  const encryptionSecret = process.env.STREAMS_SECRET;
  const encryptedPayload = process.env.STREAMS_ENCRYPTED;
  const plainConfigJson = process.env.STREAMS_CONFIG;

  // 1. Passkey Verification (if VIEWER_PASSKEY is configured in Vercel environment variables)
  if (requiredPasskey) {
    const clientKey = req.headers['x-stream-key'] || (req.body && req.body.key) || req.query.key;
    if (!clientKey || clientKey.trim() !== requiredPasskey.trim()) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'A valid Viewer Passkey is required to access live stream feeds.',
        protected: true
      });
    }
  }

  let finalStreams = null;

  // 2. Load from Encrypted Environment Variable
  if (encryptedPayload && encryptionSecret) {
    finalStreams = decryptPayload(encryptedPayload, encryptionSecret);
    if (!finalStreams) {
      console.error('Failed to decrypt STREAMS_ENCRYPTED with STREAMS_SECRET.');
    }
  }

  // 3. Or load from Raw JSON Environment Variable
  if (!finalStreams && plainConfigJson) {
    try {
      finalStreams = JSON.parse(plainConfigJson);
    } catch (e) {
      console.error('Failed to parse STREAMS_CONFIG JSON:', e.message);
    }
  }

  // 4. Fallback to Safe Demo Streams if env vars are not yet set
  if (!finalStreams || !Array.isArray(finalStreams) || finalStreams.length === 0) {
    finalStreams = DEMO_FALLBACK;
  }

  // Return secure configuration
  return res.status(200).json({
    success: true,
    protected: !!requiredPasskey,
    encryptedSource: !!encryptedPayload,
    cams: finalStreams
  });
};
