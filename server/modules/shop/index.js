// API publik modul shop: katalog dan definisi item (dipakai ludo dan admin), stok dan pembelian item,
// serta route toko. Satu-satunya pintu bagi kode di luar modules/shop/.
'use strict';

const items = require('./items');
const repo = require('./repository');
const routes = require('./routes');

module.exports = {
  // Katalog dan definisi item
  list: items.list,
  get: items.get,
  catalog: items.catalog,
  protectorsOf: items.protectorsOf,

  // Penyusunan (bootstrap/state.js): data user disuntik sekali dan potongan state didaftarkan ke core/db
  bindUsers: repo.bindUsers,
  stateSlice: repo.stateSlice,
  MONTHLY_ITEM_PURCHASE_LIMIT: repo.MONTHLY_ITEM_PURCHASE_LIMIT,
  MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED: repo.MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED,

  // Stok, pembelian, dan konsumsi item
  getUserItems: repo.getUserItems,
  setItemInState: repo.setItemInState,
  getMonthlyPurchases: repo.getMonthlyPurchases,
  queryShopItems: repo.queryShopItems,
  getShopItemById: repo.getShopItemById,
  purchaseItem: repo.purchaseItem,
  consumeUserItem: repo.consumeUserItem,
  setUserItemQuantities: repo.setUserItemQuantities,
  forgetUser: repo.forgetUser,

  registerShopRoutes: routes.registerShopRoutes
};
