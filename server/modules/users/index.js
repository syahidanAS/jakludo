// API publik modul users: satu-satunya pintu bagi kode di luar modules/users/.
// Pemeriksaan identitas (requireUser, requireAdmin, withKing) dipakai modul lain lewat sini.
'use strict';

const session = require('./session');
const repo = require('./repository');
const validation = require('./validation');
const chatKeys = require('./chatKeys');

module.exports = {
  // Penyusunan (bootstrap/state.js): dependensi disuntik sekali dan potongan state didaftarkan ke core/db
  bindDeps: repo.bindDeps,
  stateSlice: repo.stateSlice,
  setUserInState: repo.setUserInState,
  countUsers: repo.countUsers,
  hasUser: repo.hasUser,

  // Pencarian user
  findUserById: repo.findUserById,
  findUserByUsername: repo.findUserByUsername,
  findUserByGoogleId: repo.findUserByGoogleId,
  findUserByEmail: repo.findUserByEmail,
  findUserByReferralCode: repo.findUserByReferralCode,
  sanitizeUser: repo.sanitizeUser,
  validateUsername: validation.validateUsername,
  validateEmail: validation.validateEmail,

  // Role dan admin
  resolveUserRole: repo.resolveUserRole,
  isUserAdmin: repo.isUserAdmin,
  setUserRole: repo.setUserRole,
  syncUserRoleInState: repo.syncUserRoleInState,
  setAdminPermissionsInState: repo.setAdminPermissionsInState,
  listAllUsers: repo.listAllUsers,
  adminCreateUser: repo.adminCreateUser,
  adminUpdateUser: repo.adminUpdateUser,
  adminDeleteUser: repo.adminDeleteUser,

  // Profil, avatar, dan referral
  updateUserProfile: repo.updateUserProfile,
  updateUserAvatar: repo.updateUserAvatar,
  updateUserEmail: repo.updateUserEmail,
  getReferralInfo: repo.getReferralInfo,
  claimReferral: repo.claimReferral,
  recordReferralInState: repo.recordReferralInState,
  generateUniqueReferralCode: repo.generateUniqueReferralCode,
  REFERRAL_REWARD_COINS: repo.REFERRAL_REWARD_COINS,

  // Baris user untuk alur auth (verifikasi dan login Google)
  findRowLogin: repo.findRowLogin,
  findRowByEmail: repo.findRowByEmail,
  findRowWhere: repo.findRowWhere,
  linkGoogleIdInState: repo.linkGoogleIdInState,
  markEmailVerifiedInState: repo.markEmailVerifiedInState,
  setVerificationTokenInState: repo.setVerificationTokenInState,
  persistPasswordAccount: repo.persistPasswordAccount,
  persistGoogleAccount: repo.persistGoogleAccount,
  persistEmailVerified: repo.persistEmailVerified,
  persistVerificationToken: repo.persistVerificationToken,
  persistGoogleLink: repo.persistGoogleLink,

  // Kunci chat end-to-end (public key dan kunci milik user; lihat chatKeys.js)
  chatKeys: {
    stateSlice: chatKeys.stateSlice,
    ChatKeyConflictError: chatKeys.ChatKeyConflictError,
    getOwnKeyForClient: chatKeys.getOwnKeyForClient,
    getPublicKeysFor: chatKeys.getPublicKeysFor,
    getPublicKeyHistoryFor: chatKeys.getPublicKeyHistoryFor,
    getRow: chatKeys.getRow,
    saveOwnKey: chatKeys.saveOwnKey
  },

  // Identitas dari token dan pemeriksaan admin (dipakai route modul lain)
  requireUser: session.requireUser,
  requireAdmin: session.requireAdmin,
  withKing: session.withKing,

  // Route dimuat saat dipanggil, bukan saat index ini dimuat
  registerUsersRoutes: api => require('./routes').registerUsersRoutes(api)
};
