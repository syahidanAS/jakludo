import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../shared/components/Icon';
import { useItemCatalogState } from './items';
import { sound } from '../../shared/audio/sound';
import { storage } from '../../shared/utils/storage';
import { DEFAULT_MIDTRANS_METHODS, openDokuCheckout, openMidtransSnap } from './payment';
import { formatIdr, resolveInitialTab } from './utils';
import SkinsTab from './tabs/SkinsTab';
import ItemsTab from './tabs/ItemsTab';
import TopupTab from './tabs/TopupTab';
import WalletTab from './tabs/WalletTab';

export default function ShopModal({
  isOpen = true,
  onClose,
  currentUser,
  onUpdateUser,
  authToken,
  initialGame = 'all',
  initialTab = null,
  initialSkinId = null,
  activeRoomGame = null,
  inActiveLudoMatch = false,
  onOpenAuth
}) {
  const catalog = useItemCatalogState();
  const token = authToken || storage.get('token') || '';
  const showSkinsTab = !activeRoomGame || activeRoomGame === 'ludo';

  const initResolved = resolveInitialTab(initialTab, initialGame, activeRoomGame, inActiveLudoMatch);
  const [activeTab, setActiveTab] = useState(initResolved.tab);
  const [topupMode, setTopupMode] = useState(initResolved.mode);
  const [historySubTab, setHistorySubTab] = useState('orders');
  const [feedback, setFeedback] = useState(null);
  const [serverSkinEquipLocked, setServerSkinEquipLocked] = useState(false);

  // Dual currency economy state
  const [wallet, setWallet] = useState(null);
  const [economySettings, setEconomySettings] = useState({
    coinsPerDiamond: 100,
    minConvertDiamonds: 10,
    maxConvertDiamonds: 50,
    conversionEnabled: true
  });
  const [diamondPackages, setDiamondPackages] = useState([]);
  const [paymentOrders, setPaymentOrders] = useState([]);
  const [skins, setSkins] = useState([]);
  const [equippedSkinId, setEquippedSkinId] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [txTypeFilter, setTxTypeFilter] = useState('');

  // Skin Filters & Detail Modal
  const [skinFilter, setSkinFilter] = useState('all');
  const [skinQuery, setSkinQuery] = useState('');
  const [inspectedSkinId, setInspectedSkinId] = useState(initialSkinId || null);

  // initialTab dan initialSkinId hanya dibaca saat toko dibuka atau prop itu berganti.
  // Jangan bergantung pada activeTab: dulu tab pilihan pemain ikut dikembalikan ke initialTab.
  useEffect(() => {
    if (initialTab) {
      const next = resolveInitialTab(initialTab, initialGame, activeRoomGame, inActiveLudoMatch);
      setActiveTab(next.tab);
      if (initialTab === 'diamonds' || initialTab === 'coins') {
        setTopupMode(next.mode);
      }
    }
    if (initialSkinId) setInspectedSkinId(initialSkinId);
  }, [isOpen, initialTab, initialSkinId]);

  // Tab skin dialihkan ke Item saat room bukan Ludo, atau saat pertandingan Ludo berjalan tanpa tujuan khusus.
  useEffect(() => {
    const skinsBlocked = !showSkinsTab || (inActiveLudoMatch && !initialTab && !initialSkinId);
    if (skinsBlocked) setActiveTab(prev => (prev === 'skins' ? 'items' : prev));
  }, [showSkinsTab, inActiveLudoMatch, initialTab, initialSkinId, activeTab]);

  // Payment Gateway Top-Up State
  const [duitkuMethods, setDuitkuMethods] = useState(DEFAULT_MIDTRANS_METHODS);
  const [paymentMethod, setPaymentMethod] = useState('snap');
  const [midtransSnapConfig, setMidtransSnapConfig] = useState({ clientKey: '', snapJsUrl: '', isProduction: false });
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [selectedCoinPkgId, setSelectedCoinPkgId] = useState('');
  const [creatingOrderPkgId, setCreatingOrderPkgId] = useState('');
  const [checkingOrderId, setCheckingOrderId] = useState('');
  const [activePayment, setActivePayment] = useState(null);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [copiedField, setCopiedField] = useState('');
  const [confirmSkin, setConfirmSkin] = useState(null);
  const [skinActionId, setSkinActionId] = useState('');

  // Coins Shop & Coins Top-Up
  const [legacyCategory, setLegacyCategory] = useState(
    initialGame === 'quiz' || initialGame === 'chess' ? initialGame : 'all'
  );
  const [legacyPackages, setLegacyPackages] = useState([]);
  const [coinPaymentOrders, setCoinPaymentOrders] = useState([]);
  const [buyingLegacyId, setBuyingLegacyId] = useState('');
  const [topupLegacyId, setTopupLegacyId] = useState('');

  const authHeaders = useCallback(() => {
    const h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const loadEconomyData = useCallback(async () => {
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [pkgRes, skinRes] = await Promise.all([
        fetch('/api/economy/packages', { headers }),
        fetch('/api/economy/skins', { headers })
      ]);
      const pkgData = await pkgRes.json().catch(() => ({}));
      const skinData = await skinRes.json().catch(() => ({}));

      if (pkgRes.ok && pkgData.success) {
        const pkgs = pkgData.packages || [];
        setDiamondPackages(pkgs);
        setSelectedPkgId(prev => {
          if (prev && pkgs.some(p => p.id === prev)) return prev;
          return pkgs.find(p => p.id === 'pkg_popular')?.id || pkgs[0]?.id || '';
        });
        if (Array.isArray(pkgData.paymentMethods) && pkgData.paymentMethods.length > 0) {
          setDuitkuMethods(pkgData.paymentMethods);
        }
        if (pkgData.snapConfig) {
          setMidtransSnapConfig({
            clientKey: pkgData.snapConfig.clientKey || '',
            snapJsUrl: pkgData.snapConfig.snapJsUrl || '',
            isProduction: Boolean(pkgData.snapConfig.isProduction)
          });
        }
        if (pkgData.settings) {
          setEconomySettings(pkgData.settings);
        }
        if (pkgData.wallet) setWallet(pkgData.wallet);
      }
      if (skinRes.ok && skinData.success) {
        setSkins(skinData.skins || []);
        setEquippedSkinId(skinData.equippedSkinId || null);
        setServerSkinEquipLocked(Boolean(skinData.skinEquipLocked));
      }

      if (token) {
        const [wRes, txRes, ordRes, coinOrdRes] = await Promise.all([
          fetch('/api/economy/wallet', { headers }),
          fetch(`/api/economy/transactions${txTypeFilter ? `?txType=${encodeURIComponent(txTypeFilter)}` : ''}`, { headers }),
          fetch('/api/economy/topup/history', { headers }),
          fetch('/api/topup/history', { headers })
        ]);
        const wData = await wRes.json().catch(() => ({}));
        const txData = await txRes.json().catch(() => ({}));
        const ordData = await ordRes.json().catch(() => ({}));
        const coinOrdData = await coinOrdRes.json().catch(() => ({}));
        if (wRes.ok && wData.success) {
          setWallet(wData.wallet);
          if (wData.user) onUpdateUser?.(wData.user);
        }
        if (txRes.ok && txData.success) {
          setTransactions(txData.transactions || []);
        }
        if (ordRes.ok && ordData.success) {
          setPaymentOrders(ordData.orders || []);
        }
        if (coinOrdRes.ok && coinOrdData.success) {
          setCoinPaymentOrders(coinOrdData.orders || []);
        }
      }
    } catch {
      // Abaikan gangguan jaringan sementara
    }
  }, [token, txTypeFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadLegacyTopup = useCallback(async () => {
    try {
      const res = await fetch('/api/topup/config');
      const data = await res.json().catch(() => ({}));
      if (data?.success) {
        const cPkgs = data.packages || [];
        setLegacyPackages(cPkgs);
        setSelectedCoinPkgId(prev => {
          if (prev && cPkgs.some(p => p.id === prev)) return prev;
          return cPkgs.find(p => p.id === 'diamond_120')?.id || cPkgs[0]?.id || '';
        });
        if (Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0) {
          setDuitkuMethods(data.paymentMethods);
        }
        if (data.clientKey || data.snapJsUrl) {
          setMidtransSnapConfig({
            clientKey: data.clientKey || '',
            snapJsUrl: data.snapJsUrl || '',
            isProduction: Boolean(data.isProduction)
          });
        }
      }
    } catch {}
  }, []);

  const loadLivePaymentMethods = useCallback(async amountIdr => {
    try {
      const amount = Math.max(1000, Number(amountIdr) || 10000);
      const res = await fetch(`/api/economy/payment-methods?amount=${encodeURIComponent(amount)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && Array.isArray(data.methods) && data.methods.length > 0) {
        setDuitkuMethods(data.methods);
        setPaymentMethod(prev => (data.methods.some(m => m.code === prev) ? prev : data.methods[0].code));
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    loadEconomyData();
    loadLegacyTopup();
  }, [isOpen, loadEconomyData, loadLegacyTopup]);

  const selectedPkg =
    diamondPackages.find(p => p.id === selectedPkgId) ||
    diamondPackages[0] ||
    null;

  const selectedCoinPkg =
    legacyPackages.find(p => p.id === selectedCoinPkgId) ||
    legacyPackages[0] ||
    null;

  const activeTopupAmountIdr =
    topupMode === 'coins' ? selectedCoinPkg?.price : selectedPkg?.priceIdr;

  useEffect(() => {
    if (!isOpen || activeTab !== 'topup') return;
    if (activeTopupAmountIdr) {
      loadLivePaymentMethods(activeTopupAmountIdr);
    }
  }, [isOpen, activeTab, topupMode, activeTopupAmountIdr, loadLivePaymentMethods]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = e => {
      if (e.key === 'Escape' && !confirmSkin) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, confirmSkin, onClose]);

  const verifyDiamondOrder = useCallback(async (orderId, silentIfPending = false) => {
    if (!orderId) return;
    setCheckingOrderId(orderId);
    setVerifyingPayment(true);
    try {
      const res = await fetch(`/api/economy/topup/status/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.wallet) setWallet(data.wallet);
        if (data.order?.status === 'PAID') {
          sound.playShopPurchase();
          setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
          setFeedback({
            type: 'success',
            message: `Pembayaran ${orderId} LUNAS! +${data.order.totalDiamonds} Diamonds ditambahkan.`
          });
          await loadEconomyData();
        } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(data.order?.status)) {
          setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
          setFeedback({
            type: 'error',
            message: `Pesanan ${orderId} berstatus ${data.order.status}.`
          });
          await loadEconomyData();
        } else if (!silentIfPending) {
          setFeedback({
            type: 'info',
            message: `Order ${orderId} masih menunggu pembayaran (${data.order?.status || 'PENDING'}).`
          });
          await loadEconomyData();
        }
      }
    } catch {} finally {
      setCheckingOrderId('');
      setVerifyingPayment(false);
    }
  }, [token, loadEconomyData]);

  const verifyLegacyCoinsOrder = useCallback(async (orderId, silentIfPending = false) => {
    if (!orderId) return;
    setCheckingOrderId(orderId);
    setVerifyingPayment(true);
    try {
      const res = await fetch('/api/topup/verify', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ orderId })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.status === 'success') {
        sound.playShopPurchase();
        if (data.user) onUpdateUser?.(data.user);
        setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
        setFeedback({
          type: 'success',
          message: `Pembayaran ${orderId} LUNAS! +${data.coins || data.diamonds} Coins ditambahkan.`
        });
        await loadEconomyData();
      } else if (!silentIfPending) {
        setFeedback({
          type: 'info',
          message: data.message || `Pesanan ${orderId} masih menunggu pembayaran.`
        });
      }
    } catch {} finally {
      setCheckingOrderId('');
      setVerifyingPayment(false);
    }
  }, [authHeaders, loadEconomyData, onUpdateUser]);

  // Realtime auto-polling ke backend saat layar instruksi pembayaran aktif
  const activePaymentRef = useRef(activePayment);
  activePaymentRef.current = activePayment;
  useEffect(() => {
    if (!isOpen || !activePayment?.orderId) return undefined;
    const orderId = activePayment.orderId;
    const mode = activePayment.mode;
    const timer = setInterval(() => {
      const cur = activePaymentRef.current;
      if (!cur || cur.orderId !== orderId) return;
      if (mode === 'diamonds') {
        verifyDiamondOrder(orderId, true);
      } else {
        verifyLegacyCoinsOrder(orderId, true);
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [isOpen, activePayment?.orderId, activePayment?.mode, verifyDiamondOrder, verifyLegacyCoinsOrder]);

  if (!isOpen) return null;

  const points = Number(wallet?.coins ?? currentUser?.points ?? 0);
  const diamonds = Number(wallet?.diamonds ?? currentUser?.diamonds ?? 0);
  const ownedItems = currentUser?.inventory || {};

  const copyToClipboard = async (text, field = '', successMsg = '') => {
    if (!text) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      sound.playClick();
      if (field) {
        setCopiedField(field);
        setTimeout(() => setCopiedField(''), 2200);
      }
      if (successMsg) {
        setFeedback({ type: 'success', message: successMsg });
      }
    } catch {}
  };

  const launchMidtransSnapForPayment = useCallback(
    paymentObj => {
      if (!paymentObj) return false;
      const resolvedClientKey = paymentObj.clientKey || midtransSnapConfig.clientKey;
      const resolvedSnapJsUrl = paymentObj.snapJsUrl || midtransSnapConfig.snapJsUrl;
      const isCoinsMode = paymentObj.mode === 'coins';
      const verifyFn = isCoinsMode ? verifyLegacyCoinsOrder : verifyDiamondOrder;

      return openMidtransSnap({
        snapToken: paymentObj.snapToken,
        clientKey: resolvedClientKey,
        snapJsUrl: resolvedSnapJsUrl,
        paymentUrl: paymentObj.paymentUrl,
        isSimulation: Boolean(paymentObj.isSimulation),
        onSuccess: () => {
          verifyFn(paymentObj.orderId, false);
        },
        onPending: () => {
          setFeedback({
            type: 'info',
            message: `Menunggu penyelesaian pembayaran untuk pesanan ${paymentObj.orderId}...`
          });
        },
        onError: () => {
          setFeedback({
            type: 'error',
            message: 'Pembayaran belum selesai atau gagal diproses. Kamu bisa mencoba lagi lewat tombol Midtrans Snap.'
          });
        },
        onClose: () => {
          setFeedback({
            type: 'info',
            message: `Jendela Midtrans Snap ditutup. Gunakan tombol "Buka Pop-up Midtrans Snap" untuk melanjutkan pembayaran ${paymentObj.orderId}.`
          });
        }
      });
    },
    [midtransSnapConfig, verifyDiamondOrder, verifyLegacyCoinsOrder]
  );

  // ---- DIAMOND TOP-UP ----
  const handleCreateDiamondTopup = async (pkg, methodOverride) => {
    if (!pkg) return false;
    if (!currentUser) {
      setFeedback({ type: 'error', message: 'Silakan masuk terlebih dahulu untuk top-up Diamonds.' });
      return false;
    }
    const chosenMethod = methodOverride || paymentMethod || 'snap';
    setCreatingOrderPkgId(pkg.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/topup/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ packageId: pkg.id, paymentMethod: chosenMethod })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membuat tagihan top-up Diamonds.');

      const order = data.order;
      const inv = data.invoice || {};
      const selectedMethodItem = duitkuMethods.find(m => m.code === (inv.paymentMethod || chosenMethod));
      const payUrl = inv.paymentUrl || order.paymentUrl || null;
      const gateway = order.gateway || inv.gateway;
      const snapToken = inv.snapToken || order.snapToken || null;
      const clientKey = inv.clientKey || order.clientKey || midtransSnapConfig.clientKey || null;
      const snapJsUrl = inv.snapJsUrl || order.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
      const isSimulation = Boolean(inv.isSimulation);

      const nextPayment = {
        mode: 'diamonds',
        orderId: order.id,
        reference: inv.reference || order.gatewayReference,
        snapToken,
        clientKey,
        snapJsUrl,
        isSimulation,
        title: `${order.packageName} (${order.totalDiamonds} Diamonds)`,
        amountIdr: order.amountIdr,
        paymentMethod: inv.paymentMethod || order.paymentMethod || chosenMethod,
        paymentMethodName: inv.paymentMethodName || selectedMethodItem?.label || order.paymentMethod,
        paymentCategory: inv.paymentCategory || selectedMethodItem?.category || 'snap',
        bank: inv.bank || selectedMethodItem?.bank || null,
        vaNumber: inv.vaNumber || order.vaNumber || null,
        qrString: inv.qrString || order.qrString || null,
        qrCodeUrl: inv.qrCodeUrl || order.qrCodeUrl || null,
        deeplinkUrl: inv.deeplinkUrl || order.deeplinkUrl || null,
        paymentUrl: payUrl,
        gateway,
        status: order.status
      };

      setActivePayment(nextPayment);

      if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
        launchMidtransSnapForPayment(nextPayment);
      } else if (payUrl && gateway === 'doku') {
        openDokuCheckout(payUrl);
      }

      setFeedback({
        type: 'info',
        message: `Tagihan ${order.id} (${formatIdr(order.amountIdr)}) siap dibayar.`
      });
      loadEconomyData();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setCreatingOrderPkgId('');
    }
  };

  const openOrderInstruction = (ord, mode = 'diamonds') => {
    if (!ord) return;
    sound.playClick();
    const raw = ord.rawCreateResponse || {};
    const methodObj = duitkuMethods.find(m => m.code === ord.paymentMethod);
    const id = ord.id || ord.orderId;
    const isCoins = mode === 'coins';
    const payUrl = ord.paymentUrl || raw.paymentUrl || null;
    const gateway = ord.gateway || raw.gateway || null;
    const snapToken = ord.snapToken || raw.snapToken || (gateway === 'midtrans' ? ord.gatewayReference || raw.reference : null);
    const clientKey = ord.clientKey || raw.clientKey || midtransSnapConfig.clientKey || null;
    const snapJsUrl = ord.snapJsUrl || raw.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
    const isSimulation = Boolean(raw.isSimulation);

    const nextPayment = {
      mode: isCoins ? 'coins' : 'diamonds',
      orderId: id,
      reference: ord.gatewayReference || ord.reference || raw.reference || null,
      snapToken,
      clientKey,
      snapJsUrl,
      isSimulation,
      title: isCoins
        ? ord.packageName || `${ord.coins} Coins`
        : `${ord.packageName} (${ord.totalDiamonds} Diamonds)`,
      amountIdr: ord.amountIdr ?? ord.grossAmount,
      paymentMethod: ord.paymentMethod || raw.paymentMethod,
      paymentMethodName: ord.paymentMethodName || raw.paymentMethodName || methodObj?.label || ord.paymentMethod,
      paymentCategory: ord.paymentCategory || raw.paymentCategory || methodObj?.category || 'snap',
      bank: ord.bank || raw.bank || methodObj?.bank || null,
      vaNumber: ord.vaNumber || raw.vaNumber || null,
      qrString: ord.qrString || raw.qrString || null,
      qrCodeUrl: ord.qrCodeUrl || raw.qrCodeUrl || null,
      deeplinkUrl: ord.deeplinkUrl || raw.deeplinkUrl || null,
      paymentUrl: payUrl,
      gateway,
      status: ord.status
    };

    setActiveTab('topup');
    setTopupMode(isCoins ? 'coins' : 'diamonds');
    setActivePayment(nextPayment);
    if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
      launchMidtransSnapForPayment(nextPayment);
    } else if (payUrl && gateway === 'doku') {
      openDokuCheckout(payUrl);
    }
    window.scrollTo({ top: 120, behavior: 'smooth' });
  };

  const cancelOrderRequest = async (orderId, endpoint) => {
    setCheckingOrderId(orderId);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ orderId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membatalkan order.');
      setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
      setFeedback({ type: 'info', message: `Pesanan ${orderId} dibatalkan.` });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setCheckingOrderId('');
    }
  };

  const cancelDiamondOrder = orderId => cancelOrderRequest(orderId, '/api/economy/topup/cancel');
  const cancelLegacyCoinsOrder = orderId => cancelOrderRequest(orderId, '/api/topup/cancel');

  const skinEquipLocked = Boolean(inActiveLudoMatch || serverSkinEquipLocked);

  // ---- LUDO SKIN PURCHASE & EQUIP ----
  const executeBuySkin = async skin => {
    if (!skin || !currentUser) return;
    setSkinActionId(skin.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/skins/purchase', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          skinId: skin.id,
          idempotencyKey: `skin_${skin.id}_${Date.now()}`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membeli skin.');
      sound.playShopPurchase();
      if (data.wallet) setWallet(data.wallet);
      if (data.user) onUpdateUser?.(data.user);
      setConfirmSkin(null);
      setFeedback({
        type: 'success',
        message: skinEquipLocked
          ? `Skin "${skin.name}" berhasil dibeli! Kamu bisa memasangnya setelah pertandingan selesai.`
          : `Skin "${skin.name}" berhasil dibeli! Klik Pasang untuk memakainya di JakLudo.`
      });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      setConfirmSkin(null);
    } finally {
      setSkinActionId('');
    }
  };

  const handleEquipSkin = async skinId => {
    if (!currentUser) return;
    if (skinEquipLocked) {
      setFeedback({
        type: 'error',
        message: 'Skin bidak tidak dapat diganti saat pertandingan JakLudo sedang berlangsung. Selesaikan permainan terlebih dahulu.'
      });
      return;
    }
    setSkinActionId(skinId || 'default');
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/skins/equip', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ skinId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal memasang skin.');
      sound.playShopPurchase();
      setEquippedSkinId(data.equippedSkinId || null);
      if (data.user) onUpdateUser?.(data.user);
      setConfirmSkin(prev => (prev ? { ...prev, equipped: prev.id === (data.equippedSkinId || null) } : null));
      setFeedback({
        type: 'success',
        message: data.equippedSkin
          ? `Skin "${data.equippedSkin.name}" aktif untuk bidak JakLudo.`
          : 'Skin dikembalikan ke Standar PlayGo.'
      });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setSkinActionId('');
    }
  };

  // ---- ITEMS SHOP & COINS TOP-UP ----
  const buyLegacyItem = async item => {
    setBuyingLegacyId(item.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/shop/buy', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ itemId: item.id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Pembelian gagal.');
      sound.playShopPurchase();
      setFeedback({ type: 'success', message: `${item.name} berhasil dibeli.` });
      if (data.user) onUpdateUser?.(data.user);
      loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBuyingLegacyId('');
    }
  };

  const handleLegacyTopup = async (pkg, methodOverride) => {
    if (!pkg) return false;
    if (!currentUser) {
      setFeedback({ type: 'error', message: 'Silakan masuk terlebih dahulu.' });
      return false;
    }
    const chosenMethod = methodOverride || paymentMethod || 'snap';
    setTopupLegacyId(pkg.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/topup/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ packageId: pkg.id, paymentMethod: chosenMethod })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membuat tagihan top-up Coins.');

      const methodObj = duitkuMethods.find(m => m.code === (data.paymentMethod || chosenMethod));
      const payUrl = data.paymentUrl || data.payment?.paymentUrl || null;
      const gateway = data.gateway || data.payment?.gateway || null;
      const snapToken = data.snapToken || data.payment?.snapToken || null;
      const clientKey = data.clientKey || data.payment?.clientKey || midtransSnapConfig.clientKey || null;
      const snapJsUrl = data.snapJsUrl || data.payment?.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
      const isSimulation = Boolean(data.isSimulation);

      const nextPayment = {
        mode: 'coins',
        orderId: data.orderId,
        reference: data.reference || null,
        snapToken,
        clientKey,
        snapJsUrl,
        isSimulation,
        title: `${pkg.name}`,
        amountIdr: pkg.price,
        paymentMethod: data.paymentMethod || chosenMethod,
        paymentMethodName: data.paymentMethodName || methodObj?.label || data.paymentMethod,
        paymentCategory: data.paymentCategory || methodObj?.category || 'snap',
        bank: data.bank || methodObj?.bank || null,
        vaNumber: data.vaNumber || data.payment?.vaNumber || null,
        qrString: data.qrString || data.payment?.qrString || null,
        qrCodeUrl: data.qrCodeUrl || data.payment?.qrCodeUrl || null,
        deeplinkUrl: data.deeplinkUrl || data.payment?.deeplinkUrl || null,
        paymentUrl: payUrl,
        gateway,
        status: 'PENDING'
      };

      setActivePayment(nextPayment);

      if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
        launchMidtransSnapForPayment(nextPayment);
      } else if (payUrl && gateway === 'doku') {
        openDokuCheckout(payUrl);
      }

      setFeedback({
        type: 'info',
        message: `Tagihan ${data.orderId} (${pkg.formattedPrice}) siap dibayar.`
      });
      loadEconomyData();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setTopupLegacyId('');
    }
  };

  const queryLower = skinQuery.trim().toLowerCase();
  const visibleSkins = skins.filter(s => {
    if (skinFilter === 'owned' && !s.owned) return false;
    if (['Common', 'Rare', 'Epic', 'Legendary'].includes(skinFilter) && s.rarity !== skinFilter) return false;
    if (queryLower && !s.name.toLowerCase().includes(queryLower) && !String(s.description || '').toLowerCase().includes(queryLower)) {
      return false;
    }
    return true;
  });

  const activeSkinObj = skins.find(s => s.id === equippedSkinId) || currentUser?.equippedLudoSkin || null;

  const combinedPaymentOrders = [
    ...paymentOrders.map(ord => ({
      ...ord,
      kind: 'diamonds',
      displayId: ord.id,
      displayPackage: `${ord.packageName} (${ord.totalDiamonds} 💎)`,
      displayAmount: ord.amountIdr,
      displayStatus: String(ord.status || 'PENDING').toUpperCase()
    })),
    ...coinPaymentOrders.map(ord => {
      const rawSt = String(ord.status || 'pending').toUpperCase();
      return {
        ...ord,
        id: ord.orderId || ord.id,
        kind: 'coins',
        displayId: ord.orderId || ord.id,
        displayPackage: `${ord.packageName || `${ord.coins} Coins`} 🪙`,
        displayAmount: ord.grossAmount ?? ord.amountIdr,
        displayStatus: rawSt === 'SUCCESS' ? 'PAID' : rawSt
      };
    })
  ].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

  const pendingOrdersCount = combinedPaymentOrders.filter(o => o.displayStatus === 'PENDING').length;

  const selectedMethodObj = duitkuMethods.find(m => m.code === paymentMethod) || duitkuMethods[0] || null;
  const verifyOrderFromHistory = ord =>
    ord.kind === 'coins' ? verifyLegacyCoinsOrder(ord.displayId) : verifyDiamondOrder(ord.displayId);
  const cancelOrderFromHistory = ord =>
    ord.kind === 'coins' ? cancelLegacyCoinsOrder(ord.displayId) : cancelDiamondOrder(ord.displayId);

  const catalogItems = Array.isArray(catalog?.items) ? catalog.items : [];
  const ludoItems = catalogItems.filter(i => (i.game || 'ludo') === 'ludo');
  const quizItems = catalogItems.filter(i => i.game === 'quiz');
  const chessItems = catalogItems.filter(i => i.game === 'chess');
  const effectiveItemCategory = activeRoomGame || legacyCategory;
  const legacyGroups = [
    {
      key: 'ludo',
      name: 'JakLudo — Item Taktik',
      desc: 'Aktifkan langsung dari tab Item saat bermain JakLudo.',
      icon: 'dice',
      items: ludoItems
    },
    {
      key: 'quiz',
      name: 'Monster Quiz — Bantuan Duel',
      desc: 'Hilangkan pilihan salah saat menjawab kuis.',
      icon: 'swords',
      items: quizItems
    },
    {
      key: 'chess',
      name: 'Chess Master — Bantuan Analisis',
      desc: 'Pakai tombol Hint saat giliranmu di catur.',
      icon: 'bulb',
      items: chessItems
    }
  ].filter(g => g.items.length > 0 && (effectiveItemCategory === 'all' || effectiveItemCategory === g.key));

  const navItems = [
    ...(showSkinsTab ? [{ id: 'skins', icon: 'pawn', label: 'Skin' }] : []),
    { id: 'items', icon: 'shop', label: 'Item' },
    { id: 'topup', icon: 'diamond', label: 'Top-Up' },
    { id: 'wallet', icon: 'trophy', label: 'Riwayat', badge: pendingOrdersCount > 0 ? pendingOrdersCount : null }
  ];

  const switchToTopup = mode => {
    sound.playClick();
    setActiveTab('topup');
    setTopupMode(mode);
    setFeedback(null);
  };

  return (
    <main className="shop-page" id="main">
      {/* Header ringkas + Saldo */}
      <header className="shop-topbar card" aria-label="Header Toko PlayGo">
        <div className="shop-topbar__row">
          <div className="shop-topbar__left">
            <button
              type="button"
              className="btn btn--ghost btn--sm shop-topbar__back"
              onClick={() => {
                sound.playClick();
                onClose?.();
              }}
            >
              <Icon name="arrow-left" size={16} />
              <span>Kembali</span>
            </button>
            <div className="shop-topbar__titles">
              <h1>Toko PlayGo</h1>
              <p className="muted">Skin, item game &amp; top-up instan</p>
            </div>
          </div>
          {!currentUser && onOpenAuth && (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                sound.playClick();
                onOpenAuth();
              }}
            >
              Masuk
            </button>
          )}
        </div>

        <div className="shop-balances">
          <div className="shop-balance-pill shop-balance-pill--coins">
            <span className="shop-balance-pill__icon" aria-hidden="true">
              <Icon name="coin" size={20} />
            </span>
            <div className="shop-balance-pill__meta">
              <span>Coins</span>
              <strong>{points.toLocaleString('id-ID')}</strong>
            </div>
            <button
              type="button"
              className="shop-balance-pill__add"
              aria-label="Top-up Coins"
              title="Isi Coins"
              onClick={() => switchToTopup('coins')}
            >
              +
            </button>
          </div>

          <div className="shop-balance-pill shop-balance-pill--diamonds">
            <span className="shop-balance-pill__icon" aria-hidden="true">
              <Icon name="diamond" size={20} />
            </span>
            <div className="shop-balance-pill__meta">
              <span>Diamonds</span>
              <strong>{diamonds.toLocaleString('id-ID')}</strong>
            </div>
            <button
              type="button"
              className="shop-balance-pill__add"
              aria-label="Top-up Diamonds"
              title="Isi Diamonds"
              onClick={() => switchToTopup('diamonds')}
            >
              +
            </button>
          </div>
        </div>
      </header>

      {/* Navigasi Tab Horizontal yang Jelas & Ringkas */}
      <nav className="shop-tabs card" role="tablist" aria-label="Kategori Toko">
        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            className={`shop-tabs__btn ${activeTab === item.id ? 'is-active' : ''}`}
            onClick={() => {
              sound.playClick();
              setActiveTab(item.id);
              setFeedback(null);
            }}
          >
            <Icon name={item.icon} size={16} />
            <span>{item.label}</span>
            {item.badge ? <span className="shop-tabs__badge">{item.badge}</span> : null}
          </button>
        ))}
      </nav>

      {feedback && (
        <div
          className={`alert alert--${feedback.type === 'success' ? 'success' : feedback.type === 'info' ? 'info' : 'error'} shop-feedback`}
          role="alert"
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            className="shop-feedback__close"
            aria-label="Tutup notifikasi"
            onClick={() => setFeedback(null)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {/* ================= TAB 1: SKIN JAKLUDO ================= */}
      {activeTab === 'skins' && showSkinsTab && (
        <SkinsTab
          skinEquipLocked={skinEquipLocked}
          activeSkinObj={activeSkinObj}
          equippedSkinId={equippedSkinId}
          skinActionId={skinActionId}
          handleEquipSkin={handleEquipSkin}
          skins={skins}
          skinFilter={skinFilter}
          setSkinFilter={setSkinFilter}
          skinQuery={skinQuery}
          setSkinQuery={setSkinQuery}
          visibleSkins={visibleSkins}
          currentUser={currentUser}
          diamonds={diamonds}
          inspectedSkinId={inspectedSkinId}
          setInspectedSkinId={setInspectedSkinId}
          confirmSkin={confirmSkin}
          setConfirmSkin={setConfirmSkin}
          executeBuySkin={executeBuySkin}
          switchToTopup={switchToTopup}
          onOpenAuth={onOpenAuth}
        />
      )}

      {/* ================= TAB 2: ITEM GAME ================= */}
      {activeTab === 'items' && (
        <ItemsTab
          activeRoomGame={activeRoomGame}
          legacyCategory={legacyCategory}
          setLegacyCategory={setLegacyCategory}
          catalogItems={catalogItems}
          ludoItems={ludoItems}
          quizItems={quizItems}
          chessItems={chessItems}
          legacyGroups={legacyGroups}
          points={points}
          ownedItems={ownedItems}
          currentUser={currentUser}
          buyingLegacyId={buyingLegacyId}
          buyLegacyItem={buyLegacyItem}
        />
      )}

      {/* ================= TAB 3: TOP-UP DIAMONDS & COINS ================= */}
      {activeTab === 'topup' && (
        <TopupTab
          topupMode={topupMode}
          setTopupMode={setTopupMode}
          diamondPackages={diamondPackages}
          selectedPkg={selectedPkg}
          setSelectedPkgId={setSelectedPkgId}
          duitkuMethods={duitkuMethods}
          paymentMethod={paymentMethod}
          setPaymentMethod={setPaymentMethod}
          selectedMethodObj={selectedMethodObj}
          activePayment={activePayment}
          setActivePayment={setActivePayment}
          verifyingPayment={verifyingPayment}
          checkingOrderId={checkingOrderId}
          copiedField={copiedField}
          copyToClipboard={copyToClipboard}
          verifyDiamondOrder={verifyDiamondOrder}
          cancelDiamondOrder={cancelDiamondOrder}
          launchMidtransSnapForPayment={launchMidtransSnapForPayment}
          currentUser={currentUser}
          onOpenAuth={onOpenAuth}
          creatingOrderPkgId={creatingOrderPkgId}
          handleCreateDiamondTopup={handleCreateDiamondTopup}
          legacyPackages={legacyPackages}
          selectedCoinPkg={selectedCoinPkg}
          setSelectedCoinPkgId={setSelectedCoinPkgId}
          verifyLegacyCoinsOrder={verifyLegacyCoinsOrder}
          cancelLegacyCoinsOrder={cancelLegacyCoinsOrder}
          topupLegacyId={topupLegacyId}
          handleLegacyTopup={handleLegacyTopup}
          combinedPaymentOrders={combinedPaymentOrders}
          verifyOrderFromHistory={verifyOrderFromHistory}
          cancelOrderFromHistory={cancelOrderFromHistory}
          openOrderInstruction={openOrderInstruction}
        />
      )}

      {/* ================= TAB 4: RIWAYAT & DOMPET ================= */}
      {activeTab === 'wallet' && (
        <WalletTab
          currentUser={currentUser}
          onOpenAuth={onOpenAuth}
          diamonds={diamonds}
          points={points}
          wallet={wallet}
          combinedPaymentOrders={combinedPaymentOrders}
          copyToClipboard={copyToClipboard}
          historySubTab={historySubTab}
          setHistorySubTab={setHistorySubTab}
          transactions={transactions}
          txTypeFilter={txTypeFilter}
          setTxTypeFilter={setTxTypeFilter}
          checkingOrderId={checkingOrderId}
          openOrderInstruction={openOrderInstruction}
          verifyOrderFromHistory={verifyOrderFromHistory}
          cancelOrderFromHistory={cancelOrderFromHistory}
        />
      )}
    </main>
  );
}
