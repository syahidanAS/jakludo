// State echo di memori, katalog default, serta persist dan bootstrap ke file lokal dan Postgres.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const fs = require('fs');
const path = require('path');
const coreDb = require('../../core/db');
const {
  DEFAULT_SETTINGS,
  DEFAULT_SPECIES,
  DEFAULT_LOCATIONS,
  DEFAULT_ITEMS,
  DEFAULT_RECIPES,
  DEFAULT_MEMORY_TEMPLATES,
  DEFAULT_HABITATS,
  DEFAULT_SHOP_ITEMS,
  DEFAULT_REWARDS
} = require('./defaults');
const { cloneJson } = require('./util');

const DATA_DIR = process.env.JAKLUDO_DATA_DIR || path.join(__dirname, '..', '..', 'data');

const LOCAL_ECHO_FILE = path.join(DATA_DIR, 'echo-state.json');

function getPool() {
  return typeof coreDb.getPool === 'function' ? coreDb.getPool() : null;
}

const state = {
  settings: cloneJson(DEFAULT_SETTINGS),
  species: new Map(),
  locations: new Map(),
  items: new Map(),
  recipes: new Map(),
  memoryTemplates: new Map(),
  habitats: new Map(),
  shopItems: new Map(),
  rewards: new Map(),

  players: new Map(),         // userId -> player row
  companions: new Map(),      // companionId -> companion row
  relationships: new Map(),   // `${companionId}|${milestoneKey}` -> relationship row
  explorations: new Map(),    // explorationId -> exploration row
  explorationsByIdem: new Map(),
  memories: new Map(),        // memoryId -> memory row
  inventory: new Map(),       // userId -> Map<itemId, quantity>
  unlocks: new Map(),         // userId -> Map<shopItemId, unlockRow>
  customizations: new Map(),  // userId -> customization row
  purchases: [],              // purchase rows
  purchasesByIdem: new Map(),
  interactions: [],           // interaction log rows
  rewardClaims: [],           // reward claim rows
  rewardClaimsByIdem: new Map()
};

function seedCatalogs() {
  if (state.species.size === 0) {
    for (const s of DEFAULT_SPECIES) state.species.set(s.id, cloneJson(s));
  }
  if (state.locations.size === 0) {
    for (const loc of DEFAULT_LOCATIONS) state.locations.set(loc.id, cloneJson(loc));
  }
  if (state.items.size === 0) {
    for (const it of DEFAULT_ITEMS) state.items.set(it.id, cloneJson(it));
  }
  if (state.recipes.size === 0) {
    for (const r of DEFAULT_RECIPES) state.recipes.set(r.id, cloneJson(r));
  }
  if (state.memoryTemplates.size === 0) {
    for (const m of DEFAULT_MEMORY_TEMPLATES) state.memoryTemplates.set(m.id, cloneJson(m));
  }
  if (state.habitats.size === 0) {
    for (const h of DEFAULT_HABITATS) state.habitats.set(h.id, cloneJson(h));
  }
  if (state.shopItems.size === 0) {
    for (const si of DEFAULT_SHOP_ITEMS) state.shopItems.set(si.id, cloneJson(si));
  }
  if (state.rewards.size === 0) {
    for (const rw of DEFAULT_REWARDS) state.rewards.set(rw.id, cloneJson(rw));
  }
}

function persistLocalFallback() {
  if (getPool()) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const invDump = {};
    for (const [uid, m] of state.inventory.entries()) {
      invDump[uid] = Object.fromEntries(m.entries());
    }
    const unlockDump = {};
    for (const [uid, m] of state.unlocks.entries()) {
      unlockDump[uid] = Array.from(m.values());
    }
    const dump = {
      settings: state.settings,
      species: Array.from(state.species.values()),
      locations: Array.from(state.locations.values()),
      items: Array.from(state.items.values()),
      recipes: Array.from(state.recipes.values()),
      memoryTemplates: Array.from(state.memoryTemplates.values()),
      habitats: Array.from(state.habitats.values()),
      shopItems: Array.from(state.shopItems.values()),
      rewards: Array.from(state.rewards.values()),
      players: Array.from(state.players.values()),
      companions: Array.from(state.companions.values()),
      relationships: Array.from(state.relationships.values()),
      explorations: Array.from(state.explorations.values()),
      memories: Array.from(state.memories.values()),
      inventory: invDump,
      unlocks: unlockDump,
      customizations: Array.from(state.customizations.values()),
      purchases: state.purchases,
      interactions: state.interactions.slice(-500),
      rewardClaims: state.rewardClaims
    };
    fs.writeFileSync(LOCAL_ECHO_FILE, JSON.stringify(dump));
  } catch (err) {
    console.warn('[ECHO LOCAL PERSIST]', err.message);
  }
}

function clearRuntimeMaps() {
  state.settings = cloneJson(DEFAULT_SETTINGS);
  state.species.clear();
  state.locations.clear();
  state.items.clear();
  state.recipes.clear();
  state.memoryTemplates.clear();
  state.habitats.clear();
  state.shopItems.clear();
  state.rewards.clear();
  state.players.clear();
  state.companions.clear();
  state.relationships.clear();
  state.explorations.clear();
  state.explorationsByIdem.clear();
  state.memories.clear();
  state.inventory.clear();
  state.unlocks.clear();
  state.customizations.clear();
  state.purchases = [];
  state.purchasesByIdem.clear();
  state.interactions = [];
  state.rewardClaims = [];
  state.rewardClaimsByIdem.clear();
}

function bootstrapLocalState() {
  clearRuntimeMaps();
  if (fs.existsSync(LOCAL_ECHO_FILE)) {
    try {
      const dump = JSON.parse(fs.readFileSync(LOCAL_ECHO_FILE, 'utf8'));
      if (dump.settings) state.settings = { ...cloneJson(DEFAULT_SETTINGS), ...dump.settings };
      for (const s of dump.species || []) state.species.set(s.id, s);
      for (const loc of dump.locations || []) state.locations.set(loc.id, loc);
      for (const it of dump.items || []) state.items.set(it.id, it);
      for (const r of dump.recipes || []) state.recipes.set(r.id, r);
      for (const m of dump.memoryTemplates || []) state.memoryTemplates.set(m.id, m);
      for (const h of dump.habitats || []) state.habitats.set(h.id, h);
      for (const si of dump.shopItems || []) state.shopItems.set(si.id, si);
      for (const rw of dump.rewards || []) state.rewards.set(rw.id, rw);
      for (const p of dump.players || []) state.players.set(p.userId, p);
      for (const c of dump.companions || []) state.companions.set(c.id, c);
      for (const rel of dump.relationships || []) state.relationships.set(`${rel.companionId}|${rel.milestoneKey}`, rel);
      for (const ex of dump.explorations || []) {
        state.explorations.set(ex.id, ex);
        if (ex.idempotencyKey) state.explorationsByIdem.set(ex.idempotencyKey, ex);
      }
      for (const mem of dump.memories || []) state.memories.set(mem.id, mem);
      for (const [uid, invObj] of Object.entries(dump.inventory || {})) {
        const m = new Map();
        for (const [iid, qty] of Object.entries(invObj || {})) m.set(iid, Number(qty || 0));
        state.inventory.set(uid, m);
      }
      for (const [uid, list] of Object.entries(dump.unlocks || {})) {
        const m = new Map();
        for (const u of list || []) m.set(u.shopItemId, u);
        state.unlocks.set(uid, m);
      }
      for (const cu of dump.customizations || []) state.customizations.set(cu.userId, cu);
      for (const pur of dump.purchases || []) {
        state.purchases.push(pur);
        if (pur.idempotencyKey) state.purchasesByIdem.set(pur.idempotencyKey, pur);
      }
      state.interactions = dump.interactions || [];
      for (const rc of dump.rewardClaims || []) {
        state.rewardClaims.push(rc);
        if (rc.idempotencyKey) state.rewardClaimsByIdem.set(rc.idempotencyKey, rc);
      }
    } catch (err) {
      console.warn('[ECHO BOOTSTRAP]', err.message);
    }
  }
  seedCatalogs();
}

bootstrapLocalState();

function resetForTests() {
  clearRuntimeMaps();
  seedCatalogs();
}

async function execPg(query, params = []) {
  const pool = getPool();
  if (!pool) return null;
  return pool.query(query, params);
}


module.exports = {
  getPool,
  state,
  seedCatalogs,
  persistLocalFallback,
  clearRuntimeMaps,
  resetForTests,
  execPg
};
