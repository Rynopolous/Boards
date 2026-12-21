export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export const money = (cents) =>
  "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });

export const squareLabel = (idx) => `${"ABCDEFGHIJ"[Math.floor(idx / 10)]}${(idx % 10) + 1}`;

export const QL = { 1: "Q1", 2: "Q2", 3: "Q3", 4: "Q4", 5: "OT" };

export function when(iso) {
  return new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function timeLeft(iso) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 36e5);
  const m = Math.floor((ms % 36e5) / 6e4);
  return h ? `${h}h ${m}m left` : `${m}m left`;
}

export function phoneFmt(d) {
  return d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d ?? "";
}

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "content-type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(data.error || (res.status === 429 ? "Too many tries. Wait a minute." : `Error ${res.status}`));
    Object.assign(err, data, { status: res.status });
    throw err;
  }
  return data;
}

let toastTimer;
export function toast(msg, bad = false) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); document.body.append(t); }
  t.className = "toast" + (bad ? " bad" : "");
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3500);
}

/** Winning squares and the payout lines, from a board's payouts. */
export function winners(board) {
  const lines = board.payouts.lines;
  return { lines, set: new Set(lines.map((l) => l.squareIdx).filter((i) => i != null)), last: lines[lines.length - 1] };
}

/** 11x11 grid HTML. opts: { quarter, selected:Set, mine:Set, admin } */
export function gridHtml(board, opts = {}) {
  const q = Math.min(opts.quarter || 1, 4);
  const nums = board.numbers?.[q];
  const w = winners(board);
  const quarterWins = new Set(
    w.lines.filter((l) => Math.min(l.quarter, 4) === q && l.squareIdx != null).map((l) => l.squareIdx)
  );
  let h = `<div class="cell hdr corner">${board.numbers ? QL[q] : ""}</div>`;
  for (let c = 0; c < 10; c++) h += `<div class="cell hdr afc">${nums ? nums.afc[c] : "?"}</div>`;
  for (let r = 0; r < 10; r++) {
    h += `<div class="cell hdr nfc">${nums ? nums.nfc[r] : "?"}</div>`;
    for (let c = 0; c < 10; c++) {
      const i = r * 10 + c;
      const sq = board.squares[i];
      const cls = ["cell", "sq", sq.s];
      if (opts.selected?.has(i)) cls.push("sel");
      if (opts.mine?.has(i)) cls.push("mine");
      if (quarterWins.has(i)) cls.push("win");
      if (w.last && w.last.squareIdx === i && Math.min(w.last.quarter, 4) === q) cls.push("current");
      const text = sq.s === "open" ? (opts.selected?.has(i) ? "✓" : `<span style="opacity:.45">${squareLabel(i)}</span>`) : esc(sq.n);
      h += `<div class="${cls.join(" ")}" data-i="${i}" role="button"${sq.a ? ` title="${esc(sq.a)}"` : ""} aria-label="${squareLabel(i)} ${sq.s === "open" ? "open" : esc(sq.a || sq.n)}">${text}</div>`;
    }
  }
  return `
    <div class="board-wrap">
      <div class="team-top">${esc(board.teams.afc)} →</div>
      <div class="board-row">
        <div class="team-side">${esc(board.teams.nfc)} →</div>
        <div class="grid">${h}</div>
      </div>
    </div>`;
}

export function quarterTabs(board, current) {
  if (!board.numbers) return "";
  return `<div class="qtabs" role="group" aria-label="Numbers by quarter">${[1, 2, 3, 4]
    .map((q) => `<button type="button" data-q="${q}" aria-pressed="${q === current}">${QL[q]}${q === 4 ? "/OT" : ""}</button>`)
    .join("")}</div>`;
}

export function payoutRows(board, game, { admin = false, sent = new Set() } = {}) {
  const lines = board.payouts.lines;
  if (!lines.length) return `<p class="muted small">No payouts yet.</p>`;
  const typeName = { start: "Kickoff 0-0", change: "Score change", quarter: "", final: "Final" };
  const rows = lines.map((l) => {
    const what = l.type === "quarter" ? { 1: "End of Q1", 2: "Halftime", 3: "End of Q3" }[l.quarter] : l.label && l.type === "change" ? `Score: ${esc(l.label)}` : typeName[l.type];
    const who = l.squareIdx == null ? `<span class="muted">numbers not drawn</span>` : l.owner ? esc(l.owner.name) : `<span class="muted">unsold → rolls to final</span>`;
    const key = `${board.id}:${l.eventId}`;
    const sentCell = admin && l.owner
      ? `<td><label class="small" style="margin:0;font-weight:400"><input type="checkbox" data-sent="${key}" ${sent.has(key) ? "checked" : ""}> sent</label></td>`
      : admin ? "<td></td>" : "";
    const finalPending = l.type === "final" ? "" : "";
    return `<tr class="${l.type === "final" || l.type === "quarter" ? "won" : ""}">
      <td>${QL[l.quarter]} · ${what}${finalPending}</td>
      <td class="num">${l.afc}–${l.nfc}</td>
      <td>${l.squareIdx == null ? "–" : squareLabel(l.squareIdx)}</td>
      <td>${who}</td>
      <td class="num">${money(l.amountCents)}</td>${sentCell}</tr>`;
  });
  if (game.state.started && !game.state.finished) {
    rows.push(`<tr><td colspan="4" class="muted">Final (if the game ended now)</td><td class="num muted">${money(board.payouts.projectedFinalCents)}</td>${admin ? "<td></td>" : ""}</tr>`);
  }
  return `<table><thead><tr><th>When</th><th class="num">${esc(board.teams.afc)}–${esc(board.teams.nfc)}</th><th>Sq</th><th>Winner</th><th class="num">Pays</th>${admin ? "<th></th>" : ""}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function scoreHtml(board, game) {
  const s = game.state;
  const status = s.finished ? "Final" : s.started ? QL[s.quarter] : "Not started";
  return `<div class="score">
    <div class="afc"><div class="tm">${esc(board.teams.afc)}</div><div class="pts">${s.afc}</div></div>
    <div class="badge ${s.finished ? "closed" : s.started ? "open" : ""}">${status}</div>
    <div class="nfc"><div class="tm">${esc(board.teams.nfc)}</div><div class="pts">${s.nfc}</div></div>
  </div>`;
}
