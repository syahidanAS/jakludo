// Tanggal zona WIB (UTC+7) untuk batas harian dan bulanan: bonus harian dan kuota pembelian item.
'use strict';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const todayWib = (now = Date.now()) => new Date(now + WIB_OFFSET_MS).toISOString().slice(0, 10);
const monthWib = (now = Date.now()) => todayWib(now).slice(0, 7); // 'YYYY-MM'

module.exports = { todayWib, monthWib };
