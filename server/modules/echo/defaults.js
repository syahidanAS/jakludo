'use strict';

const MOODS = ['happy', 'curious', 'sleepy', 'excited', 'calm', 'surprised', 'sad'];

const HUNGER_THRESHOLD = 40;
const THIRST_THRESHOLD = 35;
const HUNGER_DECAY_MINUTES = 3;
const THIRST_DECAY_MINUTES = 3.5;
const HAPPINESS_DECAY_MINUTES = 6;
const CARE_COOLDOWN_SECONDS = 3;

const CARE_ITEMS = [
  { id: 'meat', type: 'food', name: 'Daging', label: 'Daging Panggang', hungerRestore: 35, thirstRestore: 0, energyRestore: 8, xp: 6, affection: 5 },
  { id: 'rice', type: 'food', name: 'Nasi', label: 'Nasi Hangat', hungerRestore: 28, thirstRestore: 0, energyRestore: 10, xp: 5, affection: 4 },
  { id: 'veggie', type: 'food', name: 'Sayur', label: 'Sayur Segar', hungerRestore: 22, thirstRestore: 6, energyRestore: 7, xp: 6, affection: 5 },
  { id: 'water', type: 'drink', name: 'Minum', label: 'Air Segar', hungerRestore: 0, thirstRestore: 38, energyRestore: 6, xp: 4, affection: 4 }
];

const AFFECTION_MILESTONES = [
  { key: 'stranger', label: 'Stranger', minAffection: 0, order: 1, rewardCoins: 0 },
  { key: 'first_friend', label: 'First Friend', minAffection: 30, order: 2, rewardCoins: 50, memoryTemplateId: 'mem_first_milestone' },
  { key: 'close_companion', label: 'Close Companion', minAffection: 100, order: 3, rewardCoins: 100 },
  { key: 'best_friend', label: 'Best Friend', minAffection: 220, order: 4, rewardCoins: 180 },
  { key: 'soul_companion', label: 'Soul Companion', minAffection: 400, order: 5, rewardCoins: 300 }
];

const EVOLUTION_STAGES = [
  {
    stage: 1,
    key: 'baby',
    name: 'Bayi Echo',
    title: 'Wujud Awal Mungil',
    minMonths: 0,
    minDays: 0,
    baseScale: 0.84,
    rewardCoins: 0,
    rewardXp: 0,
    description: 'Echo mungil yang baru saja mengenal hangatnya dunia bersamamu.'
  },
  {
    stage: 2,
    key: 'sprout',
    name: 'Tunas Kecil',
    title: 'Bulan ke-1 · Bertumbuh',
    minMonths: 1,
    minDays: 30,
    baseScale: 0.94,
    rewardCoins: 100,
    rewardXp: 40,
    description: 'Tubuhnya mulai membesar dengan tanda cahaya tunas kecil yang berpendar di dahi.'
  },
  {
    stage: 3,
    key: 'youth',
    name: 'Remaja Cahaya',
    title: 'Bulan ke-2 · Bersayap',
    minMonths: 2,
    minDays: 60,
    baseScale: 1.04,
    rewardCoins: 160,
    rewardXp: 65,
    description: 'Sepasang sayap peri lembut dan permata dada mulai mekar saat memasuki bulan kedua.'
  },
  {
    stage: 4,
    key: 'adult',
    name: 'Penjaga Dewasa',
    title: 'Bulan ke-3 · Mekar Penuh',
    minMonths: 3,
    minDays: 90,
    baseScale: 1.13,
    rewardCoins: 240,
    rewardXp: 100,
    description: 'Tumbuh dewasa dengan sayap bercahaya berlapis, pita ekor lembut, dan aura hangat.'
  },
  {
    stage: 5,
    key: 'mythic',
    name: 'Echo Legendaris',
    title: 'Bulan ke-6+ · Wujud Puncak',
    minMonths: 6,
    minDays: 180,
    baseScale: 1.22,
    rewardCoins: 400,
    rewardXp: 160,
    description: 'Wujud evolusi tertinggi bermahkota cahaya bintang dan orbit kilau kenangan abadi.'
  }
];

const DEFAULT_SETTINGS = {
  enabled: true,
  xpMultiplier: 1.0,
  affectionMultiplier: 1.0,
  maxActiveExplorations: 1,
  talkCooldownSeconds: 20,
  playCooldownSeconds: 60,
  walkCooldownSeconds: 120,
  observeCooldownSeconds: 15,
  giftCoinsCost: 100,
  seasonalEventActive: true,
  seasonalEventName: 'Winter Lantern Memories',
  updatedAt: new Date(0).toISOString(),
  updatedBy: null
};

const DEFAULT_SPECIES = [
  {
    id: 'lumi',
    name: 'Lumi',
    title: 'Lampion Hutan Penuh Rasa Ingin Tahu',
    personality: 'Curious and Cheerful',
    element: 'Starlight',
    rarity: 'Common',
    description: 'Makhluk kecil bercahaya hangat dengan sepasang telinga daun yang bergetar setiap kali menemukan hal baru.',
    lore: 'Lumi lahir dari sisa cahaya senja yang tersangkut di ranting hutan. Ia senang mencatat suara angin dan mengumpulkan kenangan manis bersama sahabatnya.',
    discoveryLocationId: null,
    discoveryHint: 'Tersedia sebagai sahabat pertamamu saat memulai perjalanan ECHO.',
    discoveryCondition: { type: 'onboarding' },
    isStarter: true,
    accentColor: '#A78BFA',
    illustrationKey: 'lumi',
    customImageUrl: '',
    isActive: true,
    deletedAt: null,
    sortOrder: 1
  },
  {
    id: 'momo',
    name: 'Momo',
    title: 'Awan Kecil Pemalu yang Hangat',
    personality: 'Shy and Affectionate',
    element: 'Mist',
    rarity: 'Uncommon',
    description: 'Makhluk selembut kapas yang sering menyembunyikan wajahnya di balik syal awan saat malu, namun sangat setia menemani.',
    lore: 'Momo menyukai kebun tinggi tempat kabut pagi beristirahat. Sekali ia percaya padamu, ia akan selalu menyambutmu dengan pelukan hangat.',
    discoveryLocationId: 'cloud_garden',
    discoveryHint: 'Dapat dipilih sebagai Echo awal atau ditemukan saat menjelajahi Cloud Garden.',
    discoveryCondition: { type: 'location', locationId: 'cloud_garden' },
    isStarter: true,
    accentColor: '#FDBA9A',
    illustrationKey: 'momo',
    customImageUrl: '',
    isActive: true,
    deletedAt: null,
    sortOrder: 2
  },
  {
    id: 'pipi',
    name: 'Pipi',
    title: 'Penari Bintang yang Lincah',
    personality: 'Playful and Energetic',
    element: 'Breeze',
    rarity: 'Rare',
    description: 'Echo lincah berbulu biru langit yang selalu melompat-lompat mengejar kilau debu bintang di udara.',
    lore: 'Pipi suka mengubah momen sederhana menjadi permainan kecil. Konon tawa Pipi dapat membangunkan bunga yang tertidur di lembah bintang.',
    discoveryLocationId: 'starfall_valley',
    discoveryHint: 'Ditemukan dengan menjelajahi Starfall Valley.',
    discoveryCondition: { type: 'location', locationId: 'starfall_valley' },
    isStarter: false,
    accentColor: '#93C5FD',
    illustrationKey: 'pipi',
    customImageUrl: '',
    isActive: true,
    deletedAt: null,
    sortOrder: 3
  },
  {
    id: 'nox',
    name: 'Nox',
    title: 'Penjaga Rahasia Perpustakaan Kuno',
    personality: 'Mysterious and Adventurous',
    element: 'Shadow',
    rarity: 'Epic',
    description: 'Echo bertudung malam dengan mata keemasan yang gemar membaca peta tua dan mencari jalan rahasia.',
    lore: 'Nox tinggal di antara rak buku yang lupa waktu. Meski tampak pendiam, ia selalu ingin menunjukkan pintu rahasia ke dunia yang belum terjamah.',
    discoveryLocationId: 'forgotten_library',
    discoveryHint: 'Ditemukan saat menjelajahi Forgotten Library.',
    discoveryCondition: { type: 'location', locationId: 'forgotten_library' },
    isStarter: false,
    accentColor: '#8B5CF6',
    illustrationKey: 'nox',
    customImageUrl: '',
    isActive: true,
    deletedAt: null,
    sortOrder: 4
  },
  {
    id: 'auri',
    name: 'Auri',
    title: 'Roh Danau Cahaya yang Bijaksana',
    personality: 'Calm and Wise',
    element: 'Moonlight',
    rarity: 'Legendary',
    description: 'Makhluk anggun bermahkota bulan sabit yang menyimpan gema kenangan kuno di permukaan air yang tenang.',
    lore: 'Auri jarang menampakkan diri kecuali kepada penjelajah yang tekun merawat persahabatan dan mengumpulkan pengalaman dunia.',
    discoveryLocationId: 'moonlit_lake',
    discoveryHint: 'Selesaikan minimal 3 eksplorasi atau temukan di Moonlit Lake pada level 2+.',
    discoveryCondition: { type: 'milestone_or_location', minExplorations: 3, locationId: 'moonlit_lake' },
    isStarter: false,
    accentColor: '#86C9A3',
    illustrationKey: 'auri',
    customImageUrl: '',
    isActive: true,
    deletedAt: null,
    sortOrder: 5
  }
];

const DEFAULT_LOCATIONS = [
  {
    id: 'whispering_forest',
    name: 'Whispering Forest',
    description: 'Hutan lumut tenang tempat daun-daun berbisik menyambut langkah kecilmu bersama Echo.',
    themeKey: 'forest',
    costCoins: 100,
    durationSeconds: 300,
    minLevel: 1,
    minAffection: 0,
    rewardCoinsMin: 70,
    rewardCoinsMax: 130,
    rewardXp: 30,
    rewardAffection: 12,
    rewardPool: [
      { itemId: 'forest_leaf', minQty: 2, maxQty: 4, weight: 50 },
      { itemId: 'ancient_seed', minQty: 1, maxQty: 2, weight: 25 },
      { itemId: 'glow_mushroom', minQty: 1, maxQty: 2, weight: 20 },
      { itemId: 'memory_fragment', minQty: 1, maxQty: 1, weight: 15 }
    ],
    memoryTemplateId: 'mem_walk_forest',
    discoverableSpeciesId: null,
    discoveryChance: 0,
    isActive: true,
    deletedAt: null,
    sortOrder: 1
  },
  {
    id: 'moonlit_lake',
    name: 'Moonlit Lake',
    description: 'Danau sebening cermin yang memantulkan sinar purnama dan bunga air yang berkilau lembut.',
    themeKey: 'lake',
    costCoins: 150,
    durationSeconds: 600,
    minLevel: 1,
    minAffection: 15,
    rewardCoinsMin: 110,
    rewardCoinsMax: 190,
    rewardXp: 45,
    rewardAffection: 16,
    rewardPool: [
      { itemId: 'water_flower', minQty: 1, maxQty: 3, weight: 45 },
      { itemId: 'moon_crystal', minQty: 1, maxQty: 2, weight: 35 },
      { itemId: 'memory_fragment', minQty: 1, maxQty: 2, weight: 25 }
    ],
    memoryTemplateId: 'mem_moonlit_reflection',
    discoverableSpeciesId: 'auri',
    discoveryChance: 0.25,
    isActive: true,
    deletedAt: null,
    sortOrder: 2
  },
  {
    id: 'cloud_garden',
    name: 'Cloud Garden',
    description: 'Taman melayang di atas awan lembut tempat pelangi pagi tumbuh di antara kelopak putih.',
    themeKey: 'cloud',
    costCoins: 180,
    durationSeconds: 900,
    minLevel: 2,
    minAffection: 30,
    rewardCoinsMin: 135,
    rewardCoinsMax: 230,
    rewardXp: 55,
    rewardAffection: 18,
    rewardPool: [
      { itemId: 'water_flower', minQty: 1, maxQty: 3, weight: 40 },
      { itemId: 'forest_leaf', minQty: 2, maxQty: 4, weight: 35 },
      { itemId: 'star_dust', minQty: 1, maxQty: 2, weight: 25 },
      { itemId: 'memory_fragment', minQty: 1, maxQty: 2, weight: 25 }
    ],
    memoryTemplateId: 'mem_cloud_picnic',
    discoverableSpeciesId: 'momo',
    discoveryChance: 0.45,
    isActive: true,
    deletedAt: null,
    sortOrder: 3
  },
  {
    id: 'starfall_valley',
    name: 'Starfall Valley',
    description: 'Lembah padang rumput malam tempat pecahan bintang jatuh menjadi debu cahaya yang hangat.',
    themeKey: 'starfall',
    costCoins: 220,
    durationSeconds: 1200,
    minLevel: 2,
    minAffection: 50,
    rewardCoinsMin: 170,
    rewardCoinsMax: 280,
    rewardXp: 70,
    rewardAffection: 22,
    rewardPool: [
      { itemId: 'star_dust', minQty: 2, maxQty: 3, weight: 45 },
      { itemId: 'moon_crystal', minQty: 1, maxQty: 2, weight: 35 },
      { itemId: 'memory_fragment', minQty: 1, maxQty: 2, weight: 30 }
    ],
    memoryTemplateId: 'mem_starfall_wish',
    discoverableSpeciesId: 'pipi',
    discoveryChance: 0.45,
    isActive: true,
    deletedAt: null,
    sortOrder: 4
  },
  {
    id: 'forgotten_library',
    name: 'Forgotten Library',
    description: 'Perpustakaan tua berjendela kaca patri tempat buku-buku dongeng menyimpan kenangan dunia.',
    themeKey: 'library',
    costCoins: 280,
    durationSeconds: 1500,
    minLevel: 3,
    minAffection: 80,
    rewardCoinsMin: 220,
    rewardCoinsMax: 360,
    rewardXp: 90,
    rewardAffection: 26,
    rewardPool: [
      { itemId: 'memory_fragment', minQty: 2, maxQty: 3, weight: 50 },
      { itemId: 'ancient_seed', minQty: 1, maxQty: 3, weight: 35 },
      { itemId: 'star_dust', minQty: 1, maxQty: 2, weight: 30 },
      { itemId: 'moon_crystal', minQty: 1, maxQty: 2, weight: 25 }
    ],
    memoryTemplateId: 'mem_library_echo',
    discoverableSpeciesId: 'nox',
    discoveryChance: 0.45,
    isActive: true,
    deletedAt: null,
    sortOrder: 5
  }
];

const DEFAULT_ITEMS = [
  { id: 'forest_leaf', name: 'Forest Leaf', description: 'Daun hijau beraroma embun pagi dari Whispering Forest.', category: 'material', rarity: 'Common', iconKey: 'forest_leaf', affectionBonus: 5, xpBonus: 6, sellCoins: 12, isGiftable: false, isActive: true, sortOrder: 1 },
  { id: 'glow_mushroom', name: 'Glow Mushroom', description: 'Jamur mungil berpendar lembut yang disukai para Echo.', category: 'material', rarity: 'Uncommon', iconKey: 'glow_mushroom', affectionBonus: 8, xpBonus: 8, sellCoins: 20, isGiftable: true, isActive: true, sortOrder: 2 },
  { id: 'ancient_seed', name: 'Ancient Seed', description: 'Biji kuno hangat yang bergetar saat mendengar nyanyian alam.', category: 'material', rarity: 'Uncommon', iconKey: 'ancient_seed', affectionBonus: 7, xpBonus: 9, sellCoins: 22, isGiftable: false, isActive: true, sortOrder: 3 },
  { id: 'water_flower', name: 'Water Flower', description: 'Bunga bening yang mekar di permukaan danau berembun.', category: 'material', rarity: 'Rare', iconKey: 'water_flower', affectionBonus: 12, xpBonus: 12, sellCoins: 30, isGiftable: true, isActive: true, sortOrder: 4 },
  { id: 'moon_crystal', name: 'Moon Crystal', description: 'Kristal bulan keperakan yang memancarkan ketenangan.', category: 'material', rarity: 'Rare', iconKey: 'moon_crystal', affectionBonus: 14, xpBonus: 15, sellCoins: 40, isGiftable: true, isActive: true, sortOrder: 5 },
  { id: 'star_dust', name: 'Star Dust', description: 'Serbuk cahaya keemasan sisa hujan meteor di Starfall Valley.', category: 'material', rarity: 'Epic', iconKey: 'star_dust', affectionBonus: 16, xpBonus: 18, sellCoins: 50, isGiftable: false, isActive: true, sortOrder: 6 },
  { id: 'memory_fragment', name: 'Memory Fragment', description: 'Serpihan kaca hangat yang merekam momen tak terlupakan.', category: 'material', rarity: 'Epic', iconKey: 'memory_fragment', affectionBonus: 10, xpBonus: 20, sellCoins: 60, isGiftable: false, isActive: true, sortOrder: 7 },
  { id: 'basic_gift_box', name: 'Basic Gift Box', description: 'Kotak pita pastel berisi kejutan kecil untuk membuat Echo tersenyum.', category: 'gift', rarity: 'Uncommon', iconKey: 'basic_gift_box', affectionBonus: 20, xpBonus: 18, sellCoins: 45, isGiftable: true, isActive: true, sortOrder: 8 },
  { id: 'crafted_memory_postcard', name: 'Memory Postcard', description: 'Kartu pos kenangan buatan tangan dengan cap daun dan cahaya lembut.', category: 'crafted', rarity: 'Rare', iconKey: 'memory_postcard', affectionBonus: 28, xpBonus: 25, sellCoins: 75, isGiftable: true, isActive: true, sortOrder: 9 }
];

const DEFAULT_RECIPES = [
  {
    id: 'craft_forest_decor',
    name: 'Forest Decoration',
    description: 'Rangkai daun hutan dan biji kuno menjadi hiasan sudut taman alami di habitatmu.',
    resultType: 'cosmetic',
    resultId: 'crafted_forest_arch',
    resultQuantity: 1,
    minLevel: 1,
    ingredients: [
      { itemId: 'forest_leaf', quantity: 5 },
      { itemId: 'ancient_seed', quantity: 2 }
    ],
    isActive: true,
    sortOrder: 1
  },
  {
    id: 'craft_moon_lamp',
    name: 'Moon Lamp',
    description: 'Padukan kristal bulan dan debu bintang menjadi lentera malam yang menenangkan habitat.',
    resultType: 'cosmetic',
    resultId: 'crafted_moon_lamp',
    resultQuantity: 1,
    minLevel: 1,
    ingredients: [
      { itemId: 'moon_crystal', quantity: 3 },
      { itemId: 'star_dust', quantity: 2 }
    ],
    isActive: true,
    sortOrder: 2
  },
  {
    id: 'craft_memory_postcard',
    name: 'Memory Postcard',
    description: 'Gabungkan serpihan kenangan dan daun hutan menjadi kartu pos hangat sebagai hadiah untuk Echo.',
    resultType: 'item',
    resultId: 'crafted_memory_postcard',
    resultQuantity: 1,
    minLevel: 1,
    ingredients: [
      { itemId: 'memory_fragment', quantity: 2 },
      { itemId: 'forest_leaf', quantity: 3 }
    ],
    isActive: true,
    sortOrder: 3
  },
  {
    id: 'craft_gift_box',
    name: 'Handcrafted Gift Box',
    description: 'Kotak hadiah kecil dari jamur bercahaya dan bunga air untuk menambah kehangatan persahabatan.',
    resultType: 'item',
    resultId: 'basic_gift_box',
    resultQuantity: 1,
    minLevel: 1,
    ingredients: [
      { itemId: 'glow_mushroom', quantity: 2 },
      { itemId: 'water_flower', quantity: 1 }
    ],
    isActive: true,
    sortOrder: 4
  }
];

const DEFAULT_MEMORY_TEMPLATES = [
  { id: 'mem_first_meeting', title: 'The First Meeting', description: 'Di tengah cahaya pagi yang tenang, sepasang mata kecil menatapmu penuh rasa ingin tahu. Dari sinilah kisah kalian berdua dimulai.', category: 'Milestone', rarity: 'Rare', triggerType: 'onboarding', triggerRef: 'onboarding', relatedLocationId: null, artKey: 'first_meeting', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 1 },
  { id: 'mem_walk_forest', title: 'A Walk in the Forest', description: 'Angin sepoi menggerakkan daun-daun tua di Whispering Forest, dan Echomu berhenti sejenak hanya untuk mendengarkan gema langkah kalian.', category: 'Adventure', rarity: 'Common', triggerType: 'exploration_location', triggerRef: 'whispering_forest', relatedLocationId: 'whispering_forest', artKey: 'forest_walk', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 2 },
  { id: 'mem_moonlit_reflection', title: 'The Moonlit Reflection', description: 'Di tepi Moonlit Lake, kalian melihat pantulan bulan menari lembut di permukaan air yang tenang.', category: 'Adventure', rarity: 'Uncommon', triggerType: 'exploration_location', triggerRef: 'moonlit_lake', relatedLocationId: 'moonlit_lake', artKey: 'moonlit_lake', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 3 },
  { id: 'mem_cloud_picnic', title: 'Afternoon Above the Clouds', description: 'Kabut lembut Cloud Garden berubah menjadi permadani putih tempat Echomu tertawa riang mengejar gelembung embun.', category: 'Adventure', rarity: 'Rare', triggerType: 'exploration_location', triggerRef: 'cloud_garden', relatedLocationId: 'cloud_garden', artKey: 'cloud_garden', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 4 },
  { id: 'mem_starfall_wish', title: 'Wishes Under Falling Stars', description: 'Satu bintang melintas cepat di langit Starfall Valley, dan Echomu menutup mata sejenak untuk menyimpan harapan baik bagi kalian.', category: 'Adventure', rarity: 'Epic', triggerType: 'exploration_location', triggerRef: 'starfall_valley', relatedLocationId: 'starfall_valley', artKey: 'starfall_valley', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 5 },
  { id: 'mem_library_echo', title: 'Pages of Forgotten Lore', description: 'Di sudut sunyi Forgotten Library, sebuah buku tua terbuka sendiri dan memancarkan kilau kenangan masa lampau.', category: 'Discovery', rarity: 'Epic', triggerType: 'exploration_location', triggerRef: 'forgotten_library', relatedLocationId: 'forgotten_library', artKey: 'forgotten_library', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 6 },
  { id: 'mem_mysterious_discovery', title: 'A Mysterious Discovery', description: 'Tanganmu merangkai bahan-bahan ajaib dari alam menjadi sesuatu yang hangat dan penuh arti bagi dunia kecil Echo.', category: 'Discovery', rarity: 'Rare', triggerType: 'crafting', triggerRef: 'first_craft', relatedLocationId: null, artKey: 'mysterious_discovery', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 7 },
  { id: 'mem_new_friend', title: 'A New Friend', description: 'Di balik semak cahaya dan bisikan angin, seekor Echo baru melangkah mendekat dan ikut bergabung dalam perjalananmu.', category: 'Friendship', rarity: 'Epic', triggerType: 'species_discovery', triggerRef: 'species_discovery', relatedLocationId: null, artKey: 'new_friend', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 8 },
  { id: 'mem_first_milestone', title: 'The First Milestone', description: 'Kepercayaan tidak tumbuh dalam sekejap—hari ini ikatan kalian terasa semakin hangat dan akrab.', category: 'Milestone', rarity: 'Rare', triggerType: 'milestone', triggerRef: 'first_friend', relatedLocationId: null, artKey: 'first_milestone', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 9 },
  { id: 'mem_quiet_afternoon', title: 'A Quiet Afternoon Together', description: 'Tidak perlu ke mana-mana hari ini. Cukup duduk santai, mengobrol ringan, dan membiarkan waktu berjalan perlahan.', category: 'Friendship', rarity: 'Uncommon', triggerType: 'interaction', triggerRef: 'talk_or_play', relatedLocationId: null, artKey: 'quiet_afternoon', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 10 },
  { id: 'mem_winter_lanterns', title: 'Lanterns of December', description: 'Lampion hangat bermekaran di taman kecil Echo, merayakan momen spesial akhir tahun penuh kehangatan.', category: 'Seasonal', rarity: 'Legendary', triggerType: 'seasonal', triggerRef: 'winter_lanterns', relatedLocationId: null, artKey: 'winter_lanterns', customImageUrl: '', isSeasonal: true, isActive: true, sortOrder: 11 },
  { id: 'mem_first_evolution', title: 'Cahaya Evolusi Pertama', description: 'Waktu yang kalian lewati bersama membuat cahaya di dalam diri Echomu mekar dan tumbuh ke wujud baru yang lebih megah.', category: 'Milestone', rarity: 'Epic', triggerType: 'evolution', triggerRef: 'stage_2', relatedLocationId: null, artKey: 'first_milestone', customImageUrl: '', isSeasonal: false, isActive: true, sortOrder: 12 }
];

const DEFAULT_HABITATS = [
  { id: 'cozy_garden', name: 'Cozy Garden', description: 'Taman kecil berumput lembut dengan cahaya sore hangat dan bunga liar.', themeKey: 'cozy_garden', isDefault: true, isActive: true, sortOrder: 1 },
  { id: 'moonlight_sanctuary', name: 'Moonlight Sanctuary', description: 'Teras malam bertabur bintang dengan kolam bulan yang tenang.', themeKey: 'moonlight_sanctuary', isDefault: false, isActive: true, sortOrder: 2 }
];

const DEFAULT_SHOP_ITEMS = [
  { id: 'outfit_meadow_scarf', name: 'Meadow Ribbon Scarf', description: 'Syal pita rajut lembut berwarna pastel untuk menemani jalan santai.', category: 'outfits', subSlot: 'outfit', currency: 'coins', price: 180, rarity: 'Common', previewKey: 'scarf', customImageUrl: '', metadata: { color: '#FDBA9A' }, isFeatured: false, isActive: true, sortOrder: 1 },
  { id: 'outfit_starry_cape', name: 'Starry Outfit', description: 'Jubah bintang berkilau lembut yang memantulkan cahaya galaksi.', category: 'outfits', subSlot: 'outfit', currency: 'diamonds', price: 25, rarity: 'Epic', previewKey: 'starry_cape', customImageUrl: '', metadata: { color: '#A78BFA' }, isFeatured: true, isActive: true, sortOrder: 2 },
  { id: 'acc_sprout_clip', name: 'Little Sprout Clip', description: 'Jepit daun pucuk mungil yang bergoyang riang saat Echo melompat.', category: 'accessories', subSlot: 'accessory', currency: 'coins', price: 140, rarity: 'Common', previewKey: 'sprout', customImageUrl: '', metadata: { color: '#86C9A3' }, isFeatured: false, isActive: true, sortOrder: 3 },
  { id: 'acc_moon_crown', name: 'Crescent Halo', description: 'Lingkar bulan sabit keemasan yang mengambang manis di atas kepala Echo.', category: 'accessories', subSlot: 'accessory', currency: 'diamonds', price: 20, rarity: 'Rare', previewKey: 'moon_halo', customImageUrl: '', metadata: { color: '#FDE68A' }, isFeatured: false, isActive: true, sortOrder: 4 },
  { id: 'dec_simple_flower', name: 'Simple Flower', description: 'Rumpun bunga aster pastel yang memperindah sisi taman Echo.', category: 'habitat_decorations', subSlot: 'plant', currency: 'coins', price: 100, rarity: 'Common', previewKey: 'simple_flower', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 5 },
  { id: 'dec_wooden_chair', name: 'Wooden Chair', description: 'Bangku kayu hangat tempat Echo beristirahat sambil menikmati sore.', category: 'habitat_decorations', subSlot: 'furniture', currency: 'coins', price: 150, rarity: 'Common', previewKey: 'wooden_chair', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 6 },
  { id: 'dec_garden_lamp', name: 'Garden Lamp', description: 'Lampu taman tembaga yang menyebarkan cahaya keemasan lembut.', category: 'habitat_decorations', subSlot: 'lighting', currency: 'coins', price: 250, rarity: 'Uncommon', previewKey: 'garden_lamp', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 7 },
  { id: 'dec_moonlight_habitat', name: 'Moonlight Habitat', description: 'Ubah seluruh habitatmu menjadi Moonlight Sanctuary yang syahdu.', category: 'habitat_decorations', subSlot: 'habitat', currency: 'diamonds', price: 50, rarity: 'Legendary', previewKey: 'moonlight_habitat', customImageUrl: '', metadata: { habitatId: 'moonlight_sanctuary' }, isFeatured: true, isActive: true, sortOrder: 8 },
  { id: 'dec_firefly_breeze', name: 'Firefly Weather', description: 'Hadirkan kunang-kunang hangat yang menari pelan di udara taman.', category: 'habitat_decorations', subSlot: 'weather', currency: 'diamonds', price: 20, rarity: 'Rare', previewKey: 'fireflies', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 9 },
  { id: 'crafted_forest_arch', name: 'Forest Decoration', description: 'Lengkungan ranting dan daun hutan hasil crafting sendiri.', category: 'habitat_decorations', subSlot: 'decoration', currency: 'coins', price: 220, rarity: 'Uncommon', previewKey: 'forest_decor', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 10 },
  { id: 'crafted_moon_lamp', name: 'Moon Lamp', description: 'Lentera kristal bulan berkilau lembut hasil crafting.', category: 'habitat_decorations', subSlot: 'lighting', currency: 'diamonds', price: 18, rarity: 'Rare', previewKey: 'moon_lamp', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 11 },
  { id: 'theme_lavender_diary', name: 'Lavender Scrapbook Theme', description: 'Tema buku harian bernuansa lavender lembut dengan corak kertas klasik.', category: 'memory_themes', subSlot: 'memory_theme', currency: 'coins', price: 200, rarity: 'Uncommon', previewKey: 'lavender_theme', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 12 },
  { id: 'theme_golden_frame', name: 'Golden Memory Frame', description: 'Bingkai scrapbook beraksen emas hangat untuk seluruh Memory Moment.', category: 'memory_themes', subSlot: 'memory_frame', currency: 'diamonds', price: 20, rarity: 'Epic', previewKey: 'golden_frame', customImageUrl: '', metadata: {}, isFeatured: true, isActive: true, sortOrder: 13 },
  { id: 'anim_starlight_twirl', name: 'Special Echo Animation', description: 'Animasi putaran cahaya bintang eksklusif setiap kali Echo disapa.', category: 'special_animations', subSlot: 'animation', currency: 'diamonds', price: 30, rarity: 'Epic', previewKey: 'starlight_twirl', customImageUrl: '', metadata: {}, isFeatured: false, isActive: true, sortOrder: 14 },
  { id: 'exp_lantern_evening', name: 'Lantern Festival Evening', description: 'Pengalaman khusus menikmati malam lampion musim dingin bersama Echo dan membuka Memory Seasonal.', category: 'premium_experiences', subSlot: 'experience', currency: 'diamonds', price: 35, rarity: 'Legendary', previewKey: 'lantern_evening', customImageUrl: '', metadata: { unlockMemoryId: 'mem_winter_lanterns' }, isFeatured: true, isActive: true, sortOrder: 15 },
  { id: 'shop_gift_box', name: 'Basic Gift Box', description: 'Kotak hadiah manis berisi kejutan kecil untuk meningkatkan Affection Echo.', category: 'accessories', subSlot: 'consumable', currency: 'coins', price: 100, rarity: 'Common', previewKey: 'basic_gift_box', customImageUrl: '', metadata: { itemId: 'basic_gift_box', quantity: 1 }, isFeatured: false, isActive: true, sortOrder: 16 }
];

const DEFAULT_REWARDS = [
  { id: 'daily_d1', rewardScope: 'daily', dayIndex: 1, title: 'Hari 1 · Salam Pagi', description: 'Hadiah sapaan harian untuk perjalananmu bersama Echo.', rewardType: 'coins', rewardRef: null, quantity: 80, isActive: true, sortOrder: 1 },
  { id: 'daily_d2', rewardScope: 'daily', dayIndex: 2, title: 'Hari 2 · Daun Hutan', description: 'Bahan dasar untuk merangkai dekorasi dan kartu pos.', rewardType: 'item', rewardRef: 'forest_leaf', quantity: 3, isActive: true, sortOrder: 2 },
  { id: 'daily_d3', rewardScope: 'daily', dayIndex: 3, title: 'Hari 3 · Bekal Eksplorasi', description: 'Tambahan Coins untuk perjalanan ke lokasi baru.', rewardType: 'coins', rewardRef: null, quantity: 120, isActive: true, sortOrder: 3 },
  { id: 'daily_d4', rewardScope: 'daily', dayIndex: 4, title: 'Hari 4 · Kotak Hadiah', description: 'Hadiah manis untuk meningkatkan kehangatan Echo.', rewardType: 'item', rewardRef: 'basic_gift_box', quantity: 1, isActive: true, sortOrder: 4 },
  { id: 'daily_d5', rewardScope: 'daily', dayIndex: 5, title: 'Hari 5 · Serpihan Kenangan', description: 'Memory Fragment langka untuk sesi crafting.', rewardType: 'item', rewardRef: 'memory_fragment', quantity: 1, isActive: true, sortOrder: 5 },
  { id: 'daily_d6', rewardScope: 'daily', dayIndex: 6, title: 'Hari 6 · Dana Petualangan', description: 'Coins berlimpah untuk ekspedisi akhir pekan.', rewardType: 'coins', rewardRef: null, quantity: 200, isActive: true, sortOrder: 6 },
  { id: 'daily_d7', rewardScope: 'daily', dayIndex: 7, title: 'Hari 7 · Kilau Permata', description: 'Bonus Diamonds mingguan bagi sahabat setia Echo.', rewardType: 'diamonds', rewardRef: null, quantity: 5, isActive: true, sortOrder: 7 },
  { id: 'weekly_w1', rewardScope: 'weekly', dayIndex: 1, title: 'Pekan Ini · Bekal Petualang', description: 'Paket mingguan berisi 300 Coins untuk eksplorasi.', rewardType: 'coins', rewardRef: null, quantity: 300, isActive: true, sortOrder: 8 },
  { id: 'weekly_w2', rewardScope: 'weekly', dayIndex: 2, title: 'Pekan Ini · Kolektor Bintang', description: 'Hadiah mingguan berisi 10 Diamonds untuk kosmetik & pengalaman spesial.', rewardType: 'diamonds', rewardRef: null, quantity: 10, isActive: true, sortOrder: 9 }
];

function xpRequiredForLevel(level) {
  const lvl = Math.max(1, Math.trunc(Number(level) || 1));
  return 60 + (lvl - 1) * 40;
}

function resolveMilestoneForAffection(affection) {
  const val = Math.max(0, Number(affection) || 0);
  let matched = AFFECTION_MILESTONES[0];
  for (const m of AFFECTION_MILESTONES) {
    if (val >= m.minAffection) matched = m;
  }
  const idx = AFFECTION_MILESTONES.findIndex(m => m.key === matched.key);
  const next = idx >= 0 && idx + 1 < AFFECTION_MILESTONES.length ? AFFECTION_MILESTONES[idx + 1] : null;
  return { current: matched, next };
}

function generateEchoDialogue(species, mood, actionType = 'talk', milestoneKey = 'stranger', companionName = 'Echo') {
  const p = String(species?.personality || '').toLowerCase();
  const name = companionName || species?.name || 'Echo';

  const personalityLines = {
    curious: {
      talk: [
        `${name} memiringkan kepala: "Menurutmu, di balik pepohonan paling jauh itu ada suara seperti apa?"`,
        `"Aku baru menghitung titik cahaya di daun pagi ini! Ada sembilan... atau sepuluh?"`,
        `"Setiap kali kita mengobrol, aku merasa dunia ini jadi sedikit lebih luas."`
      ],
      play: [
        `${name} melompat mengejar kilau cahaya dan tertawa kecil!`,
        `"Ayo tangkap serpihan cahaya sebanyak mungkin bersama-sama!"`
      ],
      walk: [
        `${name} berhenti mencium aroma embun di tepi jalan setapak.`,
        `"Jalan pelan saja ya, aku ingin mengingat setiap warna langit hari ini."`
      ],
      observe: [
        `${name} tampak asyik memperhatikan bayangan awan yang lewat perlahan.`
      ],
      gift: [
        `${name} memeluk hadiahmu erat: "Ini terasa hangat sekali! Terima kasih!"`
      ]
    },
    shy: {
      talk: [
        `${name} bersembunyi sebentar lalu tersenyum lembut: "Aku senang kamu datang lagi hari ini."`,
        `"Suaramu selalu membuat tempat ini terasa aman dan tenang."`
      ],
      play: [
        `${name} perlahan berani melompat mendekat dan ikut bermain denganmu!`
      ],
      walk: [
        `${name} berjalan di sisimu, sesekali menyentuhkan ujung syalnya ke lenganmu.`
      ],
      observe: [
        `${name} sedang merapikan kelopak bunga kecil sambil bersenandung pelan.`
      ],
      gift: [
        `Pipi ${name} merona hangat: "Kamu mengingat hal kecil yang kusukai..."`
      ]
    },
    playful: {
      talk: [
        `${name} berputar satu kali di udara: "Hari ini kita mau berpetualang ke mana?!"`,
        `"Kalau aku melompat lebih tinggi, kira-kira aku bisa menyentuh awan tidak?"`
      ],
      play: [
        `${name} berlari zig-zag penuh semangat sambil menebar kilau bintang!`
      ],
      walk: [
        `${name} melompati batu kecil satu per satu dan menunggumu di depan.`
      ],
      observe: [
        `${name} sedang melatih lompatan berputarnya meski tidak ada yang menonton.`
      ],
      gift: [
        `${name} bersorak gembira: "Yeay! Hadiah darimu langsung jadi benda favoritku!"`
      ]
    },
    mysterious: {
      talk: [
        `${name} menatap cakrawala: "Beberapa kenangan tidak ditulis di buku, melainkan disimpan oleh angin."`,
        `"Kamu punya ketenangan yang jarang dimiliki penjelajah lain."`
      ],
      play: [
        `${name} tersenyum tipis dan ikut bermain tebak bayangan bersamamu.`
      ],
      walk: [
        `${name} memperhatikan ukiran tua di sepanjang perjalanan dengan penuh perhatian.`
      ],
      observe: [
        `${name} tampak membaca jejak cahaya bintang di permukaan tanah.`
      ],
      gift: [
        `${name} mengangguk penuh hormat: "Pemberian ini akan kusimpan di ruang kenangan terbaik."`
      ]
    },
    calm: {
      talk: [
        `${name} bernapas perlahan: "Tidak perlu terburu-buru. Hari yang pelan juga membawa keindahan."`,
        `"Terima kasih sudah meluangkan waktu sejenak di tengah harimu yang sibuk."`
      ],
      play: [
        `${name} menari lembut di udara seperti riak air di malam tenang.`
      ],
      walk: [
        `${name} melangkah sejajar denganmu, menikmati hening yang menenangkan.`
      ],
      observe: [
        `${name} menatap langit dengan sorot mata teduh dan damai.`
      ],
      gift: [
        `${name} menunduk hangat: "Kehadiranmu saja sudah berharga, ditambah hadiah manis ini."`
      ]
    }
  };

  let bucket = personalityLines.curious;
  if (p.includes('shy')) bucket = personalityLines.shy;
  else if (p.includes('playful')) bucket = personalityLines.playful;
  else if (p.includes('mysterious')) bucket = personalityLines.mysterious;
  else if (p.includes('calm')) bucket = personalityLines.calm;

  const lines = bucket[actionType] || bucket.talk;
  const pick = lines[Math.floor(Math.random() * lines.length)];
  if (milestoneKey === 'soul_companion' && actionType === 'talk') {
    return `${pick} ("Kita sudah melewati begitu banyak kenangan bersama.")`;
  }
  if (mood === 'sleepy' && actionType === 'observe') {
    return `${name} menguap kecil di tempat duduknya—suasana tenang membuatnya merasa nyaman.`;
  }
  return pick;
}

function generateCareDialogue(species, careItem, companionName, alreadyFull = false) {
  const name = companionName || species?.name || 'Echo';
  const item = careItem || CARE_ITEMS[0];

  if (alreadyFull) {
    if (item.type === 'drink') {
      return `Perut ${name} sudah terasa segar sekali sekarang! "Terima kasih sudah selalu memperhatikanku~"`;
    }
    return `${name} menepuk perutnya pelan sambil tersenyum: "Perutku masih kenyang, nanti aku makan lagi ya!"`;
  }

  const linesByItem = {
    meat: [
      `Nyam nyam! ${name} melahap Daging Panggang dengan mata berbinar! "Enak sekali! Tenagaku langsung kembali!"`,
      `${name} mengibaskan telinga gembira: "Dagingnya hangat dan gurih! Terima kasih!"`
    ],
    rice: [
      `${name} menyantap Nasi Hangat dengan lahap: "Wahh, pulen dan hangat di perut!"`,
      `Hati ${name} terasa nyaman setelah makan Nasi: "Sekarang aku siap menemanimu lagi!"`
    ],
    veggie: [
      `Kriuk kriuk! ${name} menikmati Sayur Segar dengan ceria: "Segar banget! Tubuhku jadi terasa ringan!"`,
      `${name} tersenyum lebar setelah makan Sayur: "Ternyata sayur buatanmu enak sekali!"`
    ],
    water: [
      `Glek glek~ ${name} meminum Air Segar sampai habis: "Ahh, segarnya! Tenggorokanku lega sekarang!"`,
      `Mata ${name} kembali berbinar jernih setelah diberi Minum: "Terima kasih, sekarang aku tidak haus lagi!"`
    ]
  };

  const pool = linesByItem[item.id] || [`${name} sangat menyukai ${item.label} yang kamu berikan!`];
  return pool[Math.floor(Math.random() * pool.length)];
}

function resolveEvolutionProgress(comp, nowMs = Date.now()) {
  const discoveredMs = comp?.discoveredAt ? new Date(comp.discoveredAt).getTime() : nowMs;
  const ageDays = Math.max(0, Math.floor((nowMs - discoveredMs) / 86400000));
  const ageMonths = Math.floor(ageDays / 30);
  const currentStageNum = Math.max(1, Math.min(5, Number(comp?.evolutionStage || 1)));
  const currentStage = EVOLUTION_STAGES.find(s => s.stage === currentStageNum) || EVOLUTION_STAGES[0];
  const nextStage = EVOLUTION_STAGES.find(s => s.stage === currentStageNum + 1) || null;
  const eligibleStage = EVOLUTION_STAGES.reduce((acc, s) => (ageDays >= s.minDays ? s : acc), EVOLUTION_STAGES[0]);
  const canEvolve = eligibleStage.stage > currentStageNum;
  const daysUntilNextEvolution = nextStage ? Math.max(0, nextStage.minDays - ageDays) : 0;
  const evolutionProgressPct = nextStage
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(((ageDays - currentStage.minDays) / Math.max(1, nextStage.minDays - currentStage.minDays)) * 100)
        )
      )
    : 100;
  const rawScale = currentStage.baseScale + (nextStage ? (evolutionProgressPct / 100) * 0.05 : 0.02);
  const growthScale = Number(Math.max(0.84, Math.min(1.24, rawScale)).toFixed(3));

  return {
    ageDays,
    ageMonths,
    evolutionStage: currentStageNum,
    evolution: currentStage,
    nextEvolution: nextStage,
    eligibleEvolutionStage: eligibleStage.stage,
    canEvolve,
    daysUntilNextEvolution,
    evolutionProgressPct,
    growthScale
  };
}

module.exports = {
  MOODS,
  HUNGER_THRESHOLD,
  THIRST_THRESHOLD,
  HUNGER_DECAY_MINUTES,
  THIRST_DECAY_MINUTES,
  HAPPINESS_DECAY_MINUTES,
  CARE_COOLDOWN_SECONDS,
  CARE_ITEMS,
  AFFECTION_MILESTONES,
  EVOLUTION_STAGES,
  DEFAULT_SETTINGS,
  DEFAULT_SPECIES,
  DEFAULT_LOCATIONS,
  DEFAULT_ITEMS,
  DEFAULT_RECIPES,
  DEFAULT_MEMORY_TEMPLATES,
  DEFAULT_HABITATS,
  DEFAULT_SHOP_ITEMS,
  DEFAULT_REWARDS,
  xpRequiredForLevel,
  resolveMilestoneForAffection,
  resolveEvolutionProgress,
  generateEchoDialogue,
  generateCareDialogue
};
