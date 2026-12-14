// Kripto chat end-to-end (docs/RENCANA-E2EE-CHAT.md). Hanya Web Crypto, tanpa library.
// Modul murni: tidak menyentuh DOM, storage, atau jaringan, sehingga bisa dites di Node
// (server/modules/social/chatCrypto.test.js) dengan crypto.subtle yang sama.
//
// Format byte: base64 standar dengan padding. Kunci publik SPKI DER (P-256), private key PKCS8 DER.

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 600000;
const ECDH_PARAMS = { name: 'ECDH', namedCurve: 'P-256' };
const DM_HKDF_SALT = encoder.encode('pair_key');
const DM_HKDF_INFO = encoder.encode('playgo-dm-v1');

// Password salah atau blob rusak: AES-GCM gagal memverifikasi tag.
export class WrongPasswordError extends Error {
  constructor(message = 'Password salah atau kunci chat rusak.') {
    super(message);
    this.name = 'WrongPasswordError';
  }
}

export function randomBytes(length) {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function toBase64(bytes) {
  let binary = '';
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

// ==========================================
// PASANGAN KUNCI USER (ECDH P-256)
// ==========================================

export async function generateKeyPair() {
  // extractable true: private key perlu diekspor (PKCS8) untuk dibungkus dengan password
  return subtle.generateKey(ECDH_PARAMS, true, ['deriveBits']);
}

export async function exportPublicKeyBase64(publicKey) {
  return toBase64(new Uint8Array(await subtle.exportKey('spki', publicKey)));
}

export async function exportPrivateKeyPkcs8(privateKey) {
  return new Uint8Array(await subtle.exportKey('pkcs8', privateKey));
}

export function importPublicKey(spkiBase64) {
  return subtle.importKey('spki', fromBase64(spkiBase64), ECDH_PARAMS, true, []);
}

// Private key yang disimpan di browser tidak bisa diekspor lagi (extractable false).
export function importPrivateKey(pkcs8Bytes, { extractable = false } = {}) {
  return subtle.importKey('pkcs8', pkcs8Bytes, ECDH_PARAMS, extractable, ['deriveBits']);
}

// ==========================================
// PEMBUNGKUS PRIVATE KEY (mode password)
// ==========================================

async function deriveWrapKey(password, salt, iterations) {
  const base = await subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Hasil siap dikirim ke PUT /api/chat-keys/me (kecuali publicKey dan expectedVersion).
export async function wrapPrivateKey(password, pkcs8Bytes, { iterations = PBKDF2_ITERATIONS } = {}) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveWrapKey(password, salt, iterations);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, pkcs8Bytes));
  return {
    wrappedPrivateKey: toBase64(sealed),
    wrapIv: toBase64(iv),
    kdfSalt: toBase64(salt),
    kdfIterations: iterations
  };
}

// Membuka blob mode password. Password salah melempar WrongPasswordError.
export async function unwrapPrivateKey(password, blob) {
  const key = await deriveWrapKey(password, fromBase64(blob.kdfSalt), Number(blob.kdfIterations));
  try {
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(blob.wrapIv) },
      key,
      fromBase64(blob.wrappedPrivateKey)
    );
    return new Uint8Array(plain);
  } catch {
    throw new WrongPasswordError();
  }
}

// ==========================================
// KUNCI DM (ECDH + HKDF)
// ==========================================

// Kedua sisi menghitung kunci yang sama: ECDH(privat saya, publik teman) == ECDH(privat teman, publik saya).
export async function deriveDmKey(myPrivateKey, theirPublicKey) {
  const shared = await subtle.deriveBits({ name: 'ECDH', public: theirPublicKey }, myPrivateKey, 256);
  const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: DM_HKDF_SALT, info: DM_HKDF_INFO },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Payload pesan: JSON { text }. Nanti media menambah metadatanya di objek yang sama.
export async function encryptText(aesKey, text) {
  const iv = randomBytes(12);
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoder.encode(JSON.stringify({ text })));
  return { ciphertext: toBase64(new Uint8Array(sealed)), iv: toBase64(iv) };
}

export async function decryptText(aesKey, ciphertextBase64, ivBase64) {
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivBase64) },
    aesKey,
    fromBase64(ciphertextBase64)
  );
  const parsed = JSON.parse(decoder.decode(plain));
  if (typeof parsed?.text !== 'string') throw new Error('Format pesan terenkripsi tidak dikenal.');
  return parsed.text;
}

// ==========================================
// KUNCI GRUP (tahap 2): AES-GCM 256 acak per versi, dibungkus untuk tiap anggota
// ==========================================

const GROUP_WRAP_SALT = encoder.encode('group_wrap');
const GROUP_WRAP_INFO = encoder.encode('playgo-group-wrap-v1');

// Kunci grup mentah (32 byte). Disimpan hanya di memori browser karena perlu dibungkus ulang untuk anggota lain.
export function generateGroupKeyBytes() {
  return randomBytes(32);
}

export function importGroupKey(rawBytes) {
  return subtle.importKey('raw', rawBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// Kunci pembungkus: ECDH(privat saya, publik anggota) lalu HKDF. Pembagi dan anggota menghitung kunci yang sama.
export async function deriveGroupWrapKey(myPrivateKey, theirPublicKey) {
  const shared = await subtle.deriveBits({ name: 'ECDH', public: theirPublicKey }, myPrivateKey, 256);
  const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: GROUP_WRAP_SALT, info: GROUP_WRAP_INFO },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Hasil: 48 byte (kunci 32 byte + tag 16 byte) dan IV 12 byte, siap dikirim ke POST /api/groups/:id/chat-keys.
export async function wrapGroupKey(wrapKey, rawBytes) {
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, rawBytes));
  return { wrappedKey: toBase64(sealed), wrapIv: toBase64(iv) };
}

export async function unwrapGroupKey(wrapKey, wrappedKeyBase64, wrapIvBase64) {
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(wrapIvBase64) },
    wrapKey,
    fromBase64(wrappedKeyBase64)
  );
  return new Uint8Array(plain);
}
