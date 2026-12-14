// Tes perilaku skin Ludo lewat HTTP dan socket (API publik). Dibuat sebelum skin dipindah dari modules/economy/store.js
// ke modules/ludo/skins, supaya perilaku yang dikunci di sini tetap sama setelah pemindahan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-skin-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../../../index');
const appConfig = require('../../../core/config');
const bootstrap = require('../../../bootstrap/state');
bootstrap.initLocal();
const leaderboardApi = () => require('../../leaderboard');

let url;
const clients = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const once = (c, event) => new Promise(resolve => c.once(event, resolve));

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

async function api(route, { method = 'GET', token = '', body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${url}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

let userSeq = 0;
async function registerPlayer(prefix) {
  const username = `${prefix}_${++userSeq}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: { username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username }
  });
  assert.equal(res.status, 200, `registrasi ${username} gagal: ${JSON.stringify(res.data)}`);
  return res.data;
}

// Tambah 20 Diamonds lewat konversi Coins (3.000 Coins -> 20 Diamonds), sama seperti tes economy.
async function fundTwentyDiamonds(player) {
  await leaderboardApi().awardUserPoints(player.user.id, 3000);
  const conv = await api('/api/economy/convert', {
    method: 'POST',
    token: player.token,
    body: { diamonds: 20, direction: 'coins_to_diamonds' }
  });
  assert.equal(conv.status, 200, `konversi gagal: ${JSON.stringify(conv.data)}`);
}

const purchase = (player, skinId, idempotencyKey) =>
  api('/api/economy/skins/purchase', {
    method: 'POST',
    token: player.token,
    body: idempotencyKey === undefined ? { skinId } : { skinId, idempotencyKey }
  });

const walletOf = async player => (await api('/api/economy/wallet', { token: player.token })).data.wallet;

test('beli skin dengan saldo kurang ditolak dan tidak mengubah saldo, kepemilikan, atau riwayat', async () => {
  const player = await registerPlayer('skin_kurang');
  await fundTwentyDiamonds(player);
  const before = await walletOf(player);
  assert.equal(before.diamonds, 20);

  // Legendary Diamond harganya 50 Diamonds
  const denied = await purchase(player, 'legendary_diamond', 'kurang-1');
  assert.equal(denied.status, 400);
  assert.match(denied.data.error, /Diamonds tidak mencukupi/);

  assert.deepEqual(await walletOf(player), before, 'saldo dan total belanja tidak berubah');
  const inventory = await api('/api/economy/skins/inventory', { token: player.token });
  assert.equal(inventory.data.skins.length, 0);
  assert.equal(inventory.data.equippedSkinId, null);
  const history = await api('/api/economy/transactions?txType=SKIN_PURCHASE', { token: player.token });
  assert.equal(history.data.transactions.length, 0, 'tidak ada transaksi pembelian yang tercatat');

  // Percobaan yang gagal tidak meninggalkan idempotency key: pembelian yang sama bisa diulang saat saldo cukup
  const retry = await purchase(player, 'ruby_crystal', 'kurang-1');
  assert.equal(retry.status, 200);
  assert.equal(retry.data.idempotentReplay, false);
  assert.equal(retry.data.wallet.diamonds, 5);
});

test('idempotency key sama: saldo dipotong sekali dan replay mengembalikan transaksi yang sama', async () => {
  const player = await registerPlayer('skin_idem');
  await fundTwentyDiamonds(player);

  const first = await purchase(player, 'ruby_crystal', 'beli-1');
  assert.equal(first.status, 200);
  assert.equal(first.data.idempotentReplay, false);
  assert.equal(first.data.wallet.diamonds, 5);

  const replay = await purchase(player, 'ruby_crystal', 'beli-1');
  assert.equal(replay.status, 200);
  assert.equal(replay.data.idempotentReplay, true);
  assert.equal(replay.data.transaction.id, first.data.transaction.id);
  assert.equal(replay.data.wallet.diamonds, 5, 'replay tidak memotong saldo lagi');

  // Tanpa key, skin yang sudah dimiliki ditolak dan tidak memotong apa pun
  const dup = await purchase(player, 'ruby_crystal');
  assert.equal(dup.status, 409);

  const wallet = await walletOf(player);
  assert.equal(wallet.diamonds, 5);
  assert.equal(wallet.totalSpent, 15);
  const history = await api('/api/economy/transactions?txType=SKIN_PURCHASE', { token: player.token });
  assert.equal(history.data.transactions.length, 1);
});

test('ganti skin: di lobby berhasil, saat pertandingan berjalan ditolak 409 dan skin tetap', async () => {
  const player = await registerPlayer('skin_ganti');
  await fundTwentyDiamonds(player);
  await leaderboardApi().awardUserPoints(player.user.id, 3000);
  await api('/api/economy/convert', {
    method: 'POST',
    token: player.token,
    body: { diamonds: 20, direction: 'coins_to_diamonds' }
  });
  assert.equal((await purchase(player, 'ruby_crystal', 'ganti-1')).status, 200); // 40 -> 25
  assert.equal((await purchase(player, 'ocean_blue', 'ganti-2')).status, 200); // 25 -> 5

  // Di lobby: equip dan lepas berhasil, respons wallet memuat field skin
  const lobbyEquip = await api('/api/economy/skins/equip', {
    method: 'POST',
    token: player.token,
    body: { skinId: 'ruby_crystal' }
  });
  assert.equal(lobbyEquip.status, 200);
  assert.equal(lobbyEquip.data.equippedSkinId, 'ruby_crystal');
  const lobbyCatalog = await api('/api/economy/skins', { token: player.token });
  assert.equal(lobbyCatalog.data.skinEquipLocked, false);
  assert.equal(lobbyCatalog.data.equippedSkinId, 'ruby_crystal');
  assert.equal(lobbyCatalog.data.wallet.equippedLudoSkin.id, 'ruby_crystal');
  assert.equal(lobbyCatalog.data.wallet.ownedSkinCount, 2);

  // Mulai pertandingan dengan seorang tamu
  const host = await connect();
  host.emit('room:create', { token: player.token });
  const { code } = await once(host, 'room:joined');
  const guest = await connect();
  guest.emit('room:join', { code, name: 'Tamu' });
  await once(guest, 'room:joined');
  await wait(30);
  host.emit('game:start');
  await wait(80);
  const room = rooms.get(code);
  clearTimeout(room.turnTimer);

  const inMatch = await api('/api/economy/skins', { token: player.token });
  assert.equal(inMatch.data.skinEquipLocked, true);

  const blocked = await api('/api/economy/skins/equip', {
    method: 'POST',
    token: player.token,
    body: { skinId: 'ocean_blue' }
  });
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /tidak dapat diganti saat pertandingan/);

  const unequipBlocked = await api('/api/economy/skins/equip', {
    method: 'POST',
    token: player.token,
    body: { skinId: null }
  });
  assert.equal(unequipBlocked.status, 409);

  const inventory = await api('/api/economy/skins/inventory', { token: player.token });
  assert.equal(inventory.data.equippedSkinId, 'ruby_crystal', 'skin tidak berubah saat pertandingan');
  assert.equal(room.players[0].equippedSkin?.id, 'ruby_crystal');
  host.close();
  guest.close();
});

test('admin: katalog, ringkasan overview, dan ubah skin lewat endpoint admin', async () => {
  const admin = await registerPlayer('skin_admin');
  const player = await registerPlayer('skin_pembeli');
  await fundTwentyDiamonds(player);

  const prevAdmins = process.env.ADMIN_USERNAMES;
  process.env.ADMIN_USERNAMES = admin.user.username;
  appConfig.reload();
  try {
    // Tes lain di file ini sudah membeli skin, jadi yang dibandingkan selisihnya
    const soldBefore = (await api('/api/admin/economy/overview', { token: admin.token })).data.summary.totalSkinsSold;
    assert.equal((await purchase(player, 'ruby_crystal', 'admin-1')).status, 200);

    const overview = await api('/api/admin/economy/overview', { token: admin.token });
    assert.equal(overview.status, 200);
    assert.equal(overview.data.skins.length, 7);
    assert.equal(overview.data.skins[0].id, 'classic_gold');
    assert.ok(Array.isArray(overview.data.skinSkillCatalog) && overview.data.skinSkillCatalog.length > 0);
    assert.equal(overview.data.summary.activeSkinsCount, 7);
    assert.equal(overview.data.summary.totalSkinsSold, soldBefore + 1);
    assert.equal(overview.data.transactions[0].txType, 'SKIN_PURCHASE');

    // Pemain biasa tidak boleh memakai endpoint admin skin
    assert.equal((await api('/api/admin/economy/overview', { token: player.token })).status, 403);
    assert.equal((await api('/api/admin/economy/skins', { method: 'POST', token: player.token, body: {} })).status, 403);

    const renamed = await api('/api/admin/economy/skins/ruby_crystal', {
      method: 'PUT',
      token: admin.token,
      body: { name: 'Ruby Crystal Edisi Admin' }
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.skin.name, 'Ruby Crystal Edisi Admin');
    const catalog = await api('/api/economy/skins', { token: player.token });
    assert.equal(catalog.data.skins.find(s => s.id === 'ruby_crystal').name, 'Ruby Crystal Edisi Admin');

    const badPrice = await api('/api/admin/economy/skins', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Murah', priceDiamonds: 1 }
    });
    assert.equal(badPrice.status, 400);

    await api('/api/admin/economy/skins/ruby_crystal', {
      method: 'PUT',
      token: admin.token,
      body: { name: 'Ruby Crystal' }
    });
  } finally {
    if (prevAdmins === undefined) delete process.env.ADMIN_USERNAMES;
    else process.env.ADMIN_USERNAMES = prevAdmins;
    appConfig.reload();
  }
});
