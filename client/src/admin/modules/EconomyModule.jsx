import React, { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api';
import KpiCard from '../components/KpiCard';
import { formatDateTime, formatIdr, formatNumber } from '../utils/format';

// Panel ekonomi Toko (dipindah dari ShopModal): kurs konversi, paket top-up, skin Ludo, penyesuaian saldo, dan log.
// Endpoint /api/admin/economy/* tidak berubah.

const SUB_TABS = [
  { id: 'config', label: '⚙️ Kurs Konversi' },
  { id: 'packages', label: '📦 Paket Top-Up' },
  { id: 'skins', label: '🎨 Kelola Skin' },
  { id: 'logs', label: '📋 Log Pembayaran' }
];

const SKIN_SKILL_PARAM_LABELS = { charges: 'Kesempatan awal', max: 'Maksimal' };

const DEFAULT_SETTINGS = {
  coinsPerDiamond: 100,
  minConvertDiamonds: 10,
  maxConvertDiamonds: 50,
  conversionEnabled: true
};

const EMPTY_PACKAGE = {
  id: '',
  name: '',
  diamonds: 10,
  bonusDiamonds: 0,
  priceIdr: 5000,
  badge: '',
  sortOrder: 5,
  isActive: true
};

const EMPTY_SKIN = {
  id: '',
  name: '',
  description: '',
  priceDiamonds: 25,
  rarity: 'Rare',
  assetKey: 'classic_gold',
  accentColor: '#38bdf8',
  sortOrder: 8,
  isActive: true,
  skills: []
};

function EmptyRow({ colSpan, children }) {
  return (
    <tr>
      <td colSpan={colSpan} className="adm-table__empty">
        {children}
      </td>
    </tr>
  );
}

export default function EconomyModule({ onToast }) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [subTab, setSubTab] = useState('config');
  const [settingsForm, setSettingsForm] = useState(DEFAULT_SETTINGS);
  const [pkgForm, setPkgForm] = useState(EMPTY_PACKAGE);
  const [skinForm, setSkinForm] = useState(EMPTY_SKIN);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.get('/api/admin/economy/overview', { limit: 80 });
      setOverview(data);
      if (data.settings) setSettingsForm(data.settings);
    } catch (err) {
      onToast('error', err.message || 'Gagal memuat data ekonomi.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const notifyError = (err, fallback) => onToast('error', err?.message || fallback);

  const saveSettings = async e => {
    e.preventDefault();
    try {
      await adminApi.put('/api/admin/economy/settings', {
        coinsPerDiamond: Number(settingsForm.coinsPerDiamond),
        minConvertDiamonds: Number(settingsForm.minConvertDiamonds),
        maxConvertDiamonds: Number(settingsForm.maxConvertDiamonds),
        conversionEnabled: Boolean(settingsForm.conversionEnabled)
      });
      onToast('success', 'Pengaturan konversi Coins → Diamonds diperbarui.');
      await loadOverview();
    } catch (err) {
      notifyError(err, 'Gagal menyimpan pengaturan konversi.');
    }
  };

  const savePackage = async e => {
    e.preventDefault();
    const body = {
      name: pkgForm.name,
      diamonds: Number(pkgForm.diamonds),
      bonusDiamonds: Number(pkgForm.bonusDiamonds || 0),
      priceIdr: Number(pkgForm.priceIdr),
      badge: pkgForm.badge,
      sortOrder: Number(pkgForm.sortOrder || 10),
      isActive: Boolean(pkgForm.isActive)
    };
    try {
      const data = pkgForm.id
        ? await adminApi.put(`/api/admin/economy/packages/${encodeURIComponent(pkgForm.id)}`, body)
        : await adminApi.post('/api/admin/economy/packages', body);
      onToast('success', `Paket "${data.package?.name}" berhasil disimpan.`);
      await loadOverview();
    } catch (err) {
      notifyError(err, 'Gagal menyimpan paket Diamond.');
    }
  };

  const saveSkin = async e => {
    e.preventDefault();
    const body = {
      name: skinForm.name,
      description: skinForm.description,
      priceDiamonds: Number(skinForm.priceDiamonds),
      rarity: skinForm.rarity,
      assetKey: skinForm.assetKey,
      accentColor: skinForm.accentColor,
      sortOrder: Number(skinForm.sortOrder || 10),
      isActive: Boolean(skinForm.isActive),
      skills: skinForm.skills || []
    };
    try {
      const data = skinForm.id
        ? await adminApi.put(`/api/admin/economy/skins/${encodeURIComponent(skinForm.id)}`, body)
        : await adminApi.post('/api/admin/economy/skins', body);
      onToast('success', `Skin "${data.skin?.name}" berhasil disimpan.`);
      await loadOverview();
    } catch (err) {
      notifyError(err, 'Gagal menyimpan Skin Ludo.');
    }
  };

  const summary = overview?.summary;
  const skillCatalog = overview?.skinSkillCatalog || [];

  return (
    <div className="adm-econ">
      <section className="adm-card" aria-label="Navigasi bagian ekonomi">
        <div className="adm-toolbar adm-toolbar--between">
          <div className="adm-subtabs" role="tablist" aria-label="Bagian ekonomi">
            {SUB_TABS.map(t => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                className={`adm-btn adm-btn--sm ${subTab === t.id ? 'adm-btn--primary' : 'adm-btn--secondary'}`}
                onClick={() => setSubTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={loadOverview} disabled={loading}>
            {loading ? 'Memuat...' : 'Refresh'}
          </button>
        </div>
      </section>

      {!overview && loading && (
        <div className="adm-loading-box" role="status">
          <span className="adm-spinner" /> Memuat data ekonomi...
        </div>
      )}

      {summary && (
        <div className="adm-kpi-grid">
          <KpiCard
            label="Diamonds Beredar"
            value={`${formatNumber(summary.totalDiamondsCirculating)} 💎`}
            icon="wallet"
            tone="brand"
          />
          <KpiCard label="Order Top-Up Lunas" value={`${formatNumber(summary.totalPaidOrders)} Order`} icon="check" tone="success" />
          <KpiCard label="Total Revenue" value={formatIdr(summary.totalRevenueIdr)} icon="layers" tone="info" />
          <KpiCard
            label="Skin Terjual"
            value={`${formatNumber(summary.totalSkinsSold)} Skin`}
            sublabel={`${formatNumber(summary.totalConversions)} Konversi`}
            icon="gift"
            tone="warning"
          />
        </div>
      )}

      {subTab === 'config' && (
        <section className="adm-card adm-card--narrow">
          <div className="adm-card__head">
            <div>
              <h3>Pengaturan Kurs Diamonds ↔ Coins</h3>
              <p>Konversi Diamonds → Coins ditutup untuk pemain. Kurs di bawah berlaku untuk API konversi.</p>
            </div>
          </div>
          <form className="adm-form" onSubmit={saveSettings}>
            <div className="adm-form-grid">
              <label className="adm-field">
                <span className="adm-label">Coins per 1 Diamond</span>
                <input
                  type="number"
                  className="adm-input"
                  min={1}
                  value={settingsForm.coinsPerDiamond}
                  onChange={e => setSettingsForm(f => ({ ...f, coinsPerDiamond: e.target.value }))}
                />
              </label>
              <label className="adm-field">
                <span className="adm-label">Minimum Konversi (Diamonds)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={1}
                  value={settingsForm.minConvertDiamonds}
                  onChange={e => setSettingsForm(f => ({ ...f, minConvertDiamonds: e.target.value }))}
                />
              </label>
              <label className="adm-field">
                <span className="adm-label">Maksimum Konversi (Diamonds)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={1}
                  value={settingsForm.maxConvertDiamonds}
                  onChange={e => setSettingsForm(f => ({ ...f, maxConvertDiamonds: e.target.value }))}
                />
              </label>
              <label className="adm-econ-check">
                <input
                  type="checkbox"
                  checked={Boolean(settingsForm.conversionEnabled)}
                  onChange={e => setSettingsForm(f => ({ ...f, conversionEnabled: e.target.checked }))}
                />
                <span>Aktifkan Fitur Konversi</span>
              </label>
            </div>
            <div className="adm-row-actions adm-row-actions--end">
              <button type="submit" className="adm-btn adm-btn--primary">
                Simpan Pengaturan
              </button>
            </div>
          </form>
        </section>
      )}

      {subTab === 'packages' && (
        <div className="adm-form-stack">
          <section className="adm-card adm-card--narrow">
            <div className="adm-card__head">
              <div>
                <h3>{pkgForm.id ? `Edit Paket (${pkgForm.id})` : 'Tambah Paket Diamond Baru'}</h3>
              </div>
            </div>
            <form className="adm-form" onSubmit={savePackage}>
              <div className="adm-form-grid">
                <label className="adm-field">
                  <span className="adm-label">Nama Paket</span>
                  <input className="adm-input" value={pkgForm.name} onChange={e => setPkgForm(f => ({ ...f, name: e.target.value }))} required />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Diamonds</span>
                  <input type="number" className="adm-input" min={1} value={pkgForm.diamonds} onChange={e => setPkgForm(f => ({ ...f, diamonds: e.target.value }))} required />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Bonus Diamonds</span>
                  <input type="number" className="adm-input" min={0} value={pkgForm.bonusDiamonds} onChange={e => setPkgForm(f => ({ ...f, bonusDiamonds: e.target.value }))} />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Harga (IDR)</span>
                  <input type="number" className="adm-input" min={1000} value={pkgForm.priceIdr} onChange={e => setPkgForm(f => ({ ...f, priceIdr: e.target.value }))} required />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Badge Promo</span>
                  <input className="adm-input" value={pkgForm.badge} onChange={e => setPkgForm(f => ({ ...f, badge: e.target.value }))} />
                </label>
                <label className="adm-econ-check">
                  <input type="checkbox" checked={Boolean(pkgForm.isActive)} onChange={e => setPkgForm(f => ({ ...f, isActive: e.target.checked }))} />
                  <span>Aktif Dijual</span>
                </label>
              </div>
              <div className="adm-row-actions">
                <button type="submit" className="adm-btn adm-btn--primary">
                  Simpan Paket
                </button>
                {pkgForm.id && (
                  <button type="button" className="adm-btn adm-btn--ghost" onClick={() => setPkgForm(EMPTY_PACKAGE)}>
                    Mode Tambah Baru
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="adm-card">
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Paket</th>
                    <th>Diamonds</th>
                    <th>Harga IDR</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.packages || []).map(p => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong> {p.badge && <span className="adm-badge adm-badge--brand">{p.badge}</span>}
                      </td>
                      <td>
                        {p.diamonds}
                        {p.bonusDiamonds > 0 ? ` (+${p.bonusDiamonds})` : ''} 💎
                      </td>
                      <td>{formatIdr(p.priceIdr)}</td>
                      <td>
                        <span className={`adm-badge ${p.isActive ? 'adm-badge--success' : 'adm-badge--neutral'}`}>
                          {p.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td>
                        <button type="button" className="adm-btn adm-btn--secondary adm-btn--xs" onClick={() => setPkgForm({ ...p })}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                  {overview && (overview.packages || []).length === 0 && <EmptyRow colSpan={5}>Belum ada paket.</EmptyRow>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'skins' && (
        <div className="adm-form-stack">
          <section className="adm-card adm-card--narrow">
            <div className="adm-card__head">
              <div>
                <h3>{skinForm.id ? `Edit Skin (${skinForm.id})` : 'Tambah Skin Bidak Ludo Baru'}</h3>
              </div>
            </div>
            <form className="adm-form" onSubmit={saveSkin}>
              <div className="adm-form-grid">
                <label className="adm-field">
                  <span className="adm-label">Nama Skin</span>
                  <input className="adm-input" value={skinForm.name} onChange={e => setSkinForm(f => ({ ...f, name: e.target.value }))} required />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Harga (10–50 Diamonds)</span>
                  <input
                    type="number"
                    className="adm-input"
                    min={10}
                    max={50}
                    value={skinForm.priceDiamonds}
                    onChange={e => setSkinForm(f => ({ ...f, priceDiamonds: e.target.value }))}
                    required
                  />
                </label>
                <label className="adm-field">
                  <span className="adm-label">Rarity</span>
                  <select className="adm-select" value={skinForm.rarity} onChange={e => setSkinForm(f => ({ ...f, rarity: e.target.value }))}>
                    <option value="Common">Common</option>
                    <option value="Rare">Rare</option>
                    <option value="Epic">Epic</option>
                    <option value="Legendary">Legendary</option>
                  </select>
                </label>
                <label className="adm-field">
                  <span className="adm-label">Template Visual</span>
                  <select className="adm-select" value={skinForm.assetKey} onChange={e => setSkinForm(f => ({ ...f, assetKey: e.target.value }))}>
                    <option value="classic_gold">Classic Gold</option>
                    <option value="ruby_crystal">Ruby Crystal</option>
                    <option value="ocean_blue">Ocean Blue</option>
                    <option value="emerald_green">Emerald Green</option>
                    <option value="galaxy_purple">Galaxy Purple</option>
                    <option value="fire_phoenix">Fire Phoenix</option>
                    <option value="legendary_diamond">Legendary Diamond</option>
                  </select>
                </label>
                <label className="adm-field">
                  <span className="adm-label">Deskripsi</span>
                  <input className="adm-input" value={skinForm.description} onChange={e => setSkinForm(f => ({ ...f, description: e.target.value }))} />
                </label>
                <label className="adm-econ-check">
                  <input type="checkbox" checked={Boolean(skinForm.isActive)} onChange={e => setSkinForm(f => ({ ...f, isActive: e.target.checked }))} />
                  <span>Aktif di Shop</span>
                </label>
              </div>

              <fieldset className="adm-econ-skills">
                <legend>Skill Skin</legend>
                {skillCatalog.map(def => {
                  const current = (skinForm.skills || []).find(k => k.id === def.id);
                  const toggle = checked =>
                    setSkinForm(f => {
                      const others = (f.skills || []).filter(k => k.id !== def.id);
                      return { ...f, skills: checked ? [...others, { id: def.id, ...def.defaults }] : others };
                    });
                  const setParam = (key, value) =>
                    setSkinForm(f => ({
                      ...f,
                      skills: (f.skills || []).map(k => (k.id === def.id ? { ...k, [key]: value === '' ? '' : Number(value) } : k))
                    }));
                  return (
                    <div key={def.id} className="adm-econ-skill">
                      <label className="adm-econ-check">
                        <input type="checkbox" checked={Boolean(current)} onChange={e => toggle(e.target.checked)} />
                        <span>
                          {def.icon} {def.label}
                        </span>
                      </label>
                      {current &&
                        Object.keys(def.defaults).map(key => (
                          <label key={key} className="adm-field adm-econ-skill__param">
                            <span className="adm-label">{SKIN_SKILL_PARAM_LABELS[key] || key}</span>
                            <input
                              type="number"
                              className="adm-input"
                              min={key === 'charges' ? 0 : 1}
                              max={5}
                              value={current[key] ?? ''}
                              onChange={e => setParam(key, e.target.value)}
                            />
                          </label>
                        ))}
                    </div>
                  );
                })}
              </fieldset>

              <div className="adm-row-actions">
                <button type="submit" className="adm-btn adm-btn--primary">
                  Simpan Skin
                </button>
                {skinForm.id && (
                  <button type="button" className="adm-btn adm-btn--ghost" onClick={() => setSkinForm(EMPTY_SKIN)}>
                    Mode Tambah Baru
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="adm-card">
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Skin</th>
                    <th>Rarity</th>
                    <th>Harga</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.skins || []).map(s => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                      </td>
                      <td>{s.rarity}</td>
                      <td>{s.priceDiamonds} 💎</td>
                      <td>
                        <span className={`adm-badge ${s.isActive ? 'adm-badge--success' : 'adm-badge--neutral'}`}>
                          {s.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td>
                        <button type="button" className="adm-btn adm-btn--secondary adm-btn--xs" onClick={() => setSkinForm({ ...s })}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                  {overview && (overview.skins || []).length === 0 && <EmptyRow colSpan={5}>Belum ada skin.</EmptyRow>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'logs' && (
        <div className="adm-form-stack">
          <section className="adm-card">
            <div className="adm-card__head">
              <div>
                <h3>Transaksi Diamonds Terbaru</h3>
              </div>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Pemain</th>
                    <th>Tipe</th>
                    <th>Jumlah</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.transactions || []).slice(0, 25).map(t => (
                    <tr key={t.id}>
                      <td>{formatDateTime(t.createdAt)}</td>
                      <td>{t.username}</td>
                      <td>{t.txType}</td>
                      <td className={t.amount >= 0 ? 'adm-econ-plus' : 'adm-econ-minus'}>
                        {t.amount >= 0 ? `+${t.amount}` : t.amount} 💎
                      </td>
                      <td>{t.description}</td>
                    </tr>
                  ))}
                  {overview && (overview.transactions || []).length === 0 && <EmptyRow colSpan={5}>Belum ada transaksi.</EmptyRow>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="adm-card">
            <div className="adm-card__head">
              <div>
                <h3>Log Notifikasi Pembayaran</h3>
              </div>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Order ID</th>
                    <th>Sig Valid</th>
                    <th>Result</th>
                    <th>Status Proses</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.callbackLogs || []).slice(0, 20).map(l => (
                    <tr key={l.id}>
                      <td>{formatDateTime(l.createdAt)}</td>
                      <td className="adm-code">{l.orderId || '-'}</td>
                      <td>{l.signatureValid ? '✅ Valid' : '❌ Ditolak'}</td>
                      <td>{l.resultCode || '-'}</td>
                      <td>
                        {l.processingStatus} — <span className="adm-muted">{l.notes}</span>
                      </td>
                    </tr>
                  ))}
                  {overview && (overview.callbackLogs || []).length === 0 && <EmptyRow colSpan={5}>Belum ada log pembayaran.</EmptyRow>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
