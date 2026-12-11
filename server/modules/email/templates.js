'use strict';

// Template email transaksional PlayGo. Semua nilai dinamis wajib di-escape (nama/username
// berasal dari input pengguna) agar tidak ada HTML injection di kotak masuk penerima.

const DEFAULT_PUBLIC_URL = 'https://playgo.devgate.my.id';
const DEFAULT_LOGO_PATH = '/playgo-logo.jpg';

const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function publicBaseUrl(override = '') {
  const custom = String(override || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(custom)) return custom;
  const raw = String(process.env.PUBLIC_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(raw) ? raw : DEFAULT_PUBLIC_URL;
}

function resolveLogoUrl(payload = {}, base = publicBaseUrl(payload?.platformUrl)) {
  const customLogo = String(payload?.logoUrl || '').trim();
  if (/^https?:\/\//i.test(customLogo)) return customLogo;
  return `${base}${DEFAULT_LOGO_PATH}`;
}

function sanitizeSubjectPart(value, maxLen = 60) {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function initials(name, username) {
  const source = String(name || username || '').trim();
  const cleaned = source.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'PG';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return words[0].slice(0, 2).toUpperCase();
}

function playerCardHtml({ avatarText, display, username, statusLabel }) {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 20px;background:#f8faff;border:1px solid #dbe4ff;border-radius:14px">
      <tr>
        <td style="padding:16px 18px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td width="56" valign="middle" style="width:56px;padding-right:14px">
                <div style="width:48px;height:48px;line-height:48px;text-align:center;border-radius:24px;background-color:#2563eb;background:linear-gradient(135deg,#2563eb 0%,#4f46e5 100%);color:#ffffff;font-size:17px;font-weight:800;letter-spacing:0.5px">${escapeHtml(avatarText)}</div>
              </td>
              <td valign="middle">
                <div style="font-size:16px;font-weight:700;color:#0f172a;line-height:1.3">${escapeHtml(display)}</div>
                ${username ? `<div style="margin-top:2px;font-size:13px;color:#475569">@${escapeHtml(username)}</div>` : ''}
                <div style="margin-top:6px;display:inline-block;padding:3px 10px;border-radius:999px;background:#e0e7ff;color:#1e40af;font-size:11px;font-weight:700">${escapeHtml(statusLabel)}</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;
}

function gameHighlightsHtml() {
  const games = ['JakLudo', 'Chess Master', 'Ular Tangga', 'Monster Quiz'];
  const pills = games
    .map(
      name =>
        `<span style="display:inline-block;margin:4px 4px 0 0;padding:5px 11px;border-radius:999px;background:#f1f5f9;border:1px solid #e2e8f0;color:#334155;font-size:12px;font-weight:600">${escapeHtml(name)}</span>`
    )
    .join('');
  return `
    <div style="margin:20px 0 6px;padding-top:16px;border-top:1px dashed #e2e8f0">
      <div style="font-size:12px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:6px">Pilihan Game di PlayGo</div>
      <div>${pills}</div>
    </div>`;
}

function layout({ preheader, badge, heading, bodyHtml, ctaLabel, ctaUrl, logoUrl, platformUrl, footerNote }) {
  const safePlatformUrl = platformUrl || DEFAULT_PUBLIC_URL;
  const safeCtaUrl = ctaUrl || safePlatformUrl;
  const safeLogoUrl = logoUrl || `${safePlatformUrl}${DEFAULT_LOGO_PATH}`;
  const footerText =
    footerNote ||
    'Email ini dikirim otomatis oleh sistem PlayGo karena ada aktivitas pertemanan pada akunmu. Jika kamu tidak mengenal pengirim atau tidak merasa melakukan aktivitas ini, silakan abaikan email ini atau tolak permintaannya di aplikasi.';

  return `<!DOCTYPE html>
<html lang="id" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2ff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#eef2ff">${escapeHtml(preheader)}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef2ff;padding:28px 12px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:20px;border:1px solid #dde3f4;overflow:hidden;box-shadow:0 12px 30px rgba(30,58,138,0.08)">
          <tr>
            <td align="center" style="background-color:#1d4ed8;background:linear-gradient(135deg,#1e3a8a 0%,#2563eb 52%,#4f46e5 100%);padding:26px 24px 24px;text-align:center">
              <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 14px">
                <tr>
                  <td align="center" style="background-color:#ffffff;border-radius:16px;padding:10px 18px;box-shadow:0 6px 18px rgba(15,23,42,0.18)">
                    <a href="${escapeHtml(safePlatformUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">
                      <img src="${escapeHtml(safeLogoUrl)}" alt="PlayGo" width="156" height="104" style="display:block;width:156px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;border-radius:10px">
                    </a>
                  </td>
                </tr>
              </table>
              ${badge ? `<div style="display:inline-block;padding:4px 12px;border-radius:999px;background:rgba(255,255,255,0.18);border:1px solid rgba(255,255,255,0.28);color:#e0e7ff;font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;margin-bottom:10px">${escapeHtml(badge)}</div>` : ''}
              <h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:800;color:#ffffff">${escapeHtml(heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 12px">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:10px 28px 24px">
              <table role="presentation" cellpadding="0" cellspacing="0" align="center">
                <tr>
                  <td align="center" style="border-radius:12px;background-color:#2563eb;background:linear-gradient(135deg,#2563eb 0%,#4f46e5 100%)">
                    <a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px">${escapeHtml(ctaLabel)}</a>
                  </td>
                </tr>
              </table>
              <div style="margin-top:12px;font-size:12px;color:#64748b;line-height:1.5">
                Atau buka langsung melalui tautan berikut:<br>
                <a href="${escapeHtml(safeCtaUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;word-break:break-all">${escapeHtml(safeCtaUrl)}</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.6">
              ${escapeHtml(footerText)}<br>
              <span style="display:inline-block;margin-top:6px"><a href="${escapeHtml(safePlatformUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;font-weight:600;text-decoration:none">PlayGo Platform</a> &bull; ${escapeHtml(safePlatformUrl)}</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function displayName(name, username) {
  const n = String(name || '').trim();
  const u = String(username || '').trim();
  if (n && u) return `${n} (@${u})`;
  return n || (u ? `@${u}` : 'Pemain PlayGo');
}

const TEMPLATES = {
  // Dikirim ke pengguna yang ditambahkan sebagai teman
  friend_request(payload) {
    const reqName = String(payload.requesterName || '').trim();
    const reqUsername = String(payload.requesterUsername || '').trim();
    const from = displayName(reqName, reqUsername);
    const greet = String(payload.recipientName || '').trim() || 'Pemain PlayGo';
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const logoUrl = resolveLogoUrl(payload, platformUrl);
    const shortName = sanitizeSubjectPart(reqName || reqUsername || 'Seseorang', 60) || 'Seseorang';
    const subject = `${shortName} ingin berteman denganmu di PlayGo`;

    const card = playerCardHtml({
      avatarText: initials(reqName, reqUsername),
      display: reqName || (reqUsername ? `@${reqUsername}` : 'Pemain PlayGo'),
      username: reqUsername,
      statusLabel: 'Menunggu persetujuanmu'
    });

    const bodyHtml = `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1e293b">Hai <strong>${escapeHtml(greet)}</strong>,</p>
      <p style="margin:0 0 6px;font-size:15px;line-height:1.6;color:#334155"><strong>${escapeHtml(from)}</strong> baru saja mengirimkan permintaan pertemanan kepadamu di PlayGo.</p>
      ${card}
      <p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#334155">Klik tombol di bawah untuk menuju platform PlayGo dan menerima permintaan pertemanan ini agar kalian bisa langsung mabar bareng.</p>
      ${gameHighlightsHtml()}`;

    const text = [
      `Hai ${greet},`,
      '',
      `${from} mengirimkan permintaan pertemanan kepadamu di PlayGo.`,
      'Buka PlayGo untuk menerima permintaan ini dan langsung main bareng:',
      platformUrl,
      '',
      'Pilihan Game di PlayGo: JakLudo, Chess Master, Ular Tangga, Monster Quiz.',
      '',
      '---',
      'Email ini dikirim otomatis oleh PlayGo karena ada aktivitas pertemanan di akunmu.',
      'Abaikan email ini atau tolak permintaannya jika kamu tidak mengenal pengirim.'
    ].join('\n');

    return {
      subject,
      html: layout({
        preheader: `${from} ingin berteman denganmu di PlayGo`,
        badge: 'Notifikasi Pertemanan',
        heading: 'Permintaan Pertemanan Baru',
        bodyHtml,
        ctaLabel: 'Buka PlayGo & Lihat Permintaan',
        ctaUrl: platformUrl,
        logoUrl,
        platformUrl
      }),
      text
    };
  },

  // Dikirim ke pengguna yang dulu mengirim permintaan, saat permintaannya diterima
  friend_accepted(payload) {
    const accName = String(payload.accepterName || '').trim();
    const accUsername = String(payload.accepterUsername || '').trim();
    const by = displayName(accName, accUsername);
    const greet = String(payload.recipientName || '').trim() || 'Pemain PlayGo';
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const logoUrl = resolveLogoUrl(payload, platformUrl);
    const shortName = sanitizeSubjectPart(accName || accUsername || 'Temanmu', 60) || 'Temanmu';
    const subject = `${shortName} menerima permintaan pertemananmu di PlayGo`;

    const card = playerCardHtml({
      avatarText: initials(accName, accUsername),
      display: accName || (accUsername ? `@${accUsername}` : 'Teman PlayGo'),
      username: accUsername,
      statusLabel: 'Sekarang berteman'
    });

    const bodyHtml = `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1e293b">Hai <strong>${escapeHtml(greet)}</strong>,</p>
      <p style="margin:0 0 6px;font-size:15px;line-height:1.6;color:#334155">Kabar baik! <strong>${escapeHtml(by)}</strong> telah menerima permintaan pertemananmu di PlayGo.</p>
      ${card}
      <p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#334155">Sekarang kalian sudah terhubung, bisa saling chat, dan mengundang satu sama lain ke room permainan.</p>
      ${gameHighlightsHtml()}`;

    const text = [
      `Hai ${greet},`,
      '',
      `Kabar baik! ${by} telah menerima permintaan pertemananmu di PlayGo.`,
      'Sekarang kalian bisa saling chat dan mengundang ke room permainan lewat PlayGo:',
      platformUrl,
      '',
      'Pilihan Game di PlayGo: JakLudo, Chess Master, Ular Tangga, Monster Quiz.',
      '',
      '---',
      'Email ini dikirim otomatis oleh PlayGo karena ada aktivitas pertemanan di akunmu.'
    ].join('\n');

    return {
      subject,
      html: layout({
        preheader: `${by} sekarang menjadi temanmu di PlayGo`,
        badge: 'Pertemanan Diterima',
        heading: 'Permintaan Pertemanan Diterima',
        bodyHtml,
        ctaLabel: 'Main Bareng di PlayGo',
        ctaUrl: platformUrl,
        logoUrl,
        platformUrl
      }),
      text
    };
  },

  // Email transaksional verifikasi akun untuk pendaftar manual (non-Google)
  email_verification(payload) {
    const recipientName = String(payload.recipientName || payload.username || '').trim() || 'Pemain PlayGo';
    const username = String(payload.username || '').trim();
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const logoUrl = resolveLogoUrl(payload, platformUrl);
    const verifyUrl = String(payload.verifyUrl || platformUrl).trim();
    const expiresHours = Math.max(1, Number(payload.expiresHours || 24));
    const subject = 'Verifikasi akun PlayGo kamu';

    const accountBadge = username ? `@${username}` : recipientName;
    const bodyHtml = `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1e293b">Hai <strong>${escapeHtml(recipientName)}</strong>,</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#334155">Terima kasih telah mendaftar di <strong>PlayGo</strong> dengan akun <strong>${escapeHtml(accountBadge)}</strong>. Satu langkah lagi sebelum kamu bisa masuk dan bermain bersama teman: konfirmasi alamat email ini melalui tombol di bawah.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:14px">
        <tr>
          <td style="padding:14px 16px;font-size:13px;line-height:1.6;color:#475569">
            <strong style="color:#0f172a">Informasi Keamanan Akun</strong><br>
            Tautan verifikasi ini hanya berlaku selama <strong>${expiresHours} jam</strong> dan dapat digunakan satu kali untuk mengaktifkan akunmu.
          </td>
        </tr>
      </table>
      ${gameHighlightsHtml()}`;

    const text = [
      `Hai ${recipientName},`,
      '',
      `Terima kasih telah mendaftar di PlayGo (${accountBadge}).`,
      'Klik atau buka tautan berikut di browser untuk memverifikasi alamat email dan langsung masuk ke PlayGo:',
      verifyUrl,
      '',
      `Catatan: Tautan verifikasi berlaku selama ${expiresHours} jam.`,
      '',
      '---',
      'Email ini dikirim otomatis oleh PlayGo karena ada pendaftaran akun baru menggunakan alamat email ini.',
      'Jika kamu tidak merasa mendaftar, silakan abaikan email ini.'
    ].join('\n');

    return {
      subject,
      html: layout({
        preheader: `Konfirmasi alamat email akun ${accountBadge} untuk mulai bermain di PlayGo.`,
        badge: 'Verifikasi Akun',
        heading: 'Konfirmasi Alamat Email Kamu',
        bodyHtml,
        ctaLabel: 'Verifikasi Email & Masuk PlayGo',
        ctaUrl: verifyUrl,
        logoUrl,
        platformUrl,
        footerNote:
          'Email ini dikirim otomatis oleh sistem PlayGo karena kamu mendaftarkan akun menggunakan alamat email ini. Jika kamu tidak merasa melakukan pendaftaran, silakan abaikan email ini.'
      }),
      text
    };
  },

  // Pengumuman resmi periode event Weekly Rewards ke pemain terdaftar
  weekly_rewards_campaign(payload) {
    const greet = sanitizeSubjectPart(payload.recipientName || 'Pemain PlayGo', 60) || 'Pemain PlayGo';
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const logoUrl = resolveLogoUrl(payload, platformUrl);
    const eventName =
      sanitizeSubjectPart(payload.eventName || 'PlayGo Weekly Rewards', 90) || 'PlayGo Weekly Rewards';
    const periodText = String(payload.periodText || '2 Desember 2026 – 9 Desember 2026').trim();
    const dailyResetTime = String(payload.dailyResetTime || '00:00 WIB').trim();
    const unsubscribeUrl = String(payload.unsubscribeUrl || `${platformUrl}/api/email/unsubscribe`).trim();
    const rouletteHighlight = String(
      payload.rouletteHighlight || '1 putaran gratis setiap hari dengan peluang Coins dan Diamonds'
    ).trim();
    const streakHighlight = String(
      payload.streakHighlight || 'Catat kehadiran 7 hari beruntun sepanjang periode event'
    ).trim();
    const mysteryBoxHighlight = String(
      payload.mysteryBoxHighlight || 'Terbuka di Hari ke-7 berisi Coins, Diamonds, atau Skin JakLudo'
    ).trim();

    const subject = `${eventName}: Jadwal 2–9 Desember 2026 di PlayGo`;
    const preheader = `Periode event berlangsung ${periodText}. Putar Daily Roulette dan lengkapi streak 7 hari langsung di PlayGo.`;

    const html = `<!DOCTYPE html>
<html lang="id" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#231f1b;-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f4efe6">${escapeHtml(preheader)}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4efe6;padding:28px 12px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background-color:#ffffff;border-radius:16px;border:1px solid #e2d9c8;overflow:hidden">
          <!-- Masthead -->
          <tr>
            <td style="background-color:#231f1b;padding:24px 28px;border-bottom:4px solid #ea580c">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td valign="middle" style="padding-right:16px">
                    <a href="${escapeHtml(platformUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-block;background-color:#ffffff;padding:6px 10px;border-radius:10px">
                      <img src="${escapeHtml(logoUrl)}" alt="PlayGo" width="108" height="72" style="display:block;width:108px;height:auto;border:0;outline:none;border-radius:6px">
                    </a>
                  </td>
                  <td valign="middle" align="right">
                    <div style="display:inline-block;padding:5px 11px;border-radius:6px;background-color:#383029;border:1px solid #594b3f;color:#fed7aa;font-size:11px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase">Pembaruan Event</div>
                    <div style="margin-top:6px;font-size:12px;color:#d6cbbd">${escapeHtml(periodText)}</div>
                  </td>
                </tr>
              </table>
              <h1 style="margin:20px 0 0;font-size:22px;line-height:1.3;font-weight:800;color:#fffaf1">${escapeHtml(eventName)}</h1>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:26px 28px 8px">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#231f1b">Halo <strong>${escapeHtml(greet)}</strong>,</p>
              <p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#4a423a">
                Periode <strong>Weekly Rewards</strong> di platform PlayGo telah dijadwalkan untuk tanggal <strong>${escapeHtml(periodText)}</strong>. Selama periode berlangsung, akunmu dapat mengikuti rangkaian hadiah harian langsung dari halaman utama PlayGo.
              </p>

              <!-- Metadata Ringkas -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;background-color:#fbf8f2;border:1px solid #e6decb;border-radius:12px">
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #ece5d5;font-size:13px;color:#6e6256;width:40%">Periode Event</td>
                  <td style="padding:14px 16px;border-bottom:1px solid #ece5d5;font-size:13px;font-weight:700;color:#231f1b">${escapeHtml(periodText)}</td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #ece5d5;font-size:13px;color:#6e6256">Reset Harian</td>
                  <td style="padding:14px 16px;border-bottom:1px solid #ece5d5;font-size:13px;font-weight:700;color:#231f1b">Setiap hari pukul ${escapeHtml(dailyResetTime)}</td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;font-size:13px;color:#6e6256">Game Terhubung</td>
                  <td style="padding:14px 16px;font-size:13px;font-weight:700;color:#231f1b">JakLudo, Chess Master, Ular Tangga, Monster Quiz</td>
                </tr>
              </table>

              <div style="font-size:12px;font-weight:800;color:#6e6256;text-transform:uppercase;letter-spacing:0.6px;margin:0 0 10px">Rangkaian Fitur Hadiah</div>

              <!-- 3-Row Editorial Feature Table -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
                <tr>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5;width:38px;font-size:13px;font-weight:800;color:#ea580c">01 /</td>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5">
                    <div style="font-size:14px;font-weight:700;color:#231f1b">Daily Roulette</div>
                    <div style="margin-top:2px;font-size:13.5px;line-height:1.5;color:#574d43">${escapeHtml(rouletteHighlight)}</div>
                  </td>
                </tr>
                <tr>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5;width:38px;font-size:13px;font-weight:800;color:#ea580c">02 /</td>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5">
                    <div style="font-size:14px;font-weight:700;color:#231f1b">Weekly Login Streak (7 Hari)</div>
                    <div style="margin-top:2px;font-size:13.5px;line-height:1.5;color:#574d43">${escapeHtml(streakHighlight)}</div>
                  </td>
                </tr>
                <tr>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5;border-bottom:1px solid #ece5d5;width:38px;font-size:13px;font-weight:800;color:#ea580c">03 /</td>
                  <td valign="top" style="padding:12px 0;border-top:1px solid #ece5d5;border-bottom:1px solid #ece5d5">
                    <div style="font-size:14px;font-weight:700;color:#231f1b">Weekly Mystery Box</div>
                    <div style="margin-top:2px;font-size:13.5px;line-height:1.5;color:#574d43">${escapeHtml(mysteryBoxHighlight)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA -->
          <tr>
            <td align="center" style="padding:22px 28px 26px">
              <table role="presentation" cellpadding="0" cellspacing="0" align="center">
                <tr>
                  <td align="center" style="border-radius:10px;background-color:#ea580c">
                    <a href="${escapeHtml(platformUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14.5px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">Buka Event di PlayGo</a>
                  </td>
                </tr>
              </table>
              <div style="margin-top:12px;font-size:12px;color:#6e6256;line-height:1.5">
                Alamat resmi platform: <a href="${escapeHtml(platformUrl)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:underline">${escapeHtml(platformUrl)}</a>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:18px 28px 22px;background-color:#fbf8f2;border-top:1px solid #e6decb;font-size:12px;color:#6e6256;line-height:1.6">
              Anda menerima pemberitahuan ini karena alamat email ini terdaftar pada akun PlayGo. Seluruh perolehan hadiah selama event tercatat aman di akun dan dapat digunakan di JakLudo maupun game PlayGo lainnya.<br>
              <span style="display:inline-block;margin-top:8px">
                <a href="${escapeHtml(platformUrl)}" target="_blank" rel="noopener noreferrer" style="color:#4a423a;font-weight:600;text-decoration:none">PlayGo</a>
                &nbsp;&bull;&nbsp;
                <a href="${escapeHtml(unsubscribeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#6e6256;text-decoration:underline">Berhenti menerima email informasi event</a>
              </span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const text = [
      `${eventName}`,
      `Periode Event: ${periodText}`,
      '',
      `Halo ${greet},`,
      '',
      `Periode Weekly Rewards di PlayGo berlangsung pada ${periodText} (reset harian ${dailyResetTime}).`,
      '',
      'Rangkaian Fitur Hadiah:',
      `1. Daily Roulette: ${rouletteHighlight}`,
      `2. Weekly Login Streak (7 Hari): ${streakHighlight}`,
      `3. Weekly Mystery Box: ${mysteryBoxHighlight}`,
      '',
      'Masuk ke PlayGo untuk melihat jadwal dan membuka Weekly Rewards:',
      platformUrl,
      '',
      '---',
      'Email ini dikirim kepada pengguna terdaftar di PlayGo.',
      'Berhenti menerima email informasi event: ' + unsubscribeUrl
    ].join('\n');

    return { subject, html, text };
  },

  // Pengenalan game baru ECHO: Your Little Friend (format surat personal ringan agar masuk Kotak Masuk Utama)
  echo_launch_campaign(payload = {}) {
    const greet = String(payload.recipientName || '').trim() || 'Pemain PlayGo';
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const echoUrl = `${platformUrl}/?game=echo`;
    const subject =
      sanitizeSubjectPart(payload.subject, 140) ||
      'Halo, ECHO: Your Little Friend sudah aktif di akun PlayGo kamu';
    const customIntro = String(payload.introText || '').trim();

    const introHtml = customIntro
      ? `<p style="margin:0 0 14px">${escapeHtml(customIntro)}</p>`
      : `<p style="margin:0 0 14px">
           Kami baru saja mengaktifkan game terbaru di akun PlayGo kamu, namanya <strong>ECHO: Your Little Friend</strong>.
         </p>
         <p style="margin:0 0 14px">
           Di sini kamu bisa mengadopsi teman kecil virtual yang hidup dan ekspresif langsung dari browser. Kamu bisa menyuapinya makan dan minum saat lapar, mengusap perutnya sampai tertawa geli, merawatnya hingga tumbuh besar berevolusi tiap bulan, sampai bermain Lompat Taman dan Balap Mobil 2 Pemain bareng teman PlayGo lain.
         </p>`;

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px 16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1f2937">
  <div style="max-width:560px;margin:0 auto">
    <p style="margin:0 0 14px">Halo ${escapeHtml(greet)},</p>
    ${introHtml}
    <p style="margin:0 0 14px">Yang bisa langsung kamu coba hari ini di ECHO:</p>
    <ul style="margin:0 0 16px;padding-left:20px">
      <li style="margin-bottom:6px">Adopsi dan rawat Echo kecilmu (beri makan daging, nasi, sayur, minum air, atau usap perutnya).</li>
      <li style="margin-bottom:6px">Ikuti pertumbuhannya bulan demi bulan hingga 5 tahap evolusi.</li>
      <li style="margin-bottom:6px">Main mini-game Lompat Taman dan Balap Mobil 2 Pemain secara realtime dengan teman PlayGo.</li>
      <li>Jelajahi Whispering Forest hingga Moonlit Lake sambil mengoleksi Memory Album.</li>
    </ul>
    <p style="margin:0 0 16px">
      Kalau mau langsung kenalan dengan teman kecilmu, kamu bisa membukanya di sini:<br>
      <a href="${escapeHtml(echoUrl)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline">${escapeHtml(echoUrl)}</a>
    </p>
    <p style="margin:0 0 14px">
      Kalau ada masukan atau kendala saat mencoba, cukup balas email ini ya.
    </p>
    <p style="margin:0;color:#4b5563">
      Salam,<br>
      Tim PlayGo
    </p>
  </div>
</body>
</html>`;

    const text = [
      `Halo ${greet},`,
      '',
      customIntro ||
        'Kami baru saja mengaktifkan game terbaru di akun PlayGo kamu, namanya ECHO: Your Little Friend. Di sini kamu bisa mengadopsi teman kecil virtual langsung dari browser — menyuapinya makan dan minum, mengusap perutnya sampai tertawa geli, merawatnya berevolusi tiap bulan, hingga main Lompat Taman dan Balap Mobil 2 Pemain bareng teman PlayGo lain.',
      '',
      'Yang bisa langsung kamu coba hari ini di ECHO:',
      '- Adopsi dan rawat Echo kecilmu (makan, minum, usap perut kegelian).',
      '- Ikuti pertumbuhannya bulan demi bulan hingga 5 tahap evolusi.',
      '- Main mini-game Lompat Taman dan Balap Mobil 2 Pemain realtime dengan teman PlayGo.',
      '- Jelajahi Whispering Forest hingga Moonlit Lake sambil mengoleksi Memory Album.',
      '',
      'Kamu bisa langsung membukanya lewat link ini:',
      echoUrl,
      '',
      'Kalau ada masukan atau kendala saat mencoba, cukup balas email ini ya.',
      '',
      'Salam,',
      'Tim PlayGo'
    ].join('\n');

    return { subject, html, text };
  },

  // Permintaan rating, kritik & saran game PlayGo (format surat personal ringan agar masuk Kotak Masuk Utama)
  feedback_request_campaign(payload = {}) {
    const greet = String(payload.recipientName || '').trim() || 'Pemain PlayGo';
    const platformUrl = publicBaseUrl(payload.platformUrl);
    const feedbackUrl = `${platformUrl}/?feedback=1`;
    const subject =
      sanitizeSubjectPart(payload.subject, 140) ||
      'Boleh minta pendapatmu sebentar soal game PlayGo?';
    const customIntro = String(payload.introText || '').trim();

    const introHtml = customIntro
      ? `<p style="margin:0 0 14px">${escapeHtml(customIntro)}</p>`
      : `<p style="margin:0 0 14px">
           Terima kasih sudah mampir dan bermain di <strong>PlayGo</strong>! Kami ingin terus membuat game seperti Ludo Nusantara, Monster Quiz, Catur Nusantara, Ular Tangga, dan ECHO: Your Little Friend jadi makin seru dan nyaman dimainkan.
         </p>
         <p style="margin:0 0 14px">
           Kalau kamu punya waktu sekitar 30 detik, boleh bantu beri <strong>rating bintang (1–5)</strong> serta tuliskan <strong>kritik atau saranmu</strong> untuk PlayGo?
         </p>`;

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px 16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#1f2937">
  <div style="max-width:560px;margin:0 auto">
    <p style="margin:0 0 14px">Halo ${escapeHtml(greet)},</p>
    ${introHtml}
    <p style="margin:0 0 14px">Kamu bisa ceritakan apa saja ke kami, misalnya:</p>
    <ul style="margin:0 0 16px;padding-left:20px">
      <li style="margin-bottom:6px">Kenyamanan dan kelancaran saat bermain di HP atau desktop.</li>
      <li style="margin-bottom:6px">Ide fitur, mode permainan, atau mini-game baru yang kamu inginkan.</li>
      <li>Kritik maupun kendala apa pun yang sempat kamu temui di dalam game.</li>
    </ul>
    <p style="margin:0 0 16px">
      Kamu bisa langsung mengisi rating &amp; masukan lewat halaman resmi PlayGo di sini:<br>
      <a href="${escapeHtml(feedbackUrl)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline">${escapeHtml(feedbackUrl)}</a>
    </p>
    <p style="margin:0 0 14px">
      Setiap masukanmu akan langsung kami baca. Kamu juga boleh langsung membalas email ini jika lebih nyaman cerita di sini.
    </p>
    <p style="margin:0;color:#4b5563">
      Salam hangat,<br>
      Tim PlayGo
    </p>
  </div>
</body>
</html>`;

    const text = [
      `Halo ${greet},`,
      '',
      customIntro ||
        'Terima kasih sudah mampir dan bermain di PlayGo! Kami ingin terus membuat Ludo Nusantara, Monster Quiz, Catur Nusantara, Ular Tangga, dan ECHO: Your Little Friend jadi makin seru. Kalau ada waktu sekitar 30 detik, boleh bantu beri rating bintang (1-5) serta tulis kritik atau saranmu?',
      '',
      'Kamu bisa ceritakan apa saja ke kami, misalnya:',
      '- Kenyamanan dan kelancaran saat bermain di HP atau desktop.',
      '- Ide fitur, mode permainan, atau mini-game baru yang kamu inginkan.',
      '- Kritik maupun kendala apa pun yang sempat kamu temui di dalam game.',
      '',
      'Isi rating & masukan langsung di sini:',
      feedbackUrl,
      '',
      'Setiap masukanmu akan langsung kami baca. Kamu juga boleh membalas email ini secara langsung.',
      '',
      'Salam hangat,',
      'Tim PlayGo'
    ].join('\n');

    return { subject, html, text };
  }
};

const EMAIL_TYPES = Object.freeze(Object.keys(TEMPLATES));

function renderEmail(type, payload = {}) {
  const tpl = TEMPLATES[type];
  if (!tpl) throw new Error(`Template email "${type}" tidak dikenal.`);
  return tpl(payload || {});
}

module.exports = {
  renderEmail,
  EMAIL_TYPES,
  escapeHtml,
  publicBaseUrl,
  resolveLogoUrl,
  DEFAULT_PUBLIC_URL,
  DEFAULT_LOGO_PATH
};
