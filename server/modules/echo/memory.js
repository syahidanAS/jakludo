// Memori dan koleksi: unlock dari template, daftar, favorit.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const {
  assertEchoEnabled,
  getOrCreatePlayerSync,
  getOrCreateCustomizationSync,
  getUserCompanions,
  savePlayerRow
} = require('./player');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock } = require('./util');

async function unlockMemoryByTemplate({ userId, templateId, companionId = null, speciesId = null, locationId = null, metadata = {}, nowMs = Date.now() }) {
  const tpl = state.memoryTemplates.get(templateId);
  if (!tpl || !tpl.isActive) return null;

  const existing = Array.from(state.memories.values()).find(m => m.userId === userId && m.templateId === templateId);
  if (existing) return null; // Sudah pernah terbuka untuk user ini (persistent event memory)

  const mem = {
    id: `emem_${crypto.randomUUID()}`,
    userId,
    companionId,
    speciesId,
    templateId: tpl.id,
    locationId: locationId || tpl.relatedLocationId || null,
    title: tpl.title,
    description: tpl.description,
    category: tpl.category,
    rarity: tpl.rarity,
    artKey: tpl.artKey,
    isFavorite: false,
    metadata,
    createdAt: new Date(nowMs).toISOString()
  };
  state.memories.set(mem.id, mem);
  const player = getOrCreatePlayerSync(userId, nowMs);
  player.totalMemories = Array.from(state.memories.values()).filter(m => m.userId === userId).length;
  player.updatedAt = mem.createdAt;

  await execPg(
    `INSERT INTO echo_memories
       (id, user_id, companion_id, species_id, template_id, location_id, title, description, category, rarity, art_key, is_favorite, metadata, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (user_id, template_id) DO NOTHING`,
    [
      mem.id,
      mem.userId,
      mem.companionId,
      mem.speciesId,
      mem.templateId,
      mem.locationId,
      mem.title,
      mem.description,
      mem.category,
      mem.rarity,
      mem.artKey,
      false,
      JSON.stringify(mem.metadata || {}),
      mem.createdAt
    ]
  );
  await savePlayerRow(player);
  return mem;
}

// ==========================================
// 4. MEMORIES, COLLECTION, INVENTORY & CRAFTING
// ==========================================

function listMemories(userId, { category = 'all', sort = 'newest' } = {}) {
  assertEchoEnabled();
  getOrCreatePlayerSync(userId);
  const cleanCat = String(category || 'all').trim();
  const userMemories = Array.from(state.memories.values()).filter(m => m.userId === userId);
  const byTemplate = new Map(userMemories.filter(m => m.templateId).map(m => [m.templateId, m]));

  const templates = Array.from(state.memoryTemplates.values())
    .filter(t => t.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  let entries = templates.map(tpl => {
    const owned = byTemplate.get(tpl.id) || null;
    const loc = tpl.relatedLocationId ? state.locations.get(tpl.relatedLocationId) : null;
    return {
      id: owned ? owned.id : tpl.id,
      templateId: tpl.id,
      unlocked: Boolean(owned),
      title: owned ? owned.title : tpl.title,
      description: owned ? owned.description : 'Momen ini masih menanti untuk dialami bersama Echomu.',
      category: tpl.category,
      rarity: tpl.rarity,
      artKey: tpl.artKey,
      customImageUrl: tpl.customImageUrl || '',
      isSeasonal: tpl.isSeasonal,
      isFavorite: owned ? Boolean(owned.isFavorite) : false,
      locationName: loc?.name || null,
      speciesName: owned?.speciesId ? state.species.get(owned.speciesId)?.name || null : null,
      createdAt: owned ? owned.createdAt : null,
      metadata: owned ? owned.metadata : {}
    };
  });

  if (cleanCat && cleanCat !== 'all') {
    entries = entries.filter(e => e.category.toLowerCase() === cleanCat.toLowerCase());
  }

  entries.sort((a, b) => {
    if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
    if (!a.unlocked && !b.unlocked) return 0;
    return sort === 'oldest'
      ? a.createdAt.localeCompare(b.createdAt)
      : b.createdAt.localeCompare(a.createdAt);
  });

  return {
    memories: entries,
    unlockedCount: userMemories.length,
    totalCount: templates.length,
    completionPct: templates.length > 0 ? Math.round((userMemories.length / templates.length) * 100) : 0,
    customization: getOrCreateCustomizationSync(userId)
  };
}

function getMemoryDetail(userId, memoryId) {
  assertEchoEnabled();
  const mem = state.memories.get(memoryId);
  if (!mem) throw makeError(404, 'Memory Moment tidak ditemukan.');
  if (mem.userId !== userId) throw makeError(403, 'Akses ditolak: Memory ini bukan milik akunmu.');

  const tpl = mem.templateId ? state.memoryTemplates.get(mem.templateId) : null;
  const loc = mem.locationId ? state.locations.get(mem.locationId) : null;
  const sp = mem.speciesId ? state.species.get(mem.speciesId) : null;

  return {
    ...mem,
    customImageUrl: tpl?.customImageUrl || '',
    locationName: loc?.name || null,
    speciesName: sp?.name || null
  };
}

async function toggleFavoriteMemory(userId, memoryId) {
  assertEchoEnabled();
  return withUserLock(userId, async () => {
    const mem = state.memories.get(memoryId);
    if (!mem) throw makeError(404, 'Memory Moment tidak ditemukan.');
    if (mem.userId !== userId) throw makeError(403, 'Akses ditolak: Memory ini bukan milik akunmu.');
    mem.isFavorite = !mem.isFavorite;
    await execPg('UPDATE echo_memories SET is_favorite = $1 WHERE id = $2 AND user_id = $3', [
      mem.isFavorite,
      mem.id,
      userId
    ]);
    persistLocalFallback();
    return mem;
  });
}

function getCollection(userId) {
  assertEchoEnabled();
  const owned = getUserCompanions(userId);
  const ownedBySpecies = new Map(owned.map(c => [c.speciesId, c]));

  const species = Array.from(state.species.values())
    .filter(s => s.isActive && !s.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(sp => {
      const comp = ownedBySpecies.get(sp.id) || null;
      const loc = sp.discoveryLocationId ? state.locations.get(sp.discoveryLocationId) : null;
      return {
        ...sp,
        discovered: Boolean(comp),
        isPrimary: Boolean(comp?.isPrimary),
        companion: comp ? { id: comp.id, name: comp.name, level: comp.level, discoveredAt: comp.discoveredAt, discoverySource: comp.discoverySource } : null,
        discoveryLocationName: loc?.name || 'Onboarding'
      };
    });

  return {
    species,
    discoveredCount: species.filter(s => s.discovered).length,
    totalCount: species.length
  };
}


module.exports = {
  unlockMemoryByTemplate,
  listMemories,
  getMemoryDetail,
  toggleFavoriteMemory,
  getCollection
};
