'use strict';

// Fasad echo: API publik store tetap diekspor dari sini. Implementasi dipecah per domain di server/echo/.

const { hydrateFromPostgres } = require('./hydrate');
const { resetForTests } = require('./state');
const { getProfile, completeOnboarding, getCompanion, updatePreferences } = require('./profile');
const { interactWithCompanion, careForCompanion, evolveCompanion, giveGift } = require('./interaction');
const { listLocations, startExploration, getActiveExploration, claimExploration } = require('./exploration');
const { listMemories, getMemoryDetail, toggleFavoriteMemory, getCollection } = require('./memory');
const { getInventory, craftRecipe } = require('./inventory');
const { getHabitat, customizeHabitat } = require('./habitat');
const { getShop, purchaseShopItem } = require('./shop');
const { getRewards, claimReward } = require('./rewards');
const {
  getAdminOverview,
  updateGameSettings,
  upsertSpecies,
  softDeleteSpecies,
  upsertLocation,
  softDeleteLocation,
  upsertShopItem,
  upsertItem,
  upsertRecipe,
  upsertMemoryTemplate,
  upsertReward
} = require('./admin');

module.exports = {
  hydrateFromPostgres,
  resetForTests,
  getProfile,
  completeOnboarding,
  getCompanion,
  interactWithCompanion,
  careForCompanion,
  evolveCompanion,
  giveGift,
  listLocations,
  startExploration,
  getActiveExploration,
  claimExploration,
  listMemories,
  getMemoryDetail,
  toggleFavoriteMemory,
  getCollection,
  getInventory,
  craftRecipe,
  getHabitat,
  customizeHabitat,
  getShop,
  purchaseShopItem,
  getRewards,
  claimReward,
  updatePreferences,
  getAdminOverview,
  updateGameSettings,
  upsertSpecies,
  softDeleteSpecies,
  upsertLocation,
  softDeleteLocation,
  upsertShopItem,
  upsertItem,
  upsertRecipe,
  upsertMemoryTemplate,
  upsertReward
};
