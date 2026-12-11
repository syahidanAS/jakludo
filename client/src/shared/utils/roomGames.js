// Label game untuk undangan room (nilai gameType di payload room:invite dari server). Dipakai toast undangan
// dan penerima undangan, jadi ada di shared dan tidak bergantung pada fitur tertentu.
const ROOM_GAME_LABELS = {
  ludo: { name: 'JakLudo', icon: 'dice', emoji: '🎲' },
  quiz: { name: 'Monster Quiz Battle', icon: 'swords', emoji: '🐉' },
  chess: { name: 'Chess Master', icon: 'chess', emoji: '♟️' },
  snakes: { name: 'Ular Tangga', icon: 'snakes', emoji: '🐍' },
  echo_race: { name: 'Balap Mobil Echo', icon: 'trophy', emoji: '🏎️' }
};

// Gametype tak dikenal jatuh ke JakLudo, seperti perilaku sebelumnya.
export function normalizeRoomGameType(raw) {
  return ROOM_GAME_LABELS[raw] ? raw : 'ludo';
}

export function roomGameLabel(gameType) {
  return ROOM_GAME_LABELS[gameType] || ROOM_GAME_LABELS.ludo;
}
