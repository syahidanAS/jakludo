// Integration test layanan undangan lintas game (modules/social/invites.js). Tiap game (Ludo, Monster Quiz,
// Chess Master, Ular Tangga, Balap Mobil Echo) harus bisa: mengundang satu teman, mengundang semua teman
// online, mengundang anggota grup, dan mengirim link room ke grup atau chat pribadi. Penerima selalu
// mendapat payload room:invite dengan bentuk yang sama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-invites-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.PUBLIC_URL = 'https://playgo.test';
process.env.REGISTER_RATE_LIMIT = '500';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');
const appConfig = require('../../core/config');
const bootstrap = require('../../bootstrap/state');
const invites = require('./invites');
const { publicBaseUrl } = require('../../bootstrap/roomInvite');
bootstrap.initLocal();

const PUBLIC_URL = 'https://playgo.test';
const INVITE_KEYS = ['code', 'from', 'gameType', 'group'];
const ROOM_CLOSED = 'Room tidak tersedia atau permainan sudah dimulai.';

let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect(extraHeaders) {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'], ...(extraHeaders ? { extraHeaders } : {}) });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

const once = (c, ev) => new Promise(resolve => c.once(ev, resolve));
const emitAck = (c, ev, payload) => new Promise(resolve => c.emit(ev, payload, resolve));

let seq = 0;
async function register(prefix) {
  const username = `${prefix}_${Date.now().toString(36)}_${++seq}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username.toUpperCase() })
  });
  return res.json();
}

function apiFetch(token, method, route, body) {
  return fetch(`${url}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).then(async r => ({ status: r.status, ...(await r.json()) }));
}

async function makeFriends(a, b) {
  await apiFetch(a.token, 'POST', '/api/friends/request', { username: b.user.username });
  await apiFetch(b.token, 'POST', `/api/friends/${a.user.id}/accept`);
}

// Socket yang sudah diidentifikasi dianggap online oleh layanan social.
async function identify(user, extraHeaders) {
  const sock = await connect(extraHeaders);
  await emitAck(sock, 'social:identify', { token: user.token });
  return sock;
}

async function makeGroup(owner, members) {
  const grp = await apiFetch(owner.token, 'POST', '/api/groups', { name: `Grup ${owner.user.username}` });
  const groupId = grp.group.id;
  for (const member of members) {
    const inv = await apiFetch(owner.token, 'POST', `/api/groups/${groupId}/invites`, { username: member.user.username });
    await apiFetch(member.token, 'POST', `/api/group-invites/${inv.invite.id}/accept`);
  }
  return groupId;
}

// Satu adaptor per game: create() membuat room sebagai user dan mengembalikan kode room.
const GAMES = [
  {
    gameType: 'ludo',
    linkGame: 'ludo',
    groups: true,
    async create(sock, user, groupId) {
      const joined = once(sock, 'room:joined');
      sock.emit('room:create', { token: user.token, groupId: groupId || undefined });
      return (await joined).code;
    }
  },
  {
    gameType: 'quiz',
    linkGame: 'quiz',
    groups: true,
    async create(sock, user, groupId) {
      const res = await emitAck(sock, 'quiz:room:create', { token: user.token, groupId: groupId || undefined });
      assert.equal(res.ok, true, `quiz:room:create gagal: ${res.error}`);
      return res.room.code;
    }
  },
  {
    gameType: 'chess',
    linkGame: 'chess',
    groups: true,
    async create(sock, user, groupId) {
      const res = await emitAck(sock, 'chess:room:create', { token: user.token, groupId: groupId || undefined });
      assert.equal(res.ok, true, `chess:room:create gagal: ${res.error}`);
      return res.room.code;
    }
  },
  {
    gameType: 'snakes',
    linkGame: 'snakes',
    groups: false,
    async create(sock, user) {
      const res = await emitAck(sock, 'snakes:room:create', { token: user.token });
      assert.equal(res.ok, true, `snakes:room:create gagal: ${res.error}`);
      return res.room.code;
    }
  },
  {
    gameType: 'echo_race',
    linkGame: 'echo',
    groups: false,
    async create(sock, user) {
      const res = await emitAck(sock, 'echo:race:create', { token: user.token });
      assert.equal(res.ok, true, `echo:race:create gagal: ${res.error}`);
      return res.room.code;
    }
  }
];

// Pemilik room (alice), teman online (bob), dan teman yang offline (carol).
async function scenario() {
  const alice = await register('inv_a');
  const bob = await register('inv_b');
  const carol = await register('inv_c');
  await makeFriends(alice, bob);
  await makeFriends(alice, carol);
  const aSock = await identify(alice);
  const bSock = await identify(bob);
  return { alice, bob, carol, aSock, bSock };
}

test('tiap game: undang satu teman dan penerima mendapat payload room:invite yang seragam', async () => {
  for (const game of GAMES) {
    const { alice, bob, aSock, bSock } = await scenario();
    const code = await game.create(aSock, alice);

    const invitePromise = once(bSock, 'room:invite');
    const res = await emitAck(aSock, 'room:invite', { userId: bob.user.id });
    assert.equal(res.ok, true, `${game.gameType}: ${res.error}`);

    const invite = await invitePromise;
    assert.deepEqual(Object.keys(invite).sort(), INVITE_KEYS, game.gameType);
    assert.equal(invite.code, code, game.gameType);
    assert.equal(invite.gameType, game.gameType);
    assert.equal(invite.from.userId, alice.user.id, game.gameType);
    assert.equal(invite.group, null, game.gameType);
  }
});

test('tiap game: undang semua teman online, teman offline dilewati', async () => {
  for (const game of GAMES) {
    const { alice, bob, aSock, bSock } = await scenario();
    const code = await game.create(aSock, alice);

    const invitePromise = once(bSock, 'room:invite');
    const res = await emitAck(aSock, 'room:invite_friends', {});
    assert.equal(res.ok, true, game.gameType);
    assert.equal(res.invitedCount, 1, `${game.gameType}: hanya bob yang online`);
    assert.deepEqual(res.invitedNames, [bob.user.name]);

    const invite = await invitePromise;
    assert.equal(invite.code, code, game.gameType);
    assert.equal(invite.gameType, game.gameType);
  }
});

test('tiap game yang mendukung grup: undangan hanya untuk anggota grup', async () => {
  for (const game of GAMES.filter(g => g.groups)) {
    const { alice, bob, carol, aSock, bSock } = await scenario();
    await identify(carol); // online, tetapi bukan anggota grup
    const groupId = await makeGroup(alice, [bob]);
    const code = await game.create(aSock, alice, groupId);

    // Carol online dan berteman, tetapi bukan anggota grup: tidak boleh diundang.
    const denied = await emitAck(aSock, 'room:invite', { userId: carol.user.id });
    assert.equal(denied.ok, false, game.gameType);
    assert.equal(denied.error, 'Hanya anggota grup yang dapat diundang ke match grup ini.');

    const invitePromise = once(bSock, 'room:invite');
    const single = await emitAck(aSock, 'room:invite', { userId: bob.user.id });
    assert.equal(single.ok, true, game.gameType);
    const invite = await invitePromise;
    assert.equal(invite.code, code, game.gameType);
    assert.equal(invite.group.id, groupId, `${game.gameType}: payload membawa info grup`);

    // Undang semua online: hanya anggota grup yang online (bob), bukan carol.
    const bulk = await emitAck(aSock, 'room:invite_friends', {});
    assert.equal(bulk.ok, true, game.gameType);
    assert.deepEqual(bulk.invitedNames, [bob.user.name], `${game.gameType}: carol bukan anggota grup`);
  }
});

test('tiap game: kirim link room ke grup dan chat pribadi teman', async () => {
  for (const game of GAMES) {
    const { alice, bob, aSock } = await scenario();
    const groupId = await makeGroup(alice, [bob]);
    const code = await game.create(aSock, alice);
    const expectedUrl = `${PUBLIC_URL}/?game=${game.linkGame}&room=${code}`;

    const toGroup = await emitAck(aSock, 'room:share_chat', { target: { type: 'group', id: groupId } });
    assert.equal(toGroup.ok, true, `${game.gameType}: ${toGroup.error}`);
    assert.equal(toGroup.url, expectedUrl, game.gameType);
    const groupMessages = await apiFetch(alice.token, 'GET', `/api/groups/${groupId}/messages`);
    assert.ok(
      groupMessages.messages.some(m => typeof m.text === 'string' && m.text.includes(expectedUrl)),
      `${game.gameType}: link muncul di chat grup`
    );

    const toDm = await emitAck(aSock, 'room:share_chat', { target: { type: 'dm', id: bob.user.id } });
    assert.equal(toDm.ok, true, game.gameType);
    const dms = await apiFetch(bob.token, 'GET', `/api/friends/${alice.user.id}/messages`);
    assert.ok(
      dms.messages.some(m => typeof m.text === 'string' && m.text.includes(expectedUrl)),
      `${game.gameType}: link muncul di chat pribadi`
    );

    // Chat pribadi hanya untuk teman: pengguna yang belum berteman ditolak.
    const notFriend = await register('inv_x');
    const denied = await emitAck(aSock, 'room:share_chat', { target: { type: 'dm', id: notFriend.user.id } });
    assert.equal(denied.ok, false, game.gameType);
  }
});

test('socket yang tidak sedang berada di room mendapat error yang sama untuk semua aksi undangan', async () => {
  const alice = await register('inv_none');
  const aSock = await identify(alice);
  for (const [event, payload] of [
    ['room:invite', { userId: 'x' }],
    ['room:invite_friends', {}],
    ['room:share_chat', { target: { type: 'dm', id: 'x' } }]
  ]) {
    const res = await emitAck(aSock, event, payload);
    assert.equal(res.ok, false, event);
    assert.equal(res.error, ROOM_CLOSED, event);
  }
});

// Di production tanpa PUBLIC_URL, link room memakai origin halaman yang dibuka pemain.
test('tanpa PUBLIC_URL link room memakai origin browser dan tetap terkirim ke grup', async () => {
  delete process.env.PUBLIC_URL;
  appConfig.reload();
  try {
    const alice = await register('inv_o');
    const bob = await register('inv_p');
    await makeFriends(alice, bob);
    const aSock = await identify(alice, { origin: 'https://playgo.example' });
    const groupId = await makeGroup(alice, [bob]);
    const code = await GAMES[0].create(aSock, alice);

    const res = await emitAck(aSock, 'room:share_chat', { target: { type: 'group', id: groupId } });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.url, `https://playgo.example/?game=ludo&room=${code}`);
  } finally {
    process.env.PUBLIC_URL = PUBLIC_URL;
    appConfig.reload();
  }
});

test('publicBaseUrl: PUBLIC_URL menang, header divalidasi, header rusak ditolak', () => {
  const sock = (headers, secure = false) => ({ handshake: { headers, secure } });
  assert.equal(publicBaseUrl(sock({ origin: 'https://lain.example' })), PUBLIC_URL);

  delete process.env.PUBLIC_URL;
  appConfig.reload();
  try {
    assert.equal(publicBaseUrl(sock({ origin: 'https://playgo.example:8443/' })), 'https://playgo.example:8443');
    assert.equal(
      publicBaseUrl(sock({ host: '127.0.0.1:5273', 'x-forwarded-host': 'playgo.example', 'x-forwarded-proto': 'https' })),
      'https://playgo.example'
    );
    assert.equal(publicBaseUrl(sock({ host: 'playgo.example' }, true)), 'https://playgo.example');
    assert.equal(publicBaseUrl(sock({ origin: 'javascript:alert(1)', host: 'playgo.example' })), 'http://playgo.example');
    assert.equal(publicBaseUrl(sock({ host: 'evil.example/<script>' })), undefined);
    assert.equal(publicBaseUrl(sock({})), undefined);
  } finally {
    process.env.PUBLIC_URL = PUBLIC_URL;
    appConfig.reload();
  }
});

test('registerInviteGame menolak adaptor yang belum lengkap atau gameType ganda', () => {
  const adapter = {
    gameType: 'uji_invite',
    linkGame: 'uji',
    gameName: 'Uji',
    getRoom: () => null,
    getCode: () => '',
    getGroupId: () => null,
    getUserIds: () => [],
    getSeats: () => ({ used: 0, max: 1 }),
    isOpen: () => false,
    findSenderUserId: () => null
  };
  assert.throws(() => invites.registerInviteGame({ ...adapter, getSeats: undefined }), /getSeats/);
  const unregister = invites.registerInviteGame(adapter);
  assert.throws(() => invites.registerInviteGame(adapter), /sudah terdaftar/);
  unregister();
  assert.doesNotThrow(() => invites.registerInviteGame(adapter)());
});
