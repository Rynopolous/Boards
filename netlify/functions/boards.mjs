import { requireAdmin } from "../../lib/auth.mjs";
import { handle, json } from "../../lib/util.mjs";
import { housekeepAndNotify } from "../../lib/orders.mjs";
import { boardView, gameView, loadCore } from "../../lib/snapshot.mjs";

export default handle(async (req, context) => {
  const me = requireAdmin(req);
  await housekeepAndNotify(context);
  const { boards, orders, events, games } = await loadCore();
  const shown = boards.filter((b) => !b.hidden);
  const gameIds = new Set(shown.map((b) => b.game_id));
  return json({
    me,
    boards: shown.map((b) => boardView(b, orders, events, { admin: true })),
    games: Object.fromEntries(games.filter((g) => gameIds.has(g.id)).map((g) => [g.id, gameView(events, g)])),
  });
});

export const config = { path: "/api/boards", method: "GET" };
