'use strict';

const REWARD_TYPES = Object.freeze([
  'coins',
  'diamonds',
  'ludo_skin',
  'temp_ludo_skin',
  'mystery_box',
  'shop_item',
  'daily_spin'
]);

const ROULETTE_REWARD_TYPES = Object.freeze([
  'coins',
  'diamonds',
  'ludo_skin',
  'temp_ludo_skin',
  'mystery_box',
  'shop_item'
]);

const STREAK_REWARD_TYPES = Object.freeze([
  'daily_spin',
  'coins',
  'diamonds',
  'mystery_box',
  'ludo_skin',
  'temp_ludo_skin'
]);

const MYSTERY_BOX_REWARD_TYPES = Object.freeze([
  'coins',
  'diamonds',
  'ludo_skin',
  'temp_ludo_skin',
  'shop_item'
]);

const DEFAULT_GLOBAL_SETTINGS = Object.freeze({
  enabled: true,
  dailyRouletteEnabled: true,
  weeklyStreakEnabled: true,
  mysteryBoxEnabled: true,
  enabledCategories: {
    coins: true,
    diamonds: true,
    ludo_skin: true,
    temp_ludo_skin: true,
    mystery_box: true,
    shop_item: true
  },
  defaultTimezone: 'Asia/Jakarta',
  weeklyCoinsBudgetMinPct: 10,
  weeklyCoinsBudgetMaxPct: 15,
  preventOverlappingClaims: true,
  updatedAt: new Date(0).toISOString(),
  updatedBy: null
});

function createDefaultRouletteSlots() {
  return [
    {
      id: 'slot_small_coins',
      name: 'Small Coins',
      rewardType: 'coins',
      icon: '/rewards/coin-small.svg',
      imageUrl: '/rewards/coin-small.svg',
      quantity: 1,
      probability: 45,
      displayColor: '#f59e0b',
      displayOrder: 1,
      isActive: true,
      description: 'Tambahan 1 Coin harian untuk amunisi game.',
      metadata: {}
    },
    {
      id: 'slot_medium_coins',
      name: 'Medium Coins',
      rewardType: 'coins',
      icon: '/rewards/coin-medium.svg',
      imageUrl: '/rewards/coin-medium.svg',
      quantity: 2,
      probability: 30,
      displayColor: '#38bdf8',
      displayOrder: 2,
      isActive: true,
      description: 'Hadiah 2 Coins untuk modal tanding.',
      metadata: {}
    },
    {
      id: 'slot_large_coins',
      name: 'Large Coins',
      rewardType: 'coins',
      icon: '/rewards/coin-large.svg',
      imageUrl: '/rewards/coin-large.svg',
      quantity: 3,
      probability: 15,
      displayColor: '#22c55e',
      displayOrder: 3,
      isActive: true,
      description: 'Kantong 3 Coins spesial.',
      metadata: {}
    },
    {
      id: 'slot_jackpot_coins',
      name: 'Jackpot Coins',
      rewardType: 'coins',
      icon: '/rewards/coin-jackpot.svg',
      imageUrl: '/rewards/coin-jackpot.svg',
      quantity: 5,
      probability: 7,
      displayColor: '#a855f7',
      displayOrder: 4,
      isActive: true,
      description: 'Jackpot 5 Coins harian!',
      metadata: {}
    },
    {
      id: 'slot_mega_jackpot_coins',
      name: 'Mega Jackpot Coins',
      rewardType: 'coins',
      icon: '/rewards/coin-mega.svg',
      imageUrl: '/rewards/coin-mega.svg',
      quantity: 8,
      probability: 2.5,
      displayColor: '#ec4899',
      displayOrder: 5,
      isActive: true,
      description: 'Mega Jackpot 8 Coins langka!',
      metadata: {}
    },
    {
      id: 'slot_one_diamond',
      name: '1 Diamond',
      rewardType: 'diamonds',
      icon: '/rewards/diamond.svg',
      imageUrl: '/rewards/diamond.svg',
      quantity: 1,
      probability: 0.5,
      displayColor: '#06b6d4',
      displayOrder: 6,
      isActive: true,
      description: 'Hadiah 1 Diamond premium!',
      metadata: {}
    }
  ];
}

function createDefaultWeeklyStreak() {
  return {
    days: [
      {
        dayNumber: 1,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 1,
        includesDailySpin: true
      },
      {
        dayNumber: 2,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 2,
        includesDailySpin: true
      },
      {
        dayNumber: 3,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 3,
        includesDailySpin: true
      },
      {
        dayNumber: 4,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 4,
        includesDailySpin: true
      },
      {
        dayNumber: 5,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 5,
        includesDailySpin: true
      },
      {
        dayNumber: 6,
        rewardType: 'daily_spin',
        quantity: 1,
        icon: '/rewards/daily-spin.svg',
        description: '1 Daily Spin',
        rewardReference: '',
        enabled: true,
        displayOrder: 6,
        includesDailySpin: true
      },
      {
        dayNumber: 7,
        rewardType: 'mystery_box',
        quantity: 1,
        icon: '/rewards/mystery-box.svg',
        description: '1 Daily Spin + Weekly Mystery Box',
        rewardReference: 'weekly_mystery_box',
        enabled: true,
        displayOrder: 7,
        includesDailySpin: true
      }
    ],
    completionBonus: {
      enabled: false,
      rewardName: 'Bonus Streak 7 Hari',
      rewardType: 'coins',
      quantity: 3,
      icon: '/rewards/coin-jackpot.svg',
      description: 'Bonus penyelesaian penuh 7 hari berturut-turut',
      rewardReference: ''
    }
  };
}

function createDefaultMysteryBoxes() {
  return [
    {
      id: 'weekly_mystery_box',
      name: 'Weekly Mystery Box',
      description: 'Kotak kejutan mingguan untuk pemain setia yang menuntaskan streak 7 hari.',
      imageUrl: '/rewards/mystery-box.svg',
      rarityTheme: 'Epic',
      isActive: true,
      maxClaimsPerPlayer: 1,
      eligibilityType: 'streak_day_7', // 'streak_day_7' | 'roulette_drop' | 'open'
      requiredStreakDays: 7,
      startAt: null,
      endAt: null,
      rewards: [
        {
          id: 'mb_coins_2pct',
          name: 'Coins (2% Paket Termurah)',
          rewardType: 'coins',
          quantity: 1,
          probability: 60,
          icon: '/rewards/coin-small.svg',
          imageUrl: '/rewards/coin-small.svg',
          rarity: 'Common',
          inventoryRef: '',
          skinSelectionMode: 'individual',
          skinRarity: 'Common',
          trialDays: 7,
          duplicateCompensation: {
            enabled: false,
            rewardType: 'coins',
            quantity: 0
          },
          isActive: true
        },
        {
          id: 'mb_1_diamond',
          name: '1 Diamond',
          rewardType: 'diamonds',
          quantity: 1,
          probability: 20,
          icon: '/rewards/diamond.svg',
          imageUrl: '/rewards/diamond.svg',
          rarity: 'Rare',
          inventoryRef: '',
          skinSelectionMode: 'individual',
          skinRarity: 'Common',
          trialDays: 7,
          duplicateCompensation: {
            enabled: false,
            rewardType: 'coins',
            quantity: 0
          },
          isActive: true
        },
        {
          id: 'mb_2_diamonds',
          name: '2 Diamonds',
          rewardType: 'diamonds',
          quantity: 2,
          probability: 10,
          icon: '/rewards/diamond-bundle.svg',
          imageUrl: '/rewards/diamond-bundle.svg',
          rarity: 'Epic',
          inventoryRef: '',
          skinSelectionMode: 'individual',
          skinRarity: 'Common',
          trialDays: 7,
          duplicateCompensation: {
            enabled: false,
            rewardType: 'coins',
            quantity: 0
          },
          isActive: true
        },
        {
          id: 'mb_skin_trial_7d',
          name: 'JakLudo Skin Trial (7 Hari)',
          rewardType: 'temp_ludo_skin',
          quantity: 1,
          probability: 5,
          icon: '/rewards/ludo-skin.svg',
          imageUrl: '/rewards/ludo-skin.svg',
          rarity: 'Rare',
          inventoryRef: '',
          skinSelectionMode: 'by_rarity',
          skinRarity: 'Common',
          trialDays: 7,
          duplicateCompensation: {
            enabled: true,
            rewardType: 'coins',
            quantity: 3
          },
          isActive: true
        },
        {
          id: 'mb_perm_skin',
          name: 'Permanent JakLudo Skin',
          rewardType: 'ludo_skin',
          quantity: 1,
          probability: 4,
          icon: '/rewards/ludo-skin.svg',
          imageUrl: '/rewards/ludo-skin.svg',
          rarity: 'Epic',
          inventoryRef: '',
          skinSelectionMode: 'by_rarity',
          skinRarity: 'Common',
          trialDays: 0,
          duplicateCompensation: {
            enabled: true,
            rewardType: 'diamonds',
            quantity: 2
          },
          isActive: true
        },
        {
          id: 'mb_rare_perm_skin',
          name: 'Rare Permanent JakLudo Skin',
          rewardType: 'ludo_skin',
          quantity: 1,
          probability: 1,
          icon: '/rewards/coin-mega.svg',
          imageUrl: '/rewards/coin-mega.svg',
          rarity: 'Legendary',
          inventoryRef: '',
          skinSelectionMode: 'by_rarity',
          skinRarity: 'Rare',
          trialDays: 0,
          duplicateCompensation: {
            enabled: true,
            rewardType: 'diamonds',
            quantity: 5
          },
          isActive: true
        }
      ]
    }
  ];
}

function createDefaultCampaignConfig() {
  return {
    eventName: 'PlayGo Weekly Rewards',
    eventDescription: 'Putar Daily Roulette setiap hari, jaga login streak 7 hari, dan buka Weekly Mystery Box berhadiah Coins, Diamonds & Skin JakLudo!',
    bannerUrl: '',
    rouletteSlots: createDefaultRouletteSlots(),
    weeklyStreak: createDefaultWeeklyStreak(),
    mysteryBoxes: createDefaultMysteryBoxes()
  };
}

function createInitialCampaignRecord(nowIso = new Date().toISOString()) {
  const config = createDefaultCampaignConfig();
  return {
    id: 'camp_weekly_default',
    slug: 'playgo-weekly-rewards',
    name: config.eventName,
    description: config.eventDescription,
    bannerUrl: '',
    timezone: 'Asia/Jakarta',
    startAt: null,
    endAt: null,
    dailyResetTime: '00:00',
    weeklyStartDay: 1, // Senin
    weeklyEndDay: 0,   // Minggu
    recurringEnabled: true,
    recurringConfig: {
      intervalWeeks: 1
    },
    allowOverlapClaims: false,
    manualStatus: 'active',
    publishedVersion: 1,
    draftConfig: JSON.parse(JSON.stringify(config)),
    publishedConfig: JSON.parse(JSON.stringify(config)),
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

module.exports = {
  REWARD_TYPES,
  ROULETTE_REWARD_TYPES,
  STREAK_REWARD_TYPES,
  MYSTERY_BOX_REWARD_TYPES,
  DEFAULT_GLOBAL_SETTINGS,
  createDefaultRouletteSlots,
  createDefaultWeeklyStreak,
  createDefaultMysteryBoxes,
  createDefaultCampaignConfig,
  createInitialCampaignRecord
};
