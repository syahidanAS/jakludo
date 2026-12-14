import { Suspense } from 'react';
import { sound } from '../shared/audio/sound';
import GameScreen from '../features/ludo/screens/GameScreen';
import LobbyScreen from '../features/ludo/screens/LobbyScreen';
import HomeScreen from '../features/hub/screens/HomeScreen';
import { ShopModal, FriendsModal, GroupsScreen, MonsterQuizScreen, ChessMasterScreen, SnakesLaddersScreen, EchoScreen, gameScreenFallback } from './lazyScreens';

// Memilih layar utama: permainan, lobby, layar game lain, atau hub. Semua state tetap di App.
export default function AppScreens({
  modal,
  isMobileFeaturePage,
  inGame,
  inLobby,
  game,
  itemCatalog,
  sheet,
  changeSheet,
  open,
  close,
  gameMode,
  shopFocus,
  activeRoomGame,
  inActiveLudoMatch,
  initialChatFriendId,
  openProfile,
  auth,
  social,
  navigateTo,
  quiz,
  chess,
  snakes,
  openAudio,
  openShopWithFocus,
  pendingEchoRaceCode,
  setPendingEchoRaceCode,
  triggerPostGameFeedbackOnce,
  wrSummary,
  weeklyRewardsRevision,
  activeRooms,
  pwa,
  markWeeklyPromoSeen,
  setShowWeeklyPromo,
  setFeedbackModalState,
  joinRoomFromInvite
}) {
  return modal === 'shop' ? (
    <Suspense
      fallback={
        <main className="loading-screen" id="main" role="status">
          <span className="spinner" aria-hidden="true" /> Memuat PlayGo Marketplace...
        </main>
      }
    >
      <ShopModal
        isOpen
        asPage
        onClose={close}
        currentUser={auth.currentUser}
        onUpdateUser={auth.setCurrentUser}
        authToken={auth.authToken}
        initialGame={gameMode === 'quiz' || gameMode === 'chess' ? gameMode : 'all'}
        initialTab={shopFocus?.tab || null}
        initialSkinId={shopFocus?.skinId || null}
        activeRoomGame={activeRoomGame}
        inActiveLudoMatch={inActiveLudoMatch}
        onOpenAuth={open('auth')}
      />
    </Suspense>
  ) : inGame ? (
    <GameScreen game={game} itemCatalog={itemCatalog} sheet={sheet} onSheetChange={changeSheet} onOpenShop={open('shop')} />
  ) : isMobileFeaturePage ? (
    <Suspense
      fallback={
        <main className="loading-screen" id="main" role="status">
          <span className="spinner" aria-hidden="true" /> Memuat halaman...
        </main>
      }
    >
      {modal === 'friends' && (
        <FriendsModal
          isOpen
          asPage
          onClose={close}
          currentUser={auth.currentUser}
          social={social}
          initialChatFriendId={initialChatFriendId}
          onViewProfile={openProfile}
          onOpenAuth={open('auth')}
          onJoinRoom={joinRoomFromInvite}
        />
      )}
      {modal === 'groups' && (
        <GroupsScreen
          isOpen
          asPage
          onClose={close}
          currentUser={auth.currentUser}
          social={social}
          gameActions={game.actions}
          quizActions={quiz.actions}
          snakesActions={snakes.actions}
          onSelectGameMode={mode => navigateTo({ mode })}
          onJoinRoom={joinRoomFromInvite}
          onViewProfile={openProfile}
          onOpenAuth={open('auth')}
        />
      )}
    </Suspense>
  ) : inLobby ? (
    <LobbyScreen
      room={game.room}
      me={game.me}
      playerId={game.playerId}
      currentUser={auth.currentUser}
      error={game.error}
      actions={game.actions}
      social={social}
      onOpenFriends={open('friends')}
      onOpenShop={open('shop')}
      onViewProfile={openProfile}
    />
  ) : game.screen === 'room' ? (
    <main className="loading-screen" id="main" role="status">
      <span className="spinner" aria-hidden="true" /> Masuk ke room...
    </main>
  ) : gameMode === 'quiz' ? (
    <Suspense fallback={gameScreenFallback}>
    <MonsterQuizScreen
      quiz={quiz}
      currentUser={auth.currentUser}
      social={social}
      onBackToMenu={() => {
        sound.playClick();
        navigateTo({ mode: 'hub' });
      }}
      onOpenAuth={open('auth')}
      onOpenShop={open('shop')}
      onOpenAudio={openAudio}
      onViewProfile={openProfile}
    />
    </Suspense>
  ) : gameMode === 'chess' ? (
    <Suspense fallback={gameScreenFallback}>
    <ChessMasterScreen
      chess={chess}
      currentUser={auth.currentUser}
      social={social}
      onBackToMenu={() => {
        sound.playClick();
        navigateTo({ mode: 'hub' });
      }}
      onOpenAuth={open('auth')}
      onOpenShop={open('shop')}
      onOpenAudio={openAudio}
      onViewProfile={openProfile}
    />
    </Suspense>
  ) : gameMode === 'snakes' ? (
    <Suspense fallback={gameScreenFallback}>
    <SnakesLaddersScreen
      snakes={snakes}
      currentUser={auth.currentUser}
      social={social}
      onBackToMenu={() => {
        sound.playClick();
        navigateTo({ mode: 'hub' });
      }}
      onOpenAuth={open('auth')}
      onOpenLeaderboard={open('leaderboard')}
      onOpenAudio={openAudio}
      onViewProfile={openProfile}
    />
    </Suspense>
  ) : gameMode === 'echo' ? (
    <Suspense fallback={gameScreenFallback}>
      <EchoScreen
        currentUser={auth.currentUser}
        authToken={auth.authToken}
        socket={game.socket}
        social={social}
        pendingRaceCode={pendingEchoRaceCode}
        onClearPendingRaceCode={() => setPendingEchoRaceCode('')}
        onUpdateUser={auth.setCurrentUser}
        onBackToMenu={() => {
          sound.playClick();
          navigateTo({ mode: 'hub' });
        }}
        onOpenAuth={open('auth')}
        onOpenShop={tab => openShopWithFocus({ tab })}
        onGameFinished={triggerPostGameFeedbackOnce}
      />
    </Suspense>
  ) : (
    <HomeScreen
      user={auth.currentUser}
      authToken={auth.authToken}
      wrSummary={wrSummary}
      weeklyRewardsRevision={weeklyRewardsRevision}
      checkingAuth={auth.checking}
      gameMode={gameMode}
      code={game.code}
      error={game.error}
      activeRooms={activeRooms}
      activeQuizRoom={quiz.room}
      activeChessRoom={chess.room}
      activeSnakesRoom={snakes.room}
      isInstalled={pwa.isInstalled}
      actions={game.actions}
      friendBadgeCount={social.friendBadgeCount}
      groupBadgeCount={social.groupBadgeCount}
      onSelectGame={mode => {
        sound.playClick();
        navigateTo({ mode });
      }}
      onBackToHub={() => {
        sound.playClick();
        navigateTo({ mode: 'hub' });
      }}
      onOpenFriends={open('friends')}
      onOpenGroups={open('groups')}
      onOpenAuth={open('auth')}
      onOpenLeaderboard={open('leaderboard')}
      onOpenWeeklyRewards={() => {
        markWeeklyPromoSeen();
        setShowWeeklyPromo(false);
        open('weekly-rewards')();
      }}
      onOpenMonsterQuiz={() => {
        sound.playClick();
        navigateTo({ mode: 'quiz' });
      }}
      onOpenFeedback={() => {
        sound.playClick();
        setFeedbackModalState({ defaultGameType: 'general', source: 'home_button' });
      }}
      onInstall={pwa.install}
    />
  );
}