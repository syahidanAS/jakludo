// API publik modul payments: gateway pembayaran (DOKU, Duitku, Midtrans), paket dan order top-up Coins,
// serta route top-up. Satu-satunya pintu bagi kode di luar modules/payments/.
'use strict';

const gateway = require('./paymentGateway');
const repo = require('./repository');

module.exports = {
  // Penyusunan (bootstrap/state.js): data user disuntik sekali dan potongan state didaftarkan ke core/db
  bindUsers: repo.bindUsers,
  stateSlice: repo.stateSlice,

  // Paket Coins dan order top-up
  queryDiamondPackages: repo.queryDiamondPackages,
  getDiamondPackageById: repo.getDiamondPackageById,
  createTopupOrder: repo.createTopupOrder,
  getTopupOrder: repo.getTopupOrder,
  completeTopupOrder: repo.completeTopupOrder,
  listUserTopupOrders: repo.listUserTopupOrders,
  cancelTopupOrder: repo.cancelTopupOrder,
  listAllTopupOrders: repo.listAllTopupOrders,
  adminCancelTopupOrder: repo.adminCancelTopupOrder,
  forgetUser: repo.forgetUser,

  // Gateway pembayaran
  getActiveGatewayName: gateway.getActiveGatewayName,
  getGatewayAdapter: gateway.getGatewayAdapter,
  getActiveConfig: gateway.getActiveConfig,
  getPaymentMethodsCatalog: gateway.getPaymentMethodsCatalog,
  getPaymentMethods: gateway.getPaymentMethods,
  createInvoice: gateway.createInvoice,
  detectCallbackGateway: gateway.detectCallbackGateway,
  normalizeCallback: gateway.normalizeCallback,
  verifyCallback: gateway.verifyCallback,
  checkStatus: gateway.checkStatus,
  doku: gateway.doku,
  duitku: gateway.duitku,
  registerPaymentsRoutes: (api, deps) => require('./routes').registerPaymentsRoutes(api, deps)
};
