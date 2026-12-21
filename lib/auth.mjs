import { ADMINS, env, hmac, safeEqual, HttpError } from "./util.mjs";

const COOKIE = "sb_admin";
const DAYS = 30;

function secret() {
  const s = env("SESSION_SECRET");
  if (s.length < 16) throw new HttpError(500, "SESSION_SECRET is not set.");
  return s;
}

export function checkPassword(user, password) {
  if (!ADMINS[user]) return false;
  const expected = env(`ADMIN_PASSWORD_${user.toUpperCase()}`);
  return expected.length >= 8 && safeEqual(password ?? "", expected);
}

export function sessionCookie(user) {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + DAYS * 864e5 })).toString("base64url");
  const value = `${payload}.${hmac(secret(), payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** The logged-in admin id, or null. */
export function currentAdmin(req) {
  const raw = (req.headers.get("cookie") || "")
    .split(/;\s*/)
    .find((c) => c.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !safeEqual(sig, hmac(secret(), payload))) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return ADMINS[u] && exp > Date.now() ? u : null;
  } catch {
    return null;
  }
}

export function requireAdmin(req) {
  const u = currentAdmin(req);
  if (!u) throw new HttpError(401, "Log in first.");
  return u;
}
