import React, { useEffect, useState } from 'react';
import Modal from '../../../shared/components/Modal';
import { sound } from '../../../shared/audio/sound';
import { storage } from '../../../shared/utils/storage';

const RATING_LABELS = {
  1: 'Kurang Memuaskan',
  2: 'Perlu Banyak Perbaikan',
  3: 'Cukup Baik',
  4: 'Seru & Menyenangkan!',
  5: 'Luar Biasa Sempurna!'
};

const GAME_OPTIONS = [
  { value: 'general', label: 'Platform PlayGo Secara Umum' },
  { value: 'ludo', label: 'Ludo Nusantara' },
  { value: 'quiz', label: 'Monster Quiz' },
  { value: 'chess', label: 'Catur Nusantara (Chess Master)' },
  { value: 'snakes', label: 'Ular Tangga' },
  { value: 'echo', label: 'ECHO: Your Little Friend' },
  { value: 'echo_runner', label: 'ECHO Mini-Game: Dash Runner' },
  { value: 'echo_car_race', label: 'ECHO Mini-Game: Balap Mobil' }
];

function StarGlyph({ filled }) {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

export default function FeedbackModal({
  isOpen,
  onClose,
  user,
  authToken,
  defaultGameType = 'general',
  source = 'home_button',
  onSubmitted
}) {
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [gameType, setGameType] = useState(defaultGameType || 'general');
  const [guestName, setGuestName] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedItem, setSubmittedItem] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setRating(0);
    setHoverRating(0);
    setGameType(defaultGameType || 'general');
    setGuestName('');
    setComment('');
    setError('');
    setSubmittedItem(null);
  }, [isOpen, defaultGameType]);

  const activeRating = hoverRating || rating;

  const handleSubmit = async e => {
    e.preventDefault();
    if (submitting) return;
    if (!rating || rating < 1 || rating > 5) {
      setError('Pilih rating bintang 1 sampai 5 terlebih dahulu ya!');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const token = authToken || storage.get('token');
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          rating,
          comment: comment.trim(),
          gameType,
          source,
          ...(user ? {} : { playerName: guestName.trim() })
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        setError(data.error || 'Gagal mengirim masukan. Silakan coba lagi.');
        setSubmitting(false);
        return;
      }

      sound.playClick();
      setSubmittedItem(data.item || { rating });
      setSubmitting(false);
      onSubmitted?.(data.item);
    } catch {
      setError('Koneksi bermasalah. Pastikan terhubung lalu coba kirim lagi.');
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="sm"
      title={submittedItem ? 'Terima Kasih!' : 'Beri Rating & Saran'}
      subtitle={
        submittedItem
          ? 'Masukanmu sudah diterima tim PlayGo'
          : source === 'post_game_modal'
            ? 'Gimana pengalamanmu main barusan? Ratingmu sangat berarti!'
            : 'Bantu PlayGo jadi makin seru lewat rating, saran, atau kritikmu.'
      }
    >
      {submittedItem ? (
        <div className="feedback-thanks" role="status">
          <div className="feedback-thanks__stars" aria-label={`Rating ${submittedItem.rating} dari 5 bintang`}>
            {[1, 2, 3, 4, 5].map(n => (
              <span key={n} className={n <= (submittedItem.rating || rating) ? 'feedback-star--active' : 'feedback-star--muted'}>
                ★
              </span>
            ))}
          </div>
          <p className="feedback-thanks__text">
            Terima kasih banyak sudah meluangkan waktu! Semua saran &amp; kritikmu langsung masuk ke tim pengembang PlayGo secara realtime.
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => {
              sound.playClick();
              onClose?.();
            }}
          >
            Tutup &amp; Lanjut Main
          </button>
        </div>
      ) : (
        <form className="feedback-form" onSubmit={handleSubmit}>
          <div className="feedback-rating-box">
            <div className="feedback-stars" role="radiogroup" aria-label="Pilih rating bintang 1 sampai 5">
              {[1, 2, 3, 4, 5].map(star => {
                const filled = star <= activeRating;
                return (
                  <button
                    key={star}
                    type="button"
                    role="radio"
                    aria-checked={rating === star}
                    aria-label={`${star} bintang — ${RATING_LABELS[star]}`}
                    className={`feedback-star-btn ${filled ? 'is-filled' : ''}`}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => {
                      sound.playClick();
                      setRating(star);
                      setError('');
                    }}
                  >
                    <StarGlyph filled={filled} />
                  </button>
                );
              })}
            </div>
            <div className="feedback-label" aria-live="polite">
              {activeRating ? `${activeRating}/5 — ${RATING_LABELS[activeRating]}` : 'Ketuk bintang untuk memberi nilai'}
            </div>
          </div>

          <div className="feedback-field">
            <label className="feedback-field__label" htmlFor="playgo-feedback-game">
              Game yang Dinilai
            </label>
            <select
              id="playgo-feedback-game"
              className="input"
              value={gameType}
              onChange={e => setGameType(e.target.value)}
            >
              {GAME_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {!user && (
            <div className="feedback-field">
              <label className="feedback-field__label" htmlFor="playgo-feedback-name">
                Nama Kamu (Opsional)
              </label>
              <input
                id="playgo-feedback-name"
                type="text"
                className="input"
                maxLength={60}
                placeholder="Tamu PlayGo"
                value={guestName}
                onChange={e => setGuestName(e.target.value)}
              />
            </div>
          )}

          <div className="feedback-field">
            <label className="feedback-field__label" htmlFor="playgo-feedback-comment">
              Saran &amp; Kritik (Opsional)
            </label>
            <textarea
              id="playgo-feedback-comment"
              className="input feedback-textarea"
              rows={4}
              maxLength={1000}
              placeholder="Ceritakan hal yang kamu suka, fitur yang diinginkan, atau kendala saat bermain..."
              value={comment}
              onChange={e => setComment(e.target.value)}
            />
            <div className="feedback-char-count muted">
              {comment.length}/1000 karakter
            </div>
          </div>

          {error && (
            <p className="alert alert--error" role="alert">
              {error}
            </p>
          )}

          <div className="feedback-actions">
            <button
              type="button"
              className="btn btn--secondary"
              disabled={submitting}
              onClick={() => {
                sound.playClick();
                onClose?.();
              }}
            >
              Nanti Saja
            </button>
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'Mengirim...' : 'Kirim Masukan'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
