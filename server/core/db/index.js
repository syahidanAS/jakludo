// Pintu masuk core/db: pool Postgres, antrean query, registri state, dan lokasi file data.
// Modul domain memakai ini untuk query, transaksi, dan cadangan lokal; tidak boleh mengimpor berkas lain.
'use strict';

const paths = require('./paths');
const pool = require('./pool');
const state = require('./state');

module.exports = {
  DATA_DIR: paths.DATA_DIR,
  DB_FILE: paths.DB_FILE,
  LOCAL_STATE_FILE: paths.LOCAL_STATE_FILE,
  execPg: pool.execPg,
  execPgTransaction: pool.execPgTransaction,
  runPg: pool.runPg,
  runPgTransaction: pool.runPgTransaction,
  getPool: pool.getPool,
  isLocalMode: pool.isLocalMode,
  isClosed: pool.isClosed,
  attachPool: pool.attachPool,
  reopen: pool.reopen,
  markInitialized: pool.markInitialized,
  isInitialized: pool.isInitialized,
  getStatus: pool.getStatus,
  flush: pool.flush,
  close: pool.close,
  registerStateSlice: state.registerStateSlice,
  registerHydrator: state.registerHydrator,
  seedDefaults: state.seedDefaults,
  loadLocalDump: state.loadLocalDump,
  buildDump: state.buildDump,
  persistLocalFallback: state.persistLocalFallback,
  hydrate: state.hydrate
};
