import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../shared/components/Icon';
import EchoOnboarding from '../components/EchoOnboarding';
import EchoHomeView from '../components/EchoHomeView';
import EchoExploreView from '../components/EchoExploreView';
import EchoMemoriesView from '../components/EchoMemoriesView';
import EchoCollectionView from '../components/EchoCollectionView';
import EchoCustomizeView from '../components/EchoCustomizeView';
import EchoShopView from '../components/EchoShopView';
import { sound } from '../../../shared/audio/sound';

const NAV_TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'explore', label: 'Explore', icon: 'target' },
  { id: 'memories', label: 'Memories', icon: 'mail' },
  { id: 'collection', label: 'Collection', icon: 'trophy' },
  { id: 'customize', label: 'Customize', icon: 'bulb' },
  { id: 'shop', label: 'Shop', icon: 'shop' }
];

function makeIdemKey(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function EchoScreen({
  currentUser,
  authToken,
  socket,
  social,
  pendingRaceCode = '',
  onClearPendingRaceCode,
  onUpdateUser,
  onBackToMenu,
  onOpenAuth,
  onOpenShop,
  onGameFinished
}) {
  const [tab, setTab] = useState('home');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [busyKey, setBusyKey] = useState('');
  const [claimResultModal, setClaimResultModal] = useState(null);

  const [profile, setProfile] = useState(null);
  const [locations, setLocations] = useState([]);
  const [explorationState, setExplorationState] = useState({ active: null, recent: [] });
  const [memoriesState, setMemoriesState] = useState({ memories: [], unlockedCount: 0, totalCount: 0, completionPct: 0 });
  const [collectionState, setCollectionState] = useState({ species: [], discoveredCount: 0, totalCount: 0 });
  const [inventoryState, setInventoryState] = useState({ items: [], recipes: [] });
  const [habitatState, setHabitatState] = useState({ customization: {}, habitats: [], ownedCosmetics: [] });
  const [shopState, setShopState] = useState({ items: [] });
  const [rewardsState, setRewardsState] = useState({ daily: [], weekly: [], claimedToday: false });

  const currentUserId = currentUser?.id || '';
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const onUpdateUserRef = useRef(onUpdateUser);
  onUpdateUserRef.current = onUpdateUser;
  const mountedRef = useRef(true);
  const loadAbortRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadAbortRef.current?.abort();
    };
  }, []);

  const apiCall = useCallback(
    async (url, options = {}) => {
      const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const method = String(options.method || 'GET').toUpperCase();

      const performFetch = async () => {
        try {
          return await fetch(url, { ...options, headers });
        } catch (err) {
          if (err?.name === 'AbortError' || options.signal?.aborted) throw err;
          if (method === 'GET') {
            await new Promise(resolve => setTimeout(resolve, 350));
            if (options.signal?.aborted) {
              const abortErr = new Error('Aborted');
              abortErr.name = 'AbortError';
              throw abortErr;
            }
            try {
              return await fetch(url, { ...options, headers });
            } catch (retryErr) {
              if (retryErr?.name === 'AbortError' || options.signal?.aborted) throw retryErr;
              throw new Error('Koneksi ke server ECHO terputus sementara. Silakan coba lagi.');
            }
          }
          throw new Error('Koneksi ke server ECHO terputus sementara. Silakan coba lagi.');
        }
      };

      const res = await performFetch();
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const err = new Error(data.error || 'Terjadi kesalahan saat menghubungi server ECHO.');
        err.status = res.status;
        throw err;
      }
      if (data.wallet?.user) {
        const prevUser = currentUserRef.current;
        const walletChanged =
          method !== 'GET' ||
          Number(data.wallet.user.points) !== Number(prevUser?.points) ||
          Number(data.wallet.user.diamonds) !== Number(prevUser?.diamonds);
        if (walletChanged) {
          onUpdateUserRef.current?.(data.wallet.user);
        }
      }
      return data;
    },
    [authToken]
  );

  const loadAll = useCallback(
    async ({ showSpinner = false } = {}) => {
      if (!authToken || !currentUserId) {
        setLoading(false);
        return;
      }
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      if (showSpinner) {
        setLoading(true);
        setError('');
      }

      try {
        const prof = await apiCall('/api/echo/profile', { signal: controller.signal });
        if (controller.signal.aborted || !mountedRef.current) return;
        setProfile(prof);
        setError('');

        if (prof.player?.onboarded) {
          const [locRes, expRes, memRes, colRes] = await Promise.allSettled([
            apiCall('/api/echo/exploration/locations', { signal: controller.signal }),
            apiCall('/api/echo/exploration/active', { signal: controller.signal }),
            apiCall('/api/echo/memories', { signal: controller.signal }),
            apiCall('/api/echo/collection', { signal: controller.signal })
          ]);
          if (controller.signal.aborted || !mountedRef.current) return;

          const [invRes, habRes, shopRes, rwRes] = await Promise.allSettled([
            apiCall('/api/echo/inventory', { signal: controller.signal }),
            apiCall('/api/echo/habitat', { signal: controller.signal }),
            apiCall('/api/echo/shop', { signal: controller.signal }),
            apiCall('/api/echo/rewards', { signal: controller.signal })
          ]);
          if (controller.signal.aborted || !mountedRef.current) return;

          if (locRes.status === 'fulfilled') setLocations(locRes.value.locations || []);
          if (expRes.status === 'fulfilled') {
            setExplorationState({ active: expRes.value.active || null, recent: expRes.value.recent || [] });
          }
          if (memRes.status === 'fulfilled') setMemoriesState(memRes.value);
          if (colRes.status === 'fulfilled') setCollectionState(colRes.value);
          if (invRes.status === 'fulfilled') setInventoryState(invRes.value);
          if (habRes.status === 'fulfilled') setHabitatState(habRes.value);
          if (shopRes.status === 'fulfilled') setShopState(shopRes.value);
          if (rwRes.status === 'fulfilled') setRewardsState(rwRes.value);
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted || !mountedRef.current) return;
        setError(err.message);
      } finally {
        if (!controller.signal.aborted && mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [authToken, currentUserId, apiCall]
  );

  useEffect(() => {
    loadAll({ showSpinner: true });
  }, [loadAll]);

  useEffect(() => {
    if (pendingRaceCode && tab !== 'home') {
      setTab('home');
    }
  }, [pendingRaceCode, tab]);

  useEffect(() => {
    if (!authToken || !profile?.player?.onboarded) return undefined;
    const id = setInterval(async () => {
      try {
        const res = await apiCall('/api/echo/companion');
        if (res?.companion) {
          setProfile(prev => (prev ? { ...prev, companion: res.companion } : prev));
        }
      } catch {
        // Abaikan error sinkronisasi latar belakang
      }
    }, 60000);
    return () => clearInterval(id);
  }, [authToken, profile?.player?.onboarded, apiCall]);

  const showMemoriesToastIfAny = (unlockedList, soundEnabled) => {
    if (!Array.isArray(unlockedList) || unlockedList.length === 0) return;
    if (soundEnabled) sound.playRewardVictoryFanfare?.() || sound.playWin?.();
    setFeedback({
      type: 'memory',
      message: `Memory Moment baru terbuka: "${unlockedList.map(m => m.title).join(', ')}"!`
    });
  };

  const handleCompleteOnboarding = async ({ speciesId, companionName }) => {
    setBusyKey('onboarding');
    setError('');
    try {
      const res = await apiCall('/api/echo/onboarding', {
        method: 'POST',
        body: JSON.stringify({ speciesId, companionName })
      });
      if (res.firstMemory) {
        setFeedback({ type: 'memory', message: `Memory Moment terbuka: "${res.firstMemory.title}"!` });
      }
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyKey('');
    }
  };

  const handleInteract = async (actionType, miniGameScore = 0) => {
    setBusyKey(actionType);
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/companion/interact', {
        method: 'POST',
        body: JSON.stringify({ actionType, miniGameScore })
      });
      if (res.companion) {
        setProfile(prev => (prev ? { ...prev, companion: res.companion } : prev));
      }
      if (res.progress?.leveledUp) {
        if (profile?.player?.soundEnabled !== false) sound.playWin?.();
        setFeedback({ type: 'success', message: `${res.companion.name} naik ke Level ${res.progress.newLevel}!` });
      } else {
        showMemoriesToastIfAny(res.unlockedMemories, profile?.player?.soundEnabled !== false);
      }
      await loadAll();
      return res;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return null;
    } finally {
      setBusyKey('');
    }
  };

  const handleCare = async itemId => {
    setBusyKey(`care_${itemId}`);
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/companion/care', {
        method: 'POST',
        body: JSON.stringify({ itemId })
      });
      if (res.companion) {
        setProfile(prev => (prev ? { ...prev, companion: res.companion } : prev));
      }
      if (res.progress?.leveledUp) {
        if (profile?.player?.soundEnabled !== false) sound.playWin?.();
        setFeedback({ type: 'success', message: `${res.companion.name} naik ke Level ${res.progress.newLevel}!` });
      } else {
        if (profile?.player?.soundEnabled !== false) sound.playHop?.() || sound.playClick?.();
        showMemoriesToastIfAny(res.unlockedMemories, profile?.player?.soundEnabled !== false);
      }
      await loadAll();
      return res;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return null;
    } finally {
      setBusyKey('');
    }
  };

  const handleEvolve = async () => {
    setBusyKey('evolve');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/companion/evolve', {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (res.companion) {
        setProfile(prev => (prev ? { ...prev, companion: res.companion } : prev));
      }
      if (profile?.player?.soundEnabled !== false) {
        sound.playRewardVictoryFanfare?.() || sound.playWin?.();
      }
      setFeedback({
        type: 'success',
        message: `${res.companion?.name || 'Echo'} berevolusi menjadi ${res.evolvedTo?.name || 'wujud baru'}! (+${res.rewardCoins || 0} Coins)`
      });
      showMemoriesToastIfAny(res.unlockedMemories, profile?.player?.soundEnabled !== false);
      await loadAll();
      return res;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return null;
    } finally {
      setBusyKey('');
    }
  };

  const handleGiveGift = async ({ itemId, useCoinsGift = false }) => {
    setBusyKey('gift');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/companion/gift', {
        method: 'POST',
        body: JSON.stringify({ itemId, useCoinsGift, idempotencyKey: makeIdemKey('gift') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playShopPurchase?.();
      showMemoriesToastIfAny(res.unlockedMemories, profile?.player?.soundEnabled !== false);
      await loadAll();
      return res;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return null;
    } finally {
      setBusyKey('');
    }
  };

  const handleStartExploration = async locationId => {
    setBusyKey('start_exp');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/exploration/start', {
        method: 'POST',
        body: JSON.stringify({ locationId, idempotencyKey: makeIdemKey('exp_start') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playClick?.();
      setFeedback({
        type: 'success',
        message: `${profile?.companion?.name || 'Echo'} berangkat menuju ${res.exploration?.location?.name || locationId}!`
      });
      await loadAll();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const handleClaimExploration = async explorationId => {
    setBusyKey('claim_exp');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/exploration/claim', {
        method: 'POST',
        body: JSON.stringify({ explorationId, idempotencyKey: makeIdemKey('exp_claim') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playWin?.();
      setClaimResultModal(res.rewards);
      await loadAll();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const handleCraftRecipe = async recipeId => {
    setBusyKey('craft');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/crafting', {
        method: 'POST',
        body: JSON.stringify({ recipeId, idempotencyKey: makeIdemKey('craft') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playShopPurchase?.();
      setFeedback({ type: 'success', message: `Berhasil merangkai ${res.craftedName}!` });
      showMemoriesToastIfAny(res.unlockedMemories, profile?.player?.soundEnabled !== false);
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyKey('');
    }
  };

  const handleSaveCustomization = async updates => {
    setBusyKey('customize');
    setFeedback(null);
    try {
      await apiCall('/api/echo/habitat/customize', {
        method: 'POST',
        body: JSON.stringify(updates)
      });
      if (profile?.player?.soundEnabled !== false) sound.playClick?.();
      setFeedback({ type: 'success', message: 'Tampilan habitat & Echo disimpan.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyKey('');
    }
  };

  const handlePurchaseShopItem = async shopItemId => {
    setBusyKey('shop');
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/shop/purchase', {
        method: 'POST',
        body: JSON.stringify({ shopItemId, idempotencyKey: makeIdemKey('shop') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playShopPurchase?.();
      setFeedback({
        type: 'success',
        message: res.unlockedMemory
          ? `Berhasil membeli ${res.shopItem.name} & membuka Memory "${res.unlockedMemory.title}"!`
          : `Berhasil membeli ${res.shopItem.name}!`
      });
      await loadAll();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const handleClaimReward = async rewardId => {
    setBusyKey(rewardId);
    setFeedback(null);
    try {
      const res = await apiCall('/api/echo/rewards/claim', {
        method: 'POST',
        body: JSON.stringify({ rewardId, idempotencyKey: makeIdemKey('rw') })
      });
      if (profile?.player?.soundEnabled !== false) sound.playWin?.();
      const g = res.claim?.rewardsGranted;
      setFeedback({ type: 'success', message: `Hadiah diklaim: ${g?.title || rewardId} (+${g?.quantity || 1} ${g?.rewardType || ''})!` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBusyKey('');
    }
  };

  const handleToggleFavoriteMemory = async memoryId => {
    try {
      const res = await apiCall(`/api/echo/memories/${encodeURIComponent(memoryId)}/favorite`, { method: 'POST' });
      await loadAll();
      return res.memory;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return null;
    }
  };

  const handleSelectMemoryDetail = async memoryId => {
    try {
      const res = await apiCall(`/api/echo/memories/${encodeURIComponent(memoryId)}`);
      return res.memory;
    } catch {
      return null;
    }
  };

  const togglePreference = async key => {
    if (!profile?.player) return;
    const nextVal = !profile.player[key];
    try {
      const res = await apiCall('/api/echo/preferences', {
        method: 'POST',
        body: JSON.stringify({ [key]: nextVal })
      });
      setProfile(prev => (prev ? { ...prev, player: res.player } : prev));
    } catch {}
  };

  const animEnabled = profile?.player?.animationsEnabled !== false;
  const soundEnabled = profile?.player?.soundEnabled !== false;
  const walletCoins = profile?.wallet?.coins ?? currentUser?.points ?? 0;
  const walletDiamonds = profile?.wallet?.diamonds ?? currentUser?.diamonds ?? 0;

  if (!currentUser || !authToken) {
    return (
      <main className="echo-shell" id="main">
        <div className="echo-auth-wall">
          <div className="echo-card echo-auth-card">
            <span className="echo-eyebrow">PLAYGO VIRTUAL COMPANION</span>
            <h1>ECHO: Your little friend</h1>
            <p className="echo-muted">
              “A little companion. A lifetime of memories.” Masuk dengan akun PlayGo kamu untuk bertemu Echo pertamamu,
              menjelajah bersama, dan menyimpan Memory Album.
            </p>
            <div className="echo-modal-actions" style={{ justifyContent: 'center' }}>
              <button type="button" className="echo-btn echo-btn--ghost" onClick={onBackToMenu}>
                ← Kembali ke PlayGo
              </button>
              <button type="button" className="echo-btn echo-btn--primary" onClick={onOpenAuth}>
                Masuk / Daftar PlayGo
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="echo-shell" id="main">
        <div className="echo-loading-box" role="status">
          <span className="spinner" aria-hidden="true" /> Menyiapkan taman ECHO kamu...
        </div>
      </main>
    );
  }

  if (error && !profile) {
    return (
      <main className="echo-shell" id="main">
        <div className="echo-card echo-auth-card">
          <h2>Tidak dapat membuka ECHO</h2>
          <p className="echo-alert echo-alert--error">{error}</p>
          <div className="echo-modal-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="echo-btn echo-btn--secondary" onClick={onBackToMenu}>Kembali ke PlayGo</button>
            <button type="button" className="echo-btn echo-btn--primary" onClick={() => loadAll({ showSpinner: true })}>Coba Lagi</button>
          </div>
        </div>
      </main>
    );
  }

  const isHomeFullscreen = Boolean(profile?.player?.onboarded && tab === 'home');

  return (
    <main className={`echo-shell ${!animEnabled ? 'echo-no-anim' : ''} ${isHomeFullscreen ? 'is-home-fullscreen' : ''}`} id="main">
      {/* Top Bar */}
      <header className="echo-topbar">
        <div className="echo-topbar__left">
          <button type="button" className="echo-btn echo-btn--ghost echo-btn--sm" onClick={onBackToMenu}>
            <Icon name="arrow-left" size={16} />
            <span>PlayGo</span>
          </button>
          <div className="echo-brand">
            <strong>ECHO</strong>
            <span className="echo-brand__sub">Your little friend</span>
          </div>
        </div>

        <div className="echo-topbar__right">
          {profile?.player?.onboarded && (
            <>
              <button
                type="button"
                className="echo-icon-toggle"
                onClick={() => togglePreference('soundEnabled')}
                title={soundEnabled ? 'Matikan efek suara ECHO' : 'Aktifkan efek suara ECHO'}
                aria-label="Pengaturan suara ECHO"
              >
                {soundEnabled ? '♪' : '✕♪'}
              </button>
              <button
                type="button"
                className="echo-icon-toggle"
                onClick={() => togglePreference('animationsEnabled')}
                title={animEnabled ? 'Kurangi animasi ECHO' : 'Aktifkan animasi ECHO'}
                aria-label="Pengaturan animasi ECHO"
              >
                {animEnabled ? '✦' : '○'}
              </button>
            </>
          )}
        </div>
      </header>

      {!profile?.player?.onboarded ? (
        <EchoOnboarding
          starterSpecies={profile?.starterSpecies || []}
          onComplete={handleCompleteOnboarding}
          busy={busyKey === 'onboarding'}
          error={error}
        />
      ) : (
        <>
          {/* Navigasi Desktop */}
          <nav className="echo-desktop-nav" aria-label="Menu ECHO">
            {NAV_TABS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`echo-nav-tab ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => {
                  if (soundEnabled) sound.playClick();
                  setTab(item.id);
                }}
              >
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          {feedback && (
            <div className={`echo-banner echo-banner--${feedback.type}`} role="status">
              <span>{feedback.message}</span>
              <button type="button" className="echo-link-btn" onClick={() => setFeedback(null)}>Tutup</button>
            </div>
          )}

          <div className={`echo-content ${isHomeFullscreen ? 'is-home-fullscreen' : ''}`}>
            {tab === 'home' && (
              <EchoHomeView
                companion={profile.companion}
                customization={habitatState.customization || profile.customization}
                activeExploration={explorationState.active}
                inventoryItems={inventoryState.items}
                careItems={profile.careItems}
                evolutionStages={profile.evolutionStages}
                giftCoinsCost={profile.settings?.giftCoinsCost || 100}
                rewards={rewardsState}
                soundEnabled={soundEnabled}
                socket={socket}
                authToken={authToken}
                currentUser={currentUser}
                social={social}
                pendingRaceCode={pendingRaceCode}
                onClearPendingRaceCode={onClearPendingRaceCode}
                onInteract={handleInteract}
                onCare={handleCare}
                onEvolve={handleEvolve}
                onGiveGift={handleGiveGift}
                onGoExplore={() => setTab('explore')}
                onClaimExploration={handleClaimExploration}
                onClaimReward={handleClaimReward}
                onGameFinished={onGameFinished}
                busyAction={busyKey}
              />
            )}

            {tab === 'explore' && (
              <EchoExploreView
                companion={profile.companion}
                locations={locations}
                activeExploration={explorationState.active}
                recentExplorations={explorationState.recent}
                coinsBalance={walletCoins}
                onStartExploration={handleStartExploration}
                onClaimExploration={handleClaimExploration}
                claimResultModal={claimResultModal}
                onCloseClaimModal={() => setClaimResultModal(null)}
                busy={busyKey === 'start_exp' || busyKey === 'claim_exp'}
              />
            )}

            {tab === 'memories' && (
              <EchoMemoriesView
                memories={memoriesState.memories}
                unlockedCount={memoriesState.unlockedCount}
                totalCount={memoriesState.totalCount}
                completionPct={memoriesState.completionPct}
                customization={habitatState.customization || memoriesState.customization}
                onToggleFavorite={handleToggleFavoriteMemory}
                onSelectDetail={handleSelectMemoryDetail}
              />
            )}

            {tab === 'collection' && (
              <EchoCollectionView
                species={collectionState.species}
                discoveredCount={collectionState.discoveredCount}
                totalCount={collectionState.totalCount}
              />
            )}

            {tab === 'customize' && (
              <EchoCustomizeView
                companion={profile.companion}
                habitatData={habitatState}
                inventoryData={inventoryState}
                onSaveCustomization={handleSaveCustomization}
                onCraftRecipe={handleCraftRecipe}
                onGoShop={() => setTab('shop')}
                busy={busyKey === 'customize' || busyKey === 'craft'}
              />
            )}

            {tab === 'shop' && (
              <EchoShopView
                shopItems={shopState.items}
                wallet={{ coins: walletCoins, diamonds: walletDiamonds }}
                onPurchaseItem={handlePurchaseShopItem}
                onOpenPlayGoTopup={() => onOpenShop?.('diamonds')}
                busy={busyKey === 'shop'}
              />
            )}
          </div>

          {/* Navigasi Mobile Bawah */}
          <nav className="echo-mobile-nav" aria-label="Navigasi ECHO Mobile">
            {NAV_TABS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`echo-mobile-nav__btn ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => {
                  if (soundEnabled) sound.playClick();
                  setTab(item.id);
                }}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </>
      )}
    </main>
  );
}
