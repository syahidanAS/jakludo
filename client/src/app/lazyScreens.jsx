import { lazy } from 'react';

// Dialog yang jarang dibuka dimuat terpisah agar bundle awal lebih kecil.
// Diunduh di belakang layar saat browser senggang, jadi tetap langsung muncul saat dibuka.
export function lazyWithRetry(loader) {
  return lazy(() =>
    loader().catch(err =>
      new Promise(resolve => setTimeout(resolve, 300))
        .then(() => loader())
        .catch(retryErr => {
          const msg = String(retryErr?.message || err?.message || '');
          const isChunkError =
            /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(msg);
          if (isChunkError && typeof window !== 'undefined') {
            try {
              const last = Number(window.sessionStorage.getItem('playgo_chunk_reload_at') || 0);
              if (Date.now() - last > 15000) {
                window.sessionStorage.setItem('playgo_chunk_reload_at', String(Date.now()));
                window.location.reload();
                return new Promise(() => {});
              }
            } catch {}
          }
          throw retryErr;
        })
    )
  );
}

const loadAuth = () => import('../features/auth/AuthModal');
const loadLeaderboard = () => import('../features/leaderboard/LeaderboardModal');
const loadShop = () => import('../features/shop/ShopModal');
const loadFriends = () => import('../features/social/components/FriendsModal');
const loadGroups = () => import('../features/social/screens/GroupsScreen');
const loadWeeklyRewards = () => import('../features/weekly-rewards/components/WeeklyRewardsModal');
export const AuthModal = lazyWithRetry(loadAuth);
export const LeaderboardModal = lazyWithRetry(loadLeaderboard);
export const ShopModal = lazyWithRetry(loadShop);
export const FriendsModal = lazyWithRetry(loadFriends);
export const GroupsScreen = lazyWithRetry(loadGroups);
export const WeeklyRewardsModal = lazyWithRetry(loadWeeklyRewards);

// Layar game selain Ludo (beserta chess.js) juga dipisah dari bundle awal
const loadQuiz = () => import('../features/quiz/screens/MonsterQuizScreen');
const loadChess = () => import('../features/chess/screens/ChessMasterScreen');
const loadSnakes = () => import('../features/snakes/screens/SnakesLaddersScreen');
const loadEcho = () => import('../features/echo/screens/EchoScreen');
export const MonsterQuizScreen = lazyWithRetry(loadQuiz);
export const ChessMasterScreen = lazyWithRetry(loadChess);
export const SnakesLaddersScreen = lazyWithRetry(loadSnakes);
export const EchoScreen = lazyWithRetry(loadEcho);

export const gameScreenFallback = (
  <main className="loading-screen" id="main" role="status">
    <span className="spinner" aria-hidden="true" /> Memuat game...
  </main>
);

export function preloadDialogs() {
  const run = () =>
    [loadAuth, loadLeaderboard, loadShop, loadFriends, loadGroups, loadQuiz, loadChess, loadSnakes, loadEcho].forEach(load =>
      load().catch(() => {})
    );
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2000);
}