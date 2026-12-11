import React, { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api';
import AdminIcon from '../components/AdminIcons';
import KpiCard from '../components/KpiCard';
import Badge, { gameBadgeTone, statusBadgeTone } from '../components/Badge';
import { formatDateTime, formatDuration, formatIdr, formatNumber, formatRelativeTime } from '../utils/format';

const SPARK_W = 600;
const SPARK_H = 120;
const SPARK_PAD = 8;

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMetric(value) {
  return Number.isFinite(value) ? value.toLocaleString('id-ID', { maximumFractionDigits: 1 }) : '—';
}

function lastFinite(values) {
  for (let i = values.length - 1; i >= 0; i -= 1) {
    if (Number.isFinite(values[i])) return values[i];
  }
  return null;
}

// Grafik garis SVG sederhana tanpa library. Nilai null menjadi celah; skala y memakai maksimum semua seri.
function SparkChart({ title, unit, series, ariaLabel }) {
  const values = series.flatMap(s => s.values).filter(Number.isFinite);
  const count = Math.max(0, ...series.map(s => s.values.length));
  const max = Math.max(1, ...values);
  const x = i => (count <= 1 ? SPARK_W / 2 : SPARK_PAD + (i / (count - 1)) * (SPARK_W - SPARK_PAD * 2));
  const y = v => SPARK_H - SPARK_PAD - (v / max) * (SPARK_H - SPARK_PAD * 2);
  const pathOf = list =>
    list.reduce((acc, v, i) => {
      if (!Number.isFinite(v)) return acc;
      const continues = i > 0 && Number.isFinite(list[i - 1]);
      return `${acc}${continues ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    }, '');

  return (
    <figure className="adm-spark">
      <figcaption className="adm-spark__head">
        <strong>{title}</strong>
        <span className="adm-muted">Maks {formatMetric(max)} {unit}</span>
      </figcaption>
      {values.length === 0 ? (
        <p className="adm-empty-note">Belum ada data per menit.</p>
      ) : (
        <svg
          className="adm-spark__svg"
          viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
        >
          <line className="adm-spark__grid" x1="0" x2={SPARK_W} y1={SPARK_H - SPARK_PAD} y2={SPARK_H - SPARK_PAD} />
          {series.map(s => (
            <path key={s.name} d={pathOf(s.values)} className={`adm-spark__line ${s.className}`} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
      )}
      <ul className="adm-spark__legend">
        {series.map(s => (
          <li key={s.name}>
            <span className={`adm-spark__swatch ${s.className}`} aria-hidden="true" />
            {s.name}: <strong>{formatMetric(lastFinite(s.values))} {unit}</strong>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export default function OverviewModule({ onNavigate, onToast }) {
  const [data, setData] = useState(null);
  const [perf, setPerf] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // Metrik server opsional: bila gagal, overview tetap tampil dan bagian metrik menampilkan catatan.
      const [res, perfRes] = await Promise.all([
        adminApi.get('/api/admin/overview'),
        adminApi.get('/api/admin/metrics').catch(() => null)
      ]);
      setData(res);
      setPerf(perfRes);
    } catch (err) {
      setError(err.message);
      onToast?.('error', err.message);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="adm-loading-box" role="status">
        <span className="adm-spinner" /> Memuat ringkasan sistem PlayGo...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="adm-alert adm-alert--danger">
        <div>{error}</div>
        <button type="button" className="adm-btn adm-btn--secondary adm-btn--sm" onClick={load}>
          Coba Lagi
        </button>
      </div>
    );
  }

  const users = data?.usersSummary || {};
  const rooms = data?.roomsSummary || {};
  const finance = data?.financeSummary || {};
  const feedback = data?.feedbackSummary || {};
  const health = data?.serverHealth || {};
  const dailyRevenue = finance.recentDailyRevenue || [];
  const maxDaily = Math.max(1, ...dailyRevenue.map(d => Number(d.revenueIdr || 0)));

  const perfHistory = perf?.history?.entries || [];
  const perfGauges = perf?.gauges || {};
  const perfLoop = perf?.eventLoop || {};
  const perfTraffic = perf?.traffic || {};
  const perfTopEvents = perfTraffic.byEvent || [];
  const lagSeries = [{ name: 'Lag p99', values: perfHistory.map(e => e.p99Ms), className: 'is-info' }];
  const connectionSeries = [
    { name: 'Koneksi', values: perfHistory.map(e => e.gauges?.connections ?? null), className: 'is-success' }
  ];
  const memorySeries = [
    { name: 'RSS', values: perfHistory.map(e => e.rssMb), className: 'is-brand' },
    { name: 'Heap', values: perfHistory.map(e => e.heapUsedMb), className: 'is-purple' }
  ];

  return (
    <div className="adm-stack-lg">
      <div className="adm-toolbar adm-toolbar--between">
        <div className="adm-row-actions">
          <span className="adm-pill-info">
            <span className="adm-dot adm-dot--online" />
            Gateway: <strong>{String(health.activeGateway || 'midtrans').toUpperCase()}</strong>
          </span>
          <span className="adm-pill-info">
            DB: <strong>{String(health.dbEngine || '-').toUpperCase()}</strong>
          </span>
          <span className="adm-pill-info">
            Uptime: <strong>{formatDuration(health.uptimeSec)}</strong> · RAM <strong>{health.memoryRssMb || 0} MB</strong>
          </span>
        </div>
        <button type="button" className="adm-btn adm-btn--secondary adm-btn--sm" onClick={load} disabled={loading}>
          <AdminIcon name="refresh" size={15} />
          <span>{loading ? 'Menyegarkan...' : 'Refresh Data'}</span>
        </button>
      </div>

      {/* KPI Utama */}
      <section className="adm-kpi-grid" aria-label="Ringkasan Metrik Utama">
        <KpiCard
          label="Total Pengguna"
          value={formatNumber(users.totalUsers)}
          sublabel={`${formatNumber(users.adminCount)} Admin · ${formatNumber(users.playerCount)} Pemain (${formatNumber(users.googleCount)} Google)`}
          icon="users"
          tone="info"
        />
        <KpiCard
          label="Room Aktif Saat Ini"
          value={formatNumber(rooms.totalRooms)}
          sublabel={`${formatNumber(rooms.totalConnectedHumans)} Pemain Online · ${formatNumber(rooms.totalBots)} Bot`}
          icon="radio"
          tone="success"
        />
        <KpiCard
          label="Total Pendapatan Top-Up"
          value={formatIdr(finance.totalRevenueIdr)}
          sublabel={`Hari ini: ${formatIdr(finance.todayRevenueIdr)} · ${formatNumber(finance.paidOrdersCount)} Order Lunas`}
          icon="wallet"
          tone="brand"
        />
        <KpiCard
          label="Order Pending & Sirkulasi"
          value={`${formatNumber(finance.pendingOrdersCount)} Pending`}
          sublabel={`${formatNumber(finance.totalCoinsCirculating)} Coins · ${formatNumber(finance.totalDiamondsCirculating)} Diamonds`}
          icon="layers"
          tone={finance.pendingOrdersCount > 0 ? 'warning' : 'neutral'}
        />
      </section>

      {/* Ringkasan Rating & Ulasan Pemain */}
      <section className="adm-card adm-banner-split" aria-label="Ringkasan Rating & Ulasan Pemain">
        <div>
          <h3 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <AdminIcon name="star" size={18} />
            <span>Rating &amp; Ulasan Pemain</span>
          </h3>
          <p className="adm-muted" style={{ margin: 0 }}>
            Rata-rata: <strong>{feedback.total > 0 ? `${feedback.averageRating} ★` : '—'}</strong>
            {' · '}Total: <strong>{formatNumber(feedback.total || 0)}</strong> ulasan
            {' · '}Belum dibaca: <strong>{formatNumber(feedback.newCount || 0)}</strong>
          </p>
        </div>
        <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => onNavigate('feedback')}>
          Kelola Rating &amp; Ulasan →
        </button>
      </section>

      {/* Grid Dua Kolom: Distribusi Room + Grafik Pendapatan 7 Hari */}
      <div className="adm-two-col">
        <section className="adm-card">
          <div className="adm-card__head">
            <div>
              <h3>Room Aktif per Game &amp; Antrean Matchmaking</h3>
              <p className="adm-muted">Status realtime arena multiplayer di memori server</p>
            </div>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onNavigate('rooms')}>
              Monitor Room →
            </button>
          </div>
          <div className="adm-game-bars">
            {[
              { id: 'ludo', label: 'JakLudo', count: rooms.byGame?.ludo || 0, queue: 0 },
              { id: 'quiz', label: 'Monster Quiz', count: rooms.byGame?.quiz || 0, queue: rooms.matchmakingQueues?.quiz || 0 },
              { id: 'chess', label: 'Chess Master', count: rooms.byGame?.chess || 0, queue: rooms.matchmakingQueues?.chess || 0 },
              { id: 'snakes', label: 'Ular Tangga', count: rooms.byGame?.snakes || 0, queue: rooms.matchmakingQueues?.snakes || 0 }
            ].map(g => (
              <div key={g.id} className="adm-game-row">
                <div className="adm-game-row__left">
                  <Badge tone={gameBadgeTone(g.id)}>{g.label}</Badge>
                  {g.queue > 0 && <span className="adm-muted">Antrean MM: {g.queue}</span>}
                </div>
                <div className="adm-game-row__right">
                  <strong>{g.count} Room</strong>
                </div>
              </div>
            ))}
          </div>
          <div className="adm-mini-stats">
            <div>
              <span className="adm-muted">Di Lobby</span>
              <strong>{formatNumber(rooms.byStatus?.lobby || 0)}</strong>
            </div>
            <div>
              <span className="adm-muted">Sedang Main</span>
              <strong>{formatNumber(rooms.byStatus?.playing || 0)}</strong>
            </div>
            <div>
              <span className="adm-muted">Selesai</span>
              <strong>{formatNumber(rooms.byStatus?.finished || 0)}</strong>
            </div>
          </div>
        </section>

        <section className="adm-card">
          <div className="adm-card__head">
            <div>
              <h3>Pendapatan Top-Up 7 Hari Terakhir (WIB)</h3>
              <p className="adm-muted">Total bulan ini: {formatIdr(finance.monthRevenueIdr)}</p>
            </div>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onNavigate('finance')}>
              Buka Keuangan →
            </button>
          </div>
          <div className="adm-chart" role="img" aria-label="Grafik pendapatan 7 hari terakhir">
            {dailyRevenue.map(d => {
              const pct = d.revenueIdr > 0 ? Math.max(8, Math.round((d.revenueIdr / maxDaily) * 100)) : 3;
              return (
                <div key={d.date} className="adm-chart__col" title={`${d.date}: ${formatIdr(d.revenueIdr)} (${d.ordersCount} order)`}>
                  <div className="adm-chart__amt">{d.revenueIdr > 0 ? `${Math.round(d.revenueIdr / 1000)}rb` : '0'}</div>
                  <div className="adm-chart__track">
                    <div
                      className={`adm-chart__bar ${d.revenueIdr > 0 ? 'is-filled' : ''}`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <div className="adm-chart__label">{d.label}</div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Kesehatan Server: lag event loop, koneksi, memori 24 jam, dan byte per event socket */}
      <section className="adm-card" aria-label="Kesehatan Server">
        <div className="adm-card__head">
          <div>
            <h3>Kesehatan Server &amp; Trafik Socket</h3>
            <p className="adm-muted">Riwayat per menit selama 24 jam terakhir, disimpan di memori server</p>
          </div>
        </div>
        {!perf ? (
          <p className="adm-empty-note">Metrik server belum bisa dimuat. Tekan Refresh Data untuk mencoba lagi.</p>
        ) : (
          <>
            <div className="adm-mini-stats">
              <div>
                <span className="adm-muted">Lag p50 / p99 / maks (menit ini)</span>
                <strong>
                  {formatMetric(perfLoop.p50Ms)} / {formatMetric(perfLoop.p99Ms)} / {formatMetric(perfLoop.maxMs)} ms
                </strong>
              </div>
              <div>
                <span className="adm-muted">Koneksi socket aktif</span>
                <strong>{formatNumber(perfGauges.connections || 0)}</strong>
              </div>
              <div>
                <span className="adm-muted">Room Ludo / Quiz / Catur / Ular</span>
                <strong>
                  {formatNumber(perfGauges['rooms.ludo'] || 0)} / {formatNumber(perfGauges['rooms.quiz'] || 0)} /{' '}
                  {formatNumber(perfGauges['rooms.chess'] || 0)} / {formatNumber(perfGauges['rooms.snakes'] || 0)}
                </strong>
              </div>
              <div>
                <span className="adm-muted">Byte keluar sejak start</span>
                <strong>{formatBytes(perfTraffic.totalBytes)}</strong>
              </div>
              <div>
                <span className="adm-muted">Lama start</span>
                <strong>{perf.startupMs != null ? `${formatMetric(perf.startupMs / 1000)} dtk` : '—'}</strong>
              </div>
            </div>

            <div className="adm-spark-grid">
              <SparkChart title="Lag event loop (p99)" unit="ms" series={lagSeries} ariaLabel="Grafik lag event loop p99 24 jam" />
              <SparkChart title="Koneksi socket" unit="" series={connectionSeries} ariaLabel="Grafik jumlah koneksi socket 24 jam" />
              <SparkChart title="Memori" unit="MB" series={memorySeries} ariaLabel="Grafik memori RSS dan heap 24 jam" />
            </div>

            <div className="adm-table-wrap">
              <table className="adm-table adm-table--compact">
                <caption className="adm-muted adm-spark__caption">
                  Event socket dengan byte terbanyak sejak server start. Emit dihitung pasti; byte per emit dihitung sekali (bukan per penerima) dan untuk event yang sering dikirim berupa perkiraan dari sampel.
                </caption>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th className="adm-num">Emit</th>
                    <th className="adm-num">Total byte</th>
                    <th className="adm-num">Rata-rata / emit</th>
                  </tr>
                </thead>
                <tbody>
                  {perfTopEvents.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="adm-table__empty">
                        Belum ada emit socket yang tercatat.
                      </td>
                    </tr>
                  ) : (
                    perfTopEvents.map(ev => (
                      <tr key={ev.event}>
                        <td className="adm-mono">{ev.event}</td>
                        <td className="adm-num">{formatNumber(ev.emits)}</td>
                        <td className="adm-num">{formatBytes(ev.bytes)}</td>
                        <td className="adm-num">{formatBytes(ev.emits > 0 ? ev.bytes / ev.emits : 0)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Grid Dua Kolom: Order Terbaru + Log Audit Admin Terbaru */}
      <div className="adm-two-col">
        <section className="adm-card">
          <div className="adm-card__head">
            <div>
              <h3>Order Top-Up Terbaru</h3>
              <p className="adm-muted">Gabungan order Diamonds &amp; Coins</p>
            </div>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onNavigate('finance')}>
              Semua Transaksi →
            </button>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table adm-table--compact">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>User</th>
                  <th>Nominal</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentOrders || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="adm-table__empty">
                      Belum ada order top-up tercatat.
                    </td>
                  </tr>
                ) : (
                  (data?.recentOrders || []).map(ord => (
                    <tr key={`${ord.kind}-${ord.orderId}`}>
                      <td>
                        <div className="adm-mono">{ord.orderId}</div>
                        <div className="adm-muted">{ord.rewardLabel}</div>
                      </td>
                      <td>@{ord.username}</td>
                      <td className="adm-num">{formatIdr(ord.amountIdr)}</td>
                      <td>
                        <Badge tone={statusBadgeTone(ord.status)}>{ord.status}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="adm-card">
          <div className="adm-card__head">
            <div>
              <h3>Log Aktivitas Admin CMS</h3>
              <p className="adm-muted">Rekaman aksi operasional pada sesi server saat ini</p>
            </div>
          </div>
          {(data?.recentAuditLogs || []).length === 0 ? (
            <p className="adm-empty-note">Belum ada perubahan admin yang tercatat pada sesi server ini.</p>
          ) : (
            <ul className="adm-audit-list">
              {(data?.recentAuditLogs || []).map(log => (
                <li key={log.id} className="adm-audit-item">
                  <div className="adm-audit-item__top">
                    <Badge tone="neutral">{log.action}</Badge>
                    <span className="adm-muted" title={formatDateTime(log.timestamp)}>
                      {formatRelativeTime(log.timestamp)}
                    </span>
                  </div>
                  <div className="adm-audit-item__msg">{log.summary}</div>
                  <div className="adm-muted">oleh @{log.adminUsername}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
