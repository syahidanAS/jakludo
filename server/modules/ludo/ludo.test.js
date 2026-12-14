// Integration test Ludo lewat socket sungguhan (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const leaderboardApi = () => require('../leaderboard');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const { connect, createRoomWith, register } = harness;
const { emitAck, once, wait, waitForRoom } = helpers;

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

test('menyerah saat giliran sendiri tidak crash dan giliran berpindah', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B', 'C']);
  const [a] = sockets;
  a.socket.emit('game:start');
  await wait(100);
  assert.equal(room.started, true);
  assert.equal(room.turn, 0);
  a.socket.emit('room:leave', {});
  await wait(100);
  assert.equal(room.players[0].isOut, true);
  assert.equal(room.turn, 1);
});

test('warna tidak dobel setelah pemain keluar dari lobby', async () => {
  const { code, sockets, room } = await createRoomWith(['A', 'B', 'C']);
  sockets[1].socket.emit('room:leave', {});
  await wait(80);
  const d = await connect();
  d.emit('room:join', { code, name: 'D' });
  await once(d, 'room:joined');
  const colors = room.players.map(p => p.color);
  assert.equal(new Set(colors).size, colors.length, `warna dobel: ${colors}`);
});

test('pemain lain tidak bisa mengambil alih kursi dengan nama yang sama', async () => {
  const { code, sockets, room } = await createRoomWith(['Pemain', 'Pemain']);
  assert.equal(room.players.length, 2);
  assert.notEqual(sockets[0].playerId, sockets[1].playerId);

  // sessionId tidak boleh ikut disiarkan
  const update = await new Promise(resolve => {
    sockets[0].socket.once('room:update', resolve);
    sockets[0].socket.emit('room:update_settings', { safeZones: false });
  });
  assert.ok(update.players.every(p => p.sessionId === undefined));

  // Reconnect sah dengan sessionId rahasia mempertahankan kursi
  const again = await connect();
  again.emit('room:join', { code, sessionId: sockets[1].sessionId, name: 'x' });
  const rejoined = await once(again, 'room:joined');
  assert.equal(rejoined.reconnected, true);
  assert.equal(room.players.length, 2);
});

test('restart hanya setelah ada pemenang dan mereset state pemain', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const host = sockets[0].socket;
  host.emit('game:start');
  await wait(50);
  host.emit('game:restart');
  await wait(50);
  assert.equal(room.winner, null);

  room.players[0].items.forceReturn = { owned: 0, earned: 2, state: { note: 'x' } };
  host.emit('game:start'); // start ulang di tengah game harus ditolak
  await wait(50);
  assert.equal(room.players[0].items.forceReturn.earned, 2);

  room.winner = room.players[1].id;
  host.emit('game:restart');
  await wait(80);
  assert.equal(room.winner, null);
  assert.equal(room.players[0].items.forceReturn.earned, 0, 'item hasil pertandingan hilang saat main lagi');
  assert.deepEqual(room.players[0].items.forceReturn.state, {});
  assert.deepEqual(room.pawns[room.players[0].id], [0, 0, 0, 0]);
});

test('chat dikirim sebagai event terpisah dan dibatasi kecepatannya', async () => {
  const { sockets } = await createRoomWith(['A', 'B']);
  const received = [];
  sockets[1].socket.on('room:chat_message', m => received.push(m.text));
  for (let i = 0; i < 8; i++) sockets[0].socket.emit('room:chat', { text: `halo ${i}` });
  await wait(150);
  assert.equal(received.length, 5);
});

test('memakan bidak lawan di petak Black Hole tetap memberi bonus giliran', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  a.emit('room:update_settings', { blackHole: true });
  await wait(30);
  a.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const [pa, pb] = room.players;
  // Merah val 2 + 3 = val 5 -> track 4 (Black Hole). Hijau val 35 -> track (10 + 34) % 40 = 4.
  room.pawns[pa.id] = [2, 0, 0, 0];
  room.pawns[pb.id] = [35, 0, 0, 0];
  room.dice = 3;
  a.emit('game:move', { pawn: 0 });
  await wait(3 * 220 + 600);
  assert.equal(room.pawns[pb.id][0], 0, 'bidak lawan harus kembali ke markas');
  assert.equal(room.turn, 0, 'pemain yang memakan harus mendapat giliran lagi');
  assert.equal(room.dice, null);
  assert.equal(pa.diceStats.captureStreak, 1, 'rantai makan tercatat untuk peredam dadu');
});

test('koneksi putus di lobby tidak langsung menghapus kursi', async () => {
  const { code, sockets, room } = await createRoomWith(['A', 'B']);
  const colorB = room.players[1].color;
  sockets[1].socket.disconnect();
  await wait(80);
  assert.equal(room.players.length, 2);
  assert.equal(room.players[1].connected, false);

  const again = await connect();
  again.emit('room:join', { code, sessionId: sockets[1].sessionId, name: 'B' });
  const rejoined = await once(again, 'room:joined');
  assert.equal(rejoined.reconnected, true);
  assert.equal(room.players[1].connected, true);
  assert.equal(room.players[1].color, colorB);
});

test('pemain yang terputus di tengah giliran tidak langsung dimainkan sistem', async () => {
  const { code, sockets, room } = await createRoomWith(['A', 'B']);
  sockets[0].socket.emit('game:start');
  await wait(80);
  sockets[0].socket.disconnect(); // giliran A, lalu sinyal putus
  await wait(2500);
  assert.equal(room.players[0].autoPlayCount, 0, 'auto-play tidak boleh langsung mengambil giliran');
  assert.equal(room.dice, null);

  const again = await connect();
  again.emit('room:join', { code, sessionId: sockets[0].sessionId, name: 'A' });
  await once(again, 'room:joined');
  again.emit('game:roll');
  await wait(900);
  assert.notEqual(room.dice, null, 'pemain bisa melempar dadu sendiri setelah tersambung ulang');
  assert.equal(room.players[0].autoPlayCount, 0);
});

test('room aktif muncul di daftar pembuatnya dan kursinya ditahan saat terputus', async () => {
  const u = await register('pembuat_room');
  const others = await register('teman_main');
  const host = await connect();
  host.emit('room:create', { token: u.token });
  const { code } = await once(host, 'room:joined');
  const friend = await connect();
  friend.emit('room:join', { code, token: others.token });
  await once(friend, 'room:joined');
  const room = rooms.get(code);

  host.disconnect();
  await wait(100);
  assert.equal(room.players.length, 2, 'kursi pembuat room tetap ada');
  assert.equal(room.lobbyRemovals.size, 0, 'kursi pembuat room tidak dijadwalkan dilepas');

  const res = await fetch(`${url}/api/rooms/active`, { headers: { Authorization: `Bearer ${u.token}` } });
  const body = await res.json();
  const listed = body.rooms.find(r => r.code === code);
  assert.ok(listed, 'room tampil di daftar room aktif');
  assert.equal(listed.isCreator, true);

  const back = await connect();
  back.emit('room:join', { code, token: u.token });
  const rejoined = await once(back, 'room:joined');
  assert.equal(rejoined.reconnected, true);
  assert.equal(room.host, back.id, 'pembuat room kembali menjadi host');
});

test('lobby yang ditinggal semua pemain tetap ada (dijadwalkan dihapus setelah 5 menit)', async () => {
  const { code, sockets, room } = await createRoomWith(['Solo']);
  sockets[0].socket.disconnect();
  await wait(100);
  assert.equal(rooms.get(code), room, 'room tidak langsung dihapus');
  assert.ok(room.cleanupTimer, 'penghapusan dijadwalkan');
});

test('dapat 6 tanpa langkah yang mungkin tetap mendapat lemparan bonus', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  a.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const pa = room.players[0];
  // Tiga bidak finish, satu di jalur finish (val 41): angka 6 melewati finish
  room.pawns[pa.id] = [41, 44, 44, 44];
  const crypto = require('crypto');
  const original = crypto.randomInt;
  crypto.randomInt = max => max - 1; // angka acak tertinggi -> dadu = 6
  try {
    a.emit('game:roll');
    await wait(750 + 1300 + 300);
  } finally {
    crypto.randomInt = original;
  }
  assert.equal(room.turn, 0, 'giliran tetap milik pemain yang dapat 6');
  assert.equal(room.dice, null, 'boleh melempar lagi');
});

test('langkah otomatis pemain AFK memakai pertimbangan bot, bukan bidak pertama', async () => {
  const engine = require('./engine');
  const { sockets, room } = await createRoomWith(['A', 'B']);
  sockets[0].socket.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const [pa, pb] = room.players;
  // Dadu 2: bidak 0 (val 3) akan mendarat tepat di depan bidak hijau -> berisiko; bidak 1 (val 20) aman
  room.pawns[pa.id] = [3, 20, 0, 0];
  room.pawns[pb.id] = [32, 0, 0, 0];
  room.dice = 2;
  engine.executeAutoPlay(room, pa);
  await wait(2500);
  clearTimeout(room.turnTimer);
  assert.deepEqual(room.pawns[pa.id].slice(0, 2), [3, 22], 'bidak yang aman yang dijalankan');
  assert.equal(pa.autoPlayCount, 1);
});

test('catatan dadu pemain tersimpan di server tapi tidak dikirim ke klien', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  a.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const update = new Promise(resolve => a.on('room:update', r => r.dice !== null && resolve(r)));
  a.emit('game:roll');
  const pub = await update;
  clearTimeout(room.turnTimer);
  assert.equal(room.players[0].diceStats.total, 1);
  assert.equal(pub.players[0].diceStats, undefined);
});

test('hitung mundur giliran dikirim ke klien dan hilang saat pemain bertindak', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  const withClock = new Promise(resolve => a.on('room:update', r => r.turnClock && resolve(r)));
  a.emit('game:start');
  const pub = await withClock;
  assert.equal(pub.turnClock.playerId, room.players[0].id);
  assert.equal(pub.turnClock.totalMs, 15000);
  assert.ok(pub.turnClock.remainingMs > 14000 && pub.turnClock.remainingMs <= 15000);
  assert.equal(pub.turnClock.endsAt, undefined, 'jam server tidak dikirim, cukup sisa waktunya');

  a.emit('game:roll');
  await wait(50);
  assert.equal(room.turnClock, null, 'jam berhenti begitu dadu dilempar');
  clearTimeout(room.turnTimer);
});

test('pemain diberi tahu saat room ditutup karena semua pemain manusia OUT', async () => {
  const lobby = require('./lobby');
  const { sockets, room } = await createRoomWith(['A']);
  const a = sockets[0].socket;
  lobby.setMatchmakingTimeoutMs(50);
  try {
    a.emit('room:find_random', { targetPlayers: 2 });
    await wait(160);
  } finally {
    lobby.setMatchmakingTimeoutMs(null);
  }
  assert.equal(room.started, true);
  clearTimeout(room.turnTimer);
  const closed = new Promise(resolve => a.once('room:closed', resolve));
  room.players[0].autoPlayCount = 3; // sudah 3x tidak jalan
  require('./engine').executeAutoPlay(room, room.players[0]);
  const msg = await closed;
  assert.equal(msg.code, room.code);
  assert.match(msg.reason, /OUT/);
  assert.equal(rooms.has(room.code), false);
});

test('lemparan 6, 6, lalu 1 tidak kena hangus 3x angka 6 dan bidak tetap bisa jalan', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  a.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const pa = room.players[0];
  const crypto = require('crypto');
  const original = crypto.randomInt;
  // Angka acak tertinggi -> dadu 6, terendah -> dadu 1
  const rollAs = face => { crypto.randomInt = max => (face === 6 ? max - 1 : 0); };
  const roll = async face => {
    rollAs(face);
    a.emit('game:roll');
    await wait(900);
    clearTimeout(room.turnTimer);
  };
  const move = async pawn => {
    a.emit('game:move', { pawn });
    await wait(1800);
    clearTimeout(room.turnTimer);
  };
  try {
    await roll(6);
    assert.equal(room.dice, 6);
    await move(0); // keluar markas
    await roll(6);
    assert.equal(room.dice, 6);
    await move(0); // 1 -> 7
    await roll(1);
    assert.equal(room.dice, 1, 'angka 1 keluar, bukan giliran hangus');
    assert.equal(room.turn, 0, 'giliran masih milik pemain yang melempar');
    assert.equal(room.consecutiveSixes, 0);
    assert.ok(require('./store').publicRoom(room).movable.length > 0, 'ada bidak yang bisa jalan');
    await move(0); // 7 -> 8
    assert.equal(room.pawns[pa.id][0], 8, 'bidak benar-benar jalan');
    assert.equal(room.turn, 1, 'setelah angka 1, giliran pindah');
  } finally {
    crypto.randomInt = original;
  }
});

test('6 tiga kali berturut-turut: giliran hangus dan bidak tidak jalan', async () => {
  const { sockets, room } = await createRoomWith(['A', 'B']);
  const a = sockets[0].socket;
  a.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);
  const pa = room.players[0];
  const crypto = require('crypto');
  const original = crypto.randomInt;
  crypto.randomInt = max => max - 1; // selalu dadu 6
  const roll = async () => {
    a.emit('game:roll');
    await wait(900);
    clearTimeout(room.turnTimer);
  };
  try {
    await roll();
    a.emit('game:move', { pawn: 0 }); // keluar markas
    await wait(1800);
    clearTimeout(room.turnTimer);
    await roll();
    a.emit('game:move', { pawn: 0 }); // 1 -> 7
    await wait(1800);
    clearTimeout(room.turnTimer);
    await roll(); // 6 yang ketiga: hangus

    assert.equal(room.turn, 1, 'giliran langsung pindah');
    assert.equal(room.pawns[pa.id][0], 7, 'bidak tidak jalan');
    assert.match(room.history[0].text, /3x berturut-turut/);
  } finally {
    crypto.randomInt = original;
    clearTimeout(room.turnTimer);
  }
});

test('Pemain yang dinyatakan OUT tetap bisa masuk room untuk menonton (chat aktif, tidak bisa roll/ambil host)', async () => {
  const ua = await register('spec_a_' + Date.now().toString(36).slice(-5));
  const ub = await register('spec_b_' + Date.now().toString(36).slice(-5));
  const uc = await register('spec_c_' + Date.now().toString(36).slice(-5));

  const sockA = await connect();
  sockA.emit('room:create', { token: ua.token });
  const joinedA = await once(sockA, 'room:joined');
  const code = joinedA.code;

  const sockB = await connect();
  sockB.emit('room:join', { code, token: ub.token });
  await once(sockB, 'room:joined');

  const sockC = await connect();
  sockC.emit('room:join', { code, token: uc.token });
  await once(sockC, 'room:joined');

  const room = rooms.get(code);
  sockA.emit('game:start');
  await wait(80);
  clearTimeout(room.turnTimer);

  // 1. Pemain A menyerah/keluar di tengah match 3 orang -> A berstatus OUT, host berpindah ke B
  sockA.emit('room:leave', { code });
  await wait(100);
  const playerA = room.players.find(p => p.userId === ua.user.id);
  const playerB = room.players.find(p => p.userId === ub.user.id);
  assert.equal(playerA.isOut, true);
  assert.equal(playerB.isHost, true, 'host berpindah ke pemain aktif');

  // 2. Room tetap tampil di /api/rooms/active dengan isOut: true agar A bisa masuk menonton
  const activeRes = await fetch(`${url}/api/rooms/active`, {
    headers: { Authorization: `Bearer ${ua.token}` }
  });
  const activeBody = await activeRes.json();
  const listed = activeBody.rooms.find(r => r.code === code);
  assert.ok(listed, 'room yang masih berlangsung tetap muncul bagi pemain OUT');
  assert.equal(listed.isOut, true);

  // 3. A masuk kembali memakai socket baru untuk menonton pertandingan
  const specA = await connect();
  const updatePromise = once(specA, 'room:update');
  specA.emit('room:join', { code, token: ua.token });
  const rejoinedA = await once(specA, 'room:joined');
  const roomState = await updatePromise;
  assert.equal(rejoinedA.reconnected, true);
  assert.equal(rejoinedA.isOut, true);
  assert.equal(roomState.code, code);
  assert.equal(playerA.isHost, false, 'pemain OUT yang menonton tidak boleh merebut status host dari pemain aktif');

  // 4. A sebagai penonton OUT bisa mengirim chat ke room
  const chatPromise = once(sockB, 'room:chat_message');
  specA.emit('room:chat', { text: 'Semangat kawan!' });
  const receivedChat = await chatPromise;
  assert.equal(receivedChat.text, 'Semangat kawan!');

  // 5. A sebagai penonton OUT dilarang melempar dadu meski mengirim event game:roll
  const turnBefore = room.turn;
  specA.emit('game:roll');
  await wait(80);
  assert.equal(room.rolling, false);
  assert.equal(room.dice, null);
  assert.equal(room.turn, turnBefore);

  // 6. Pemain B kena OUT 3x Auto-Play saat gilirannya -> tetap bisa reconnect & menonton tanpa re-aktifasi giliran
  const engine = require('./engine');
  room.turn = room.players.findIndex(p => p.userId === ub.user.id);
  playerB.autoPlayCount = 3;
  engine.executeAutoPlay(room, playerB);
  await wait(80);
  clearTimeout(room.turnTimer);
  assert.equal(playerB.isOut, true);

  sockB.disconnect();
  await wait(60);
  const specB = await connect();
  specB.emit('room:join', { code, token: ub.token });
  const rejoinedB = await once(specB, 'room:joined');
  assert.equal(rejoinedB.reconnected, true);
  assert.equal(rejoinedB.isOut, true);

  clearTimeout(room.turnTimer);
});

test('penambahan bot manual (room:add_bot / room:remove_bot) ditolak', async () => {
  const { sockets, room } = await createRoomWith(['HostOnly']);
  const host = sockets[0].socket;

  const errPromise = once(host, 'room:error');
  host.emit('room:add_bot');
  const errMsg = await errPromise;
  assert.match(errMsg, /tidak tersedia|Cari Pemain Acak/i);
  assert.equal(room.players.length, 1);

  const errRemove = once(host, 'room:error');
  host.emit('room:remove_bot');
  assert.match(await errRemove, /tidak tersedia/i);
});

test('room:find_random mewajibkan pilihan jumlah pemain valid (2, 3, atau 4)', async () => {
  const { sockets } = await createRoomWith(['HostCheck']);
  const host = sockets[0].socket;

  for (const badTarget of [undefined, null, 1, 5, 'abc']) {
    const res = await emitAck(host, 'room:find_random', { targetPlayers: badTarget });
    assert.equal(res.ok, false);
    assert.match(res.error, /jumlah pemain/i);
  }
});

test('room:find_random mempertemukan 2 pemain manusia organik secara acak tanpa bot', async () => {
  const u1 = await register(`org_a_${Date.now().toString(36).slice(-5)}`);
  const u2 = await register(`org_b_${Date.now().toString(36).slice(-5)}`);
  const s1 = await connect();
  const s2 = await connect();

  s1.emit('room:create', { token: u1.token });
  const joined1 = await once(s1, 'room:joined');
  s2.emit('room:create', { token: u2.token });
  const joined2 = await once(s2, 'room:joined');
  assert.notEqual(joined1.code, joined2.code);

  const searchRes1 = await emitAck(s1, 'room:find_random', { targetPlayers: 2 });
  assert.equal(searchRes1.ok, true);
  assert.equal(searchRes1.matched, false);

  const mergedJoined2 = once(s2, 'room:joined');
  const searchRes2 = await emitAck(s2, 'room:find_random', { targetPlayers: 2 });
  assert.equal(searchRes2.ok, true);
  assert.equal(searchRes2.matched, true);
  assert.equal(searchRes2.code, joined1.code);

  const moved2 = await mergedJoined2;
  assert.equal(moved2.code, joined1.code);

  const matchedRoom = rooms.get(joined1.code);
  assert.ok(matchedRoom);
  assert.equal(matchedRoom.started, true);
  assert.equal(matchedRoom.players.length, 2);
  assert.equal(matchedRoom.players.every(p => !p.isBot), true);
  assert.equal(rooms.has(joined2.code), false);
  clearTimeout(matchedRoom.turnTimer);
});

test('room:find_random fallback mengisi bot organik dengan nama, username, Ava SVG, dan samaran isBot:false ke klien', async () => {
  const lobby = require('./lobby');
  const u = await register(`solo_${Date.now().toString(36).slice(-5)}`);
  const host = await connect();
  host.emit('room:create', { token: u.token });
  const { code } = await once(host, 'room:joined');

  let lastPublicRoom = null;
  host.on('room:update', state => {
    if (state.started) lastPublicRoom = state;
  });

  lobby.setMatchmakingTimeoutMs(50);
  try {
    const searchAck = await emitAck(host, 'room:find_random', { targetPlayers: 4 });
    assert.equal(searchAck.ok, true);
    assert.equal(searchAck.matched, false);
    await wait(200);
  } finally {
    lobby.setMatchmakingTimeoutMs(null);
  }

  const room = rooms.get(code);
  assert.equal(room.started, true);
  assert.equal(room.players.length, 4);
  clearTimeout(room.turnTimer);

  const serverBots = room.players.slice(1);
  assert.equal(serverBots.length, 3);
  assert.equal(serverBots.every(b => b.isBot === true && b.organicBot === true), true);
  assert.equal(new Set(serverBots.map(b => b.username)).size, 3);
  assert.equal(new Set(serverBots.map(b => b.name)).size, 3);
  for (const b of serverBots) {
    assert.equal(/\s/.test(b.name), false, `nama bot organik harus tanpa spasi (bukan nama lengkap): ${b.name}`);
    assert.match(b.username, /^[a-zA-Z0-9._-]{3,20}$/);
    assert.match(b.avatar, /^\/api\/avatars\/ava\/[a-zA-Z0-9._-]+\.svg$/);
    const avaRes = await fetch(`${url}${b.avatar}`);
    assert.equal(avaRes.status, 200);
    assert.match(avaRes.headers.get('content-type') || '', /image\/svg\+xml/i);
    const svg = await avaRes.text();
    assert.match(svg, /^<svg\b/);
  }

  // Klien melihat bot organik seolah pemain biasa (isBot: false)
  assert.ok(lastPublicRoom);
  assert.equal(lastPublicRoom.players.length, 4);
  assert.equal(lastPublicRoom.players.every(p => p.isBot === false && p.organicBot === undefined), true);

  // Validasi seed invalid mengembalikan 404
  const badAva = await fetch(`${url}/api/avatars/ava/not!valid.svg`);
  assert.equal(badAva.status, 404);
});

test('matchmaking JakLudo melawan bot organik (bawaan) tidak memberi Coins/Poin dan tidak mencatat bot di leaderboard', async () => {
  const lobby = require('./lobby');
  const u = await register(`cuan_${Date.now().toString(36).slice(-5)}`);
  const before = leaderboardApi().getLeaderboard().find(e => e.userId === u.user.id).points;

  const host = await connect();
  host.emit('room:create', { token: u.token });
  const { code } = await once(host, 'room:joined');

  lobby.setMatchmakingTimeoutMs(50);
  try {
    await emitAck(host, 'room:find_random', { targetPlayers: 2 });
    await wait(180);
  } finally {
    lobby.setMatchmakingTimeoutMs(null);
  }

  const room = rooms.get(code);
  assert.equal(room.started, true);
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimeout);

  // Buat pemain manusia tepat 1 langkah sebelum finish seluruh bidak
  const humanPlayer = room.players[0];
  room.turn = 0;
  room.dice = 2;
  room.pawns[humanPlayer.id] = [42, 44, 44, 44];
  host.emit('game:move', { pawn: 0 });
  await wait(2 * 220 + 600);

  // Bawaan: satu manusia melawan bot matchmaking tidak dihitung (lihat modules/rewards/config.js)
  assert.equal(room.winner, humanPlayer.id);
  assert.equal(room.matchResult?.awards?.[humanPlayer.id], undefined);

  const board = leaderboardApi().getLeaderboard();
  const after = board.find(e => e.userId === u.user.id).points;
  assert.equal(after, before);
  assert.equal(board.some(e => e.username === room.players[1].username), false);
});

test('tombol 1 klik room:invite_friends mengundang teman online ke room JakLudo', async () => {
  const ts = Date.now().toString(36).slice(-5);
  const u1 = await register(`inv1_${ts}`);
  const u2 = await register(`inv2_${ts}`);

  await fetch(`${url}/api/friends/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
    body: JSON.stringify({ username: u2.user.username })
  });
  await fetch(`${url}/api/friends/${u1.user.id}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${u2.token}` }
  });

  const s1 = await connect();
  const s2 = await connect();
  await emitAck(s1, 'social:identify', { token: u1.token });
  await emitAck(s2, 'social:identify', { token: u2.token });

  s1.emit('room:create', { token: u1.token });
  const { code } = await once(s1, 'room:joined');

  const invitePromise = once(s2, 'room:invite');
  const res = await emitAck(s1, 'room:invite_friends', {});
  assert.equal(res.ok, true);
  assert.equal(res.invitedCount, 1);

  const invite = await invitePromise;
  assert.equal(invite.code, code);
  assert.equal(invite.gameType, 'ludo');
});

test('room:cancel_random membatalkan pencarian pemain acak tanpa memunculkan bot', async () => {
  const { sockets, room } = await createRoomWith(['Canceller']);
  const host = sockets[0].socket;

  const res = await emitAck(host, 'room:find_random', { targetPlayers: 3 });
  assert.equal(res.ok, true);
  assert.equal(room.matchmaking?.active, true);

  host.emit('room:cancel_random');
  await wait(80);
  assert.equal(room.matchmaking, null);
  assert.equal(room.started, false);
  assert.equal(room.players.length, 1);
});

test('tersedot Black Hole memberi blackHoleGrace=3 pada diceStats di server (tetap tersembunyi dari payload klien)', async () => {
  const { sockets, room } = await createRoomWith(['LuckyA', 'LuckyB']);
  const [a] = sockets;
  a.socket.emit('room:update_settings', { blackHole: true });
  await wait(80);
  a.socket.emit('game:start');
  await waitForRoom(a.socket, r => r.started === true);

  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  // Red val 4 -> +1 = 5 (track 4 = Black Hole)
  room.pawns[a.playerId] = [4, 0, 0, 0];

  const bhPromise = waitForRoom(
    a.socket,
    r => !r.animatingMove && r.lastBlackHole?.playerId === a.playerId
  );
  a.socket.emit('game:move', { pawn: 0 });
  const publicState = await bhPromise;

  assert.equal(room.players[0].diceStats.blackHoleGrace, 3);
  assert.equal(publicState.players[0].diceStats, undefined);
});

test('urutan giliran tetap searah jarum jam (red -> green -> yellow -> blue) meski kursi tengah lobby keluar dan digantikan pemain baru', async () => {
  const engine = require('./engine');
  const { code, sockets, room } = await createRoomWith(['TurnA', 'TurnB', 'TurnC', 'TurnD']);
  assert.deepEqual(room.players.map(p => p.color), ['red', 'green', 'yellow', 'blue']);

  // Pemain kursi ke-2 (green) keluar di lobby, lalu pemain baru E bergabung (mendapat warna green)
  const leftGreen = waitForRoom(sockets[0].socket, r => r.players.length === 3);
  sockets[1].socket.emit('room:leave', {});
  await leftGreen;
  assert.deepEqual(room.players.map(p => p.color), ['red', 'yellow', 'blue']);

  const sockE = await connect();
  const joinedE = once(sockE, 'room:joined');
  sockE.emit('room:join', { code, name: 'TurnE' });
  await joinedE;

  assert.deepEqual(room.players.map(p => p.color), ['red', 'green', 'yellow', 'blue']);

  const startPromise = waitForRoom(sockets[0].socket, r => r.started === true);
  sockets[0].socket.emit('game:start');
  await startPromise;

  const seenColors = [room.players[room.turn].color];
  for (let i = 0; i < 4; i++) {
    clearTimeout(room.turnTimer);
    engine.advanceTurn(room);
    seenColors.push(room.players[room.turn].color);
  }
  assert.deepEqual(seenColors, ['red', 'green', 'yellow', 'blue', 'red']);
});

test('triggerTurn tidak menjadwalkan timer tumpang tindih saat passTimer masih aktif', async () => {
  const engine = require('./engine');
  const { sockets, room } = await createRoomWith(['PassA', 'PassB']);
  const [a] = sockets;
  a.socket.emit('game:start');
  await waitForRoom(a.socket, r => r.started === true);

  clearTimeout(room.turnTimer);
  room.turnTimer = null;
  room.turnClock = null;

  let fired = false;
  room.passTimer = setTimeout(() => { fired = true; }, 5000);
  engine.triggerTurn(room);

  assert.equal(room.turnTimer, null, 'triggerTurn wajib menunda penjadwalan timer selama passTimer berjalan');
  assert.equal(room.turnClock, null, 'turnClock tidak boleh muncul saat passTimer aktif');
  clearTimeout(room.passTimer);
  room.passTimer = null;
  assert.equal(fired, false);
});
