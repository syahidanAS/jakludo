// Hint: dua bagian.
// 1. Saran langkah (pasif, tiap giliran): peringkat bidak dihitung di klien (features/ludo/utils/oceanBlueHints.mjs).
// 2. Radar Ancaman (aktif, `charges` kali per laga, berlaku 1 giliran): server menghitung peluang bidak dimakan
//    memakai bobot dadu sebenarnya tiap lawan (modules/ludo/radar.js) dan mengirimnya hanya ke pemilik.
const { clampInt } = require('./params');

module.exports = {
  id: 'hint',
  eventItemId: 'skinRadar',
  label: 'Hint Langkah Terbaik',
  icon: '🌊',
  defaults: { charges: 2 },

  normalize(params = {}) {
    return { charges: clampInt(params.charges, 1, 5, this.defaults.charges) };
  },

  describe({ charges }) {
    return `Menyorot bidak paling menguntungkan (#1, #2, #3) tiap giliran, plus Radar Ancaman ${charges}x per laga: peluang tiap bidak dimakan lawan dihitung dari dadu sebenarnya, berlaku 1 giliran.`;
  },

  init({ charges }) {
    return { charges, max: charges, active: false };
  },

  publicState(state) {
    return { charges: state.charges, max: state.max, active: state.active };
  }
};
