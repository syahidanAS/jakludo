// Route room aktif milik pemain. Ditaruh di platform karena nanti membaca beberapa game sekaligus.

const ludo = require('../modules/ludo');
const { requireUser } = require('../modules/users');

function registerActiveRoomsRoutes(api) {
  // Room yang masih aktif milik user (dibuat atau diikuti, termasuk yang sudah OUT agar tetap bisa menonton)
  api.get('/rooms/active', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const list = [];
    for (const r of ludo.rooms.values()) {
      if (r.winner) continue;
      const me = r.players.find(p => p.userId === user.id);
      if (!me) continue;
      list.push({
        code: r.code,
        started: r.started,
        isCreator: r.creatorUserId === user.id,
        isOut: Boolean(me.isOut),
        myColor: me.color,
        players: r.players.map(p => ({
          name: p.name,
          color: p.color,
          isBot: p.organicBot ? false : !!p.isBot,
          connected: !!p.isBot || !!p.connected,
          isOut: !!p.isOut
        })),
        updatedAt: r.updatedAt || 0
      });
    }
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ success: true, rooms: list });
  });
}

module.exports = { registerActiveRoomsRoutes };
