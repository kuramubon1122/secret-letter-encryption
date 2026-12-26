/**
 * Client-side authenticated letter encryption using Web Crypto API.
 * Format: ROSE1.<base64url(salt[16] || iv[12] || ciphertext+tag)>
 * Cipher: PBKDF2-HMAC-SHA256 (210,000 iterations) -> AES-256-GCM (AAD: "ROSE1")
 */

const FORMAT_PREFIX = 'ROSE1';
const PBKDF2_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const AAD = encoder.encode(FORMAT_PREFIX);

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

/**
 * Encrypts plaintext with passphrase and returns a copyable armored string.
 * @param {string} plaintext
 * @param {string} passphrase
 * @returns {Promise<string>}
 */
export async function sealMessage(plaintext, passphrase) {
  assertCryptoAvailable();
  if (!passphrase) {
    throw new Error('合言葉を入力してください。');
  }
  if (!plaintext) {
    throw new Error('本文を入力してください。');
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt, 'encrypt');

  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: AAD },
    key,
    encoder.encode(plaintext),
  );
  const ciphertext = new Uint8Array(ciphertextBuffer);

  const combined = new Uint8Array(SALT_BYTES + IV_BYTES + ciphertext.length);
  combined.set(salt, 0);
  combined.set(iv, SALT_BYTES);
  combined.set(ciphertext, SALT_BYTES + IV_BYTES);

  return `${FORMAT_PREFIX}.${bytesToBase64Url(combined)}`;
}

/**
 * Decrypts a sealed message string using the passphrase.
 * @param {string} armored
 * @param {string} passphrase
 * @returns {Promise<string>}
 */
export async function openMessage(armored, passphrase) {
  assertCryptoAvailable();
  if (!passphrase) {
    throw new Error('合言葉を入力してください。');
  }

  // Allow whitespace/line breaks inserted by chat apps when pasting.
  const compact = armored.replace(/\s+/g, '');
  const prefix = `${FORMAT_PREFIX}.`;
  if (!compact.startsWith(prefix)) {
    throw new Error('暗号文の形式が正しくありません（ROSE1. で始まる文章を貼り付けてください）。');
  }

  let payload;
  try {
    payload = base64UrlToBytes(compact.slice(prefix.length));
  } catch {
    throw new Error('暗号文が破損しているため読み込めませんでした。');
  }

  // Minimum payload length: 16B salt + 12B iv + 16B GCM auth tag
  if (payload.length < SALT_BYTES + IV_BYTES + 16) {
    throw new Error('暗号文が不完全です。最後までコピーされているかご確認ください。');
  }

  const salt = payload.subarray(0, SALT_BYTES);
  const iv = payload.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES);
  const ciphertext = payload.subarray(SALT_BYTES + IV_BYTES);
  const key = await deriveKey(passphrase, salt, 'decrypt');

  try {
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: AAD },
      key,
      ciphertext,
    );
    return decoder.decode(plainBuffer);
  } catch {
    throw new Error('封を開けませんでした。合言葉が違うか、暗号文が変更されています。');
  }
}
