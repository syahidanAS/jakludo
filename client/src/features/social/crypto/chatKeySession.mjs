// Sesi kunci chat di browser (docs/RENCANA-E2EE-CHAT.md, "Siklus kunci user").
// Membuka private key user, menyimpan CryptoKey non-extractable di IndexedDB per userId, lalu mengenkripsi dan
// mendekripsi pesan DM. Password tidak pernah disimpan: hanya dipakai saat membuka atau membungkus ulang kunci.
//
// Status: idle | loading | ready | locked (perlu password) | error
// Kunci versi lama (riwayat) ikut dibuka: private key riwayat mode server dikirim server, public key lawan bicara
// per versi diambil dari /api/chat-keys/history. Lihat docs/RENCANA-E2EE-CHAT.md, "Siklus kunci user".
import * as chat from './chatCrypto.mjs';

const DB_NAME = 'playgo-chat-keys';
const STORE = 'keys';
const PEER_CACHE_MS = 5 * 60 * 1000;
export const LOCKED_TEXT = 'Pesan terenkripsi. Buka kunci chat untuk membacanya.';
export const OLD_KEY_TEXT = 'Pesan tidak bisa dibuka (kunci lama).';
export const KEY_LOAD_TEXT = 'Pesan terenkripsi. Kunci lawan bicara gagal dimuat, coba lagi nanti.';

const session = {
  userId: '',
  token: '',
  status: 'idle',
  error: '',
  keyVersion: 0,
  publicKey: '',
  privateKey: null,
  privateKeys: new Map(), // versi -> CryptoKey (versi aktif dan riwayat milik sendiri)
  peers: new Map(),       // peerId -> { at, info } (kunci aktif lawan bicara)
  peerHistory: new Map(), // peerId -> { at, keys: Map(versi -> publicKey) }
  dmKeys: new Map(),      // "versiSaya|peer|versiPeer" -> Promise<CryptoKey>
  groupKeys: new Map(),   // groupId -> Map(versi -> bytes kunci grup mentah). Hanya di memori.
  groupCryptoKeys: new Map(), // "groupId|versi" -> CryptoKey (AES-GCM) untuk enkripsi dan dekripsi
  listeners: new Set(),
  snapshot: { status: 'idle', error: '', keyVersion: 0, userId: '' }
};

// ==========================================
// STATE UNTUK UI
// ==========================================

function publish(patch) {
  Object.assign(session, patch);
  session.snapshot = {
    status: session.status,
    error: session.error,
    keyVersion: session.keyVersion,
    userId: session.userId
  };
  for (const fn of session.listeners) fn(session.snapshot);
}

export function getChatKeyState() {
  return session.snapshot;
}

export function subscribeChatKey(fn) {
  session.listeners.add(fn);
  return () => session.listeners.delete(fn);
}

function resetMemory() {
  session.privateKey = null;
  session.publicKey = '';
  session.keyVersion = 0;
  session.privateKeys.clear();
  session.peers.clear();
  session.peerHistory.clear();
  session.dmKeys.clear();
  session.groupKeys.clear();
  session.groupCryptoKeys.clear();
}

// ==========================================
// PENYIMPANAN LOKAL (IndexedDB)
// ==========================================

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error('IndexedDB tidak tersedia di browser ini.'));
        return;
      }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

async function idbRun(mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Gagal membaca atau menulis IndexedDB tidak menghentikan chat: kunci tinggal dibuka ulang dengan password.
async function readLocal(userId) {
  try {
    return (await idbRun('readonly', store => store.get(userId))) || null;
  } catch {
    return null;
  }
}

async function writeLocal(userId, privateKey, publicKey, keyVersion) {
  try {
    await idbRun('readwrite', store => store.put({ privateKey, publicKey, keyVersion }, userId));
  } catch {
    // Diabaikan: kunci tetap dipakai untuk sesi ini
  }
}

async function removeLocal(userId) {
  try {
    await idbRun('readwrite', store => store.delete(userId));
  } catch {
    // Diabaikan
  }
}

// ==========================================
// API
// ==========================================

async function api(method, route, body) {
  const res = await fetch(route, {
    method,
    headers: {
      Authorization: `Bearer ${session.token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const err = new Error(data.error || 'Permintaan kunci chat gagal.');
    err.status = res.status;
    throw err;
  }
  return data;
}

// ==========================================
// SIKLUS KUNCI
// ==========================================

function adopt(userId, privateKey, publicKey, keyVersion) {
  session.privateKeys.set(keyVersion, privateKey);
  session.dmKeys.clear();
  publish({ status: 'ready', error: '', privateKey, publicKey, keyVersion });
  writeLocal(userId, privateKey, publicKey, keyVersion);
}

// Private key riwayat mode server (sudah dibuka server untuk pemiliknya). Gagal impor satu versi tidak
// menghentikan yang lain: pesan versi itu nanti tampil "kunci lama".
async function loadHistoryKeys(history = []) {
  for (const entry of history) {
    if (session.privateKeys.has(entry.keyVersion)) continue;
    try {
      const key = await chat.importPrivateKey(chat.fromBase64(entry.privateKey));
      session.privateKeys.set(entry.keyVersion, key);
    } catch {
      // Diabaikan
    }
  }
}

// Dipanggil saat login (dengan password), saat sesi dipulihkan (tanpa password), dan saat tab dibuka lagi.
// Aman dipanggil berulang: bila user yang sama sudah siap atau sedang dibuka, tidak mengerjakan ulang.
export async function startChatKeys({ userId, token, password = '' }) {
  if (!userId || !token) return;
  if (session.userId !== userId) {
    resetMemory();
    session.userId = userId;
  }
  session.token = token;
  publish({ status: 'loading', error: '' });

  try {
    const server = await api('GET', '/api/chat-keys/me');
    await loadHistoryKeys(server.history);

    const local = await readLocal(userId);
    const sameAsLocal = !!local && local.publicKey === server.publicKey && local.keyVersion === server.keyVersion;
    // Mode server + password: kunci server diganti pasangan baru yang dibungkus password (upgradeServerKey).
    const wantsUpgrade = server.mode === 'server' && !!password;
    if (sameAsLocal && !wantsUpgrade) {
      adopt(userId, local.privateKey, local.publicKey, local.keyVersion);
      return;
    }

    if (server.mode === 'server') {
      // Kunci server lama tetap dipegang sesi ini: pesan yang dibuat dengannya masih bisa dibuka sesudah upgrade.
      const serverKey = await chat.importPrivateKey(chat.fromBase64(server.privateKey));
      session.privateKeys.set(server.keyVersion, serverKey);
      if (wantsUpgrade && (await upgradeServerKey(userId, password, server))) return;
      // Pemain tanpa password (mis. login Google), atau upgrade gagal: kunci mode server dipakai apa adanya.
      adopt(userId, serverKey, server.publicKey, server.keyVersion);
      return;
    }

    // Mode password
    if (!password) {
      publish({ status: 'locked', error: '', keyVersion: server.keyVersion });
      return;
    }
    let pkcs8;
    try {
      pkcs8 = await chat.unwrapPrivateKey(password, server);
    } catch (err) {
      if (err instanceof chat.WrongPasswordError) {
        publish({ status: 'locked', error: 'Password tidak cocok dengan kunci chat. Coba lagi.', keyVersion: server.keyVersion });
        return;
      }
      throw err;
    }
    const privateKey = await chat.importPrivateKey(pkcs8);
    adopt(userId, privateKey, server.publicKey, server.keyVersion);
  } catch (err) {
    publish({ status: 'error', error: err.message || 'Kunci chat gagal dibuka.' });
  }
}

// Mode server -> password: pasangan BARU dibuat di browser, dibungkus dengan password, lalu dikirim. Server tidak
// pernah melihat private key ini. Kunci server lama pindah ke riwayat di server. Mengembalikan false bila gagal
// (lalu kunci server dipakai untuk sesi ini dan upgrade dicoba lagi saat login berikutnya).
async function upgradeServerKey(userId, password, server) {
  let saved;
  let publicKey;
  let privateKey;
  try {
    const pair = await chat.generateKeyPair();
    const pkcs8 = await chat.exportPrivateKeyPkcs8(pair.privateKey);
    publicKey = await chat.exportPublicKeyBase64(pair.publicKey);
    const blob = await chat.wrapPrivateKey(password, pkcs8);
    saved = await api('PUT', '/api/chat-keys/me', { publicKey, ...blob, expectedVersion: server.keyVersion });
    privateKey = await chat.importPrivateKey(pkcs8);
  } catch {
    return false;
  }
  // Setelah PUT diterima server sudah berganti versi, jadi kunci baru dipakai walau langkah berikutnya gagal
  adopt(userId, privateKey, publicKey, saved.keyVersion);
  return true;
}

// Dipanggil saat App memuat sesi: tidak mengerjakan ulang bila user yang sama sudah siap atau sedang dibuka
// (misalnya setelah login dengan password, yang sudah memulai pembukaan kunci).
export function ensureChatKeys({ userId, token, password = '' }) {
  const state = session.snapshot;
  if (state.userId === userId && (state.status === 'ready' || state.status === 'loading') && session.token === token) {
    return;
  }
  return startChatKeys({ userId, token, password });
}

// Membuka mode password dengan password yang baru diketik di UI.
export async function unlockChatKey(password) {
  if (!session.userId || !session.token) return;
  await startChatKeys({ userId: session.userId, token: session.token, password });
}

// Dipanggil sebelum PATCH profil yang mengganti password. Mengembalikan blob kunci untuk request itu dan
// commit() yang dipanggil setelah server menerima perubahan. Mode password: pasangan sama, versi tetap.
// Mode server: pasangan baru, versi naik (sama seperti upgradeServerKey).
export async function prepareChatKeyForPasswordChange({ currentPassword, newPassword }) {
  const server = await api('GET', '/api/chat-keys/me');
  let pkcs8;
  let publicKey;
  let keyVersion = server.keyVersion;
  if (server.mode === 'password') {
    try {
      pkcs8 = await chat.unwrapPrivateKey(currentPassword, server);
    } catch {
      throw new Error('Password saat ini tidak sesuai dengan kunci chat.');
    }
    publicKey = server.publicKey;
  } else {
    const pair = await chat.generateKeyPair();
    pkcs8 = await chat.exportPrivateKeyPkcs8(pair.privateKey);
    publicKey = await chat.exportPublicKeyBase64(pair.publicKey);
    keyVersion = server.keyVersion + 1;
  }

  const blob = await chat.wrapPrivateKey(newPassword, pkcs8);
  const privateKey = await chat.importPrivateKey(pkcs8);
  return {
    chatKey: { publicKey, ...blob, expectedVersion: server.keyVersion },
    commit: () => {
      if (session.userId) adopt(session.userId, privateKey, publicKey, keyVersion);
    }
  };
}

// Logout: kunci di IndexedDB dihapus dan memori dikosongkan.
export async function clearChatKeys(userId) {
  if (userId) await removeLocal(userId);
  session.userId = '';
  session.token = '';
  resetMemory();
  publish({ status: 'idle', error: '' });
}

// ==========================================
// DM: ENKRIPSI DAN DEKRIPSI
// ==========================================

async function peerInfo(peerId, { fresh = false } = {}) {
  const cached = session.peers.get(peerId);
  if (!fresh && cached && Date.now() - cached.at < PEER_CACHE_MS) return cached.info;
  const data = await api('GET', `/api/chat-keys?userIds=${encodeURIComponent(peerId)}`);
  const info = data.keys[0];
  session.peers.set(peerId, { at: Date.now(), info });
  return info;
}

// Kunci DM untuk pasangan versi tertentu: ECDH(private versi saya, public versi lawan). Hasil di-cache per kombinasi.
function dmKeyFor(myVersion, peerId, peerVersion, peerPublicB64) {
  const id = `${myVersion}|${peerId}|${peerVersion}`;
  if (!session.dmKeys.has(id)) {
    const promise = (async () => {
      const mine = session.privateKeys.get(myVersion);
      if (!mine) throw new Error('Kunci chat versi ini tidak tersedia.');
      const theirPublic = await chat.importPublicKey(peerPublicB64);
      return chat.deriveDmKey(mine, theirPublic);
    })();
    session.dmKeys.set(id, promise);
    promise.catch(() => session.dmKeys.delete(id));
  }
  return session.dmKeys.get(id);
}

// Public key lawan bicara untuk satu versi (riwayat). null bila versi itu tidak ada (misalnya versi yang direset).
async function peerVersionKey(peerId, version, { fresh = false } = {}) {
  const cached = session.peerHistory.get(peerId);
  const recent = cached && Date.now() - cached.at < PEER_CACHE_MS;
  if (!fresh && recent) return cached.keys.get(version) || null;
  const data = await api('GET', `/api/chat-keys/history?userId=${encodeURIComponent(peerId)}`);
  const keys = new Map(data.keys.map(k => [Number(k.keyVersion), k.publicKey]));
  session.peerHistory.set(peerId, { at: Date.now(), keys });
  return keys.get(version) || null;
}

// Menghasilkan body untuk POST /api/friends/:id/messages. Melempar error bila kunci belum terbuka.
export async function encryptDirectText(peerId, text) {
  if (session.status !== 'ready' || !session.privateKey) {
    throw new Error('Kunci chat belum terbuka. Masukkan password chat dulu.');
  }
  const peer = await peerInfo(peerId, { fresh: true });
  if (!peer.publicKey) {
    throw new Error('Lawan bicara belum punya kunci chat. Pesan belum bisa dikirim.');
  }
  const key = await dmKeyFor(session.keyVersion, peerId, peer.keyVersion, peer.publicKey);
  const sealed = await chat.encryptText(key, text);
  return {
    enc: 1,
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    keyVersion: session.keyVersion,
    recipientKeyVersion: peer.keyVersion
  };
}

// Pesan dibuka dengan versi kunci yang tercatat di pesan itu: versi saya dan versi lawan bicara.
// Bila private key versi saya sudah hilang (reset) atau public key versi lawan tidak ada, pesan tampil "kunci lama".
async function openText(message, peerId) {
  if (!message || Number(message.enc) !== 1) return { text: message?.text ?? '', state: 'plain' };
  if (session.status !== 'ready' || !session.privateKey) return { text: LOCKED_TEXT, state: 'locked' };
  const iAmSender = message.senderId === session.userId;
  const myVersion = Number(iAmSender ? message.senderKeyVersion : message.recipientKeyVersion);
  const peerVersion = Number(iAmSender ? message.recipientKeyVersion : message.senderKeyVersion);
  if (!session.privateKeys.has(myVersion)) return { text: OLD_KEY_TEXT, state: 'old-key' };

  let peerPublic;
  try {
    peerPublic = await peerVersionKey(peerId, peerVersion);
    if (!peerPublic) peerPublic = await peerVersionKey(peerId, peerVersion, { fresh: true });
  } catch {
    // Gagal mengambil kunci lawan bicara (jaringan, bukan kunci basi)
    return { text: KEY_LOAD_TEXT, state: 'error' };
  }
  if (!peerPublic) return { text: OLD_KEY_TEXT, state: 'old-key' };
  try {
    const key = await dmKeyFor(myVersion, peerId, peerVersion, peerPublic);
    return { text: await chat.decryptText(key, message.text, message.encIv), state: 'ok' };
  } catch {
    return { text: OLD_KEY_TEXT, state: 'old-key' };
  }
}

// Pesan DM siap ditampilkan: text sudah plaintext, dan balasannya juga. peerId adalah lawan bicara di chat ini.
export async function revealDirectMessage(message, peerId) {
  const main = await openText(message, peerId);
  let replyTo = message.replyTo || null;
  if (replyTo && Number(replyTo.enc) === 1) {
    const reply = await openText(replyTo, peerId);
    replyTo = { ...replyTo, text: reply.text };
  }
  return { ...message, text: main.text, encState: main.state, replyTo };
}

// ==========================================
// GRUP: KUNCI GRUP DAN PESAN GRUP TERENKRIPSI (tahap 2)
// ==========================================
// Kunci grup versi v dibungkus untuk tiap anggota (ECDH + HKDF). Anggota membuka dengan private key versi kunci
// miliknya (memberKeyVersion) dan public key pembagi (distributorKeyVersion). Lihat docs/RENCANA-E2EE-CHAT.md.

function groupVersionsOf(groupId) {
  let versions = session.groupKeys.get(groupId);
  if (!versions) {
    versions = new Map();
    session.groupKeys.set(groupId, versions);
  }
  return versions;
}

async function groupAesKey(groupId, version, raw) {
  const id = `${groupId}|${version}`;
  if (!session.groupCryptoKeys.has(id)) {
    const promise = chat.importGroupKey(raw);
    session.groupCryptoKeys.set(id, promise);
    promise.catch(() => session.groupCryptoKeys.delete(id));
  }
  return session.groupCryptoKeys.get(id);
}

const groupPendingUrl = groupId => `/api/groups/${encodeURIComponent(groupId)}/chat-keys/pending`;
const groupChatKeysUrl = groupId => `/api/groups/${encodeURIComponent(groupId)}/chat-keys`;

// Buka kunci grup yang dibungkus untuk saya dan bisa saya buka. Versi yang tidak bisa dibuka dilewati.
async function openGroupKeysFor(groupId, status) {
  const versions = groupVersionsOf(groupId);
  for (const entry of status.keys || []) {
    if (versions.has(entry.version)) continue;
    const myPrivate = session.privateKeys.get(entry.memberKeyVersion);
    if (!myPrivate) continue;
    try {
      const distributorPublic =
        (await peerVersionKey(entry.distributorId, entry.distributorKeyVersion)) ||
        (await peerVersionKey(entry.distributorId, entry.distributorKeyVersion, { fresh: true }));
      if (!distributorPublic) continue;
      const wrapKey = await chat.deriveGroupWrapKey(myPrivate, await chat.importPublicKey(distributorPublic));
      versions.set(entry.version, await chat.unwrapGroupKey(wrapKey, entry.wrappedKey, entry.wrapIv));
    } catch {
      // Kunci versi ini tidak bisa dibuka: pesannya tampil "kunci lama"
    }
  }
}

// Bungkus kunci grup (raw) untuk anggota yang kuncinya diberikan server (publicKey dan keyVersion).
async function wrapGroupKeyForMembers(raw, members) {
  const keys = [];
  for (const m of members) {
    const wrapKey = await chat.deriveGroupWrapKey(session.privateKey, await chat.importPublicKey(m.publicKey));
    const { wrappedKey, wrapIv } = await chat.wrapGroupKey(wrapKey, raw);
    keys.push({ userId: m.userId, memberKeyVersion: m.keyVersion, wrappedKey, wrapIv });
  }
  return keys;
}

// Anggota yang belum punya kunci versi terbaru (anggota baru, atau kuncinya berganti) dibagi oleh saya, bila saya
// memegang versi itu. Rotasi yang menunggu tidak dikerjakan di sini (dikerjakan saat mengirim).
async function shareMissingGroupKeys(groupId, status) {
  if (!status.chatKeyVersion || status.rotationPending) return;
  const raw = groupVersionsOf(groupId).get(status.chatKeyVersion);
  if (!raw || !session.privateKey) return;
  const pending = await api('GET', groupPendingUrl(groupId));
  const missing = pending.members.filter(m => !m.hasKey && m.userId !== session.userId);
  if (missing.length === 0) return;
  const keys = await wrapGroupKeyForMembers(raw, missing);
  await api('POST', groupChatKeysUrl(groupId), {
    version: status.chatKeyVersion,
    expectedVersion: status.chatKeyVersion,
    distributorKeyVersion: session.keyVersion,
    keys
  });
}

// Sinkron sebelum membuka riwayat grup: buka kunci yang bisa saya buka, lalu bagikan yang kurang.
// Mengembalikan null bila kunci belum terbuka.
export async function syncGroupKeys(groupId) {
  if (session.status !== 'ready' || !session.privateKey) return null;
  const status = await api('GET', groupChatKeysUrl(groupId));
  await openGroupKeysFor(groupId, status);
  try {
    await shareMissingGroupKeys(groupId, status);
  } catch {
    // Pembagian gagal tidak menghentikan membuka pesan; dicoba lagi saat grup dibuka berikutnya
  }
  return status;
}

// Versi yang dipakai mengirim. Membuat versi baru bila belum ada atau rotasi menunggu (anggota keluar).
async function ensureSendableGroupKey(groupId) {
  const status = (await syncGroupKeys(groupId)) || (await api('GET', groupChatKeysUrl(groupId)));
  if (status.chatKeyVersion >= 1 && !status.rotationPending) {
    const raw = groupVersionsOf(groupId).get(status.chatKeyVersion);
    if (raw) return { version: status.chatKeyVersion, raw };
  }
  if (status.chatKeyVersion >= 1 && !status.rotationPending) {
    throw new Error('Kunci grup belum tersedia. Muat ulang grup lalu coba lagi.');
  }
  const pending = await api('GET', groupPendingUrl(groupId));
  const version = pending.chatKeyVersion + 1;
  const raw = chat.generateGroupKeyBytes();
  const keys = await wrapGroupKeyForMembers(raw, pending.members);
  await api('POST', groupChatKeysUrl(groupId), {
    version,
    expectedVersion: pending.chatKeyVersion,
    distributorKeyVersion: session.keyVersion,
    keys
  });
  groupVersionsOf(groupId).set(version, raw);
  return { version, raw };
}

// Body untuk POST /api/groups/:id/messages. Melempar error bila kunci belum terbuka.
export async function encryptGroupText(groupId, text) {
  if (session.status !== 'ready' || !session.privateKey) {
    throw new Error('Kunci chat belum terbuka. Masukkan password chat dulu.');
  }
  const { version, raw } = await ensureSendableGroupKey(groupId);
  const sealed = await chat.encryptText(await groupAesKey(groupId, version, raw), text);
  return { enc: 1, ciphertext: sealed.ciphertext, iv: sealed.iv, keyVersion: version };
}

// Pesan grup siap ditampilkan: text sudah plaintext, dan balasannya juga. Pesan plaintext (sistem, match) lewat apa adanya.
export async function revealGroupMessage(message) {
  const main = await openGroupText(message);
  let replyTo = message.replyTo || null;
  if (replyTo && Number(replyTo.enc) === 1) {
    const reply = await openGroupText({ ...replyTo, groupId: message.groupId });
    replyTo = { ...replyTo, text: reply.text };
  }
  return { ...message, text: main.text, encState: main.state, replyTo };
}

async function openGroupText(message) {
  if (!message || Number(message.enc) !== 1) return { text: message?.text ?? '', state: 'plain' };
  if (session.status !== 'ready' || !session.privateKey) return { text: LOCKED_TEXT, state: 'locked' };
  const version = Number(message.groupKeyVersion);
  const raw = groupVersionsOf(message.groupId).get(version);
  if (!raw) return { text: OLD_KEY_TEXT, state: 'old-key' };
  try {
    const key = await groupAesKey(message.groupId, version, raw);
    return { text: await chat.decryptText(key, message.text, message.encIv), state: 'ok' };
  } catch {
    return { text: OLD_KEY_TEXT, state: 'old-key' };
  }
}
