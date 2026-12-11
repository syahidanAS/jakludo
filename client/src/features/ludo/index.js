// Pintu publik fitur Ludo. Modul di luar features/ludo hanya boleh mengimpor dari sini, bukan dari file internalnya.
// Hanya berisi yang dipakai di luar fitur (admin spectator dan toko skin), supaya bundle admin tidak ikut menarik layar Ludo.
export * from './boardConstants';
export { LUDO_SKIN_META, resolveSkinKey, getSkinAbilityInfo, LudoSkinPreview } from './components/game/LudoSkinPawn';
