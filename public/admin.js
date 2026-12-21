import { $, $$, api, esc, gridHtml, money, phoneFmt, quarterTabs, scoreHtml, squareLabel, timeLeft, toast, when, QL } from "/common.js";

const TABS = [
  ["todo", "To do"],
  ["venmo", "Venmo"],
  ["boards", "Boards"],
  ["waitlist", "Waitlist"],
  ["game", "Game day"],
  ["paid", "Paid & totals"],
];
const st = {
  data: null, tab: (location.hash.slice(1) || "todo"), filter: localStorage.getItem("sb_filter") || "all", quarter: {}, search: "",
  schedule: null, scheduleErr: "", gameId: null,
  expanded: (() => { try { return JSON.parse(localStorage.getItem("sb_expanded")) || {}; } catch { return {}; } })(), // Boards tab: which boards are opened up
  nb: { open: false, espnId: "", name: "", size: "25", price: "20", perScore: "0", q1: "20", q2: "30", q3: "20" }, // new-board form, kept across refreshes
};

/** Upcoming NFL games for the dropdowns, loaded once. */
async function loadSchedule() {
  if (st.schedule || st.scheduleLoading) return;
  st.scheduleLoading = true;
  try { st.schedule = (await api("/api/admin/games")).games; st.scheduleErr = ""; }
  catch (e) { st.scheduleErr = e.message; }
  st.scheduleLoading = false;
  render();
}
const kickoff = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
function scheduleOptions(selected) {
  if (st.scheduleErr) return `<option value="">${esc(st.scheduleErr)}</option>`;
  if (!st.schedule) return `<option value="">Loading the NFL schedule…</option>`;
  if (!st.schedule.length) return `<option value="">No upcoming games found</option>`;
  return `<option value="">Pick a game…</option>` + st.schedule.map((g) =>
    `<option value="${g.espnId}" ${g.espnId === selected ? "selected" : ""}>${esc(g.away?.abbr === "TBD" && g.note ? g.note : g.name)} · ${esc(kickoff(g.startsAt))}${g.note ? ` · ${esc(g.note)}` : ""}${g.state === "in" ? " · LIVE" : ""}</option>`).join("");
}

function smsLink(phone, body) {
  return `sms:+1${phone}?&body=${encodeURIComponent(body)}`;
}
const orderUrl = (o) => `${st.data.siteUrl}/?order=${o.code}`;
// Share link: shows a preview for that board in text messages, then opens the site on it.
const boardUrl = (boardId, seller) => `${st.data.siteUrl}/b/${boardId}/${seller}`;
const adminName = (id) => st.data.admins[id]?.name ?? id;

async function load() {
  try {
    st.data = await api("/api/admin/state");
  } catch (e) {
    if (e.status === 401) return showLogin();
    $("#main").innerHTML = `<div class="banner bad">${esc(e.message)}</div>`;
    return;
  }
  $("#who").innerHTML = `${esc(adminName(st.data.me))} · <a href="#" id="logout" style="color:#fff">Log out</a>`;
  render();
}

function showLogin() {
  $("#main").innerHTML = "";
  // admin.html?u=brock picks Brock in "Who are you?" so his sign-in link is ready to go.
  const u = new URLSearchParams(location.search).get("u")?.toLowerCase();
  if (u && [...$("#lu").options].some((o) => o.value === u)) $("#lu").value = u;
  $("#loginDlg").showModal();
}
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/api/admin/login", { method: "POST", body: { user: e.target.user.value, password: e.target.password.value } });
    $("#loginDlg").close();
    load();
  } catch (err) {
    $("#lErr").textContent = err.message;
  }
});

async function act(path, body, okMsg) {
  try {
    const r = await api(`/api/admin/${path}`, { method: "POST", body });
    if (okMsg) toast(okMsg);
    await load();
    return r;
  } catch (e) {
    if (e.needsForce && confirm(e.message)) return act(path, { ...body, force: true }, okMsg);
    if (!e.needsForce) toast(e.message, true);
    throw e;
  }
}

// ---------------------------------------------------------------- render
function render() {
  const d = st.data;
  const pending = d.orders.filter((o) => o.status === "pending");
  const review = d.venmo.filter((v) => v.status === "unmatched");
  const counts = { todo: pending.length, venmo: review.length, waitlist: d.waitlist.filter((w) => w.status === "waiting").length };
  $("#tabs").innerHTML = TABS.map(([id, label]) => `<button class="tab" data-tab="${id}" aria-selected="${st.tab === id}">${label}${counts[id] ? ` <span class="badge ${id === "venmo" ? "danger" : "pending"}">${counts[id]}</span>` : ""}</button>`).join("");
  const view = { todo: renderTodo, venmo: renderVenmo, boards: renderBoards, waitlist: renderWaitlist, game: renderGame, paid: renderPaid }[st.tab] ?? renderTodo;
  $("#main").innerHTML = view();
}

function filterToggle() {
  return `<div class="row small" style="margin:12px 0">Show:
    ${["all", st.data.me].map((f) => `<button class="btn small ${st.filter === f ? "" : "ghost"}" data-filter="${f}">${f === "all" ? "Everyone's" : "Only mine"}</button>`).join("")}</div>`;
}

function orderCard(o) {
  const ob = st.data.boards.find((b) => b.id === o.boardId);
  const reminder = `Hi ${o.firstName}, just a reminder your football square${o.squares.length > 1 ? "s" : ""} (${o.squareLabels.join(", ")}, ${ob?.name ?? `Board ${o.boardId}`}) ${o.method === "venmo" ? `still need payment: ${money(o.amountCents)} on Venmo. Pay here: ${orderUrl(o)}` : `are waiting on ${money(o.amountCents)} cash to ${o.sellerName}.`} The hold ends ${when(o.expiresAt)}.`;
  const soon = new Date(o.expiresAt) - Date.now() < 12 * 36e5;
  return `<div class="card">
    <div class="spread"><strong>${esc(o.firstName)} ${esc(o.lastName)}</strong>${splitTag(o)}
      <span class="badge ${soon ? "danger" : "pending"}">${timeLeft(o.expiresAt)}</span></div>
    <div class="small">Board ${o.boardId}: <strong>${o.squareLabels.join(", ")}</strong> · ${money(o.amountCents)} · ${o.method === "venmo" ? "Venmo" : "Cash"} to ${esc(o.sellerName)}</div>
    <div class="small muted"><a href="tel:+1${o.phone}">${phoneFmt(o.phone)}</a> · code ${o.code} · ${when(o.createdAt)}${o.remindedAt ? " · reminder flagged" : ""}</div>
    ${o.notes ? `<div class="small">📝 ${esc(o.notes)}</div>` : ""}
    <div class="row" style="margin-top:10px">
      ${o.method === "cash"
        ? `<button class="btn green small" data-order="${o.id}" data-act="mark_paid" data-via="cash">Cash received</button>
           <button class="btn ghost small" data-order="${o.id}" data-act="mark_paid" data-via="venmo">Paid on Venmo</button>`
        : `<button class="btn green small" data-order="${o.id}" data-act="mark_paid" data-via="venmo">Venmo verified</button>
           <button class="btn ghost small" data-order="${o.id}" data-act="mark_paid" data-via="cash">Paid cash</button>`}
      <a class="btn ghost small" href="${smsLink(o.phone, reminder)}" data-order="${o.id}" data-remind>Text reminder</a>
      <button class="btn ghost small" data-order="${o.id}" data-act="extend">+${st.data.holdHours}h</button>
      <button class="btn ghost small" data-order="${o.id}" data-act="notes">Note</button>
      <button class="btn danger small" data-order="${o.id}" data-act="release">Release</button>
    </div>
  </div>`;
}

function renderTodo() {
  const d = st.data;
  const pending = d.orders.filter((o) => o.status === "pending" && (st.filter === "all" || o.seller === st.filter)).sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
  const review = d.venmo.filter((v) => v.status === "unmatched");
  const fullBoards = d.boards.filter((b) => b.counts.open === 0 && !b.numbers);
  let h = "";
  if (review.length) h += `<div class="banner bad"><strong>${review.length} Venmo payment${review.length > 1 ? "s" : ""} couldn't be matched.</strong> <a href="#venmo" data-tab="venmo">Review</a></div>`;
  for (const b of fullBoards) h += `<div class="banner good"><strong>${esc(b.name)} is full</strong>${b.counts.pending ? `, with ${b.counts.pending} square(s) still unpaid` : ". Everything is paid: ready to draw numbers"}. <a href="#boards" data-tab="boards">Boards</a></div>`;
  h += filterToggle();
  h += pending.length ? pending.map(orderCard).join("") : `<div class="card muted">No unpaid squares. 🎉</div>`;
  return h;
}

function renderVenmo() {
  const d = st.data;
  const pending = d.orders.filter((o) => o.status === "pending");
  const byId = new Map([...d.orders, ...d.closedOrders].map((o) => [o.id, o]));
  const opts = (sel) => pending.map((o) => `<option value="${o.id}" ${o.id === sel ? "selected" : ""}>${esc(o.firstName)} ${esc(o.lastName)} · ${o.code} · B${o.boardId} ${o.squareLabels.join(",")} · ${money(o.amountCents)}</option>`).join("");
  const card = (v) => {
    const matched = (v.matchedOrderIds || []).map((id) => byId.get(id)).filter(Boolean);
    return `<div class="card">
      <div class="spread"><strong>${esc(v.payerName)} paid ${esc(adminName(v.admin))} ${money(v.amountCents)}</strong>
      <span class="badge ${v.status === "matched" ? "open" : v.status === "ignored" ? "closed" : "danger"}">${v.status}</span></div>
      <div class="small muted">${when(v.receivedAt)} · ${esc(v.subject)}</div>
      ${v.issue && v.status === "unmatched" ? `<div class="small" style="margin-top:6px">⚠️ ${esc(v.issue)}</div>` : ""}
      ${matched.length ? `<div class="small" style="margin-top:6px">Paid for: ${matched.map((o) => `${esc(o.firstName)} ${esc(o.lastName)} (${o.code}, B${o.boardId} ${o.squareLabels.join(", ")})`).join("; ")} · ${v.matchedBy === "auto" ? "automatically" : `by ${esc(adminName(v.matchedBy))}`}</div>` : ""}
      ${v.status === "unmatched" ? `
        <label for="vsel${v.id}">Which unpaid order(s) does this cover?</label>
        <select id="vsel${v.id}" multiple size="${Math.min(5, Math.max(2, pending.length))}">${opts(v.suggestedOrderId)}</select>
        <div class="row" style="margin-top:8px">
          <button class="btn green small" data-venmo="${v.id}" data-vact="apply">Apply payment</button>
          <button class="btn ghost small" data-venmo="${v.id}" data-vact="ignore">Not for squares</button>
        </div>` : v.status === "ignored" ? `<button class="btn ghost small" data-venmo="${v.id}" data-vact="unignore" style="margin-top:8px">Undo ignore</button>` : ""}
    </div>`;
  };
  const review = d.venmo.filter((v) => v.status === "unmatched");
  const rest = d.venmo.filter((v) => v.status !== "unmatched");
  return `
    <div class="banner info small">Payments arrive here from each admin's Gmail script. Ones with a matching order code and the right amount are marked paid automatically.</div>
    <h3>Needs review (${review.length})</h3>${review.map(card).join("") || `<p class="muted small">Nothing to review.</p>`}
    <h3>Recent</h3>${rest.map(card).join("") || `<p class="muted small">No Venmo payments received yet.</p>`}`;
}

/** "split with Sara, Joe" when a square has more names on it. */
function splitTag(o) {
  return o.coNames?.length ? `<div class="small muted">split with ${o.coNames.map(esc).join(", ")}</div>` : "";
}

/** What a new board is called if no name is typed: the game's title. */
function defaultBoardName(espnId) {
  const g = st.schedule?.find((x) => x.espnId === espnId);
  if (!g) return "e.g. Playoff board";
  const tbd = g.away?.abbr === "TBD" || g.home?.abbr === "TBD";
  const note = /super bowl|wild card|divisional|championship/i.test(g.note || "") ? g.note : null;
  return tbd ? note || "Teams TBD" : note ? `${note}: ${g.away.abbr} ${/super bowl/i.test(note) ? "vs" : "@"} ${g.home.abbr}` : `${g.away.abbr} @ ${g.home.abbr}`;
}

function newBoardCard() {
  const n = st.nb;
  if (n.open) loadSchedule();
  const size = Number(n.size) || 25, price = Number(n.price) || 0;
  const pot = size * price;
  const pc = [n.q1, n.q2, n.q3].map((x) => Number(x) || 0);
  const amt = pc.map((x) => (pot * x) / 100);
  const fin = pot - amt.reduce((s, x) => s + x, 0);
  const per = Number(n.perScore) || 0;
  const $$$ = (x) => money(Math.round(x * 100));
  return `<div class="card"><details id="nbDetails" ${n.open ? "open" : ""}><summary><strong>+ Start a new board</strong> <span class="small muted">for an upcoming NFL game</span></summary>
    <form id="newBoardForm" autocomplete="off">
      <label for="nbGame">Game</label><select id="nbGame" name="espnId">${scheduleOptions(n.espnId)}</select>
      <label for="nbName">Board name <span class="muted" style="font-weight:400">(optional)</span></label>
      <input id="nbName" name="name" type="text" maxlength="40" value="${esc(n.name)}" placeholder="${esc(defaultBoardName(n.espnId))}">
      <div class="two">
        <div><label for="nbSize">Size</label><select id="nbSize" name="size"><option value="25" ${size === 25 ? "selected" : ""}>25 squares (5×5)</option><option value="100" ${size === 100 ? "selected" : ""}>100 squares (10×10)</option></select></div>
        <div><label for="nbPrice">Price per square ($)</label><input id="nbPrice" name="price" type="number" min="5" max="1000" step="5" value="${esc(n.price)}"></div>
      </div>
      <div class="two">
        <div><label for="nbQ1">End of Q1 (% of pot)</label><input id="nbQ1" name="q1" type="number" min="0" max="100" value="${esc(n.q1)}"></div>
        <div><label for="nbQ2">Halftime (%)</label><input id="nbQ2" name="q2" type="number" min="0" max="100" value="${esc(n.q2)}"></div>
        <div><label for="nbQ3">End of Q3 (%)</label><input id="nbQ3" name="q3" type="number" min="0" max="100" value="${esc(n.q3)}"></div>
        <div><label for="nbPer">$ per score change (optional)</label><input id="nbPer" name="perScore" type="number" min="0" step="1" value="${esc(n.perScore)}"></div>
      </div>
      <p class="small">Full pot ${$$$(pot)}: Q1 ${$$$(amt[0])} · Half ${$$$(amt[1])} · Q3 ${$$$(amt[2])} · Final ${per ? "everything left" : `${$$$(fin)} (${100 - pc.reduce((s, x) => s + x, 0)}%)`}${per ? ` · plus ${$$$(per)} on every score change` : ""}</p>
      <p class="small muted">Scores fill in automatically from the free NFL feed a few minutes after each score and quarter. Numbers draw themselves at kickoff if you haven't drawn them.</p>
      <button class="btn green" type="submit" ${fin <= 0 && !per ? "disabled" : ""}>Create board</button>
    </form></details></div>`;
}

/**
 * Who to pay for one game: every winning line on the game's boards, grouped by
 * person (same phone = same person), with totals, what's been paid out, and who sold them.
 */
function payoutSummary(game, boards) {
  const d = st.data;
  const sentSet = new Set(d.payoutsSent.map((p) => `${p.boardId}:${p.eventId}`));
  const byId = new Map([...d.orders, ...d.closedOrders].map((o) => [o.id, o]));
  const what = (l) => l.type === "quarter" ? { 1: "End of Q1", 2: "Halftime", 3: "End of Q3" }[l.quarter] : l.type === "final" ? "Final" : l.type === "start" ? "Kickoff 0-0" : `${QL[l.quarter]} score ${l.afc}-${l.nfc}`;
  const people = new Map();
  let unsold = 0;
  for (const b of boards) {
    for (const l of b.payouts.lines) {
      if (!l.amountCents) continue;
      const o = l.owner?.orderId ? byId.get(l.owner.orderId) : null;
      if (!o) { if (l.unsold) unsold += l.amountCents; continue; }
      const key = o.phone;
      if (!people.has(key)) people.set(key, { name: `${o.firstName} ${o.lastName}`, phone: o.phone, co: new Set(), sellers: new Set(), items: [] });
      const p = people.get(key);
      o.coNames?.forEach((n) => p.co.add(n));
      p.sellers.add(o.sellerName);
      p.items.push({ boardId: b.id, eventId: l.eventId, board: b.name, what: what(l), sq: squareLabel(l.squareIdx), cents: l.amountCents, sent: sentSet.has(`${b.id}:${l.eventId}`) });
    }
  }
  const list = [...people.values()].map((p) => ({ ...p, total: p.items.reduce((s, i) => s + i.cents, 0), owed: p.items.filter((i) => !i.sent).reduce((s, i) => s + i.cents, 0) }))
    .sort((a, b) => b.owed - a.owed || b.total - a.total);
  const total = list.reduce((s, p) => s + p.total, 0), owed = list.reduce((s, p) => s + p.owed, 0);
  const pot = boards.reduce((s, b) => s + b.payouts.potCents, 0);
  if (!list.length) return `<p class="small muted">No winners yet.</p>`;
  const multi = boards.length > 1;
  const text = [`${game.name} payouts${game.state.finished ? ` (final ${game.state.afc}-${game.state.nfc})` : " so far"}`]
    .concat(list.map((p) => `${p.name} ${phoneFmt(p.phone)}: ${money(p.total)}${p.owed && p.owed !== p.total ? ` (${money(p.owed)} still owed)` : !p.owed ? " (paid)" : ""} - ${p.items.map((i) => `${i.what}${multi ? ` ${i.board}` : ""} ${money(i.cents)}`).join(", ")}`))
    .concat([`Total ${money(total)}${owed ? `, still owed ${money(owed)}` : ", all paid"}`]).join("\n");
  return `
    <p class="small">Pot ${money(pot)} · paid to winners ${money(total)} · <strong>${owed ? `still owed ${money(owed)}` : "all paid out ✅"}</strong>${unsold ? ` · ${money(unsold)} from unsold squares rolled into the final` : ""}</p>
    <table><thead><tr><th>Winner</th><th>Won</th><th class="num">Total</th><th></th></tr></thead><tbody>
    ${list.map((p) => {
      const items = JSON.stringify(p.items.map((i) => ({ boardId: i.boardId, eventId: i.eventId })));
      return `<tr class="${p.owed ? "" : "muted"}">
        <td><strong>${esc(p.name)}</strong>${p.co.size ? `<div class="small muted">split with ${[...p.co].map(esc).join(", ")}</div>` : ""}
          <div class="small"><a href="tel:+1${p.phone}">${phoneFmt(p.phone)}</a> · sold by ${[...p.sellers].map(esc).join(", ")}</div></td>
        <td class="small">${p.items.map((i) => `${i.sent ? "✓ " : ""}${esc(i.what)}${multi ? ` · ${esc(i.board)}` : ""} · ${i.sq} · ${money(i.cents)}`).join("<br>")}</td>
        <td class="num"><strong>${money(p.total)}</strong>${p.owed && p.owed !== p.total ? `<div class="small">${money(p.owed)} owed</div>` : ""}</td>
        <td class="num">${p.owed ? `<button class="btn small green" data-payall='${esc(items)}' data-sentval="1">Mark paid</button>` : `<button class="btn ghost small" data-payall='${esc(items)}' data-sentval="0">Undo</button>`}</td></tr>`;
    }).join("")}
    </tbody></table>
    <p style="margin-top:8px"><button class="btn ghost small" data-copy="${esc(text)}">Copy payout list</button></p>`;
}

/** Archived boards: saved, off the public page, admins only. Grouped by game, newest first. */
function pastBoards(hidden) {
  if (!hidden.length) return "";
  const d = st.data;
  const games = [...new Set(hidden.map((b) => b.gameId))].map((id) => d.games.find((g) => g.id === id))
    .sort((a, b) => new Date(b.startsAt || 0) - new Date(a.startsAt || 0));
  return `<h2 style="margin:22px 0 8px">Archived boards</h2>` + games.map((g) => {
    const boards = hidden.filter((b) => b.gameId === g.id);
    const s = g.state;
    return `<div class="card"><details><summary><strong>${esc(g.name)}</strong> <span class="small muted">${g.startsAt ? esc(kickoff(g.startsAt)) + " · " : ""}${s.finished ? `final ${s.afc}-${s.nfc}` : s.started ? "not finished" : "not played"} · ${boards.length} board${boards.length > 1 ? "s" : ""}</span></summary>
      <h3>Payouts</h3>${payoutSummary(g, boards)}
      ${boards.map((b) => {
        const q = st.quarter[b.id] ?? 0;
        return `<h3 style="margin-top:16px">${esc(b.name)} <span class="small muted">${b.size} squares · ${money(b.priceCents)} each · ${b.counts.paid} paid</span></h3>
          ${quarterTabs(b, q).replaceAll("data-q=", `data-bq="${b.id}" data-q=`)}
          ${gridHtml(b, { quarter: q, admin: true })}
          <p class="small"><button class="btn ghost small" data-board="${b.id}" data-bact="unhide">Put back on the public page</button>
            ${b.counts.paid + b.counts.pending === 0 ? `<button class="btn danger small" data-board="${b.id}" data-bact="delete">Delete</button>` : ""}</p>`;
      }).join("")}
    </details></div>`;
  }).join("");
}

// Phones and tablets (touch screen): show a "Text it" button that opens Messages with the text filled in.
const isPhone = () => matchMedia("(pointer: coarse)").matches;

function renderBoards() {
  const d = st.data;
  const sbBoards = d.boards.filter((b) => b.gameId === 1);
  const teams = (sbBoards[0] ?? d.boards[0]).teams;
  // Soonest kickoff first; games with no time yet go last; boards for the same game stay in order (#1, #2…).
  const kick = (b) => { const t = d.games.find((x) => x.id === b.gameId)?.startsAt; return t ? new Date(t).getTime() : 8.64e15; };
  const visible = d.boards.filter((b) => !b.hidden).sort((a, b) => kick(a) - kick(b) || a.id - b.id);
  const hidden = d.boards.filter((b) => b.hidden);
  return newBoardCard() + visible.map((b) => {
    const q = st.quarter[b.id] ?? 1;
    const links = [d.me].filter((a) => d.admins[a]).map((a) => {
      const url = boardUrl(b.id, a);
      const g = d.games.find((x) => x.id === b.gameId);
      const tbd = ["AFC", "NFC", "TBD"].includes(b.teams.afc);
      const msg = `${b.name} squares are open! ${money(b.priceCents)} a square${tbd ? "" : `, ${b.teams.afc} vs ${b.teams.nfc}`}${g?.startsAt ? `, kickoff ${kickoff(g.startsAt)}` : ""}. Pick yours here: ${url}`;
      return `<div class="spread small"><span>Your link: <code>${esc(url)}</code></span>
        <span class="row"><button class="btn ghost small" data-copy="${esc(url)}">Copy link</button>${isPhone() ? `<a class="btn small" href="${esc(`sms:?&body=${encodeURIComponent(msg)}`)}">Text it</a>` : ""}<button class="btn ${isPhone() ? "ghost " : ""}small" data-copy="${esc(msg)}">Copy text message</button></span></div>`;
    }).join("");
    const actions = b.status === "locked" ? `<p class="small muted">Numbers drawn ${when(b.numbersDrawnAt)}. Sales are closed.</p>` : `
      <div class="row">
        ${b.status !== "open" ? `<button class="btn small" data-board="${b.id}" data-bact="open">Open to everyone</button>` : ""}
        ${b.status !== "priority" ? `<button class="btn ghost small" data-board="${b.id}" data-bact="open_waitlist">Open to waitlist first</button>` : ""}
        ${b.status !== "closed" ? `<button class="btn ghost small" data-board="${b.id}" data-bact="close">Stop sales</button>` : ""}
        <button class="btn green small" data-board="${b.id}" data-bact="draw" ${b.counts.pending ? "disabled title='Resolve unpaid squares first'" : ""}>Draw numbers</button>
      </div>`;
    const g = d.games.find((x) => x.id === b.gameId);
    const tbd = ["AFC", "NFC", "TBD"].includes(b.teams.afc);
    const meta = `${g && g.name !== b.name ? `${esc(g.name)} · ` : ""}${tbd ? "teams TBD · " : `${esc(b.teams.afc)} / ${esc(b.teams.nfc)} · `}${b.size} squares · ${money(b.priceCents)} each${g?.startsAt ? ` · ${esc(kickoff(g.startsAt))}` : ""}${g?.auto ? " · auto scoring" : ""}`;
    const stText = { open: "Open to everyone", priority: `Waitlist only until ${b.priorityUntil ? when(b.priorityUntil) : ""}`, closed: d.boards.some((x) => x.gameId === b.gameId && x.id < b.id && !x.hidden && ["open", "priority"].includes(x.status)) ? "Waiting for the board before it" : "Not selling", locked: "Numbers drawn" }[b.status];
    return `<div class="card">
      <div class="spread"><h2 style="margin:0">${esc(b.name)} <button class="btn ghost small" data-board="${b.id}" data-bact="rename" title="Rename">Rename</button></h2><span class="badge ${b.status}">${stText}</span></div>
      <p class="small muted" style="margin:2px 0">${meta}</p>
      <p class="small" style="margin-bottom:0">${b.counts.paid} paid · ${b.counts.pending} unpaid · ${b.counts.open} open · collected ${money(b.counts.paid * b.priceCents)}</p>
      <details class="boardmore" data-expand="${b.id}" ${st.expanded[b.id] ? "open" : ""}><summary class="small">${st.expanded[b.id] ? "Hide" : "Show"} buttons, link and board</summary>
      ${actions}
      <h3>Your link to text out</h3>${links}
      ${quarterTabs(b, q).replaceAll("data-q=", `data-bq="${b.id}" data-q=`)}
      ${gridHtml(b, { quarter: q, admin: true })}
      <p class="small" style="margin-top:8px"><button class="btn ghost small" data-board="${b.id}" data-bact="hide">Archive</button> <span class="muted">Takes it off the public page and keeps it under Archived boards (admins only).</span>
        ${b.counts.paid + b.counts.pending === 0 ? `<button class="btn danger small" data-board="${b.id}" data-bact="delete">Delete</button>` : ""}</p>
      </details>
    </div>`;
  }).join("") + pastBoards(hidden) + (!visible.some((b) => b.gameId === 1) ? "" : `
    <div class="card">
      <h2>Super Bowl teams</h2>
      <p class="small muted">Fill in after the conference championships, or link the Super Bowl on the Game day tab and the teams fill in for you. Columns are AFC, rows are NFC, on both boards.</p>
      <form id="teamsForm" class="two">
        <div><label for="tafc">AFC team</label><input id="tafc" name="afc" type="text" value="${esc(teams.afc === "AFC" ? "" : teams.afc)}" placeholder="AFC"></div>
        <div><label for="tnfc">NFC team</label><input id="tnfc" name="nfc" type="text" value="${esc(teams.nfc === "NFC" ? "" : teams.nfc)}" placeholder="NFC"></div>
        <button class="btn small" type="submit">Save teams</button>
      </form>
    </div>`);
}

function renderWaitlist() {
  const d = st.data;
  // One section per board that has a waitlist or is waiting to open.
  const boards = d.boards.filter((b) => !b.hidden && (b.status === "closed" || b.status === "priority" || d.waitlist.some((w) => w.boardId === b.id)));
  if (!boards.length) return `<div class="card"><p class="muted small">No boards are waiting to open and nobody is on a waitlist. When you start a second board for a game, it waits until the first fills, and people can join its waitlist.</p></div>`;
  return boards.map((b) => {
    const list = d.waitlist.filter((w) => w.boardId === b.id);
    const prev = [...d.boards].reverse().find((x) => x.gameId === b.gameId && x.id < b.id && !x.hidden && ["open", "priority"].includes(x.status));
    const rows = list.map((w) => {
      const msg = `Hi ${w.firstName}! ${b.name} squares are open, and waitlist folks get first pick. Grab your square${w.squaresWanted > 1 ? "s" : ""} here: ${boardUrl(b.id, w.seller)}`;
      return `<tr>
        <td><strong>${esc(w.firstName)} ${esc(w.lastName)}</strong><div class="small muted">${phoneFmt(w.phone)} · via ${esc(adminName(w.seller))}</div></td>
        <td class="num">${w.squaresWanted}</td>
        <td><span class="badge ${w.status === "bought" ? "paid" : w.status === "notified" ? "open" : "pending"}">${w.status}</span></td>
        <td class="num">${b.status !== "closed" ? `<a class="btn ghost small" href="${smsLink(w.phone, msg)}" data-wait="${w.id}" data-wact="notified">Text</a>` : ""}
          <button class="btn danger small" data-wait="${w.id}" data-wact="remove">✕</button></td></tr>`;
    }).join("");
    const phones = list.filter((w) => w.status !== "bought").map((w) => phoneFmt(w.phone)).join(", ");
    const total = list.reduce((s, w) => s + w.squaresWanted, 0);
    const status = b.status === "closed"
      ? `<strong>not open yet</strong>${prev ? `. It opens by itself when ${esc(prev.name)} fills (or you stop its sales), waitlist first` : ". Open it on the Boards tab"}.`
      : b.status === "priority" ? `<strong>open to the waitlist</strong> until ${when(b.priorityUntil)}, then to everyone. Text everyone below.`
      : `<strong>open to everyone</strong>.`;
    return `<div class="card">
      <div class="spread"><h2 style="margin:0">${esc(b.name)} waitlist <span class="small muted">(${list.length} people, ${total} squares)</span></h2>
      ${phones ? `<button class="btn ghost small" data-copy="${esc(phones)}">Copy all numbers</button>` : ""}</div>
      <p class="small">${esc(b.name)} is ${status}</p>
      ${list.length ? `<table><thead><tr><th>Who</th><th class="num">Wants</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted small">Nobody yet.</p>`}
    </div>`;
  }).join("");
}

function renderGame() {
  const d = st.data;
  // Games that have a board on the site, soonest first; the Super Bowl last.
  const withBoards = d.games.filter((x) => d.boards.some((b) => b.gameId === x.id && !b.hidden));
  withBoards.sort((a, b) => (a.id === 1) - (b.id === 1) || new Date(a.startsAt || 8.64e15) - new Date(b.startsAt || 8.64e15));
  if (!withBoards.some((x) => x.id === st.gameId)) st.gameId = (withBoards.find((x) => x.state.started && !x.state.finished) ?? withBoards.find((x) => !x.state.finished) ?? withBoards[0])?.id;
  const g = d.games.find((x) => x.id === st.gameId);
  if (!g) return `<div class="card"><p class="muted">No games yet.</p></div>`;
  const s = g.state;
  const boards = d.boards.filter((b) => b.gameId === g.id && !b.hidden);
  const b0 = boards[0];
  const manual = !g.auto;
  const undrawn = boards.filter((b) => !b.numbers && (b.counts.paid > 0));
  const pts = (team) => [6, 3, 2, 1].map((p) => `<button class="btn ${team === "afc" ? "" : "green"}" data-score="${team}" data-pts="${p}" ${!manual || !s.started || s.finished ? "disabled" : ""}>+${p}</button>`).join("");
  const picker = withBoards.length > 1 ? `<div class="qtabs" style="flex-wrap:wrap">${withBoards.map((x) => `<button type="button" data-pickgame="${x.id}" aria-pressed="${x.id === g.id}">${esc(x.name)}${x.state.started && !x.state.finished ? " · LIVE" : x.state.finished ? " · final" : ""}</button>`).join("")}</div>` : "";
  if (!g.espnId) loadSchedule();
  const autoCard = g.espnId
    ? `<div class="banner ${g.syncNote?.startsWith("Feed problem") || g.syncNote?.startsWith("Couldn't") ? "warn" : g.auto ? "good" : "info"} small">
        <strong>Auto scoring ${g.auto ? "on" : "off"}.</strong>
        ${g.auto ? `Scores come from the free NFL feed every 5 minutes${g.lastSyncedAt ? ` (last checked ${when(g.lastSyncedAt)})` : ""}. ${g.startsAt && new Date(g.startsAt) > new Date() ? `Starts checking at kickoff, ${esc(kickoff(g.startsAt))}.` : ""}` : "You're entering scores by hand."}
        ${g.syncNote ? `<br>${esc(g.syncNote)}` : ""}
        <div class="row" style="margin-top:6px">
          ${g.auto ? `<button class="btn ghost small" data-gact="sync">Check now</button><button class="btn ghost small" data-gact="auto_off">Turn off (score by hand)</button>` : `<button class="btn small" data-gact="auto_on">Turn auto scoring back on</button>`}
        </div></div>`
    : `<div class="banner info small"><strong>Not linked to the NFL schedule.</strong> Link it and scores fill in automatically after each score and quarter (teams too).
        <form id="linkForm" class="row" style="margin-top:6px"><select name="espnId" style="max-width:340px">${scheduleOptions("")}</select><button class="btn small" type="submit">Link game</button></form></div>`;
  const sentSet = new Set(d.payoutsSent.map((p) => `${p.boardId}:${p.eventId}`));
  const byId = new Map(d.orders.map((o) => [o.id, o]));
  const payoutTables = boards.filter((b) => b.counts.paid > 0).map((b) => {
    const lines = b.payouts.lines;
    const rows = lines.map((l) => {
      const o = l.owner?.orderId ? byId.get(l.owner.orderId) : null;
      const key = `${b.id}:${l.eventId}`;
      const what = l.type === "quarter" ? { 1: "End Q1", 2: "Halftime", 3: "End Q3" }[l.quarter] : l.type === "start" ? "Kickoff" : l.type === "final" ? "FINAL" : "Score";
      return `<tr class="${l.type === "quarter" || l.type === "final" ? "won" : ""}">
        <td>${QL[l.quarter]} ${what}</td><td class="num">${l.afc}–${l.nfc}</td>
        <td>${l.squareIdx == null ? "–" : squareLabel(l.squareIdx)}</td>
        <td>${o ? `${esc(o.firstName)} ${esc(o.lastName)}${splitTag(o)}<div class="small"><a href="tel:+1${o.phone}">${phoneFmt(o.phone)}</a></div>` : l.squareIdx == null ? '<span class="muted">not drawn</span>' : '<span class="muted">unsold → final</span>'}</td>
        <td class="num">${money(l.amountCents)}</td>
        <td>${o ? `<label class="small" style="margin:0;font-weight:400"><input type="checkbox" data-sent="${key}" ${sentSet.has(key) ? "checked" : ""}> paid</label>` : ""}</td></tr>`;
    }).join("");
    const owed = lines.filter((l) => l.owner && !sentSet.has(`${b.id}:${l.eventId}`)).reduce((t, l) => t + l.amountCents, 0);
    return `<div class="card"><div class="spread"><h2 style="margin:0">${esc(b.name)} payouts</h2><span class="small">Pot ${money(b.payouts.potCents)} · still owed ${money(owed)}</span></div>
      ${lines.length ? `<table><thead><tr><th>When</th><th class="num">Score</th><th>Sq</th><th>Winner</th><th class="num">Pays</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="small muted">No payouts yet.</p>`}
      ${s.started && !s.finished ? `<p class="small muted">Final if it ended now: ${money(b.payouts.projectedFinalCents)}${b.payouts.rolledToFinalCents ? ` (includes ${money(b.payouts.rolledToFinalCents)} from unsold squares)` : ""}</p>` : ""}
    </div>`;
  }).join("");

  return `
    ${picker}
    ${autoCard}
    ${undrawn.length ? `<div class="banner warn small">Numbers aren't drawn yet for ${undrawn.map((b) => esc(b.name)).join(" and ")}. Draw them on the Boards tab before kickoff${g.auto ? ", or they'll draw themselves when the game starts" : ""}.</div>` : ""}
    <div class="card">
      ${b0 ? scoreHtml(b0, g) : ""}
      ${!s.started && manual ? `<button class="btn big green" data-game="start" style="margin-top:12px">Kickoff: start game at 0-0</button><p class="small muted">This records the 0-0 score change, which pays the Q1 0/0 square.</p>` : ""}
      ${manual ? `<h3>${esc(b0?.teams.afc ?? "Top")} scores</h3><div class="row">${pts("afc")}</div>
      <h3>${esc(b0?.teams.nfc ?? "Side")} scores</h3><div class="row">${pts("nfc")}</div>` : ""}
      ${manual ? `<p class="small muted">Enter a touchdown as +6, then the extra point (+1) or 2-point try (+2) as its own score change. A missed PAT is nothing. Safety = +2.</p>` : ""}
      ${manual ? `<div class="row" style="margin-top:10px">
        ${s.started && !s.finished && s.quarter < 4 ? `<button class="btn" data-game="end_quarter">End of ${QL[s.quarter]}${s.quarter === 2 ? " (halftime)" : ""}</button>` : ""}
        ${s.started && !s.finished && s.quarter === 4 && s.afc === s.nfc ? `<button class="btn" data-game="overtime">Tied: start overtime</button>` : ""}
        ${s.started && !s.finished && s.quarter >= 4 ? `<button class="btn green" data-game="final">Final score</button>` : ""}
        ${g.events.length ? `<button class="btn danger" data-game="undo">Undo last</button>` : ""}
      </div>
      <p class="small muted">Score overturned by replay or a penalty? Tap <strong>Undo last</strong>, which takes it out as if it never happened.</p>` : `<p class="small muted">To fix a score by hand, turn auto scoring off first. Scores the feed takes back (replay, penalty) are removed automatically.</p>`}
      <details><summary class="small">Score log (${g.events.length})</summary>
        <table><tbody>${g.events.slice().reverse().map((e) => `<tr><td>${QL[e.quarter]}</td><td>${esc(e.label || e.kind)}</td><td class="num">${e.afc}–${e.nfc}</td><td class="small muted">${when(e.at)}${e.by === "auto" ? " · auto" : ""}</td></tr>`).join("")}</tbody></table>
      </details>
    </div>
    ${s.started ? `<div class="card"><h2 style="margin:0 0 4px">Who to pay${s.finished ? "" : " (so far)"}</h2>${payoutSummary(g, boards)}</div>` : ""}
    ${payoutTables}`;
}

function renderPaid() {
  const d = st.data;
  const paid = d.orders.filter((o) => o.status === "paid");
  const sum = {};
  for (const o of paid) {
    const k = `${o.seller}|${o.paidVia === "cash" ? "cash" : "venmo"}`;
    sum[k] = (sum[k] || 0) + o.amountCents;
  }
  const totals = Object.keys(d.admins).map((a) => `<tr><td>${esc(adminName(a))}</td><td class="num">${money(sum[`${a}|venmo`] || 0)}</td><td class="num">${money(sum[`${a}|cash`] || 0)}</td><td class="num"><strong>${money((sum[`${a}|venmo`] || 0) + (sum[`${a}|cash`] || 0))}</strong></td></tr>`).join("");
  const term = st.search.toLowerCase();
  const list = paid.filter((o) => !term || `${o.firstName} ${o.lastName} ${o.phone} ${o.code} ${o.squareLabels.join(" ")}`.toLowerCase().includes(term));
  const closed = d.closedOrders;
  return `
    <div class="card"><h2>Money collected</h2>
      <table><thead><tr><th>Sold by</th><th class="num">Venmo</th><th class="num">Cash</th><th class="num">Total</th></tr></thead><tbody>${totals}</tbody></table>
      <p class="small muted">Use this to settle up between you before the game.</p></div>
    <div class="card"><div class="spread"><h2 style="margin:0">Paid squares (${paid.reduce((s, o) => s + o.squares.length, 0)})</h2>
      <input type="text" id="search" placeholder="Search name, phone, square" value="${esc(st.search)}" style="max-width:240px"></div>
      <table><thead><tr><th>Who</th><th>Squares</th><th>How</th><th></th></tr></thead><tbody>
      ${list.map((o) => `<tr><td><strong>${esc(o.firstName)} ${esc(o.lastName)}</strong>${splitTag(o)}<div class="small muted">${phoneFmt(o.phone)} · ${o.code}</div></td>
        <td>B${o.boardId} ${o.squareLabels.join(", ")}<div class="small muted">${money(o.amountCents)}</div></td>
        <td class="small">${o.paidVia === "cash" ? "Cash" : o.paidVia === "venmo_auto" ? "Venmo (auto)" : "Venmo"} to ${esc(o.sellerName)}<div class="muted">${esc(o.verifiedBy || "")}</div></td>
        <td class="num"><button class="btn ghost small" data-order="${o.id}" data-act="unmark_paid">Unpaid</button>
          <button class="btn danger small" data-order="${o.id}" data-act="refund">Refund</button></td></tr>`).join("")}
      </tbody></table></div>
    ${closed.length ? `<div class="card"><details><summary>Released & refunded (${closed.length})</summary><table><tbody>
      ${closed.map((o) => `<tr><td>${esc(o.firstName)} ${esc(o.lastName)}<div class="small muted">${phoneFmt(o.phone)}</div></td><td>B${o.boardId} ${o.squareLabels.join(", ")}</td><td class="small">${esc(o.releasedReason || o.status)}<div class="muted">${o.releasedAt ? when(o.releasedAt) : ""}</div></td>
        <td class="num">${o.status === "released" ? `<button class="btn ghost small" data-order="${o.id}" data-act="mark_paid" data-via="${o.method}">They paid</button>` : ""}</td></tr>`).join("")}
    </tbody></table></details></div>` : ""}`;
}

// ---------------------------------------------------------------- events
document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.closest("#logout")) { e.preventDefault(); await api("/api/admin/logout", { method: "POST", body: {} }); location.reload(); return; }
  const tab = t.closest("[data-tab]");
  if (tab) { e.preventDefault(); st.tab = tab.dataset.tab; location.hash = st.tab; render(); return; }
  const f = t.closest("[data-filter]");
  if (f) { st.filter = f.dataset.filter; localStorage.setItem("sb_filter", st.filter); render(); return; }
  const copy = t.closest("[data-copy]");
  if (copy) { await navigator.clipboard.writeText(copy.dataset.copy).then(() => toast("Copied"), () => prompt("Copy this:", copy.dataset.copy)); return; }
  const bq = t.closest("[data-bq]");
  if (bq) { st.quarter[bq.dataset.bq] = Number(bq.dataset.q); render(); return; }

  const remind = t.closest("[data-remind]");
  if (remind) { api("/api/admin/order", { method: "POST", body: { orderId: Number(remind.dataset.order), action: "reminded" } }).catch(() => {}); return; }

  const ob = t.closest("[data-act]");
  if (ob) {
    const orderId = Number(ob.dataset.order);
    const action = ob.dataset.act;
    const o = [...st.data.orders, ...st.data.closedOrders].find((x) => x.id === orderId);
    if (action === "release" && !confirm(`Release ${o.firstName} ${o.lastName}'s squares (${o.squareLabels.join(", ")}) back to the board?`)) return;
    if (action === "refund" && !confirm(`Refund ${o.firstName} ${o.lastName}? Their squares go back on the board. Send the money back yourself.`)) return;
    if (action === "unmark_paid" && !confirm(`Mark ${o.firstName} ${o.lastName} as unpaid again?`)) return;
    let notes;
    if (action === "notes") { notes = prompt("Note for this order:", o.notes || ""); if (notes == null) return; }
    const msg = { mark_paid: `${o.firstName} marked paid`, extend: "Hold extended", release: "Released", refund: "Refunded", unmark_paid: "Marked unpaid", notes: "Saved" }[action];
    act("order", { orderId, action, via: ob.dataset.via, notes }, msg).catch(() => {});
    return;
  }

  const vb = t.closest("[data-vact]");
  if (vb) {
    const id = Number(vb.dataset.venmo);
    const orderIds = vb.dataset.vact === "apply" ? [...$(`#vsel${id}`).selectedOptions].map((x) => Number(x.value)) : undefined;
    if (vb.dataset.vact === "apply" && !orderIds.length) return toast("Pick the order(s) first.", true);
    act("venmo", { paymentId: id, action: vb.dataset.vact, orderIds }, "Saved").catch(() => {});
    return;
  }

  const bb = t.closest("[data-bact]");
  if (bb) {
    const boardId = Number(bb.dataset.board);
    const action = bb.dataset.bact;
    const b = st.data.boards.find((x) => x.id === boardId);
    let hours;
    if (action === "open_waitlist") { hours = prompt("How many hours should waitlist people get first pick?", "24"); if (hours == null) return; }
    let name;
    if (action === "rename") { name = prompt("Board name (players see this):", b.name); if (name == null || !name.trim()) return; }
    if (action === "hide" && !confirm(`Archive ${b.name}? It comes off the public page and stays saved for admins under Archived boards.`)) return;
    if (action === "delete" && !confirm(`Delete ${b.name} for good? Nobody has bought into it. This can't be undone.`)) return;
    if (action === "draw" && !confirm(`Draw ${b.name}'s numbers now? This locks the board: no more sales, and the numbers can't be redrawn. Tip: do it on a screen share or video so everyone sees it.`)) return;
    act("board", { boardId, action, hours, name }, { rename: "Renamed", open: "Open to everyone", open_waitlist: "Open to the waitlist", close: "Sales stopped", draw: "Numbers drawn!", hide: "Archived", unhide: "Back on the public page", delete: "Deleted" }[action]).catch(() => {});
    return;
  }

  const pa = t.closest("[data-payall]");
  if (pa) {
    const items = JSON.parse(pa.dataset.payall);
    const sent = pa.dataset.sentval === "1";
    act("payout", { items, sent }, sent ? "Marked paid out" : "Unmarked").catch(() => {});
    return;
  }
  const pg = t.closest("[data-pickgame]");
  if (pg) { st.gameId = Number(pg.dataset.pickgame); render(); return; }
  const ga = t.closest("[data-gact]");
  if (ga) {
    const action = ga.dataset.gact;
    if (action === "auto_off" && !confirm("Turn off auto scoring for this game? You'll enter and fix scores by hand until you turn it back on (which re-syncs to the feed).")) return;
    act("game", { gameId: st.gameId, action }, { sync: "Checked the feed", auto_off: "Auto scoring off", auto_on: "Auto scoring on" }[action]).catch(() => {});
    return;
  }
  const sc = t.closest("[data-score]");
  if (sc) { act("score", { gameId: st.gameId, action: "add", team: sc.dataset.score, points: Number(sc.dataset.pts) }, `+${sc.dataset.pts}`).catch(() => {}); return; }
  const gm = t.closest("[data-game]");
  if (gm) {
    const action = gm.dataset.game;
    if (action === "undo" && !confirm("Undo the last entry? Use this when a score is overturned or entered by mistake.")) return;
    if (action === "final" && !confirm(`Record the final score?`)) return;
    act("score", { gameId: st.gameId, action }, { start: "Game on: 0-0 recorded", end_quarter: "Quarter ended", overtime: "Overtime", final: "Final recorded", undo: "Undone" }[action]).catch(() => {});
    return;
  }
  const cell = t.closest(".sq");
  if (cell && st.data) {
    const b = st.data.boards.find((x) => x.id === Number(cell.closest(".grid")?.dataset.boardId));
    const s = b?.squares[Number(cell.dataset.i)];
    if (s && s.o) {
      const o = st.data.orders.find((x) => x.id === s.o);
      toast(`${squareLabel(Number(cell.dataset.i))}: ${o.firstName} ${o.lastName} · ${phoneFmt(o.phone)} · ${o.status}`);
    } else if (s) toast(`${squareLabel(Number(cell.dataset.i))}: open`);
  }
});

document.addEventListener("change", (e) => {
  const s = e.target.closest("[data-sent]");
  if (s) {
    const [boardId, eventId] = s.dataset.sent.split(":").map(Number);
    act("payout", { boardId, eventId, sent: s.checked }, s.checked ? "Marked paid out" : "Unmarked").catch(() => {});
  }
});
// Keep the new-board form's values across the 20-second refresh.
function saveNb(e) {
  const f = e.target.closest("#newBoardForm");
  if (!f) return false;
  for (const k of ["espnId", "name", "size", "price", "perScore", "q1", "q2", "q3"]) st.nb[k] = f.elements[k].value;
  return true;
}
document.addEventListener("toggle", (e) => {
  if (e.target.id === "nbDetails") { st.nb.open = e.target.open; if (st.nb.open) loadSchedule(); }
  const ex = e.target.dataset?.expand;
  if (ex) {
    if (!!st.expanded[ex] === e.target.open) return;
    if (e.target.open) st.expanded[ex] = true; else delete st.expanded[ex];
    try { localStorage.setItem("sb_expanded", JSON.stringify(st.expanded)); } catch {}
    const s = e.target.querySelector("summary");
    if (s) s.textContent = `${e.target.open ? "Hide" : "Show"} buttons, link and board`;
  }
}, true);
document.addEventListener("input", (e) => {
  if (saveNb(e)) {
    const id = e.target.id, pos = e.target.selectionStart;
    render();
    const el = document.getElementById(id); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    return;
  }
  if (e.target.id === "search") {
    st.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const el = $("#search"); el.focus(); el.setSelectionRange(pos, pos);
  }
});
document.addEventListener("submit", (e) => {
  if (e.target.id === "newBoardForm") {
    e.preventDefault();
    const n = st.nb;
    if (!n.espnId) return toast("Pick a game first.", true);
    act("board", { action: "create", espnId: n.espnId, name: n.name.trim(), size: Number(n.size), price: Number(n.price), perScore: Number(n.perScore), q1: Number(n.q1), q2: Number(n.q2), q3: Number(n.q3) })
      .then((r) => {
        toast(r?.waitingFor ? `Board created. It waits until ${r.waitingFor} fills; people can join its waitlist.` : "Board created"); st.nb = { ...st.nb, open: false, espnId: "", name: "" }; render(); })
      .catch(() => {});
    return;
  }
  if (e.target.id === "linkForm") {
    e.preventDefault();
    const espnId = e.target.espnId.value;
    if (!espnId) return toast("Pick the game first.", true);
    act("game", { gameId: st.gameId, action: "link", espnId }, "Linked: auto scoring on").catch(() => {});
    return;
  }
  if (e.target.id === "teamsForm") {
    e.preventDefault();
    act("board", { action: "teams", afc: e.target.afc.value, nfc: e.target.nfc.value }, "Teams saved").catch(() => {});
  }
});

load();
setInterval(() => {
  const busy = document.activeElement && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
  if (document.visibilityState === "visible" && !busy && st.data) load();
}, 20000);
