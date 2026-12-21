import { randomInt, createHmac, timingSafeEqual } from "node:crypto";

export const ADMINS = {
  ryan: { name: "Ryan" },
  brock: { name: "Brock" },
};

export const HOLD_HOURS = 48;
export const CUTOFF_HOURS = 48;   // unpaid squares go back on the board this long before kickoff
export const LATE_HOLD_HOURS = 2; // claims made after that cutoff get this long to pay (never past kickoff)

/**
 * When an unpaid hold runs out.
 *  - Kickoff unknown: 48 hours.
 *  - Before the cutoff (48h before kickoff): 48 hours, but no later than the cutoff.
 *  - After the cutoff: 2 hours, but no later than kickoff.
 */
export function holdExpiry(kickoff, now = new Date()) {
  const H = 36e5;
  const t = now.getTime();
  const plain = new Date(t + HOLD_HOURS * H);
  if (!kickoff) return plain;
  const k = new Date(kickoff).getTime();
  const cutoff = k - CUTOFF_HOURS * H;
  if (t < cutoff) return new Date(Math.min(t + HOLD_HOURS * H, cutoff));
  return new Date(Math.min(t + LATE_HOLD_HOURS * H, Math.max(k, t)));
}
export const REMIND_AFTER_HOURS = 24;
export const MAX_PENDING_SQUARES_PER_PHONE = 10;
export const MAX_SQUARES_PER_ORDER = 10;

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newCode(len = 6) {
  let s = "";
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}
export const CODE_RE = /\b([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6})\b/g;

export function env(name) {
  return (globalThis.Netlify?.env?.get(name) ?? process.env[name] ?? "").trim();
}

export function normalizePhone(raw) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return /^[2-9]\d{9}$/.test(d) ? d : null;
}
export function formatPhone(d) {
  return d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d;
}

export function cleanName(raw) {
  const s = String(raw ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim();
  return s.length >= 1 && s.length <= 40 ? s : null;
}

export const MAX_SPLIT_NAMES = 3; // buyer + 3 = 4 names on a square

/** Cleans the optional "split with" first names: up to MAX_SPLIT_NAMES, no blanks or repeats. */
export function cleanSplitNames(raw) {
  const out = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    const n = cleanName(v);
    if (n && !out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  if (out.length > MAX_SPLIT_NAMES) throw new HttpError(400, `Up to ${MAX_SPLIT_NAMES + 1} names on a square.`);
  return out;
}

/** "Mike J." for the public board. */
export function displayName(first, last) {
  return `${first} ${last ? last[0].toUpperCase() + "." : ""}`.trim();
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}
export const bad = (error, status = 400, extra = {}) => json({ error, ...extra }, status);

export async function readJson(req) {
  const type = req.headers.get("content-type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "Send JSON.");
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Bad JSON.");
  }
}

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Wrap a handler so HttpError becomes a JSON response and other errors a 500. */
export function handle(fn) {
  return async (req, context) => {
    try {
      return await fn(req, context);
    } catch (e) {
      if (e instanceof HttpError) return bad(e.message, e.status, e.extra);
      console.error(e);
      return bad("Something went wrong. Try again.", 500);
    }
  };
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function hmac(secret, data) {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function venmoUsername(admin) {
  return env(`VENMO_USERNAME_${admin.toUpperCase()}`).replace(/^@/, "");
}

export function venmoNote(order) {
  return `Board ${order.board_id} ${order.code}`;
}

/** Opens the Venmo app (or venmo.com) with recipient, amount and note filled in. */
export function venmoLink(order) {
  const user = venmoUsername(order.seller);
  if (!user) return null;
  const p = new URLSearchParams({
    txn: "pay",
    audience: "private",
    recipients: user,
    amount: (order.amount_cents / 100).toFixed(2),
    note: venmoNote(order),
  });
  return `https://venmo.com/?${p.toString()}`;
}

export function siteUrl(context) {
  return (env("SITE_URL") || context?.site?.url || "").replace(/\/$/, "");
}
