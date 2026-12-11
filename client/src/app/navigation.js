import { gameModeUrl, getInitialGameModeFromUrl } from '../seo';
import { runBackHandler } from '../backHandlers';

// Membuat fungsi navigasi: pindah game/dialog dan menambah entri riwayat browser (dipakai App lewat useCallback).
export function createNavigateTo({ navCur, roomRef, expectingPop, setGameMode, setModal }) {
  return ({ mode = navCur.current.mode, modal: nextModal = null }) => {
    const cur = navCur.current;
    if (cur.mode === mode && cur.modal === nextModal) return;
    navCur.current = { mode, modal: nextModal };
    setGameMode(mode);
    setModal(nextModal);
    const st = window.history.state?.playgo ? window.history.state : null;
    const back = st?.back;
    if (back && back.mode === mode && (back.modal || null) === nextModal) {
      expectingPop.current = true;
      window.history.back();
      return;
    }
    // Selama di room URL ?room= dipertahankan; dialog tidak menambah entri di atas dialog lain
    const url = roomRef.current.inRoom ? window.location.pathname + window.location.search : gameModeUrl(mode);
    const entry = { playgo: true, mode, modal: nextModal, back: cur.modal ? back || null : cur };
    if (cur.modal) window.history.replaceState(entry, '', url);
    else window.history.pushState(entry, '', url);
  };
}

// Menyambungkan Back/Forward browser ke state aplikasi. Mengembalikan fungsi pembersih listener.
export function attachHistorySync({ navCur, roomRef, expectingPop, setGameMode, setModal, setInitialChatFriendId, setLeaveRequest }) {
  const st = window.history.state?.playgo ? window.history.state : {};
  window.history.replaceState({ ...st, playgo: true, mode: navCur.current.mode, modal: null }, '');

  const apply = st => {
    navCur.current = { mode: st.mode || 'hub', modal: st.modal || null };
    setGameMode(st.mode || 'hub');
    setModal(st.modal || null);
    if (st.modal !== 'friends') setInitialChatFriendId('');
  };
  const onPopState = e => {
    const st = e.state?.playgo ? e.state : { mode: getInitialGameModeFromUrl(), modal: null };
    if (expectingPop.current) {
      expectingPop.current = false;
      apply(st);
      return;
    }
    const r = roomRef.current;
    const cur = navCur.current;
    // Back ditahan: kembalikan entri yang baru saja dilewati
    const restore = url =>
      window.history.pushState({ playgo: true, mode: cur.mode, modal: cur.modal, back: st }, '', url);
    if (r.profileOpen) {
      r.closeProfile();
      restore(r.currentUrl);
      return;
    }
    // Layar bertingkat di dalam halaman (chat teman, detail grup) kembali ke daftarnya dulu
    if (runBackHandler()) {
      restore(r.currentUrl);
      return;
    }
    if (cur.modal) {
      apply(st);
      return;
    }
    if (r.inGame || r.inQuizBattle || r.inChessBattle || r.inSnakesBattle) {
      restore(r.currentUrl);
      if (r.inGame) setLeaveRequest(n => n + 1);
      return;
    }
    if (r.inLobby || r.inQuizRoom || r.inChessRoom || r.inSnakesRoom) {
      // Back dari lobby = keluar room, tetap di halaman game yang sama
      if (r.inLobby) r.leaveLudo();
      else if (r.inQuizRoom) r.leaveQuiz();
      else if (r.inChessRoom) r.leaveChess();
      else r.leaveSnakes();
      restore(gameModeUrl(cur.mode));
      return;
    }
    apply(st);
  };
  window.addEventListener('popstate', onPopState);
  return () => window.removeEventListener('popstate', onPopState);
}