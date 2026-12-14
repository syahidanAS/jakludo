// Toko echo: daftar item dan pembelian.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const eco = require('../economy/store');
const leaderboard = require('../leaderboard');
const { getPrimaryCompanionOrThrow } = require('./companion');
const { addInventoryQty, grantShopUnlock } = require('./inventory');
const { unlockMemoryByTemplate } = require('./memory');
const { assertEchoEnabled, getWalletSummary } = require('./player');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock } = require('./util');

function getShop(userId) {
  assertEchoEnabled();
  const unlockedIds = new Set((state.unlocks.get(userId) || new Map()).keys());
  const userInv = state.inventory.get(userId) || new Map();

  const items = Array.from(state.shopItems.values())
    .filter(si => si.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(si => {
      const isConsumable = si.subSlot === 'consumable';
      const itemRef = si.metadata?.itemId || null;
      return {
        ...si,
        isConsumable,
        owned: !isConsumable && unlockedIds.has(si.id),
        ownedQuantity: isConsumable && itemRef ? Number(userInv.get(itemRef) || 0) : 0
      };
    });

  return {
    items,
    wallet: getWalletSummary(userId)
  };
}

async function purchaseShopItem({ userId, shopItemId, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const cleanKey = idempotencyKey ? `epur:${userId}:${String(idempotencyKey).slice(0, 90)}` : null;
    if (cleanKey && state.purchasesByIdem.has(cleanKey)) {
      const prevPurchase = state.purchasesByIdem.get(cleanKey);
      return {
        idempotentReplay: true,
        purchase: prevPurchase,
        shopItem: state.shopItems.get(prevPurchase.shopItemId),
        wallet: getWalletSummary(userId)
      };
    }

    const si = state.shopItems.get(String(shopItemId || '').trim());
    if (!si || !si.isActive) {
      throw makeError(404, 'Produk tidak ditemukan atau sedang tidak tersedia.');
    }

    const isConsumable = si.subSlot === 'consumable';
    const userUnlocks = state.unlocks.get(userId) || new Map();
    if (!isConsumable && userUnlocks.has(si.id)) {
      throw makeError(409, `Kamu sudah memiliki ${si.name}.`);
    }

    const price = Math.trunc(Number(si.price));
    let walletTxId = null;

    if (si.currency === 'diamonds') {
      const spendRes = await eco.spendDiamonds({
        userId,
        amount: price,
        txType: 'ECHO_PURCHASE',
        referenceId: si.id,
        idempotencyKey: cleanKey || `echo_${crypto.randomUUID()}`,
        description: `Pembelian ECHO: ${si.name}`,
        metadata: { shopItemId: si.id, category: si.category },
        nowMs
      });
      walletTxId = spendRes.transaction?.id || null;
    } else {
      const debit = await leaderboard.adjustUserPoints(userId, -price);
      if (debit?.error) {
        throw makeError(debit.status || 400, debit.error);
      }
      walletTxId = `coins_${Date.now()}`;
    }

    if (isConsumable && si.metadata?.itemId) {
      await addInventoryQty(userId, si.metadata.itemId, Number(si.metadata.quantity || 1), nowMs);
    } else {
      await grantShopUnlock(userId, si.id, 'shop', nowMs);
    }

    // Pengalaman premium membuka memori spesial (jika ada)
    let unlockedMemory = null;
    if (si.metadata?.unlockMemoryId) {
      unlockedMemory = await unlockMemoryByTemplate({
        userId,
        templateId: si.metadata.unlockMemoryId,
        companionId: comp.id,
        speciesId: comp.speciesId,
        metadata: { viaShopItemId: si.id },
        nowMs
      });
    }

    const purchase = {
      id: `epur_${crypto.randomUUID()}`,
      userId,
      shopItemId: si.id,
      currency: si.currency,
      amount: price,
      walletTxId,
      idempotencyKey: cleanKey,
      createdAt: new Date(nowMs).toISOString()
    };
    state.purchases.push(purchase);
    if (cleanKey) state.purchasesByIdem.set(cleanKey, purchase);

    await execPg(
      `INSERT INTO echo_purchases (id, user_id, shop_item_id, currency, amount, wallet_tx_id, idempotency_key, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [purchase.id, userId, si.id, si.currency, price, walletTxId, cleanKey, purchase.createdAt]
    );
    persistLocalFallback();

    return {
      idempotentReplay: false,
      purchase,
      shopItem: si,
      unlockedMemory,
      wallet: getWalletSummary(userId)
    };
  });
}


module.exports = {
  getShop,
  purchaseShopItem
};
