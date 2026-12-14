// Helper murni grup sosial: tidak menyentuh React atau state.

export const ROLE_LABELS = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member'
};

export const ROLE_BADGE_CLASS = {
  owner: 'badge badge--brand',
  admin: 'badge badge--info',
  member: 'badge'
};

export const MEDAL_ICONS = { 1: 'medal-1', 2: 'medal-2', 3: 'medal-3' };

export function formatTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function previewLastMessage(msg) {
  if (!msg) return 'Belum ada percakapan';
  const sender = msg.sender?.name ? `${msg.sender.name}: ` : '';
  if (msg.type === 'system') return msg.text || 'Info grup';
  if (msg.type === 'match') {
    const gName =
      msg.match?.gameType === 'quiz'
        ? 'Monster Quiz Battle'
        : msg.match?.gameType === 'snakes'
        ? 'Ular Tangga'
        : 'JakLudo';
    return `${sender}Match ${gName} (${msg.match?.code || 'Room'})`;
  }
  if (msg.type === 'image') return `${sender}[Foto]${msg.text ? ` — ${msg.text}` : ''}`;
  if (msg.type === 'audio') return `${sender}[Pesan suara]`;
  return `${sender}${msg.text}`;
}