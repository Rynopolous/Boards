import { checkPassword, sessionCookie } from "../../lib/auth.mjs";
import { HttpError, handle, json, readJson } from "../../lib/util.mjs";

// Its own function so password guesses can be rate limited without slowing the admin pages.
export default handle(async (req) => {
  const { user, password } = await readJson(req);
  const u = String(user || "").toLowerCase();
  if (!checkPassword(u, password)) throw new HttpError(401, "Wrong name or password.");
  return json({ ok: true, user: u }, 200, { "set-cookie": sessionCookie(u) });
});

export const config = {
  path: "/api/login",
  method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 10 },
};
