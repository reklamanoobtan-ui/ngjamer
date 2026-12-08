import crypto from "node:crypto";
import WebSocket from "ws";

// Exact protocol constants matching edge-tts 7.4.2 (2026 v2 Sec-MS-GEC)
const BASE_URL = "speech.platform.bing.com/consumer/speech/synthesize/readaloud";
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WSS_URL = `wss://${BASE_URL}/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const CHROMIUM_MAJOR_VERSION = "143";
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;

const VOICE_MAP = {
  "ka-GE-GiorgiNeural": "Microsoft Server Speech Text to Speech Voice (ka-GE, GiorgiNeural)",
  "ka-GE-EkaNeural": "Microsoft Server Speech Text to Speech Voice (ka-GE, EkaNeural)",
};
const RATE_RE = /^[+-]\d{1,2}%$/;
const MAX_TTS_CHARS = 2500;

// ---- Exact v2 Sec-MS-GEC DRM (ported bit-for-bit from edge-tts 7.4.2 drm.py) ----
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];
const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_CONSTANTS = [
  ...SHA256_ROUND_CONSTANTS.slice(0, 14),
  SHA256_ADJUSTMENT,
  ...SHA256_ROUND_CONSTANTS.slice(15),
];
const SHA256_SIGMA0_ADJ = 0x059c0b80;
const SHA256_SIGMA1_ADJ = 0x000b92c0;

const CS64_COEFFS = [
  [0xe82e91b1, 0xb32700d0], [0x44de24c6, 0x88dff51d], [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf], [0x8d1ec211, 0xd405b4d5], [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6], [0xf0a5b9d5, 0x82b2c1fb], [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464], [0xbed20560, 0x3c3c74f3], [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1], [0xcb49e3c6, 0xc5626167],
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJ0 = 0xf2f90b1a;
const CS64_ADJ1 = 0x0b1a0000;

const rotr = (v, n) => ((v >>> n) | (v << (32 - n))) >>> 0;
const rol16 = (v) => ((v << 16) | (v >>> 16)) >>> 0;
const sigma0 = (v) => ((v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3)) >>> 0;
const sigma1 = (v) => ((v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10)) >>> 0;

function expandSchedule(words, firstWord = 16) {
  for (let i = firstWord; i < 64; i++) {
    const s1 = sigma1(words[i - 2]);
    const s0 = sigma0(words[i - 15]);
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) >>> 0);
  }
}

function sha256Rounds(state, words, firstRound = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const K = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
  for (let i = firstRound; i < 64; i++) {
    const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
    const ch = (g ^ (e & (f ^ g))) >>> 0;
    const t1 = (h + S1 + ch + K[i] + words[i]) >>> 0;
    const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
    const maj = ((a & b) | (c & (a | b))) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    h = g; g = f; f = e; e = (d + t1) >>> 0;
    d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}

function sha256Init(data7) {
  const words = new Array(14).fill(0);
  words.push(((data7[0] << 16) | (data7[1] << 8) | data7[2]) >>> 0);
  words.push(((data7[3] << 24) | (data7[4] << 16) | (data7[5] << 8) | data7[6]) >>> 0);
  for (let i = 16; i < 30; i++) {
    let v = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) {
      const s1 = sigma1(words[i - 2]);
      v = (v + (i === 16 ? ((s1 ^ SHA256_SIGMA1_ADJ) >>> 0) : s1)) >>> 0;
    }
    if (i - 7 >= 14) v = (v + words[i - 7]) >>> 0;
    if (i - 15 >= 14) {
      const s0 = sigma0(words[i - 15]);
      v = (v + (i === 29 ? ((s0 ^ SHA256_SIGMA0_ADJ) >>> 0) : s0)) >>> 0;
    }
    words.push(v >>> 0);
  }
  const w30 = (
    sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] +
    SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14]
  ) >>> 0;
  words.push(w30);
  expandSchedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}

function sha256Digest(data) {
  const length = 57 + data.length;
  const zeroPadLen = (((55 - length) % 64) + 64) % 64;
  const tail = data.subarray(7);
  const padded = Buffer.alloc(tail.length + 1 + zeroPadLen + 8);
  tail.copy(padded, 0);
  padded[tail.length] = 0x80;
  padded.writeBigUInt64BE(BigInt(length) * 8n, padded.length - 8);

  let state = sha256Init(data.subarray(0, 7));
  for (let off = 0; off < padded.length; off += 64) {
    const words = [];
    for (let j = 0; j < 16; j++) words.push(padded.readUInt32BE(off + j * 4));
    expandSchedule(words, 16);
    const working = sha256Rounds(state, words, 0);
    state = state.map((x, idx) => (x + working[idx]) >>> 0);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) out.writeUInt32BE(state[i], i * 4);
  return out;
}

function wordsLe4Even(buf) {
  const padLen = (4 - (buf.length % 4)) % 4;
  const padded = padLen ? Buffer.concat([buf, Buffer.alloc(padLen)]) : buf;
  const words = [];
  for (let i = 0; i < padded.length; i += 4) words.push(padded.readUInt32LE(i));
  if (words.length % 2 === 1) words.push(0);
  return words;
}

function cs64Digest(data, digest) {
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const factors = [Math.imul(keyA, CS64_FACTOR) >>> 0, Math.imul(keyB, CS64_FACTOR) >>> 0];
  const terms = CS64_COEFFS.map(([coef], idx) => Math.imul(coef, factors[idx % 2]) >>> 0);
  const offsets = CS64_COEFFS.map(([, off]) => off >>> 0);

  const wList = wordsLe4Even(Buffer.concat([Buffer.from([0]), data]));
  for (let i = 0; i < wList.length; i++) {
    const w = wList[i];
    let term = Math.imul(w, i % 2 === 0 ? keyA : keyB) >>> 0;
    let off = Math.imul(rol16(w), i % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0;
    if (i === 0) {
      term = (term + (Math.imul(CS64_ADJ0, factors[0]) >>> 0)) >>> 0;
      off = (off + CS64_ADJ1) >>> 0;
    }
    terms.push(term);
    offsets.push(off);
  }

  let swapAcc = 0, swapLast = 0, state = 0, acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16((offsets[i] + x) >>> 0);
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    swapAcc = (swapAcc + ((Math.imul(rol16(q), 0xc3efea97) + q) >>> 0)) >>> 0;

    t = rol16((offsets[i + 1] + y) >>> 0);
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    swapLast = (Math.imul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = (Math.imul(state, keyA) + x) >>> 0;
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0;
    acc = (acc + state) >>> 0;

    t = (Math.imul(state, keyB) + y) >>> 0;
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0;
    state = Math.imul(rol16(Math.imul(rol16(t), 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }

  const out = Buffer.alloc(8);
  out.writeUInt32LE((swapLast ^ state) >>> 0, 0);
  out.writeUInt32LE((swapAcc ^ acc) >>> 0, 4);
  return out.toString("hex").toUpperCase();
}

let clockSkewSeconds = 0;

function generateSecMsGecV2(unixSecOverride = null) {
  let ticks = unixSecOverride === null ? (Date.now() / 1000 + clockSkewSeconds) : unixSecOverride;
  ticks += WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e7;
  const data = Buffer.from(`${Math.round(ticks)}${TRUSTED_CLIENT_TOKEN}`, "ascii");
  const digest = sha256Digest(data);
  const cs64 = cs64Digest(data, digest);
  return `${cs64}-${digest.toString("hex").toUpperCase()}`;
}

function escapeXml(str) {
  return str
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatEdgeDate(d = new Date()) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function synthesizeEdgeAudio(text, voiceShort, rate) {
  const voiceFull = VOICE_MAP[voiceShort] || VOICE_MAP["ka-GE-GiorgiNeural"];
  const connId = crypto.randomBytes(16).toString("hex");
  const reqId = crypto.randomBytes(16).toString("hex");
  const muid = crypto.randomBytes(16).toString("hex").toUpperCase();
  const gec = generateSecMsGecV2();
  const wsUrl = `${WSS_URL}&ConnectionId=${connId}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const dateStr = formatEdgeDate();
  const configMsg =
    `X-Timestamp:${dateStr}\r\n` +
    "Content-Type:application/json; charset=utf-8\r\n" +
    "Path:speech.config\r\n\r\n" +
    '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n';

  const ssml =
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
    `<voice name='${voiceFull}'>` +
    `<prosody pitch='+0Hz' rate='${rate}' volume='+0%'>${escapeXml(text)}</prosody>` +
    `</voice></speak>`;

  const ssmlMsg =
    `X-RequestId:${reqId}\r\n` +
    "Content-Type:application/ssml+xml\r\n" +
    `X-Timestamp:${dateStr}Z\r\n` +
    "Path:ssml\r\n\r\n" +
    ssml;

  return new Promise((resolve, reject) => {
    const audioChunks = [];
    let settled = false;

    const ws = new WebSocket(wsUrl, {
      handshakeTimeout: 8000,
      headers: {
        Pragma: "no-cache",
        "Cache-Control": "no-cache",
        Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
        "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en-US,en;q=0.9",
        Cookie: `muid=${muid};`,
      },
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.terminate(); } catch {}
        reject(new Error("TTS WebSocket timeout (12s)"));
      }
    }, 12000);

    const finish = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(buf);
    };

    ws.on("unexpected-response", (_req, res) => {
      if (res.statusCode === 403 && res.headers?.date) {
        const serverMs = Date.parse(res.headers.date);
        if (!Number.isNaN(serverMs)) {
          clockSkewSeconds = (serverMs - Date.now()) / 1000;
        }
      }
      const err = new Error(`Microsoft TTS HTTP ${res.statusCode}`);
      err.statusCode = res.statusCode;
      finish(err);
    });

    ws.on("open", () => {
      ws.send(configMsg);
      ws.send(ssmlMsg);
    });

    ws.on("message", (data, isBinary) => {
      if (!isBinary) {
        const str = data.toString("utf-8");
        if (str.includes("Path:turn.end")) {
          finish(null, Buffer.concat(audioChunks));
        }
        return;
      }
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buf.length < 2) return;
      const headerLen = buf.readUInt16BE(0);
      if (2 + headerLen > buf.length) return;
      const headerStr = buf.subarray(2, 2 + headerLen).toString("utf-8");
      if (headerStr.includes("Path:audio") && headerStr.includes("Content-Type:audio/mpeg")) {
        const audio = buf.subarray(2 + headerLen);
        if (audio.length > 0) audioChunks.push(audio);
      }
    });

    ws.on("error", (err) => finish(err));
    ws.on("close", () => {
      if (!settled) {
        if (audioChunks.length > 0) finish(null, Buffer.concat(audioChunks));
        else finish(new Error("TTS WebSocket closed without audio"));
      }
    });
  });
}

function jsonResp(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  }

  let text = "";
  let voice = "ka-GE-GiorgiNeural";
  let rate = "+0%";

  try {
    if (req.method === "GET") {
      const url = new URL(req.url);
      text = url.searchParams.get("text") || "";
      voice = url.searchParams.get("voice") || voice;
      rate = url.searchParams.get("rate") || rate;
    } else if (req.method === "POST") {
      const body = await req.json();
      text = body?.text || "";
      voice = body?.voice || voice;
      rate = body?.rate || rate;
    } else {
      return jsonResp(405, { error: "Method not allowed" });
    }
  } catch {
    return jsonResp(400, { error: "Invalid request payload" });
  }

  text = String(text).trim();
  if (!text) return jsonResp(400, { error: "Empty text" });
  if (text.length > MAX_TTS_CHARS) text = text.slice(0, MAX_TTS_CHARS);
  if (!VOICE_MAP[voice]) voice = "ka-GE-GiorgiNeural";
  if (!RATE_RE.test(rate)) rate = "+0%";

  try {
    let audioBuffer;
    try {
      audioBuffer = await synthesizeEdgeAudio(text, voice, rate);
    } catch (firstErr) {
      // One automatic retry (handles 403 clock-skew adjustment or transient WebSocket drop)
      audioBuffer = await synthesizeEdgeAudio(text, voice, rate);
    }

    if (!audioBuffer || !audioBuffer.length) {
      return jsonResp(502, { error: "Empty audio returned" });
    }

    return new Response(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audioBuffer.length),
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch (err) {
    console.error("Netlify TTS error:", err?.message || err);
    return jsonResp(502, { error: err?.message || "TTS generation failed" });
  }
};

export const config = {
  path: "/api/tts",
};
