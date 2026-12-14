// Penyimpanan & logika fitur sosial: pertemanan, grup, undangan grup, chat (teks, foto, voice note, match),
// dan query leaderboard per anggota grup dari tabel leaderboard tunggal. Terintegrasi dengan PostgreSQL & MinIO S3.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const coreDb = require('../../core/db');
const leaderboard = require('../leaderboard');
const storage = require('../../core/lib/storage');
const media = require('../../core/lib/media');
const emailNotifications = require('../email/notifications');

const LOCAL_SOCIAL_FILE = path.join(coreDb.DATA_DIR, 'jakludo-social.json');

const state = {
  friendships: new Map(),      // "low:high" -> { userLow, userHigh, requesterId, status, createdAt, updatedAt }
  directMessages: new Map(),   // "low:high" -> Array<dmRow> (urut lama -> baru)
  groups: new Map(),           // groupId -> { id, name, ownerId, createdAt }
  groupMembers: new Map(),     // groupId -> Map<userId, { groupId, userId, role, joinedAt }>
  groupInvites: new Map(),     // inviteId -> { id, groupId, inviterId, inviteeId, createdAt }
  groupMessages: new Map(),    // groupId -> Array<msgRow> (urut lama -> baru)
  groupChatKeys: new Map()     // groupId -> Array<entri kunci grup> (lihat "KUNCI GRUP")
};

// Kehadiran online per userId -> Set<socketId>
const onlineSockets = new Map();
// Cache audio MP3 siap putar di memori (maks 30 pesan terakhir) agar playback cepat & mendukung Range request
const audioPlayCache = new Map();
// Cache buffer avatar di memori (maks 100 avatar) agar pemuatan foto profil instan
const avatarBufferCache = new Map();

function pairKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function pairOrder(a, b) {
  return a < b ? [a, b] : [b, a];
}

// Riwayat chat (direct_messages dan group_messages). Dengan PostgreSQL, pesan dibaca per percakapan lewat query
// (indeks direct_messages_pair_time_idx dan group_messages_group_time_idx) dan tidak dimuat ke memori saat start.
// Tanpa PostgreSQL (mode lokal/tes), pesan tetap ada di state.directMessages dan state.groupMessages.
function usesPgChat() {
  return Boolean(coreDb.getPool());
}

// Stempel waktu pesan naik ketat dalam satu proses. Dengan begitu urutan (created_at, id) di PostgreSQL
// sama dengan urutan kirim, walaupun dua pesan jatuh pada milidetik yang sama.
let lastMessageStamp = 0;
function nextMessageStamp() {
  lastMessageStamp = Math.max(Date.now(), lastMessageStamp + 1);
  return lastMessageStamp;
}

function dmFromRow(r) {
  return {
    id: r.id,
    pairKey: r.pair_key || pairKey(r.sender_id, r.recipient_id),
    senderId: r.sender_id,
    recipientId: r.recipient_id,
    type: r.type,
    text: r.text || '',
    mediaKey: r.media_key || null,
    mediaMime: r.media_mime || null,
    mediaSize: r.media_size ? Number(r.media_size) : null,
    mediaWidth: r.media_width ? Number(r.media_width) : null,
    mediaHeight: r.media_height ? Number(r.media_height) : null,
    mediaDurationMs: r.media_duration_ms ? Number(r.media_duration_ms) : null,
    replyToId: r.reply_to_id || null,
    enc: Number(r.enc || 0),
    encIv: r.enc_iv || null,
    senderKeyVersion: r.sender_key_version == null ? null : Number(r.sender_key_version),
    recipientKeyVersion: r.recipient_key_version == null ? null : Number(r.recipient_key_version),
    createdAt: Number(r.created_at)
  };
}

function groupMsgFromRow(r) {
  return {
    id: r.id,
    groupId: r.group_id,
    senderId: r.sender_id || null,
    type: r.type,
    text: r.text || '',
    mediaKey: r.media_key || null,
    mediaMime: r.media_mime || null,
    mediaSize: r.media_size ? Number(r.media_size) : null,
    mediaWidth: r.media_width ? Number(r.media_width) : null,
    mediaHeight: r.media_height ? Number(r.media_height) : null,
    mediaDurationMs: r.media_duration_ms ? Number(r.media_duration_ms) : null,
    matchCode: r.match_code || null,
    replyToId: r.reply_to_id || null,
    enc: r.enc ? 1 : 0,
    encIv: r.enc_iv || null,
    groupKeyVersion: r.group_key_version == null ? null : Number(r.group_key_version),
    createdAt: Number(r.created_at)
  };
}

// Halaman dari memori. before tidak ditemukan berarti halaman terbaru (perilaku lama, tidak diubah).
function pageInMemory(all, before, cap) {
  let endIdx = all.length;
  if (before) {
    const foundIdx = all.findIndex(m => m.id === before);
    if (foundIdx !== -1) endIdx = foundIdx;
  }
  const startIdx = Math.max(0, endIdx - cap);
  return { rows: all.slice(startIdx, endIdx), hasMore: startIdx > 0 };
}

// Halaman dari PostgreSQL: cap+1 baris terbaru sebelum (created_at, id) milik `before`, lalu dibalik ke urut lama -> baru.
// Baris ekstra (yang paling lama) hanya dipakai untuk menentukan hasMore. Tabel dan kolom berasal dari kode, bukan input.
async function pageRowsPg(table, scopeColumn, scopeValue, before, cap, mapRow) {
  const pool = coreDb.getPool();
  const params = [scopeValue];
  let where = `${scopeColumn} = $1`;
  if (before) {
    const anchor = await pool.query(
      `SELECT created_at, id FROM ${table} WHERE ${scopeColumn} = $1 AND id = $2`,
      [scopeValue, before]
    );
    if (anchor.rows[0]) {
      params.push(anchor.rows[0].created_at, anchor.rows[0].id);
      where += ' AND (created_at, id) < ($2, $3)';
    }
  }
  params.push(cap + 1);
  const { rows } = await pool.query(
    `SELECT * FROM ${table} WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
    params
  );
  return { rows: rows.slice(0, cap).reverse().map(mapRow), hasMore: rows.length > cap };
}

// Pesan yang dibalas, dicari dalam satu percakapan. Hasil: Map id -> baris pesan (yang ditemukan saja).
async function replyTargetsDirect(pk, replyIds) {
  const want = new Set(replyIds.filter(Boolean));
  const found = new Map();
  if (want.size === 0) return found;
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      'SELECT * FROM direct_messages WHERE pair_key = $1 AND id = ANY($2::text[])',
      [pk, [...want]]
    );
    for (const r of rows) found.set(r.id, dmFromRow(r));
  } else {
    for (const m of state.directMessages.get(pk) || []) {
      if (want.has(m.id)) found.set(m.id, m);
    }
  }
  return found;
}

async function replyTargetsGroup(groupId, replyIds) {
  const want = new Set(replyIds.filter(Boolean));
  const found = new Map();
  if (want.size === 0) return found;
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      'SELECT * FROM group_messages WHERE group_id = $1 AND id = ANY($2::text[])',
      [groupId, [...want]]
    );
    for (const r of rows) found.set(r.id, groupMsgFromRow(r));
  } else {
    for (const m of state.groupMessages.get(groupId) || []) {
      if (want.has(m.id)) found.set(m.id, m);
    }
  }
  return found;
}

// Pesan terakhir tiap percakapan, satu query untuk semua. Hasil: Map pairKey -> baris pesan.
async function lastDirectMessageMap(pairKeys) {
  const out = new Map();
  if (pairKeys.length === 0) return out;
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (pair_key) * FROM direct_messages
       WHERE pair_key = ANY($1::text[])
       ORDER BY pair_key, created_at DESC, id DESC`,
      [pairKeys]
    );
    for (const r of rows) out.set(r.pair_key, dmFromRow(r));
  } else {
    for (const pk of pairKeys) {
      const list = state.directMessages.get(pk);
      if (list && list.length > 0) out.set(pk, list[list.length - 1]);
    }
  }
  return out;
}

// Pesan terakhir tiap grup, satu query untuk semua. Hasil: Map groupId -> baris pesan.
async function lastGroupMessageMap(groupIds) {
  const out = new Map();
  if (groupIds.length === 0) return out;
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (group_id) * FROM group_messages
       WHERE group_id = ANY($1::text[])
       ORDER BY group_id, created_at DESC, id DESC`,
      [groupIds]
    );
    for (const r of rows) out.set(r.group_id, groupMsgFromRow(r));
  } else {
    for (const groupId of groupIds) {
      const list = state.groupMessages.get(groupId);
      if (list && list.length > 0) out.set(groupId, list[list.length - 1]);
    }
  }
  return out;
}

// Kunci media semua pesan grup (dibaca sebelum grup dihapus, karena baris pesannya ikut terhapus).
async function groupMediaKeys(groupId) {
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      'SELECT media_key FROM group_messages WHERE group_id = $1 AND media_key IS NOT NULL',
      [groupId]
    );
    return rows.map(r => r.media_key);
  }
  return (state.groupMessages.get(groupId) || []).filter(m => m.mediaKey).map(m => m.mediaKey);
}

// Pesan voice note satu percakapan (dicari berdasarkan id, hanya tipe audio).
async function findAudioDirectMessage(messageId) {
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query("SELECT * FROM direct_messages WHERE id = $1 AND type = 'audio'", [messageId]);
    return rows[0] ? dmFromRow(rows[0]) : null;
  }
  for (const list of state.directMessages.values()) {
    const m = list.find(item => item.id === messageId && item.type === 'audio');
    if (m) return m;
  }
  return null;
}

async function findAudioGroupMessage(groupId, messageId) {
  const pool = coreDb.getPool();
  if (pool) {
    const { rows } = await pool.query(
      "SELECT * FROM group_messages WHERE group_id = $1 AND id = $2 AND type = 'audio'",
      [groupId, messageId]
    );
    return rows[0] ? groupMsgFromRow(rows[0]) : null;
  }
  const list = state.groupMessages.get(groupId) || [];
  return list.find(m => m.id === messageId && m.type === 'audio') || null;
}

function persistLocalSocial() {
  if (coreDb.getPool()) return;
  try {
    const dump = {
      friendships: Array.from(state.friendships.values()),
      directMessages: Array.from(state.directMessages.values()).flat(),
      groups: Array.from(state.groups.values()),
      groupMembers: Array.from(state.groupMembers.values()).flatMap(m => Array.from(m.values())),
      groupInvites: Array.from(state.groupInvites.values()),
      groupMessages: Array.from(state.groupMessages.values()).flat(),
      groupChatKeys: Array.from(state.groupChatKeys.values()).flat()
    };
    fs.writeFileSync(LOCAL_SOCIAL_FILE, JSON.stringify(dump));
  } catch (err) {
    console.error('[SOCIAL LOCAL]', err.message);
  }
}

function bootstrapLocalSocial() {
  if (!fs.existsSync(LOCAL_SOCIAL_FILE)) return;
  try {
    const dump = JSON.parse(fs.readFileSync(LOCAL_SOCIAL_FILE, 'utf8'));
    for (const f of dump.friendships || []) {
      state.friendships.set(pairKey(f.userLow, f.userHigh), f);
    }
    for (const dm of dump.directMessages || []) {
      const pk = dm.pairKey || pairKey(dm.senderId, dm.recipientId);
      if (!state.directMessages.has(pk)) state.directMessages.set(pk, []);
      state.directMessages.get(pk).push(dm);
    }
    for (const list of state.directMessages.values()) {
      list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    }
    for (const g of dump.groups || []) {
      state.groups.set(g.id, { chatKeyVersion: 0, chatKeyRotationPending: false, ...g });
      if (!state.groupMembers.has(g.id)) state.groupMembers.set(g.id, new Map());
      if (!state.groupMessages.has(g.id)) state.groupMessages.set(g.id, []);
    }
    for (const m of dump.groupMembers || []) {
      if (!state.groupMembers.has(m.groupId)) state.groupMembers.set(m.groupId, new Map());
      state.groupMembers.get(m.groupId).set(m.userId, m);
    }
    for (const inv of dump.groupInvites || []) {
      state.groupInvites.set(inv.id, inv);
    }
    for (const k of dump.groupChatKeys || []) {
      if (!state.groupChatKeys.has(k.groupId)) state.groupChatKeys.set(k.groupId, []);
      state.groupChatKeys.get(k.groupId).push(k);
    }
    for (const msg of dump.groupMessages || []) {
      if (!state.groupMessages.has(msg.groupId)) state.groupMessages.set(msg.groupId, []);
      state.groupMessages.get(msg.groupId).push(msg);
    }
    for (const list of state.groupMessages.values()) {
      list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    }
  } catch {
    // Abaikan jika gagal dibaca
  }
}

bootstrapLocalSocial();

async function hydrateFromPostgres() {
  const pool = coreDb.getPool();
  if (!pool) return;

  state.friendships.clear();
  state.directMessages.clear();
  state.groups.clear();
  state.groupMembers.clear();
  state.groupInvites.clear();
  state.groupMessages.clear();
  state.groupChatKeys.clear();

  // Riwayat chat tidak dimuat di sini. Pesan dibaca per percakapan saat dibutuhkan (lihat usesPgChat).
  const [friendsRes, groupsRes, membersRes, invitesRes, groupKeysRes] = await Promise.all([
    pool.query('SELECT * FROM friendships'),
    pool.query('SELECT * FROM groups'),
    pool.query('SELECT * FROM group_members'),
    pool.query('SELECT * FROM group_invites'),
    pool.query('SELECT * FROM group_chat_keys')
  ]);

  for (const r of friendsRes.rows) {
    state.friendships.set(pairKey(r.user_low, r.user_high), {
      userLow: r.user_low,
      userHigh: r.user_high,
      requesterId: r.requester_id,
      status: r.status,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    });
  }
  for (const r of groupsRes.rows) {
    state.groups.set(r.id, {
      id: r.id,
      name: r.name,
      ownerId: r.owner_id,
      avatar: r.avatar || null,
      createdAt: Number(r.created_at),
      chatKeyVersion: Number(r.chat_key_version || 0),
      chatKeyRotationPending: Boolean(r.chat_key_rotation_pending)
    });
    state.groupMembers.set(r.id, new Map());
  }
  for (const r of groupKeysRes.rows) {
    if (!state.groupChatKeys.has(r.group_id)) state.groupChatKeys.set(r.group_id, []);
    state.groupChatKeys.get(r.group_id).push(groupKeyRowFromDb(r));
  }
  for (const r of membersRes.rows) {
    if (!state.groupMembers.has(r.group_id)) state.groupMembers.set(r.group_id, new Map());
    state.groupMembers.get(r.group_id).set(r.user_id, {
      groupId: r.group_id,
      userId: r.user_id,
      role: r.role,
      joinedAt: Number(r.joined_at)
    });
  }
  for (const r of invitesRes.rows) {
    state.groupInvites.set(r.id, {
      id: r.id,
      groupId: r.group_id,
      inviterId: r.inviter_id,
      inviteeId: r.invitee_id,
      createdAt: Number(r.created_at)
    });
  }
}

// ==========================================
// KEHADIRAN ONLINE & ROOM SOCKET.IO
// ==========================================

// Socket.IO server dipasang dari server/index.js lewat init(io), bersamaan dengan ludo.init(io).
// Sebelum itu null, sama seperti io Ludo sebelum init.
let socketServer = null;

function init(io) {
  socketServer = io;
}

function getIo() {
  return socketServer;
}

function isUserOnline(userId) {
  const set = onlineSockets.get(userId);
  return Boolean(set && set.size > 0);
}

function userSummary(userId) {
  if (!userId) return null;
  const u = usersApi().findUserById(userId);
  if (!u) return null;
  return {
    userId: u.id,
    username: u.username,
    name: u.name,
    avatar: u.avatar || '🎯',
    online: isUserOnline(u.id)
  };
}

function emitToUser(userId, event, payload = {}) {
  const io = getIo();
  if (!io || !userId) return;
  if (event === 'friends:changed' && (!payload || Object.keys(payload).length === 0)) {
    listFriends(userId)
      .then(data => io.to(`user:${userId}`).emit(event, data))
      .catch(err => console.error('[SOCIAL] friends:changed', err.message));
    return;
  }
  if (event === 'groups:changed' && (!payload || Object.keys(payload).length === 0)) {
    Promise.resolve(listUserGroups(userId))
      .then(grpData => {
        const invData = listUserGroupInvites(userId);
        io.to(`user:${userId}`).emit(event, { ...grpData, ...invData });
      })
      .catch(() => {
        io.to(`user:${userId}`).emit(event, {});
      });
    return;
  }
  io.to(`user:${userId}`).emit(event, payload);
}

function emitToGroup(groupId, event, payload = {}) {
  const io = getIo();
  if (!io || !groupId) return;
  if (event === 'groups:changed' && (!payload || Object.keys(payload).length === 0)) {
    const members = state.groupMembers.get(groupId);
    if (members) {
      for (const uid of members.keys()) {
        emitToUser(uid, 'groups:changed');
      }
    }
    return;
  }
  io.to(`group:${groupId}`).emit(event, payload);
}

function joinUserSocketsToGroup(userId, groupId) {
  const io = getIo();
  const sockets = onlineSockets.get(userId);
  if (!io || !sockets) return;
  for (const sid of sockets) {
    const sock = io.sockets.sockets.get(sid);
    if (sock) sock.join(`group:${groupId}`);
  }
}

function leaveUserSocketsFromGroup(userId, groupId) {
  const io = getIo();
  const sockets = onlineSockets.get(userId);
  if (!io || !sockets) return;
  for (const sid of sockets) {
    const sock = io.sockets.sockets.get(sid);
    if (sock) sock.leave(`group:${groupId}`);
  }
}

function notifyAcceptedFriendsPresence(userId) {
  for (const f of state.friendships.values()) {
    if (f.status !== 'accepted') continue;
    if (f.userLow === userId) emitToUser(f.userHigh, 'friends:changed');
    else if (f.userHigh === userId) emitToUser(f.userLow, 'friends:changed');
  }
}

function identifySocket(socket, token) {
  const user = typeof token === 'string' ? authApi().getUserByToken(token) : null;
  if (!user) return null;

  if (socket.data.userId && socket.data.userId !== user.id) {
    detachSocket(socket);
  }

  const wasOnline = isUserOnline(user.id);
  socket.data.userId = user.id;
  if (!onlineSockets.has(user.id)) onlineSockets.set(user.id, new Set());
  onlineSockets.get(user.id).add(socket.id);

  socket.join(`user:${user.id}`);
  for (const [groupId, members] of state.groupMembers.entries()) {
    if (members.has(user.id)) socket.join(`group:${groupId}`);
  }

  if (!wasOnline) notifyAcceptedFriendsPresence(user.id);

  // Kirim snapshot awal via WebSocket agar klien tidak perlu spam HTTP fetch
  Promise.all([listFriends(user.id), listUserGroups(user.id)])
    .then(([friendData, grpData]) => {
      socket.emit('social:sync', {
        ...friendData,
        ...grpData,
        ...listUserGroupInvites(user.id)
      });
    })
    .catch(() => {});

  return user;
}

function detachSocket(socket) {
  const userId = socket.data?.userId;
  if (!userId) return;

  socket.leave(`user:${userId}`);
  for (const groupId of state.groupMembers.keys()) {
    socket.leave(`group:${groupId}`);
  }
  delete socket.data.userId;

  const set = onlineSockets.get(userId);
  if (set) {
    set.delete(socket.id);
    if (set.size === 0) {
      onlineSockets.delete(userId);
      notifyAcceptedFriendsPresence(userId);
    }
  }
}

// ==========================================
// PERTEMANAN (FRIENDS)
// ==========================================

function areFriends(userA, userB) {
  if (!userA || !userB || userA === userB) return false;
  const f = state.friendships.get(pairKey(userA, userB));
  return Boolean(f && f.status === 'accepted');
}

// Daftar teman tanpa pesan terakhir. Dipakai jalur yang tidak butuh riwayat (misalnya undangan room Ludo).
function listFriendSummaries(userId) {
  const friends = [];
  const incoming = [];
  const outgoing = [];

  for (const f of state.friendships.values()) {
    if (f.userLow !== userId && f.userHigh !== userId) continue;
    const otherId = f.userLow === userId ? f.userHigh : f.userLow;
    const summary = userSummary(otherId);
    if (!summary) continue;

    if (f.status === 'accepted') {
      friends.push({ ...summary });
    } else if (f.requesterId === userId) {
      outgoing.push({ ...summary, requestedAt: new Date(f.createdAt).toISOString() });
    } else {
      incoming.push({ ...summary, requestedAt: new Date(f.createdAt).toISOString() });
    }
  }

  friends.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  return { friends, incoming, outgoing };
}

// Daftar teman dengan pesan terakhir tiap teman (satu query untuk semua teman).
async function listFriends(userId) {
  const list = listFriendSummaries(userId);
  const lastByPair = await lastDirectMessageMap(list.friends.map(f => pairKey(userId, f.userId)));
  list.friends = list.friends.map(f => {
    const raw = lastByPair.get(pairKey(userId, f.userId)) || null;
    const lastMessage = raw
      ? {
          id: raw.id,
          senderId: raw.senderId,
          type: raw.type,
          text: raw.text || '',
          enc: raw.enc ? 1 : 0,
          encIv: raw.encIv || null,
          createdAt: new Date(raw.createdAt).toISOString()
        }
      : null;
    return { ...f, lastMessage };
  });
  return list;
}

function requestFriend(userId, rawUsername) {
  const clean = String(rawUsername || '').trim().replace(/^@/, '');
  if (!clean) return { error: 'Username teman wajib diisi.' };

  const target = usersApi().findUserByUsername(clean);
  if (!target) return { error: `Pengguna @${clean} tidak ditemukan.` };
  if (target.id === userId) return { error: 'Tidak bisa menambahkan diri sendiri sebagai teman.' };

  const [userLow, userHigh] = pairOrder(userId, target.id);
  const key = `${userLow}:${userHigh}`;
  const existing = state.friendships.get(key);
  const now = Date.now();

  if (existing) {
    if (existing.status === 'accepted') {
      return { error: `Kamu dan @${target.username} sudah berteman.` };
    }
    if (existing.requesterId === userId) {
      return { error: `Permintaan pertemanan ke @${target.username} sudah dikirim.` };
    }
    // Lawan sudah lebih dulu mengirim permintaan ke kita -> otomatis terima!
    existing.status = 'accepted';
    existing.updatedAt = now;
    persistLocalSocial();
    coreDb.execPg(
      'UPDATE friendships SET status = $1, updated_at = $2 WHERE user_low = $3 AND user_high = $4',
      ['accepted', now, userLow, userHigh]
    );
    emitToUser(userId, 'friends:changed');
    emitToUser(target.id, 'friends:changed');
    emitToUser(target.id, 'friend:accepted', { by: userSummary(userId) });
    emailNotifications.notifyFriendAccepted({ accepterId: userId, requesterId: target.id });
    return { status: 'accepted', user: userSummary(target.id) };
  }

  const row = {
    userLow,
    userHigh,
    requesterId: userId,
    status: 'pending',
    createdAt: now,
    updatedAt: now
  };
  state.friendships.set(key, row);
  persistLocalSocial();
  coreDb.execPg(
    `INSERT INTO friendships (user_low, user_high, requester_id, status, created_at, updated_at)
     VALUES ($1, $2, $3, 'pending', $4, $5)
     ON CONFLICT (user_low, user_high) DO UPDATE SET
       requester_id = EXCLUDED.requester_id,
       status = EXCLUDED.status,
       updated_at = EXCLUDED.updated_at`,
    [userLow, userHigh, userId, now, now]
  );

  emitToUser(userId, 'friends:changed');
  emitToUser(target.id, 'friends:changed');
  emitToUser(target.id, 'friend:request', { from: userSummary(userId) });
  emailNotifications.notifyFriendRequest({ requesterId: userId, targetUserId: target.id, createdAt: now });
  return { status: 'pending', user: userSummary(target.id) };
}

function acceptFriend(userId, otherUserId) {
  if (!otherUserId || otherUserId === userId) return { error: 'Pengguna tidak valid.' };
  const [userLow, userHigh] = pairOrder(userId, otherUserId);
  const key = `${userLow}:${userHigh}`;
  const existing = state.friendships.get(key);

  if (!existing || existing.status !== 'pending' || existing.requesterId !== otherUserId) {
    return { error: 'Permintaan pertemanan tidak ditemukan.' };
  }

  existing.status = 'accepted';
  existing.updatedAt = Date.now();
  persistLocalSocial();
  coreDb.execPg(
    'UPDATE friendships SET status = $1, updated_at = $2 WHERE user_low = $3 AND user_high = $4',
    ['accepted', existing.updatedAt, userLow, userHigh]
  );

  emitToUser(userId, 'friends:changed');
  emitToUser(otherUserId, 'friends:changed');
  emitToUser(otherUserId, 'friend:accepted', { by: userSummary(userId) });
  emailNotifications.notifyFriendAccepted({ accepterId: userId, requesterId: otherUserId });
  return { success: true };
}

function removeFriend(userId, otherUserId) {
  if (!otherUserId || otherUserId === userId) return { error: 'Pengguna tidak valid.' };
  const [userLow, userHigh] = pairOrder(userId, otherUserId);
  const key = `${userLow}:${userHigh}`;
  if (!state.friendships.delete(key)) {
    return { error: 'Data pertemanan tidak ditemukan.' };
  }
  persistLocalSocial();
  coreDb.execPg('DELETE FROM friendships WHERE user_low = $1 AND user_high = $2', [userLow, userHigh]);
  emitToUser(userId, 'friends:changed');
  emitToUser(otherUserId, 'friends:changed');
  return { success: true };
}

function listAllPendingFriendRequests() {
  const list = [];
  for (const f of state.friendships.values()) {
    if (f.status !== 'pending' || !f.requesterId) continue;
    const targetUserId = f.userLow === f.requesterId ? f.userHigh : f.userLow;
    if (!targetUserId || targetUserId === f.requesterId) continue;
    list.push({
      requesterId: f.requesterId,
      targetUserId,
      createdAt: Number(f.createdAt) || 0,
      updatedAt: Number(f.updatedAt) || Number(f.createdAt) || 0
    });
  }
  list.sort((a, b) => a.createdAt - b.createdAt);
  return list;
}

// ==========================================
// GRUP & ANGGOTA
// ==========================================

function validateGroupName(name) {
  const clean = String(name || '').trim();
  if (clean.length < 3 || clean.length > 40) {
    return { valid: false, error: 'Nama grup harus berisi 3 sampai 40 karakter.' };
  }
  return { valid: true, cleanName: clean };
}

function isGroupMember(groupId, userId) {
  if (!groupId || !userId) return false;
  return Boolean(state.groupMembers.get(groupId)?.has(userId));
}

function getMemberRole(groupId, userId) {
  return state.groupMembers.get(groupId)?.get(userId)?.role || null;
}

function getGroupBasic(groupId) {
  const g = state.groups.get(groupId);
  return g ? { id: g.id, name: g.name, avatar: g.avatar || null } : null;
}

// Balasan hanya sah bila pesan yang dibalas ada di percakapan yang sama. Selain itu balasan diabaikan (null).
// lookup(ids) mengembalikan Map id -> baris pesan yang ditemukan.
async function resolveReplyId(lookup, replyToId) {
  if (!replyToId) return null;
  const cleanId = String(replyToId).trim();
  if (!cleanId) return null;
  const found = await lookup([cleanId]);
  return found.has(cleanId) ? cleanId : null;
}

function buildReplySummary(target, replyToId) {
  if (!replyToId) return null;
  if (!target) {
    return { id: replyToId, type: 'text', senderId: null, sender: null, text: '', enc: 0, encIv: null, groupKeyVersion: null };
  }
  const sender = target.senderId ? userSummary(target.senderId) : null;
  // Pesan terenkripsi: text berisi ciphertext utuh, klien yang membuka. Tidak boleh dipotong.
  const isEnc = Number(target.enc || 0) === 1;
  let snippet = isEnc ? String(target.text || '') : String(target.text || '').trim().slice(0, 120);
  if (!snippet && !isEnc) {
    if (target.type === 'image') snippet = '📷 Foto';
    else if (target.type === 'audio') snippet = '🎤 Voice note';
    else if (target.type === 'match') snippet = '🎲 Match Grup';
  }
  return {
    id: target.id,
    type: target.type,
    senderId: target.senderId || null,
    sender,
    text: snippet,
    enc: isEnc ? 1 : 0,
    encIv: isEnc ? target.encIv || null : null,
    groupKeyVersion: target.groupKeyVersion ?? null
  };
}

// Format pesan grup untuk klien. replyTargets: Map id -> baris pesan yang dibalas (dari replyTargetsGroup).
async function formatGroupMessage(msg, replyTargets) {
  if (!msg) return null;
  let mediaObj = null;
  if (msg.mediaKey) {
    const url = await storage.signMediaUrl(msg.mediaKey);
    mediaObj = {
      url,
      streamUrl: msg.type === 'audio' ? `/api/groups/${msg.groupId}/messages/${msg.id}/audio` : null,
      mime: msg.mediaMime || 'application/octet-stream',
      size: msg.mediaSize || 0,
      width: msg.mediaWidth ?? null,
      height: msg.mediaHeight ?? null,
      durationMs: msg.mediaDurationMs ?? null
    };
  }
  const replyTo = msg.replyToId
    ? buildReplySummary(replyTargets?.get(msg.replyToId) || null, msg.replyToId)
    : null;
  let matchObj = null;
  if (msg.matchCode) {
    const rawCode = String(msg.matchCode);
    const sepIdx = rawCode.indexOf(':');
    const gameType = sepIdx !== -1 ? rawCode.slice(0, sepIdx) : (msg.matchGameType || 'ludo');
    const cleanCode = sepIdx !== -1 ? rawCode.slice(sepIdx + 1) : rawCode;
    const cleanGameType = gameType === 'quiz' ? 'quiz' : gameType === 'snakes' ? 'snakes' : 'ludo';
    matchObj = {
      code: cleanCode,
      gameType: cleanGameType,
      gameName:
        cleanGameType === 'quiz'
          ? 'Monster Quiz Battle'
          : cleanGameType === 'snakes'
          ? 'Ular Tangga'
          : 'JakLudo'
    };
  }
  return {
    id: msg.id,
    groupId: msg.groupId,
    type: msg.type,
    sender: msg.senderId ? userSummary(msg.senderId) : null,
    text: msg.text || '',
    media: mediaObj,
    match: matchObj,
    replyToId: msg.replyToId || null,
    replyTo,
    enc: msg.enc ? 1 : 0,
    encIv: msg.encIv || null,
    groupKeyVersion: msg.groupKeyVersion ?? null,
    createdAt: new Date(msg.createdAt).toISOString()
  };
}

// Format banyak pesan satu grup dengan satu pencarian balasan.
async function formatGroupMessages(groupId, rows) {
  const replyTargets = await replyTargetsGroup(groupId, rows.map(r => r.replyToId));
  return Promise.all(rows.map(r => formatGroupMessage(r, replyTargets)));
}

// Menulis satu pesan grup. Di PostgreSQL baris ditulis dan ditunggu selesai sebelum pesan dikirim ke klien,
// supaya pembacaan berikutnya pasti melihatnya.
// enc: null untuk pesan plaintext (sistem, match, undangan room, media). Pesan teks pemain memberi { iv, keyVersion }.
async function appendRawGroupMessage({ groupId, senderId = null, type, text = '', mediaKey = null, mediaMime = null, mediaSize = null, mediaWidth = null, mediaHeight = null, mediaDurationMs = null, matchCode = null, replyToId = null, enc = null }) {
  const id = 'msg_' + crypto.randomUUID();
  const createdAt = nextMessageStamp();
  const row = {
    id,
    groupId,
    senderId,
    type,
    text: enc ? String(text) : String(text || '').slice(0, 1000),
    mediaKey,
    mediaMime,
    mediaSize,
    mediaWidth,
    mediaHeight,
    mediaDurationMs,
    matchCode,
    replyToId: replyToId || null,
    enc: enc ? 1 : 0,
    encIv: enc ? enc.iv : null,
    groupKeyVersion: enc ? enc.keyVersion : null,
    createdAt
  };
  if (!usesPgChat()) {
    if (!state.groupMessages.has(groupId)) state.groupMessages.set(groupId, []);
    state.groupMessages.get(groupId).push(row);
    persistLocalSocial();
  }

  await coreDb.execPg(
    `INSERT INTO group_messages
      (id, group_id, sender_id, type, text, media_key, media_mime, media_size, media_width, media_height, media_duration_ms, match_code, reply_to_id, created_at,
       enc, enc_iv, group_key_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      id,
      groupId,
      senderId,
      type,
      row.text,
      mediaKey,
      mediaMime,
      mediaSize,
      mediaWidth,
      mediaHeight,
      mediaDurationMs,
      matchCode,
      row.replyToId,
      createdAt,
      row.enc,
      row.encIv,
      row.groupKeyVersion
    ]
  );

  return row;
}

async function broadcastNewGroupMessage(row) {
  const [formatted] = await formatGroupMessages(row.groupId, [row]);
  emitToGroup(row.groupId, 'group:message', formatted);
  emitToGroup(row.groupId, 'groups:changed');
  return formatted;
}

async function listUserGroups(userId) {
  const mine = [];
  for (const [groupId, members] of state.groupMembers.entries()) {
    const me = members.get(userId);
    if (!me) continue;
    const g = state.groups.get(groupId);
    if (!g) continue;
    mine.push({ groupId, members, me, g });
  }

  const lastByGroup = await lastGroupMessageMap(mine.map(x => x.groupId));
  const summaries = [];
  for (const { groupId, members, me, g } of mine) {
    const lastRaw = lastByGroup.get(groupId) || null;
    const lastMessage = lastRaw ? (await formatGroupMessages(groupId, [lastRaw]))[0] : null;
    summaries.push({
      id: g.id,
      name: g.name,
      avatar: g.avatar || null,
      role: me.role,
      memberCount: members.size,
      createdAt: new Date(g.createdAt).toISOString(),
      lastMessage,
      _sortTime: lastRaw ? lastRaw.createdAt : g.createdAt
    });
  }
  summaries.sort((a, b) => b._sortTime - a._sortTime);
  for (const s of summaries) delete s._sortTime;
  return {
    groups: summaries,
    mediaEnabled: storage.isMediaEnabled()
  };
}

function getGroupDetail(groupId, userId) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  const membersMap = state.groupMembers.get(groupId);
  const myMember = membersMap?.get(userId);
  if (!myMember) return { error: 'Kamu bukan anggota grup ini.', status: 403 };

  const roleWeight = { owner: 0, admin: 1, member: 2 };
  const members = [];
  for (const m of membersMap.values()) {
    const summary = userSummary(m.userId);
    if (!summary) continue;
    members.push({
      ...summary,
      role: m.role,
      joinedAt: new Date(m.joinedAt).toISOString()
    });
  }
  members.sort((a, b) => (roleWeight[a.role] ?? 9) - (roleWeight[b.role] ?? 9) || a.name.localeCompare(b.name));

  const pendingInvites = [];
  for (const inv of state.groupInvites.values()) {
    if (inv.groupId !== groupId) continue;
    const invitee = userSummary(inv.inviteeId);
    const inviter = userSummary(inv.inviterId);
    if (!invitee || !inviter) continue;
    pendingInvites.push({
      id: inv.id,
      invitee,
      inviter,
      createdAt: new Date(inv.createdAt).toISOString()
    });
  }

  return {
    group: {
      id: g.id,
      name: g.name,
      avatar: g.avatar || null,
      ownerId: g.ownerId,
      role: myMember.role,
      createdAt: new Date(g.createdAt).toISOString(),
      members,
      pendingInvites
    }
  };
}

async function createGroup(userId, { name }) {
  const valid = validateGroupName(name);
  if (!valid.valid) return { error: valid.error };

  const creator = usersApi().findUserById(userId);
  if (!creator) return { error: 'Pengguna tidak ditemukan.' };

  const id = 'grp_' + crypto.randomUUID();
  const now = Date.now();
  const groupRow = { id, name: valid.cleanName, ownerId: userId, avatar: null, createdAt: now, chatKeyVersion: 0, chatKeyRotationPending: false };
  const memberRow = { groupId: id, userId, role: 'owner', joinedAt: now };

  state.groups.set(id, groupRow);
  state.groupMembers.set(id, new Map([[userId, memberRow]]));
  state.groupMessages.set(id, []);
  persistLocalSocial();

  await coreDb.execPgTransaction(async client => {
    await client.query(
      'INSERT INTO groups (id, name, owner_id, created_at) VALUES ($1, $2, $3, $4)',
      [id, valid.cleanName, userId, now]
    );
    await client.query(
      'INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)',
      [id, userId, 'owner', now]
    );
  });

  joinUserSocketsToGroup(userId, id);
  const sysMsg = await appendRawGroupMessage({
    groupId: id,
    senderId: userId,
    type: 'system',
    text: `🎉 Grup "${valid.cleanName}" dibuat oleh ${creator.name}.`
  });
  await broadcastNewGroupMessage(sysMsg);

  return getGroupDetail(id, userId);
}

async function renameGroup(groupId, actorId, { name }) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  const role = getMemberRole(groupId, actorId);
  if (role !== 'owner' && role !== 'admin') {
    return { error: 'Hanya owner atau admin yang dapat mengubah nama grup.', status: 403 };
  }
  const valid = validateGroupName(name);
  if (!valid.valid) return { error: valid.error };

  g.name = valid.cleanName;
  persistLocalSocial();
  coreDb.execPg('UPDATE groups SET name = $1 WHERE id = $2', [valid.cleanName, groupId]);

  const actor = usersApi().findUserById(actorId);
  const sysMsg = await appendRawGroupMessage({
    groupId,
    senderId: actorId,
    type: 'system',
    text: `✏️ ${actor?.name || 'Admin'} mengubah nama grup menjadi "${valid.cleanName}".`
  });
  await broadcastNewGroupMessage(sysMsg);
  emitToGroup(groupId, 'group:updated', { groupId });

  return getGroupDetail(groupId, actorId);
}

async function deleteGroup(groupId, actorId) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (g.ownerId !== actorId) {
    return { error: 'Hanya pembuat grup (owner) yang dapat menghapus grup.', status: 403 };
  }

  const members = Array.from(state.groupMembers.get(groupId)?.keys() || []);
  const mediaKeys = await groupMediaKeys(groupId);
  const invitedUsers = [];
  for (const [invId, inv] of state.groupInvites.entries()) {
    if (inv.groupId === groupId) {
      invitedUsers.push(inv.inviteeId);
      state.groupInvites.delete(invId);
    }
  }

  // Hapus file media & avatar grup di MinIO secara asinkron
  const grpAvatarKey = extractAvatarKey(g.avatar);
  if (grpAvatarKey) {
    avatarBufferCache.delete(grpAvatarKey);
    storage.deleteMedia(grpAvatarKey);
  }
  for (const key of mediaKeys) storage.deleteMedia(key);

  state.groups.delete(groupId);
  state.groupMembers.delete(groupId);
  state.groupMessages.delete(groupId);
  state.groupChatKeys.delete(groupId);
  persistLocalSocial();

  coreDb.execPg('DELETE FROM groups WHERE id = $1', [groupId]);

  emitToGroup(groupId, 'group:removed', { groupId });
  emitToGroup(groupId, 'groups:changed');
  for (const uid of members) leaveUserSocketsFromGroup(uid, groupId);
  for (const uid of invitedUsers) emitToUser(uid, 'groups:changed');

  return { success: true };
}

function inviteToGroup(groupId, inviterId, { username }) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, inviterId)) {
    return { error: 'Hanya anggota grup yang dapat mengundang pemain lain.', status: 403 };
  }

  const clean = String(username || '').trim().replace(/^@/, '');
  if (!clean) return { error: 'Username wajib diisi.' };
  const invitee = usersApi().findUserByUsername(clean);
  if (!invitee) return { error: `Pengguna @${clean} tidak ditemukan.` };

  if (isGroupMember(groupId, invitee.id)) {
    return { error: `@${invitee.username} sudah menjadi anggota grup ini.` };
  }
  for (const inv of state.groupInvites.values()) {
    if (inv.groupId === groupId && inv.inviteeId === invitee.id) {
      return { error: `@${invitee.username} sudah memiliki undangan yang menunggu konfirmasi.` };
    }
  }

  const id = 'ginv_' + crypto.randomUUID();
  const createdAt = Date.now();
  const row = { id, groupId, inviterId, inviteeId: invitee.id, createdAt };
  state.groupInvites.set(id, row);
  persistLocalSocial();

  coreDb.execPg(
    `INSERT INTO group_invites (id, group_id, inviter_id, invitee_id, created_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (group_id, invitee_id) DO NOTHING`,
    [id, groupId, inviterId, invitee.id, createdAt]
  );

  emitToUser(invitee.id, 'groups:changed');
  emitToUser(invitee.id, 'group:invite', {
    invite: {
      id,
      group: { id: g.id, name: g.name, avatar: g.avatar || null },
      inviter: userSummary(inviterId),
      createdAt: new Date(createdAt).toISOString()
    }
  });
  emitToGroup(groupId, 'group:updated', { groupId });

  return {
    invite: {
      id,
      invitee: userSummary(invitee.id),
      inviter: userSummary(inviterId),
      createdAt: new Date(createdAt).toISOString()
    }
  };
}

function listUserGroupInvites(userId) {
  const invites = [];
  for (const inv of state.groupInvites.values()) {
    if (inv.inviteeId !== userId) continue;
    const g = state.groups.get(inv.groupId);
    const members = state.groupMembers.get(inv.groupId);
    const inviter = userSummary(inv.inviterId);
    if (!g || !inviter) continue;
    invites.push({
      id: inv.id,
      group: { id: g.id, name: g.name, avatar: g.avatar || null, memberCount: members ? members.size : 1 },
      inviter,
      createdAt: new Date(inv.createdAt).toISOString()
    });
  }
  invites.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { invites };
}

async function acceptGroupInvite(inviteId, userId) {
  const inv = state.groupInvites.get(inviteId);
  if (!inv || inv.inviteeId !== userId) {
    return { error: 'Undangan grup tidak ditemukan atau sudah tidak berlaku.', status: 404 };
  }
  const g = state.groups.get(inv.groupId);
  if (!g) {
    state.groupInvites.delete(inviteId);
    return { error: 'Grup sudah tidak ada.', status: 404 };
  }

  state.groupInvites.delete(inviteId);
  const now = Date.now();
  if (!state.groupMembers.has(g.id)) state.groupMembers.set(g.id, new Map());
  state.groupMembers.get(g.id).set(userId, {
    groupId: g.id,
    userId,
    role: 'member',
    joinedAt: now
  });
  persistLocalSocial();

  await coreDb.execPgTransaction(async client => {
    await client.query('DELETE FROM group_invites WHERE id = $1', [inviteId]);
    await client.query(
      `INSERT INTO group_members (group_id, user_id, role, joined_at)
       VALUES ($1, $2, 'member', $3)
       ON CONFLICT (group_id, user_id) DO NOTHING`,
      [g.id, userId, now]
    );
  });

  joinUserSocketsToGroup(userId, g.id);
  const user = usersApi().findUserById(userId);
  const sysMsg = await appendRawGroupMessage({
    groupId: g.id,
    senderId: userId,
    type: 'system',
    text: `👋 ${user?.name || 'Pemain'} bergabung ke grup.`
  });
  await broadcastNewGroupMessage(sysMsg);
  emitToUser(userId, 'groups:changed');
  emitToGroup(g.id, 'group:updated', { groupId: g.id });

  return getGroupDetail(g.id, userId);
}

function declineGroupInvite(inviteId, userId) {
  const inv = state.groupInvites.get(inviteId);
  if (!inv || inv.inviteeId !== userId) {
    return { error: 'Undangan grup tidak ditemukan.', status: 404 };
  }
  state.groupInvites.delete(inviteId);
  persistLocalSocial();
  coreDb.execPg('DELETE FROM group_invites WHERE id = $1', [inviteId]);

  emitToUser(userId, 'groups:changed');
  emitToGroup(inv.groupId, 'group:updated', { groupId: inv.groupId });
  return { success: true };
}

async function setMemberRole(groupId, actorId, targetUserId, { role }) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (g.ownerId !== actorId) {
    return { error: 'Hanya pembuat grup (owner) yang dapat mengatur peran admin.', status: 403 };
  }
  if (targetUserId === actorId) {
    return { error: 'Peran owner tidak dapat diubah.' };
  }
  if (role !== 'admin' && role !== 'member') {
    return { error: 'Peran harus admin atau member.' };
  }

  const members = state.groupMembers.get(groupId);
  const target = members?.get(targetUserId);
  if (!target) return { error: 'Anggota tidak ditemukan di grup ini.', status: 404 };

  target.role = role;
  persistLocalSocial();
  coreDb.execPg(
    'UPDATE group_members SET role = $1 WHERE group_id = $2 AND user_id = $3',
    [role, groupId, targetUserId]
  );

  const targetUser = usersApi().findUserById(targetUserId);
  const sysMsg = await appendRawGroupMessage({
    groupId,
    senderId: actorId,
    type: 'system',
    text: role === 'admin'
      ? `🛡️ ${targetUser?.name || 'Anggota'} diangkat menjadi Admin grup.`
      : `👤 ${targetUser?.name || 'Anggota'} sekarang menjadi Member biasa.`
  });
  await broadcastNewGroupMessage(sysMsg);
  emitToGroup(groupId, 'group:updated', { groupId });

  return getGroupDetail(groupId, actorId);
}

async function removeGroupMember(groupId, actorId, targetUserId) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };

  const members = state.groupMembers.get(groupId);
  const actor = members?.get(actorId);
  const target = members?.get(targetUserId);
  if (!actor) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  if (!target) return { error: 'Anggota tidak ditemukan di grup ini.', status: 404 };

  const isSelf = actorId === targetUserId;
  if (isSelf) {
    if (actor.role === 'owner') {
      return { error: 'Owner tidak bisa keluar dari grup. Hapus grup jika ingin membubarkannya.' };
    }
  } else {
    if (actor.role === 'member') {
      return { error: 'Hanya owner atau admin yang dapat mengeluarkan anggota.', status: 403 };
    }
    if (actor.role === 'admin' && target.role !== 'member') {
      return { error: 'Admin hanya dapat mengeluarkan member biasa.', status: 403 };
    }
  }

  members.delete(targetUserId);
  // Kunci grup harus diganti sebelum pengirim berikutnya mengirim (lihat "KUNCI GRUP")
  g.chatKeyRotationPending = true;
  persistLocalSocial();
  coreDb.execPg('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, targetUserId]);
  coreDb.execPg('UPDATE groups SET chat_key_rotation_pending = TRUE WHERE id = $1', [groupId]);

  leaveUserSocketsFromGroup(targetUserId, groupId);
  emitToUser(targetUserId, 'group:removed', { groupId });
  emitToUser(targetUserId, 'groups:changed');

  const targetUser = usersApi().findUserById(targetUserId);
  const sysMsg = await appendRawGroupMessage({
    groupId,
    senderId: actorId,
    type: 'system',
    text: isSelf
      ? `🚪 ${targetUser?.name || 'Anggota'} keluar dari grup.`
      : `🚫 ${targetUser?.name || 'Anggota'} dikeluarkan dari grup.`
  });
  await broadcastNewGroupMessage(sysMsg);
  emitToGroup(groupId, 'group:updated', { groupId });

  return { success: true };
}

// ==========================================
// KUNCI GRUP (tahap 2 E2EE, docs/RENCANA-E2EE-CHAT.md "Kunci grup")
// ==========================================
// Setiap versi kunci grup adalah AES-GCM 256 acak. Kunci itu dibungkus untuk tiap anggota dengan ECDH antara
// pembagi dan anggota. Server hanya memeriksa bentuk dan versi, tidak pernah membuka kunci.
// - Versi 1 dibuat pengirim pertama yang kuncinya siap (expectedVersion = 0). Pembuat grup tidak wajib membuatnya.
// - Versi baru hanya dibuat saat rotasi (chat_key_rotation_pending) dan harus mencakup semua anggota saat itu.
// - Anggota baru dan anggota yang kuncinya berganti dibagi ulang oleh anggota online yang memegang versi terbaru.
const GROUP_WRAPPED_KEY_BYTES = 48; // kunci AES-256 mentah (32 byte) + tag GCM (16 byte)
const GROUP_WRAP_IV_BYTES = 12;
const GROUP_KEY_SHARE_MAX = 50;
const GROUP_KEY_CONFLICT_MESSAGE = 'Kunci grup sudah berubah. Muat ulang grup lalu coba lagi.';

function groupKeyRowFromDb(r) {
  return {
    groupId: r.group_id,
    version: Number(r.version),
    memberId: r.member_id,
    memberKeyVersion: Number(r.member_key_version),
    distributorId: r.distributor_id,
    distributorKeyVersion: Number(r.distributor_key_version),
    wrappedKey: r.wrapped_key,
    wrapIv: r.wrap_iv,
    createdAt: Number(r.created_at)
  };
}

function groupKeyEntries(groupId) {
  return state.groupChatKeys.get(groupId) || [];
}

// Pembungkus kunci grup: base64 kanonik dengan panjang yang tepat.
function isWrappedGroupKey(value) {
  return isCanonicalBase64(value) && Buffer.from(value, 'base64').length === GROUP_WRAPPED_KEY_BYTES;
}

function isGroupWrapIv(value) {
  return isCanonicalBase64(value) && Buffer.from(value, 'base64').length === GROUP_WRAP_IV_BYTES;
}

// Teks grup terenkripsi: ciphertext base64 (tanpa batas kecil seperti DM, tetapi tetap dibatasi 8.192 karakter).
function parseGroupEncryptedTextBody(body = {}) {
  const { ciphertext, iv, keyVersion } = body;
  if (typeof ciphertext !== 'string' || ciphertext.length > ENC_TEXT_MAX_CHARS || !isCanonicalBase64(ciphertext)) {
    return { error: 'Isi pesan terenkripsi tidak valid.' };
  }
  if (Buffer.from(ciphertext, 'base64').length < 17) return { error: 'Isi pesan terenkripsi tidak valid.' };
  if (!isCanonicalBase64(iv) || Buffer.from(iv, 'base64').length !== ENC_IV_BYTES) {
    return { error: 'IV pesan terenkripsi tidak valid.' };
  }
  const version = Number(keyVersion);
  if (!Number.isInteger(version) || version < 1) return { error: 'Versi kunci grup wajib dikirim.' };
  return { value: { ciphertext, iv, keyVersion: version } };
}

// Kunci grup milik saya (semua versi yang pernah dibungkus untuk saya) plus status rotasi grup.
function getGroupChatKeysFor(groupId, userId) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  const g = state.groups.get(groupId);
  const keys = groupKeyEntries(groupId)
    .filter(e => e.memberId === userId)
    .sort((a, b) => a.version - b.version)
    .map(e => ({
      version: e.version,
      distributorId: e.distributorId,
      distributorKeyVersion: e.distributorKeyVersion,
      memberKeyVersion: e.memberKeyVersion,
      wrappedKey: e.wrappedKey,
      wrapIv: e.wrapIv
    }));
  return { chatKeyVersion: g.chatKeyVersion, rotationPending: g.chatKeyRotationPending, keys };
}

// Anggota grup beserta public key versi aktifnya, dan apakah ia sudah punya kunci versi terbaru.
// Dipakai pembagi: yang belum punya (hasKey false) dibungkuskan kunci.
async function getGroupChatKeyPending(groupId, userId) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  const g = state.groups.get(groupId);
  const memberIds = Array.from(state.groupMembers.get(groupId).keys());
  const keys = await usersApi().chatKeys.getPublicKeysFor(memberIds);
  const current = g.chatKeyVersion;
  const entriesNow = new Map(
    groupKeyEntries(groupId).filter(e => current && e.version === current).map(e => [e.memberId, e])
  );
  return {
    chatKeyVersion: current,
    rotationPending: g.chatKeyRotationPending,
    members: memberIds.map(id => {
      const key = keys.get(id);
      const entry = entriesNow.get(id);
      return {
        userId: id,
        keyVersion: key.keyVersion,
        publicKey: key.publicKey,
        hasKey: Boolean(entry && entry.memberKeyVersion === key.keyVersion)
      };
    })
  };
}

// Menerima kunci grup yang dibungkus pembagi untuk anggota.
//  - create: version = chatKeyVersion + 1 dan expectedVersion = chatKeyVersion; keys wajib mencakup semua anggota.
//  - share: version = chatKeyVersion (expectedVersion sama); keys untuk anggota yang belum punya atau kuncinya berganti.
// distributorKeyVersion harus versi kunci pembagi yang sekarang. memberKeyVersion harus versi kunci anggota sekarang.
async function postGroupChatKeys(groupId, userId, body = {}) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };

  const version = Number(body.version);
  const expectedVersion = Number(body.expectedVersion);
  const distributorKeyVersion = Number(body.distributorKeyVersion);
  if (!Number.isInteger(version) || version < 1) return { error: 'Versi kunci grup tidak valid.', status: 400 };
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) return { error: 'expectedVersion tidak valid.', status: 400 };
  if (!Number.isInteger(distributorKeyVersion) || distributorKeyVersion < 1) {
    return { error: 'Versi kunci pembagi tidak valid.', status: 400 };
  }
  if (!Array.isArray(body.keys) || body.keys.length < 1 || body.keys.length > GROUP_KEY_SHARE_MAX) {
    return { error: 'Daftar kunci grup tidak valid.', status: 400 };
  }

  const parsed = [];
  const seen = new Set();
  for (const k of body.keys) {
    const memberId = String(k?.userId || '');
    const memberKeyVersion = Number(k?.memberKeyVersion);
    if (!memberId || seen.has(memberId)) return { error: 'Daftar kunci grup tidak valid.', status: 400 };
    if (!Number.isInteger(memberKeyVersion) || memberKeyVersion < 1) return { error: 'Versi kunci anggota tidak valid.', status: 400 };
    if (!isWrappedGroupKey(k.wrappedKey) || !isGroupWrapIv(k.wrapIv)) {
      return { error: 'Kunci grup terbungkus tidak valid.', status: 400 };
    }
    seen.add(memberId);
    parsed.push({ memberId, memberKeyVersion, wrappedKey: k.wrappedKey, wrapIv: k.wrapIv });
  }

  const g = state.groups.get(groupId);
  const members = state.groupMembers.get(groupId);
  const current = g.chatKeyVersion;
  let mode;
  if (version === current + 1 && expectedVersion === current) {
    mode = 'create';
    const coversAll = members.size === parsed.length && Array.from(members.keys()).every(id => seen.has(id));
    if (!coversAll) return { error: 'Kunci versi baru harus dibagikan ke semua anggota grup.', status: 400 };
  } else if (version === current && expectedVersion === current && current > 0) {
    mode = 'share';
    if (parsed.some(k => !members.has(k.memberId))) return { error: 'Kunci hanya bisa dibagikan ke anggota grup.', status: 400 };
  } else {
    return { error: GROUP_KEY_CONFLICT_MESSAGE, status: 409 };
  }

  const self = (await usersApi().chatKeys.getPublicKeysFor([userId])).get(userId);
  if (self.keyVersion !== distributorKeyVersion) {
    return { error: 'Kunci chat kamu sudah berubah. Muat ulang halaman lalu coba lagi.', status: 409 };
  }
  const memberKeys = await usersApi().chatKeys.getPublicKeysFor(parsed.map(k => k.memberId));
  if (parsed.some(k => memberKeys.get(k.memberId).keyVersion !== k.memberKeyVersion)) {
    return { error: 'Kunci chat anggota sudah berubah. Muat ulang grup lalu coba lagi.', status: 409 };
  }
  // Sesudah await, versi bisa sudah berganti (pembuat lain). Periksa lagi sebelum menulis.
  if (g.chatKeyVersion !== current) return { error: GROUP_KEY_CONFLICT_MESSAGE, status: 409 };

  const now = Date.now();
  const rows = mode === 'share'
    ? parsed.filter(k => !groupKeyEntries(groupId).some(e => e.version === version && e.memberId === k.memberId && e.memberKeyVersion === k.memberKeyVersion))
    : parsed;
  const entries = rows.map(k => ({
    groupId,
    version,
    memberId: k.memberId,
    memberKeyVersion: k.memberKeyVersion,
    distributorId: userId,
    distributorKeyVersion,
    wrappedKey: k.wrappedKey,
    wrapIv: k.wrapIv,
    createdAt: now
  }));

  if (usesPgChat()) {
    try {
      await coreDb.runPgTransaction(async client => {
        if (mode === 'create') {
          const res = await client.query(
            'UPDATE groups SET chat_key_version = $2, chat_key_rotation_pending = FALSE WHERE id = $1 AND chat_key_version = $3',
            [groupId, version, current]
          );
          if (res.rowCount !== 1) throw groupKeyConflictError();
        }
        for (const e of entries) {
          await client.query(
            `INSERT INTO group_chat_keys
              (group_id, version, member_id, member_key_version, distributor_id, distributor_key_version, wrapped_key, wrap_iv, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (group_id, version, member_id) DO UPDATE SET
               member_key_version = EXCLUDED.member_key_version,
               distributor_id = EXCLUDED.distributor_id,
               distributor_key_version = EXCLUDED.distributor_key_version,
               wrapped_key = EXCLUDED.wrapped_key,
               wrap_iv = EXCLUDED.wrap_iv,
               created_at = EXCLUDED.created_at
             WHERE group_chat_keys.member_key_version <> EXCLUDED.member_key_version`,
            [e.groupId, e.version, e.memberId, e.memberKeyVersion, e.distributorId, e.distributorKeyVersion, e.wrappedKey, e.wrapIv, e.createdAt]
          );
        }
      });
    } catch (err) {
      if (err.groupKeyConflict) return { error: GROUP_KEY_CONFLICT_MESSAGE, status: 409 };
      throw err;
    }
  }

  if (mode === 'create') {
    g.chatKeyVersion = version;
    g.chatKeyRotationPending = false;
  }
  const list = (state.groupChatKeys.get(groupId) || []).filter(
    e => !entries.some(n => n.version === e.version && n.memberId === e.memberId)
  );
  state.groupChatKeys.set(groupId, list.concat(entries));
  persistLocalSocial();
  return { success: true, chatKeyVersion: g.chatKeyVersion, rotationPending: g.chatKeyRotationPending };
}

function groupKeyConflictError() {
  const err = new Error(GROUP_KEY_CONFLICT_MESSAGE);
  err.groupKeyConflict = true;
  return err;
}

// Dua user berbagi grup: boleh mengambil public key dan riwayat kuncinya (selain teman).
function sharesGroup(userId, otherId) {
  for (const members of state.groupMembers.values()) {
    if (members.has(userId) && members.has(otherId)) return true;
  }
  return false;
}

// ==========================================
// PESAN GRUP (TEKS, FOTO, VOICE NOTE, MATCH)
// ==========================================

async function listGroupMessages(groupId, userId, { before, limit = 30 } = {}) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };

  const cap = Math.max(1, Math.min(50, Number(limit) || 30));
  const page = usesPgChat()
    ? await pageRowsPg('group_messages', 'group_id', groupId, before, cap, groupMsgFromRow)
    : pageInMemory(state.groupMessages.get(groupId) || [], before, cap);
  const messages = await formatGroupMessages(groupId, page.rows);

  return {
    messages,
    hasMore: page.hasMore
  };
}

// Teks pemain di grup wajib terenkripsi (tahap 2 E2EE). Server memeriksa bentuk dan versi kunci grup.
async function sendGroupTextMessage(groupId, userId, body = {}) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  if (Number(body.enc) !== 1) {
    return { error: 'Pesan grup wajib terenkripsi. Muat ulang halaman lalu coba lagi.', status: 400 };
  }
  const parsed = parseGroupEncryptedTextBody(body);
  if (parsed.error) return { error: parsed.error, status: 400 };
  const { ciphertext, iv, keyVersion } = parsed.value;

  const g = state.groups.get(groupId);
  if (g.chatKeyRotationPending) {
    return { error: 'Anggota grup berubah. Kunci grup diperbarui dulu sebelum mengirim.', status: 409, code: 'rotation_required' };
  }
  if (keyVersion !== g.chatKeyVersion) {
    return { error: 'Kunci grup sudah berubah. Muat ulang grup lalu coba lagi.', status: 409 };
  }

  const validReplyId = await resolveReplyId(ids => replyTargetsGroup(groupId, ids), body.replyToId);
  const row = await appendRawGroupMessage({
    groupId,
    senderId: userId,
    type: 'text',
    text: ciphertext,
    replyToId: validReplyId,
    enc: { iv, keyVersion }
  });
  const message = await broadcastNewGroupMessage(row);
  return { message };
}

// Teks yang dibuat server atas nama pemain (link undangan room ke grup). Tetap plaintext (enc = 0), sesuai K6.
async function sendGroupServerTextMessage(groupId, userId, { text }) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  const clean = String(text || '').trim();
  if (!clean) return { error: 'Pesan tidak boleh kosong.' };
  if (clean.length > 1000) return { error: 'Pesan maksimal 1.000 karakter.' };
  const row = await appendRawGroupMessage({ groupId, senderId: userId, type: 'text', text: clean });
  const message = await broadcastNewGroupMessage(row);
  return { message };
}

async function sendGroupMediaMessage(groupId, userId, { kind, buffer, durationMs, text, replyToId = null }) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };
  if (!storage.isMediaEnabled()) {
    return { error: 'Penyimpanan media MinIO belum dikonfigurasi di server.', status: 503 };
  }
  if (kind !== 'image' && kind !== 'audio') {
    return { error: 'Jenis media harus berupa image (foto) atau audio (voice note).' };
  }

  let processed;
  try {
    if (kind === 'image') {
      processed = await media.compressImage(buffer);
    } else {
      processed = await media.compressAudio(buffer, durationMs);
    }
  } catch (err) {
    return { error: err.message || 'Gagal memproses file media.' };
  }

  let uploaded;
  try {
    uploaded = await storage.uploadMedia({
      groupId,
      kind,
      ext: processed.ext,
      buffer: processed.buffer,
      mime: processed.mime
    });
  } catch (err) {
    console.error('[MINIO UPLOAD ERROR]', err);
    return { error: 'Gagal mengunggah file media ke penyimpanan objek.', status: 502 };
  }

  const cleanCaption = String(text || '').trim().slice(0, 300);
  const validReplyId = await resolveReplyId(ids => replyTargetsGroup(groupId, ids), replyToId);
  const row = await appendRawGroupMessage({
    groupId,
    senderId: userId,
    type: kind,
    text: cleanCaption,
    mediaKey: uploaded.key,
    mediaMime: processed.mime,
    mediaSize: uploaded.size,
    mediaWidth: processed.width ?? null,
    mediaHeight: processed.height ?? null,
    mediaDurationMs: processed.durationMs ?? null,
    replyToId: validReplyId
  });

  const message = await broadcastNewGroupMessage(row);
  return { message };
}

async function getGroupMessageAudio(groupId, messageId, userId) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };

  const msg = await findAudioGroupMessage(groupId, messageId);
  if (!msg || !msg.mediaKey) return { error: 'Voice note tidak ditemukan.', status: 404 };

  if (audioPlayCache.has(messageId)) {
    return audioPlayCache.get(messageId);
  }

  let rawBuffer;
  try {
    rawBuffer = await storage.getMediaBuffer(msg.mediaKey);
  } catch (err) {
    console.error('[MINIO GET AUDIO ERROR]', err);
    return { error: 'Gagal mengambil voice note dari penyimpanan objek.', status: 502 };
  }
  if (!rawBuffer || rawBuffer.length === 0) {
    return { error: 'File voice note kosong atau tidak ditemukan di MinIO.', status: 404 };
  }

  const playable = await media.ensurePlayableAudio(rawBuffer, msg.mediaMime);
  if (audioPlayCache.size >= 30) {
    const oldestKey = audioPlayCache.keys().next().value;
    audioPlayCache.delete(oldestKey);
  }
  audioPlayCache.set(messageId, playable);
  return playable;
}

async function postGroupMatchMessage(groupId, creatorUserId, roomCode, gameType = 'ludo') {
  if (!state.groups.has(groupId)) return null;
  const creator = usersApi().findUserById(creatorUserId);
  const cleanGame = gameType === 'quiz' ? 'quiz' : gameType === 'snakes' ? 'snakes' : 'ludo';
  const gameName =
    cleanGame === 'quiz'
      ? 'Monster Quiz Battle (Maks 3 Pemain)'
      : cleanGame === 'snakes'
      ? 'Ular Tangga (Maks 4 Pemain)'
      : 'JakLudo';
  const icon = cleanGame === 'quiz' ? '🐉' : cleanGame === 'snakes' ? '🐍' : '🎲';
  const storedMatchCode =
    cleanGame === 'quiz'
      ? `quiz:${roomCode}`
      : cleanGame === 'snakes'
      ? `snakes:${roomCode}`
      : roomCode;
  const row = await appendRawGroupMessage({
    groupId,
    senderId: creatorUserId,
    type: 'match',
    text: `${icon} ${creator?.name || 'Anggota'} membuat Match Grup ${gameName}! Kode room: ${roomCode}`,
    matchCode: storedMatchCode
  });
  return broadcastNewGroupMessage(row);
}

// ==========================================
// LEADERBOARD GRUP (QUERY DARI LEADERBOARD GLOBAL)
// ==========================================

function notifyGroupLeaderboardUpdated(groupId) {
  if (!groupId || !state.groups.has(groupId)) return;
  emitToGroup(groupId, 'group:leaderboard', { groupId });
}

async function getGroupLeaderboard(groupId, userId) {
  if (!state.groups.has(groupId)) return { error: 'Grup tidak ditemukan.', status: 404 };
  if (!isGroupMember(groupId, userId)) return { error: 'Kamu bukan anggota grup ini.', status: 403 };

  const pool = coreDb.getPool();
  const rows = [];

  if (pool) {
    await coreDb.flush();
    const { rows: pgRows } = await pool.query(
      `SELECT
         u.id AS user_id,
         u.username,
         u.name,
         u.role,
         COALESCE(u.avatar, l.avatar, '🎯') AS avatar,
         COALESCE(l.wins, 0) AS wins,
         COALESCE(l.matches_played, 0) AS matches_played,
         COALESCE(l.points, 200) AS points
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       LEFT JOIN leaderboard l ON l.user_id = gm.user_id
       WHERE gm.group_id = $1`,
      [groupId]
    );
    for (const r of pgRows) {
      if (usersApi().isUserAdmin({ role: r.role, username: r.username })) continue;
      const wins = Number(r.wins || 0);
      const matchesPlayed = Number(r.matches_played || 0);
      const points = Number(r.points || 0);
      const winRate = matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 100) : 0;
      rows.push({
        userId: r.user_id,
        username: r.username,
        name: r.name,
        avatar: r.avatar || '🎯',
        wins,
        matchesPlayed,
        points,
        winRate,
        isLudoKing: leaderboard.checkIsLudoKing(r.user_id)
      });
    }
  } else {
    const membersMap = state.groupMembers.get(groupId) || new Map();
    const globalById = new Map(leaderboard.getLeaderboard().map(e => [e.userId, e]));

    for (const uid of membersMap.keys()) {
      const u = usersApi().findUserById(uid);
      if (!u || usersApi().isUserAdmin(u)) continue;
      const gEntry = globalById.get(uid);
      const wins = gEntry ? gEntry.wins : 0;
      const matchesPlayed = gEntry ? gEntry.matchesPlayed : 0;
      const points = gEntry ? gEntry.points : (u.points ?? 200);
      const winRate = matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 100) : 0;
      rows.push({
        userId: u.id,
        username: u.username,
        name: u.name,
        avatar: u.avatar || '🎯',
        wins,
        matchesPlayed,
        points,
        winRate,
        isLudoKing: leaderboard.checkIsLudoKing(u.id)
      });
    }
  }

  rows.sort((a, b) =>
    b.wins - a.wins ||
    b.points - a.points ||
    b.winRate - a.winRate ||
    a.name.localeCompare(b.name)
  );

  return {
    leaderboard: rows.map((r, idx) => ({ ...r, rank: idx + 1 }))
  };
}

// ==========================================
// CHAT PRIVATE ANTAR TEMAN (DIRECT MESSAGES)
// ==========================================

// Format banyak pesan satu percakapan dengan satu pencarian balasan.
async function formatDirectMessages(pk, rows) {
  const replyTargets = await replyTargetsDirect(pk, rows.map(r => r.replyToId));
  return Promise.all(rows.map(r => formatDirectMessage(r, replyTargets)));
}

// replyTargets: Map id -> baris pesan yang dibalas (dari replyTargetsDirect).
async function formatDirectMessage(msg, replyTargets) {
  if (!msg) return null;
  let mediaObj = null;
  if (msg.mediaKey) {
    const url = await storage.signMediaUrl(msg.mediaKey);
    const otherId = msg.senderId;
    mediaObj = {
      url,
      streamUrl: msg.type === 'audio' ? `/api/dm/${msg.id}/audio` : null,
      friendStreamUrl: msg.type === 'audio' ? `/api/friends/${otherId}/messages/${msg.id}/audio` : null,
      mime: msg.mediaMime || 'application/octet-stream',
      size: msg.mediaSize || 0,
      width: msg.mediaWidth ?? null,
      height: msg.mediaHeight ?? null,
      durationMs: msg.mediaDurationMs ?? null
    };
  }
  const replyTo = msg.replyToId
    ? buildReplySummary(replyTargets?.get(msg.replyToId) || null, msg.replyToId)
    : null;
  return {
    id: msg.id,
    pairKey: msg.pairKey,
    senderId: msg.senderId,
    recipientId: msg.recipientId,
    type: msg.type,
    sender: userSummary(msg.senderId),
    recipient: userSummary(msg.recipientId),
    text: msg.text || '',
    media: mediaObj,
    replyToId: msg.replyToId || null,
    replyTo,
    enc: msg.enc ? 1 : 0,
    encIv: msg.encIv || null,
    senderKeyVersion: msg.senderKeyVersion ?? null,
    recipientKeyVersion: msg.recipientKeyVersion ?? null,
    createdAt: new Date(msg.createdAt).toISOString()
  };
}

// Menulis satu pesan privat. Di PostgreSQL baris ditulis dan ditunggu selesai sebelum pesan dikirim ke klien.
// Pesan terenkripsi (enc = 1): text berisi ciphertext base64 dan tidak dipotong. Pesan plaintext dipotong 1000 karakter.
async function appendRawDirectMessage({
  senderId,
  recipientId,
  type,
  text = '',
  mediaKey = null,
  mediaMime = null,
  mediaSize = null,
  mediaWidth = null,
  mediaHeight = null,
  mediaDurationMs = null,
  replyToId = null,
  enc = null
}) {
  const id = 'dm_' + crypto.randomUUID();
  const createdAt = nextMessageStamp();
  const pk = pairKey(senderId, recipientId);
  const row = {
    id,
    pairKey: pk,
    senderId,
    recipientId,
    type,
    text: enc ? String(text) : String(text || '').slice(0, 1000),
    mediaKey,
    mediaMime,
    mediaSize,
    mediaWidth,
    mediaHeight,
    mediaDurationMs,
    replyToId: replyToId || null,
    enc: enc ? 1 : 0,
    encIv: enc ? enc.iv : null,
    senderKeyVersion: enc ? enc.senderKeyVersion : null,
    recipientKeyVersion: enc ? enc.recipientKeyVersion : null,
    createdAt
  };
  if (!usesPgChat()) {
    if (!state.directMessages.has(pk)) state.directMessages.set(pk, []);
    state.directMessages.get(pk).push(row);
    persistLocalSocial();
  }

  await coreDb.execPg(
    `INSERT INTO direct_messages
      (id, pair_key, sender_id, recipient_id, type, text, media_key, media_mime, media_size, media_width, media_height, media_duration_ms, reply_to_id, created_at,
       enc, enc_iv, sender_key_version, recipient_key_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
    [
      id,
      pk,
      senderId,
      recipientId,
      type,
      row.text,
      mediaKey,
      mediaMime,
      mediaSize,
      mediaWidth,
      mediaHeight,
      mediaDurationMs,
      row.replyToId,
      createdAt,
      row.enc,
      row.encIv,
      row.senderKeyVersion,
      row.recipientKeyVersion
    ]
  );

  return row;
}

async function broadcastNewDirectMessage(row) {
  const [formatted] = await formatDirectMessages(row.pairKey, [row]);
  emitToUser(row.senderId, 'dm:message', formatted);
  emitToUser(row.recipientId, 'dm:message', formatted);
  emitToUser(row.senderId, 'friends:changed');
  emitToUser(row.recipientId, 'friends:changed');
  return formatted;
}

async function listDirectMessages(userId, friendId, { before, limit = 30 } = {}) {
  if (!areFriends(userId, friendId)) {
    return { error: 'Kamu hanya dapat berkirim pesan private dengan teman.', status: 403 };
  }
  const pk = pairKey(userId, friendId);
  const cap = Math.max(1, Math.min(50, Number(limit) || 30));
  const page = usesPgChat()
    ? await pageRowsPg('direct_messages', 'pair_key', pk, before, cap, dmFromRow)
    : pageInMemory(state.directMessages.get(pk) || [], before, cap);
  const messages = await formatDirectMessages(pk, page.rows);

  return {
    messages,
    hasMore: page.hasMore,
    mediaEnabled: storage.isMediaEnabled()
  };
}

// Pesan teks privat wajib terenkripsi (tahap 1 E2EE). Server memeriksa bentuk dan versi kunci, tidak membaca isi.
const ENC_TEXT_MAX_CHARS = 8192;
const ENC_IV_BYTES = 12;

function isCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  return Buffer.from(value, 'base64').toString('base64') === value;
}

function parseEncryptedTextBody(body = {}) {
  const { ciphertext, iv, keyVersion, recipientKeyVersion } = body;
  if (typeof ciphertext !== 'string' || ciphertext.length > ENC_TEXT_MAX_CHARS || !isCanonicalBase64(ciphertext)) {
    return { error: 'Isi pesan terenkripsi tidak valid.' };
  }
  // Ciphertext AES-GCM selalu memuat tag 16 byte, jadi minimal 17 byte
  if (Buffer.from(ciphertext, 'base64').length < 17) return { error: 'Isi pesan terenkripsi tidak valid.' };
  if (!isCanonicalBase64(iv) || Buffer.from(iv, 'base64').length !== ENC_IV_BYTES) {
    return { error: 'IV pesan terenkripsi tidak valid.' };
  }
  const senderKeyVersion = Number(keyVersion);
  const recipientVersion = Number(recipientKeyVersion);
  if (!Number.isInteger(senderKeyVersion) || senderKeyVersion < 1 || !Number.isInteger(recipientVersion) || recipientVersion < 1) {
    return { error: 'Versi kunci chat wajib dikirim.' };
  }
  return { value: { ciphertext, iv, senderKeyVersion, recipientKeyVersion: recipientVersion } };
}

// Public key chat: diri sendiri, teman, atau sesama anggota grup (tahap 2).
function canReadChatKeys(userId, otherId) {
  return userId === otherId || areFriends(userId, otherId) || sharesGroup(userId, otherId);
}

// Public key chat untuk teman sendiri (dan diri sendiri).
async function listChatPublicKeys(userId, rawIds) {
  const ids = [...new Set(String(rawIds || '').split(',').map(s => s.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > 50) return { error: 'userIds tidak valid.', status: 400 };
  for (const id of ids) {
    if (!canReadChatKeys(userId, id)) {
      return { error: 'Kunci chat hanya bisa diambil untuk teman atau anggota grup yang sama.', status: 403 };
    }
  }
  const keys = await usersApi().chatKeys.getPublicKeysFor(ids);
  return { keys: ids.map(id => keys.get(id)) };
}

// Riwayat public key satu teman (semua versi), dipakai klien untuk membuka pesan dengan versi lama lawan bicara.
async function listChatPublicKeyHistory(userId, targetId) {
  const id = String(targetId || '').trim();
  if (!id) return { error: 'userId tidak valid.', status: 400 };
  if (!canReadChatKeys(userId, id)) {
    return { error: 'Kunci chat hanya bisa diambil untuk teman atau anggota grup yang sama.', status: 403 };
  }
  const keys = await usersApi().chatKeys.getPublicKeyHistoryFor(id);
  return { keys };
}

// Teks yang dibuat server atas nama pemain (link undangan room). Tetap plaintext (enc = 0), sesuai K6 rencana E2EE.
async function sendDirectServerTextMessage(userId, friendId, { text }) {
  if (!areFriends(userId, friendId)) {
    return { error: 'Kamu hanya dapat berkirim pesan private dengan teman.', status: 403 };
  }
  const clean = String(text || '').trim();
  if (!clean) return { error: 'Pesan tidak boleh kosong.' };
  if (clean.length > 1000) return { error: 'Pesan maksimal 1.000 karakter.' };
  const row = await appendRawDirectMessage({ senderId: userId, recipientId: friendId, type: 'text', text: clean });
  const message = await broadcastNewDirectMessage(row);
  return { message };
}

async function sendDirectTextMessage(userId, friendId, body = {}) {
  if (!areFriends(userId, friendId)) {
    return { error: 'Kamu hanya dapat berkirim pesan private dengan teman.', status: 403 };
  }
  if (Number(body.enc) !== 1) {
    return { error: 'Pesan teks wajib terenkripsi. Muat ulang halaman lalu coba lagi.', status: 400 };
  }
  const parsed = parseEncryptedTextBody(body);
  if (parsed.error) return { error: parsed.error, status: 400 };
  const { ciphertext, iv, senderKeyVersion, recipientKeyVersion } = parsed.value;

  const keys = await usersApi().chatKeys.getPublicKeysFor([userId, friendId]);
  const mine = keys.get(userId);
  const theirs = keys.get(friendId);
  if (mine.keyVersion !== senderKeyVersion) {
    return { error: 'Kunci chat kamu sudah berubah. Muat ulang halaman lalu coba lagi.', status: 409 };
  }
  if (theirs.keyVersion !== recipientKeyVersion) {
    return { error: 'Kunci chat lawan bicara berubah. Muat ulang chat lalu coba lagi.', status: 409 };
  }

  const pk = pairKey(userId, friendId);
  const validReplyId = await resolveReplyId(ids => replyTargetsDirect(pk, ids), body.replyToId);
  const row = await appendRawDirectMessage({
    senderId: userId,
    recipientId: friendId,
    type: 'text',
    text: ciphertext,
    replyToId: validReplyId,
    enc: { iv, senderKeyVersion, recipientKeyVersion }
  });
  const message = await broadcastNewDirectMessage(row);
  return { message };
}

async function sendDirectMediaMessage(userId, friendId, { kind, buffer, durationMs, text, replyToId = null }) {
  if (!areFriends(userId, friendId)) {
    return { error: 'Kamu hanya dapat berkirim pesan private dengan teman.', status: 403 };
  }
  if (!storage.isMediaEnabled()) {
    return { error: 'Penyimpanan media MinIO belum dikonfigurasi di server.', status: 503 };
  }
  if (kind !== 'image' && kind !== 'audio') {
    return { error: 'Jenis media harus berupa image (foto) atau audio (voice note).' };
  }

  let processed;
  try {
    if (kind === 'image') {
      processed = await media.compressImage(buffer);
    } else {
      processed = await media.compressAudio(buffer, durationMs);
    }
  } catch (err) {
    return { error: err.message || 'Gagal memproses file media.' };
  }

  const pk = pairKey(userId, friendId);
  let uploaded;
  try {
    uploaded = await storage.uploadMedia({
      pairKey: pk,
      kind,
      ext: processed.ext,
      buffer: processed.buffer,
      mime: processed.mime
    });
  } catch (err) {
    console.error('[MINIO DM UPLOAD ERROR]', err);
    return { error: 'Gagal mengunggah file media ke penyimpanan objek.', status: 502 };
  }

  const cleanCaption = String(text || '').trim().slice(0, 300);
  const validReplyId = await resolveReplyId(ids => replyTargetsDirect(pk, ids), replyToId);
  const row = await appendRawDirectMessage({
    senderId: userId,
    recipientId: friendId,
    type: kind,
    text: cleanCaption,
    mediaKey: uploaded.key,
    mediaMime: processed.mime,
    mediaSize: uploaded.size,
    mediaWidth: processed.width ?? null,
    mediaHeight: processed.height ?? null,
    mediaDurationMs: processed.durationMs ?? null,
    replyToId: validReplyId
  });

  const message = await broadcastNewDirectMessage(row);
  return { message };
}

async function getDirectMessageAudio(messageId, userId) {
  const found = await findAudioDirectMessage(messageId);
  if (!found || !found.mediaKey) {
    return { error: 'Voice note tidak ditemukan.', status: 404 };
  }
  if (found.senderId !== userId && found.recipientId !== userId) {
    return { error: 'Kamu tidak memiliki akses ke pesan ini.', status: 403 };
  }

  if (audioPlayCache.has(messageId)) {
    return audioPlayCache.get(messageId);
  }

  let rawBuffer;
  try {
    rawBuffer = await storage.getMediaBuffer(found.mediaKey);
  } catch (err) {
    console.error('[MINIO GET DM AUDIO ERROR]', err);
    return { error: 'Gagal mengambil voice note dari penyimpanan objek.', status: 502 };
  }
  if (!rawBuffer || rawBuffer.length === 0) {
    return { error: 'File voice note kosong atau tidak ditemukan di MinIO.', status: 404 };
  }

  const playable = await media.ensurePlayableAudio(rawBuffer, found.mediaMime);
  if (audioPlayCache.size >= 30) {
    const oldestKey = audioPlayCache.keys().next().value;
    audioPlayCache.delete(oldestKey);
  }
  audioPlayCache.set(messageId, playable);
  return playable;
}

// ==========================================
// FOTO PROFIL (AVATAR) USER DI MINIO S3
// ==========================================

function extractAvatarKey(avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== 'string') return null;
  const match = /[?&]key=([^&]+)/.exec(avatarUrl);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

async function uploadUserAvatar(userId, buffer) {
  const user = usersApi().findUserById(userId);
  if (!user) return { error: 'Pengguna tidak ditemukan.', status: 404 };
  if (!storage.isMediaEnabled()) {
    return { error: 'Penyimpanan objek MinIO S3 belum dikonfigurasi di server.', status: 503 };
  }

  let processed;
  try {
    processed = await media.compressAvatar(buffer);
  } catch (err) {
    return { error: err.message || 'Gagal mengompres foto profil.' };
  }

  let uploaded;
  try {
    uploaded = await storage.uploadMedia({
      userId,
      kind: 'avatar',
      ext: processed.ext,
      buffer: processed.buffer,
      mime: processed.mime
    });
  } catch (err) {
    console.error('[MINIO AVATAR UPLOAD ERROR]', err);
    return { error: 'Gagal mengunggah foto profil ke MinIO S3.', status: 502 };
  }

  const avatarUrl = `/api/users/${encodeURIComponent(userId)}/avatar?key=${encodeURIComponent(uploaded.key)}`;
  // Database dulu. Bila gagal, avatar lama dan berkasnya tetap dipakai; berkas baru dihapus supaya tidak yatim.
  let updatedUser;
  try {
    updatedUser = await usersApi().updateUserAvatar(userId, avatarUrl);
  } catch (err) {
    storage.deleteMedia(uploaded.key);
    throw err;
  }

  const oldKey = extractAvatarKey(user.avatar);
  if (oldKey && oldKey !== uploaded.key) {
    avatarBufferCache.delete(oldKey);
    storage.deleteMedia(oldKey);
  }

  if (avatarBufferCache.size >= 100) {
    const oldest = avatarBufferCache.keys().next().value;
    avatarBufferCache.delete(oldest);
  }
  avatarBufferCache.set(uploaded.key, { buffer: processed.buffer, mime: processed.mime });

  // Beritahu teman dan grup agar tampilan avatar langsung diperbarui secara realtime
  notifyAcceptedFriendsPresence(userId);
  for (const [groupId, members] of state.groupMembers.entries()) {
    if (members.has(userId)) {
      emitToGroup(groupId, 'group:updated', { groupId });
    }
  }

  return { user: updatedUser, avatarUrl };
}

async function getUserAvatarBuffer(userId, requestedKey = '') {
  const user = usersApi().findUserById(userId);
  if (!user) return { error: 'Pengguna tidak ditemukan.', status: 404 };

  const key = String(requestedKey || extractAvatarKey(user.avatar) || '').trim();
  const expectedPrefix = `avatars/${String(userId).replace(/[^a-zA-Z0-9_-]/g, '')}/`;
  if (!key || !key.startsWith(expectedPrefix)) {
    return { error: 'Foto profil tidak ditemukan.', status: 404 };
  }

  if (avatarBufferCache.has(key)) {
    return avatarBufferCache.get(key);
  }

  let rawBuffer;
  try {
    rawBuffer = await storage.getMediaBuffer(key);
  } catch (err) {
    console.error('[MINIO GET AVATAR ERROR]', err);
    return { error: 'Gagal memuat foto profil dari MinIO S3.', status: 502 };
  }
  if (!rawBuffer || rawBuffer.length === 0) {
    return { error: 'Foto profil tidak ditemukan di penyimpanan objek.', status: 404 };
  }

  const entry = { buffer: rawBuffer, mime: 'image/webp' };
  if (avatarBufferCache.size >= 100) {
    const oldest = avatarBufferCache.keys().next().value;
    avatarBufferCache.delete(oldest);
  }
  avatarBufferCache.set(key, entry);
  return entry;
}

// ==========================================
// FOTO PROFIL (AVATAR) GRUP DI MINIO S3
// ==========================================

async function uploadGroupAvatar(groupId, actorId, buffer) {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };
  const role = getMemberRole(groupId, actorId);
  if (role !== 'owner' && role !== 'admin') {
    return { error: 'Hanya owner atau admin yang dapat mengubah foto profil grup.', status: 403 };
  }
  if (!storage.isMediaEnabled()) {
    return { error: 'Penyimpanan objek MinIO S3 belum dikonfigurasi di server.', status: 503 };
  }

  let processed;
  try {
    processed = await media.compressAvatar(buffer);
  } catch (err) {
    return { error: err.message || 'Gagal mengompres foto profil grup.' };
  }

  let uploaded;
  try {
    uploaded = await storage.uploadMedia({
      groupId,
      kind: 'group_avatar',
      ext: processed.ext,
      buffer: processed.buffer,
      mime: processed.mime
    });
  } catch (err) {
    console.error('[MINIO GROUP AVATAR UPLOAD ERROR]', err);
    return { error: 'Gagal mengunggah foto profil grup ke MinIO S3.', status: 502 };
  }

  const oldKey = extractAvatarKey(g.avatar);
  if (oldKey && oldKey !== uploaded.key) {
    avatarBufferCache.delete(oldKey);
    storage.deleteMedia(oldKey);
  }

  if (avatarBufferCache.size >= 100) {
    const oldest = avatarBufferCache.keys().next().value;
    avatarBufferCache.delete(oldest);
  }
  avatarBufferCache.set(uploaded.key, { buffer: processed.buffer, mime: processed.mime });

  const avatarUrl = `/api/groups/${encodeURIComponent(groupId)}/avatar?key=${encodeURIComponent(uploaded.key)}`;
  g.avatar = avatarUrl;
  persistLocalSocial();
  coreDb.execPg('UPDATE groups SET avatar = $1 WHERE id = $2', [avatarUrl, groupId]);

  const actor = usersApi().findUserById(actorId);
  const sysMsg = await appendRawGroupMessage({
    groupId,
    senderId: actorId,
    type: 'system',
    text: `🖼️ ${actor?.name || 'Admin'} memperbarui foto profil grup.`
  });
  await broadcastNewGroupMessage(sysMsg);
  emitToGroup(groupId, 'group:updated', { groupId });

  return getGroupDetail(groupId, actorId);
}

async function getGroupAvatarBuffer(groupId, requestedKey = '') {
  const g = state.groups.get(groupId);
  if (!g) return { error: 'Grup tidak ditemukan.', status: 404 };

  const key = String(requestedKey || extractAvatarKey(g.avatar) || '').trim();
  const expectedPrefix = `group-avatars/${String(groupId).replace(/[^a-zA-Z0-9_-]/g, '')}/`;
  if (!key || !key.startsWith(expectedPrefix)) {
    return { error: 'Foto profil grup tidak ditemukan.', status: 404 };
  }

  if (avatarBufferCache.has(key)) {
    return avatarBufferCache.get(key);
  }

  let rawBuffer;
  try {
    rawBuffer = await storage.getMediaBuffer(key);
  } catch (err) {
    console.error('[MINIO GET GROUP AVATAR ERROR]', err);
    return { error: 'Gagal memuat foto profil grup dari MinIO S3.', status: 502 };
  }
  if (!rawBuffer || rawBuffer.length === 0) {
    return { error: 'Foto profil grup tidak ditemukan di penyimpanan objek.', status: 404 };
  }

  const entry = { buffer: rawBuffer, mime: 'image/webp' };
  if (avatarBufferCache.size >= 100) {
    const oldest = avatarBufferCache.keys().next().value;
    avatarBufferCache.delete(oldest);
  }
  avatarBufferCache.set(key, entry);
  return entry;
}

// ==========================================
// PROFIL PUBLIK PEMAIN
// ==========================================

function getUserPublicProfile(targetIdOrUsername, viewerUserId = null) {
  const clean = String(targetIdOrUsername || '').trim();
  if (!clean) return { error: 'Pemain tidak ditemukan.', status: 404 };

  let target = usersApi().findUserById(clean);
  if (!target) {
    target = usersApi().findUserByUsername(clean.replace(/^@/, ''));
  }
  if (!target) return { error: 'Pemain tidak ditemukan.', status: 404 };

  const lbList = leaderboard.getLeaderboard();
  const lbEntry = lbList.find(e => e.userId === target.id);
  const wins = lbEntry ? lbEntry.wins : 0;
  const matchesPlayed = lbEntry ? lbEntry.matchesPlayed : 0;
  const points = lbEntry ? lbEntry.points : leaderboard.getUserPoints(target.id);
  const winRate = matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 100) : 0;
  const rank = lbEntry ? lbEntry.rank : null;
  const isLudoKing = leaderboard.checkIsLudoKing(target.id);

  let friendCount = 0;
  for (const f of state.friendships.values()) {
    if (f.status === 'accepted' && (f.userLow === target.id || f.userHigh === target.id)) {
      friendCount++;
    }
  }

  let groupCount = 0;
  const sharedGroups = [];
  for (const [groupId, members] of state.groupMembers.entries()) {
    if (!members.has(target.id)) continue;
    groupCount++;
    if (viewerUserId && viewerUserId !== target.id && members.has(viewerUserId)) {
      const g = state.groups.get(groupId);
      if (g) {
        sharedGroups.push({ id: g.id, name: g.name, avatar: g.avatar || null });
      }
    }
  }

  let friendshipStatus = 'none';
  if (viewerUserId) {
    if (viewerUserId === target.id) {
      friendshipStatus = 'self';
    } else {
      const f = state.friendships.get(pairKey(viewerUserId, target.id));
      if (f) {
        if (f.status === 'accepted') friendshipStatus = 'friends';
        else if (f.requesterId === viewerUserId) friendshipStatus = 'outgoing_pending';
        else friendshipStatus = 'incoming_pending';
      }
    }
  }

  return {
    profile: {
      userId: target.id,
      username: target.username,
      name: target.name,
      avatar: target.avatar || '🎯',
      email: viewerUserId === target.id ? (target.email || '') : undefined,
      hasPassword: viewerUserId === target.id ? Boolean(target.passwordHash) : undefined,
      authType: viewerUserId === target.id ? target.authType : undefined,
      online: isUserOnline(target.id),
      createdAt: target.createdAt || null,
      isLudoKing,
      isSelf: viewerUserId === target.id,
      rank,
      wins,
      matchesPlayed,
      winRate,
      points,
      friendCount,
      groupCount,
      stats: {
        rank,
        wins,
        matchesPlayed,
        winRate,
        points,
        friendCount,
        groupCount
      },
      friendshipStatus,
      sharedGroups
    }
  };
}

module.exports = {
  listChatPublicKeys,
  listChatPublicKeyHistory,
  init,
  hydrateFromPostgres,
  identifySocket,
  detachSocket,
  isUserOnline,
  userSummary,
  emitToUser,
  emitToGroup,
  areFriends,
  listFriends,
  listFriendSummaries,
  listAllPendingFriendRequests,
  requestFriend,
  acceptFriend,
  removeFriend,
  isGroupMember,
  getGroupBasic,
  listUserGroups,
  getGroupDetail,
  createGroup,
  renameGroup,
  deleteGroup,
  inviteToGroup,
  listUserGroupInvites,
  acceptGroupInvite,
  declineGroupInvite,
  setMemberRole,
  removeGroupMember,
  listGroupMessages,
  sendGroupTextMessage,
  sendGroupServerTextMessage,
  getGroupChatKeysFor,
  getGroupChatKeyPending,
  postGroupChatKeys,
  sendGroupMediaMessage,
  getGroupMessageAudio,
  postGroupMatchMessage,
  notifyGroupLeaderboardUpdated,
  getGroupLeaderboard,
  listDirectMessages,
  sendDirectTextMessage,
  sendDirectServerTextMessage,
  sendDirectMediaMessage,
  getDirectMessageAudio,
  uploadUserAvatar,
  getUserAvatarBuffer,
  uploadGroupAvatar,
  getGroupAvatarBuffer,
  getUserPublicProfile
};

