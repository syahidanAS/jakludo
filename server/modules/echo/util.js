// Helper kecil bersama: clone JSON, error HTTP, kunci per user, dan kunci tanggal WIB.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';


const usersApi = () => require('../users');

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

const userLocks = new Map();

function withUserLock(userId, fn) {
  const key = `echo:${userId}`;
  const prev = userLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => fn());
  const marker = next.catch(() => {});
  userLocks.set(key, marker);
  marker.finally(() => {
    if (userLocks.get(key) === marker) userLocks.delete(key);
  });
  return next;
}

// Format WIB (UTC+7) YYYY-MM-DD dan ISO week YYYY-Www untuk hadiah harian/mingguan berbasis waktu server
function getWibDateKey(nowMs = Date.now()) {
  const wib = new Date(nowMs + 7 * 3600 * 1000);
  return wib.toISOString().slice(0, 10);
}

function getWibWeekKey(nowMs = Date.now()) {
  const wib = new Date(nowMs + 7 * 3600 * 1000);
  const d = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}


module.exports = {
  cloneJson,
  makeError,
  withUserLock,
  getWibDateKey,
  getWibWeekKey,
  usersApi
};
