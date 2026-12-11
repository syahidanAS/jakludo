import React from 'react';
import Dice3D from '../../../../shared/game-ui/Dice3D';
import TurnTimer from '../../../../shared/game-ui/TurnTimer';
import Icon from '../../../../shared/components/Icon';
import PlayerAvatar from '../../../../shared/components/PlayerAvatar';
import { sound } from '../../../../shared/audio/sound';

const REACTIONS = ['🎲', '🔥', '👏', '😂', '😭', '👑'];

// Status giliran yang dibacakan pembaca layar dan ditampilkan di bawah dadu
function turnStatus({ room, isTurn, currentTurnPlayer, movablePawns }) {
  const name = currentTurnPlayer?.name || 'pemain';
  if (room.pendingShield) {
    const owner = room.players.find(p => p.id === room.pendingShield.playerId);
    if (room.pendingShield.source === 'skinShield') {
      return `Menunggu ${owner?.name || 'pemain'} mengonfirmasi skill Anti-Eliminasi...`;
    }
    return `Menunggu ${owner?.name || 'pemain'} memutuskan memakai perisai...`;
  }
  if (room.animatingMove) return isTurn ? 'Bidakmu sedang melangkah...' : `${name} sedang melangkah...`;
  if (room.rolling) return isTurn ? 'Mengocok dadu...' : `${name} mengocok dadu...`;
  if (!isTurn) return `Giliran ${name}`;
  if (room.dice === null) return 'Giliranmu. Lempar dadu!';
  if (movablePawns.length === 0) return `Dapat ${room.dice}, tidak ada langkah. Giliran berpindah...`;
  if (room.dice === 6) return 'Dapat 6, ketuk bidak di papan. Setelah ini kamu lempar lagi.';
  return `Dapat ${room.dice}. Ketuk bidak di papan yang mau jalan.`;
}

const INVISIBLE_TONE = {
  ruby_crystal: 'ruby',
  fire_phoenix: 'phoenix',
  legendary_diamond: 'diamond'
};

const SHIELD_TONE = {
  galaxy_purple: 'galaxy',
  fire_phoenix: 'phoenix',
  legendary_diamond: 'diamond'
};

function hintHeadingForSkin(skin) {
  const key = skin?.assetKey || skin?.id || (typeof skin === 'string' ? skin : '');
  if (key === 'fire_phoenix') return { icon: '🔥', label: 'Hint Fire Phoenix' };
  if (key === 'legendary_diamond') return { icon: '💎', label: 'Hint Legendary Diamond' };
  return { icon: '🌊', label: 'Hint Ocean Blue' };
}

const riskTone = risk => (risk === 0 ? 'safe' : risk < 25 ? 'low' : 'high');

// Hasil Radar Ancaman: risiko tiap pilihan langkah (setelah dadu dilempar) dan bidak yang sudah di papan
function RadarResult({ radar }) {
  if (!radar) return <p className="skin-radar-box__sub">Memindai papan...</p>;
  const moves = [...(radar.moves || [])].sort((a, b) => a.risk - b.risk);
  const pawns = radar.pawns || [];
  if (moves.length === 0 && pawns.length === 0) {
    return <p className="skin-radar-box__sub">Belum ada bidakmu di jalur, tidak ada yang terancam.</p>;
  }
  return (
    <div className="skin-radar-box__result">
      {moves.length > 0 && (
        <div>
          <span className="skin-radar-box__label">Pilihan langkah (dadu {radar.dice})</span>
          <ul className="skin-radar-list">
            {moves.map(m => (
              <li key={`m${m.pawnIdx}`} className={`skin-radar-row is-${riskTone(m.risk)}`}>
                <span>Bidak {m.pawnIdx + 1} jalan</span>
                <strong>{m.risk === 0 ? 'Aman' : `${m.risk}% dimakan`}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pawns.length > 0 && (
        <div>
          <span className="skin-radar-box__label">Posisi sekarang</span>
          <ul className="skin-radar-list">
            {pawns.map(p => (
              <li key={`p${p.pawnIdx}`} className={`skin-radar-row is-${riskTone(p.risk)}`}>
                <span>Bidak {p.pawnIdx + 1}</span>
                <strong>{p.risk === 0 ? 'Aman' : `${p.risk}% dimakan`}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Panel giliran: dadu, aksi utama, mode menonton saat OUT, reaksi, serta tombol chat & skor. Bidak dipilih langsung di papan.
export default function TurnPanel({ room, me = null, isTurn, canAct, currentTurnPlayer, movablePawns, moveHints = null, radar = null, unreadChats, actions, onOpenChat, onOpenScores }) {
  const status = turnStatus({ room, isTurn, currentTurnPlayer, movablePawns });
  const hintItems = moveHints?.active && !room.animatingMove ? (moveHints.displayList || []) : [];
  const invisibleSkill = me?.skinSkills?.invisible || null;
  const shieldSkill = me?.skinSkills?.antiElimination || null;
  const radarSkill = me?.skinSkills?.hint || null;
  // Radar boleh dipakai sebelum atau sesudah melempar dadu, selama giliran sendiri
  const canUseRadar = isTurn && !room.rolling && !room.animatingMove && !room.pendingShield;
  const skinKey = me?.equippedSkin?.assetKey || me?.equippedSkin?.id || '';
  const skinName = me?.equippedSkin?.name || 'Skin';
  const invisibleTone = INVISIBLE_TONE[skinKey] || 'gold';
  const shieldTone = SHIELD_TONE[skinKey] || 'emerald';
  const hintHeading = hintHeadingForSkin(me?.equippedSkin);

  return (
    <section className={`turn-panel card ${isTurn ? 'is-my-turn card--focus' : ''}`} aria-label="Giliran">
      {me?.isOut && (
        <p className="alert" role="status" style={{ background: 'rgba(14, 165, 233, 0.14)', color: 'var(--text)', marginBottom: '10px' }}>
          👀 <strong>Mode Menonton</strong> — Kamu telah dinyatakan OUT, namun tetap bisa menonton pertandingan dan mengobrol di room.
        </p>
      )}
      <div className="turn-panel__main">
        <Dice3D
          value={room.dice}
          isRolling={room.rolling}
          canRoll={canAct}
          onRoll={actions.rollDice}
          disabled={!canAct}
          playerColor={currentTurnPlayer?.color}
        />
        <div className="turn-panel__side">
          <p className={`turn-panel__who color-${currentTurnPlayer?.color}`}>
            <PlayerAvatar
              avatar={currentTurnPlayer?.avatar}
              name={currentTurnPlayer?.name || ''}
              size={28}
              className="avatar avatar--sm turn-panel__avatar"
              fallback={
                currentTurnPlayer?.isBot ? (
                  <Icon name="bot" size={14} />
                ) : (
                  currentTurnPlayer?.name?.charAt(0).toUpperCase() || '?'
                )
              }
            />
            <span className="dot" style={{ background: 'var(--pc)' }} aria-hidden="true" />
            <span className="turn-panel__who-name">
              {isTurn ? 'Giliranmu' : currentTurnPlayer?.name}
            </span>
          </p>
          <p className="turn-panel__status" aria-live="polite">{status}</p>
          <TurnTimer clock={room.turnClock} isMine={isTurn} />
          {room.blackHoleShiftIn && (
            <p className="turn-panel__hint muted">
              🕳️ Black Hole pindah {room.blackHoleShiftIn === 1 ? 'setelah giliran ini' : `${room.blackHoleShiftIn} giliran lagi`}
            </p>
          )}

          {canAct && (
            <button type="button" className="btn btn--primary btn--lg btn--block" onClick={actions.rollDice}>
              Lempar dadu
            </button>
          )}
        </div>
      </div>

      {invisibleSkill && (
        <div
          className={`skin-invisible-box skin-invisible-box--${invisibleTone}`}
          aria-label={`Skill Invisible ${skinName}`}
        >
          <div className="skin-invisible-box__head">
            <span className="skin-invisible-box__title">👻 Invisible · {skinName}</span>
            <span className="skin-invisible-box__pips" aria-label={`Sisa ${invisibleSkill.charges} dari ${invisibleSkill.max}`}>
              {Array.from({ length: invisibleSkill.max }, (_, idx) => (
                <span
                  key={idx}
                  className={`skin-invisible-pip ${idx < invisibleSkill.charges ? 'is-charged' : ''}`}
                  aria-hidden="true"
                />
              ))}
              <strong className="skin-invisible-box__count">{invisibleSkill.charges}/{invisibleSkill.max}</strong>
            </span>
          </div>
          {invisibleSkill.active ? (
            <p className="skin-invisible-box__active">
              👻 Bidakmu tidak terlihat musuh sampai giliranmu berikutnya (tetap tereliminasi jika kebetulan diinjak).
            </p>
          ) : invisibleSkill.charges > 0 ? (
            <div className="skin-invisible-box__actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={!canAct}
                onClick={() => actions.useSkinInvisible?.()}
              >
                Aktifkan Invisible ({invisibleSkill.charges}/{invisibleSkill.max})
              </button>
              <span className="skin-invisible-box__sub">
                Pakai sebelum lempar dadu · bertahan 1 putaran
              </span>
            </div>
          ) : (
            <p className="skin-invisible-box__sub">
              Kesempatan Invisible di permainan ini sudah habis (0/{invisibleSkill.max}).
            </p>
          )}
        </div>
      )}

      {radarSkill && (
        <div className="skin-radar-box" aria-label={`Radar Ancaman ${skinName}`}>
          <div className="skin-radar-box__head">
            <span className="skin-radar-box__title">📡 Radar Ancaman · {skinName}</span>
            <span className="skin-radar-box__pips" aria-label={`Sisa ${radarSkill.charges} dari ${radarSkill.max}`}>
              {Array.from({ length: radarSkill.max }, (_, idx) => (
                <span key={idx} className={`skin-radar-pip ${idx < radarSkill.charges ? 'is-charged' : ''}`} aria-hidden="true" />
              ))}
              <strong className="skin-radar-box__count">{radarSkill.charges}/{radarSkill.max}</strong>
            </span>
          </div>
          {radarSkill.active ? (
            <RadarResult radar={radar} />
          ) : radarSkill.charges > 0 ? (
            <div className="skin-radar-box__actions">
              <button type="button" className="btn btn--primary btn--sm" disabled={!canUseRadar} onClick={() => actions.useSkinRadar?.()}>
                Aktifkan Radar ({radarSkill.charges}/{radarSkill.max})
              </button>
              <span className="skin-radar-box__sub">Peluang bidakmu dimakan, dihitung dari dadu sebenarnya lawan · 1 giliran</span>
            </div>
          ) : (
            <p className="skin-radar-box__sub">Kesempatan Radar di permainan ini sudah habis (0/{radarSkill.max}).</p>
          )}
        </div>
      )}

      {shieldSkill && (
        <div
          className={`skin-shield-box skin-shield-box--${shieldTone}`}
          aria-label={`Skill Anti-Eliminasi ${skinName}`}
        >
          <div className="skin-shield-box__head">
            <span className="skin-shield-box__title">🛡️ Anti-Eliminasi · {skinName}</span>
            <span className="skin-shield-box__pips" aria-label={`Sisa ${shieldSkill.charges} dari ${shieldSkill.max}`}>
              {Array.from({ length: shieldSkill.max }, (_, idx) => (
                <span
                  key={idx}
                  className={`skin-shield-pip ${idx < shieldSkill.charges ? 'is-charged' : ''}`}
                  aria-hidden="true"
                />
              ))}
              <strong className="skin-shield-box__count">{shieldSkill.charges}/{shieldSkill.max}</strong>
            </span>
          </div>
          <p className="skin-shield-box__sub">
            Tahan injakan lawan (konfirmasi) · +1 saat bidak finish · hanya 1 laga
          </p>
        </div>
      )}

      {hintItems.length > 0 && (
        <div className="ocean-hint-box" aria-label={hintHeading.label}>
          <div className="ocean-hint-box__head">
            <span className="ocean-hint-box__title">{hintHeading.icon} {hintHeading.label}</span>
            <span className="ocean-hint-box__sub">
              {hintItems.length > 1 ? 'Urutan peluang terbaik' : 'Peluang terbaik'}
            </span>
          </div>
          <div className="ocean-hint-list" role="list">
            {hintItems.map(item => (
              <button
                key={`${item.rank}-${item.pawnIdx}`}
                type="button"
                role="listitem"
                className={`ocean-hint-chip ocean-hint-chip--rank-${Math.min(item.rank, 3)}`}
                onClick={() => {
                  sound.playClick();
                  actions.movePawn(item.pawnIdx);
                }}
              >
                <span className="ocean-hint-chip__rank">#{item.rank}</span>
                <strong className="ocean-hint-chip__pawn">{item.label}</strong>
                <span className="ocean-hint-chip__reason">{item.reason}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="turn-panel__toolbar">
        <div className="reaction-row" role="group" aria-label="Kirim reaksi">
          {REACTIONS.map(emoji => (
            <button key={emoji} type="button" className="icon-btn icon-btn--plain" aria-label={`Kirim reaksi ${emoji}`} onClick={() => actions.sendReaction(emoji)}>
              <span aria-hidden="true">{emoji}</span>
            </button>
          ))}
        </div>
        <div className="turn-panel__tools">
          <button type="button" className="icon-btn hide-desktop" aria-label={`Buka obrolan${unreadChats ? `, ${unreadChats} pesan baru` : ''}`} onClick={onOpenChat}>
            <span aria-hidden="true">💬</span>
            {unreadChats > 0 && <span className="count-badge" aria-hidden="true">{unreadChats}</span>}
          </button>
          <button type="button" className="icon-btn" aria-label="Skor dan log permainan" onClick={onOpenScores}>
            <span aria-hidden="true">📊</span>
          </button>
        </div>
      </div>
    </section>
  );
}
