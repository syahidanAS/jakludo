// Radar Ancaman (bagian skill Hint): peluang bidak pemilik dimakan sebelum gilirannya kembali.
// Peluang memakai bobot dadu sebenarnya milik tiap lawan (Dadu Seimbang: koreksi defisit, anti-sial, dorongan
// makan), bukan asumsi 1/6, jadi hasilnya berbeda dari perkiraan pemain sendiri. Yang dikirim ke pemilik hanya
// persentase akhir per bidak; bobot per angka dadu tidak dibocorkan. Lawan yang sedang Invisible tidak dihitung
// karena bidaknya memang tersembunyi dari pemilik radar.
// Penyederhanaan: tiap lawan melempar sekali dan selalu memakan bila bisa (lemparan bonus angka 6 diabaikan).
const { COLORS, FINISH, getTrackIndex, canPawnMove, isPawnProtected, getMovablePawns, newDiceStats, diceWeights } = require('./rules');
const { isSkinInvisibleActive } = require('./skinSkills');
const { DICE } = require('./config');

const destination = (from, face) => (from === 0 ? 1 : from + face);

// Peluang `opp` memakan bidak di trackPos pada satu lemparan
function captureChance(room, opp, trackPos) {
  const oppColorIdx = COLORS.indexOf(opp.color);
  const pawns = room.pawns[opp.id] || [];
  const weights = diceWeights(room, opp, opp.diceStats || newDiceStats(), DICE);
  const total = weights.reduce((a, b) => a + b, 0);
  let hit = 0;
  for (let face = 1; face <= 6; face++) {
    for (let i = 0; i < pawns.length; i++) {
      if (!canPawnMove(room, opp, i, face)) continue;
      const to = destination(pawns[i], face);
      if (to <= 39 && getTrackIndex(oppColorIdx, to) === trackPos) {
        hit += weights[face - 1];
        break;
      }
    }
  }
  return total > 0 ? hit / total : 0;
}

// Peluang bidak bernilai `val` milik `owner` dimakan oleh salah satu lawan sebelum giliran owner kembali
function pawnRisk(room, owner, val) {
  if (val < 1 || val > 39) return 0;
  const trackPos = getTrackIndex(COLORS.indexOf(owner.color), val);
  if (isPawnProtected(room, owner, trackPos)) return 0;
  let safe = 1;
  for (const opp of room.players) {
    if (opp.id === owner.id || opp.isOut || isSkinInvisibleActive(opp)) continue;
    safe *= 1 - captureChance(room, opp, trackPos);
  }
  return 1 - safe;
}

// Posisi papan seandainya bidak `pawnIdx` maju `dice` (lawan yang terinjak kembali ke markas)
function boardAfterMove(room, owner, pawnIdx, dice) {
  const ownPawns = [...room.pawns[owner.id]];
  const to = destination(ownPawns[pawnIdx], dice);
  ownPawns[pawnIdx] = to;
  const pawns = { ...room.pawns, [owner.id]: ownPawns };
  if (to <= 39) {
    const trackPos = getTrackIndex(COLORS.indexOf(owner.color), to);
    for (const opp of room.players) {
      if (opp.id === owner.id) continue;
      const oppColorIdx = COLORS.indexOf(opp.color);
      const list = pawns[opp.id] || [];
      const hitIdx = list.findIndex(v => v >= 1 && v <= 39 && getTrackIndex(oppColorIdx, v) === trackPos);
      if (hitIdx !== -1 && !isPawnProtected(room, opp, trackPos)) {
        pawns[opp.id] = list.map((v, i) => (i === hitIdx ? 0 : v));
      }
    }
  }
  return { room: { ...room, pawns }, to };
}

const percent = p => Math.round(p * 100);

// Hasil radar untuk pemilik: risiko bidak saat ini dan, setelah dadu dilempar, risiko tiap pilihan langkah
function computeRadar(room, owner) {
  const own = room.pawns?.[owner.id] || [];
  const pawns = own
    .map((val, pawnIdx) => ({ pawnIdx, risk: percent(pawnRisk(room, owner, val)) }))
    .filter((_, idx) => own[idx] >= 1 && own[idx] < FINISH);

  let moves = null;
  const isOwnerTurn = room.players[room.turn]?.id === owner.id;
  if (isOwnerTurn && room.dice !== null && room.dice !== undefined && !room.rolling) {
    moves = getMovablePawns(room, owner, room.dice).map(pawnIdx => {
      const after = boardAfterMove(room, owner, pawnIdx, room.dice);
      return { pawnIdx, to: after.to, risk: percent(pawnRisk(after.room, owner, after.to)) };
    });
  }
  return { pawns, moves, dice: moves ? room.dice : null };
}

module.exports = { computeRadar, pawnRisk };
