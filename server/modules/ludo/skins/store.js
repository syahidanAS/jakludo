// Skin bidak Ludo: katalog, kepemilikan (permanen dan trial), skin yang dipasang, pembelian, dan admin skin.
// Dipindah dari modules/economy/store.js supaya economy tidak mengenal Ludo. Diamonds dipotong lewat economy
// (satu transaksi DB dengan tulisan kepemilikan), sedangkan status pertandingan dan sinkron ke room
// dipanggil langsung dari store Ludo.
'use strict';

const crypto = require('crypto');
const economy = require('../../economy/store');
const coreDb = require('../../../core/db');
const usersApi = require('../../users');
const ludoStore = require('../store');
const skinSkills = require('../skinSkills');

const ALLOWED_RARITIES = ['Common', 'Rare', 'Epic', 'Legendary'];

const DEFAULT_LUDO_SKINS = [
  {
    id: 'classic_gold',
    name: 'Classic Gold',
    description: 'Bidak emas klasik berlapis kilau mewah untuk gaya juara sejati.',
    priceDiamonds: 10,
    rarity: 'Common',
    assetKey: 'classic_gold',
    skills: skinSkills.defaultSkillsForAsset('classic_gold'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#f59e0b',
    isActive: true,
    sortOrder: 1
  },
  {
    id: 'ruby_crystal',
    name: 'Ruby Crystal',
    description: 'Kristal delima merah menyala dengan potongan faset permata elegan.',
    priceDiamonds: 15,
    rarity: 'Common',
    assetKey: 'ruby_crystal',
    skills: skinSkills.defaultSkillsForAsset('ruby_crystal'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#ef4444',
    isActive: true,
    sortOrder: 2
  },
  {
    id: 'ocean_blue',
    name: 'Ocean Blue',
    description: 'Bidak biru samudra dengan inti mutiara laut yang tenang dan berkelas.',
    priceDiamonds: 20,
    rarity: 'Rare',
    assetKey: 'ocean_blue',
    skills: skinSkills.defaultSkillsForAsset('ocean_blue'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#0ea5e9',
    isActive: true,
    sortOrder: 3
  },
  {
    id: 'emerald_green',
    name: 'Emerald Green',
    description: 'Zamrud hijau berkilau dengan aura hutan mistis yang tajam di papan.',
    priceDiamonds: 25,
    rarity: 'Rare',
    assetKey: 'emerald_green',
    skills: skinSkills.defaultSkillsForAsset('emerald_green'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#10b981',
    isActive: true,
    sortOrder: 4
  },
  {
    id: 'galaxy_purple',
    name: 'Galaxy Purple',
    description: 'Bidak nebula ungu kosmik bertabur bintang untuk penakluk arena.',
    priceDiamonds: 30,
    rarity: 'Epic',
    assetKey: 'galaxy_purple',
    skills: skinSkills.defaultSkillsForAsset('galaxy_purple'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#8b5cf6',
    isActive: true,
    sortOrder: 5
  },
  {
    id: 'fire_phoenix',
    name: 'Fire Phoenix',
    description: 'Sayap api phoenix membara yang memancarkan semangat pantang menyerah.',
    priceDiamonds: 40,
    rarity: 'Epic',
    assetKey: 'fire_phoenix',
    skills: skinSkills.defaultSkillsForAsset('fire_phoenix'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#f97316',
    isActive: true,
    sortOrder: 6
  },
  {
    id: 'legendary_diamond',
    name: 'Legendary Diamond',
    description: 'Bidak berlian legendaris berlapis mahkota kristal tertinggi di PlayGo.',
    priceDiamonds: 50,
    rarity: 'Legendary',
    assetKey: 'legendary_diamond',
    skills: skinSkills.defaultSkillsForAsset('legendary_diamond'),
    previewUrl: '',
    imageUrl: '',
    accentColor: '#38bdf8',
    isActive: true,
    sortOrder: 7
  }
];

// Katalog dan kepemilikan skin di memori. Kunci file state lokal dan kolom PostgreSQL tetap sama seperti sebelumnya.
const state = {
  skins: new Map(),               // id -> skin
  ownedSkins: new Map(),          // userId -> Map<skinId, { skinId, purchaseTxId, pricePaidDiamonds, purchasedAt, expiresAt, grantSource }>
  equippedSkins: new Map()        // userId -> skinId | null
};

function makeError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

// Data skill skin dari penyimpanan. Belum ada (JSON lokal lama / kolom belum dimigrasi) -> pemetaan bawaan template.
function skinSkillsFromStorage(raw, assetKey) {
  return raw === undefined || raw === null ? skinSkills.defaultSkillsForAsset(assetKey) : skinSkills.normalizeSkillList(raw);
}

function isOwnedSkinActive(record, nowMs = Date.now()) {
  if (!record) return false;
  if (!record.expiresAt) return true;
  const expMs = Date.parse(record.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

function getUserSkinRecordSync(userId, skinId, nowMs = Date.now()) {
  if (!userId || !skinId) return null;
  const owned = state.ownedSkins.get(userId);
  if (!owned) return null;
  const rec = owned.get(skinId);
  if (!isOwnedSkinActive(rec, nowMs)) return null;
  return rec;
}

function getOwnedSkinIdsSync(userId, nowMs = Date.now()) {
  if (!userId) return [];
  const owned = state.ownedSkins.get(userId);
  if (!owned) return [];
  const ids = [];
  for (const [skinId, rec] of owned.entries()) {
    if (isOwnedSkinActive(rec, nowMs)) ids.push(skinId);
  }
  return ids;
}

function getEquippedSkinSync(userId, nowMs = Date.now()) {
  if (!userId) return null;
  const skinId = state.equippedSkins.get(userId) || null;
  if (!skinId) return null;
  const owned = state.ownedSkins.get(userId);
  if (!owned || !isOwnedSkinActive(owned.get(skinId), nowMs)) return null;
  const skin = state.skins.get(skinId);
  if (!skin) return null;
  return {
    id: skin.id,
    name: skin.name,
    rarity: skin.rarity,
    assetKey: skin.assetKey,
    accentColor: skin.accentColor,
    skills: skin.skills || []
  };
}

function getValidatedEquippedSkin(userId) {
  return getEquippedSkinSync(userId);
}

function listLudoSkins({ userId = null, includeInactive = false, nowMs = Date.now() } = {}) {
  const ownedMap = userId ? state.ownedSkins.get(userId) : null;
  const rawEquippedId = userId ? state.equippedSkins.get(userId) || null : null;
  const equippedActive = rawEquippedId && ownedMap ? isOwnedSkinActive(ownedMap.get(rawEquippedId), nowMs) : false;
  const equippedId = equippedActive ? rawEquippedId : null;

  return Array.from(state.skins.values())
    .filter(s => includeInactive || s.isActive)
    .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder) || Number(a.priceDiamonds) - Number(b.priceDiamonds))
    .map(s => {
      const rawInfo = ownedMap ? ownedMap.get(s.id) : null;
      const ownedInfo = isOwnedSkinActive(rawInfo, nowMs) ? rawInfo : null;
      return {
        ...s,
        skillDetails: skinSkills.describeSkills(s.skills),
        owned: Boolean(ownedInfo),
        equipped: Boolean(ownedInfo && equippedId === s.id),
        purchasedAt: ownedInfo ? ownedInfo.purchasedAt : null,
        expiresAt: ownedInfo ? ownedInfo.expiresAt || null : null,
        isTemporary: Boolean(ownedInfo && ownedInfo.expiresAt),
        grantSource: ownedInfo ? ownedInfo.grantSource || 'purchase' : null
      };
    });
}

function getUserSkinInventory(userId, nowMs = Date.now()) {
  const ownedMap = state.ownedSkins.get(userId) || new Map();
  const rawEquippedId = state.equippedSkins.get(userId) || null;
  const equippedId = rawEquippedId && isOwnedSkinActive(ownedMap.get(rawEquippedId), nowMs) ? rawEquippedId : null;
  const items = [];
  for (const [skinId, info] of ownedMap.entries()) {
    if (!isOwnedSkinActive(info, nowMs)) continue;
    const skin = state.skins.get(skinId);
    if (!skin) continue;
    items.push({
      ...skin,
      owned: true,
      equipped: equippedId === skinId,
      purchasedAt: info.purchasedAt,
      pricePaidDiamonds: info.pricePaidDiamonds,
      expiresAt: info.expiresAt || null,
      isTemporary: Boolean(info.expiresAt),
      grantSource: info.grantSource || 'purchase'
    });
  }
  items.sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
  return {
    equippedSkinId: equippedId,
    equippedSkin: getEquippedSkinSync(userId, nowMs),
    skins: items
  };
}

// Game store belum di-init pada sebagian unit test (io belum ada), jadi sinkronisasi ke room dilewati saat itu.
function syncEquippedSkinToActiveRooms(userId) {
  try {
    ludoStore.syncPlayerSkin(userId, getEquippedSkinSync(userId));
  } catch {
    // Abaikan jika game store belum di-init pada unit test tertentu
  }
}

function isUserInActiveLudoMatch(userId) {
  return ludoStore.isUserInActiveMatch(userId);
}

async function purchaseLudoSkin({ userId, skinId, idempotencyKey = null }) {
  const user = usersApi.findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const skin = state.skins.get(skinId);
  if (!skin || !skin.isActive) {
    throw makeError(404, 'Skin Ludo tidak ditemukan atau sedang tidak dijual.');
  }

  const cleanKey = idempotencyKey ? `skin:${userId}:${skinId}:${String(idempotencyKey).slice(0, 80)}` : null;

  return economy.withUserLock(userId, async () => {
    const replayTx = cleanKey ? economy.findTransactionByIdempotencyKey(cleanKey) : null;
    if (replayTx) {
      return {
        success: true,
        idempotentReplay: true,
        skin,
        transaction: replayTx,
        wallet: economy.formatWalletResponse(userId),
        inventory: getUserSkinInventory(userId),
        user: usersApi.sanitizeUser(usersApi.findUserById(userId))
      };
    }

    if (!state.ownedSkins.has(userId)) state.ownedSkins.set(userId, new Map());
    const ownedMap = state.ownedSkins.get(userId);
    const existingOwned = ownedMap.get(skinId);
    if (existingOwned && !existingOwned.expiresAt) {
      throw makeError(409, `Kamu sudah memiliki skin ${skin.name}.`);
    }

    const wallet = economy.ensureWalletRecord(userId);
    const price = Number(skin.priceDiamonds);
    const prevDiamonds = Number(wallet.balance || 0);
    if (prevDiamonds < price) {
      throw makeError(
        400,
        `Diamonds tidak mencukupi. Dibutuhkan ${price} Diamonds untuk membeli ${skin.name} (saldo kamu: ${prevDiamonds} Diamonds).`
      );
    }

    const now = new Date().toISOString();
    const tx = await economy.spendDiamondsInTransaction({
      userId,
      amount: price,
      txType: 'SKIN_PURCHASE',
      referenceId: skin.id,
      idempotencyKey: cleanKey,
      description: `Membeli Skin Bidak Ludo: ${skin.name} (${skin.rarity})`,
      metadata: {
        skinId: skin.id,
        skinName: skin.name,
        rarity: skin.rarity,
        priceDiamonds: price
      },
      createdAt: now,
      // Cek ulang kepemilikan di dalam transaksi DB, lalu tulis kepemilikan bersama pemotongan saldo
      precheck: async client => {
        const ownCheck = await client.query(
          'SELECT expires_at FROM user_ludo_skins WHERE user_id = $1 AND skin_id = $2',
          [userId, skinId]
        );
        if (ownCheck.rows && ownCheck.rows.length > 0 && !ownCheck.rows[0].expires_at) {
          throw makeError(409, `Kamu sudah memiliki skin ${skin.name}.`);
        }
      },
      inTransaction: async (client, txRecord) => {
        await client.query(
          `INSERT INTO user_ludo_skins (user_id, skin_id, purchase_tx_id, price_paid_diamonds, purchased_at, expires_at, grant_source)
           VALUES ($1, $2, $3, $4, $5, NULL, 'purchase')
           ON CONFLICT (user_id, skin_id) DO UPDATE SET
             purchase_tx_id = EXCLUDED.purchase_tx_id,
             price_paid_diamonds = EXCLUDED.price_paid_diamonds,
             purchased_at = EXCLUDED.purchased_at,
             expires_at = NULL,
             grant_source = 'purchase'`,
          [userId, skin.id, txRecord.id, price, now]
        );
      },
      afterCommit: tx => {
        ownedMap.set(skin.id, {
          skinId: skin.id,
          purchaseTxId: tx.id,
          pricePaidDiamonds: price,
          purchasedAt: now,
          expiresAt: null,
          grantSource: 'purchase'
        });
      }
    });

    return {
      success: true,
      idempotentReplay: false,
      skin: { ...skin, owned: true, equipped: state.equippedSkins.get(userId) === skin.id },
      transaction: tx,
      wallet: economy.formatWalletResponse(userId),
      inventory: getUserSkinInventory(userId),
      user: usersApi.sanitizeUser(usersApi.findUserById(userId))
    };
  });
}

async function equipLudoSkin({ userId, skinId = null }) {
  const user = usersApi.findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const targetId = !skinId || skinId === 'default' || skinId === 'none' ? null : String(skinId);

  return economy.withUserLock(userId, async () => {
    if (isUserInActiveLudoMatch(userId)) {
      throw makeError(
        409,
        'Skin bidak tidak dapat diganti saat pertandingan JakLudo sedang berlangsung. Selesaikan permainan terlebih dahulu.'
      );
    }
    if (targetId !== null) {
      const owned = state.ownedSkins.get(userId);
      const rec = owned ? owned.get(targetId) : null;
      if (!isOwnedSkinActive(rec)) {
        throw makeError(403, 'Kamu belum memiliki skin ini atau masa trial-nya telah berakhir.');
      }
      if (!state.skins.has(targetId)) {
        throw makeError(404, 'Data skin tidak ditemukan.');
      }
    }

    const pool = coreDb.getPool();
    const now = new Date().toISOString();
    if (pool) {
      await pool.query(
        `INSERT INTO user_ludo_equipped_skins (user_id, skin_id, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET skin_id = EXCLUDED.skin_id, updated_at = EXCLUDED.updated_at`,
        [userId, targetId, now]
      );
    }

    state.equippedSkins.set(userId, targetId);
    economy.persistLocalFallback();
    syncEquippedSkinToActiveRooms(userId);

    return {
      success: true,
      equippedSkinId: targetId,
      equippedSkin: getEquippedSkinSync(userId),
      inventory: getUserSkinInventory(userId),
      user: usersApi.sanitizeUser(usersApi.findUserById(userId))
    };
  });
}

async function upsertLudoSkin(input) {
  const rawId = String(input.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  const id = rawId || `skin_${crypto.randomBytes(4).toString('hex')}`;
  const existing = state.skins.get(id);

  const name = String(input.name ?? existing?.name ?? '').trim().slice(0, 60);
  const description = String(input.description ?? existing?.description ?? '').trim().slice(0, 280);
  const priceDiamonds = Number(input.priceDiamonds ?? existing?.priceDiamonds);
  const rarity = String(input.rarity ?? existing?.rarity ?? 'Common').trim();
  const assetKey = String(input.assetKey ?? existing?.assetKey ?? id).trim().slice(0, 60) || id;
  const skills = skinSkills.normalizeSkillList(input.skills ?? existing?.skills ?? skinSkills.defaultSkillsForAsset(assetKey));
  const previewUrl = String(input.previewUrl ?? existing?.previewUrl ?? '').trim().slice(0, 300);
  const imageUrl = String(input.imageUrl ?? existing?.imageUrl ?? '').trim().slice(0, 300);
  const accentColor = String(input.accentColor ?? existing?.accentColor ?? '#fbbf24').trim().slice(0, 24);
  const sortOrder = Number(input.sortOrder ?? existing?.sortOrder ?? 10);
  const isActive = input.isActive === undefined ? (existing ? existing.isActive : true) : Boolean(input.isActive);

  if (!name) throw makeError(400, 'Nama skin wajib diisi.');
  if (!Number.isInteger(priceDiamonds) || priceDiamonds < 10 || priceDiamonds > 50) {
    throw makeError(400, 'Harga skin harus antara 10 hingga 50 Diamonds.');
  }
  if (!ALLOWED_RARITIES.includes(rarity)) {
    throw makeError(400, `Rarity harus salah satu dari: ${ALLOWED_RARITIES.join(', ')}`);
  }

  const now = new Date().toISOString();
  const record = {
    id,
    name,
    description,
    priceDiamonds,
    rarity,
    assetKey,
    skills,
    previewUrl,
    imageUrl,
    accentColor,
    isActive,
    sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 10,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  const pool = coreDb.getPool();
  if (pool) {
    await pool.query(
      `INSERT INTO ludo_skins (id, name, description, price_diamonds, rarity, asset_key, preview_url, image_url, accent_color, is_active, sort_order, created_at, updated_at, skills)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         price_diamonds = EXCLUDED.price_diamonds,
         rarity = EXCLUDED.rarity,
         asset_key = EXCLUDED.asset_key,
         preview_url = EXCLUDED.preview_url,
         image_url = EXCLUDED.image_url,
         accent_color = EXCLUDED.accent_color,
         is_active = EXCLUDED.is_active,
         sort_order = EXCLUDED.sort_order,
         updated_at = EXCLUDED.updated_at,
         skills = EXCLUDED.skills`,
      [
        record.id,
        record.name,
        record.description,
        record.priceDiamonds,
        record.rarity,
        record.assetKey,
        record.previewUrl,
        record.imageUrl,
        record.accentColor,
        record.isActive,
        record.sortOrder,
        record.createdAt,
        record.updatedAt,
        JSON.stringify(record.skills)
      ]
    );
  }

  state.skins.set(id, record);
  economy.persistLocalFallback();
  return record;
}

async function grantLudoSkinEntitlement({
  userId,
  skinId,
  permanent = true,
  durationDays = 7,
  source = 'weekly_reward',
  referenceId = null,
  nowMs = Date.now()
}) {
  const user = usersApi.findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const skin = state.skins.get(skinId);
  if (!skin) throw makeError(404, 'Skin JakLudo tidak ditemukan.');

  return economy.withUserLock(userId, async () => {
    if (!state.ownedSkins.has(userId)) state.ownedSkins.set(userId, new Map());
    const ownedMap = state.ownedSkins.get(userId);
    const existing = ownedMap.get(skinId);

    // Jangan pernah menimpa kepemilikan permanen
    if (existing && !existing.expiresAt) {
      return {
        granted: false,
        alreadyOwned: true,
        alreadyPermanent: true,
        skin,
        expiresAt: null
      };
    }

    // Untuk trial sementara, jika masih aktif (trial atau permanen) dianggap sudah dimiliki
    if (!permanent && existing && isOwnedSkinActive(existing, nowMs)) {
      return {
        granted: false,
        alreadyOwned: true,
        alreadyPermanent: false,
        skin,
        expiresAt: existing.expiresAt || null
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const days = Math.max(1, Math.min(365, Math.trunc(Number(durationDays) || 7)));
    const expiresAt = permanent ? null : new Date(nowMs + days * 86400000).toISOString();
    const grantSource = String(source || 'weekly_reward').slice(0, 64);

    const pool = coreDb.getPool();
    if (pool) {
      await pool.query(
        `INSERT INTO user_ludo_skins (user_id, skin_id, purchase_tx_id, price_paid_diamonds, purchased_at, expires_at, grant_source)
         VALUES ($1, $2, $3, 0, $4, $5, $6)
         ON CONFLICT (user_id, skin_id) DO UPDATE SET
           purchase_tx_id = CASE WHEN user_ludo_skins.expires_at IS NULL THEN user_ludo_skins.purchase_tx_id ELSE EXCLUDED.purchase_tx_id END,
           purchased_at = CASE WHEN user_ludo_skins.expires_at IS NULL THEN user_ludo_skins.purchased_at ELSE EXCLUDED.purchased_at END,
           expires_at = CASE WHEN user_ludo_skins.expires_at IS NULL THEN NULL ELSE EXCLUDED.expires_at END,
           grant_source = CASE WHEN user_ludo_skins.expires_at IS NULL THEN user_ludo_skins.grant_source ELSE EXCLUDED.grant_source END`,
        [userId, skin.id, referenceId, nowIso, expiresAt, grantSource]
      );
    }

    ownedMap.set(skin.id, {
      skinId: skin.id,
      purchaseTxId: referenceId,
      pricePaidDiamonds: 0,
      purchasedAt: nowIso,
      expiresAt,
      grantSource
    });
    economy.persistLocalFallback();

    return {
      granted: true,
      alreadyOwned: false,
      alreadyPermanent: false,
      permanent: Boolean(permanent),
      expiresAt,
      skin
    };
  });
}

// Tambahan field di respons wallet ekonomi (equippedLudoSkin, ownedSkinCount), urutannya dijaga.
function walletFields(userId) {
  return {
    equippedLudoSkin: getEquippedSkinSync(userId),
    ownedSkinCount: getOwnedSkinIdsSync(userId).length
  };
}

// Tambahan di panel admin ekonomi: `summary` disisipkan di ringkasan, `top` di tingkat atas (urutan field dijaga).
function overviewFields() {
  return {
    summary: {
      activeSkinsCount: Array.from(state.skins.values()).filter(s => s.isActive).length
    },
    top: {
      skins: Array.from(state.skins.values()).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder)),
      skinSkillCatalog: skinSkills.skillCatalog()
    }
  };
}

// Potongan state skin untuk economy: seed katalog bawaan, muat/tulis file state lokal, dan hidrasi PostgreSQL.
// Kunci file state (skins, ownedSkins, equippedSkins) sama dengan format economy-state.json sebelumnya.
const economySlice = {
  seed() {
    for (const skin of DEFAULT_LUDO_SKINS) {
      if (!state.skins.has(skin.id)) {
        state.skins.set(skin.id, { ...skin, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      }
    }
  },

  reset() {
    state.skins.clear();
    state.ownedSkins.clear();
    state.equippedSkins.clear();
  },

  load(dump) {
    if (Array.isArray(dump.skins) && dump.skins.length > 0) {
      for (const s of dump.skins) state.skins.set(s.id, { ...s, skills: skinSkillsFromStorage(s.skills, s.assetKey || s.id) });
    }
    for (const [uid, list] of Object.entries(dump.ownedSkins || {})) {
      const m = new Map();
      for (const row of list || []) {
        m.set(row.skinId, {
          skinId: row.skinId,
          purchaseTxId: row.purchaseTxId || null,
          pricePaidDiamonds: Number(row.pricePaidDiamonds || 0),
          purchasedAt: row.purchasedAt || new Date().toISOString(),
          expiresAt: row.expiresAt || null,
          grantSource: row.grantSource || 'purchase'
        });
      }
      state.ownedSkins.set(uid, m);
    }
    for (const [uid, sid] of Object.entries(dump.equippedSkins || {})) {
      state.equippedSkins.set(uid, sid || null);
    }
  },

  dump() {
    return {
      skins: Array.from(state.skins.values()),
      ownedSkins: Object.fromEntries(
        Array.from(state.ownedSkins.entries()).map(([uid, m]) => [uid, Array.from(m.values())])
      ),
      equippedSkins: Object.fromEntries(state.equippedSkins.entries())
    };
  },

  purgeUser(userId) {
    state.ownedSkins.delete(userId);
    state.equippedSkins.delete(userId);
  },

  async hydrate(pool) {
    const skinRes = await pool.query('SELECT * FROM ludo_skins ORDER BY sort_order ASC, price_diamonds ASC');
    if (skinRes.rows && skinRes.rows.length > 0) {
      state.skins.clear();
      for (const r of skinRes.rows) {
        state.skins.set(r.id, {
          id: r.id,
          name: r.name,
          description: r.description || '',
          priceDiamonds: Number(r.price_diamonds),
          rarity: r.rarity,
          assetKey: r.asset_key || r.id,
          skills: skinSkillsFromStorage(r.skills, r.asset_key || r.id),
          previewUrl: r.preview_url || '',
          imageUrl: r.image_url || '',
          accentColor: r.accent_color || '#fbbf24',
          isActive: Boolean(r.is_active),
          sortOrder: Number(r.sort_order || 0),
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
          updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString()
        });
      }
    }

    const ownedRes = await pool.query('SELECT * FROM user_ludo_skins');
    state.ownedSkins.clear();
    for (const r of ownedRes.rows || []) {
      if (!state.ownedSkins.has(r.user_id)) state.ownedSkins.set(r.user_id, new Map());
      state.ownedSkins.get(r.user_id).set(r.skin_id, {
        skinId: r.skin_id,
        purchaseTxId: r.purchase_tx_id || null,
        pricePaidDiamonds: Number(r.price_paid_diamonds || 0),
        purchasedAt: r.purchased_at ? new Date(r.purchased_at).toISOString() : new Date().toISOString(),
        expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
        grantSource: r.grant_source || 'purchase'
      });
    }

    const eqRes = await pool.query('SELECT * FROM user_ludo_equipped_skins');
    state.equippedSkins.clear();
    for (const r of eqRes.rows || []) {
      state.equippedSkins.set(r.user_id, r.skin_id || null);
    }
  }
};

// Pendaftaran ke economy saat modul dimuat: state skin ikut disimpan, dan field wallet/admin ikut ditampilkan.
economy.registerEconomySlice(economySlice);
economy.setWalletExtension(walletFields);
economy.setOverviewExtension(overviewFields);

module.exports = {
  listLudoSkins,
  getUserSkinInventory,
  getUserSkinRecordSync,
  getOwnedSkinIdsSync,
  getEquippedSkinSync,
  getValidatedEquippedSkin,
  isOwnedSkinActive,
  isUserInActiveLudoMatch,
  purchaseLudoSkin,
  equipLudoSkin,
  upsertLudoSkin,
  grantLudoSkinEntitlement,
  walletFields,
  overviewFields,
  economySlice
};
