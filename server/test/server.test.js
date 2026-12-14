// Integration test lewat socket sungguhan. Data disimpan di folder sementara.
// Bagian umum: SEO, restart, keamanan, dan HTTP umum. Bagian Ludo, skin, auth, users, payments,
// dan leaderboard ada di modul masing-masing (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const helpers = require('../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../index');
const bootstrap = require('../bootstrap/state');
bootstrap.initLocal();
const { io: ioClient } = require('socket.io-client');
const coreDb = require('../core/db');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const clients = harness.clients;
const { connect } = harness;
const { once, wait } = helpers;

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

test('payload kosong / rusak tidak menjatuhkan server', async () => {
  const c = await connect();
  for (const ev of ['game:move', 'room:update_settings', 'game:use_skill', 'game:use_force_return', 'game:use_item', 'game:reaction', 'room:chat', 'room:join', 'room:leave']) {
    c.emit(ev);
    c.emit(ev, null);
    c.emit(ev, 'string');
  }
  c.emit('room:check_active');
  await wait(150);
  const res = await fetch(`${url}/health`);
  assert.equal(res.status, 200);
});

test('endpoint /api yang tidak ada mengembalikan 404 JSON', async () => {
  const res = await fetch(`${url}/api/tidak-ada`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).success, false);
});

test('data JSON lama dipindahkan saat pertama kali start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-migrate-'));
  fs.writeFileSync(path.join(dir, 'users.json'), JSON.stringify([
    { id: 'u1', username: 'lama', name: 'Lama', passwordHash: 'scrypt:a:b', authType: 'password', inventory: { blackholeShield: 2, forceReturn: 1 } }
  ]));
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ tok123: { userId: 'u1', createdAt: Date.now(), expiresAt: Date.now() + 60000 } }));
  fs.writeFileSync(path.join(dir, 'leaderboard.json'), JSON.stringify([{ userId: 'u1', username: 'lama', name: 'Lama', wins: 3, matchesPlayed: 4, points: 90, authType: 'password' }]));

  const { spawnSync } = require('child_process');
  const script = `const bootstrap = require('./server/bootstrap/state');
    bootstrap.initLocal();
    const auth = require('./server/modules/auth');
    const leaderboard = require('./server/modules/leaderboard');
    const coreDb = require('./server/core/db');
    const u = auth.getUserByToken('tok123');
    console.log(JSON.stringify({ name: u && u.name, inv: u && u.inventory, entry: leaderboard.getLeaderboard().find(e => e.userId === 'u1') }));
    coreDb.close();`;
  const r = spawnSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..', '..'), env: { ...process.env, JAKLUDO_DATA_DIR: dir, DATABASE_URL: '' }, encoding: 'utf8'
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.name, 'Lama');
  assert.deepEqual(out.inv, { blackholeShield: 2, forceReturn: 1 });
  assert.equal(out.entry.points, 90);
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('users.json.migrated-')), 'file JSON lama diberi tanda migrated');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('file JSON lama yang rusak menghentikan migrasi tanpa menghapus data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-corrupt-'));
  fs.writeFileSync(path.join(dir, 'users.json'), '[{"id": "u1", ');
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, ['-e', "require('./server/bootstrap/state').initLocal()"], {
    cwd: path.join(__dirname, '..', '..'), env: { ...process.env, JAKLUDO_DATA_DIR: dir }, encoding: 'utf8'
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /DB FATAL/);
  assert.equal(fs.readFileSync(path.join(dir, 'users.json'), 'utf8'), '[{"id": "u1", ');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('room dan data pemain tetap ada setelah server restart', async () => {
  const { spawn } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-restart-'));
  const start = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server/index.js'], {
      cwd: path.join(__dirname, '..', '..'),
      env: { ...process.env, JAKLUDO_DATA_DIR: dir, PORT: '0', LUDO_MATCHMAKING_TIMEOUT_MS: '80' }
    });
    child.stdout.on('data', d => {
      const m = String(d).match(/listening on (\d+)/);
      if (m) resolve({ child, url: `http://localhost:${m[1]}` });
    });
    child.on('error', reject);
  });
  const stop = child => new Promise(resolve => { child.on('exit', resolve); child.kill('SIGTERM'); });
  const client = u => {
    const c = ioClient(u, { forceNew: true, transports: ['websocket'] });
    clients.push(c);
    return new Promise(resolve => c.on('connect', () => resolve(c)));
  };
  const reg = (u, username) => fetch(`${u}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123' })
  }).then(r => r.json());

  let srv = await start();
  const restartUser = 'tahan_' + Date.now().toString(36).slice(-6);
  const a = await reg(srv.url, restartUser);
  assert.ok(a.token, 'Token pendaftaran harus tersedia: ' + JSON.stringify(a));
  const host = await client(srv.url);
  host.emit('room:create', { token: a.token });
  const { code } = await once(host, 'room:joined');
  host.emit('room:find_random', { targetPlayers: 2 });
  await wait(350);
  host.close();
  await stop(srv.child);

  srv = await start();
  const me = await fetch(`${srv.url}/api/auth/me`, { headers: { Authorization: `Bearer ${a.token}` } });
  assert.equal(me.status, 200, 'token login tetap berlaku setelah restart');
  const back = await client(srv.url);
  back.emit('room:join', { code, token: a.token });
  const rejoined = await once(back, 'room:joined');
  assert.equal(rejoined.reconnected, true, 'kembali ke kursi lama di room yang sama');
  const update = await once(back, 'room:update');
  assert.equal(update.players.length, 2);
  back.close();
  await stop(srv.child);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('GET /ads.txt mengembalikan text/plain dengan publisher Google AdSense', async () => {
  const res = await fetch(`${url}/ads.txt`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/plain/i);
  const body = await res.text();
  assert.equal(body.trim(), 'google.com, pub-9965100396262528, DIRECT, f08c47fec0942fa0');
});

test('SEO Global: robots.txt, sitemap.xml hreflang, dan SSR meta/JSON-LD untuk 4 game & multi-bahasa', async () => {
  // 1. /robots.txt
  const robotsRes = await fetch(`${url}/robots.txt`);
  assert.equal(robotsRes.status, 200);
  const robotsText = await robotsRes.text();
  assert.match(robotsText, /Allow: \/\?game=jakludo/);
  assert.match(robotsText, /Allow: \/\?game=chess-master/);
  assert.match(robotsText, /Allow: \/\?game=snakes-and-ladders/);
  assert.match(robotsText, /Allow: \/\?game=monster-quiz/);
  assert.match(robotsText, /Allow: \/\?hl=en/);
  assert.match(robotsText, /Allow: \/\?hl=id/);
  assert.match(robotsText, new RegExp(`Sitemap: ${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml`));

  // 2. /sitemap.xml
  const sitemapRes = await fetch(`${url}/sitemap.xml`);
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.headers.get('content-type') || '', /application\/xml/i);
  const sitemapXml = await sitemapRes.text();
  assert.match(sitemapXml, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
  for (const q of ['', '?game=jakludo', '?game=chess-master', '?game=snakes-and-ladders', '?game=monster-quiz']) {
    const baseLoc = `${url}/${q}`;
    assert.ok(sitemapXml.includes(`<loc>${baseLoc}</loc>`), `Sitemap harus memuat ${baseLoc}`);
    const sep = q ? '&amp;' : '?';
    assert.ok(sitemapXml.includes(`hreflang="x-default" href="${baseLoc}"`));
    assert.ok(sitemapXml.includes(`hreflang="en" href="${baseLoc}${sep}hl=en"`));
    assert.ok(sitemapXml.includes(`hreflang="id" href="${baseLoc}${sep}hl=id"`));
  }

  // 3. SSR Hub / (default global en)
  const hubHtml = await (await fetch(`${url}/`)).text();
  assert.match(hubHtml, /<html lang="en"/);
  assert.ok(hubHtml.includes(`<link rel="canonical" href="${url}/" />`));
  assert.ok(hubHtml.includes(`<link rel="alternate" hreflang="x-default" href="${url}/" />`));
  assert.ok(hubHtml.includes(`<link rel="alternate" hreflang="en" href="${url}/?hl=en" />`));
  assert.ok(hubHtml.includes(`<link rel="alternate" hreflang="id" href="${url}/?hl=id" />`));

  // Verifikasi JSON-LD valid dengan ke-4 game & URL absolut
  const jsonLdMatch = hubHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLdMatch, 'JSON-LD script harus ada');
  const jsonLd = JSON.parse(jsonLdMatch[1]);
  const graph = jsonLd['@graph'] || [];
  const org = graph.find(n => n['@type'] === 'Organization');
  assert.ok(org && org.url.startsWith(`${url}/`) && org.logo.startsWith(`${url}/playgo-logo.jpg`));
  const videoGameNames = graph.filter(n => n['@type'] === 'VideoGame').map(n => n.name);
  for (const expectedName of ['JakLudo', 'Monster Quiz Battle', 'Chess Master', 'Snakes and Ladders']) {
    assert.ok(videoGameNames.includes(expectedName), `JSON-LD harus memuat VideoGame ${expectedName}`);
  }
  assert.ok(graph.some(n => n['@type'] === 'ItemList' && n.numberOfItems === 4));
  assert.ok(graph.some(n => n['@type'] === 'FAQPage'));

  // 4. SSR Chess Master
  const chessHtml = await (await fetch(`${url}/?game=chess-master`)).text();
  assert.match(chessHtml, /<title>Chess Master \(Play Online Multiplayer Chess/);
  assert.ok(chessHtml.includes(`<link rel="canonical" href="${url}/?game=chess-master" />`));
  assert.ok(chessHtml.includes(`<link rel="alternate" hreflang="en" href="${url}/?game=chess-master&amp;hl=en" />`));

  // 5. SSR Snakes & Ladders (?hl=en)
  const snakesEnHtml = await (await fetch(`${url}/?game=snakes-and-ladders&hl=en`)).text();
  assert.match(snakesEnHtml, /<html lang="en"/);
  assert.match(snakesEnHtml, /<meta property="og:locale" content="en_US" \/>/);
  assert.match(snakesEnHtml, /<title>Snakes and Ladders Online Multiplayer/);
  assert.ok(snakesEnHtml.includes(`<link rel="canonical" href="${url}/?game=snakes-and-ladders&amp;hl=en" />`));

  // 6. SSR JakLudo (?hl=id)
  const ludoIdHtml = await (await fetch(`${url}/?game=jakludo&hl=id`)).text();
  assert.match(ludoIdHtml, /<html lang="id"/);
  assert.match(ludoIdHtml, /<meta property="og:locale" content="id_ID" \/>/);
  assert.match(ludoIdHtml, /<title>Main JakLudo Online \(Ludo 2–4 Pemain Realtime\)/);
  assert.ok(ludoIdHtml.includes(`<link rel="canonical" href="${url}/?game=jakludo&amp;hl=id" />`));
});
