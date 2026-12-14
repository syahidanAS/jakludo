'use strict';

// CLI seeder kampanye Weekly Rewards periode 2 Desember 2026 – 9 Desember 2026 (WIB) serta pemicu Email Blast.
// Logika kampanye ada di modules/weeklyRewards/seeder.js (dipakai juga oleh admin). File ini hanya menyiapkan
// env dan state (bootstrap, satu kali), lalu menjalankan CLI.
//
// Penggunaan CLI:
//   node server/scripts/weeklyRewardsSeeder.js                     # Seed/aktifkan kampanye 2–9 Des 2026 saja
//   node server/scripts/weeklyRewardsSeeder.js --dry-run           # Pratinjau email blast & jumlah penerima
//   node server/scripts/weeklyRewardsSeeder.js --test-email=a@b.c  # Kirim 1 email uji coba
//   node server/scripts/weeklyRewardsSeeder.js --blast             # Seed + kirim email blast ke semua pemain

const appConfig = require('../core/config');
const { loadDotEnv } = require('../core/config/env');
// Muat .env sebelum modul mana pun membaca process.env (DATA_DIR dihitung saat require).
loadDotEnv();
const coreDb = require('../core/db');
const { seedWeeklyRewardsDec2026Campaign, DEC_2026_START_AT, DEC_2026_END_AT } = require('../modules/weeklyRewards/seeder');

async function runCli() {
  if (!appConfig.runtime.isTest) {
    loadDotEnv();
  }
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const shouldBlast = args.includes('--blast');
  const testArg = args.find(a => a.startsWith('--test-email='));
  const testEmail = testArg ? testArg.slice('--test-email='.length).trim() : '';

  const bootstrap = require('../bootstrap/state');
  const emailQueue = require('../modules/email/queue');
  const emailNotifications = require('../modules/email/notifications');

  await bootstrap.init(appConfig.runtime.isTest ? { env: {} } : {});

  const seeded = await seedWeeklyRewardsDec2026Campaign();
  console.log(
    `[SEEDER] Kampanye ${seeded.campaign.id} (${seeded.created ? 'dibuat & dipublikasikan' : 'sudah ada'}) | status efektif: ${seeded.campaign.effectiveStatus} | periode: ${DEC_2026_START_AT} s/d ${DEC_2026_END_AT}`
  );

  if (dryRun || testEmail || shouldBlast) {
    const blastRes = await emailNotifications.enqueueWeeklyRewardsBlast({
      campaign: seeded.campaign,
      triggeredBy: 'cli_seeder',
      dryRun,
      testEmail
    });
    console.log('[EMAIL BLAST]', JSON.stringify({ ...blastRes, preview: blastRes.preview ? { subject: blastRes.preview.subject } : undefined }, null, 2));

    if (!dryRun && (blastRes.enqueued || 0) > 0) {
      emailQueue.startWorker();
      await emailQueue.processDue();
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
  }

  await coreDb.close();
}

if (require.main === module) {
  runCli().catch(err => {
    console.error('[SEEDER FATAL]', err);
    process.exit(1);
  });
}
