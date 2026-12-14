// Registry skill skin JakLudo. Perilaku tiap skill ada di file masing-masing; skin mana memiliki skill apa
// (beserta parameternya) disimpan di kolom ludo_skins.skills, jadi admin bisa mengaturnya tanpa deploy.
// Saat pertandingan mulai, skill skin disalin ke player.skinSkills (snapshot) sehingga perubahan katalog
// tidak memengaruhi permainan yang sedang berjalan. Snapshot tidak disimpan ke akun pemain.
const antiElimination = require('./antiElimination');
const invisible = require('./invisible');
const hint = require('./hint');

const SKILLS = {
  [antiElimination.id]: antiElimination,
  [invisible.id]: invisible,
  [hint.id]: hint
};

// Skill bawaan per template visual, naik sesuai harga & rarity (tidak ada dua skin dengan skill identik).
// Dipakai sebagai isi katalog bawaan dan untuk skin yang belum punya data `skills` (penyimpanan lama).
const LEGACY_SKILLS_BY_ASSET = {
  classic_gold: [{ id: 'invisible', charges: 2 }],
  ruby_crystal: [{ id: 'invisible', charges: 3 }],
  ocean_blue: [{ id: 'hint', charges: 2 }],
  emerald_green: [{ id: 'antiElimination', charges: 1, max: 3 }],
  galaxy_purple: [{ id: 'antiElimination', charges: 2, max: 4 }],
  fire_phoenix: [{ id: 'hint', charges: 2 }, { id: 'antiElimination', charges: 1, max: 3 }, { id: 'invisible', charges: 2 }],
  legendary_diamond: [{ id: 'hint', charges: 3 }, { id: 'antiElimination', charges: 2, max: 4 }, { id: 'invisible', charges: 3 }]
};

// Daftar skill dari database/admin -> [{ id, ...params }] yang valid. Skill tidak dikenal dan duplikat dibuang.
function normalizeSkillList(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    const def = SKILLS[id];
    if (!def || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, ...def.normalize(typeof entry === 'object' ? entry : {}) });
  }
  return result;
}

function defaultSkillsForAsset(assetKey) {
  return normalizeSkillList(LEGACY_SKILLS_BY_ASSET[assetKey] || []);
}

// Label & deskripsi skill untuk toko, dibuat dari parameter sebenarnya agar teks selalu sesuai perilaku
function describeSkills(list) {
  return normalizeSkillList(list).map(skill => {
    const def = SKILLS[skill.id];
    return { id: skill.id, label: def.label, icon: def.icon, description: def.describe(skill) };
  });
}

// Katalog skill untuk form admin
function skillCatalog() {
  return Object.values(SKILLS).map(def => ({
    id: def.id,
    label: def.label,
    icon: def.icon,
    defaults: { ...def.defaults }
  }));
}

function skinAssetKey(skin) {
  return skin?.assetKey || skin?.id || '';
}

function initPlayerSkinSkills(player) {
  if (!player) return;
  const skin = player.equippedSkin;
  // Skin tanpa data `skills` berasal dari snapshot room versi lama: pakai pemetaan bawaan template visualnya
  const list = skin && skin.skills === undefined ? defaultSkillsForAsset(skinAssetKey(skin)) : normalizeSkillList(skin?.skills);
  if (list.length === 0) {
    player.skinSkills = null;
    return;
  }
  const state = {};
  for (const skill of list) state[skill.id] = SKILLS[skill.id].init(skill);
  player.skinSkills = state;
}

function clearPlayerSkinSkills(player) {
  if (player) player.skinSkills = null;
}

// Room tersimpan dari versi lama (field skinShield* / skinInvisible* di pemain) -> snapshot skinSkills
function migrateLegacyPlayerSkills(player) {
  if (!player || player.skinSkills !== undefined) return;
  const state = {};
  if (player.skinShieldEnabled) {
    state.antiElimination = { charges: Number(player.skinShieldCharges || 0), max: antiElimination.defaults.max };
  }
  if (player.skinInvisibleEnabled) {
    state.invisible = {
      charges: Number(player.skinInvisibleCharges || 0),
      max: invisible.defaults.charges,
      active: Boolean(player.skinInvisibleActive)
    };
  }
  // Hint dulu ditentukan langsung dari template visual skin (belum punya Radar)
  const legacyHint = defaultSkillsForAsset(skinAssetKey(player.equippedSkin)).find(s => s.id === 'hint');
  if (legacyHint) state.hint = hint.init(legacyHint);
  player.skinSkills = Object.keys(state).length > 0 ? state : null;
  delete player.skinShieldEnabled;
  delete player.skinShieldCharges;
  delete player.skinInvisibleEnabled;
  delete player.skinInvisibleCharges;
  delete player.skinInvisibleActive;
}

// Status skill yang dikirim ke klien selama pertandingan berjalan
function publicSkinSkills(player, room) {
  if (!player?.skinSkills || !room?.started || room?.winner) return null;
  const result = {};
  for (const [id, state] of Object.entries(player.skinSkills)) {
    const def = SKILLS[id];
    if (def) result[id] = def.publicState(state);
  }
  return result;
}

// ---------- Anti-Eliminasi ----------

function canUseSkinAntiElimination(player) {
  const skill = player?.skinSkills?.antiElimination;
  return Boolean(skill && !player.isOut && skill.charges > 0);
}

function consumeSkinAntiElimination(player) {
  if (!canUseSkinAntiElimination(player)) return false;
  player.skinSkills.antiElimination.charges -= 1;
  return true;
}

function rechargeSkinAntiElimination(player) {
  const skill = player?.skinSkills?.antiElimination;
  if (!skill || player.isOut) return { gained: false, charges: 0, max: antiElimination.defaults.max };
  if (skill.charges >= skill.max) {
    skill.charges = skill.max;
    return { gained: false, charges: skill.max, max: skill.max };
  }
  skill.charges += 1;
  return { gained: true, charges: skill.charges, max: skill.max };
}

// ---------- Invisible ----------

function isSkinInvisibleActive(player) {
  return Boolean(player && !player.isOut && player.skinSkills?.invisible?.active);
}

function isPlayerInvisibleTo(player, viewerId, { revealInvisible = false } = {}) {
  return Boolean(!revealInvisible && viewerId && player && player.id !== viewerId && isSkinInvisibleActive(player));
}

function canUseSkinInvisible(player) {
  const skill = player?.skinSkills?.invisible;
  return Boolean(skill && !player.isOut && !skill.active && skill.charges > 0);
}

function consumeSkinInvisible(player) {
  if (!canUseSkinInvisible(player)) return false;
  const skill = player.skinSkills.invisible;
  skill.charges -= 1;
  skill.active = true;
  return true;
}

function expireSkinInvisible(player) {
  const skill = player?.skinSkills?.invisible;
  if (!skill?.active) return false;
  skill.active = false;
  return true;
}

// ---------- Radar Ancaman (bagian skill Hint) ----------

function canUseSkinRadar(player) {
  const skill = player?.skinSkills?.hint;
  return Boolean(skill && !player.isOut && !skill.active && skill.charges > 0);
}

function isSkinRadarActive(player) {
  return Boolean(player && !player.isOut && player.skinSkills?.hint?.active);
}

function consumeSkinRadar(player) {
  if (!canUseSkinRadar(player)) return false;
  const skill = player.skinSkills.hint;
  skill.charges -= 1;
  skill.active = true;
  return true;
}

function expireSkinRadar(player) {
  const skill = player?.skinSkills?.hint;
  if (!skill?.active) return false;
  skill.active = false;
  return true;
}

module.exports = {
  SKILLS,
  SKIN_ANTI_ELIMINATION_ID: antiElimination.eventItemId,
  SKIN_INVISIBLE_ID: invisible.eventItemId,
  SKIN_RADAR_ID: hint.eventItemId,
  LEGACY_SKILLS_BY_ASSET,
  normalizeSkillList,
  defaultSkillsForAsset,
  describeSkills,
  skillCatalog,
  initPlayerSkinSkills,
  clearPlayerSkinSkills,
  migrateLegacyPlayerSkills,
  publicSkinSkills,
  canUseSkinAntiElimination,
  consumeSkinAntiElimination,
  rechargeSkinAntiElimination,
  isSkinInvisibleActive,
  isPlayerInvisibleTo,
  canUseSkinInvisible,
  consumeSkinInvisible,
  expireSkinInvisible,
  canUseSkinRadar,
  isSkinRadarActive,
  consumeSkinRadar,
  expireSkinRadar
};
