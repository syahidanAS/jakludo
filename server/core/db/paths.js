// Lokasi file data runtime. Default: server/data, bisa diganti lewat JAKLUDO_DATA_DIR.
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.JAKLUDO_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'jakludo.db');
const LOCAL_STATE_FILE = path.join(DATA_DIR, 'jakludo-state.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

module.exports = { DATA_DIR, DB_FILE, LOCAL_STATE_FILE };
