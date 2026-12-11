-- Migrasi 032: Seed Konten Awal ECHO — Your Little Memory (Spesies, Lokasi, Material, Resep, Memori, Habitat, Toko, Hadiah)

-- 1. 5 Spesies Awal Echo
INSERT INTO echo_species (id, name, title, personality, element, rarity, description, lore, discovery_location_id, discovery_hint, discovery_condition, is_starter, accent_color, illustration_key, sort_order)
VALUES
  (
    'lumi',
    'Lumi',
    'Lampion Hutan Penuh Rasa Ingin Tahu',
    'Curious and Cheerful',
    'Starlight',
    'Common',
    'Makhluk kecil bercahaya hangat dengan sepasang telinga daun yang bergetar setiap kali menemukan hal baru.',
    'Lumi lahir dari sisa cahaya senja yang tersangkut di ranting hutan. Ia senang mencatat suara angin dan mengumpulkan kenangan manis bersama sahabatnya.',
    NULL,
    'Tersedia sebagai sahabat pertamamu saat memulai perjalanan ECHO.',
    '{"type":"onboarding"}'::jsonb,
    TRUE,
    '#A78BFA',
    'lumi',
    1
  ),
  (
    'momo',
    'Momo',
    'Awan Kecil Pemalu yang Hangat',
    'Shy and Affectionate',
    'Mist',
    'Uncommon',
    'Makhluk selembut kapas yang sering menyembunyikan wajahnya di balik syal awan saat malu, namun sangat setia menemani.',
    'Momo menyukai kebun tinggi tempat kabut pagi beristirahat. Sekali ia percaya padamu, ia akan selalu menyambutmu dengan pelukan hangat.',
    'cloud_garden',
    'Dapat dipilih sebagai Echo awal atau ditemukan saat menjelajahi Cloud Garden.',
    '{"type":"location","locationId":"cloud_garden"}'::jsonb,
    TRUE,
    '#FDBA9A',
    'momo',
    2
  ),
  (
    'pipi',
    'Pipi',
    'Penari Bintang yang Lincah',
    'Playful and Energetic',
    'Breeze',
    'Rare',
    'Echo lincah berbulu biru langit yang selalu melompat-lompat mengejar kilau debu bintang di udara.',
    'Pipi suka mengubah momen sederhana menjadi permainan kecil. Konon tawa Pipi dapat membangunkan bunga yang tertidur di lembah bintang.',
    'starfall_valley',
    'Ditemukan dengan menjelajahi Starfall Valley.',
    '{"type":"location","locationId":"starfall_valley"}'::jsonb,
    FALSE,
    '#93C5FD',
    'pipi',
    3
  ),
  (
    'nox',
    'Nox',
    'Penjaga Rahasia Perpustakaan Kuno',
    'Mysterious and Adventurous',
    'Shadow',
    'Epic',
    'Echo bertudung malam dengan mata keemasan yang gemar membaca peta tua dan mencari jalan rahasia.',
    'Nox tinggal di antara rak buku yang lupa waktu. Meski tampak pendiam, ia selalu ingin menunjukkan pintu rahasia ke dunia yang belum terjamah.',
    'forgotten_library',
    'Ditemukan saat menjelajahi Forgotten Library.',
    '{"type":"location","locationId":"forgotten_library"}'::jsonb,
    FALSE,
    '#8B5CF6',
    'nox',
    4
  ),
  (
    'auri',
    'Auri',
    'Roh Danau Cahaya yang Bijaksana',
    'Calm and Wise',
    'Moonlight',
    'Legendary',
    'Makhluk anggun bermahkota bulan sabit yang menyimpan gema kenangan kuno di permukaan air yang tenang.',
    'Auri jarang menampakkan diri kecuali kepada penjelajah yang tekun merawat persahabatan dan mengumpulkan pengalaman dunia.',
    'moonlit_lake',
    'Selesaikan minimal 3 eksplorasi atau temukan di Moonlit Lake pada level 2+.',
    '{"type":"milestone_or_location","minExplorations":3,"locationId":"moonlit_lake"}'::jsonb,
    FALSE,
    '#86C9A3',
    'auri',
    5
  )
ON CONFLICT (id) DO NOTHING;

-- 2. 5 Lokasi Eksplorasi
INSERT INTO echo_locations (id, name, description, theme_key, cost_coins, duration_seconds, min_level, min_affection, reward_coins_min, reward_coins_max, reward_xp, reward_affection, reward_pool, memory_template_id, discoverable_species_id, discovery_chance, sort_order)
VALUES
  (
    'whispering_forest',
    'Whispering Forest',
    'Hutan lumut tenang tempat daun-daun berbisik menyambut langkah kecilmu bersama Echo.',
    'forest',
    100,
    300,
    1,
    0,
    70,
    130,
    30,
    12,
    '[{"itemId":"forest_leaf","minQty":2,"maxQty":4,"weight":50},{"itemId":"ancient_seed","minQty":1,"maxQty":2,"weight":25},{"itemId":"glow_mushroom","minQty":1,"maxQty":2,"weight":20},{"itemId":"memory_fragment","minQty":1,"maxQty":1,"weight":15}]'::jsonb,
    'mem_walk_forest',
    NULL,
    0.0,
    1
  ),
  (
    'moonlit_lake',
    'Moonlit Lake',
    'Danau sebening cermin yang memantulkan sinar purnama dan bunga air yang berkilau lembut.',
    'lake',
    150,
    600,
    1,
    15,
    110,
    190,
    45,
    16,
    '[{"itemId":"water_flower","minQty":1,"maxQty":3,"weight":45},{"itemId":"moon_crystal","minQty":1,"maxQty":2,"weight":35},{"itemId":"memory_fragment","minQty":1,"maxQty":2,"weight":25}]'::jsonb,
    'mem_moonlit_reflection',
    'auri',
    0.25,
    2
  ),
  (
    'cloud_garden',
    'Cloud Garden',
    'Taman melayang di atas awan lembut tempat pelangi pagi tumbuh di antara kelopak putih.',
    'cloud',
    180,
    900,
    2,
    30,
    135,
    230,
    55,
    18,
    '[{"itemId":"water_flower","minQty":1,"maxQty":3,"weight":40},{"itemId":"forest_leaf","minQty":2,"maxQty":4,"weight":35},{"itemId":"star_dust","minQty":1,"maxQty":2,"weight":25},{"itemId":"memory_fragment","minQty":1,"maxQty":2,"weight":25}]'::jsonb,
    'mem_cloud_picnic',
    'momo',
    0.45,
    3
  ),
  (
    'starfall_valley',
    'Starfall Valley',
    'Lembah padang rumput malam tempat pecahan bintang jatuh menjadi debu cahaya yang hangat.',
    'starfall',
    220,
    1200,
    2,
    50,
    170,
    280,
    70,
    22,
    '[{"itemId":"star_dust","minQty":2,"maxQty":3,"weight":45},{"itemId":"moon_crystal","minQty":1,"maxQty":2,"weight":35},{"itemId":"memory_fragment","minQty":1,"maxQty":2,"weight":30}]'::jsonb,
    'mem_starfall_wish',
    'pipi',
    0.45,
    4
  ),
  (
    'forgotten_library',
    'Forgotten Library',
    'Perpustakaan tua berjendela kaca patri tempat buku-buku dongeng menyimpan kenangan dunia.',
    'library',
    280,
    1500,
    3,
    80,
    220,
    360,
    90,
    26,
    '[{"itemId":"memory_fragment","minQty":2,"maxQty":3,"weight":50},{"itemId":"ancient_seed","minQty":1,"maxQty":3,"weight":35},{"itemId":"star_dust","minQty":1,"maxQty":2,"weight":30},{"itemId":"moon_crystal","minQty":1,"maxQty":2,"weight":25}]'::jsonb,
    'mem_library_echo',
    'nox',
    0.45,
    5
  )
ON CONFLICT (id) DO NOTHING;

-- 3. Material & Item Awal
INSERT INTO echo_items (id, name, description, category, rarity, icon_key, affection_bonus, xp_bonus, sell_coins, is_giftable, sort_order)
VALUES
  ('forest_leaf', 'Forest Leaf', 'Daun hijau beraroma embun pagi dari Whispering Forest.', 'material', 'Common', 'forest_leaf', 5, 6, 12, FALSE, 1),
  ('glow_mushroom', 'Glow Mushroom', 'Jamur mungil berpendar lembut yang disukai para Echo.', 'material', 'Uncommon', 'glow_mushroom', 8, 8, 20, TRUE, 2),
  ('ancient_seed', 'Ancient Seed', 'Biji kuno hangat yang bergetar saat mendengar nyanyian alam.', 'material', 'Uncommon', 'ancient_seed', 7, 9, 22, FALSE, 3),
  ('water_flower', 'Water Flower', 'Bunga bening yang mekar di permukaan danau berembun.', 'material', 'Rare', 'water_flower', 12, 12, 30, TRUE, 4),
  ('moon_crystal', 'Moon Crystal', 'Kristal bulan keperakan yang memancarkan ketenangan.', 'material', 'Rare', 'moon_crystal', 14, 15, 40, TRUE, 5),
  ('star_dust', 'Star Dust', 'Serbuk cahaya keemasan sisa hujan meteor di Starfall Valley.', 'material', 'Epic', 'star_dust', 16, 18, 50, FALSE, 6),
  ('memory_fragment', 'Memory Fragment', 'Serpihan kaca hangat yang merekam momen tak terlupakan.', 'material', 'Epic', 'memory_fragment', 10, 20, 60, FALSE, 7),
  ('basic_gift_box', 'Basic Gift Box', 'Kotak pita pastel berisi kejutan kecil untuk membuat Echo tersenyum.', 'gift', 'Uncommon', 'basic_gift_box', 20, 18, 45, TRUE, 8),
  ('crafted_memory_postcard', 'Memory Postcard', 'Kartu pos kenangan buatan tangan dengan cap daun dan cahaya lembut.', 'crafted', 'Rare', 'memory_postcard', 28, 25, 75, TRUE, 9)
ON CONFLICT (id) DO NOTHING;

-- 4. Resep Crafting
INSERT INTO echo_crafting_recipes (id, name, description, result_type, result_id, result_quantity, min_level, ingredients, sort_order)
VALUES
  (
    'craft_forest_decor',
    'Forest Decoration',
    'Rangkai daun hutan dan biji kuno menjadi hiasan sudut taman alami di habitatmu.',
    'cosmetic',
    'crafted_forest_arch',
    1,
    1,
    '[{"itemId":"forest_leaf","quantity":5},{"itemId":"ancient_seed","quantity":2}]'::jsonb,
    1
  ),
  (
    'craft_moon_lamp',
    'Moon Lamp',
    'Padukan kristal bulan dan debu bintang menjadi lentera malam yang menenangkan habitat.',
    'cosmetic',
    'crafted_moon_lamp',
    1,
    1,
    '[{"itemId":"moon_crystal","quantity":3},{"itemId":"star_dust","quantity":2}]'::jsonb,
    2
  ),
  (
    'craft_memory_postcard',
    'Memory Postcard',
    'Gabungkan serpihan kenangan dan daun hutan menjadi kartu pos hangat sebagai hadiah untuk Echo.',
    'item',
    'crafted_memory_postcard',
    1,
    1,
    '[{"itemId":"memory_fragment","quantity":2},{"itemId":"forest_leaf","quantity":3}]'::jsonb,
    3
  ),
  (
    'craft_gift_box',
    'Handcrafted Gift Box',
    'Kotak hadiah kecil dari jamur bercahaya dan bunga air untuk menambah kehangatan persahabatan.',
    'item',
    'basic_gift_box',
    1,
    1,
    '[{"itemId":"glow_mushroom","quantity":2},{"itemId":"water_flower","quantity":1}]'::jsonb,
    4
  )
ON CONFLICT (id) DO NOTHING;

-- 5. Template Memory Moments (Event-driven)
INSERT INTO echo_memory_templates (id, title, description, category, rarity, trigger_type, trigger_ref, related_location_id, art_key, is_seasonal, sort_order)
VALUES
  (
    'mem_first_meeting',
    'The First Meeting',
    'Di tengah cahaya pagi yang tenang, sepasang mata kecil menatapmu penuh rasa ingin tahu. Dari sinilah kisah kalian berdua dimulai.',
    'Milestone',
    'Rare',
    'onboarding',
    'onboarding',
    NULL,
    'first_meeting',
    FALSE,
    1
  ),
  (
    'mem_walk_forest',
    'A Walk in the Forest',
    'Angin sepoi menggerakkan daun-daun tua di Whispering Forest, dan Echomu berhenti sejenak hanya untuk mendengarkan gema langkah kalian.',
    'Adventure',
    'Common',
    'exploration_location',
    'whispering_forest',
    'whispering_forest',
    'forest_walk',
    FALSE,
    2
  ),
  (
    'mem_moonlit_reflection',
    'The Moonlit Reflection',
    'Di tepi Moonlit Lake, kalian melihat pantulan bulan menari lembut di permukaan air yang tenang.',
    'Adventure',
    'Uncommon',
    'exploration_location',
    'moonlit_lake',
    'moonlit_lake',
    'moonlit_lake',
    FALSE,
    3
  ),
  (
    'mem_cloud_picnic',
    'Afternoon Above the Clouds',
    'Kabut lembut Cloud Garden berubah menjadi permadani putih tempat Echomu tertawa riang mengejar gelembung embun.',
    'Adventure',
    'Rare',
    'exploration_location',
    'cloud_garden',
    'cloud_garden',
    'cloud_garden',
    FALSE,
    4
  ),
  (
    'mem_starfall_wish',
    'Wishes Under Falling Stars',
    'Satu bintang melintas cepat di langit Starfall Valley, dan Echomu menutup mata sejenak untuk menyimpan harapan baik bagi kalian.',
    'Adventure',
    'Epic',
    'exploration_location',
    'starfall_valley',
    'starfall_valley',
    'starfall_valley',
    FALSE,
    5
  ),
  (
    'mem_library_echo',
    'Pages of Forgotten Lore',
    'Di sudut sunyi Forgotten Library, sebuah buku tua terbuka sendiri dan memancarkan kilau kenangan masa lampau.',
    'Discovery',
    'Epic',
    'exploration_location',
    'forgotten_library',
    'forgotten_library',
    'forgotten_library',
    FALSE,
    6
  ),
  (
    'mem_mysterious_discovery',
    'A Mysterious Discovery',
    'Tanganmu merangkai bahan-bahan ajaib dari alam menjadi sesuatu yang hangat dan penuh arti bagi dunia kecil Echo.',
    'Discovery',
    'Rare',
    'crafting',
    'first_craft',
    NULL,
    'mysterious_discovery',
    FALSE,
    7
  ),
  (
    'mem_new_friend',
    'A New Friend',
    'Di balik semak cahaya dan bisikan angin, seekor Echo baru melangkah mendekat dan ikut bergabung dalam perjalananmu.',
    'Friendship',
    'Epic',
    'species_discovery',
    'species_discovery',
    NULL,
    'new_friend',
    FALSE,
    8
  ),
  (
    'mem_first_milestone',
    'The First Milestone',
    'Kepercayaan tidak tumbuh dalam sekejap—hari ini ikatan kalian terasa semakin hangat dan akrab.',
    'Milestone',
    'Rare',
    'milestone',
    'first_friend',
    NULL,
    'first_milestone',
    FALSE,
    9
  ),
  (
    'mem_quiet_afternoon',
    'A Quiet Afternoon Together',
    'Tidak perlu ke mana-mana hari ini. Cukup duduk santai, mengobrol ringan, dan membiarkan waktu berjalan perlahan.',
    'Friendship',
    'Uncommon',
    'interaction',
    'talk_or_play',
    NULL,
    'quiet_afternoon',
    FALSE,
    10
  ),
  (
    'mem_winter_lanterns',
    'Lanterns of December',
    'Lampion hangat bermekaran di taman kecil Echo, merayakan momen spesial akhir tahun penuh kehangatan.',
    'Seasonal',
    'Legendary',
    'seasonal',
    'winter_lanterns',
    NULL,
    'winter_lanterns',
    TRUE,
    11
  )
ON CONFLICT (id) DO NOTHING;

-- 6. Habitat Awal
INSERT INTO echo_habitats (id, name, description, theme_key, is_default, sort_order)
VALUES
  ('cozy_garden', 'Cozy Garden', 'Taman kecil berumput lembut dengan cahaya sore hangat dan bunga liar.', 'cozy_garden', TRUE, 1),
  ('moonlight_sanctuary', 'Moonlight Sanctuary', 'Teras malam bertabur bintang dengan kolam bulan yang tenang.', 'moonlight_sanctuary', FALSE, 2)
ON CONFLICT (id) DO NOTHING;

-- 7. Katalog Toko Kosmetik & Pengalaman ECHO (6 Kategori Lengkap)
INSERT INTO echo_shop_items (id, name, description, category, sub_slot, currency, price, rarity, preview_key, metadata, is_featured, sort_order)
VALUES
  -- Outfits
  ('outfit_meadow_scarf', 'Meadow Ribbon Scarf', 'Syal pita rajut lembut berwarna pastel untuk menemani jalan santai.', 'outfits', 'outfit', 'coins', 180, 'Common', 'scarf', '{"color":"#FDBA9A"}'::jsonb, FALSE, 1),
  ('outfit_starry_cape', 'Starry Outfit', 'Jubah bintang berkilau lembut yang memantulkan cahaya galaksi.', 'outfits', 'outfit', 'diamonds', 25, 'Epic', 'starry_cape', '{"color":"#A78BFA"}'::jsonb, TRUE, 2),
  -- Accessories
  ('acc_sprout_clip', 'Little Sprout Clip', 'Jepit daun pucuk mungil yang bergoyang riang saat Echo melompat.', 'accessories', 'accessory', 'coins', 140, 'Common', 'sprout', '{"color":"#86C9A3"}'::jsonb, FALSE, 3),
  ('acc_moon_crown', 'Crescent Halo', 'Lingkar bulan sabit keemasan yang mengambang manis di atas kepala Echo.', 'accessories', 'accessory', 'diamonds', 20, 'Rare', 'moon_halo', '{"color":"#FDE68A"}'::jsonb, FALSE, 4),
  -- Habitat Decorations (Coins, Crafted, & Diamonds)
  ('dec_simple_flower', 'Simple Flower', 'Rumpun bunga aster pastel yang memperindah sisi taman Echo.', 'habitat_decorations', 'plant', 'coins', 100, 'Common', 'simple_flower', '{}'::jsonb, FALSE, 5),
  ('dec_wooden_chair', 'Wooden Chair', 'Bangku kayu hangat tempat Echo beristirahat sambil menikmati sore.', 'habitat_decorations', 'furniture', 'coins', 150, 'Common', 'wooden_chair', '{}'::jsonb, FALSE, 6),
  ('dec_garden_lamp', 'Garden Lamp', 'Lampu taman tembaga yang menyebarkan cahaya keemasan lembut.', 'habitat_decorations', 'lighting', 'coins', 250, 'Uncommon', 'garden_lamp', '{}'::jsonb, FALSE, 7),
  ('dec_moonlight_habitat', 'Moonlight Habitat', 'Ubah seluruh habitatmu menjadi Moonlight Sanctuary yang syahdu.', 'habitat_decorations', 'habitat', 'diamonds', 50, 'Legendary', 'moonlight_habitat', '{"habitatId":"moonlight_sanctuary"}'::jsonb, TRUE, 8),
  ('dec_firefly_breeze', 'Firefly Weather', 'Hadirkan kunang-kunang hangat yang menari pelan di udara taman.', 'habitat_decorations', 'weather', 'diamonds', 20, 'Rare', 'fireflies', '{}'::jsonb, FALSE, 9),
  ('crafted_forest_arch', 'Forest Decoration', 'Lengkungan ranting dan daun hutan hasil crafting sendiri.', 'habitat_decorations', 'decoration', 'coins', 220, 'Uncommon', 'forest_decor', '{"craftOnly":false}'::jsonb, FALSE, 10),
  ('crafted_moon_lamp', 'Moon Lamp', 'Lentera kristal bulan berkilau lembut hasil crafting.', 'habitat_decorations', 'lighting', 'diamonds', 18, 'Rare', 'moon_lamp', '{}'::jsonb, FALSE, 11),
  -- Memory Themes
  ('theme_lavender_diary', 'Lavender Scrapbook Theme', 'Tema buku harian bernuansa lavender lembut dengan corak kertas klasik.', 'memory_themes', 'memory_theme', 'coins', 200, 'Uncommon', 'lavender_theme', '{}'::jsonb, FALSE, 12),
  ('theme_golden_frame', 'Golden Memory Frame', 'Bingkai scrapbook beraksen emas hangat untuk seluruh Memory Moment.', 'memory_themes', 'memory_frame', 'diamonds', 20, 'Epic', 'golden_frame', '{}'::jsonb, TRUE, 13),
  -- Special Animations
  ('anim_starlight_twirl', 'Special Echo Animation', 'Animasi putaran cahaya bintang eksklusif setiap kali Echo disapa.', 'special_animations', 'animation', 'diamonds', 30, 'Epic', 'starlight_twirl', '{}'::jsonb, FALSE, 14),
  -- Premium Experiences
  ('exp_lantern_evening', 'Lantern Festival Evening', 'Pengalaman khusus menikmati malam lampion musim dingin bersama Echo dan membuka Memory Seasonal.', 'premium_experiences', 'experience', 'diamonds', 35, 'Legendary', 'lantern_evening', '{"unlockMemoryId":"mem_winter_lanterns"}'::jsonb, TRUE, 15),
  -- Basic Gift Box in Shop
  ('shop_gift_box', 'Basic Gift Box', 'Kotak hadiah manis berisi kejutan kecil untuk meningkatkan Affection Echo.', 'accessories', 'consumable', 'coins', 100, 'Common', 'basic_gift_box', '{"itemId":"basic_gift_box","quantity":1}'::jsonb, FALSE, 16)
ON CONFLICT (id) DO NOTHING;

-- 8. Hadiah Harian & Mingguan ECHO
INSERT INTO echo_daily_rewards (id, reward_scope, day_index, title, description, reward_type, reward_ref, quantity, sort_order)
VALUES
  ('daily_d1', 'daily', 1, 'Hari 1 · Salam Pagi', 'Hadiah sapaan harian untuk perjalananmu bersama Echo.', 'coins', NULL, 80, 1),
  ('daily_d2', 'daily', 2, 'Hari 2 · Daun Hutan', 'Bahan dasar untuk merangkai dekorasi dan kartu pos.', 'item', 'forest_leaf', 3, 2),
  ('daily_d3', 'daily', 3, 'Hari 3 · Bekal Eksplorasi', 'Tambahan Coins untuk perjalanan ke lokasi baru.', 'coins', NULL, 120, 3),
  ('daily_d4', 'daily', 4, 'Hari 4 · Kotak Hadiah', 'Hadiah manis untuk meningkatkan kehangatan Echo.', 'item', 'basic_gift_box', 1, 4),
  ('daily_d5', 'daily', 5, 'Hari 5 · Serpihan Kenangan', 'Memory Fragment langka untuk sesi crafting.', 'item', 'memory_fragment', 1, 5),
  ('daily_d6', 'daily', 6, 'Hari 6 · Dana Petualangan', 'Coins berlimpah untuk ekspedisi akhir pekan.', 'coins', NULL, 200, 6),
  ('daily_d7', 'daily', 7, 'Hari 7 · Kilau Permata', 'Bonus Diamonds mingguan bagi sahabat setia Echo.', 'diamonds', NULL, 5, 7),
  ('weekly_w1', 'weekly', 1, 'Pekan Ini · Bekal Petualang', 'Paket mingguan berisi 300 Coins untuk eksplorasi.', 'coins', NULL, 300, 8),
  ('weekly_w2', 'weekly', 2, 'Pekan Ini · Kolektor Bintang', 'Hadiah mingguan berisi 2 Star Dust dan 10 Diamonds.', 'diamonds', NULL, 10, 9)
ON CONFLICT (id) DO NOTHING;
