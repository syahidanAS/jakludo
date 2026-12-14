// Pengukuran runtime server (temuan 5 di docs/RENCANA-MODULAR-MONOLITH-PLAYGO.md): lag event loop, koneksi,
// jumlah room per game, memori, lama start, dan total byte serta jumlah emit per nama event socket.
// Ringkasan per menit disimpan di ring buffer 24 jam di memori. Tidak ada layanan monitoring tambahan.
//
// Modul ini tidak mengimpor socket.io maupun modul game. Pembungkus emit dipasang di core/realtime/io.js,
// dan penyedia angka room didaftarkan dari index.js lewat registerGauge(name, fn).
'use strict';

const { monitorEventLoopDelay } = require('perf_hooks');

const MINUTE_MS = 60 * 1000;
const HISTORY_MINUTES = 24 * 60;
// Nama event socket berasal dari kode server, tetapi dibatasi supaya Map per-event tidak tumbuh tanpa batas.
const MAX_EVENT_NAMES = 200;
const OVERFLOW_EVENT = '(lainnya)';
const TOP_EVENTS = 30;
// Sampling byte. Jumlah emit selalu dihitung pasti. JSON.stringify hanya dipanggil untuk sebagian emit:
// 50 emit pertama tiap event diukur penuh (bobot 1), lalu hanya 1 dari 10 emit yang diukur dengan bobot 10.
// Byte dari sampel dikalikan bobotnya, jadi untuk payload berukuran tetap hasilnya persis; payload yang
// ukurannya berubah-ubah (state room) menjadi perkiraan. Tanpa sampling, stringify tiap emit terasa pada
// payload besar yang sering dikirim.
const SAMPLE_WARMUP = 50;
const SAMPLE_EVERY = 10;
const NS_PER_MS = 1e6;
const MB = 1024 * 1024;

// Buffer melingkar berkapasitas tetap. Entri terlama dibuang saat penuh.
class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.items = new Array(capacity);
    this.first = 0;
    this.length = 0;
  }

  push(item) {
    if (this.length < this.capacity) {
      this.items[(this.first + this.length) % this.capacity] = item;
      this.length += 1;
    } else {
      this.items[this.first] = item;
      this.first = (this.first + 1) % this.capacity;
    }
  }

  // Urutan dari yang paling lama ke yang paling baru.
  toArray() {
    const out = [];
    for (let i = 0; i < this.length; i += 1) out.push(this.items[(this.first + i) % this.capacity]);
    return out;
  }
}

function freshMinute() {
  return { bytes: 0, emits: 0 };
}

const state = {
  started: false,
  measuring: false,
  histogram: null,
  timer: null,
  startupMs: null,
  windowStartedAt: new Date().toISOString(),
  minute: freshMinute(),
  totals: { bytes: 0, emits: 0 },
  perEvent: new Map(),
  gauges: new Map(),
  history: new RingBuffer(HISTORY_MINUTES)
};

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
};

function readLag() {
  const h = state.histogram;
  if (!h || h.count === 0) return { p50Ms: 0, p99Ms: 0, maxMs: 0 };
  return {
    p50Ms: round(h.percentile(50) / NS_PER_MS, 2),
    p99Ms: round(h.percentile(99) / NS_PER_MS, 2),
    maxMs: round(h.max / NS_PER_MS, 2)
  };
}

function readMemory() {
  const { rss, heapUsed } = process.memoryUsage();
  return { rssMb: round(rss / MB, 1), heapUsedMb: round(heapUsed / MB, 1) };
}

function readGauges() {
  const out = {};
  for (const [name, fn] of state.gauges) {
    try {
      out[name] = Number(fn()) || 0;
    } catch {
      // Penyedia yang gagal tidak boleh menjatuhkan endpoint; nilainya ditandai null.
      out[name] = null;
    }
  }
  return out;
}

// Penyedia angka yang dipanggil tiap menit dan saat snapshot. Contoh: registerGauge('rooms.ludo', () => n).
function registerGauge(name, fn) {
  if (typeof fn !== 'function') throw new TypeError('registerGauge butuh fungsi penyedia');
  state.gauges.set(String(name), fn);
}

// Dipanggil sekali dari index.js saat server listen: lama waktu dari awal proses sampai siap melayani.
function markListening() {
  state.startupMs = Math.round(process.uptime() * 1000);
  return state.startupMs;
}

// Ukuran satu emit dalam byte UTF-8. args[0] adalah nama event; callback ack di akhir tidak ikut dihitung.
// JSON.stringify dipanggil sekali per emit. Buffer dan ArrayBuffer memakai panjang byte langsung.
// Payload yang gagal diserialisasi (sirkular, BigInt) dihitung 0 dan tidak melempar, supaya emit tetap jalan.
function payloadBytes(args) {
  let end = args.length;
  if (end > 0 && typeof args[end - 1] === 'function') end -= 1;
  const payloadCount = end - 1;
  if (payloadCount <= 0) return 0;
  return payloadCount === 1 ? sizeOf(args[1]) : sizeOf(args.slice(1, end));
}

function sizeOf(value) {
  if (value === undefined) return 0;
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value.byteLength;
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : Buffer.byteLength(json, 'utf8');
  } catch {
    return 0;
  }
}

function keyFor(event) {
  const name = String(event);
  if (state.perEvent.has(name) || state.perEvent.size < MAX_EVENT_NAMES) return name;
  return OVERFLOW_EVENT;
}

// Dipanggil pembungkus emit SEBELUM emit, untuk memutuskan apakah payload diukur. Mengembalikan bobot:
// 0 = tidak diukur, 1 = diukur penuh, SAMPLE_EVERY = sampel yang mewakili SAMPLE_EVERY emit.
function sampleWeight(event) {
  const entry = state.perEvent.get(keyFor(event));
  const seen = entry ? entry.emits : 0;
  if (seen < SAMPLE_WARMUP) return 1;
  return seen % SAMPLE_EVERY === 0 ? SAMPLE_EVERY : 0;
}

// Dipanggil pembungkus emit SETELAH emit berhasil. Satu panggilan = satu emit, bukan satu per penerima:
// byte keluar sebenarnya kira-kira dikali jumlah penerima room. Jumlah emit selalu dihitung pasti;
// byte hanya ditambahkan bila weight > 0, dengan bytes sebagai ukuran satu sampel.
function recordEmit(event, bytes = 0, weight = 1) {
  if (!state.measuring) return;
  const key = keyFor(event);
  let entry = state.perEvent.get(key);
  if (!entry) {
    entry = { bytes: 0, emits: 0 };
    state.perEvent.set(key, entry);
  }
  const weighted = weight > 0 ? bytes * weight : 0;
  entry.bytes += weighted;
  entry.emits += 1;
  state.minute.bytes += weighted;
  state.minute.emits += 1;
  state.totals.bytes += weighted;
  state.totals.emits += 1;
}

function measuring() {
  return state.measuring;
}

// Menutup jendela menit berjalan: menyimpan ringkasan ke ring buffer lalu mereset lag dan akumulator menit.
function collectMinute() {
  const summary = {
    at: new Date().toISOString(),
    ...readLag(),
    ...readMemory(),
    bytes: state.minute.bytes,
    emits: state.minute.emits,
    gauges: readGauges()
  };
  if (state.histogram) state.histogram.reset();
  state.minute = freshMinute();
  state.windowStartedAt = summary.at;
  state.history.push(summary);
  return summary;
}

function start() {
  if (state.started) return;
  state.started = true;
  state.measuring = true;
  state.histogram = monitorEventLoopDelay({ resolution: 20 });
  state.histogram.enable();
  state.timer = setInterval(collectMinute, MINUTE_MS);
  // Timer tidak boleh menahan proses hidup sendiri (mis. skrip atau tes yang selesai).
  state.timer.unref();
}

// Menghentikan timer dan pengukuran lag serta byte. Dipakai tes; riwayat yang sudah ada tetap disimpan.
function stop() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  if (state.histogram) state.histogram.disable();
  state.histogram = null;
  state.started = false;
  state.measuring = false;
}

// Mengembalikan seluruh state ke awal. Khusus tes.
function reset() {
  stop();
  state.startupMs = null;
  state.windowStartedAt = new Date().toISOString();
  state.minute = freshMinute();
  state.totals = { bytes: 0, emits: 0 };
  state.perEvent = new Map();
  state.history = new RingBuffer(HISTORY_MINUTES);
}

// Isi endpoint /api/admin/metrics: angka sekarang, byte per event sejak proses start, dan riwayat per menit.
function snapshot() {
  const topEvents = [...state.perEvent.entries()]
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, TOP_EVENTS)
    .map(([event, v]) => ({ event, bytes: v.bytes, emits: v.emits }));
  return {
    generatedAt: new Date().toISOString(),
    startupMs: state.startupMs,
    uptimeSec: Math.round(process.uptime()),
    memory: readMemory(),
    eventLoop: { windowStartedAt: state.windowStartedAt, ...readLag() },
    gauges: readGauges(),
    traffic: {
      totalBytes: state.totals.bytes,
      totalEmits: state.totals.emits,
      trackedEvents: state.perEvent.size,
      byEvent: topEvents
    },
    history: {
      intervalSec: MINUTE_MS / 1000,
      capacity: HISTORY_MINUTES,
      entries: state.history.toArray()
    }
  };
}

module.exports = {
  RingBuffer,
  HISTORY_MINUTES,
  MAX_EVENT_NAMES,
  OVERFLOW_EVENT,
  SAMPLE_WARMUP,
  SAMPLE_EVERY,
  registerGauge,
  markListening,
  payloadBytes,
  sampleWeight,
  recordEmit,
  measuring,
  collectMinute,
  start,
  stop,
  reset,
  snapshot
};
