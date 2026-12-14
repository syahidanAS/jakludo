import PlayerAvatar from '../../../../shared/components/PlayerAvatar';
import { formatDuration, formatResultReason } from '../../utils';

// Panel papan peringkat di lobby Chess Master (tab Leaderboard).
export function ChessLeaderboardPane({ leaderboard, leaderboardMeta, myUserId, onViewProfile, actions }) {
  return (
    <div className="cm-leaderboard-pane">
      {leaderboardMeta.myEntry && (
        <div className="cm-my-rank-banner">
          <span>Peringkatmu Saat Ini: <strong>#{leaderboardMeta.myEntry.rank}</strong></span>
          <span>Rating: <strong>{leaderboardMeta.myEntry.rating} Elo</strong> · Win Rate {leaderboardMeta.myEntry.winRate}%</span>
        </div>
      )}

      {leaderboard.length === 0 ? (
        <p className="cm-empty-state">
          Belum ada pemain di papan peringkat Chess Master. Mainkan pertandingan pertamamu!
        </p>
      ) : (
        <div className="cm-table-wrap">
          <table className="cm-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Pemain</th>
                <th>Rating</th>
                <th>Match</th>
                <th>Win Rate</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map(entry => (
                <tr
                  key={entry.userId}
                  className={entry.userId === myUserId ? 'is-me' : ''}
                  onClick={() => onViewProfile?.(entry.userId)}
                >
                  <td className="cm-table__rank">#{entry.rank}</td>
                  <td>
                    <div className="cm-table__player">
                      <PlayerAvatar player={entry} size={30} />
                      <strong>{entry.name}</strong>
                    </div>
                  </td>
                  <td>
                    <strong className="cm-elo-pill">{entry.rating}</strong>
                  </td>
                  <td>{entry.totalGames}</td>
                  <td>{entry.winRate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {leaderboardMeta.totalPages > 1 && (
        <div className="cm-pagination">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={leaderboardMeta.page <= 1}
            onClick={() => actions.loadLeaderboardPage(leaderboardMeta.page - 1)}
          >
            &lt; Sebelumnya
          </button>
          <span>
            Halaman {leaderboardMeta.page} / {leaderboardMeta.totalPages}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={leaderboardMeta.page >= leaderboardMeta.totalPages}
            onClick={() => actions.loadLeaderboardPage(leaderboardMeta.page + 1)}
          >
            Berikutnya &gt;
          </button>
        </div>
      )}
    </div>
  );
}

// Panel riwayat pertandingan di lobby Chess Master (tab Riwayat).
export function ChessHistoryPane({ currentUser, myUserId, recentMatches, actions }) {
  return (
    <div className="cm-history-pane">
      {!currentUser ? (
        <p className="cm-empty-state">Silakan masuk untuk melihat riwayat pertandingan caturmu.</p>
      ) : recentMatches.length === 0 ? (
        <p className="cm-empty-state">Belum ada riwayat pertandingan yang selesai.</p>
      ) : (
        <div className="cm-history-list">
          {recentMatches.map(item => {
            const isWhite = item.whitePlayer?.userId === myUserId;
            const opponent = isWhite ? item.blackPlayer : item.whitePlayer;
            const myWin = item.winnerId === myUserId;
            const isDrawMatch = !item.winnerId || item.result === '1/2-1/2';
            const ratingDelta = isWhite ? item.whiteRatingChange : item.blackRatingChange;

            return (
              <div key={item.id} className="cm-history-item">
                <div className="cm-history-item__left">
                  <span
                    className={`cm-outcome-badge ${
                      myWin ? 'is-win' : isDrawMatch ? 'is-draw' : 'is-loss'
                    }`}
                  >
                    {myWin ? 'MENANG' : isDrawMatch ? 'REMIS' : 'KALAH'}
                  </span>
                  <div>
                    <div className="cm-history-item__vs">
                      <strong>vs {opponent?.name || 'Lawan'}</strong>
                      <span className={`cm-color-badge cm-color-badge--${isWhite ? 'w' : 'b'}`}>
                        {isWhite ? 'Putih' : 'Hitam'}
                      </span>
                      <span className="cm-tc-pill">{item.timeControl}</span>
                    </div>
                    <div className="cm-history-item__meta">
                      <span>{formatResultReason(item.resultReason)}</span>
                      <span>· {item.movesCount || 0} langkah</span>
                      <span>· Durasi {formatDuration(item.durationSeconds)}</span>
                    </div>
                  </div>
                </div>

                <div className="cm-history-item__right">
                  <strong
                    className={`cm-rating-delta ${
                      ratingDelta > 0 ? 'is-pos' : ratingDelta < 0 ? 'is-neg' : ''
                    }`}
                  >
                    {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta || 0} Elo
                  </strong>
                  <div className="cm-history-item__btns">
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => actions.openReplay(item.id)}
                    >
                      🔍 Review Permainan
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => actions.downloadPgn(item.id)}
                    >
                      PGN
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}