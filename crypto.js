/**
 * Client-side authenticated letter encryption using Web Crypto API.
 *
 * Formats supported:
 *  - ROSE2.<base64url> (current):
 *      PBKDF2-HMAC-SHA256 (210,000 iters, 16B salt) -> AES-256-GCM (12B IV, AAD "ROSE2")
 *      Compact binary payload with optional deflate-raw compression, wax color,
 *      stationery theme, seal timestamp, optional sender, and optional encrypted photo.
 *  - ROSE1.<base64url> (legacy backward compatibility):
 *      Plain UTF-8 body only (AAD "ROSE1").
 */

export const DECRYPT_SITE_BASE = 'https://decryption.www-co-jp.com/';

export const WAX_COLORS = [
  { id: 'crimson', label: '深紅', image: './assets/images/wax-crimson.png', accent: '#8d1929', bright: '#ae2638', deep: '#5e0d18' },
  { id: 'rose',    label: 'アンティークローズ', image: './assets/images/wax-rose.png', accent: '#9e475c', bright: '#bd6278', deep: '#6a2838' },
  { id: 'gold',    label: '琥珀金', image: './assets/images/wax-gold.png', accent: '#9a7128', bright: '#bf9342', deep: '#694a15' },
  { id: 'navy',    label: '夜紺', image: './assets/images/wax-navy.png', accent: '#25427c', bright: '#3a5fa6', deep: '#16284f' },
  { id: 'forest',  label: '深緑', image: './assets/images/wax-forest.png', accent: '#235a3d', bright: '#357b56', deep: '#153a26' },
];

export const PAPER_THEMES = [
  { id: 'classic',   label: '生成り罫線' },
  { id: 'washi',     label: '白和紙' },
  { id: 'botanical', label: 'ボタニカル' },
  { id: 'midnight',  label: '月夜' },
];

const FORMAT_V1 = 'ROSE1';
const FORMAT_V2 = 'ROSE2';
const PBKDF2_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

const OUTER_COMPRESSED = 0x01;
const OUTER_HAS_PHOTO = 0x02;
const INNER_HAS_SENDER = 0x01;
const INNER_HAS_TIMESTAMP = 0x02;

const PHOTO_MIME_TO_CODE = {
  'image/webp': 1,
  'image/jpeg': 2,
};
const PHOTO_CODE_TO_MIME = {
  1: 'image/webp',
  2: 'image/jpeg',
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const AAD_V1 = encoder.encode(FORMAT_V1);
const AAD_V2 = encoder.encode(FORMAT_V2);

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function assertCryptoAvailable() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error('このブラウザ環境では暗号化機能（Web Crypto API）を利用できません。https または localhost で開いてください。');
  }
}

async function deriveKey(passphrase, salt, usage) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

async function streamTransform(bytes, StreamCtor) {
  const cs = new StreamCtor('deflate-raw');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(bytes).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function tryCompress(bytes) {
  if (typeof globalThis.CompressionStream !== 'function') {
    return { bytes, compressed: false };
  }
  try {
    const deflated = await streamTransform(bytes, globalThis.CompressionStream);
    if (deflated.byteLength < bytes.byteLength) {
      return { bytes: deflated, compressed: true };
    }
  } catch {
    // Fall back to uncompressed cleanly
  }
  return { bytes, compressed: false };
}

async function decompressBytes(bytes) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('お使いのブラウザは圧縮形式の展開（DecompressionStream）に対応していません。');
  }
  return streamTransform(bytes, globalThis.DecompressionStream);
}

function resolveWaxIndex(id) {
  const idx = WAX_COLORS.findIndex((c) => c.id === id);
  return idx >= 0 ? idx : 0;
}

function resolveThemeIndex(id) {
  const idx = PAPER_THEMES.findIndex((t) => t.id === id);
  return idx >= 0 ? idx : 0;
}

function encodeInnerMetaAndBody({ body, sender, createdAt, waxColor, paperTheme }) {
  const senderStr = (sender || '').trim();
  const senderBytes = senderStr ? encoder.encode(senderStr) : new Uint8Array(0);
  if (senderBytes.byteLength > 65535) {
    throw new Error('差出人名が長すぎます。');
  }
  const bodyBytes = encoder.encode(body);
  const hasSender = senderBytes.byteLength > 0;
  const hasTs = Number.isFinite(createdAt) && createdAt > 0;

  let innerFlags = 0;
  if (hasSender) innerFlags |= INNER_HAS_SENDER;
  if (hasTs) innerFlags |= INNER_HAS_TIMESTAMP;

  const styleByte = ((resolveWaxIndex(waxColor) & 0x0f) << 4) | (resolveThemeIndex(paperTheme) & 0x0f);
  const size = 2 + (hasTs ? 4 : 0) + (hasSender ? 2 + senderBytes.byteLength : 0) + bodyBytes.byteLength;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);

  let off = 0;
  buf[off++] = innerFlags;
  buf[off++] = styleByte;
  if (hasTs) {
    view.setUint32(off, Math.floor(createdAt / 1000) >>> 0, false);
    off += 4;
  }
  if (hasSender) {
    view.setUint16(off, senderBytes.byteLength, false);
    off += 2;
    buf.set(senderBytes, off);
    off += senderBytes.byteLength;
  }
  buf.set(bodyBytes, off);
  return buf;
}

function decodeInnerMetaAndBody(buf) {
  if (buf.byteLength < 2) {
    throw new Error('手紙データが破損しています。');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 0;
  const innerFlags = buf[off++];
  const styleByte = buf[off++];

  const waxIdx = (styleByte >> 4) & 0x0f;
  const themeIdx = styleByte & 0x0f;
  const waxColor = (WAX_COLORS[waxIdx] || WAX_COLORS[0]).id;
  const paperTheme = (PAPER_THEMES[themeIdx] || PAPER_THEMES[0]).id;

  let createdAt = null;
  if (innerFlags & INNER_HAS_TIMESTAMP) {
    if (off + 4 > buf.byteLength) throw new Error('手紙データが破損しています。');
    createdAt = view.getUint32(off, false) * 1000;
    off += 4;
  }

  let sender = '';
  if (innerFlags & INNER_HAS_SENDER) {
    if (off + 2 > buf.byteLength) throw new Error('手紙データが破損しています。');
    const senderLen = view.getUint16(off, false);
    off += 2;
    if (off + senderLen > buf.byteLength) throw new Error('手紙データが破損しています。');
    sender = decoder.decode(buf.subarray(off, off + senderLen));
    off += senderLen;
  }

  const body = decoder.decode(buf.subarray(off));
  return { body, sender, createdAt, waxColor, paperTheme };
}

/**
 * Encrypts a structured letter (body + sender + seal timestamp + style + optional photo).
 * @param {object} letter
 * @param {string} letter.body
 * @param {string} [letter.sender]
 * @param {number} [letter.createdAt] - Epoch ms (defaults to Date.now())
 * @param {string} [letter.waxColor]
 * @param {string} [letter.paperTheme]
 * @param {{ bytes: Uint8Array, mimeType: string } | null} [letter.photo]
 * @param {string} passphrase
 * @returns {Promise<{ cipher: string, url: string, createdAt: number, compressed: boolean }>}
 */
export async function sealLetter(letter, passphrase) {
  assertCryptoAvailable();
  if (!passphrase) {
    throw new Error('合言葉を入力してください。');
  }
  if (!letter?.body) {
    throw new Error('本文を入力してください。');
  }

  const createdAt = Number.isFinite(letter.createdAt) ? letter.createdAt : Date.now();
  const rawInner = encodeInnerMetaAndBody({
    body: letter.body,
    sender: letter.sender || '',
    createdAt,
    waxColor: letter.waxColor || 'crimson',
    paperTheme: letter.paperTheme || 'classic',
  });

  const { bytes: metaBlock, compressed } = await tryCompress(rawInner);
  const photo = letter.photo?.bytes?.byteLength ? letter.photo : null;
  let photoCode = 0;
  if (photo) {
    photoCode = PHOTO_MIME_TO_CODE[photo.mimeType] || 2;
  }

  let outerFlags = 0;
  if (compressed) outerFlags |= OUTER_COMPRESSED;
  if (photo) outerFlags |= OUTER_HAS_PHOTO;

  const plainSize = 1 + 4 + metaBlock.byteLength + (photo ? 1 + photo.bytes.byteLength : 0);
  const plainBuf = new Uint8Array(plainSize);
  const plainView = new DataView(plainBuf.buffer);
  let off = 0;
  plainBuf[off++] = outerFlags;
  plainView.setUint32(off, metaBlock.byteLength, false);
  off += 4;
  plainBuf.set(metaBlock, off);
  off += metaBlock.byteLength;
  if (photo) {
    plainBuf[off++] = photoCode;
    plainBuf.set(photo.bytes, off);
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt, 'encrypt');

  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: AAD_V2 },
    key,
    plainBuf,
  );
  const ciphertext = new Uint8Array(ciphertextBuffer);

  const combined = new Uint8Array(SALT_BYTES + IV_BYTES + ciphertext.byteLength);
  combined.set(salt, 0);
  combined.set(iv, SALT_BYTES);
  combined.set(ciphertext, SALT_BYTES + IV_BYTES);

  const cipher = `${FORMAT_V2}.${bytesToBase64Url(combined)}`;
  return {
    cipher,
    url: buildOpenUrl(cipher),
    createdAt,
    compressed,
  };
}

/**
 * Extracts a ROSE1./ROSE2. token from either a full open URL, a hash fragment, or raw text.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeCipherInput(raw) {
  if (!raw) return '';
  let text = String(raw).trim();
  const hashIdx = text.indexOf('#');
  if (hashIdx >= 0) {
    text = text.slice(hashIdx + 1);
  }
  try {
    if (text.includes('%')) {
      text = decodeURIComponent(text);
    }
  } catch {
    // Keep raw if malformed percent-encoding
  }
  return text.replace(/\s+/g, '');
}

/**
 * Builds the recipient opening URL with the ciphertext placed safely in the URL fragment.
 * @param {string} cipher
 * @param {string} [baseUrl]
 * @returns {string}
 */
export function buildOpenUrl(cipher, baseUrl = DECRYPT_SITE_BASE) {
  return `${baseUrl}#${cipher}`;
}

/**
 * Decrypts a ROSE2. or legacy ROSE1. sealed letter (or full open URL).
 * @param {string} armoredOrUrl
 * @param {string} passphrase
 * @returns {Promise<{
 *   body: string,
 *   sender: string,
 *   createdAt: number | null,
 *   waxColor: string,
 *   paperTheme: string,
 *   photo: { bytes: Uint8Array, mimeType: string } | null,
 *   version: number
 * }>}
 */
export async function openLetter(armoredOrUrl, passphrase) {
  assertCryptoAvailable();
  if (!passphrase) {
    throw new Error('合言葉を入力してください。');
  }

  const compact = normalizeCipherInput(armoredOrUrl);
  let version = 0;
  let encoded = '';
  let aad = null;

  if (compact.startsWith(`${FORMAT_V2}.`)) {
    version = 2;
    encoded = compact.slice(FORMAT_V2.length + 1);
    aad = AAD_V2;
  } else if (compact.startsWith(`${FORMAT_V1}.`)) {
    version = 1;
    encoded = compact.slice(FORMAT_V1.length + 1);
    aad = AAD_V1;
  } else {
    throw new Error('暗号文の形式が正しくありません（ROSE2. または ROSE1. で始まる文章や開封URLを入力してください）。');
  }

  let payload;
  try {
    payload = base64UrlToBytes(encoded);
  } catch {
    throw new Error('暗号文が破損しているため読み込めませんでした。');
  }

  if (payload.byteLength < SALT_BYTES + IV_BYTES + 16) {
    throw new Error('暗号文が不完全です。最後までコピーされているかご確認ください。');
  }

  const salt = payload.subarray(0, SALT_BYTES);
  const iv = payload.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const ciphertext = payload.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveKey(passphrase, salt, 'decrypt');

  let plainBuf;
  try {
    const ab = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      ciphertext,
    );
    plainBuf = new Uint8Array(ab);
  } catch {
    throw new Error('封を開けませんでした。合言葉が違うか、暗号文が変更されています。');
  }

  if (version === 1) {
    return {
      body: decoder.decode(plainBuf),
      sender: '',
      createdAt: null,
      waxColor: 'crimson',
      paperTheme: 'classic',
      photo: null,
      version: 1,
    };
  }

  // Parse ROSE2 binary structure
  if (plainBuf.byteLength < 5) {
    throw new Error('手紙データが破損しています。');
  }
  const view = new DataView(plainBuf.buffer, plainBuf.byteOffset, plainBuf.byteLength);
  const outerFlags = plainBuf[0];
  const metaLen = view.getUint32(1, false);
  if (5 + metaLen > plainBuf.byteLength) {
    throw new Error('手紙データが破損しています。');
  }

  let metaBytes = plainBuf.subarray(5, 5 + metaLen);
  if (outerFlags & OUTER_COMPRESSED) {
    metaBytes = await decompressBytes(metaBytes);
  }

  const parsed = decodeInnerMetaAndBody(metaBytes);
  let photo = null;
  if (outerFlags & OUTER_HAS_PHOTO) {
    const photoOff = 5 + metaLen;
    if (photoOff + 1 < plainBuf.byteLength) {
      const mimeCode = plainBuf[photoOff];
      const mimeType = PHOTO_CODE_TO_MIME[mimeCode] || 'image/jpeg';
      // Copy slice into clean detached buffer for Blob creation
      const bytes = plainBuf.slice(photoOff + 1);
      if (bytes.byteLength > 0) {
        photo = { bytes, mimeType };
      }
    }
  }

  return {
    ...parsed,
    photo,
    version: 2,
  };
}
