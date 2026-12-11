// Registry kode room lintas game. Semua game membuat kode lewat sini, sehingga satu kode tidak dipakai dua room
// dari game berbeda. Map room tiap game tetap di modulnya masing-masing; registry hanya mencatat kode mana
// yang sedang dipakai dan oleh game apa. Core tidak mengimpor game: nama game hanya string dari pemanggil.
//
// Format kode: 5 karakter dari 32 huruf dan angka (tanpa I, O, 0, dan 1), tanpa prefiks. Format ini sama dengan
// kode Chess, Ular Tangga, dan Quiz; kode Ludo lama (base36) tetap diterima karena pencarian memakai huruf besar.
'use strict';

const crypto = require('crypto');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const MAX_ATTEMPTS = 100;

// Membuat registry terpisah. Dipakai untuk tes; aplikasi memakai registry bawaan di bawah.
// randomInt(min, max) berperilaku seperti crypto.randomInt (max tidak termasuk).
function createRegistry({ randomInt = (min, max) => crypto.randomInt(min, max) } = {}) {
  const owners = new Map(); // code -> game

  function randomCode() {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    }
    return code;
  }

  function assertGame(game) {
    if (typeof game !== 'string' || !game.trim()) throw new Error('registry: nama game wajib diisi');
  }

  // Membuat kode baru yang belum dipakai game mana pun. Melempar error bila semua percobaan bentrok.
  function reserve(game) {
    assertGame(game);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const code = randomCode();
      if (!owners.has(code)) {
        owners.set(code, game);
        return code;
      }
    }
    throw new Error('registry: gagal membuat kode room unik');
  }

  // Mendaftarkan kode yang sudah ada (misalnya dari snapshot saat restore). Mengembalikan false bila kode itu
  // sudah dipegang game lain; kode yang sama untuk game yang sama dianggap berhasil.
  function claim(code, game) {
    assertGame(game);
    const owner = owners.get(code);
    if (owner && owner !== game) return false;
    owners.set(code, game);
    return true;
  }

  // Melepas kode saat room ditutup. Kode yang tidak terdaftar diabaikan.
  function release(code) {
    owners.delete(code);
  }

  function has(code) {
    return owners.has(code);
  }

  function gameOf(code) {
    return owners.get(code) || null;
  }

  return { reserve, claim, release, has, gameOf };
}

// Sumber acak registry bawaan bisa diganti saat tes agar bentrok kode bisa dipaksa. Mengembalikan fungsi sebelumnya.
// crypto.randomInt dibaca saat dipanggil, bukan saat modul dimuat: tes kontrak mengganti crypto.randomInt dengan
// generator bersemai, dan registry harus ikut memakai generator itu agar urutan angka acak tetap sama.
let activeRandomInt = null;
function setRandomIntForTest(fn) {
  const previous = activeRandomInt;
  activeRandomInt = typeof fn === 'function' ? fn : null;
  return previous;
}

const registry = createRegistry({
  randomInt: (min, max) => (activeRandomInt ? activeRandomInt(min, max) : crypto.randomInt(min, max))
});

module.exports = {
  CODE_ALPHABET,
  CODE_LENGTH,
  createRegistry,
  setRandomIntForTest,
  reserve: game => registry.reserve(game),
  claim: (code, game) => registry.claim(code, game),
  release: code => registry.release(code),
  has: code => registry.has(code),
  gameOf: code => registry.gameOf(code)
};
