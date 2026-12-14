// Limiter yang dipakai bersama beberapa game (chat dan reaksi emoji). Satu instance per proses,
// sehingga Ludo, quiz, catur, dan ular tangga berbagi kuota yang sama. Jangan dibuat ulang per game.
const { createLimiter } = require('../lib/limiter');

const chatLimiter = createLimiter({ windowMs: 5000, max: 5 });
const reactionLimiter = createLimiter({ windowMs: 5000, max: 8 });

module.exports = { chatLimiter, reactionLimiter };
