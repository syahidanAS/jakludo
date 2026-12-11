// Pintu modul skin Ludo. Katalog, kepemilikan, dan pembelian ada di store.js; rute HTTP di routes.js.
// Pemuatan berkas ini juga mendaftarkan state skin ke economy (slice, field wallet, dan field admin).
'use strict';

const store = require('./store');
const routes = require('./routes');

module.exports = {
  listLudoSkins: store.listLudoSkins,
  getUserSkinInventory: store.getUserSkinInventory,
  getUserSkinRecordSync: store.getUserSkinRecordSync,
  getOwnedSkinIdsSync: store.getOwnedSkinIdsSync,
  getEquippedSkinSync: store.getEquippedSkinSync,
  getValidatedEquippedSkin: store.getValidatedEquippedSkin,
  isOwnedSkinActive: store.isOwnedSkinActive,
  isUserInActiveLudoMatch: store.isUserInActiveLudoMatch,
  purchaseLudoSkin: store.purchaseLudoSkin,
  equipLudoSkin: store.equipLudoSkin,
  upsertLudoSkin: store.upsertLudoSkin,
  grantLudoSkinEntitlement: store.grantLudoSkinEntitlement,
  registerLudoSkinUserRoutes: routes.registerLudoSkinUserRoutes,
  registerLudoSkinAdminRoutes: routes.registerLudoSkinAdminRoutes
};
