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

/** One square's label: the name on one line (shrunk if long, never split mid-word), "+3" under it for a split square. */
function squareText(sq, i, opts) {
  if (sq.s === "open") return opts.selected?.has(i) ? "✓" : `<span style="opacity:.45">${squareLabel(i)}</span>`;
  const name = sq.b ?? sq.n;
  const cls = name.length > 7 ? "nm xl" : name.length > 5 ? "nm l" : "nm";
  return `<span class="${cls}">${esc(name)}</span>${sq.c ? `<span class="plus">+${sq.c}</span>` : ""}`;
}

/** The 100 squares, in board order, as grid cells. */
function squareCells(board, opts, wins, current, r) {
  let h = "";
  for (let c = 0; c < (board.side || 10); c++) {
    const i = r * 10 + c;
    const sq = board.squares[i];
    const cls = ["cell", "sq", sq.s];
    if (opts.selected?.has(i)) cls.push("sel");
    if (opts.mine?.has(i)) cls.push("mine");
    if (wins.has(i)) cls.push("win");
    if (current === i) cls.push("current");
    h += `<div class="${cls.join(" ")}" data-i="${i}" role="button"${sq.a ? ` title="${esc(sq.a)}"` : ""} aria-label="${squareLabel(i)} ${sq.s === "open" ? "open" : esc(sq.a || sq.n)}">${squareText(sq, i, opts)}</div>`;
  }
  return h;
}

/** 11x11 grid HTML. opts: { quarter (1-4, or 0 for all quarters at once), selected:Set, mine:Set, admin } */
export function gridHtml(board, opts = {}) {
  const w = winners(board);
  const side = board.side || 10;
  // A 25-square board's rows and columns each cover two digits.
  const dig = (arr, k) => (side === 10 ? `${arr[k]}` : `${arr[2 * k]}<span class="dsep">·</span>${arr[2 * k + 1]}`);
  const frame = (cls, h) => `
    <div class="board-wrap">
      <div class="team-top">${esc(board.teams.afc)} →</div>
      <div class="board-row">
        <div class="team-side">${esc(board.teams.nfc)} →</div>
        <div class="grid ${cls} s${side}" data-board-id="${board.id}" style="grid-template-columns:${cls === "all" ? `repeat(4, minmax(0, .5fr)) repeat(${side}, minmax(0, 1fr))` : `repeat(${side + 1}, minmax(0, 1fr))`}">${h}</div>
      </div>
    </div>`;

  if (opts.quarter === 0 && board.numbers) {
    // All quarters: 4 rows of AFC numbers on top, 4 columns of NFC numbers down the side.
    const N = board.numbers;
    const current = w.last ? w.last.squareIdx : null;
    let h = "";
    for (let q = 1; q <= 4; q++) {
      h += `<div class="cell hdr qlabel" style="grid-column: span 4">${QL[q]}${q === 4 ? "/OT" : ""} →</div>`;
      for (let c = 0; c < side; c++) h += `<div class="cell hdr afc q${q}">${dig(N[q].afc, c)}</div>`;
    }
    for (let q = 1; q <= 4; q++) h += `<div class="cell hdr qlabel down">${QL[q]}</div>`;
    h += `<div class="cell spacer" style="grid-column: span ${side}"></div>`;
    for (let r = 0; r < side; r++) {
      for (let q = 1; q <= 4; q++) h += `<div class="cell hdr nfc q${q}">${dig(N[q].nfc, r)}</div>`;
      h += squareCells(board, opts, w.set, current, r);
    }
    return frame("all", h);
  }

  const q = Math.min(opts.quarter || 1, 4);
  const nums = board.numbers?.[q];
  const quarterWins = new Set(
    w.lines.filter((l) => Math.min(l.quarter, 4) === q && l.squareIdx != null).map((l) => l.squareIdx)
  );
  const current = w.last && Math.min(w.last.quarter, 4) === q ? w.last.squareIdx : null;
  let h = `<div class="cell hdr corner">${board.numbers ? QL[q] : ""}</div>`;
  for (let c = 0; c < side; c++) h += `<div class="cell hdr afc">${nums ? dig(nums.afc, c) : "?"}</div>`;
  for (let r = 0; r < side; r++) {
    h += `<div class="cell hdr nfc">${nums ? dig(nums.nfc, r) : "?"}</div>`;
    h += squareCells(board, opts, quarterWins, current, r);
  }
  return frame("", h);
}

export function quarterTabs(board, current) {
  if (!board.numbers) return "";
  return `<div class="qtabs" role="group" aria-label="Numbers by quarter">${[1, 2, 3, 4]
    .map((q) => `<button type="button" data-q="${q}" aria-pressed="${q === current}">${QL[q]}${q === 4 ? "/OT" : ""}</button>`)
    .join("")}<button type="button" data-q="0" aria-pressed="${current === 0}">All</button></div>`;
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
