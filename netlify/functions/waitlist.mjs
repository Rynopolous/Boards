import { requireAdmin } from "../../lib/auth.mjs";
import { q } from "../../lib/db.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { ADMINS, HttpError, cleanName, handle, json, normalizePhone, readJson, siteUrl } from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const me = requireAdmin(req);
  const body = await readJson(req);
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const phone = normalizePhone(body.phone);
  const wanted = Math.min(10, Math.max(1, Number(body.squaresWanted) || 1));
  const seller = ADMINS[body.seller] ? body.seller : me;
  if (!firstName || !lastName) throw new HttpError(400, "Enter a first and last name.");
  if (!phone) throw new HttpError(400, "Enter a 10-digit US phone number.");
  const board = (await q(`SELECT * FROM boards WHERE id = $1 AND NOT hidden`, [Number(body.boardId) || 2]))[0];
  if (!board) throw new HttpError(404, "That board doesn't exist.");
  if (board.status === "open") throw new HttpError(409, `${board.name} is open now. Add their squares on its tab.`);
  if (board.status === "locked") throw new HttpError(409, `${board.name} is closed.`);

  const existing = await q(`SELECT id FROM waitlist WHERE board_id = $1 AND phone = $2 AND status <> 'removed'`, [board.id, phone]);
  if (existing.length) {
    await q(`UPDATE waitlist SET squares_wanted = $2, first_name = $3, last_name = $4 WHERE id = $1`, [existing[0].id, wanted, firstName, lastName]);
    return json({ ok: true, updated: true });
  }
  await q(
    `INSERT INTO waitlist (board_id, first_name, last_name, phone, squares_wanted, seller) VALUES ($1,$2,$3,$4,$5,$6)`,
    [board.id, firstName, lastName, phone, wanted, seller]
  );
  const send = notifyAdmins(
    `${board.name} waitlist: ${firstName} ${lastName[0]}.`,
    `${firstName} ${lastName} wants ${wanted} square(s) on ${board.name}.`,
    { url: `${siteUrl(context)}/admin.html#waitlist`, tags: "clipboard" }
  );
  context.waitUntil ? context.waitUntil(send) : await send;
  return json({ ok: true }, 201);
});

export const config = {
  path: "/api/waitlist",
  method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 10 },
};
