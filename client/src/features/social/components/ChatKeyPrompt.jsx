import React, { useId, useState } from 'react';

// Banner untuk membuka kunci chat terenkripsi. Password hanya dipakai untuk membuka atau membuat kunci dan tidak disimpan.
// status: locked (perlu password), loading, error.
export default function ChatKeyPrompt({ chatKey, onUnlock }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputId = useId();
  const status = chatKey?.status;

  if (!status || status === 'idle' || status === 'ready') return null;

  if (status === 'loading') {
    return (
      <p className="state-msg" role="status">
        <span className="spinner" aria-hidden="true" /> Membuka kunci chat...
      </p>
    );
  }

  const submit = async e => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    try {
      await onUnlock(password);
      setPassword('');
    } catch (err) {
      setError(err.message || 'Gagal membuka kunci chat.');
    } finally {
      setBusy(false);
    }
  };

  const message = error || (status === 'error' || status === 'locked' ? chatKey.error : '');

  return (
    <form className="chat-key-prompt" onSubmit={submit} aria-labelledby={`${inputId}-title`}>
      <p id={`${inputId}-title`}>
        <strong>Masukkan password untuk membuka chat</strong>
      </p>
      <p className="muted">Pesan terenkripsi hanya bisa dibaca setelah kunci chat dibuka dengan password login kamu.</p>
      <div className="field">
        <label htmlFor={inputId}>Password</label>
        <input
          id={inputId}
          type="password"
          className="input"
          value={password}
          onChange={e => setPassword(e.target.value)}
          autoComplete="current-password"
          disabled={busy}
        />
      </div>
      {message && (
        <p className="alert alert--error" role="alert">
          {message}
        </p>
      )}
      <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !password}>
        {busy ? 'Membuka...' : 'Buka chat'}
      </button>
    </form>
  );
}
