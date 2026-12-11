// Bilangan bulat dalam rentang [min, max]; nilai kosong/tidak valid memakai fallback
function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

module.exports = { clampInt };
