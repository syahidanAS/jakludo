'use strict';

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

const WEEKDAY_LABELS = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu'
];

function normalizeTimeZone(tz, fallback = 'Asia/Jakarta') {
  const candidate = String(tz || '').trim() || fallback;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return fallback;
  }
}

function isValidTimeZone(tz) {
  try {
    if (!tz || typeof tz !== 'string') return false;
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function parseDailyResetTime(raw = '00:00') {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '00:00').trim());
  if (!m) return { valid: false, hour: 0, minute: 0, normalized: '00:00' };
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    return { valid: false, hour: 0, minute: 0, normalized: '00:00' };
  }
  return {
    valid: true,
    hour,
    minute,
    normalized: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  };
}

function getZonedParts(nowMs = Date.now(), timeZone = 'Asia/Jakarta') {
  const tz = normalizeTimeZone(timeZone);
  const dt = new Date(Number(nowMs) || Date.now());
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23'
  });
  const map = {};
  for (const part of fmt.formatToParts(dt)) {
    map[part.type] = part.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);
  const weekday = WEEKDAY_MAP[map.weekday] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  return {
    timeZone: tz,
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    dateKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  };
}

function shiftDateKey(dateKey, deltaDays = 0) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getWeekdayOfDateKey(dateKey) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function diffDaysDateKey(fromDateKey, toDateKey) {
  const [y1, m1, d1] = String(fromDateKey).split('-').map(Number);
  const [y2, m2, d2] = String(toDateKey).split('-').map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / 86400000);
}

/**
 * Mengembalikan tanggal efektif ('YYYY-MM-DD') dengan mempertimbangkan dailyResetTime.
 * Jika jam lokal belum mencapai dailyResetTime, dihitung sebagai hari sebelumnya.
 */
function getEffectiveDateKey(nowMs = Date.now(), timeZone = 'Asia/Jakarta', dailyResetTime = '00:00') {
  const parts = getZonedParts(nowMs, timeZone);
  const reset = parseDailyResetTime(dailyResetTime);
  const currentMins = parts.hour * 60 + parts.minute;
  const resetMins = reset.hour * 60 + reset.minute;
  if (currentMins < resetMins) {
    return shiftDateKey(parts.dateKey, -1);
  }
  return parts.dateKey;
}

/**
 * Menghitung kunci siklus mingguan (7 hari dimulai dari weeklyStartDay: 0=Min .. 6=Sab).
 */
function getWeekCycleInfo(dateKey, weeklyStartDay = 1) {
  const startDay = ((Number(weeklyStartDay) || 0) % 7 + 7) % 7;
  const currentDay = getWeekdayOfDateKey(dateKey);
  const dayIndex = (currentDay - startDay + 7) % 7; // 0..6
  const weekStartDate = shiftDateKey(dateKey, -dayIndex);
  const weekEndDate = shiftDateKey(weekStartDate, 6);
  return {
    weekKey: weekStartDate,
    weekStartDate,
    weekEndDate,
    dayIndexInCycle: dayIndex,
    dayNumberInCycle: dayIndex + 1
  };
}

function zonedDateTimeToUtcMs({ year, month, day, hour = 0, minute = 0, second = 0 }, timeZone = 'Asia/Jakarta') {
  const tz = normalizeTimeZone(timeZone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const zonedAtGuess = getZonedParts(utcGuess, tz);
  const asUtc = Date.UTC(
    zonedAtGuess.year,
    zonedAtGuess.month - 1,
    zonedAtGuess.day,
    zonedAtGuess.hour,
    zonedAtGuess.minute,
    zonedAtGuess.second
  );
  const offsetMs = asUtc - utcGuess;
  return utcGuess - offsetMs;
}

function getNextDailyResetIso(nowMs = Date.now(), timeZone = 'Asia/Jakarta', dailyResetTime = '00:00') {
  const tz = normalizeTimeZone(timeZone);
  const reset = parseDailyResetTime(dailyResetTime);
  const effDate = getEffectiveDateKey(nowMs, tz, reset.normalized);
  const nextEffDate = shiftDateKey(effDate, 1);
  const [y, m, d] = nextEffDate.split('-').map(Number);
  const targetMs = zonedDateTimeToUtcMs({
    year: y,
    month: m,
    day: d,
    hour: reset.hour,
    minute: reset.minute,
    second: 0
  }, tz);
  return new Date(targetMs).toISOString();
}

/**
 * Resolusi status efektif kampanye berdasarkan manualStatus + jadwal startAt/endAt.
 * Status yang valid: 'draft' | 'scheduled' | 'active' | 'paused' | 'ended'.
 */
function resolveEffectiveCampaignStatus(campaign, nowMs = Date.now()) {
  if (!campaign) return 'ended';
  const manual = String(campaign.manualStatus || 'draft').toLowerCase();
  if (manual === 'draft') return 'draft';
  if (manual === 'paused') return 'paused';
  if (manual === 'ended') return 'ended';

  const startMs = campaign.startAt ? Date.parse(campaign.startAt) : null;
  const endMs = campaign.endAt ? Date.parse(campaign.endAt) : null;

  if (Number.isFinite(endMs) && nowMs >= endMs) {
    return 'ended';
  }
  if (Number.isFinite(startMs) && nowMs < startMs) {
    return 'scheduled';
  }
  return 'active';
}

module.exports = {
  WEEKDAY_LABELS,
  normalizeTimeZone,
  isValidTimeZone,
  parseDailyResetTime,
  getZonedParts,
  shiftDateKey,
  getWeekdayOfDateKey,
  diffDaysDateKey,
  getEffectiveDateKey,
  getWeekCycleInfo,
  getNextDailyResetIso,
  resolveEffectiveCampaignStatus
};
