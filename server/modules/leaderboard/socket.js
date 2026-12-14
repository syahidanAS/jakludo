// Event socket leaderboard:get. Dipasang bootstrap/socket.js lewat index.js modul leaderboard.
const repo = require('./repository');
const { on } = require('../../core/realtime/handlers');

function register(_io, socket) {
  on(socket, 'leaderboard:get', () => socket.emit('leaderboard:update', repo.getLeaderboard()));
}

module.exports = { register };
