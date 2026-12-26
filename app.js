import { sealLetter, WAX_COLORS, PAPER_THEMES } from './crypto.js';

const STORAGE_PASSPHRASE = 'secret-letter:passphrase';
const STORAGE_SENDER = 'secret-letter:sender';
const STORAGE_WAX = 'secret-letter:wax-color';
const STORAGE_THEME = 'secret-letter:paper-theme';
const STORAGE_SOUND = 'secret-letter:sound-enabled';
const STORAGE_PEN_SOUND = 'secret-letter:pen-sound-enabled';

// High-res compact WebP target (uploaded encrypted via ROSE3 so URL stays ~52 chars!)
const PHOTO_TARGET_BYTES = 45_000;
const PHOTO_MAX_BYTES = 56_000;

// Timing matched to CSS keyframes & assets/audio/seal-sequence.mp3 (2.85s)
const TIMING = {
  INSERT_AT: 620,
  CLOSE_AT: 1220,
  STAMP_AT: 1760,
  SEALED_AT: 2740,
  REDUCED_SEALED_AT: 320,
};

// Elements
const soundToggle = document.getElementById('sound-toggle');
const penSoundToggle = document.getElementById('pen-sound-toggle');
const styleBar = document.getElementById('style-bar');

const letterStage = document.getElementById('letter-stage');
const sealForm = document.getElementById('seal-form');
const passphraseInput = document.getElementById('passphrase');
const togglePassphraseBtn = document.getElementById('toggle-passphrase');
const clearPassphraseBtn = document.getElementById('clear-passphrase-btn');
const savedBadge = document.getElementById('saved-badge');

const senderInput = document.getElementById('sender');
const senderSavedBadge = document.getElementById('sender-saved-badge');
const clearSenderBtn = document.getElementById('clear-sender-btn');

const letterBodyInput = document.getElementById('letter-body');
const charCount = document.getElementById('char-count');
const sealBtn = document.getElementById('seal-btn');
const waxSealImg = document.getElementById('wax-seal-img');

const photoInput = document.getElementById('photo-input');
const photoPreviewChip = document.getElementById('photo-preview-chip');
const photoThumb = document.getElementById('photo-thumb');
const photoMetaSize = document.getElementById('photo-meta-size');
const removePhotoBtn = document.getElementById('remove-photo-btn');
const photoError = document.getElementById('photo-error');

const foldPassphrasePreview = document.getElementById('fold-passphrase-preview');
const foldBodyTop = document.getElementById('fold-body-top');
const foldBodyBot = document.getElementById('fold-body-bot');
const foldSenderPreview = document.getElementById('fold-sender-preview');
const foldPhotoBadge = document.getElementById('fold-photo-badge');

const sealedResult = document.getElementById('sealed-result');
const sealStatus = document.getElementById('seal-status');
const sealMetaSummary = document.getElementById('seal-meta-summary');
const urlOutput = document.getElementById('url-output');
const cipherOutput = document.getElementById('cipher-output');
const cipherLengthTag = document.getElementById('cipher-length-tag');
const copyUrlBtn = document.getElementById('copy-url-btn');
const copyCipherBtn = document.getElementById('copy-cipher-btn');
const rewriteBtn = document.getElementById('rewrite-btn');

const audioSealFull = document.getElementById('audio-seal-full');
const audioSealShort = document.getElementById('audio-seal-short');
const penAudios = [
  document.getElementById('audio-pen-1'),
  document.getElementById('audio-pen-2'),
  document.getElementById('audio-pen-3'),
].filter(Boolean);
const srAnnouncer = document.getElementById('sr-announcer');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let activeTimers = [];
let isSealing = false;
let soundEnabled = true;
let penSoundEnabled = false;
let selectedWax = 'crimson';
let selectedTheme = 'classic';
let attachedPhoto = null; // { bytes: Uint8Array, mimeType: string, previewUrl: string }
let lastPenAt = 0;
let penIdx = 0;

// =========================================================
// Safe localStorage helpers
// =========================================================
function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

// =========================================================
// Sound controls (Seal SFX ON by default; Fountain Pen SFX OFF by default)
// =========================================================
function updateSoundUI() {
  soundToggle.setAttribute('aria-pressed', String(soundEnabled));
  soundToggle.setAttribute(
    'aria-label',
    soundEnabled ? '効果音をオフにする' : '効果音をオンにする',
  );
  penSoundToggle.setAttribute('aria-pressed', String(penSoundEnabled));
  penSoundToggle.setAttribute(
    'aria-label',
    penSoundEnabled ? '筆記音をオフにする' : '筆記音をオンにする',
  );
}

function initSound() {
  soundEnabled = storageGet(STORAGE_SOUND) !== '0';
  penSoundEnabled = storageGet(STORAGE_PEN_SOUND) === '1';
  updateSoundUI();

  soundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    storageSet(STORAGE_SOUND, soundEnabled ? '1' : '0');
    updateSoundUI();
  });

  penSoundToggle.addEventListener('click', () => {
    penSoundEnabled = !penSoundEnabled;
    storageSet(STORAGE_PEN_SOUND, penSoundEnabled ? '1' : '0');
    updateSoundUI();
    if (penSoundEnabled) playPenStroke();
  });
}

function playAudio(audioEl) {
  if (!soundEnabled || !audioEl) return;
  try {
    audioEl.currentTime = 0;
    const p = audioEl.play();
    if (p?.catch) p.catch(() => {});
  } catch {}
}

function stopSealAudio() {
  for (const el of [audioSealFull, audioSealShort]) {
    if (!el) continue;
    try {
      el.pause();
      el.currentTime = 0;
    } catch {}
  }
}

function playPenStroke() {
  if (!penSoundEnabled || penAudios.length === 0) return;
  const now = performance.now();
  if (now - lastPenAt < 115) return;
  lastPenAt = now;
  const el = penAudios[penIdx % penAudios.length];
  penIdx = (penIdx + 1) % penAudios.length;
  try {
    el.volume = 0.55;
    el.currentTime = 0;
    const p = el.play();
    if (p?.catch) p.catch(() => {});
  } catch {}
}

// =========================================================
// Wax Color & Stationery Theme Selection
// =========================================================
function applyWaxColor(id) {
  const found = WAX_COLORS.find((c) => c.id === id) || WAX_COLORS[0];
  selectedWax = found.id;
  document.body.dataset.wax = found.id;
  waxSealImg.src = found.image;
  const radio = document.getElementById(`wax-${found.id}`);
  if (radio) radio.checked = true;
  storageSet(STORAGE_WAX, found.id);
}

function applyPaperTheme(id) {
  const found = PAPER_THEMES.find((t) => t.id === id) || PAPER_THEMES[0];
  selectedTheme = found.id;
  document.body.dataset.theme = found.id;
  const radio = document.getElementById(`theme-${found.id}`);
  if (radio) radio.checked = true;
  storageSet(STORAGE_THEME, found.id);
}

function initStyleControls() {
  applyWaxColor(storageGet(STORAGE_WAX) || 'crimson');
  applyPaperTheme(storageGet(STORAGE_THEME) || 'classic');

  document.querySelectorAll('input[name="waxColor"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) applyWaxColor(input.value);
    });
  });

  document.querySelectorAll('input[name="paperTheme"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) applyPaperTheme(input.value);
    });
  });
}

// =========================================================
// Passphrase & Sender persistence (saved on device, auto-loaded)
// =========================================================
function syncSavedPassphraseUI() {
  const hasValue = passphraseInput.value.length > 0;
  savedBadge.hidden = !hasValue;
  clearPassphraseBtn.hidden = !hasValue;
}

function syncSavedSenderUI() {
  const hasValue = senderInput.value.trim().length > 0;
  senderSavedBadge.hidden = !hasValue;
  clearSenderBtn.hidden = !hasValue;
}

function persistPassphrase(value) {
  if (value.length > 0) storageSet(STORAGE_PASSPHRASE, value);
  else storageRemove(STORAGE_PASSPHRASE);
  syncSavedPassphraseUI();
}

function persistSender(value) {
  if (value.trim().length > 0) storageSet(STORAGE_SENDER, value);
  else storageRemove(STORAGE_SENDER);
  syncSavedSenderUI();
}

function initPersistedInputs() {
  const storedPass = storageGet(STORAGE_PASSPHRASE);
  if (storedPass) passphraseInput.value = storedPass;
  syncSavedPassphraseUI();

  const storedSender = storageGet(STORAGE_SENDER);
  if (storedSender) senderInput.value = storedSender;
  syncSavedSenderUI();

  passphraseInput.addEventListener('input', () => {
    persistPassphrase(passphraseInput.value);
  });

  senderInput.addEventListener('input', () => {
    persistSender(senderInput.value);
  });

  clearPassphraseBtn.addEventListener('click', () => {
    passphraseInput.value = '';
    storageRemove(STORAGE_PASSPHRASE);
    syncSavedPassphraseUI();
    syncAria(passphraseInput);
    announce('端末に保存されていた合言葉を消去しました。');
    passphraseInput.focus();
  });

  clearSenderBtn.addEventListener('click', () => {
    senderInput.value = '';
    storageRemove(STORAGE_SENDER);
    syncSavedSenderUI();
    announce('端末に保存されていた差出人を消去しました。');
    senderInput.focus();
  });

  togglePassphraseBtn.addEventListener('click', () => {
    const show = passphraseInput.type === 'password';
    passphraseInput.type = show ? 'text' : 'password';
    togglePassphraseBtn.setAttribute('aria-pressed', String(show));
    togglePassphraseBtn.setAttribute(
      'aria-label',
      show ? '合言葉を隠す' : '合言葉を表示する',
    );
  });
}

// =========================================================
// Adaptive Photo Compression (WebP preferred, EXIF stripped, compact URL)
// =========================================================
let cachedWebpSupport;
function supportsWebpEncode() {
  if (cachedWebpSupport !== undefined) return cachedWebpSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    cachedWebpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('画像の変換に失敗しました。'))),
      mime,
      quality,
    );
  });
}

async function decodeImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Fall back to <img> decoding
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('画像を読み込めませんでした。'));
      el.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function optimizePhotoForUrl(file) {
  const source = await decodeImageFile(file);
  const srcW = source.width || source.naturalWidth;
  const srcH = source.height || source.naturalHeight;
  if (!srcW || !srcH) throw new Error('画像のサイズを読み取れませんでした。');

  const mime = supportsWebpEncode() ? 'image/webp' : 'image/jpeg';
  const attempts = [
    { maxSide: 960, quality: 0.78 },
    { maxSide: 840, quality: 0.72 },
    { maxSide: 720, quality: 0.64 },
    { maxSide: 600, quality: 0.56 },
    { maxSide: 480, quality: 0.48 },
    { maxSide: 360, quality: 0.40 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let bestBlob = null;

  try {
    for (const { maxSide, quality } of attempts) {
      const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
      canvas.width = Math.max(1, Math.round(srcW * scale));
      canvas.height = Math.max(1, Math.round(srcH * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

      const blob = await canvasToBlob(canvas, mime, quality);
      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob;
      }
      if (blob.size <= PHOTO_TARGET_BYTES) {
        break;
      }
    }
  } finally {
    source.close?.();
  }

  if (!bestBlob || bestBlob.size > PHOTO_MAX_BYTES) {
    throw new Error('写真のサイズが大きすぎます。別の写真でお試しください。');
  }

  const bytes = new Uint8Array(await bestBlob.arrayBuffer());
  const previewUrl = URL.createObjectURL(bestBlob);
  return { bytes, mimeType: bestBlob.type || mime, previewUrl };
}

function clearAttachedPhoto() {
  if (attachedPhoto?.previewUrl) {
    URL.revokeObjectURL(attachedPhoto.previewUrl);
  }
  attachedPhoto = null;
  photoInput.value = '';
  photoThumb.removeAttribute('src');
  photoMetaSize.textContent = '';
  photoPreviewChip.hidden = true;
  photoError.hidden = true;
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function initPhotoPicker() {
  photoInput.addEventListener('change', async () => {
    photoError.hidden = true;
    const file = photoInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      photoError.textContent = '画像ファイルを選択してください。';
      photoError.hidden = false;
      photoInput.value = '';
      return;
    }

    try {
      if (attachedPhoto?.previewUrl) URL.revokeObjectURL(attachedPhoto.previewUrl);
      const opt = await optimizePhotoForUrl(file);
      attachedPhoto = opt;
      photoThumb.src = opt.previewUrl;
      const fmtLabel = opt.mimeType === 'image/webp' ? 'WebP' : 'JPEG';
      photoMetaSize.textContent = `約 ${formatKb(opt.bytes.byteLength)}（${fmtLabel}・短縮URLで送信）`;
      photoPreviewChip.hidden = false;
      announce(`写真を同封しました（約 ${formatKb(opt.bytes.byteLength)}）。`);
    } catch (err) {
      clearAttachedPhoto();
      photoError.textContent = err?.message || '写真を読み込めませんでした。';
      photoError.hidden = false;
    }
  });

  removePhotoBtn.addEventListener('click', () => {
    clearAttachedPhoto();
    announce('同封写真を外しました。');
  });
}

// =========================================================
// Character counter + Optional Fountain Pen typing sound
// =========================================================
function updateCharCount() {
  const len = [...letterBodyInput.value].length;
  charCount.textContent = `${len}文字`;
}

function initWritingSound() {
  letterBodyInput.addEventListener('input', (event) => {
    updateCharCount();
    const t = event.inputType || '';
    if (t.startsWith('insert') || t === 'insertCompositionText') {
      playPenStroke();
    }
  });
}

// =========================================================
// Validation & ARIA sync (Modern Web Guidance)
// =========================================================
const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
const dirtyState = new WeakMap();
const flaggedFields = new WeakSet();
const announcedFields = new WeakSet();
let announceTimer;
let announcedField;
let lastSpoken = '';

function announce(message) {
  clearTimeout(announceTimer);
  srAnnouncer.textContent = '';
  let text = message;
  if (text === lastSpoken) text += '\u00A0';
  lastSpoken = text;
  requestAnimationFrame(() => {
    srAnnouncer.textContent = text;
  });
}

function linkError(el, shown) {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
}

function spokenText(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
    n.replaceWith(`${n.getAttribute('aria-label')}: `);
  });
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

function announceFieldError(el) {
  const errorEl = document.getElementById(el.dataset.error);
  if (!errorEl) return;
  const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : '';
  clearTimeout(announceTimer);
  srAnnouncer.textContent = '';
  announcedField = el;
  announceTimer = setTimeout(() => {
    srAnnouncer.textContent = label + spokenText(errorEl);
  }, 500);
}

function isFieldUserInvalid(el) {
  return supportsUserInvalid
    ? el.matches(':user-invalid')
    : el.classList.contains('user-invalid-fallback');
}

function updateFallbackValidity(el) {
  if (supportsUserInvalid || !el.checkValidity) return;
  const valid = el.validity.valid;
  el.classList.toggle('user-invalid-fallback', !valid);
  el.classList.toggle('user-valid-fallback', valid);
}

function syncAria(el, shouldAnnounce = false) {
  if (!el?.matches?.('input, textarea')) return;
  const invalid = isFieldUserInvalid(el);
  if (invalid) {
    if (shouldAnnounce && !announcedFields.has(el)) {
      announceFieldError(el);
      announcedFields.add(el);
    }
    el.setAttribute('aria-invalid', 'true');
    linkError(el, true);
    flaggedFields.add(el);
  } else if (flaggedFields.has(el) || el.getAttribute('aria-invalid') !== 'true') {
    el.setAttribute('aria-invalid', 'false');
    linkError(el, false);
    flaggedFields.delete(el);
    announcedFields.delete(el);
    if (announcedField === el) {
      clearTimeout(announceTimer);
      srAnnouncer.textContent = '';
    }
  }
}

function trimWhitespaceCustomCheck(inputEl, message) {
  if (inputEl.value.length > 0 && inputEl.value.trim().length === 0) {
    inputEl.setCustomValidity(message);
  } else {
    inputEl.setCustomValidity('');
  }
}

function initValidation() {
  document.querySelectorAll('input[required], textarea[required]').forEach((el) => {
    syncAria(el);
  });

  document.addEventListener('blur', (e) => {
    const el = e.target;
    if (!el.matches?.('input[required], textarea[required]')) return;
    if (!supportsUserInvalid) {
      const state = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      state.hasBlurred = true;
      dirtyState.set(el, state);
      if (state.hasInteracted) updateFallbackValidity(el);
    }
    syncAria(el, true);
  }, true);

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.matches?.('input[required], textarea[required]')) return;
    if (el === passphraseInput) {
      trimWhitespaceCustomCheck(el, '空白のみの合言葉は使用できません。');
    } else if (el === letterBodyInput) {
      trimWhitespaceCustomCheck(el, '本文を入力してください。');
    }
    if (!supportsUserInvalid) {
      const state = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      state.hasInteracted = true;
      dirtyState.set(el, state);
      if (state.hasBlurred) updateFallbackValidity(el);
    }
    if (el.hasAttribute('aria-invalid')) syncAria(el);
  });

  document.addEventListener('invalid', (e) => {
    const el = e.target;
    if (!supportsUserInvalid) {
      dirtyState.set(el, { hasInteracted: true, hasBlurred: true });
      updateFallbackValidity(el);
    }
    announcedFields.add(el);
    syncAria(el);
  }, true);

  document.addEventListener('reset', (e) => {
    setTimeout(() => {
      for (const el of e.target.elements) {
        dirtyState.delete(el);
        el.classList?.remove('user-invalid-fallback', 'user-valid-fallback');
        if (el.matches?.('input, textarea')) {
          el.setCustomValidity('');
          syncAria(el);
        }
      }
    });
  }, true);
}

// =========================================================
// Clipboard Copy Helpers (Invoker Commands + Fallback)
// =========================================================
function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

async function writeClipboardText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  return legacyCopy(text);
}

const tipTimers = new WeakMap();
let lastTipMessage = '';

function reportCopy(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(tipTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let message = ok ? 'コピーしました' : 'コピーできませんでした';
  if (message === lastTipMessage) message += '\u00A0';
  lastTipMessage = message;
  tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => {
    tip.textContent = message;
  });
  tipTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      tip.textContent = '';
    }, 2200),
  );
}

async function copyFromTarget(button, target) {
  const text = target.matches('input, textarea')
    ? target.value
    : target.innerText.trim();
  if (!text) return;
  const ok = await writeClipboardText(text);
  reportCopy(button, ok);
}

function initCopyCommands() {
  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command === '--copy') {
          copyFromTarget(event.source, event.target);
        }
      },
      true,
    );
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command="--copy"]');
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor'));
      if (target) copyFromTarget(button, target);
    });
  }
}

// =========================================================
// Folding sheet snapshot
// =========================================================
function populateFoldReplica() {
  const pass = passphraseInput.value;
  const masked = passphraseInput.type === 'password';
  foldPassphrasePreview.textContent = masked
    ? '●'.repeat(Math.min(Math.max([...pass].length, 4), 14))
    : pass;

  const lines = letterBodyInput.value.split('\n');
  const firstHalf = lines.slice(0, 2).join('\n').slice(0, 72);
  const rest = lines.slice(2).join('\n').slice(0, 64)
    || (lines.join('').length > 36 ? letterBodyInput.value.slice(36, 92) : '');

  foldBodyTop.textContent = firstHalf || letterBodyInput.value.slice(0, 60);
  foldBodyBot.textContent = rest;

  const sender = senderInput.value.trim();
  foldSenderPreview.textContent = sender ? `${sender} より・封` : '封';
  foldPhotoBadge.hidden = !attachedPhoto;
}

function formatJapaneseDateTime(ms) {
  try {
    return new Intl.DateTimeFormat('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString('ja-JP');
  }
}

// =========================================================
// Seal Choreography
// =========================================================
function clearTimers() {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers = [];
}

function schedule(fn, ms) {
  activeTimers.push(setTimeout(fn, ms));
}

async function handleSealSubmit(event) {
  event.preventDefault();
  if (isSealing) return;

  trimWhitespaceCustomCheck(passphraseInput, '空白のみの合言葉は使用できません。');
  trimWhitespaceCustomCheck(letterBodyInput, '本文を入力してください。');

  if (!sealForm.checkValidity()) {
    const firstInvalid = sealForm.querySelector(':invalid');
    if (firstInvalid) {
      if (!supportsUserInvalid) {
        dirtyState.set(firstInvalid, { hasInteracted: true, hasBlurred: true });
        updateFallbackValidity(firstInvalid);
      }
      syncAria(firstInvalid);
      firstInvalid.focus();
    }
    return;
  }

  const passphrase = passphraseInput.value;
  const sender = senderInput.value.trim();
  const body = letterBodyInput.value;
  persistPassphrase(passphrase);
  persistSender(senderInput.value);

  isSealing = true;
  sealBtn.disabled = true;
  sealedResult.hidden = true;
  sealStatus.textContent = '';
  sealStatus.removeAttribute('data-state');
  styleBar.dataset.locked = 'true';
  clearTimers();

  const sealPromise = sealLetter(
    {
      body,
      sender,
      createdAt: Date.now(),
      waxColor: selectedWax,
      paperTheme: selectedTheme,
      photo: attachedPhoto
        ? { bytes: attachedPhoto.bytes, mimeType: attachedPhoto.mimeType }
        : null,
    },
    passphrase,
  );

  // Auto-copy the OPEN URL (not raw ciphertext) synchronously where ClipboardItem is supported
  let autoCopyPromise = null;
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    try {
      const item = new ClipboardItem({
        'text/plain': sealPromise.then(
          (res) => new Blob([res.url], { type: 'text/plain' }),
        ),
      });
      autoCopyPromise = navigator.clipboard
        .write([item])
        .then(() => true)
        .catch(() => false);
    } catch {
      autoCopyPromise = null;
    }
  }

  const reduced = reducedMotionQuery.matches;
  const animStartAt = performance.now();
  populateFoldReplica();
  letterStage.dataset.phase = reduced ? 'stamping' : 'folding';
  playAudio(reduced ? audioSealShort : audioSealFull);

  if (!reduced) {
    schedule(() => { letterStage.dataset.phase = 'inserting'; }, TIMING.INSERT_AT);
    schedule(() => { letterStage.dataset.phase = 'closing'; }, TIMING.CLOSE_AT);
    schedule(() => {
      letterStage.dataset.phase = 'stamping';
      if (navigator.vibrate) {
        setTimeout(() => navigator.vibrate?.(18), 260);
      }
    }, TIMING.STAMP_AT);
  }

  let result;
  try {
    result = await sealPromise;
  } catch (err) {
    clearTimers();
    stopSealAudio();
    letterStage.dataset.phase = 'writing';
    styleBar.dataset.locked = 'false';
    sealBtn.disabled = false;
    isSealing = false;
    sealStatus.textContent = err?.message || '暗号化に失敗しました。';
    sealStatus.dataset.state = 'warn';
    sealedResult.hidden = false;
    announce(sealStatus.textContent);
    return;
  }

  urlOutput.value = result.url;
  cipherOutput.value = result.cipher;
  if (result.shortened) {
    cipherLengthTag.textContent = `${result.cipher.length}文字（短縮ID・${result.retentionLabel}）`;
  } else {
    cipherLengthTag.textContent = `${result.cipher.length.toLocaleString('ja-JP')}文字${result.compressed ? '（圧縮済み）' : ''}`;
  }

  const metaParts = [`封緘日時：${formatJapaneseDateTime(result.createdAt)}`];
  if (sender) metaParts.push(`差出人：${sender}`);
  if (attachedPhoto) metaParts.push('写真同封あり');
  if (result.shortened) {
    metaParts.push(`${result.retentionLabel}でURL短縮済み（暗号化データのみ保管）`);
  } else if (result.cloudFallback) {
    metaParts.push('一時保管へ接続できなかったため完全版URLで作成');
  }
  sealMetaSummary.textContent = metaParts.join(' ／ ');

  let copied = false;
  if (autoCopyPromise) copied = await autoCopyPromise;
  if (!copied) copied = await writeClipboardText(result.url);

  const targetDelay = reduced ? TIMING.REDUCED_SEALED_AT : TIMING.SEALED_AT;
  const remainingDelay = Math.max(0, Math.round(targetDelay - (performance.now() - animStartAt)));
  schedule(() => {
    letterStage.dataset.phase = 'sealed';
    if (copied) {
      sealStatus.textContent = result.shortened
        ? `バラの封をして、短縮リンク（${result.url.length}文字）をコピーしました。`
        : 'バラの封をして、開封リンクをコピーしました。';
      sealStatus.dataset.state = 'copied';
    } else {
      sealStatus.textContent = 'バラの封をしました。下のボタンからコピーしてください。';
      sealStatus.dataset.state = 'warn';
    }
    sealedResult.hidden = false;
    sealBtn.disabled = false;
    isSealing = false;
    copyUrlBtn.focus({ preventScroll: true });
    announce(sealStatus.textContent);
  }, remainingDelay);
}

function resetToWriting() {
  clearTimers();
  stopSealAudio();
  isSealing = false;
  sealBtn.disabled = false;
  sealedResult.hidden = true;
  urlOutput.value = '';
  cipherOutput.value = '';
  sealMetaSummary.textContent = '';
  copyUrlBtn.removeAttribute('data-copied');
  copyUrlBtn.removeAttribute('data-failed');
  copyCipherBtn.removeAttribute('data-copied');
  copyCipherBtn.removeAttribute('data-failed');
  clearAttachedPhoto();

  // Preserve saved passphrase & sender across native form.reset() (clears :user-invalid)
  const savedPass = passphraseInput.value;
  const savedSender = senderInput.value;
  sealForm.reset();
  passphraseInput.value = savedPass;
  senderInput.value = savedSender;
  syncSavedPassphraseUI();
  syncSavedSenderUI();
  updateCharCount();

  styleBar.dataset.locked = 'false';
  letterStage.dataset.phase = 'writing';
  letterBodyInput.setCustomValidity('');
  letterBodyInput.classList.remove('user-invalid-fallback', 'user-valid-fallback');
  dirtyState.delete(letterBodyInput);
  syncAria(letterBodyInput);
  letterBodyInput.focus();
}

function initKeyboardShortcuts() {
  letterBodyInput.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      sealForm.requestSubmit(sealBtn);
    }
  });
}

// =========================================================
// Init
// =========================================================
initSound();
initStyleControls();
initPersistedInputs();
initPhotoPicker();
initWritingSound();
updateCharCount();
initValidation();
initCopyCommands();
initKeyboardShortcuts();

sealForm.addEventListener('submit', handleSealSubmit);
rewriteBtn.addEventListener('click', resetToWriting);
