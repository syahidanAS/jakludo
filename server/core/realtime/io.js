// Instance Socket.IO bersama untuk server PlayGo. Handler event tiap domain ada di socket.js masing-masing
// (lewat register); bootstrap/socket.js hanya menyusunnya. File ini hanya membuat server dengan opsi yang sama.
const { Server, Socket } = require('socket.io');
const metrics = require('../metrics');

// Penanda supaya pembungkus hanya terpasang sekali per prototipe, walau createIo dipanggil berulang (tes).
const EMIT_WRAPPED = Symbol.for('jakludo.metrics.emitWrapped');

// Pembungkus emit untuk satu prototipe. Argumen dan return value diteruskan apa adanya, termasuk callback ack,
// dan `this` tetap. Keputusan sampling (metrics.sampleWeight) dan ukuran payload diambil sebelum panggilan asli,
// lalu dicatat setelah panggilan berhasil. Saat pengukuran mati (metrics.stop), pembungkus hanya meneruskan.
// Ukuran hanya dihitung bila sampel diambil, jadi JSON.stringify tidak dijalankan di setiap emit.
function wrapEmit(proto) {
  if (!proto || proto[EMIT_WRAPPED]) return;
  const original = proto.emit;
  Object.defineProperty(proto, EMIT_WRAPPED, { value: true });
  proto.emit = function emitMetered(...args) {
    if (!metrics.measuring()) return Reflect.apply(original, this, args);
    const weight = metrics.sampleWeight(args[0]);
    const bytes = weight > 0 ? metrics.payloadBytes(args) : 0;
    const result = Reflect.apply(original, this, args);
    metrics.recordEmit(args[0], bytes, weight);
    return result;
  };
}

function createIo(server, { corsOrigin = null } = {}) {
  const io = new Server(server, {
    maxHttpBufferSize: 16 * 1024,
    // Lebih toleran terhadap jeda jaringan HP / tunnel: koneksi baru dianggap putus
    // setelah tidak ada balasan ping selama pingInterval + pingTimeout (25 + 30 detik).
    pingInterval: 25000,
    pingTimeout: 30000,
    ...(corsOrigin ? { cors: { origin: corsOrigin } } : {})
  });
  // Satu-satunya titik pemasangan pengukuran emit. io.emit, io.to(...).emit, dan socket.to(...).emit
  // lewat BroadcastOperator; socket.emit lewat Socket. Jadi setiap emit dihitung tepat sekali.
  wrapEmit(Object.getPrototypeOf(io.to('__metrics_probe__')));
  wrapEmit(Socket.prototype);
  metrics.registerGauge('connections', () => io.sockets.sockets.size);
  return io;
}

module.exports = { createIo };
