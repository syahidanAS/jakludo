// Integration test skin Ludo dan skill-nya lewat socket sungguhan (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../../index');
const bootstrap = require('../../../bootstrap/state');
bootstrap.initLocal();
const leaderboardApi = () => require('../../leaderboard');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const { connect, register } = harness;
const { once, wait, waitForRoom } = helpers;

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

async function registerWithSkin(prefix, skinId = null) {
  const uname = `${prefix}_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;
  const auth = await register(uname);
  if (skinId) {
    await leaderboardApi().awardUserPoints(auth.user.id, 6000);
    await fetch(`${url}/api/economy/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ diamonds: 40, direction: 'coins_to_diamonds' })
    });
    const buyRes = await fetch(`${url}/api/economy/skins/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ skinId })
    });
    assert.equal(buyRes.status, 200);
    const eqRes = await fetch(`${url}/api/economy/skins/equip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ skinId })
    });
    assert.equal(eqRes.status, 200);
  }
  return auth;
}

test('Emerald Green Anti-Eliminasi: injakan butuh konfirmasi, selamat saat dipakai, dan hanya 1x sebelum diisi ulang', async () => {
  const authA = await registerWithSkin('em_att', null);
  const authB = await registerWithSkin('em_def', 'emerald_green');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockB, r => r.started === true);
  sockA.emit('game:start');
  const startedState = await startPromise;

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);
  const defPublic = startedState.players.find(p => p.id === joinedB.playerId);
  assert.deepEqual(defPublic.skinSkills.antiElimination, { charges: 1, max: 3 });

  // Red (A) di 15 maju 1 -> 16 (track 15); Green (B) di 6 (track 15)
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [15, 0, 0, 0];
  room.pawns[joinedB.playerId] = [6, 0, 0, 0];

  const promptPromise = waitForRoom(
    sockB,
    r => r.pendingShield?.source === 'skinShield' && r.pendingShield?.event === 'stomp'
  );
  sockA.emit('game:move', { pawn: 0 });
  const promptState = await promptPromise;
  assert.equal(promptState.pendingShield.playerId, joinedB.playerId);
  assert.equal(promptState.pendingShield.skinKey, 'emerald_green');
  assert.equal(promptState.pendingShield.charges, 1);

  const afterConfirmPromise = waitForRoom(
    sockB,
    r => !r.pendingShield && r.turn === 1 && r.lastItemEvent?.itemId === 'skinAntiElimination'
  );
  sockB.emit('game:shield_decision', { use: true });
  const afterConfirm = await afterConfirmPromise;

  // Bidak B tetap di lintasan (tidak pulang ke 0), A tetap di 16, skill berkurang jadi 0, A tidak dapat bonus makan
  assert.equal(afterConfirm.pawns[joinedB.playerId][0], 6);
  assert.equal(afterConfirm.pawns[joinedA.playerId][0], 16);
  assert.equal(afterConfirm.players[1].skinSkills.antiElimination.charges, 0);
  assert.equal(afterConfirm.turn, 1);

  // Injak kedua kali saat skill 0 -> langsung tereliminasi tanpa konfirmasi
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId][0] = 15;
  const secondStompPromise = waitForRoom(
    sockB,
    r => !r.animatingMove && r.pawns[joinedB.playerId][0] === 0
  );
  sockA.emit('game:move', { pawn: 0 });
  const afterSecondStomp = await secondStompPromise;
  assert.equal(afterSecondStomp.pawns[joinedB.playerId][0], 0);
  assert.equal(afterSecondStomp.pendingShield, null);
});

test('Galaxy Purple Anti-Eliminasi: menolak konfirmasi & timeout konfirmasi tidak mengaktifkan skill', async () => {
  const engine = require('../engine');
  const authA = await registerWithSkin('gx_att', null);
  const authB = await registerWithSkin('gx_def', 'galaxy_purple');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockB, r => r.started === true);
  sockA.emit('game:start');
  await startPromise;

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  // 1. Pemain menolak konfirmasi -> tereliminasi, charge 1 tetap utuh, penyerang dapat bonus giliran
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [15, 0, 0, 0];
  room.pawns[joinedB.playerId] = [6, 0, 0, 0];

  const prompt1Promise = waitForRoom(sockB, r => r.pendingShield?.source === 'skinShield');
  sockA.emit('game:move', { pawn: 0 });
  const prompt1 = await prompt1Promise;
  assert.equal(prompt1.pendingShield.skinKey, 'galaxy_purple');

  const afterDeclinePromise = waitForRoom(
    sockB,
    r => !r.pendingShield && r.pawns[joinedB.playerId][0] === 0
  );
  sockB.emit('game:shield_decision', { use: false });
  const afterDecline = await afterDeclinePromise;
  assert.equal(afterDecline.players[1].skinSkills.antiElimination.charges, 2);
  assert.equal(afterDecline.turn, 0, 'penyerang mendapat bonus giliran karena eliminasi berhasil');

  // 2. Pemain tidak mengonfirmasi hingga waktu habis -> tidak otomatis terpakai, bidak tereliminasi
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [15, 0, 0, 0];
  room.pawns[joinedB.playerId] = [6, 0, 0, 0];

  const prompt2Promise = waitForRoom(sockB, r => r.pendingShield?.source === 'skinShield');
  sockA.emit('game:move', { pawn: 0 });
  await prompt2Promise;

  const afterTimeoutPromise = waitForRoom(
    sockB,
    r => !r.pendingShield && r.pawns[joinedB.playerId][0] === 0
  );
  // Simulasikan timer keputusan habis untuk skinShield (defaultUse = false)
  engine.resolvePendingShield(room, false, { timedOut: true });
  const afterTimeout = await afterTimeoutPromise;
  assert.equal(afterTimeout.players[1].skinSkills.antiElimination.charges, 2);
});

test('Anti-Eliminasi tidak menahan Force Return: perisai yang ditawarkan langsung Universal Shield dan skill skin tidak terpakai', async () => {
  const authA = await registerWithSkin('fr_att', null);
  const authB = await registerWithSkin('fr_def', 'emerald_green');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  sockA.emit('game:start');
  await waitForRoom(sockB, r => r.started === true);

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = null;
  room.players[0].items.forceReturn = { owned: 0, earned: 2, state: {} };
  room.players[1].items.universalShield = { owned: 0, earned: 1, state: {} };
  room.pawns[joinedA.playerId] = [5, 0, 0, 0];
  room.pawns[joinedB.playerId] = [8, 0, 0, 0];

  // Serangan 1: B punya Universal Shield -> yang ditawarkan perisai item, bukan skill Anti-Eliminasi
  const promptUniversal = waitForRoom(sockB, r => Boolean(r.pendingShield));
  sockA.emit('game:use_item', { itemId: 'forceReturn', target: { playerId: joinedB.playerId, pawnIdx: 0 } });
  const prompted = await promptUniversal;
  assert.equal(prompted.pendingShield.source, 'item');
  assert.equal(prompted.pendingShield.itemId, 'universalShield');

  const afterUniversal = waitForRoom(sockB, r => !r.pendingShield && r.lastItemEvent?.itemId === 'universalShield');
  sockB.emit('game:shield_decision', { use: true });
  const shielded = await afterUniversal;
  assert.equal(shielded.pawns[joinedB.playerId][0], 8);
  assert.equal(shielded.players[1].skinSkills.antiElimination.charges, 1);

  // Serangan 2: perisai item habis -> bidak langsung pulang, skill Anti-Eliminasi tetap utuh
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = null;
  let skinPrompted = false;
  sockB.on('room:update', r => {
    if (r.pendingShield?.source === 'skinShield') skinPrompted = true;
  });
  const sentHome = waitForRoom(sockB, r => r.pawns[joinedB.playerId][0] === 0);
  sockA.emit('game:use_item', { itemId: 'forceReturn', target: { playerId: joinedB.playerId, pawnIdx: 0 } });
  const homeState = await sentHome;
  assert.equal(skinPrompted, false);
  assert.equal(homeState.players[1].skinSkills.antiElimination.charges, 1);
  clearTimeout(room.turnTimer);
});

test('Anti-Eliminasi bertambah saat masuk finish (maks 3), tidak menahan Black Hole, dan tidak persistent antar permainan', async () => {
  const authA = await registerWithSkin('cap_em', 'emerald_green');
  const authB = await registerWithSkin('cap_cl', 'classic_gold');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  sockA.emit('game:start');
  const startState = await waitForRoom(sockA, r => r.started === true);
  assert.equal(startState.players[0].skinSkills.antiElimination.charges, 1);
  assert.equal(startState.players[1].skinSkills?.antiElimination ?? null, null, 'classic_gold tidak punya skill Anti-Eliminasi');

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  // 1. Pastikan Black Hole tidak ditahan oleh skill Anti-Eliminasi
  room.settings.blackHole = true;
  room.turn = 0;
  room.dice = 1;
  // Red (offset 0) val 5 -> track 4 (Black Hole)
  room.pawns[joinedA.playerId] = [4, 43, 43, 43];
  const blackHolePromise = waitForRoom(
    sockA,
    r => !r.animatingMove && r.pawns[joinedA.playerId][0] === 0 && r.lastBlackHole?.playerId === joinedA.playerId
  );
  sockA.emit('game:move', { pawn: 0 });
  const afterBH = await blackHolePromise;
  assert.equal(afterBH.pendingShield, null);
  assert.equal(afterBH.players[0].skinSkills.antiElimination.charges, 1);

  // 2. Finish bidak ke-1 (charges 1 -> 2), ke-2 (2 -> 3), ke-3 (tetap maks 3)
  for (const [pawnIdx, expectedCharges] of [[1, 2], [2, 3], [3, 3]]) {
    clearTimeout(room.turnTimer);
    room.turn = 0;
    room.dice = 1;
    const goalPromise = waitForRoom(
      sockA,
      r => !r.animatingMove && r.pawns[joinedA.playerId][pawnIdx] === 44 && r.turn === 0
    );
    sockA.emit('game:move', { pawn: pawnIdx });
    const afterGoal = await goalPromise;
    assert.equal(afterGoal.players[0].skinSkills.antiElimination.charges, expectedCharges);
  }

  // 3. Finish bidak terakhir -> permainan selesai & skill dibersihkan (non-persistent)
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [43, 44, 44, 44];
  const winPromise = waitForRoom(sockA, r => r.winner === joinedA.playerId);
  sockA.emit('game:move', { pawn: 0 });
  const winState = await winPromise;
  assert.equal(winState.players[0].skinSkills?.antiElimination ?? null, null);
  assert.equal(room.players[0].skinSkills?.antiElimination?.charges ?? 0, 0);

  // 4. Main lagi -> skill dimulai ulang dari 1 (tidak membawa sisa 3 dari laga sebelumnya)
  const restartPromise = waitForRoom(sockA, r => r.started === true && !r.winner);
  sockA.emit('game:restart');
  const restarted = await restartPromise;
  assert.equal(restarted.players[0].skinSkills.antiElimination.charges, 1);

  // 5. Jika skin dilepas sebelum permainan baru, skill tidak ada di permainan berikutnya
  const finishSecond = waitForRoom(sockA, r => r.winner === joinedA.playerId);
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [43, 44, 44, 44];
  sockA.emit('game:move', { pawn: 0 });
  await finishSecond;

  const uneqRes = await fetch(`${url}/api/economy/skins/equip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: null })
  });
  assert.equal(uneqRes.status, 200);

  const restartNoSkin = waitForRoom(sockA, r => r.started === true && !r.winner);
  sockA.emit('game:restart');
  const afterUnequipRestart = await restartNoSkin;
  assert.equal(afterUnequipRestart.players[0].skinSkills?.antiElimination ?? null, null);
});

test('Classic Gold Invisible: sembunyikan posisi & animasi dari musuh, cegah Force Return, dan berakhir dalam 1 putaran', async () => {
  const authA = await registerWithSkin('inv_gold', 'classic_gold');
  const authB = await registerWithSkin('inv_opp', null);
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  const startState = await startPromise;

  assert.deepEqual(startState.players[0].skinSkills.invisible, { charges: 2, max: 2, active: false });

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = null;
  room.pawns[joinedA.playerId] = [5, 0, 0, 44];
  room.pawns[joinedB.playerId] = [5, 0, 0, 0];
  room.players[1].items.forceReturn = { owned: 0, earned: 1, state: {} };

  const unseenUpdatesB = [];
  const collectB = state => unseenUpdatesB.push(state);
  sockB.on('room:update', collectB);

  const actPromiseA = waitForRoom(sockA, r => r.players[0].skinSkills?.invisible?.active === true);
  const actPromiseB = waitForRoom(sockB, r => r.players[0].skinSkills?.invisible?.active === true);
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  const [viewA, viewB] = await Promise.all([actPromiseA, actPromiseB]);

  assert.equal(viewA.players[0].skinSkills.invisible.charges, 1);
  assert.deepEqual(viewA.pawns[joinedA.playerId], [5, 0, 0, 44]);
  assert.deepEqual(viewB.pawns[joinedA.playerId], [null, null, null, 44]);

  // Gerak saat Invisible: animasi & posisi A tidak bocor ke B, lalu giliran berpindah ke B
  clearTimeout(room.turnTimer);
  room.dice = 2;
  const turnToBPromise = waitForRoom(sockB, r => r.turn === 1 && !r.animatingMove);
  sockA.emit('game:move', { pawn: 0 });
  const stateTurnB = await turnToBPromise;
  sockB.off('room:update', collectB);

  assert.equal(
    unseenUpdatesB.some(u => u.animatingMove !== null),
    false,
    'animasi pemain Invisible tidak boleh dikirim ke musuh'
  );
  assert.deepEqual(stateTurnB.pawns[joinedA.playerId], [null, null, null, 44]);
  assert.match(stateTurnB.players[1].items.forceReturn.blocked || '', /terlihat/i);

  // Musuh tidak bisa menarget bidak Invisible dengan Force Return
  const frErrPromise = once(sockB, 'room:error');
  sockB.emit('game:use_item', {
    itemId: 'forceReturn',
    target: { playerId: joinedA.playerId, pawnIdx: 0 }
  });
  assert.match(await frErrPromise, /terlihat|Invisible/i);
  assert.equal(room.pawns[joinedA.playerId][0], 7);

  // Setelah giliran B selesai kembali ke A -> efek Invisible berakhir & posisi kembali terlihat
  clearTimeout(room.turnTimer);
  room.dice = 2;
  const backToAPromise = waitForRoom(sockB, r => r.turn === 0 && r.players[0].skinSkills?.invisible?.active === false);
  sockB.emit('game:move', { pawn: 0 });
  const backToA = await backToAPromise;
  assert.deepEqual(backToA.pawns[joinedA.playerId], [7, 0, 0, 44]);
});

test('Invisible dibatasi sesuai jumlah skill skin (Classic Gold 2x), validasi error, dan reset antar permainan', async () => {
  const authA = await registerWithSkin('inv_gold', 'classic_gold');
  const authB = await registerWithSkin('inv_ocean', 'ocean_blue');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  const startState = await startPromise;
  assert.equal(startState.players[0].skinSkills.invisible.charges, 2);
  assert.equal(startState.players[1].skinSkills?.invisible ?? null, null);

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  // Pemain skin lain ditolak memakai skill Invisible
  room.turn = 1;
  room.dice = null;
  const nonSkinErr = once(sockB, 'room:error');
  sockB.emit('game:use_skin_skill', { skill: 'invisible' });
  assert.match(await nonSkinErr, /tidak memiliki skill Invisible/i);

  // Pemakaian ke-1
  room.turn = 0;
  room.dice = null;
  const use1Promise = waitForRoom(sockA, r => r.players[0].skinSkills?.invisible?.charges === 1);
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  await use1Promise;

  // Tidak bisa diaktifkan dobel saat masih Invisible
  const dupErr = once(sockA, 'room:error');
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  assert.match(await dupErr, /sedang aktif/i);

  // Selesaikan 1 putaran: A jalan lalu B jalan agar turn kembali ke A & efek ke-1 berakhir
  clearTimeout(room.turnTimer);
  room.pawns[joinedA.playerId] = [3, 0, 0, 0];
  room.pawns[joinedB.playerId] = [3, 0, 0, 0];
  room.dice = 2;
  const toBPromise = waitForRoom(sockA, r => r.turn === 1 && !r.animatingMove);
  sockA.emit('game:move', { pawn: 0 });
  await toBPromise;

  clearTimeout(room.turnTimer);
  room.dice = 2;
  const backAPromise = waitForRoom(sockA, r => r.turn === 0 && r.players[0].skinSkills?.invisible?.active === false);
  sockB.emit('game:move', { pawn: 0 });
  await backAPromise;

  // Pemakaian ke-2 berhasil (sisa menjadi 0)
  clearTimeout(room.turnTimer);
  room.dice = null;
  const use2Promise = waitForRoom(sockA, r => r.players[0].skinSkills?.invisible?.charges === 0 && r.players[0].skinSkills?.invisible?.active === true);
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  await use2Promise;

  // Putaran berikut setelah ke-2 habis
  clearTimeout(room.turnTimer);
  room.dice = 2;
  const toB2Promise = waitForRoom(sockA, r => r.turn === 1 && !r.animatingMove);
  sockA.emit('game:move', { pawn: 0 });
  await toB2Promise;

  clearTimeout(room.turnTimer);
  room.dice = 2;
  const backA2Promise = waitForRoom(sockA, r => r.turn === 0 && r.players[0].skinSkills?.invisible?.active === false);
  sockB.emit('game:move', { pawn: 0 });
  await backA2Promise;

  // Pemakaian ke-3 ditolak karena batas 2x per game sudah habis
  clearTimeout(room.turnTimer);
  room.dice = null;
  const exhaustErr = once(sockA, 'room:error');
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  assert.match(await exhaustErr, /2 kali/i);

  // Selesaikan laga -> non-persistent, lalu main lagi -> reset menjadi 2x kembali
  room.pawns[joinedA.playerId] = [43, 44, 44, 44];
  room.dice = 1;
  const winPromise = waitForRoom(sockA, r => r.winner === joinedA.playerId);
  sockA.emit('game:move', { pawn: 0 });
  const winState = await winPromise;
  assert.equal(winState.players[0].skinSkills?.invisible ?? null, null);
  assert.equal(room.players[0].skinSkills?.invisible?.charges ?? 0, 0);

  const restartPromise = waitForRoom(sockA, r => r.started === true && !r.winner);
  sockA.emit('game:restart');
  const restarted = await restartPromise;
  assert.equal(restarted.players[0].skinSkills.invisible.charges, 2);
  assert.equal(restarted.players[0].skinSkills.invisible.active, false);
});

test('bidak Invisible tetap tereliminasi saat musuh menginjak petaknya dan memberi bonus giliran', async () => {
  const authA = await registerWithSkin('stomp_inv', 'classic_gold');
  const authB = await registerWithSkin('stomp_vis', null);
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  const joinedB = await once(sockB, 'room:joined');

  sockA.emit('game:start');
  await waitForRoom(sockA, r => r.started === true);

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  // Red (A) di 16 -> track 15 (non-safe); Green (B) di 5 -> maju 1 ke 6 (track 15)
  room.turn = 0;
  room.dice = null;
  room.pawns[joinedA.playerId] = [16, 0, 0, 0];
  room.pawns[joinedB.playerId] = [5, 0, 0, 0];

  const invPromise = waitForRoom(sockB, r => r.players[0].skinSkills?.invisible?.active === true);
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  const viewB = await invPromise;
  assert.deepEqual(viewB.pawns[joinedA.playerId], [null, null, null, null]);

  // Giliran berpindah ke B sementara bidak A masih Invisible (A melempar / bergerak bidak lain)
  clearTimeout(room.turnTimer);
  room.dice = 2;
  room.pawns[joinedA.playerId][1] = 2;
  const toB = waitForRoom(sockB, r => r.turn === 1 && !r.animatingMove);
  sockA.emit('game:move', { pawn: 1 });
  await toB;

  assert.equal(room.players[0].skinSkills.invisible.active, true);

  // B kebetulan menginjak track 15 di mana bidak 0 milik A yang Invisible berada -> tetap tereliminasi
  clearTimeout(room.turnTimer);
  room.dice = 1;
  const stompPromiseA = waitForRoom(
    sockA,
    r => !r.animatingMove && r.lastCapture?.defenderId === joinedA.playerId
  );
  sockB.emit('game:move', { pawn: 0 });
  const afterStompA = await stompPromiseA;

  assert.equal(room.pawns[joinedA.playerId][0], 0);
  assert.equal(afterStompA.pawns[joinedA.playerId][0], 0);
  assert.equal(afterStompA.lastCapture.wasInvisible, true);
  assert.equal(afterStompA.turn, 1, 'musuh tetap mendapat bonus giliran karena berhasil mengeliminasi bidak');
});

test('Fire Phoenix & Legendary Diamond menggabungkan seluruh skill, Diamond lebih kuat (Invisible 3x + Anti-Eliminasi 2..4 + reset)', async () => {
  // Beri kedua akun cukup Diamonds agar bisa beli Fire Phoenix (40) & Legendary Diamond (50)
  const registerCombo = async (prefix, skinId) => {
    const uname = `${prefix}_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;
    const auth = await register(uname);
    await leaderboardApi().awardUserPoints(auth.user.id, 10000);
    const convRes = await fetch(`${url}/api/economy/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ diamonds: 50, direction: 'coins_to_diamonds' })
    });
    assert.equal(convRes.status, 200);
    const buyRes = await fetch(`${url}/api/economy/skins/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ skinId })
    });
    assert.equal(buyRes.status, 200);
    const eqRes = await fetch(`${url}/api/economy/skins/equip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ skinId })
    });
    assert.equal(eqRes.status, 200);
    return auth;
  };

  const authPhoenix = await registerCombo('cmb_phx', 'fire_phoenix');
  const authDiamond = await registerCombo('cmb_dmd', 'legendary_diamond');
  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authPhoenix.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authDiamond.token });
  const joinedB = await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  const startState = await startPromise;

  // Kedua skin langsung memiliki Hint, Invisible, dan Anti-Eliminasi; Legendary Diamond dengan jumlah lebih besar
  assert.deepEqual(startState.players[0].skinSkills.invisible, { charges: 2, max: 2, active: false });
  assert.deepEqual(startState.players[0].skinSkills.antiElimination, { charges: 1, max: 3 });
  assert.deepEqual(startState.players[1].skinSkills.invisible, { charges: 3, max: 3, active: false });
  assert.deepEqual(startState.players[1].skinSkills.antiElimination, { charges: 2, max: 4 });
  assert.deepEqual(startState.players[1].skinSkills.hint, { charges: 3, max: 3, active: false });
  assert.deepEqual(startState.players[0].skinSkills.hint, { charges: 2, max: 2, active: false });
  // Payload ringkas: status skill hanya di skinSkills, daftar skill katalog tidak ikut dikirim
  assert.equal(startState.players[0].skinShield, undefined);
  assert.equal(startState.players[0].skinInvisible, undefined);
  assert.equal(startState.players[0].equippedSkin.skills, undefined);
  assert.equal(startState.players[0].equippedSkin.name, 'Fire Phoenix');

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  // Combo: A (Fire Phoenix) aktifkan Invisible (2 -> 1), lalu B (Legendary Diamond) kebetulan menginjak petak A ->
  // konfirmasi Anti-Eliminasi A muncul & menyelamatkan bidak A (charge 1 -> 0)
  room.turn = 0;
  room.dice = null;
  room.pawns[joinedA.playerId] = [16, 2, 0, 0]; // 16 = track 15
  room.pawns[joinedB.playerId] = [5, 0, 0, 0];  // 5 + 1 = 6 = track 15

  const invPromise = waitForRoom(sockB, r => r.players[0].skinSkills?.invisible?.active === true);
  sockA.emit('game:use_skin_skill', { skill: 'invisible' });
  const hiddenView = await invPromise;
  assert.deepEqual(hiddenView.pawns[joinedA.playerId], [null, null, null, null]);

  clearTimeout(room.turnTimer);
  room.dice = 2;
  const toB = waitForRoom(sockB, r => r.turn === 1 && !r.animatingMove);
  sockA.emit('game:move', { pawn: 1 });
  await toB;

  clearTimeout(room.turnTimer);
  room.dice = 1;
  const promptShield = waitForRoom(
    sockA,
    r => r.pendingShield?.source === 'skinShield' && r.pendingShield?.skinKey === 'fire_phoenix'
  );
  sockB.emit('game:move', { pawn: 0 });
  await promptShield;

  const afterConfirm = waitForRoom(
    sockA,
    r => !r.pendingShield && r.lastItemEvent?.itemId === 'skinAntiElimination'
  );
  sockA.emit('game:shield_decision', { use: true });
  const survived = await afterConfirm;
  assert.equal(survived.pawns[joinedA.playerId][0], 16);
  assert.equal(survived.players[0].skinSkills.antiElimination.charges, 0);

  // Bidak A masuk finish -> Anti-Eliminasi bertambah lagi (+1)
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [16, 43, 0, 0];
  const rechargePromise = waitForRoom(
    sockA,
    r => !r.animatingMove && r.pawns[joinedA.playerId][1] === 44 && r.players[0].skinSkills?.antiElimination?.charges === 1
  );
  sockA.emit('game:move', { pawn: 1 });
  await rechargePromise;

  // Selesaikan laga -> non-persistent reset saat game:restart
  clearTimeout(room.turnTimer);
  room.turn = 1;
  room.dice = 1;
  room.pawns[joinedB.playerId] = [43, 44, 44, 44];
  const winPromise = waitForRoom(sockB, r => r.winner === joinedB.playerId);
  sockB.emit('game:move', { pawn: 0 });
  const winState = await winPromise;
  assert.equal(winState.players[0].skinSkills?.antiElimination ?? null, null);
  assert.equal(winState.players[0].skinSkills?.invisible ?? null, null);
  assert.equal(winState.players[1].skinSkills?.antiElimination ?? null, null);
  assert.equal(winState.players[1].skinSkills?.invisible ?? null, null);

  const restartPromise = waitForRoom(sockA, r => r.started === true && !r.winner);
  sockA.emit('game:restart');
  const restarted = await restartPromise;
  assert.equal(restarted.players[0].skinSkills.antiElimination.charges, 1);
  assert.equal(restarted.players[0].skinSkills.invisible.charges, 2);
  assert.equal(restarted.players[1].skinSkills.antiElimination.charges, 2);
  assert.equal(restarted.players[1].skinSkills.invisible.charges, 3);
});

test('pergantian skin bidak JakLudo ditolak (409) saat pertandingan berlangsung dan dibuka kembali setelah selesai', async () => {
  const authA = await registerWithSkin('lock_a', 'classic_gold');
  const authB = await registerWithSkin('lock_b', null);

  // Beli skin kedua untuk authA agar bisa uji ganti skin
  const buySecond = await fetch(`${url}/api/economy/skins/purchase`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: 'ruby_crystal' })
  });
  assert.equal(buySecond.status, 200);

  const sockA = await connect();
  const sockB = await connect();

  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  await once(sockB, 'room:joined');

  // Di lobby (!started) ganti skin masih diperbolehkan
  const lobbySkinState = await fetch(`${url}/api/economy/skins`, {
    headers: { Authorization: `Bearer ${authA.token}` }
  }).then(r => r.json());
  assert.equal(lobbySkinState.skinEquipLocked, false);

  const eqLobby = await fetch(`${url}/api/economy/skins/equip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: 'ruby_crystal' })
  });
  assert.equal(eqLobby.status, 200);

  // Mulai pertandingan
  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  await startPromise;

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);

  const duringSkinState = await fetch(`${url}/api/economy/skins`, {
    headers: { Authorization: `Bearer ${authA.token}` }
  }).then(r => r.json());
  assert.equal(duringSkinState.skinEquipLocked, true);

  // Ganti skin maupun lepas skin ditolak dengan HTTP 409 selama match berjalan
  const eqDuring = await fetch(`${url}/api/economy/skins/equip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: 'classic_gold' })
  });
  assert.equal(eqDuring.status, 409);
  const eqDuringBody = await eqDuring.json();
  assert.match(eqDuringBody.error || '', /berlangsung/i);

  const uneqDuring = await fetch(`${url}/api/economy/skins/equip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: null })
  });
  assert.equal(uneqDuring.status, 409);
  assert.equal(room.players[0].equippedSkin?.id, 'ruby_crystal');

  // Selesaikan pertandingan -> setelah ada winner, skin bisa diganti lagi
  const finishPromise = waitForRoom(sockA, r => r.winner === joinedA.playerId);
  room.turn = 0;
  room.dice = 1;
  room.pawns[joinedA.playerId] = [43, 44, 44, 44];
  sockA.emit('game:move', { pawn: 0 });
  await finishPromise;

  const afterSkinState = await fetch(`${url}/api/economy/skins`, {
    headers: { Authorization: `Bearer ${authA.token}` }
  }).then(r => r.json());
  assert.equal(afterSkinState.skinEquipLocked, false);

  const eqAfter = await fetch(`${url}/api/economy/skins/equip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authA.token}` },
    body: JSON.stringify({ skinId: 'classic_gold' })
  });
  assert.equal(eqAfter.status, 200);
});

test('Skill skin mengikuti data katalog: skin buatan admin dengan template Classic Gold bisa diberi Invisible 3x tanpa Anti-Eliminasi', async () => {
  const economy = require('../../economy/store');
  const ludoSkins = require('./index');
  const skinId = `custom_inv_${Date.now().toString(36)}`;
  await ludoSkins.upsertLudoSkin({
    id: skinId,
    name: 'Custom Invisible',
    priceDiamonds: 20,
    rarity: 'Rare',
    assetKey: 'classic_gold',
    skills: [{ id: 'invisible', charges: 3 }, { id: 'tidakAda' }]
  });
  const catalogSkin = ludoSkins.listLudoSkins({ includeInactive: true }).find(s => s.id === skinId);
  assert.deepEqual(catalogSkin.skills, [{ id: 'invisible', charges: 3 }]);
  assert.match(catalogSkin.skillDetails[0].description, /maks\. 3x/);

  const authA = await registerWithSkin('cust_a', skinId);
  const authB = await registerWithSkin('cust_b', null);
  const sockA = await connect();
  const sockB = await connect();
  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  const startState = await startPromise;
  clearTimeout(rooms.get(joinedA.code).turnTimer);

  assert.deepEqual(startState.players[0].skinSkills, { invisible: { charges: 3, max: 3, active: false } });
  assert.equal(startState.players[1].skinSkills, null);
});

test('Radar Ancaman (Ocean Blue): hasil hanya untuk pemilik, jumlah pakai berkurang, dan berakhir saat giliran pindah', async () => {
  const engine = require('../engine');
  const authA = await registerWithSkin('radar_a', 'ocean_blue');
  const authB = await registerWithSkin('radar_b', null);
  const sockA = await connect();
  const sockB = await connect();
  sockA.emit('room:create', { token: authA.token });
  const joinedA = await once(sockA, 'room:joined');
  sockB.emit('room:join', { code: joinedA.code, token: authB.token });
  await once(sockB, 'room:joined');

  const startPromise = waitForRoom(sockA, r => r.started === true);
  sockA.emit('game:start');
  const startState = await startPromise;
  assert.deepEqual(startState.players[0].skinSkills.hint, { charges: 2, max: 2, active: false });

  const room = rooms.get(joinedA.code);
  clearTimeout(room.turnTimer);
  room.turn = 0;
  room.dice = null;
  room.pawns[joinedA.playerId] = [12, 0, 0, 0];

  let leakedToB = false;
  sockB.on('skin:radar', () => {
    leakedToB = true;
  });
  const radarPromise = once(sockA, 'skin:radar');
  const activePromise = waitForRoom(sockA, r => r.players[0].skinSkills?.hint?.active === true);
  sockA.emit('game:use_skin_skill', { skill: 'hint' });
  const [radar, activeState] = await Promise.all([radarPromise, activePromise]);
  assert.equal(activeState.players[0].skinSkills.hint.charges, 1);
  assert.deepEqual(radar.pawns.map(p => p.pawnIdx), [0]);
  assert.equal(radar.moves, null, 'sebelum dadu dilempar belum ada pilihan langkah');

  // Dipakai lagi di giliran yang sama -> ditolak
  const errPromise = once(sockA, 'room:error');
  sockA.emit('game:use_skin_skill', { skill: 'hint' });
  assert.match(await errPromise, /sedang aktif/);

  // Giliran pindah -> radar berakhir
  clearTimeout(room.turnTimer);
  const endedPromise = waitForRoom(sockA, r => r.turn === 1 && r.players[0].skinSkills?.hint?.active === false);
  engine.advanceTurn(room);
  await endedPromise;
  clearTimeout(room.turnTimer);
  await wait(50);
  assert.equal(leakedToB, false, 'hasil radar tidak boleh terkirim ke lawan');
});
