// Aturan hadiah Coins per game (tahap 1: config di kode).
// Nilainya harus sama persis dengan perilaku sebelum B4; tes match-rewards*.test.js mengunci angka ini.
// Tahap 2 (B9) memindahkan nilai yang sama ke database, dengan config ini sebagai nilai awal.
//
// Bentuk aturan:
// - kind 'placement' (Ludo): hadiah menurut peringkat; placement[jumlahPemain][peringkat]
//   (peringkat terakhir memakai nilai terakhir tabel). dailyBonus: sekali per hari WIB.
// - kind 'winner' (Quiz, Catur, Ular Tangga): hadiah untuk pemenang manusia; win = jumlah Coins.
//   draw (Catur): { amount, minSteps } untuk seri.
// - countBotMatches (bisa diubah admin): false = pertandingan yang hanya punya SATU pemain manusia
//   (lawannya semua bot) tidak memberi Coins, poin leaderboard, atau tambahan menang. Pertandingan dengan
//   2 pemain manusia atau lebih tetap dihitung untuk pemain manusia, dan bot di dalamnya diabaikan.
//   true = pertandingan satu manusia melawan bot dihitung lagi, sesuai soloBots.
// - soloBots (dikunci kode): bot mana yang boleh dihitung bila countBotMatches true.
//   'matchmaking' (Ludo): hanya bot organik dari matchmaking. 'allowed' (Catur): semua bot.
//   'never' (Quiz, Ular Tangga): tidak pernah dihitung, minimal 2 pemain manusia (min-humans).
// - exit: pertandingan berakhir karena pemain keluar/forfeit. reasons = alasan selesai yang dihitung;
//   minSteps / minTurns = ambang langkah / giliran. Hadiah ditolak bila alasan cocok DAN semua
//   ambang yang didefinisikan belum tercapai. Tanpa ambang berarti selalu ditolak.
//
// Catatan: override lama yang masih memuat botOpponent / winnerMustBeHuman tetap valid; kedua kunci itu
// dibuang saat dibaca (lihat schema.js).
'use strict';

const GAMES = Object.freeze({
  ludo: Object.freeze({
    kind: 'placement',
    placement: Object.freeze({
      2: Object.freeze([30, 5]),
      3: Object.freeze([30, 15, 5]),
      4: Object.freeze([30, 20, 15, 5])
    }),
    dailyBonus: 5,
    countBotMatches: false,
    soloBots: 'matchmaking',
    exit: Object.freeze({ reasons: Object.freeze(['forfeit']) })
  }),

  quiz: Object.freeze({
    kind: 'winner',
    win: 10,
    countBotMatches: false,
    soloBots: 'never',
    exit: Object.freeze({ reasons: Object.freeze(['forfeit']) })
  }),

  chess: Object.freeze({
    kind: 'winner',
    win: 15,
    draw: Object.freeze({ amount: 5, minSteps: 6 }),
    countBotMatches: false,
    soloBots: 'allowed',
    exit: Object.freeze({
      reasons: Object.freeze(['resigned', 'abandonment']),
      minSteps: 4
    })
  }),

  snakes: Object.freeze({
    kind: 'winner',
    win: 15,
    countBotMatches: false,
    soloBots: 'never',
    exit: Object.freeze({
      reasons: Object.freeze(['opponent_left', 'disconnect_forfeit', 'afk_timeout_3']),
      minTurns: 6,
      minSteps: 6
    })
  })
});

module.exports = { GAMES };
