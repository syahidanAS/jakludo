// Tes arsitektur: menegakkan batas modul yang dirancang di docs/RANCANGAN-MONOLITH-MODULAR.md.
// Siklus antar-modul dilarang sama sekali (baseline.cycles harus kosong). Impor lintas modul dicatat
// di server/architecture/baseline.json; tes gagal bila ada impor baru yang belum tercatat.
// Urutan lapisan (architecture/layers.js) juga dijaga: impor hanya boleh turun atau sejajar.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildModuleGraph, findDomainLayerViolations, findCoreBoundaryViolations, moduleOf } = require('./graph');
const { tierOf, findLayerViolations } = require('./layers');

const BASELINE_PATH = path.join(__dirname, 'baseline.json');
const BASELINE_NAME = path.relative(process.cwd(), BASELINE_PATH);
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const graph = buildModuleGraph();

function sorted(list) {
  return [...new Set(list)].sort();
}

// Bandingkan daftar sebagai himpunan, dan tampilkan hanya selisihnya agar pesan gagal bisa dibaca.
function assertSameSet(actual, expected, label) {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const added = actual.filter(item => !expectedSet.has(item));
  const removed = expected.filter(item => !actualSet.has(item));
  assert.deepEqual(
    { added, removed },
    { added: [], removed: [] },
    `${label} berubah. added = kopling baru, removed = kopling yang sudah hilang.\n` +
      `Bila perubahan ini disengaja, perbarui ${BASELINE_NAME} pada commit yang sama.\n` +
      JSON.stringify({ added, removed }, null, 2)
  );
}

const cycleLabels = graph.cycles.map(component => component.join(' -> '));

test('semua require relatif bisa di-resolve', () => {
  assert.deepEqual(
    graph.unresolved,
    [],
    `Ada require ke file yang tidak ada: ${JSON.stringify(graph.unresolved, null, 2)}`
  );
});

test('tidak ada require/import dengan argumen dinamis', () => {
  assert.deepEqual(
    graph.dynamicRequires,
    [],
    `Argumen require/import harus literal agar batas modul bisa dianalisis: ${JSON.stringify(graph.dynamicRequires, null, 2)}`
  );
});

test('tidak ada siklus modul sama sekali', () => {
  assert.deepEqual(
    cycleLabels,
    [],
    `Siklus impor antar-modul dilarang. Putus dengan injeksi dependensi atau event: ${cycleLabels.join(' | ')}`
  );
});

test('urutan lapisan: impor hanya turun atau sejajar, dan setiap modul punya lapisan', () => {
  assert.deepEqual(
    findLayerViolations(graph.edges),
    [],
    'Impor naik lapisan atau modul baru belum didaftarkan di architecture/layers.js'
  );
});

test('aturan urutan lapisan menangkap impor naik dan modul yang belum terdaftar', () => {
  const edges = new Map([
    ['modules/economy', new Set(['modules/ludo', 'core'])],
    ['modules/ludo', new Set(['modules/shop'])],
    ['modules/baru', new Set(['core'])],
    ['core', new Set()]
  ]);
  const violations = findLayerViolations(edges);
  assert.ok(violations.some(v => v.from === 'modules/economy' && v.to === 'modules/ludo' && v.reason === 'impor naik lapisan'));
  assert.ok(violations.some(v => v.from === 'modules/baru' && v.reason === 'modul belum punya lapisan'));
  assert.ok(!violations.some(v => v.from === 'modules/ludo' && v.to === 'modules/shop'), 'impor turun harus lolos');
  assert.ok(!violations.some(v => v.from === 'modules/economy' && v.to === 'core'), 'impor turun harus lolos');
  assert.equal(tierOf('modules/ludo'), tierOf('modules/quiz'), 'ludo dan quiz sejajar');
});

test('tidak ada impor lintas modul baru di luar baseline', () => {
  assertSameSet(graph.crossModuleImports, baseline.crossModuleImports, 'Impor lintas modul');
});

test('modul ber-index.js hanya diakses lewat index.js', () => {
  assertSameSet(graph.internalImports, baseline.internalImports, 'Impor internal modul');
});

test('modul domain tidak mengimpor admin/ops', () => {
  assertSameSet(graph.opsInboundFromDomains, baseline.opsInboundFromDomains, 'Impor domain ke admin/ops');
});

test('layer domain bebas dependensi I/O', () => {
  assert.deepEqual(findDomainLayerViolations(graph.rootDir), []);
});

test('baseline arsitektur terbaca dan berbentuk benar', () => {
  for (const key of ['cycles', 'crossModuleImports', 'internalImports', 'opsInboundFromDomains']) {
    assert.ok(Array.isArray(baseline[key]), `baseline.${key} harus array`);
  }
  assert.deepEqual(baseline.cycles, [], 'baseline.cycles harus kosong: siklus tidak diizinkan');
  for (const component of baseline.cycles) {
    assert.ok(Array.isArray(component) && component.length > 1, 'setiap siklus baseline berisi minimal 2 modul');
    assert.deepEqual(component, [...component].sort(), 'anggota siklus baseline harus terurut');
  }
  for (const key of ['crossModuleImports', 'internalImports', 'opsInboundFromDomains']) {
    assert.deepEqual(baseline[key], sorted(baseline[key]), `baseline.${key} harus terurut dan tanpa duplikat`);
  }
});

// Target arsitektur memakai server/modules/<modul>; tanpa ini seluruh modules/ dianggap satu modul
// sehingga siklus antar-modul baru tidak akan terdeteksi.
test('moduleOf memisahkan tiap modul di dalam server/modules', () => {
  const root = path.join(path.sep, 'srv', 'app', 'server');
  const of = relative => moduleOf(root, path.join(root, ...relative.split('/')));
  assert.equal(of('modules/ludo/store.js'), 'modules/ludo');
  assert.equal(of('db.js'), 'db');
  assert.equal(of('modules/economy/index.js'), 'modules/economy');
  assert.equal(of('modules/games/ludo/domain/rules.js'), 'modules/games/ludo');
  assert.equal(of('modules/platform/index.js'), 'modules/platform');
  assert.equal(of('core/http/app.js'), 'core');
});

test('aturan layer domain menangkap I/O dan kebocoran layer', async t => {
  const os = require('os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-arch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (relative, contents) => {
    const full = path.join(root, ...relative.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };

  write('kernel/csv.js', 'module.exports = {};\n');
  write('modules/games/ludo/domain/rules.js', "require('pg');\nrequire('fs');\n");
  write('modules/games/ludo/domain/leak.js', "require('../application/useCase');\n");
  write('modules/games/ludo/application/useCase.js', 'module.exports = {};\n');
  write('modules/games/ludo/domain/helper.js', 'module.exports = {};\n');
  write('modules/games/ludo/domain/pure.js', "require('../../../../kernel/csv');\nrequire('./helper');\n");

  const violations = findDomainLayerViolations(root);
  const flagged = violations.map(v => v.from).sort();

  assert.ok(flagged.includes('modules/games/ludo/domain/rules.js'), 'pg/fs harus ditolak');
  assert.ok(flagged.includes('modules/games/ludo/domain/leak.js'), 'keluar dari domain harus ditolak');
  assert.ok(
    violations.every(v => !v.from.endsWith('domain/pure.js')),
    'impor ke kernel dan ke dalam domain sendiri harus diizinkan'
  );
});

test('core tidak mengimpor apa pun dari server/ di luar core/', () => {
  assert.deepEqual(
    findCoreBoundaryViolations(graph.rootDir),
    [],
    'core/ harus berdiri sendiri: pindahkan kebutuhan domain ke argumen dari index.js'
  );
});

test('aturan core/ menangkap impor keluar core/ dan membiarkan impor di dalamnya', async t => {
  const os = require('os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-core-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (relative, contents) => {
    const full = path.join(root, ...relative.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };

  write('modules/ludo/index.js', 'module.exports = {};\n');
  write('lib/rewards.js', 'module.exports = {};\n');
  write('core/app.js', "require('express');\nrequire('../modules/ludo');\n");
  write('core/http/seo.js', "require('../../lib/rewards');\n");
  write('core/config/env.js', "require('fs');\n");
  write('core/http/io.js', "require('../config/env');\nrequire('./app');\n");

  const violations = findCoreBoundaryViolations(root);
  const flagged = violations.map(v => v.from).sort();

  assert.deepEqual(flagged, ['core/app.js', 'core/http/seo.js'], 'impor keluar core/ harus ditolak');
  assert.ok(
    violations.every(v => !v.from.endsWith('core/http/io.js') && !v.from.endsWith('core/config/env.js')),
    'impor paket npm dan impor di dalam core/ harus diizinkan'
  );
});
