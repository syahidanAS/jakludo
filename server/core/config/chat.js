// Batas chat dan daftar reaksi emoji yang dipakai lintas game (Ludo, catur, quiz, ular tangga).
// Ditaruh di core/ supaya game lain tidak bergantung pada modules/ludo.
module.exports = {
  // Jumlah pesan chat yang disimpan per room; pesan lama dibuang saat melewati batas
  MAX_CHATS: 50,
  // Reaksi emoji yang boleh dikirim pemain
  EMOJIS: ['🎲', '🔥', '👏', '😂', '😭', '👑', '⚡', '🎯']
};
