import { q } from "../../lib/db.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { ADMINS, HttpError, cleanName, formatPhone, handle, json, normalizePhone, readJson, siteUrl } from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const body = await readJson(req);
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const phone = normalizePhone(body.phone);
  const wanted = Math.min(10, Math.max(1, Number(body.squaresWanted) || 1));
  const seller = ADMINS[body.seller] ? body.seller : "ryan";
  if (!firstName || !lastName) throw new HttpError(400, "Enter your first and last name.");
  if (!phone) throw new HttpError(400, "Enter a 10-digit US phone number.");

  const existing = await q(`SELECT id FROM waitlist WHERE phone = $1 AND status <> 'removed'`, [phone]);
  if (existing.length) {
    await q(`UPDATE waitlist SET squares_wanted = $2, first_name = $3, last_name = $4 WHERE id = $1`, [existing[0].id, wanted, firstName, lastName]);
    return json({ ok: true, updated: true });
  }
  await q(
    `INSERT INTO waitlist (first_name, last_name, phone, squares_wanted, seller) VALUES ($1,$2,$3,$4,$5)`,
    [firstName, lastName, phone, wanted, seller]
  );
  const send = notifyAdmins(
    `Board 2 waitlist: ${firstName} ${lastName[0]}.`,
    `${firstName} ${lastName} ${formatPhone(phone)} wants ${wanted} square(s) on Board 2.`,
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
