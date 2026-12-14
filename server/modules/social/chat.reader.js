// Pembaca riwayat chat untuk tes karakterisasi (server/modules/social/chat.test.js).
//
// collectChatReads() memanggil API publik (HTTP) dan menghasilkan snapshot JSON yang deterministik.
// Snapshot yang sama dibandingkan dua kali: di proses tes, dan di proses baru yang menyalakan server lagi
// (restart). Proses baru dijalankan dari chat.test.js; berkas ini tidak mengimpor modul server supaya
// tidak ikut graf impor modul (lihat server/architecture).
'use strict';

const fs = require('fs');
const path = require('path');

// Penyimpanan objek palsu berbasis berkas (pengganti MinIO) supaya media bisa dibaca lagi setelah restart.
function objectsDirFor(dataDir) {
  return path.join(dataDir, 'chat-objects');
}

function objectFile(dir, key) {
  return path.join(dir, encodeURIComponent(key));
}

function mockStorageAdapter(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return {
    async upload({ key, buffer }) {
      fs.writeFileSync(objectFile(dir, key), buffer);
    },
    async get(key) {
      try {
        return fs.readFileSync(objectFile(dir, key));
      } catch {
        return null;
      }
    },
    async signUrl(key) {
      return `https://minio.local/jakludo/${key}?X-Amz-Expires=600`;
    },
    async delete(key) {
      fs.rmSync(objectFile(dir, key), { force: true });
    }
  };
}

async function getJson(base, route, token) {
  const res = await fetch(`${base}${route}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// Telusuri semua halaman dari yang terbaru ke yang lama. Hasil: id per halaman dan hasMore per halaman.
async function walkPages(base, route, token, limit) {
  const pages = [];
  let before = null;
  for (let guard = 0; guard < 1000; guard++) {
    const query = `limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
    const { body } = await getJson(base, `${route}?${query}`, token);
    if (!body || !Array.isArray(body.messages)) throw new Error(`halaman gagal: ${route}?${query}`);
    pages.push({ ids: body.messages.map(m => m.id), hasMore: body.hasMore });
    if (!body.hasMore || body.messages.length === 0) break;
    before = body.messages[0].id;
  }
  return pages;
}

// Ambil awal stream voice note: status, header penting, dan panjang byte pertama.
async function streamHead(base, route, token) {
  const res = await fetch(`${base}${route}`, {
    headers: { Authorization: `Bearer ${token}`, Range: 'bytes=0-63' }
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    acceptRanges: res.headers.get('accept-ranges'),
    contentType: res.headers.get('content-type'),
    chunkLength: buf.length
  };
}

// input: { aliceToken, aliceId, bobId, ownerToken, groupId, dmAudioId, groupAudioId }
// Alice dan Bob berteman. Owner adalah pemilik grup. Semua pembacaan memakai token pemain yang berhak.
async function collectChatReads(base, input) {
  const out = {};

  const friends = await getJson(base, '/api/friends', input.aliceToken);
  out.friendsAlice = friends.body.friends.map(f => ({ userId: f.userId, lastMessage: f.lastMessage }));

  const groups = await getJson(base, '/api/groups', input.ownerToken);
  out.groupsOwner = groups.body.groups.map(g => ({ id: g.id, name: g.name, lastMessage: g.lastMessage }));

  const dmRoute = `/api/friends/${input.bobId}/messages`;
  out.dmDefaultPage = (await getJson(base, dmRoute, input.aliceToken)).body;
  out.dmWalk = await walkPages(base, dmRoute, input.aliceToken, 7);

  const groupRoute = `/api/groups/${input.groupId}/messages`;
  out.groupDefaultPage = (await getJson(base, groupRoute, input.ownerToken)).body;
  out.groupWalk = await walkPages(base, groupRoute, input.ownerToken, 7);

  out.dmAudio = await streamHead(base, `/api/dm/${input.dmAudioId}/audio`, input.aliceToken);
  out.groupAudio = await streamHead(base, `${groupRoute}/${input.groupAudioId}/audio`, input.ownerToken);

  return out;
}

module.exports = { collectChatReads, mockStorageAdapter, objectsDirFor, objectFile };
