import { handle, json } from "../../lib/util.mjs";
import { housekeepAndNotify } from "../../lib/orders.mjs";
import { boardView, gameView, loadCore } from "../../lib/snapshot.mjs";

export default handle(async (req, context) => {
  await housekeepAndNotify(context);
  const { boards, orders, events } = await loadCore();
  return json({
    boards: boards.map((b) => boardView(b, orders, events)),
    game: gameView(events),
  });
});

export const config = { path: "/api/boards", method: "GET" };
