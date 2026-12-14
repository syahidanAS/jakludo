// Validasi input username dan email (murni, tanpa state). Dipakai users dan auth.
'use strict';

function validateUsername(username) {
  if (!username || typeof username !== 'string') {
    return { valid: false, message: 'Username wajib diisi.' };
  }
  const clean = username.trim();
  if (clean.length < 3 || clean.length > 20) {
    return { valid: false, message: 'Username harus memiliki panjang 3-20 karakter.' };
  }
  if (!/^[a-zA-Z0-9_]+$/.test(clean)) {
    return { valid: false, message: 'Username hanya boleh berisi huruf, angka, dan underscore (_).' };
  }
  return { valid: true, cleanUsername: clean };
}

function validateEmail(email) {
  if (!email || typeof email !== 'string' || !email.trim()) {
    return { valid: false, message: 'Email wajib diisi.' };
  }
  const clean = email.trim().toLowerCase();
  if (clean.length > 254) {
    return { valid: false, message: 'Email maksimal 254 karakter.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { valid: false, message: 'Format email tidak valid.' };
  }
  return { valid: true, cleanEmail: clean };
}

module.exports = { validateUsername, validateEmail };
