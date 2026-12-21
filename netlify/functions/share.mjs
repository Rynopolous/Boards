// Share links for text messages: /b/<board>/<seller>, e.g. /b/4/ryan.
// Message apps read the preview (title, description, picture) from this page's tags, so each
// board's link shows that board's name, price, kickoff and squares left. People are sent straight
// on to the board (with the seller remembered); every other open board is a tab away.
import { boardView, loadCore } from "../../lib/snapshot.mjs";
import { ADMINS, handle, siteUrl } from "../../lib/util.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (c) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const when = (d) => new Date(d).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default handle(async (req, context) => {
  const site = siteUrl(context) || new URL(req.url).origin;
  const boardId = Number(context.params.board);
  const seller = ADMINS[String(context.params.seller || "").toLowerCase()] ? String(context.params.seller).toLowerCase() : "ryan";
  const target = `${site}/?board=${boardId}&s=${seller}`;

  let title = "Football Squares", desc = "Pick your squares. Pay by Venmo or cash.";
  try {
    const { boards, orders, events, games } = await loadCore();
    const row = boards.find((b) => b.id === boardId && !b.hidden);
    if (row) {
      const b = boardView(row, orders, events);
      const g = games.find((x) => x.id === row.game_id);
      const tbd = ["AFC", "NFC", "TBD"].includes(b.teams.afc);
      const matchup = tbd ? "" : `${b.teams.afc} vs ${b.teams.nfc}`;
      title = `${b.name} squares · ${money(b.priceCents)} a square`;
      const status = {
        open: b.counts.open ? `${b.counts.open} of ${b.size} squares left` : "Board is full",
        priority: "Open to the waitlist first",
        closed: "Opening soon. Join the waitlist",
        locked: "Numbers are drawn. Follow along live",
      }[b.status];
      desc = [matchup, g?.starts_at ? `Kickoff ${when(g.starts_at)} CT` : null, status].filter(Boolean).join(" · ") + `. From ${ADMINS[seller].name}.`;
    }
  } catch (e) {
    console.error("[share]", e);
  }

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Football Squares">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(`${site}/b/${boardId}/${seller}`)}">
<meta property="og:image" content="${esc(`${site}/og.jpg`)}">
<meta property="og:image:secure_url" content="${esc(`${site}/og.jpg`)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Football Squares">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(`${site}/og.jpg`)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
</head><body style="font-family:system-ui,sans-serif;background:#0f1f3a;color:#fff;text-align:center;padding:40px 16px">
<script>location.replace(${JSON.stringify(target)})</script>
<img src="/logo.svg" width="72" height="72" alt=""><h1 style="font-size:22px">${esc(title)}</h1><p>${esc(desc)}</p>
<p><a style="color:#f2c94c;font-weight:700" href="${esc(target)}">Open the board</a></p></body></html>`;
  return new Response(req.method === "HEAD" ? null : html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } });
});

export const config = { path: ["/b/:board", "/b/:board/:seller"], method: ["GET", "HEAD"] };
