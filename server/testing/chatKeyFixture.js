// Fixture kunci chat E2EE untuk tes: payload seperti yang dikirim klien. Isi terbungkus acak, karena server
// hanya memeriksa bentuk (panjang dan base64), tidak membuka kunci. Dipakai tes users dan tes chat.
'use strict';

const crypto = require('crypto');

function randomPublicKeyB64() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
}

// Payload kunci mode password. publicKey wajib sama dengan kunci yang sudah tersimpan (kecuali setelah reset).
function clientKeyPayload({ publicKey, expectedVersion = 1, wrappedBytes = 160, iterations = 600000 } = {}) {
  return {
    publicKey: publicKey || randomPublicKeyB64(),
    wrappedPrivateKey: crypto.randomBytes(wrappedBytes).toString('base64'),
    wrapIv: crypto.randomBytes(12).toString('base64'),
    kdfSalt: crypto.randomBytes(16).toString('base64'),
    kdfIterations: iterations,
    expectedVersion
  };
}

// Payload ganti password untuk user yang sudah punya kunci: membaca kunci sekarang lalu membungkus ulang.
async function rewrapPayloadFor(baseUrl, token, { wrappedBytes = 160 } = {}) {
  const res = await fetch(`${baseUrl}/api/chat-keys/me`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(`GET /api/chat-keys/me gagal: ${res.status}`);
  return clientKeyPayload({ publicKey: body.publicKey, expectedVersion: body.keyVersion, wrappedBytes });
}

// Ciphertext pesan acak dengan bentuk valid (IV 12 byte, isi >= 17 byte).
function randomCiphertext(bytes = 48) {
  return {
    ciphertext: crypto.randomBytes(bytes).toString('base64'),
    iv: crypto.randomBytes(12).toString('base64')
  };
}

// Body POST /api/friends/:id/messages untuk teks terenkripsi. getJson(route) mengembalikan JSON dari GET.
async function encryptedDmText(getJson, toId, fields = {}) {
  const mine = await getJson('/api/chat-keys/me');
  const theirs = await getJson(`/api/chat-keys?userIds=${toId}`);
  const { ciphertext, iv } = randomCiphertext();
  return {
    ciphertext,
    body: {
      enc: 1,
      ciphertext,
      iv,
      keyVersion: mine.keyVersion,
      recipientKeyVersion: theirs.keys[0].keyVersion,
      ...fields
    }
  };
}

// Kunci grup untuk tes (tahap 2): body POST /api/groups/:id/chat-keys dengan pembungkus acak per anggota.
// members: [{ userId, keyVersion }] dari GET .../chat-keys/pending.
function groupKeysBody({ version, expectedVersion, distributorKeyVersion, members }) {
  return {
    version,
    expectedVersion,
    distributorKeyVersion,
    keys: members.map(m => ({
      userId: m.userId,
      memberKeyVersion: m.keyVersion,
      wrappedKey: crypto.randomBytes(48).toString('base64'),
      wrapIv: crypto.randomBytes(12).toString('base64')
    }))
  };
}

// Membuat versi kunci grup bila perlu, seperti klien: versi pertama, atau versi baru saat rotasi. request(token, method,
// route, body) mengembalikan JSON respons beserta status. Mengembalikan versi kunci yang dipakai untuk mengirim.
async function ensureGroupKey(request, token, groupId) {
  const pending = await request(token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  if (pending.chatKeyVersion >= 1 && !pending.rotationPending) return pending.chatKeyVersion;
  const me = await request(token, 'GET', '/api/chat-keys/me');
  const version = pending.chatKeyVersion + 1;
  const res = await request(
    token,
    'POST',
    `/api/groups/${groupId}/chat-keys`,
    groupKeysBody({
      version,
      expectedVersion: pending.chatKeyVersion,
      distributorKeyVersion: me.keyVersion,
      members: pending.members.map(m => ({ userId: m.userId, keyVersion: m.keyVersion }))
    })
  );
  if (!res.success) throw new Error(`POST chat-keys grup gagal: ${res.status} ${res.error}`);
  return version;
}

// Body POST /api/groups/:id/messages untuk teks grup terenkripsi. ciphertext dikembalikan agar tes bisa mencocokkan.
async function encryptedGroupText(request, token, groupId, fields = {}) {
  const keyVersion = await ensureGroupKey(request, token, groupId);
  const { ciphertext, iv } = randomCiphertext();
  return { ciphertext, body: { enc: 1, ciphertext, iv, keyVersion, ...fields } };
}

module.exports = {
  clientKeyPayload,
  rewrapPayloadFor,
  randomCiphertext,
  randomPublicKeyB64,
  encryptedDmText,
  groupKeysBody,
  ensureGroupKey,
  encryptedGroupText
};
