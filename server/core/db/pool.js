// Pool PostgreSQL bersama dan antrean query. Tulisan ke PostgreSQL lewat sini supaya flush() bisa
// menunggu semuanya selesai (saat shutdown dan sebelum membaca leaderboard global).
'use strict';

let pool = null;
let initialized = false;
let closed = false;
const pendingQueries = new Set();

function trackQuery(promise) {
  const tracked = promise.catch(err => {
    console.error('[PG ERROR]', err.message);
  }).finally(() => {
    pendingQueries.delete(tracked);
  });
  pendingQueries.add(tracked);
  return tracked;
}

function execPg(text, params = []) {
  if (!pool || closed) return Promise.resolve();
  return trackQuery(pool.query(text, params));
}

function execPgTransaction(fn) {
  if (!pool || closed) return Promise.resolve();
  return trackQuery(withTransaction(pool, fn));
}

// Penulisan write-through: error diteruskan ke pemanggil dan tidak dicatat lalu ditelan. Pemanggil
// memperbarui memori hanya setelah promise ini resolve. Tanpa pool (mode lokal) langsung resolve.
// Tulisan tetap masuk ke pendingQueries supaya flush() menunggunya.
function trackPromise(promise) {
  const tracked = promise.catch(() => {}).finally(() => {
    pendingQueries.delete(tracked);
  });
  pendingQueries.add(tracked);
  return promise;
}

function runPg(text, params = []) {
  if (!pool || closed) return Promise.resolve();
  return trackPromise(pool.query(text, params));
}

function runPgTransaction(fn) {
  if (!pool || closed) return Promise.resolve();
  return trackPromise(withTransaction(pool, fn));
}

async function withTransaction(activePool, fn) {
  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function getPool() {
  return pool && !closed ? pool : null;
}

// Mode lokal: tanpa pool dan belum ditutup. Hanya mode ini yang menulis jakludo-state.json.
function isLocalMode() {
  return !pool && !closed;
}

function isClosed() {
  return closed;
}

function attachPool(activePool) {
  pool = activePool;
}

function reopen() {
  closed = false;
}

function markInitialized() {
  initialized = true;
}

function isInitialized() {
  return initialized;
}

function getStatus() {
  return {
    engine: pool ? 'postgresql' : 'local-fallback',
    initialized,
    pendingWrites: pendingQueries.size
  };
}

async function flush() {
  if (pendingQueries.size > 0) {
    await Promise.allSettled(Array.from(pendingQueries));
  }
}

async function close() {
  if (closed) return;
  await flush();
  closed = true;
  if (pool) {
    const activePool = pool;
    pool = null;
    await activePool.end().catch(err => console.error('[PG CLOSE]', err.message));
  }
}

module.exports = {
  execPg,
  execPgTransaction,
  runPg,
  runPgTransaction,
  getPool,
  isLocalMode,
  isClosed,
  attachPool,
  reopen,
  markInitialized,
  isInitialized,
  getStatus,
  flush,
  close
};
