import { Suspense } from 'react';
import { storage } from '../shared/utils/storage';
import { AuthModal, LeaderboardModal, WeeklyRewardsModal, FriendsModal, GroupsScreen } from './lazyScreens';

// Dialog global yang dibuka dari state modal App. Semua state tetap di App.
export default function GlobalModals({
  modal,
  isMobileFeaturePage,
  close,
  open,
  auth,
  gameMode,
  game,
  quiz,
  snakes,
  social,
  navigateTo,
  openProfile,
  initialChatFriendId,
  setShowReferralPrompt,
  setWeeklyRewardsRevision,
  joinRoomFromInvite
}) {
  return (
    <Suspense fallback={null}>
      {modal === 'auth' && (
        <AuthModal
          isOpen
          onClose={close}
          onLoginSuccess={(user, token) => {
            auth.loginSuccess(user, token);
            close();
            if (!user?.referredBy && !storage.get(`ref_prompt_seen_${user?.id}`)) {
              setShowReferralPrompt(true);
            }
          }}
        />
      )}
      {modal === 'leaderboard' && (
        <LeaderboardModal
          isOpen
          onClose={close}
          currentUser={auth.currentUser}
          socket={game.socket}
          onViewProfile={openProfile}
          initialTab={gameMode === 'quiz' ? 'quiz' : gameMode === 'chess' ? 'chess' : gameMode === 'snakes' ? 'snakes' : 'ludo'}
        />
      )}
      {modal === 'weekly-rewards' && (
        <WeeklyRewardsModal
          isOpen
          onClose={close}
          currentUser={auth.currentUser}
          authToken={auth.authToken}
          onOpenAuth={open('auth')}
          onRewardClaimed={updatedUser => {
            if (updatedUser) auth.setCurrentUser(updatedUser);
            setWeeklyRewardsRevision(r => r + 1);
          }}
        />
      )}
      {!isMobileFeaturePage && modal === 'friends' && (
        <FriendsModal
          isOpen
          onClose={close}
          currentUser={auth.currentUser}
          social={social}
          initialChatFriendId={initialChatFriendId}
          onViewProfile={openProfile}
          onOpenAuth={open('auth')}
          onJoinRoom={joinRoomFromInvite}
        />
      )}
      {!isMobileFeaturePage && modal === 'groups' && (
        <GroupsScreen
          isOpen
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
  );
}