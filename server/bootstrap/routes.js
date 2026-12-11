// REST API: penyusun route. Setiap modul mendaftarkan route-nya sendiri lewat index.js.
// Urutan pemanggilan di bawah harus tetap sama seperti sebelum dipecah (lihat server/test/contract.test.js).
// Dependensi lintas lapisan (users, sinkron room, email, economy, gateway pembayaran, rute skin) diberikan
// sebagai argumen, supaya tidak ada impor yang naik lapisan (lihat architecture/layers.js).

const express = require('express');
const { recordAdminAudit } = require('../modules/admin/middleware');
const auth = require('../modules/auth');
const users = require('../modules/users');
const leaderboard = require('../modules/leaderboard');
const shop = require('../modules/shop');
const ludo = require('../modules/ludo');
const economy = require('../modules/economy/store');
const emailNotifications = require('../modules/email/notifications');
const payments = require('../modules/payments');
const { registerActiveRoomsRoutes } = require('./activeRooms');
const { registerSocialRoutes } = require('../modules/social/routes');
const social = require('../modules/social/store');
const { registerQuizRoutes } = require('../modules/quiz/routes');
const { registerChessRoutes } = require('../modules/chess/routes');
const { registerSnakesRoutes } = require('../modules/snakes/routes');
const { registerEconomyRoutes } = require('../modules/economy/routes');
const { registerWeeklyRewardsRoutes } = require('../modules/weeklyRewards/routes');
const { registerEchoRoutes } = require('../modules/echo/routes');
const { registerFeedbackRoutes } = require('../modules/feedback/routes');
const { registerAdminRoutes } = require('../modules/admin/routes');
const { registerEmailRoutes } = require('../modules/email/routes');
const quizEngine = require('../modules/quiz/engine');

// Stok item pemain di cache server berubah: samakan ke room Ludo dan kuis yang sedang berjalan
function syncUserItemsToRooms(userId) {
  const owned = shop.getUserItems(userId);
  for (const r of ludo.rooms.values()) {
    const playerInRoom = r.players.find(p => p.userId === userId);
    if (playerInRoom) {
      ludo.loadOwned(playerInRoom, owned);
      ludo.emitRoom(r);
    }
  }
  quizEngine.syncUserInventory(userId);
}

function createApiRouter() {
  const api = express.Router();

  auth.registerAuthRoutes(api, {
    recordAdminAudit,
    sendAccountVerificationEmail: emailNotifications.sendAccountVerificationEmail,
    adjustDiamonds: economy.adminAdjustDiamonds
  });
  users.registerUsersRoutes(api);
  registerActiveRoomsRoutes(api);
  leaderboard.registerLeaderboardRoutes(api, { users, social });
  shop.registerShopRoutes(api, { users, onUserItemsChanged: syncUserItemsToRooms });
  payments.registerPaymentsRoutes(api, { users });
  registerSocialRoutes(api);
  registerQuizRoutes(api);
  registerChessRoutes(api);
  registerSnakesRoutes(api);
  registerEconomyRoutes(api, { paymentGateway: payments, ludoSkinRoutes: ludo.skins });
  registerWeeklyRewardsRoutes(api);
  registerEchoRoutes(api);
  registerFeedbackRoutes(api);
  registerAdminRoutes(api);
  registerEmailRoutes(api);

  api.use((req, res) => res.status(404).json({ success: false, error: 'Endpoint tidak ditemukan.' }));

  return api;
}

module.exports = { createApiRouter };
