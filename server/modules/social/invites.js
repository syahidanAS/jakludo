// Layanan undangan room lintas game: undang satu teman, undang semua teman online (atau anggota grup
// bila room terkait grup), dan kirim link room ke grup atau chat pribadi.
//
// Modul social tidak mengimpor modul game. Tiap game mendaftarkan adaptornya sendiri lewat
// registerInviteGame dari socket.js miliknya (arah impor tetap game -> social, lihat architecture/layers.js).
//
// Payload room:invite yang diterima penerima sama bentuknya untuk semua game:
//   { code, gameType, from: userSummary(pengirim), group: groupBasic | null }
//
// Semua fungsi mengembalikan objek { ok, ... } dan tidak melempar error ke pemanggil socket.
const social = require('./store');

const ROOM_CLOSED = 'Room tidak tersedia atau permainan sudah dimulai.';
const BULK_INVITE_LIMIT = 15;
const REQUIRED_ADAPTER_KEYS = [
  'gameType',
  'linkGame',
  'gameName',
  'getRoom',
  'getCode',
  'getGroupId',
  'getUserIds',
  'getSeats',
  'isOpen',
  'findSenderUserId'
];

const games = [];

// Adaptor satu game. Fungsi getRoom mengembalikan room tempat socket berada (atau null), dan semua
// fungsi lain hanya membaca room itu:
//   getSeats(room) -> { used, max }   jumlah pemain dan kapasitas maksimal
//   isOpen(room)   -> boolean         true bila room masih lobi (belum dimulai)
//   getUserIds(room) -> string[]      userId pemain yang sudah ada di room
//   getGroupId(room) -> string|null   grup pemilik room, bila ada
//   findSenderUserId(room, socket) -> string|null   fallback bila socket.data.userId kosong
// linkGame adalah nilai ?game= pada link room; gameName dipakai pada teks pesan.
function registerInviteGame(adapter) {
  for (const key of REQUIRED_ADAPTER_KEYS) {
    if (adapter?.[key] === undefined) {
      throw new Error(`registerInviteGame: adaptor ${adapter?.gameType || '?'} belum punya ${key}`);
    }
  }
  if (games.some(g => g.gameType === adapter.gameType)) {
    throw new Error(`registerInviteGame: game ${adapter.gameType} sudah terdaftar`);
  }
  games.push(adapter);
  return () => {
    const index = games.indexOf(adapter);
    if (index >= 0) games.splice(index, 1);
  };
}

function fail(error) {
  return { ok: false, error };
}

// Room tempat socket berada, dicari dari game yang terdaftar (urutan pendaftaran = prioritas).
function resolveContext(socket) {
  let found = null;
  for (const game of games) {
    const room = game.getRoom(socket);
    if (room) {
      found = { game, room };
      break;
    }
  }
  if (!found || !found.game.isOpen(found.room)) return { error: ROOM_CLOSED };

  const { game, room } = found;
  const senderUserId = socket.data?.userId || game.findSenderUserId(room, socket) || null;
  if (!senderUserId) return { error: 'Silakan login terlebih dahulu.' };

  return {
    game,
    room,
    code: game.getCode(room),
    groupId: game.getGroupId(room) || null,
    senderUserId,
    seats: game.getSeats(room)
  };
}

function invitePayload(ctx) {
  return {
    code: ctx.code,
    gameType: ctx.game.gameType,
    from: social.userSummary(ctx.senderUserId),
    group: ctx.groupId ? social.getGroupBasic(ctx.groupId) : null
  };
}

function fullError(ctx) {
  return fail(`Room ${ctx.game.gameName} sudah penuh.`);
}

// Undang satu teman (atau anggota grup) ke room pengirim.
function inviteFriend(socket, targetUserId) {
  const ctx = resolveContext(socket);
  if (ctx.error) return fail(ctx.error);
  if (ctx.seats.used >= ctx.seats.max) return fullError(ctx);
  if (!targetUserId || targetUserId === ctx.senderUserId) return fail('Target undangan tidak valid.');
  if (ctx.game.getUserIds(ctx.room).includes(targetUserId)) {
    return fail('Pemain tersebut sudah berada di dalam room.');
  }
  if (ctx.groupId) {
    if (!social.isGroupMember(ctx.groupId, targetUserId)) {
      return fail('Hanya anggota grup yang dapat diundang ke match grup ini.');
    }
  } else if (!social.areFriends(ctx.senderUserId, targetUserId)) {
    return fail('Kamu hanya dapat mengundang pemain yang sudah menjadi teman.');
  }
  if (!social.isUserOnline(targetUserId)) return fail('Teman sedang offline.');

  social.emitToUser(targetUserId, 'room:invite', invitePayload(ctx));
  return { ok: true };
}

// Undang semua teman online (atau anggota grup online bila room terkait grup) yang belum ada di room.
// Dibatasi sejumlah kursi yang masih kosong dan BULK_INVITE_LIMIT.
function inviteOnlineFriends(socket) {
  const ctx = resolveContext(socket);
  if (ctx.error) return fail(ctx.error);
  const seatsLeft = Math.max(0, ctx.seats.max - ctx.seats.used);
  if (seatsLeft === 0) return fullError(ctx);

  let pool;
  if (ctx.groupId) {
    const detail = social.getGroupDetail(ctx.groupId, ctx.senderUserId);
    if (!detail || detail.error) return fail('Gagal memuat daftar anggota grup.');
    pool = detail.group?.members || [];
  } else {
    pool = social.listFriendSummaries(ctx.senderUserId).friends || [];
  }

  const inRoom = new Set(ctx.game.getUserIds(ctx.room));
  const targets = pool
    .filter(u => u?.userId && u.userId !== ctx.senderUserId && !inRoom.has(u.userId) && social.isUserOnline(u.userId))
    .slice(0, Math.min(BULK_INVITE_LIMIT, seatsLeft));

  const payload = invitePayload(ctx);
  for (const target of targets) social.emitToUser(target.userId, 'room:invite', payload);
  return { ok: true, invitedCount: targets.length, invitedNames: targets.map(t => t.name) };
}

// Kirim teks berisi link room ke grup (target.type 'group') atau chat pribadi teman ('dm').
// baseUrl adalah origin publik aplikasi; tanpa itu link tidak bisa dibuat.
async function shareRoomToChat(socket, target, { baseUrl } = {}) {
  const ctx = resolveContext(socket);
  if (ctx.error) return fail(ctx.error);
  if (!target || typeof target !== 'object' || !target.id) return fail('Tujuan link tidak valid.');
  if (!baseUrl) return fail('Link room belum bisa dibuat di server ini.');

  const game = ctx.game;
  const url = `${baseUrl}/?game=${encodeURIComponent(game.linkGame)}&room=${encodeURIComponent(ctx.code)}`;
  const sender = social.userSummary(ctx.senderUserId);
  const text = `${sender?.name || 'Temanmu'} mengajakmu main ${game.gameName} di PlayGo! Masuk room: ${ctx.code}\n${url}`;

  let result;
  if (target.type === 'group') {
    result = await social.sendGroupServerTextMessage(String(target.id), ctx.senderUserId, { text });
  } else if (target.type === 'dm') {
    result = await social.sendDirectServerTextMessage(ctx.senderUserId, String(target.id), { text });
  } else {
    return fail('Tujuan link tidak valid.');
  }
  if (result?.error) return fail(result.error);
  return { ok: true, url };
}

module.exports = {
  registerInviteGame,
  inviteFriend,
  inviteOnlineFriends,
  shareRoomToChat,
  BULK_INVITE_LIMIT
};
