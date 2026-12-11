'use strict';

// Seeder resmi kampanye Weekly Rewards periode 2 Desember 2026 – 9 Desember 2026 (WIB).
// CLI-nya ada di server/scripts/weeklyRewardsSeeder.js (tidak mengimpor bootstrap, supaya tidak ada siklus).

const { loadDotEnv } = require('../../core/config/env');
// Muat .env sebelum modul mana pun membaca process.env (DATA_DIR dihitung saat require).
loadDotEnv();
const { createDefaultCampaignConfig } = require('./defaults');
const weeklyRewardsStore = require('./store');

const DEC_2026_CAMPAIGN_ID = 'camp_weekly_dec_2026';
const DEC_2026_START_AT = '2026-12-02T00:00:00+07:00';
const DEC_2026_END_AT = '2026-12-09T23:59:59+07:00';
const DEC_2026_NAME = 'PlayGo Weekly Rewards · Edisi 2–9 Desember 2026';
const DEC_2026_DESCRIPTION =
  'Putar Daily Roulette setiap hari, tuntaskan Login Streak 7 hari (2–9 Desember 2026), dan buka Weekly Mystery Box berhadiah Coins, Diamonds & Skin JakLudo.';

async function seedWeeklyRewardsDec2026Campaign({
  adminUser = { id: 'seeder', username: 'seeder' },
  deactivateDefault = true
} = {}) {
  const existing = weeklyRewardsStore.getCampaignById(DEC_2026_CAMPAIGN_ID);
  if (existing) {
    if (deactivateDefault) {
      const defCamp = weeklyRewardsStore.getCampaignById('camp_weekly_default');
      if (defCamp && defCamp.manualStatus === 'active') {
        await weeklyRewardsStore.setCampaignManualStatus('camp_weekly_default', 'ended', adminUser);
      }
    }
    return { created: false, campaign: existing };
  }

  const baseConfig = createDefaultCampaignConfig();
  baseConfig.eventName = DEC_2026_NAME;
  baseConfig.eventDescription = DEC_2026_DESCRIPTION;

  await weeklyRewardsStore.createCampaign(
    {
      id: DEC_2026_CAMPAIGN_ID,
      name: DEC_2026_NAME,
      description: DEC_2026_DESCRIPTION,
      timezone: 'Asia/Jakarta',
      startAt: DEC_2026_START_AT,
      endAt: DEC_2026_END_AT,
      dailyResetTime: '00:00',
      weeklyStartDay: 3, // Rabu (2 Desember 2026)
      weeklyEndDay: 2,   // Selasa/Rabu (9 Desember 2026)
      recurringEnabled: false,
      recurringConfig: { periodLabel: '2 Desember 2026 – 9 Desember 2026' },
      allowOverlapClaims: false,
      draftConfig: baseConfig
    },
    adminUser
  );

  const pub = await weeklyRewardsStore.publishCampaign(
    DEC_2026_CAMPAIGN_ID,
    {
      notes: 'Seeder kampanye resmi periode 2–9 Desember 2026 (WIB)',
      activateStatus: 'active'
    },
    adminUser
  );

  if (deactivateDefault) {
    const defCamp = weeklyRewardsStore.getCampaignById('camp_weekly_default');
    if (defCamp && defCamp.manualStatus === 'active') {
      await weeklyRewardsStore.setCampaignManualStatus('camp_weekly_default', 'ended', adminUser);
    }
  }

  return { created: true, campaign: pub.campaign, version: pub.version };
}

module.exports = {
  DEC_2026_CAMPAIGN_ID,
  DEC_2026_START_AT,
  DEC_2026_END_AT,
  DEC_2026_NAME,
  DEC_2026_DESCRIPTION,
  seedWeeklyRewardsDec2026Campaign
};
