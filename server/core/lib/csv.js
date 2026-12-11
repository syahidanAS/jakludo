// Util bersama (calon kernel/): sanitasi sel CSV yang dipakai lintas modul tanpa saling mengimpor.
'use strict';

// Sanitasi sel CSV untuk mencegah CSV/Excel Formula Injection (=, +, -, @, \t, \r).
function csvEscape(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

module.exports = { csvEscape };
