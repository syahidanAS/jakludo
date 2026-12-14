// Lapisan modul: impor hanya boleh menuju lapisan yang sama atau lebih bawah.
// Urutan dari atas ke bawah: platform > admin > weeklyRewards > game > shop > payments > economy >
// social > feedback > email > auth > users > leaderboard > rewards > core.
// Modul di dalam satu lapisan boleh saling mengimpor (mis. ludo dan quiz), selama tidak ada siklus.
'use strict';

const LAYERS = [
  ['index', 'bootstrap', 'scripts', 'architecture', 'testing', 'run-tests', 'run-pg-tests'],
  ['modules/admin'],
  ['modules/weeklyRewards'],
  ['modules/ludo', 'modules/quiz', 'modules/chess', 'modules/snakes', 'modules/echo'],
  ['modules/shop'],
  ['modules/payments'],
  ['modules/economy'],
  ['modules/social'],
  ['modules/feedback'],
  ['modules/email'],
  ['modules/auth'],
  ['modules/users'],
  ['modules/leaderboard'],
  ['modules/rewards'],
  ['core']
];

const TIER_OF = new Map();
LAYERS.forEach((names, tier) => names.forEach(name => TIER_OF.set(name, tier)));

// Lapisan (angka kecil = atas). Modul yang belum terdaftar mengembalikan null dan harus didaftarkan dulu.
function tierOf(moduleName) {
  return TIER_OF.has(moduleName) ? TIER_OF.get(moduleName) : null;
}

// edges: Map<modul, Set<modul>>. Mengembalikan pasangan yang naik lapisan atau modul yang belum punya lapisan.
function findLayerViolations(edges) {
  const violations = [];
  for (const [from, targets] of edges) {
    const fromTier = tierOf(from);
    if (fromTier === null) violations.push({ from, to: null, reason: 'modul belum punya lapisan' });
    for (const to of targets) {
      const toTier = tierOf(to);
      if (toTier === null) {
        violations.push({ from, to, reason: 'modul belum punya lapisan' });
      } else if (fromTier !== null && fromTier > toTier) {
        violations.push({ from, to, reason: 'impor naik lapisan' });
      }
    }
  }
  return violations.sort((a, b) => `${a.from}>${a.to}`.localeCompare(`${b.from}>${b.to}`));
}

module.exports = { LAYERS, tierOf, findLayerViolations };
