import { sealMessage } from './crypto.js';

const STORAGE_PASSPHRASE = 'secret-letter:passphrase';
const STORAGE_SOUND = 'secret-letter:sound-enabled';

// Timing constants matched strictly to CSS keyframes & assets/audio/seal-sequence.mp3 (2.85s)
const TIMING = {
  INSERT_AT: 620,    // 0.62s — letter fold finishes, slides down into white envelope
  CLOSE_AT: 1220,    // 1.22s — top pointed flap folds closed
  STAMP_AT: 1760,    // 1.76s — melted wax pool + brass stamp drops (impact ~2.05s, release ~2.45s)
  SEALED_AT: 2740,   // 2.74s — brass stamp lifts away, glint sweeps, result panel appears
  REDUCED_SEALED_AT: 320,
};

// Elements
const soundToggle = document.getElementById('sound-toggle');

const letterStage = document.getElementById('letter-stage');
const sealForm = document.getElementById('seal-form');
const passphraseInput = document.getElementById('passphrase');
const togglePassphraseBtn = document.getElementById('toggle-passphrase');
const clearPassphraseBtn = document.getElementById('clear-passphrase-btn');
const savedBadge = document.getElementById('saved-badge');
const letterBodyInput = document.getElementById('letter-body');
const charCount = document.getElementById('char-count');
const sealBtn = document.getElementById('seal-btn');

const foldPassphrasePreview = document.getElementById('fold-passphrase-preview');
const foldBodyTop = document.getElementById('fold-body-top');
const foldBodyBot = document.getElementById('fold-body-bot');

const sealedResult = document.getElementById('sealed-result');
const sealStatus = document.getElementById('seal-status');
const cipherOutput = document.getElementById('cipher-output');
const copyBtn = document.getElementById('copy-btn');
const rewriteBtn = document.getElementById('rewrite-btn');

const audioSealFull = document.getElementById('audio-seal-full');
const audioSealShort = document.getElementById('audio-seal-short');
const srAnnouncer = document.getElementById('sr-announcer');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let activeTimers = [];
let isSealing = false;
let soundEnabled = true;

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
  } catch {
    // Ignore storage errors (private mode / quota restrictions)
  }
}

// =========================================================
// Sound controls
// =========================================================
function updateSoundUI() {
  soundToggle.setAttribute('aria-pressed', String(soundEnabled));
  soundToggle.setAttribute(
    'aria-label',
    soundEnabled ? '効果音をオフにする' : '効果音をオンにする',
  );
}

function initSound() {
  const saved = storageGet(STORAGE_SOUND);
  soundEnabled = saved !== '0';
  updateSoundUI();
  soundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    storageSet(STORAGE_SOUND, soundEnabled ? '1' : '0');
    updateSoundUI();
  });
}

function playAudio(audioEl) {
  if (!soundEnabled || !audioEl) return;
  try {
    audioEl.currentTime = 0;
    const p = audioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Autoplay or codec restriction — keep visual flow uninterrupted.
      });
    }
  } catch {
    // Ignore playback errors in restricted environments.
  }
}

function stopSealAudio() {
  for (const el of [audioSealFull, audioSealShort]) {
    if (!el) continue;
    try {
      el.pause();
      el.currentTime = 0;
    } catch {
      // Ignore
    }
  }
}

// =========================================================
// Passphrase persistence (saved on device, auto-loaded on visit)
// =========================================================
function syncSavedPassphraseUI() {
  const hasValue = passphraseInput.value.length > 0;
  savedBadge.hidden = !hasValue;
  clearPassphraseBtn.hidden = !hasValue;
}

function persistPassphrase(value) {
  if (value.length > 0) {
    storageSet(STORAGE_PASSPHRASE, value);
  } else {
    storageRemove(STORAGE_PASSPHRASE);
  }
  syncSavedPassphraseUI();
}

function initPassphrase() {
  const stored = storageGet(STORAGE_PASSPHRASE);
  if (stored !== null && stored.length > 0) {
    passphraseInput.value = stored;
  }
  syncSavedPassphraseUI();

  passphraseInput.addEventListener('input', () => {
    persistPassphrase(passphraseInput.value);
  });

  clearPassphraseBtn.addEventListener('click', () => {
    passphraseInput.value = '';
    storageRemove(STORAGE_PASSPHRASE);
    syncSavedPassphraseUI();
    syncAria(passphraseInput);
    announce('端末に保存されていた合言葉を消去しました。');
    passphraseInput.focus();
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
// Character counter
// =========================================================
function updateCharCount() {
  const len = [...letterBodyInput.value].length;
  charCount.textContent = `${len}文字`;
}

// =========================================================
// Modern validation & ARIA sync (per Modern Web Guidance)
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
  if (supportsUserInvalid) {
    return el.matches(':user-invalid');
  }
  return el.classList.contains('user-invalid-fallback');
}

function updateFallbackValidity(el) {
  if (supportsUserInvalid || !el.checkValidity) return;
  const valid = el.validity.valid;
  el.classList.toggle('user-invalid-fallback', !valid);
  el.classList.toggle('user-valid-fallback', valid);
}

function syncAria(el, shouldAnnounce = false) {
  if (!el?.matches?.('input, select, textarea')) return;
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
// Clipboard copy helper (Async Clipboard + legacy fallback)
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
    } catch {
      // Fall through to legacyCopy
    }
  }
  return legacyCopy(text);
}

// Single copy button wiring using Invoker Commands + fallback (no double-fire)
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

function initCopyCommand() {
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
// Folding sheet snapshot (mirrors BOTH passphrase & body together)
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
}

// =========================================================
// Seal Choreography
// =========================================================
function clearTimers() {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers = [];
}

function schedule(fn, ms) {
  const id = setTimeout(fn, ms);
  activeTimers.push(id);
}

async function handleSealSubmit(event) {
  event.preventDefault();
  if (isSealing) return;

  trimWhitespaceCustomCheck(passphraseInput, '空白のみの合言葉は使用できません。');
  trimWhitespaceCustomCheck(letterBodyInput, '本文を入力してください。');

  const valid = sealForm.checkValidity();
  if (!valid) {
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
  const body = letterBodyInput.value;
  persistPassphrase(passphrase);

  isSealing = true;
  sealBtn.disabled = true;
  sealedResult.hidden = true;
  sealStatus.textContent = '';
  sealStatus.removeAttribute('data-state');
  clearTimers();

  // Start encrypting immediately while preserving transient user activation for Safari clipboard!
  const cipherPromise = sealMessage(body, passphrase);

  // Attempt ClipboardItem promise write synchronously in click gesture where supported
  let autoCopyPromise = null;
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    try {
      const item = new ClipboardItem({
        'text/plain': cipherPromise.then(
          (text) => new Blob([text], { type: 'text/plain' }),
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

  // Trigger visual & sound choreography only after encryption starts cleanly
  let cipherText;
  const reduced = reducedMotionQuery.matches;
  populateFoldReplica();
  letterStage.dataset.phase = reduced ? 'stamping' : 'folding';
  playAudio(reduced ? audioSealShort : audioSealFull);

  if (!reduced) {
    schedule(() => { letterStage.dataset.phase = 'inserting'; }, TIMING.INSERT_AT);
    schedule(() => { letterStage.dataset.phase = 'closing'; }, TIMING.CLOSE_AT);
    schedule(() => { letterStage.dataset.phase = 'stamping'; }, TIMING.STAMP_AT);
  }

  try {
    cipherText = await cipherPromise;
  } catch (err) {
    clearTimers();
    stopSealAudio();
    letterStage.dataset.phase = 'writing';
    sealBtn.disabled = false;
    isSealing = false;
    sealStatus.textContent = err?.message || '暗号化に失敗しました。';
    sealStatus.dataset.state = 'warn';
    sealedResult.hidden = false;
    announce(sealStatus.textContent);
    return;
  }

  cipherOutput.value = cipherText;

  // Complete auto-copy (if ClipboardItem path wasn't used or failed, try writeText / legacyCopy)
  let copied = false;
  if (autoCopyPromise) {
    copied = await autoCopyPromise;
  }
  if (!copied) {
    copied = await writeClipboardText(cipherText);
  }

  const revealDelay = reduced ? TIMING.REDUCED_SEALED_AT : TIMING.SEALED_AT;
  schedule(() => {
    letterStage.dataset.phase = 'sealed';
    if (copied) {
      sealStatus.textContent = 'バラの封をして、暗号文をクリップボードにコピーしました。';
      sealStatus.dataset.state = 'copied';
    } else {
      sealStatus.textContent = 'バラの封をしました。下の「コピー」ボタンから暗号文をコピーしてください。';
      sealStatus.dataset.state = 'warn';
    }
    sealedResult.hidden = false;
    sealBtn.disabled = false;
    isSealing = false;
    copyBtn.focus({ preventScroll: true });
    announce(sealStatus.textContent);
  }, revealDelay);
}

function resetToWriting() {
  clearTimers();
  stopSealAudio();
  isSealing = false;
  sealBtn.disabled = false;
  sealedResult.hidden = true;
  cipherOutput.value = '';
  copyBtn.removeAttribute('data-copied');
  copyBtn.removeAttribute('data-failed');

  // Preserve saved passphrase across native form.reset() (which clears :user-invalid cleanly)
  const savedPass = passphraseInput.value;
  sealForm.reset();
  passphraseInput.value = savedPass;
  syncSavedPassphraseUI();
  updateCharCount();

  letterStage.dataset.phase = 'writing';
  letterBodyInput.setCustomValidity('');
  letterBodyInput.classList.remove('user-invalid-fallback', 'user-valid-fallback');
  dirtyState.delete(letterBodyInput);
  syncAria(letterBodyInput);
  letterBodyInput.focus();
}

// Keyboard convenience: Ctrl/Cmd+Enter inside letter body submits (IME-safe)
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
initPassphrase();
updateCharCount();
initValidation();
initCopyCommand();
initKeyboardShortcuts();

letterBodyInput.addEventListener('input', updateCharCount);
sealForm.addEventListener('submit', handleSealSubmit);
rewriteBtn.addEventListener('click', resetToWriting);
