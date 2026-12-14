// API publik modul auth: satu-satunya pintu bagi kode di luar modules/auth/.
// Sesi dan token (getUserByToken tetap sinkron), registrasi/login, verifikasi email, dan password.
'use strict';

// Route dimuat saat modul ini dimuat (bukan lazy), karena limiter dibuat di top-level routes.js
// dan harus dibaca pada waktu yang sama seperti sebelum dipecah.
const routes = require('./routes');
const sessions = require('./sessions');
const accounts = require('./accounts');
const emailVerification = require('./emailVerification');
const { validatePassword, hashPassword, verifyPassword } = require('../../core/lib/password');

module.exports = {
  // Penyusunan (bootstrap/state.js): potongan state sesi didaftarkan ke core/db
  sessionsSlice: sessions.sessionsSlice,
  setSessionInState: sessions.setSessionInState,
  hashToken: sessions.hashToken,
  startSessionPruning: sessions.startSessionPruning,

  // Sesi dan token
  createSession: sessions.createSession,
  getUserByToken: sessions.getUserByToken,
  deleteSession: sessions.deleteSession,
  countUserSessions: sessions.countUserSessions,
  revokeUserSessions: sessions.revokeUserSessions,
  forgetUserSessions: sessions.forgetUserSessions,
  pruneExpiredSessions: sessions.pruneExpiredSessions,

  // Registrasi, login, dan Google
  registerUser: accounts.registerUser,
  loginUser: accounts.loginUser,
  loginOrRegisterGoogleUser: accounts.loginOrRegisterGoogleUser,

  // Verifikasi email
  isEmailVerificationRequired: emailVerification.isEmailVerificationRequired,
  maskEmail: emailVerification.maskEmail,
  verifyUserEmailByToken: emailVerification.verifyUserEmailByToken,
  issueNewEmailVerificationToken: emailVerification.issueNewEmailVerificationToken,

  // Password
  validatePassword,
  hashPassword,
  verifyPassword,

  registerAuthRoutes: routes.registerAuthRoutes
};
