import { q } from "../../lib/db.mjs";
import { housekeepAndNotify, publicOrder } from "../../lib/orders.mjs";
import { bad, handle, json } from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const code = String(context.params.code || "").toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) return bad("Unknown order.", 404);
  await housekeepAndNotify(context);
  const [order] = await q(`SELECT * FROM orders WHERE code = $1`, [code]);
  if (!order) return bad("Unknown order.", 404);
  return json({ order: publicOrder(order) });
});

export const config = {
  path: "/api/order/:code",
  method: "GET",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 },
};
