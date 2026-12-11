// API publik modul Ludo: satu-satunya pintu bagi kode di luar server/modules/ludo/.
//
// Pemanggil memanggil `ludo.nama(...)` setiap kali dibutuhkan (jangan menyimpan referensi fungsinya).
// Wrapper di bawah meneruskan panggilan ke objek modul asal saat dipanggil, jadi wrapper di tes kontrak
// yang dipasang pada objek modul asal tetap berlaku.
'use strict';

const store = require('./store');
const engine = require('./engine');
const lobby = require('./lobby');
const inventory = require('./inventory');
const organicBots = require('./organicBots');
const skinSkills = require('./skinSkills');
const socket = require('./socket');
const skins = require('./skins');
const roomRestore = require('../../core/rooms/restore');

// Pendaftaran snapshot Ludo di kerangka room. Dipanggil sekali saat modul dimuat, sebelum restoreAllRooms di index.js
roomRestore.registerRoomGame({
  game: 'ludo',
  serialize: store.snapshotRoom,
  restore: store.restoreRoom,
  resume: room => store.resumeRestoredRoom(room, { onResume: engine.triggerTurn })
});

module.exports = {
  // Map room Ludo, dibaca untuk admin dan HTTP. Kode room dicek lewat core/rooms/registry.
  // Pemanggil tidak boleh menulisnya langsung.
  get rooms() {
    return store.rooms;
  },

  // Modul skin Ludo: katalog, kepemilikan, pasang, dan rute toko/admin skin
  skins,

  // Siklus server (dipanggil dari server/index.js)
  init: (...args) => store.init(...args),
  restoreRooms: (...args) => store.restoreRooms(...args),
  flushRooms: (...args) => store.flushRooms(...args),
  stopAllTimers: (...args) => store.stopAllTimers(...args),
  getIo: (...args) => store.getIo(...args),

  // Penyiaran dan data room yang dipakai pemanggil produksi
  publicRoom: (...args) => store.publicRoom(...args),
  emitRoom: (...args) => store.emitRoom(...args),

  // Dipanggil modul skin saat skin/status pertandingan berubah
  syncPlayerSkin: (...args) => store.syncPlayerSkin(...args),
  isUserInActiveMatch: (...args) => store.isUserInActiveMatch(...args),

  // Aksi dan baca untuk admin
  listRooms: (...args) => store.listRooms(...args),
  adminCloseRoom: (...args) => store.adminCloseRoom(...args),
  buildAdminSnapshot: (...args) => store.buildAdminSnapshot(...args),
  syncOwnedItems: (...args) => store.syncOwnedItems(...args),
  syncPlayerName: (...args) => store.syncPlayerName(...args),

  // Dipakai di luar modul: pemutusan koneksi (bootstrap/socket.js) dan pemulihan room saat start
  handleDeparture: (...args) => lobby.handleDeparture(...args),
  triggerTurn: (...args) => engine.triggerTurn(...args),

  // Event socket Ludo (room:* dan game:*) dipasang bootstrap/socket.js lewat sini
  registerSocket: (io, socketInstance) => socket.register(io, socketInstance),

  // Stok item pemain (dipakai saat memuat profil dan setelah hadiah)
  loadOwned: (...args) => inventory.loadOwned(...args),

  // Skin Ludo: katalog skill dan status skill yang dipakai skin dan item
  normalizeSkillList: (...args) => skinSkills.normalizeSkillList(...args),
  defaultSkillsForAsset: (...args) => skinSkills.defaultSkillsForAsset(...args),
  describeSkills: (...args) => skinSkills.describeSkills(...args),
  skillCatalog: (...args) => skinSkills.skillCatalog(...args),
  isSkinInvisibleActive: (...args) => skinSkills.isSkinInvisibleActive(...args),

  // Avatar bot organik (dipakai rute profil)
  renderOrganicAvatarSvg: (...args) => organicBots.renderOrganicAvatarSvg(...args)
};
