// Helper umum handler Socket.IO yang dipakai semua domain lewat register(io, socket).
// Tidak mengimpor modul game: info room Ludo untuk log diberikan pemanggil lewat argumen.

// Balasan saat limiter menolak aksi (dipakai quiz, catur, ular tangga, dan Echo)
const RATE_ERROR = { ok: false, error: 'Terlalu banyak aksi dalam waktu singkat.' };

// Tolak event bila socket melewati batas; balas callback dengan error yang sama
function allowAction(limiter, socket, cb) {
  if (limiter(socket.id)) return true;
  if (cb) cb(RATE_ERROR);
  return false;
}

// Payload dari klien tidak bisa dipercaya: selalu objek, dan error di handler
// tidak boleh menjatuhkan proses (yang akan menghapus semua room).
function on(socket, event, handler) {
  socket.on(event, (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    const payload = args[0] && typeof args[0] === 'object' ? args[0] : {};
    try {
      handler(payload, cb);
    } catch (err) {
      console.error(`[socket ${event}]`, err);
    }
  });
}

// Log siklus koneksi agar penyebab pemain terputus bisa dilacak di log produksi.
// Alasan umum: "ping timeout" (HP tidur / tab di background / jaringan beku),
// "transport close" / "transport error" (koneksi diputus tunnel/proxy/jaringan).
// roomOf(socket) dari pemanggil mengembalikan { code, player } bila socket berada di room game, atau null.
function logConnection(socket, event, extra = '', roomOf = () => null) {
  const ua = String(socket.handshake.headers['user-agent'] || '');
  const device = /mobile|android|iphone|ipad/i.test(ua) ? 'mobile' : 'desktop';
  const transport = socket.conn?.transport?.name || '-';
  const info = roomOf(socket);
  console.log(`[conn] ${event} id=${socket.id} transport=${transport} device=${device}` +
    `${info ? ` room=${info.code}` : ''}${info?.player ? ` player="${info.player.name}"` : ''}${extra}`);
}

module.exports = { on, allowAction, logConnection };
