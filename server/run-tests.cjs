const { spawnSync } = require('node:child_process');

// Keep local database, payment, mail, and URL settings out of the test process.
const env = Object.fromEntries(
  ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP']
    .filter(key => process.env[key] !== undefined)
    .map(key => [key, process.env[key]])
);
env.NODE_ENV = 'test';

const result = spawnSync(process.execPath, [
  '--test', '--test-concurrency=1', ...process.argv.slice(2)
], { env, stdio: 'inherit' });
if (result.error) console.error(result.error);
process.exitCode = result.status ?? 1;
