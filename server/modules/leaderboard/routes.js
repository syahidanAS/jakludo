// Route leaderboard global dan leaderboard grup. requireUser dan getGroupLeaderboard diterima dari
// bootstrap/routes.js lewat argumen `deps`, supaya modul ini tidak mengimpor modules/users dan modules/social/store
// dan tidak masuk siklus impor.

const repo = require('./repository');
const { asyncRoute } = require('../../core/http/routeHelpers');

function registerLeaderboardRoutes(api, { users, social }) {
  const { requireUser } = users;

  api.get('/leaderboard', asyncRoute(async (req, res) => {
    const groupId = typeof req.query.groupId === 'string' && req.query.groupId.trim()
      ? req.query.groupId.trim()
      : null;

    if (groupId) {
      const user = requireUser(req, res);
      if (!user) return;
      const result = await social.getGroupLeaderboard(groupId, user.id);
      if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });
      return res.json({ success: true, groupId, leaderboard: result.leaderboard, ludoKing: null });
    }

    const leaderboard = await repo.queryGlobalLeaderboard();
    const ludoKing = leaderboard[0] && leaderboard[0].isLudoKing ? leaderboard[0] : null;
    res.json({ success: true, leaderboard, ludoKing });
  }));
}

module.exports = { registerLeaderboardRoutes };
