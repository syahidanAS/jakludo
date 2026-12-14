// Tes unit config dan API hadiah Coins (modules/rewards). Nilai config dikunci di sini karena harus sama
// dengan perilaku sebelum B4. Tes karakterisasi lewat socket ada di match-rewards*.characterization.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rewards = require('./index');

const human = (id, extra = {}) => ({ id, userId: `u_${id}`, isBot: false, hasAccount: true, ...extra });
const bot = (id, extra = {}) => ({ id, userId: null, isBot: true, hasAccount: false, ...extra });
const copy = value => JSON.parse(JSON.stringify(value));

test('config: nilai hadiah tiap game sama dengan kode sebelum B4', () => {
  assert.deepEqual(rewards.getRule('ludo').placement[2], [30, 5]);
  assert.deepEqual(rewards.getRule('ludo').placement[3], [30, 15, 5]);
  assert.deepEqual(rewards.getRule('ludo').placement[4], [30, 20, 15, 5]);
  assert.equal(rewards.getRule('ludo').dailyBonus, 5);
  assert.equal(rewards.getRule('quiz').win, 10);
  assert.equal(rewards.getRule('chess').win, 15);
  assert.equal(rewards.getRule('chess').draw.amount, 5);
  assert.equal(rewards.getRule('chess').draw.minSteps, 6);
  assert.equal(rewards.getRule('chess').exit.minSteps, 4);
  assert.equal(rewards.getRule('snakes').win, 15);
  assert.equal(rewards.getRule('snakes').exit.minTurns, 6);
  assert.equal(rewards.getRule('snakes').exit.minSteps, 6);
});

test('config: game tak dikenal melempar error dan config tidak bisa diubah', () => {
  assert.throws(() => rewards.getRule('tetris'), /tidak dikenal/);
  assert.throws(() => { rewards.getRule('ludo').dailyBonus = 99; }, TypeError);
});

test('canAwardPoints tetap sama: minimal 2 manusia, bot matchmaking, dan forfeit', () => {
  assert.equal(rewards.canAwardPoints([human('a'), bot('x')]), false);
  assert.equal(rewards.canAwardPoints([human('a'), human('b'), bot('x')]), true);
  assert.equal(rewards.canAwardPoints([human('a'), bot('x')], { allowBotMatch: true }), true);
  assert.equal(rewards.canAwardPoints([human('a'), human('b')], { endReason: 'forfeit' }), false);
});

test('Ludo: hadiah menurut peringkat dan jumlah pemain, bot dan tamu tanpa akun tidak dapat entri', () => {
  const players = [human('h1'), human('h2'), bot('b1')];
  const { awards } = rewards.evaluateMatch('ludo', {
    players: players.map(p => ({ ...p, lastDailyBonus: undefined })),
    winnerId: 'h2',
    ranking: ['h2', 'b1', 'h1'],
    today: '2031-05-05'
  });
  assert.deepEqual(awards, {
    h1: { points: 5, dailyBonus: 5 },
    h2: { points: 30, dailyBonus: 5 }
  });
});

test('Ludo: peringkat tanpa ranking memakai pemenang di urutan pertama', () => {
  const players = [human('a'), human('b'), human('c'), human('d')];
  const { awards } = rewards.evaluateMatch('ludo', {
    players: players.map(p => ({ ...p, lastDailyBonus: '2031-05-05' })),
    winnerId: 'c',
    today: '2031-05-05'
  });
  assert.deepEqual(
    Object.fromEntries(Object.entries(awards).map(([id, a]) => [id, a.points])),
    { a: 20, b: 15, c: 30, d: 5 }
  );
  assert.ok(Object.values(awards).every(a => a.dailyBonus === 0));
});

test('Ludo: pemain yang keluar (left) dapat 0 poin, pemain OUT tidak dapat bonus harian', () => {
  const players = [human('a', { left: true }), human('b', { isOut: true }), human('c')];
  const { awards } = rewards.evaluateMatch('ludo', {
    players: players.map(p => ({ ...p, lastDailyBonus: undefined })),
    winnerId: 'c',
    ranking: ['c', 'b', 'a'],
    today: '2031-05-05'
  });
  assert.deepEqual(awards, {
    a: { points: 0, dailyBonus: 0 },
    b: { points: 15, dailyBonus: 0 },
    c: { points: 30, dailyBonus: 5 }
  });
});

test('Ludo: bonus harian tidak diberikan lagi di hari WIB yang sama', () => {
  const players = [human('a', { lastDailyBonus: '2031-01-01' }), human('b')];
  const { awards } = rewards.evaluateMatch('ludo', {
    players: players.map(p => ({ ...p, lastDailyBonus: p.lastDailyBonus })),
    winnerId: 'a',
    today: '2031-01-01'
  });
  assert.deepEqual(awards.a, { points: 30, dailyBonus: 0 });
  assert.deepEqual(awards.b, { points: 5, dailyBonus: 5 });
});

test('Ludo: forfeit dan lawan bot non-matchmaking tidak menghasilkan entri; bot matchmaking saja tidak dihitung kecuali admin menyalakan countBotMatches', () => {
  const players = [human('h'), bot('b')];
  assert.deepEqual(rewards.evaluateMatch('ludo', { players, winnerId: 'h', reason: 'forfeit', allowBotMatch: true }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('ludo', { players, winnerId: 'h', allowBotMatch: false }).awards, {});
  // Bawaan: lawan bot matchmaking saja tidak memberi hadiah
  assert.deepEqual(rewards.evaluateMatch('ludo', { players, winnerId: 'h', allowBotMatch: true }).awards, {});
  // Admin menyalakan countBotMatches: bot matchmaking dihitung lagi
  const ludoOn = { ...copy(rewards.getDefaultRules('ludo')), countBotMatches: true };
  assert.deepEqual(
    Object.keys(rewards.evaluateMatch('ludo', { players, winnerId: 'h', allowBotMatch: true }, ludoOn).awards),
    ['h']
  );
  assert.deepEqual(rewards.evaluateMatch('ludo', { players, winnerId: 'h', allowBotMatch: false }, ludoOn).awards, {});
});

test('Quiz: hanya pemenang yang dapat 10, syarat dua manusia dan bukan forfeit', () => {
  const players = [human('a'), human('b')];
  assert.deepEqual(rewards.evaluateMatch('quiz', { players, winnerId: 'a' }).awards, { a: { points: 10 } });
  assert.deepEqual(rewards.evaluateMatch('quiz', { players, winnerId: 'a', reason: 'forfeit' }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('quiz', { players: [human('a'), bot('x')], winnerId: 'a' }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('quiz', { players, winnerId: null }).awards, {});
});

test('Quiz: pemenang bot tidak pernah mendapat hadiah, walau ada dua manusia lain di match', () => {
  const players = [human('a'), human('b'), bot('x')];
  assert.deepEqual(rewards.evaluateMatch('quiz', { players, winnerId: 'x' }).awards, {});
});

test('bawaan: pertandingan dengan satu pemain manusia (lawan semua bot) tidak memberi hadiah di semua game', () => {
  const cases = [
    ['ludo', { players: [human('h'), bot('b')], winnerId: 'h', ranking: ['h', 'b'], allowBotMatch: true }],
    ['quiz', { players: [human('h'), bot('b')], winnerId: 'h' }],
    ['chess', { players: [human('h'), bot('bot_b')], winnerId: 'h', reason: 'checkmate', steps: 10 }],
    ['snakes', { players: [human('h'), bot('b')], winnerId: 'h', reason: 'reached_100', turns: 9, steps: 9 }]
  ];
  for (const [game, facts] of cases) {
    assert.equal(rewards.getRules(game).countBotMatches, false, `${game}: bawaan tidak menghitung match bot`);
    assert.deepEqual(rewards.evaluateMatch(game, facts).awards, {}, game);
    assert.equal(rewards.isRewardable(game, facts), false, game);
  }
});

test('campuran: dua pemain manusia atau lebih tetap dihitung untuk manusia, bot di dalamnya diabaikan', () => {
  const ludo = rewards.evaluateMatch('ludo', {
    players: [human('h1'), human('h2'), bot('b')],
    winnerId: 'h1',
    ranking: ['h1', 'h2', 'b'],
    allowBotMatch: true
  }).awards;
  assert.equal(ludo.h1.points, 30);
  assert.equal(ludo.h2.points, 15);
  assert.equal(ludo.b, undefined);
  assert.deepEqual(rewards.evaluateMatch('quiz', { players: [human('a'), human('b'), bot('x')], winnerId: 'a' }).awards, { a: { points: 10 } });
  assert.deepEqual(
    rewards.evaluateMatch('snakes', { players: [human('h'), human('k'), bot('b')], winnerId: 'h', reason: 'reached_100', turns: 9, steps: 9 }).awards,
    { h: { points: 15 } }
  );
});

test('countBotMatches menyala: satu manusia melawan bot dihitung lagi sesuai soloBots (Quiz dan Ular Tangga tetap butuh 2 manusia)', () => {
  const on = game => ({ ...copy(rewards.getDefaultRules(game)), countBotMatches: true });
  const ludoSolo = { players: [human('h'), bot('b')], winnerId: 'h', ranking: ['h', 'b'], allowBotMatch: true };
  assert.equal(rewards.evaluateMatch('ludo', ludoSolo, on('ludo')).awards.h.points, 30);
  assert.deepEqual(rewards.evaluateMatch('ludo', { ...ludoSolo, allowBotMatch: false }, on('ludo')).awards, {}, 'bot non-matchmaking tetap tidak dihitung');

  const chessSolo = { players: [human('w'), bot('bot_x')], winnerId: 'w', reason: 'checkmate', steps: 10 };
  assert.deepEqual(rewards.evaluateMatch('chess', chessSolo, on('chess')).awards, { w: { points: 15 } });
  assert.deepEqual(rewards.evaluateMatch('chess', chessSolo).awards, {}, 'bawaan tetap tidak dihitung');

  assert.deepEqual(rewards.evaluateMatch('quiz', { players: [human('a'), bot('x')], winnerId: 'a' }, on('quiz')).awards, {});
  assert.deepEqual(
    rewards.evaluateMatch('snakes', { players: [human('h'), bot('b')], winnerId: 'h', reason: 'reached_100', turns: 9, steps: 9 }, on('snakes')).awards,
    {}
  );
});

test('Catur: menang 15, seri 5 hanya bila minimal 6 langkah, dan tidak ada hadiah saat resign/abandon di bawah 4 langkah', () => {
  const players = [human('w'), human('b')];
  assert.deepEqual(rewards.evaluateMatch('chess', { players, winnerId: 'w', reason: 'checkmate', steps: 20 }).awards, { w: { points: 15 } });
  assert.deepEqual(rewards.evaluateMatch('chess', { players, draw: true, steps: 6, reason: 'draw_agreement' }).awards, {
    w: { points: 5 },
    b: { points: 5 }
  });
  assert.deepEqual(rewards.evaluateMatch('chess', { players, draw: true, steps: 5, reason: 'draw_agreement' }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('chess', { players, winnerId: 'w', reason: 'resigned', steps: 3 }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('chess', { players, winnerId: 'w', reason: 'resigned', steps: 4 }).awards, { w: { points: 15 } });
  assert.deepEqual(rewards.evaluateMatch('chess', { players, winnerId: 'w', reason: 'timeout', steps: 1 }).awards, { w: { points: 15 } });
});

test('Catur: match melawan bot tidak memberi hadiah apa pun', () => {
  const players = [human('w'), bot('bot_x')];
  assert.deepEqual(rewards.evaluateMatch('chess', { players, winnerId: 'w', reason: 'checkmate', steps: 10 }).awards, {});
});

test('Ular Tangga: forfeit dini hanya bila giliran DAN langkah sama-sama di bawah 6', () => {
  const reasons = ['opponent_left', 'disconnect_forfeit', 'afk_timeout_3'];
  const players = [human('w'), human('l')];
  for (const reason of reasons) {
    assert.equal(rewards.isEarlyExit('snakes', { reason, turns: 5, steps: 5 }), true, `${reason} 5/5 dini`);
    assert.equal(rewards.isEarlyExit('snakes', { reason, turns: 6, steps: 1 }), false, `${reason} giliran 6 tidak dini`);
    assert.equal(rewards.isEarlyExit('snakes', { reason, turns: 1, steps: 6 }), false, `${reason} langkah 6 tidak dini`);
    assert.deepEqual(rewards.evaluateMatch('snakes', { players, winnerId: 'w', reason, turns: 5, steps: 5 }).awards, {});
    assert.deepEqual(rewards.evaluateMatch('snakes', { players, winnerId: 'w', reason, turns: 6, steps: 1 }).awards, { w: { points: 15 } });
  }
  assert.equal(rewards.isEarlyExit('snakes', { reason: 'reached_100', turns: 1, steps: 1 }), false);
  assert.deepEqual(rewards.evaluateMatch('snakes', { players, winnerId: 'w', reason: 'reached_100', turns: 1, steps: 1 }).awards, { w: { points: 15 } });
});

test('Ular Tangga: pemenang bot atau lawan bot tidak memberi hadiah', () => {
  const players = [human('h'), bot('b1'), bot('b2')];
  assert.deepEqual(rewards.evaluateMatch('snakes', { players, winnerId: 'h', reason: 'reached_100', turns: 9, steps: 9 }).awards, {});
  assert.deepEqual(rewards.evaluateMatch('snakes', { players, winnerId: 'b1', reason: 'reached_100', turns: 9, steps: 9 }).awards, {});
});
