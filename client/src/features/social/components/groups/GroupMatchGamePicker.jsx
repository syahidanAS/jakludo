import Icon from '../../../../shared/components/Icon';
import { sound } from '../../../../shared/audio/sound';
import monsterQuizLogo from '../../../../assets/monster-quiz-logo.webp';
import snakesLaddersLogo from '../../../../assets/snakes-ladders-logo.webp';

// Pilihan game saat membuat match grup (JakLudo, Monster Quiz, Ular Tangga).
export default function GroupMatchGamePicker({ groupName, onCancel, onSelect }) {
  return (
    <div className="group-game-picker card card--focus" role="region" aria-label="Pilih game untuk Match Grup">
      <div className="group-game-picker__head">
        <div>
          <strong>Pilih Game untuk Match Grup</strong>
          <p className="muted">Kode room akan otomatis dikirim ke chat grup {groupName}.</p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            sound.playClick();
            onCancel();
          }}
        >
          Batal
        </button>
      </div>
      <div className="group-game-picker__grid">
        <button
          type="button"
          className="group-game-picker__option"
          onClick={() => onSelect('ludo')}
        >
          <span className="group-game-picker__icon" aria-hidden="true">
            <Icon name="dice" size={26} />
          </span>
          <span className="group-game-picker__meta">
            <strong>JakLudo</strong>
            <span className="badge badge--brand">2–4 Pemain · Board Game</span>
            <span className="muted">Adu strategi dadu, zona aman, dan item spesial bersama anggota grup.</span>
          </span>
        </button>

        <button
          type="button"
          className="group-game-picker__option"
          onClick={() => onSelect('quiz')}
        >
          <span className="group-game-picker__icon group-game-picker__icon--quiz" aria-hidden="true">
            <img src={monsterQuizLogo} alt="" width="44" height="44" />
          </span>
          <span className="group-game-picker__meta">
            <strong>Monster Quiz Battle</strong>
            <span className="badge badge--info">2–3 Pemain (Maks 3 Orang) · RPG Trivia</span>
            <span className="muted">Jawab soal pengetahuan &amp; matematika dalam 15 detik untuk menyerang monster lawan!</span>
          </span>
        </button>

        <button
          type="button"
          className="group-game-picker__option"
          onClick={() => onSelect('snakes')}
        >
          <span className="group-game-picker__icon group-game-picker__icon--quiz" aria-hidden="true">
            <img src={snakesLaddersLogo} alt="" width="44" height="44" />
          </span>
          <span className="group-game-picker__meta">
            <strong>Ular Tangga</strong>
            <span className="badge badge--success">2–4 Pemain · Board Game Klasik</span>
            <span className="muted">Naiki tangga, hindari ular, dan kejar kotak 100 lebih dulu bersama anggota grup!</span>
          </span>
        </button>
      </div>
    </div>
  );
}