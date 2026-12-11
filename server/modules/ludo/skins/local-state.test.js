// Kompatibilitas file state lokal economy (economy-state.json) untuk skin Ludo:
// - file dari sebelum pemindahan skin (fixtures/economy-state-sebelum-pemindahan.json) tetap terbaca,
// - file yang ditulis sekarang memakai kunci dan bentuk yang sama, sehingga versi lama tetap bisa membacanya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SERVER_DIR = path.join(__dirname, '..', '..', '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'economy-state-sebelum-pemindahan.json');
const FIXTURE_KEYS = ['settings', 'wallets', 'diamondTransactions', 'coinConversions', 'packages', 'paymentOrders', 'callbackLogs', 'skins', 'ownedSkins', 'equippedSkins'];

test('file state lokal dari sebelum pemindahan tetap terbaca: kepemilikan, skin terpasang, dan saldo', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-skin-state-'));
  try {
    fs.copyFileSync(FIXTURE, path.join(dataDir, 'economy-state.json'));
    const userId = Object.keys(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')).equippedSkins)[0];
    // Proses anak supaya modul dimuat dari nol dengan data fixture, seperti start server sungguhan
    const script = `
      const bootstrap = require(${JSON.stringify(path.join(SERVER_DIR, 'bootstrap/state'))});
      bootstrap.initLocal();
      const economy = require(${JSON.stringify(path.join(SERVER_DIR, 'modules/economy/store'))});
      const skins = require(${JSON.stringify(path.join(SERVER_DIR, 'modules/ludo/skins'))});
      const inv = skins.getUserSkinInventory(${JSON.stringify(userId)});
      process.stdout.write(JSON.stringify({
        equipped: inv.equippedSkinId,
        owned: inv.skins.map(s => ({ id: s.id, price: s.pricePaidDiamonds, source: s.grantSource })),
        balance: economy.getDiamondBalanceSync(${JSON.stringify(userId)}),
        catalog: skins.listLudoSkins({ includeInactive: true }).map(s => s.id)
      }));
    `;
    const res = spawnSync(process.execPath, ['-e', script], {
      env: { PATH: process.env.PATH, NODE_ENV: 'test', JAKLUDO_DATA_DIR: dataDir },
      encoding: 'utf8'
    });
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.equipped, 'ruby_crystal');
    assert.deepEqual(out.owned, [{ id: 'ruby_crystal', price: 15, source: 'purchase' }]);
    assert.equal(out.balance, 5);
    assert.deepEqual(out.catalog, ['classic_gold', 'ruby_crystal', 'ocean_blue', 'emerald_green', 'galaxy_purple', 'fire_phoenix', 'legendary_diamond']);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('file state lokal yang ditulis tetap memakai kunci dan bentuk lama setelah pembelian', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-skin-write-'));
  const prevDir = process.env.JAKLUDO_DATA_DIR;
  process.env.JAKLUDO_DATA_DIR = dataDir;
  process.env.NODE_ENV = 'test';
  try {
    // Pemicu satu penulisan lalu periksa bentuk berkasnya. Isi data tidak dipentingkan di sini.
    const bootstrap = require('../../../bootstrap/state');
    bootstrap.initLocal();
    const economy = require('../../economy/store');
    economy.resetForTests();
    // Mengubah pengaturan ekonomi memicu penulisan file lokal lewat jalur produksi
    await economy.updateEconomySettings({
      coinsPerDiamond: 100,
      minConvertDiamonds: 10,
      maxConvertDiamonds: 50,
      conversionEnabled: true,
      adminUser: { id: 'admin_tes', username: 'admin_tes' }
    });
    const written = JSON.parse(fs.readFileSync(path.join(dataDir, 'economy-state.json'), 'utf8'));
    assert.deepEqual(Object.keys(written), FIXTURE_KEYS);
    assert.ok(Array.isArray(written.skins) && written.skins.length === 7);
    assert.deepEqual(written.ownedSkins, {});
    assert.deepEqual(written.equippedSkins, {});
  } finally {
    if (prevDir === undefined) delete process.env.JAKLUDO_DATA_DIR;
    else process.env.JAKLUDO_DATA_DIR = prevDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
