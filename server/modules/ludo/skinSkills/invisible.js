// Invisible: seluruh bidak pemilik tidak terlihat musuh sampai giliran pemilik berikutnya.
// Bisa dipakai `charges` kali per pertandingan; tetap tereliminasi bila kebetulan diinjak.
const { clampInt } = require('./params');

module.exports = {
  id: 'invisible',
  eventItemId: 'skinInvisible',
  label: 'Invisible',
  icon: '👻',
  defaults: { charges: 2 },

  normalize(params = {}) {
    return { charges: clampInt(params.charges, 1, 5, this.defaults.charges) };
  },

  describe({ charges }) {
    return `Bidak tidak terlihat musuh & kebal target Force Return selama 1 putaran (maks. ${charges}x per laga, tetap tereliminasi bila kebetulan diinjak).`;
  },

  init({ charges }) {
    return { charges, max: charges, active: false };
  },

  publicState(state) {
    return { charges: state.charges, max: state.max, active: state.active };
  }
};
