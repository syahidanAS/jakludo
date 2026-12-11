'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createRegistry, CODE_ALPHABET, CODE_LENGTH } = require('./registry');

// Pengganti crypto.randomInt yang mengembalikan indeks dari antrean, lalu acak sungguhan bila antrean kosong.
function scriptedRandom(indices) {
  const queue = [...indices];
  return (min, max) => (queue.length ? queue.shift() : crypto.randomInt(min, max));
}

// Mengubah kode 5 karakter menjadi indeks alfabet, supaya tes bisa memaksa kode tertentu.
function indicesOf(code) {
  return [...code].map(ch => {
    const idx = CODE_ALPHABET.indexOf(ch);
    assert.notEqual(idx, -1, `karakter ${ch} tidak ada di alfabet`);
    return idx;
  });
}

test('format kode: 5 karakter dari alfabet yang sama dengan kode room yang sudah ada, tanpa prefiks', () => {
  const registry = createRegistry();
  assert.equal(CODE_LENGTH, 5);
  assert.equal(CODE_ALPHABET, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
  for (let i = 0; i < 200; i++) {
    const code = registry.reserve('chess');
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/);
  }
});

test('reserve mencatat kode untuk game pemanggil dan tidak memberi kode yang sudah dipakai', () => {
  // Paksa percobaan pertama bentrok dengan kode "AAAAA", lalu kembali ke acak
  const registry = createRegistry({ randomInt: scriptedRandom([...indicesOf('AAAAA'), ...indicesOf('BBBBB')]) });
  assert.equal(registry.reserve('ludo'), 'AAAAA');
  const second = registry.reserve('quiz');
  assert.equal(second, 'BBBBB');
  assert.equal(registry.gameOf('AAAAA'), 'ludo');
  assert.equal(registry.gameOf('BBBBB'), 'quiz');
});

test('bentrok antar game ditolak: kode milik chess tidak diberikan ke snakes', () => {
  // Percobaan pertama snakes jatuh ke kode milik chess, percobaan kedua kode lain
  const registry = createRegistry({ randomInt: scriptedRandom([...indicesOf('MMMMM'), ...indicesOf('ZZ234')]) });
  registry.claim('MMMMM', 'chess');
  assert.equal(registry.reserve('snakes'), 'ZZ234');
  assert.equal(registry.gameOf('MMMMM'), 'chess');
});

test('reserve melempar error bila semua percobaan bentrok', () => {
  const registry = createRegistry({ randomInt: () => 0 });
  registry.claim('AAAAA', 'quiz');
  // Setiap percobaan menghasilkan AAAAA sehingga tidak pernah unik
  assert.throws(() => registry.reserve('chess'), /gagal membuat kode room unik/);
  assert.equal(registry.gameOf('AAAAA'), 'quiz');
});

test('claim mendaftarkan kode yang sudah ada dan menolak kode milik game lain', () => {
  const registry = createRegistry();
  assert.equal(registry.claim('K7MQ2', 'ludo'), true);
  assert.equal(registry.has('K7MQ2'), true);
  assert.equal(registry.gameOf('K7MQ2'), 'ludo');
  // Game yang sama boleh klaim ulang (restore dua kali), game lain ditolak
  assert.equal(registry.claim('K7MQ2', 'ludo'), true);
  assert.equal(registry.claim('K7MQ2', 'chess'), false);
  assert.equal(registry.gameOf('K7MQ2'), 'ludo');
});

test('kode yang sudah di-claim tidak diberikan oleh reserve', () => {
  // Percobaan pertama jatuh ke kode yang diklaim Ludo dari snapshot
  const registry = createRegistry({ randomInt: scriptedRandom([...indicesOf('X2Y3Z'), ...indicesOf('Q9R8T')]) });
  registry.claim('X2Y3Z', 'ludo');
  assert.equal(registry.reserve('quiz'), 'Q9R8T');
});

test('release melepas kode sehingga has false dan gameOf null', () => {
  const registry = createRegistry();
  const code = registry.reserve('snakes');
  assert.equal(registry.has(code), true);
  registry.release(code);
  assert.equal(registry.has(code), false);
  assert.equal(registry.gameOf(code), null);
  // Melepas kode yang tidak terdaftar tidak melempar error
  assert.doesNotThrow(() => registry.release(code));
});

test('nama game kosong atau bukan string ditolak', () => {
  const registry = createRegistry();
  assert.throws(() => registry.reserve(''), /nama game wajib diisi/);
  assert.throws(() => registry.reserve(null), /nama game wajib diisi/);
  assert.throws(() => registry.claim('AAAAA', '   '), /nama game wajib diisi/);
});

test('registry terpisah tidak berbagi kode', () => {
  const a = createRegistry({ randomInt: scriptedRandom(indicesOf('HHHHH')) });
  const b = createRegistry({ randomInt: scriptedRandom(indicesOf('HHHHH')) });
  a.reserve('chess');
  assert.equal(b.has('HHHHH'), false);
  assert.equal(b.reserve('chess'), 'HHHHH');
});
