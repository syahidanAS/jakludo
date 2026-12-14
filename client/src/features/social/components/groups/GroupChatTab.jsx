import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../../shared/components/Icon';
import VoiceNotePlayer, { formatDuration } from '../VoiceNotePlayer';
import { ChatReplyBanner, ChatReplyButton, ChatReplyQuote, useSocialChatReply } from '../ChatReplyParts';
import { sound } from '../../../../shared/audio/sound';
import { compressImage, MAX_VOICE_DURATION_MS, startVoiceRecording } from '../media';
import snakesLaddersLogo from '../../../../assets/snakes-ladders-logo.webp';
import { UserAvatar } from './GroupAvatars';
import { formatTime } from '../../groupUtils';
import ChatRoomInviteCard from '../ChatRoomInviteCard';
import { parseRoomInviteLink } from '../../../../shared/utils/roomInviteLink';

export default function GroupChatTab({ groupId, currentUser, social, onJoinMatch, onViewProfile }) {
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [error, setError] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');

  // State rekaman suara
  const [recording, setRecording] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const recorderRef = useRef(null);
  const recordTimerRef = useRef(null);

  const listRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const lastMediaRefetchRef = useRef(0);
  const stickToBottomRef = useRef(true);
  const {
    replyTarget,
    setReplyTarget,
    highlightedId,
    registerItemRef,
    startReply,
    clearReply,
    jumpToMessage
  } = useSocialChatReply(inputRef);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);

  const fetchInitialMessages = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await social.actions.getMessages(groupId);
      setMessages(res.messages);
      setHasMore(res.hasMore);
      stickToBottomRef.current = true;
      scrollToBottom();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [groupId, social.actions, scrollToBottom]);

  useEffect(() => {
    fetchInitialMessages();
  }, [fetchInitialMessages]);

  // Bersihkan perekam suara jika keluar tab / komponen ditutup
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
    };
  }, []);

  // Terima pesan baru dari socket secara langsung
  useEffect(() => {
    return social.subscribeGroupEvents((event, payload) => {
      if (event === 'group:message' && payload?.groupId === groupId) {
        setMessages(prev => {
          if (prev.some(m => m.id === payload.id)) return prev;
          return [...prev, payload];
        });
        if (stickToBottomRef.current || payload.sender?.userId === currentUser?.id) {
          scrollToBottom();
        }
      }
    });
  }, [groupId, currentUser?.id, social, scrollToBottom]);

  const onScrollList = () => {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distance < 80;
  };

  const loadOlder = async () => {
    if (loadingOlder || !hasMore || messages.length === 0) return;
    const oldestId = messages[0]?.id;
    if (!oldestId) return;
    sound.playClick();
    setLoadingOlder(true);
    setError('');
    const el = listRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;
    try {
      const res = await social.actions.getMessages(groupId, oldestId);
      setMessages(prev => {
        const existingIds = new Set(prev.map(m => m.id));
        const older = res.messages.filter(m => !existingIds.has(m.id));
        return [...older, ...prev];
      });
      setHasMore(res.hasMore);
      requestAnimationFrame(() => {
        if (el) {
          el.scrollTop = el.scrollHeight - prevScrollHeight;
        }
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingOlder(false);
    }
  };

  // Jika presigned URL foto/audio kedaluwarsa (±10 menit), muat ulang daftar pesan
  const handleMediaError = useCallback(() => {
    const now = Date.now();
    if (now - lastMediaRefetchRef.current < 15000) return;
    lastMediaRefetchRef.current = now;
    social.actions
      .getMessages(groupId)
      .then(res => {
        setMessages(res.messages);
        setHasMore(res.hasMore);
      })
      .catch(() => {});
  }, [groupId, social.actions]);

  const appendMessage = useCallback(
    msg => {
      if (!msg?.id) return;
      setMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
      scrollToBottom();
    },
    [scrollToBottom]
  );

  const onSendText = async e => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || sending || uploadingMedia) return;
    sound.playClick();
    setSending(true);
    setError('');
    try {
      const msg = await social.actions.sendMessage(groupId, clean, replyTarget?.id || null);
      setText('');
      setReplyTarget(null);
      appendMessage(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const onSelectPhoto = async e => {
    const rawFile = e.target.files?.[0];
    e.target.value = '';
    if (!rawFile || uploadingMedia) return;
    sound.playClick();
    setUploadingMedia(true);
    setError('');
    try {
      const compressed = await compressImage(rawFile);
      const caption = text.trim();
      const msg = await social.actions.sendMedia(groupId, {
        file: compressed.file,
        kind: 'image',
        text: caption,
        replyToId: replyTarget?.id || null
      });
      if (caption) setText('');
      setReplyTarget(null);
      appendMessage(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingMedia(false);
    }
  };

  const sendRecordedVoice = useCallback(async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecording(false);
    setUploadingMedia(true);
    setError('');
    try {
      const result = await rec.stop();
      if (!result) return;
      const caption = text.trim();
      const msg = await social.actions.sendMedia(groupId, {
        file: result.file,
        kind: 'audio',
        durationMs: result.durationMs,
        text: caption,
        replyToId: replyTarget?.id || null
      });
      if (caption) setText('');
      setReplyTarget(null);
      appendMessage(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingMedia(false);
      setRecordElapsedMs(0);
    }
  }, [groupId, text, replyTarget, setReplyTarget, social.actions, appendMessage]);

  const onStartVoice = async () => {
    if (recording || uploadingMedia) return;
    sound.playClick();
    setError('');
    try {
      const rec = await startVoiceRecording({
        onMaxDuration: () => {
          sendRecordedVoice();
        }
      });
      recorderRef.current = rec;
      setRecording(true);
      setRecordElapsedMs(0);
      recordTimerRef.current = setInterval(() => {
        if (recorderRef.current) {
          setRecordElapsedMs(recorderRef.current.getElapsedMs());
        }
      }, 250);
    } catch (err) {
      setError(err.message);
    }
  };

  const onCancelVoice = () => {
    sound.playClick();
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    setRecording(false);
    setRecordElapsedMs(0);
  };

  return (
    <div className="group-chat">
      <div className="group-chat__messages" ref={listRef} onScroll={onScrollList}>
        {hasMore && (
          <div className="group-chat__more">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={loadingOlder}
              onClick={loadOlder}
            >
              {loadingOlder ? 'Memuat...' : 'Muat pesan sebelumnya'}
            </button>
          </div>
        )}

        {loading && messages.length === 0 ? (
          <p className="state-msg" role="status">
            <span className="spinner" aria-hidden="true" /> Memuat obrolan...
          </p>
        ) : messages.length === 0 ? (
          <p className="state-msg muted">Belum ada pesan di grup ini. Sapa anggota grup sekarang!</p>
        ) : (
          messages.map(msg => {
            if (msg.type === 'system') {
              return (
                <div key={msg.id} className="gmsg gmsg--system">
                  <span>{msg.text}</span>
                </div>
              );
            }

            const isMe = currentUser && msg.sender?.userId === currentUser.id;
            const isHighlighted = highlightedId !== null && String(highlightedId) === String(msg.id);
            const roomInvite = msg.type === 'text' ? parseRoomInviteLink(msg.text) : null;

            if (msg.type === 'match') {
              const matchCode = msg.match?.code;
              const matchGameType =
                msg.match?.gameType === 'quiz'
                  ? 'quiz'
                  : msg.match?.gameType === 'snakes'
                  ? 'snakes'
                  : 'ludo';
              const matchGameName =
                matchGameType === 'quiz'
                  ? 'Monster Quiz Battle'
                  : matchGameType === 'snakes'
                  ? 'Ular Tangga'
                  : 'JakLudo';
              return (
                <div
                  key={msg.id}
                  ref={el => registerItemRef(msg.id, el)}
                  className={`gmsg gmsg--match card ${isHighlighted ? 'gmsg--highlighted' : ''}`}
                >
                  <div className="gmsg__match-info">
                    <span className="gmsg__match-icon" aria-hidden="true">
                      {matchGameType === 'snakes' ? (
                        <img src={snakesLaddersLogo} alt="" width="24" height="24" style={{ borderRadius: 6, objectFit: 'cover' }} />
                      ) : (
                        <Icon name={matchGameType === 'quiz' ? 'swords' : 'dice'} size={22} />
                      )}
                    </span>
                    <div>
                      <strong>
                        {msg.sender?.name || 'Anggota'} membuat Match Grup · {matchGameName}
                      </strong>
                      <p className="muted">
                        {msg.text || `Ayo gabung ke room ${matchGameName} khusus grup ini!`}
                        {matchCode ? (
                          <>
                            {' · Kode '}
                            <span className="code-text">{matchCode}</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                  <div className="gmsg__match-actions">
                    <ChatReplyButton
                      senderName={msg.sender?.name || 'Anggota'}
                      onClick={() => startReply(msg, 'Anggota')}
                    />
                    {matchCode && (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => onJoinMatch(matchCode, matchGameType)}
                      >
                        Gabung match
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            const senderLabel = isMe ? 'Kamu' : msg.sender?.name || 'Anggota';
            return (
              <div
                key={msg.id}
                ref={el => registerItemRef(msg.id, el)}
                className={`gmsg ${isMe ? 'gmsg--me' : 'gmsg--other'} ${isHighlighted ? 'gmsg--highlighted' : ''}`}
              >
                {!isMe && <UserAvatar user={msg.sender} className="social-avatar social-avatar--sm" />}
                <div className="gmsg__row">
                  <div className="gmsg__bubble">
                    <div className="gmsg__meta">
                      {!isMe && msg.sender?.userId && onViewProfile ? (
                        <button
                          type="button"
                          className="user-link"
                          onClick={() => {
                            sound.playClick();
                            onViewProfile(msg.sender.userId);
                          }}
                        >
                          <strong>{msg.sender?.name || 'Anggota'}</strong>
                        </button>
                      ) : (
                        <strong>{senderLabel}</strong>
                      )}
                      {!isMe && msg.sender?.username && (
                        <span className="muted">@{msg.sender.username}</span>
                      )}
                      <time className="gmsg__time muted">{formatTime(msg.createdAt)}</time>
                    </div>

                    <ChatReplyQuote
                      replyTo={msg.replyTo}
                      currentUserId={currentUser?.id}
                      onJump={jumpToMessage}
                    />

                    {msg.type === 'image' && msg.media?.url && (
                      <button
                        type="button"
                        className="gmsg__image-btn"
                        onClick={() => setLightboxUrl(msg.media.url)}
                        aria-label="Perbesar foto"
                      >
                        <img
                          src={msg.media.url}
                          alt={msg.text || 'Foto di chat grup'}
                          loading="lazy"
                          width={msg.media.width || undefined}
                          height={msg.media.height || undefined}
                          className="gmsg__image"
                          onError={handleMediaError}
                        />
                      </button>
                    )}

                    {msg.type === 'audio' && (msg.media?.url || msg.media?.streamUrl) && (
                      <VoiceNotePlayer
                        groupId={groupId}
                        msg={msg}
                        token={social.actions.getToken?.()}
                        onExpiredUrl={handleMediaError}
                      />
                    )}

                    {msg.text && <p className="gmsg__text">{msg.text}</p>}
                    {roomInvite && <ChatRoomInviteCard invite={roomInvite} onJoin={onJoinMatch} />}
                  </div>
                  <ChatReplyButton
                    senderName={senderLabel}
                    onClick={() => startReply(msg, 'Anggota')}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      {error && (
        <p className="alert alert--error group-chat__error" role="alert">
          {error}
        </p>
      )}

      {uploadingMedia && (
        <p className="group-chat__uploading muted" role="status">
          <span className="spinner" aria-hidden="true" /> Mengompres & mengunggah media...
        </p>
      )}

      <ChatReplyBanner
        replyTarget={replyTarget}
        currentUserId={currentUser?.id}
        onCancel={clearReply}
      />

      {recording ? (
        <div className="group-chat__recorder" role="region" aria-label="Perekam pesan suara">
          <span className="recorder-indicator" aria-hidden="true" />
          <span className="recorder-timer">
            <span className="recorder-timer__label">Merekam suara:</span>{' '}
            <span className="recorder-timer__time">
              <strong>{formatDuration(recordElapsedMs)}</strong> / {formatDuration(MAX_VOICE_DURATION_MS)}
            </span>
          </span>
          <div className="recorder-actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={onCancelVoice}>
              Batal
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={sendRecordedVoice}>
              <Icon name="send" size={16} />
              <span>Kirim suara</span>
            </button>
          </div>
        </div>
      ) : (
        <form className="group-chat__composer" onSubmit={onSendText}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={onSelectPhoto}
            tabIndex={-1}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Kirim foto"
            title={
              social.mediaEnabled
                ? 'Kirim foto (otomatis dikompres WebP)'
                : 'Fitur media belum diaktifkan di server'
            }
            disabled={!social.mediaEnabled || uploadingMedia || sending}
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon name="camera" size={20} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Rekam pesan suara"
            title={
              social.mediaEnabled
                ? 'Rekam pesan suara (maks 2 menit)'
                : 'Fitur media belum diaktifkan di server'
            }
            disabled={!social.mediaEnabled || uploadingMedia || sending}
            onClick={onStartVoice}
          >
            <Icon name="mic" size={20} />
          </button>
          <label htmlFor="group-chat-input" className="sr-only">
            Tulis pesan grup
          </label>
          <input
            id="group-chat-input"
            ref={inputRef}
            type="text"
            className="input"
            placeholder={replyTarget ? `Balas ${replyTarget.senderName}...` : 'Tulis pesan...'}
            maxLength={1000}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && replyTarget) {
                e.stopPropagation();
                e.nativeEvent.stopPropagation();
                setReplyTarget(null);
              }
            }}
            disabled={sending}
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={sending || !text.trim()}
          >
            Kirim
          </button>
        </form>
      )}

      {lightboxUrl && (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto"
          onClick={() => setLightboxUrl('')}
        >
          <button
            type="button"
            className="icon-btn lightbox__close"
            aria-label="Tutup foto"
            onClick={() => setLightboxUrl('')}
          >
            <Icon name="close" size={18} />
          </button>
          <img
            src={lightboxUrl}
            alt="Foto ukuran penuh"
            className="lightbox__img"
            onClick={e => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}