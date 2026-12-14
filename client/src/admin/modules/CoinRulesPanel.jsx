import React, { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api';
import Badge from '../components/Badge';
import ConfirmDialog from '../components/ConfirmDialog';
import { formatDateTime } from '../utils/format';

// Batas nilai yang sama dengan validasi server (modules/rewards/schema.js)
const MAX_VALUE = 1000;

// botToggle: game yang bisa menghitung pertandingan lawan bot lewat countBotMatches. Di game lain flag ini
// tidak berpengaruh karena pertandingan wajib punya minimal 2 pemain manusia (botNote menjelaskannya).
const GAME_META = {
  ludo: {
    label: 'Ludo',
    note: 'Hadiah menurut peringkat untuk setiap jumlah pemain, plus bonus harian sekali per hari WIB.',
    botToggle: true,
    botLabel: 'Hitung pertandingan lawan bot matchmaking (satu pemain manusia)'
  },
  quiz: {
    label: 'Quiz',
    note: 'Hadiah hanya untuk pemenang pertandingan.',
    botToggle: false,
    botNote: 'Lawan bot tidak dihitung: pertandingan butuh minimal 2 pemain manusia.'
  },
  chess: {
    label: 'Catur',
    note: 'Hadiah untuk pemenang, hadiah seri, dan syarat menyerah atau abandon dini. Rating Elo catur tidak diatur di sini dan tidak pernah berubah melawan bot.',
    botToggle: true,
    botLabel: 'Hitung pertandingan lawan bot (satu pemain manusia)'
  },
  snakes: {
    label: 'Ular Tangga',
    note: 'Hadiah untuk pemenang dan syarat keluar dini (giliran dan langkah).',
    botToggle: false,
    botNote: 'Lawan bot tidak dihitung: pertandingan butuh minimal 2 pemain manusia.'
  }
};

// Kolom yang bisa diubah per game. path menunjuk ke nilai di objek aturan.
const FIELDS = {
  ludo: [
    { id: 'p2_0', label: 'Peringkat 1, 2 pemain', path: ['placement', '2', 0] },
    { id: 'p2_1', label: 'Peringkat 2, 2 pemain', path: ['placement', '2', 1] },
    { id: 'p3_0', label: 'Peringkat 1, 3 pemain', path: ['placement', '3', 0] },
    { id: 'p3_1', label: 'Peringkat 2, 3 pemain', path: ['placement', '3', 1] },
    { id: 'p3_2', label: 'Peringkat 3, 3 pemain', path: ['placement', '3', 2] },
    { id: 'p4_0', label: 'Peringkat 1, 4 pemain', path: ['placement', '4', 0] },
    { id: 'p4_1', label: 'Peringkat 2, 4 pemain', path: ['placement', '4', 1] },
    { id: 'p4_2', label: 'Peringkat 3, 4 pemain', path: ['placement', '4', 2] },
    { id: 'p4_3', label: 'Peringkat 4, 4 pemain', path: ['placement', '4', 3] },
    { id: 'dailyBonus', label: 'Bonus harian (sekali per hari WIB)', path: ['dailyBonus'] }
  ],
  quiz: [{ id: 'win', label: 'Hadiah menang', path: ['win'] }],
  chess: [
    { id: 'win', label: 'Hadiah menang', path: ['win'] },
    { id: 'drawAmount', label: 'Hadiah seri', path: ['draw', 'amount'] },
    { id: 'drawMinSteps', label: 'Minimal langkah agar seri dihitung', path: ['draw', 'minSteps'] },
    { id: 'exitMinSteps', label: 'Minimal langkah agar menyerah atau abandon dihitung', path: ['exit', 'minSteps'] }
  ],
  snakes: [
    { id: 'win', label: 'Hadiah menang', path: ['win'] },
    { id: 'exitMinTurns', label: 'Ambang giliran untuk keluar dini', path: ['exit', 'minTurns'] },
    { id: 'exitMinSteps', label: 'Ambang langkah untuk keluar dini', path: ['exit', 'minSteps'] }
  ]
};

function getAt(obj, path) {
  return path.reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

function copyRules(rules) {
  return JSON.parse(JSON.stringify(rules));
}

function setAt(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i += 1) cur = cur[path[i]];
  cur[path[path.length - 1]] = value;
}

function draftFromRules(game, rules) {
  const draft = {};
  for (const field of FIELDS[game] || []) {
    const value = getAt(rules, field.path);
    draft[field.id] = value == null ? '' : String(value);
  }
  draft.countBotMatches = Boolean(rules.countBotMatches);
  return draft;
}

function formatUpdated(entry) {
  if (entry.source !== 'database' || !entry.updatedAt) return 'Config bawaan (belum diubah admin)';
  return `Diubah ${formatDateTime(entry.updatedAt)}`;
}

export default function CoinRulesPanel({ onToast }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [drafts, setDrafts] = useState({});
  const [busyGame, setBusyGame] = useState('');
  const [resetTarget, setResetTarget] = useState(null);

  const applyEntry = useCallback(entry => {
    setEntries(list => list.map(item => (item.game === entry.game ? entry : item)));
    setDrafts(d => ({ ...d, [entry.game]: draftFromRules(entry.game, entry.rules) }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await adminApi.get('/api/admin/rewards/rules');
      const list = res.rules || [];
      setEntries(list);
      setDrafts(Object.fromEntries(list.map(entry => [entry.game, draftFromRules(entry.game, entry.rules)])));
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFieldChange = (game, id, value) => {
    setDrafts(d => ({ ...d, [game]: { ...d[game], [id]: value } }));
  };

  const handleSave = async (e, entry) => {
    e.preventDefault();
    const next = copyRules(entry.rules);
    for (const field of FIELDS[entry.game]) {
      const raw = String(drafts[entry.game]?.[field.id] ?? '').trim();
      const value = Number(raw);
      if (!/^\d+$/.test(raw) || value > MAX_VALUE) {
        onToast?.('error', `${field.label}: isi bilangan bulat 0 sampai ${MAX_VALUE}.`);
        return;
      }
      setAt(next, field.path, value);
    }
    if (GAME_META[entry.game]?.botToggle) {
      next.countBotMatches = Boolean(drafts[entry.game]?.countBotMatches);
    }

    setBusyGame(entry.game);
    try {
      const res = await adminApi.put(`/api/admin/rewards/rules/${entry.game}`, { rules: next });
      applyEntry(res.rule);
      onToast?.('success', `Aturan Coins ${GAME_META[entry.game].label} disimpan. Pertandingan baru memakai nilai ini.`);
    } catch (err) {
      onToast?.('error', err.message);
    } finally {
      setBusyGame('');
    }
  };

  const handleReset = async () => {
    if (!resetTarget) return;
    const game = resetTarget.game;
    setBusyGame(game);
    try {
      const res = await adminApi.post(`/api/admin/rewards/rules/${game}/reset`);
      applyEntry(res.rule);
      setResetTarget(null);
      onToast?.('success', `Aturan Coins ${GAME_META[game].label} dikembalikan ke config bawaan.`);
    } catch (err) {
      onToast?.('error', err.message);
    } finally {
      setBusyGame('');
    }
  };

  return (
    <section className="adm-card">
      <div className="adm-card__head">
        <div>
          <h3>Aturan Coins per Game</h3>
          <p className="adm-muted">
            Perubahan berlaku untuk pertandingan yang baru mulai. Pertandingan yang sedang berjalan tetap memakai aturan
            saat mulai. Setiap perubahan dan reset dicatat di audit log.
          </p>
        </div>
      </div>

      {loading && <p className="adm-muted" role="status">Memuat aturan Coins…</p>}

      {!loading && loadError && (
        <div className="adm-alert adm-alert--danger" role="alert">
          <span>Gagal memuat aturan: {loadError}</span>{' '}
          <button type="button" className="adm-btn adm-btn--secondary" onClick={load}>
            Coba lagi
          </button>
        </div>
      )}

      {!loading &&
        !loadError &&
        entries.map(entry => {
          const meta = GAME_META[entry.game] || { label: entry.game, note: '' };
          const busy = busyGame === entry.game;
          const draft = drafts[entry.game] || {};
          const isOverride = entry.source === 'database';
          return (
            <form
              key={entry.game}
              className="adm-form adm-card adm-card--narrow"
              onSubmit={e => handleSave(e, entry)}
              aria-labelledby={`coin-rule-${entry.game}`}
            >
              <div className="adm-card__head">
                <div>
                  <h4 id={`coin-rule-${entry.game}`}>{meta.label}</h4>
                  <p className="adm-muted">{meta.note}</p>
                </div>
                <Badge tone={isOverride ? 'brand' : 'neutral'}>{isOverride ? 'Diubah admin' : 'Config bawaan'}</Badge>
              </div>
              <p className="adm-muted">{formatUpdated(entry)}</p>

              {entry.droppedOverride && (
                <div className="adm-alert adm-alert--warning" role="status">
                  <span>
                    Override admin untuk game {meta.label} dibuang karena {entry.droppedOverride.reason}; nilai default
                    dipakai.
                  </span>
                  <p className="adm-muted">
                    Dibuang saat server memuat aturan {formatDateTime(entry.droppedOverride.droppedAt)}. Simpan aturan
                    untuk menggantinya, atau kembalikan ke bawaan untuk menghapus override lama.
                  </p>
                </div>
              )}

              <div className="adm-form-grid">
                {(FIELDS[entry.game] || []).map(field => (
                  <div className="adm-field" key={field.id}>
                    <label className="adm-label" htmlFor={`coin-${entry.game}-${field.id}`}>
                      {field.label}
                    </label>
                    <input
                      id={`coin-${entry.game}-${field.id}`}
                      type="number"
                      className="adm-input"
                      inputMode="numeric"
                      min={0}
                      max={MAX_VALUE}
                      step={1}
                      value={draft[field.id] ?? ''}
                      onChange={e => handleFieldChange(entry.game, field.id, e.target.value)}
                      disabled={busy || loading}
                      required
                    />
                  </div>
                ))}
              </div>

              {meta.botToggle && (
                <label className="adm-checkbox">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.countBotMatches)}
                    onChange={e => handleFieldChange(entry.game, 'countBotMatches', e.target.checked)}
                    disabled={busy || loading}
                  />
                  <span>{meta.botLabel}</span>
                </label>
              )}
              {meta.botNote && <p className="adm-muted">{meta.botNote}</p>}

              <p className="adm-muted">
                Alasan selesai pertandingan dikunci kode dan tidak bisa diubah dari sini. Pertandingan dengan dua
                pemain manusia atau lebih selalu dihitung untuk pemain manusia.
              </p>

              <div className="adm-row-actions adm-row-actions--end">
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary"
                  onClick={() => setResetTarget({ game: entry.game, label: meta.label })}
                  disabled={busy || (!isOverride && !entry.droppedOverride)}
                >
                  Kembalikan ke Bawaan
                </button>
                <button type="submit" className="adm-btn adm-btn--primary" disabled={busy}>
                  {busy ? 'Menyimpan…' : 'Simpan Aturan'}
                </button>
              </div>
            </form>
          );
        })}

      <ConfirmDialog
        isOpen={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        onConfirm={handleReset}
        title={`Kembalikan aturan ${resetTarget?.label || ''} ke bawaan`}
        message="Nilai yang diubah admin akan dihapus dan game kembali memakai config bawaan. Perubahan ini dicatat di audit log."
        confirmLabel="Kembalikan"
        variant="warning"
        busy={Boolean(busyGame)}
      />
    </section>
  );
}
