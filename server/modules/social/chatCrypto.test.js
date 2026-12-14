// Unit test modul kripto klien (client/src/features/social/crypto/chatCrypto.mjs) di Node, memakai Web Crypto yang sama.
// Yang dikunci: kunci DM sama di dua sisi, pesan terbuka hanya oleh pihak yang benar, bungkus/buka private key
// dengan password (password salah gagal), private key non-extractable, dan kunci mode server buatan Node bisa dipakai klien.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');

let c = null;
test.before(async () => {
  c = await import(path.join(__dirname, '../../../client/src/features/social/crypto/chatCrypto.mjs'));
});

// Iterasi PBKDF2 diturunkan di tes agar tidak lambat; nilai produksi (600.000) diuji sekali di tes terakhir.
const FAST_ITERATIONS = 1000;

test('kunci DM sama di dua sisi: pesan dari A bisa dibuka B dan sebaliknya', async () => {
  const alice = await c.generateKeyPair();
  const bob = await c.generateKeyPair();
  const aliceToBob = await c.deriveDmKey(alice.privateKey, bob.publicKey);
  const bobToAlice = await c.deriveDmKey(bob.privateKey, alice.publicKey);

  const sealed = await c.encryptText(aliceToBob, 'Halo Bob, main Ludo yuk! 🎲');
  assert.notEqual(sealed.ciphertext, 'Halo Bob, main Ludo yuk! 🎲');
  assert.equal(await c.decryptText(bobToAlice, sealed.ciphertext, sealed.iv), 'Halo Bob, main Ludo yuk! 🎲');

  const back = await c.encryptText(bobToAlice, 'balasan');
  assert.equal(await c.decryptText(aliceToBob, back.ciphertext, back.iv), 'balasan');
});

test('pihak ketiga dan ciphertext yang diubah tidak bisa dibuka', async () => {
  const alice = await c.generateKeyPair();
  const bob = await c.generateKeyPair();
  const eve = await c.generateKeyPair();
  const aliceToBob = await c.deriveDmKey(alice.privateKey, bob.publicKey);
  const eveKey = await c.deriveDmKey(eve.privateKey, alice.publicKey);

  const sealed = await c.encryptText(aliceToBob, 'rahasia');
  await assert.rejects(c.decryptText(eveKey, sealed.ciphertext, sealed.iv));

  const bytes = c.fromBase64(sealed.ciphertext);
  bytes[0] ^= 0xff;
  await assert.rejects(c.decryptText(aliceToBob, c.toBase64(bytes), sealed.iv));
});

test('IV acak: enkripsi teks yang sama menghasilkan ciphertext berbeda', async () => {
  const alice = await c.generateKeyPair();
  const bob = await c.generateKeyPair();
  const key = await c.deriveDmKey(alice.privateKey, bob.publicKey);
  const one = await c.encryptText(key, 'sama');
  const two = await c.encryptText(key, 'sama');
  assert.notEqual(one.iv, two.iv);
  assert.notEqual(one.ciphertext, two.ciphertext);
  assert.equal(c.fromBase64(one.iv).length, 12);
});

test('public key SPKI P-256 berukuran 91 byte dan bisa diimpor ulang', async () => {
  const alice = await c.generateKeyPair();
  const b64 = await c.exportPublicKeyBase64(alice.publicKey);
  assert.equal(c.fromBase64(b64).length, 91);
  const again = await c.importPublicKey(b64);
  assert.equal(await c.exportPublicKeyBase64(again), b64);
});

test('bungkus private key dengan password: buka dengan password benar, gagal dengan password salah', async () => {
  const pair = await c.generateKeyPair();
  const pkcs8 = await c.exportPrivateKeyPkcs8(pair.privateKey);
  const blob = await c.wrapPrivateKey('Rahasia#123', pkcs8, { iterations: FAST_ITERATIONS });
  assert.equal(blob.kdfIterations, FAST_ITERATIONS);
  assert.equal(c.fromBase64(blob.kdfSalt).length, 16);
  assert.equal(c.fromBase64(blob.wrapIv).length, 12);

  const opened = await c.unwrapPrivateKey('Rahasia#123', blob);
  assert.deepEqual(Buffer.from(opened), Buffer.from(pkcs8));

  await assert.rejects(c.unwrapPrivateKey('Salah#999', blob), c.WrongPasswordError);
});

test('kunci DM dari private key yang dibuka dari blob sama dengan kunci asli', async () => {
  const alice = await c.generateKeyPair();
  const bob = await c.generateKeyPair();
  const pkcs8 = await c.exportPrivateKeyPkcs8(alice.privateKey);
  const blob = await c.wrapPrivateKey('pw-panjang-1', pkcs8, { iterations: FAST_ITERATIONS });

  const restored = await c.importPrivateKey(await c.unwrapPrivateKey('pw-panjang-1', blob));
  const fromRestored = await c.deriveDmKey(restored, bob.publicKey);
  const fromOriginal = await c.deriveDmKey(alice.privateKey, bob.publicKey);
  const sealed = await c.encryptText(fromOriginal, 'cek');
  assert.equal(await c.decryptText(fromRestored, sealed.ciphertext, sealed.iv), 'cek');
});

test('private key yang disimpan di browser tidak bisa diekspor (non-extractable)', async () => {
  const pair = await c.generateKeyPair();
  const pkcs8 = await c.exportPrivateKeyPkcs8(pair.privateKey);
  const stored = await c.importPrivateKey(pkcs8);
  await assert.rejects(globalThis.crypto.subtle.exportKey('pkcs8', stored));
});

test('kunci mode server buatan Node (PKCS8 P-256) dipakai klien dengan hasil yang sama', async () => {
  const server = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pkcs8 = new Uint8Array(server.privateKey.export({ type: 'pkcs8', format: 'der' }));
  const spki = server.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const serverPriv = await c.importPrivateKey(pkcs8);
  const bob = await c.generateKeyPair();

  // Pesan dari kunci server (sisi browser) harus terbuka oleh Bob, yang memegang kunci publik server
  const serverKey = await c.deriveDmKey(serverPriv, bob.publicKey);
  const sealed = await c.encryptText(serverKey, 'dari server');
  const bobKey = await c.deriveDmKey(bob.privateKey, await c.importPublicKey(spki));
  assert.equal(await c.decryptText(bobKey, sealed.ciphertext, sealed.iv), 'dari server');
});

test('wrap dengan iterasi produksi (600.000) bekerja', async () => {
  const pair = await c.generateKeyPair();
  const pkcs8 = await c.exportPrivateKeyPkcs8(pair.privateKey);
  const blob = await c.wrapPrivateKey('Produksi#1', pkcs8);
  assert.equal(blob.kdfIterations, 600000);
  assert.deepEqual(Buffer.from(await c.unwrapPrivateKey('Produksi#1', blob)), Buffer.from(pkcs8));
});
