// Helper bersama untuk tes integrasi yang menjalankan server sungguhan (HTTP + socket.io).
//
// Berkas ini sengaja tidak mengimpor server: setiap file tes memanggil useTempDataDir() lebih dulu,
// lalu require('.../index'), lalu createHarness(). Helper ditaruh di server/testing/ dan bukan
// server/test/, karena Node menjalankan semua berkas di dalam folder bernama test/ sebagai tes.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { io: ioClient } = require('socket.io-client');

// Harus dipanggil sebelum modul server dimuat, karena core/db membaca JAKLUDO_DATA_DIR saat dimuat.
function useTempDataDir() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-test-'));
  process.env.JAKLUDO_DATA_DIR = dataDir;
  process.env.NODE_ENV = 'test';
  process.env.REGISTER_RATE_LIMIT = '200';
  return dataDir;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

function once(c, event) {
  return new Promise(resolve => c.once(event, resolve));
}

const emitAck = (sock, event, payload) =>
  new Promise(resolve => sock.emit(event, payload, resolve));

function waitForRoom(sock, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sock.off('room:update', onUpdate);
      reject(new Error('Timeout menunggu room:update yang diharapkan'));
    }, timeoutMs);
    function onUpdate(state) {
      if (predicate(state)) {
        clearTimeout(timer);
        sock.off('room:update', onUpdate);
        resolve(state);
      }
    }
    sock.on('room:update', onUpdate);
  });
}

// Pembungkus server yang dipakai satu file tes. url dan daftar client disimpan di objek ini,
// sehingga helper yang bergantung pada URL selalu memakai server yang sedang hidup.
function createHarness({ server, rooms, shutdown, dataDir }) {
  const h = { url: null, clients: [] };

  h.start = async () => {
    await new Promise(resolve => server.listen(0, resolve));
    h.url = `http://localhost:${server.address().port}`;
    return h.url;
  };

  h.stop = async () => {
    h.clients.forEach(c => c.close());
    shutdown();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  };

  h.connect = () => {
    const c = ioClient(h.url, { forceNew: true, transports: ['websocket'] });
    h.clients.push(c);
    return new Promise(resolve => c.on('connect', () => resolve(c)));
  };

  h.register = async username => {
    const res = await fetch(`${h.url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
    });
    return res.json();
  };

  h.createRoomWith = async names => {
    const sockets = [];
    const host = await h.connect();
    host.emit('room:create', { name: names[0] });
    const joined = await once(host, 'room:joined');
    sockets.push({ socket: host, ...joined });
    for (const name of names.slice(1)) {
      const c = await h.connect();
      c.emit('room:join', { code: joined.code, name });
      sockets.push({ socket: c, ...(await once(c, 'room:joined')) });
    }
    return { code: joined.code, sockets, room: rooms.get(joined.code) };
  };

  return h;
}

module.exports = { useTempDataDir, createHarness, wait, once, emitAck, waitForRoom };
