import { $, $$, api, esc, gridHtml, money, payoutRows, quarterTabs, scoreHtml, squareLabel, timeLeft, toast, when, QL } from "/common.js";

const params = new URLSearchParams(location.search);
const SELLERS = { ryan: "Ryan", brock: "Brock" };
const seller = (() => {
  const s = (params.get("s") || "").toLowerCase();
  if (SELLERS[s]) { localStorage.setItem("sb_seller", s); return s; }
  return SELLERS[localStorage.getItem("sb_seller")] ? localStorage.getItem("sb_seller") : "ryan";
})();

const store = {
  get me() { try { return JSON.parse(localStorage.getItem("sb_me")) || {}; } catch { return {}; } },
  set me(v) { localStorage.setItem("sb_me", JSON.stringify(v)); },
  get codes() { try { return JSON.parse(localStorage.getItem("sb_codes")) || []; } catch { return []; } },
  addCode(c) { const s = new Set(this.codes); s.add(c); localStorage.setItem("sb_codes", JSON.stringify([...s])); },
};

const state = { data: null, boardId: null, selected: new Set(), quarter: null, myOrders: [] };

const STATUS_TEXT = { open: "Open", priority: "Waitlist first", closed: "Not open yet", locked: "Numbers drawn" };

// ---------------- boards ----------------
async function load() {
  try {
    state.data = await api("/api/boards");
  } catch (e) {
    $("#main").innerHTML = `<div class="banner bad">Couldn't load the board. ${esc(e.message)}</div>`;
    return;
  }
  if (!state.boardId) {
    const b = state.data.boards;
    const firstSelling = b.find((x) => ["open", "priority"].includes(x.status) && x.counts.open > 0);
    const asked = Number(params.get("board"));
    state.boardId = b.some((x) => x.id === asked) ? asked : (firstSelling ?? b[0]).id;
  }
  if (!board()) state.boardId = state.data.boards[0]?.id;
  render();
}

async function loadMyOrders() {
  const codes = store.codes;
  const out = [];
  for (const c of codes.slice(-10)) {
    try { out.push((await api(`/api/order/${c}`)).order); } catch {}
  }
  state.myOrders = out.filter((o) => ["pending", "paid"].includes(o.status));
}

function board() { return state.data.boards.find((b) => b.id === state.boardId); }

// Same rule as the server: 48 hours, but unpaid squares go back 48 hours before kickoff;
// after that, new claims get 2 hours and never past kickoff.
function holdExpiry(kickoff, now = new Date()) {
  const H = 36e5, t = now.getTime();
  if (!kickoff) return new Date(t + 48 * H);
  const k = new Date(kickoff).getTime(), cutoff = k - 48 * H;
  return t < cutoff ? new Date(Math.min(t + 48 * H, cutoff)) : new Date(Math.min(t + 2 * H, Math.max(k, t)));
}

function render() {
  const b = board();
  const game = state.data.games[b.gameId] ?? { state: { started: false, finished: false, quarter: 1, afc: 0, nfc: 0 }, events: [] };
  const q = state.quarter ?? Math.min(game.state.quarter, 4);
  const sb = b.gameId === 1;
  // Boards for the same game sell one at a time.
  const sameGame = state.data.boards.filter((x) => x.gameId === b.gameId);
  const nextWaiting = sameGame.find((x) => x.id > b.id && x.status === "closed");
  const prevSelling = [...sameGame].reverse().find((x) => x.id < b.id && ["open", "priority"].includes(x.status));
  const kick = game.startsAt ? new Date(game.startsAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const superBowl = sb || /super bowl/i.test(game.note || "");
  document.title = superBowl ? "Super Bowl Squares" : `${b.name} Squares`;
  $("header.top h1").textContent = superBowl ? "🏈 Super Bowl Squares" : "🏈 Football Squares";
  // The game under the board's name: title, teams, kickoff, stadium.
  const placeholder = (t) => ["AFC", "NFC", "TBD"].includes(t);
  const teamsLine = placeholder(b.teams.afc) || placeholder(b.teams.nfc) ? "Teams TBD" : `${b.teams.afc} ${superBowl ? "vs" : "at"} ${b.teams.nfc}`;
  const gameLine = [game.note && !b.name.includes(game.note) ? game.note : null, teamsLine, kick || null, game.venue || null].filter(Boolean).join(" · ");
  $("#subtitle").textContent = [`${money(b.priceCents)} a square`, b.rules.perScoreCents > 0 ? "pays on every score change" : null].filter(Boolean).join(" · ");
  const r = b.rules;
  const qAmt = (i) => r.quarterCents[i] || 0;
  const mine = new Set(state.myOrders.filter((o) => o.boardId === b.id).flatMap((o) => o.squares));

  $("#tabs").innerHTML = state.data.boards.map((x) => `
    <button class="tab" role="tab" data-board="${x.id}" aria-selected="${x.id === b.id}">${esc(x.name)}
      <span class="badge ${x.status}">${x.status === "open" || x.status === "priority" ? `${x.counts.open} left` : STATUS_TEXT[x.status]}</span></button>`).join("");

  const selling = ["open", "priority"].includes(b.status);
  let banner = "";
  if (b.status === "open") banner = b.counts.open ? `<div class="banner good"><strong>${b.counts.open} of ${b.size} squares left</strong> on ${esc(b.name)}. Tap the squares you want.</div>` : `<div class="banner warn"><strong>${esc(b.name)} is full.</strong> ${nextWaiting ? `Join the ${esc(nextWaiting.name)} waitlist below.` : ""}</div>`;
  if (b.status === "priority") banner = `<div class="banner warn"><strong>${esc(b.name)} is open to the waitlist first</strong>, until ${when(b.priorityUntil)}. Use the phone number you joined with.</div>`;
  if (b.status === "closed") banner = `<div class="banner info"><strong>${esc(b.name)} isn't open yet.</strong> ${prevSelling ? `It opens once ${esc(prevSelling.name)} is full. Join the waitlist below for first pick.` : "Check back soon."}</div>`;
  if (b.status === "locked") banner = `<div class="banner info"><strong>Numbers are drawn.</strong> ${game.state.started ? "" : "Good luck!"} Tap ${b.numbers ? "Q1–Q4 to see each quarter's numbers" : ""}.</div>`;

  const mineOrders = state.myOrders.filter((o) => o.boardId === b.id);
  const myCard = mineOrders.length ? `<div class="card"><h2>Your squares</h2>${mineOrders.map((o) => `
      <div class="spread small"><span>${o.squareLabels.join(", ")} · ${o.status === "paid" ? '<span class="badge paid">Paid</span>' : '<span class="badge pending">Unpaid</span>'}</span>
      <a href="/?order=${o.code}">${o.status === "paid" ? "Details" : "Pay now"}</a></div>`).join("")}</div>` : "";

  const gameCard = game.state.started ? `<div class="card"><h2>Live</h2>${scoreHtml(b, game)}<h3>Payouts on ${esc(b.name)}</h3>${payoutRows(b, game)}</div>` : "";

  const waitFor = b.status === "closed" ? b : nextWaiting;
  const waitCard = waitFor
    ? `<div class="card spread"><div><strong>Want a square on ${esc(waitFor.name)}?</strong><div class="small muted">${waitFor.id === b.id ? "It isn't open yet." : `It opens once ${esc(b.name)} is full.`} The waitlist gets first pick.</div></div><button class="btn ghost" data-joinwait="${waitFor.id}">Join waitlist</button></div>` : "";

  const full = b.counts.paid + b.counts.pending;
  $("#main").innerHTML = `
    ${banner}
    <p class="small" style="margin:-4px 0 10px"><a href="#how">How it works &amp; payouts ↓</a></p>
    ${myCard}
    ${gameCard}
    <div class="card">
      <div class="spread"><div><h2 style="margin:0">${esc(b.name)}</h2>${gameLine ? `<div class="small muted">${esc(gameLine)}</div>` : ""}</div><span class="small muted">${full}/${b.size} taken · ${b.counts.paid} paid</span></div>
      ${quarterTabs(b, q)}
      ${gridHtml(b, { quarter: q, selected: state.selected, mine })}
      <div class="legend"><span class="l-open">Open</span><span class="l-sel">Your pick</span><span class="l-pend">Held, unpaid</span><span class="l-paid">Paid</span>${b.payouts.lines.length ? '<span class="l-win">Winner this quarter</span>' : ""}</div>
    </div>
    ${waitCard}
    <div class="card" id="how">
      <h2>How it works</h2>
      <ol class="small">
        ${b.status === "locked" ? "" : `<li>Tap the open squares you want, then enter your name and mobile number. ${money(b.priceCents)} a square.</li>
        <li>Pay by Venmo (leave the note as is) or cash to ${esc(SELLERS[seller])}.</li>
        <li>Unpaid squares are held for 48 hours.${game.startsAt ? ` <strong>All unpaid squares go back on the board 48 hours before kickoff</strong>; after that, new claims are held 2 hours (never past kickoff).` : ""} If they aren't paid in time, they go back on the board.</li>
        <li><strong>Save the link to your order page.</strong> That's where you check your squares and payment. We don't send texts.</li>`}
        <li>${b.status === "locked" ? "The numbers are drawn." : `Numbers are drawn at random once the board is full${game.auto ? ", or automatically at kickoff" : ""}.`} <strong>Everyone gets new numbers each quarter.</strong> Tap Q1–Q4 to see each quarter, or <strong>All</strong> to see every quarter at once. Columns are ${esc(b.teams.afc)}, rows are ${esc(b.teams.nfc)}: match the last digit of each team's score.${b.side === 5 ? " On this 25-square board each row and column covers 2 digits." : ""}</li>
        ${game.auto ? `<li>Scores and winners update automatically, usually within a few minutes of each score and the end of each quarter.</li>` : ""}
        ${b.status === "locked" ? "" : `<li>Splitting a square? Tap <strong>Add name</strong> when you claim it to put up to 4 names on it. The person who buys it pays and collects any winnings.</li>`}
        <li>Only first names show on the board.${b.status === "locked" ? " A square with “+2” is split: tap it to see every name." : ""}</li>
      </ol>
      <h2>Payouts</h2>
      <p class="small">Full board: ${b.size} squares × ${money(b.priceCents)} = <strong>${money(r.potCents)}</strong> pot.</p>
      <table class="small">
        ${r.perScoreCents > 0 ? `<tr><td>Every score change</td><td><strong>${money(r.perScoreCents)}</strong></td></tr>` : ""}
        ${qAmt(0) ? `<tr><td>End of Q1</td><td><strong>${money(qAmt(0))}</strong></td></tr>` : ""}
        ${qAmt(1) ? `<tr><td>Halftime</td><td><strong>${money(qAmt(1))}</strong></td></tr>` : ""}
        ${qAmt(2) ? `<tr><td>End of Q3</td><td><strong>${money(qAmt(2))}</strong></td></tr>` : ""}
        <tr><td>Final score</td><td><strong>${r.perScoreCents > 0 ? "Everything left" : money(r.potCents - qAmt(0) - qAmt(1) - qAmt(2))}</strong>${r.perScoreCents > 0 ? " in the pot" : ""}</td></tr>
      </table>
      <ul class="small">
        ${r.perScoreCents > 0 ? `<li>Score changes include 0-0 at kickoff, and every extra point or 2-point conversion counts on its own. Scores taken back by replay or penalty don't count.</li>` : ""}
        <li>Overtime scores use Q4 numbers, and the final is the score after overtime.</li>
        <li>Amounts above are for a full board. If a board doesn't fill, every payout shrinks to match (${Math.round(b.size * 0.8)} of ${b.size} sold = 80%). If an unsold square hits, that money goes to the final.</li>
      </ul>
    </div>
    <p class="small muted" style="text-align:center">Questions? Contact ${SELLERS[seller]}.</p>`;
  renderBar();
  if (!selling && state.selected.size) { state.selected.clear(); renderBar(); }
}

function renderBar() {
  const b = board();
  const n = state.selected.size;
  $("#bar").classList.toggle("hidden", n === 0);
  if (!n) return;
  $("#barCount").textContent = `${n} square${n > 1 ? "s" : ""} · ${money(n * b.priceCents)}`;
  $("#barSquares").textContent = [...state.selected].sort((a, b) => a - b).map(squareLabel).join(", ");
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-board]");
  if (tab) { state.boardId = Number(tab.dataset.board); state.selected.clear(); state.quarter = null; render(); return; }
  const qb = e.target.closest("[data-q]");
  if (qb) { state.quarter = Number(qb.dataset.q); render(); return; }
  const jw = e.target.closest("[data-joinwait]");
  if (jw) { openWaitlist(Number(jw.dataset.joinwait)); return; }
  if (e.target.closest("[data-close]")) { e.target.closest("dialog").close(); return; }
  const cell = e.target.closest(".sq");
  if (cell && state.data) {
    const i = Number(cell.dataset.i);
    const b = board();
    const sq = b.squares[i];
    if (sq.s !== "open") { toast(`${squareLabel(i)}: ${sq.a || sq.n} (${sq.s === "paid" ? "paid" : "held"})`); return; }
    if (!["open", "priority"].includes(b.status)) { toast(b.status === "locked" ? "This board is closed." : "This board isn't open yet."); return; }
    if (state.selected.has(i)) state.selected.delete(i);
    else if (state.selected.size >= 10) { toast("10 squares at a time, please."); return; }
    else state.selected.add(i);
    render();
  }
});

$("#barClear").onclick = () => { state.selected.clear(); render(); };
$("#barGo").onclick = () => {
  const b = board();
  const me = store.me;
  const f = $("#checkoutForm");
  f.firstName.value ||= me.firstName || "";
  f.lastName.value ||= me.lastName || "";
  f.phone.value ||= me.phone || "";
  const n = state.selected.size;
  $("#coSummary").textContent = `${b.name}: ${[...state.selected].sort((a, b) => a - b).map(squareLabel).join(", ")} · ${money(n * b.priceCents)}`;
  $("#coSeller").textContent = `You'll pay ${SELLERS[seller]}.`;
  const until = holdExpiry(state.data.games[b.gameId]?.startsAt);
  $("#coHold").textContent = `Your squares are held until ${until.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. If they aren't paid by then, they go back on the board.`;
  $("#coErr").textContent = "";
  $("#checkout").showModal();
};

// Optional names for a split square (up to 3 more, so 4 names on a square).
function splitRow(value = "") {
  const d = document.createElement("div");
  d.className = "split-row";
  d.innerHTML = `<input type="text" class="split-name" maxlength="40" placeholder="Friend's first name" autocomplete="off" value="${esc(value)}">
    <button type="button" class="x split-x" aria-label="Remove name">×</button>`;
  return d;
}
function syncAddName() {
  const n = $("#splitNames").children.length;
  $("#addName").hidden = n >= 3;
}
$("#addName").onclick = () => {
  if ($("#splitNames").children.length >= 3) return;
  const row = splitRow();
  $("#splitNames").append(row);
  row.querySelector("input").focus();
  syncAddName();
};
$("#splitNames").addEventListener("click", (e) => {
  const x = e.target.closest(".split-x");
  if (x) { x.closest(".split-row").remove(); syncAddName(); }
});

$("#checkoutForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = $("#coSubmit");
  const body = {
    boardId: state.boardId,
    squares: [...state.selected],
    firstName: f.firstName.value.trim(),
    lastName: f.lastName.value.trim(),
    phone: f.phone.value.trim(),
    method: f.method.value,
    seller,
    coNames: [...document.querySelectorAll(".split-name")].map((i) => i.value.trim()).filter(Boolean),
  };
  if (!body.firstName || !body.lastName) return ($("#coErr").textContent = "Enter your first and last name.");
  if (body.phone.replace(/\D/g, "").length < 10) return ($("#coErr").textContent = "Enter your 10-digit phone number.");
  btn.disabled = true;
  btn.textContent = "Holding…";
  try {
    const { order } = await api("/api/claim", { method: "POST", body });
    store.me = { firstName: body.firstName, lastName: body.lastName, phone: body.phone };
    store.addCode(order.code);
    location.href = `/?order=${order.code}`;
  } catch (err) {
    $("#coErr").textContent = err.message;
    if (err.taken) { err.taken.forEach((i) => state.selected.delete(i)); await load(); }
  } finally {
    btn.disabled = false;
    btn.textContent = "Hold my squares";
  }
});

// ---------------- waitlist ----------------
function openWaitlist(boardId) {
  const me = store.me;
  state.waitBoard = boardId;
  const wb = state.data?.boards.find((x) => x.id === boardId);
  const prev = wb && [...state.data.boards].reverse().find((x) => x.gameId === wb.gameId && x.id < wb.id && ["open", "priority"].includes(x.status));
  $("#wTitle").textContent = `${wb?.name ?? "Board"} waitlist`;
  $("#wText").textContent = `${wb?.name ?? "This board"} opens ${prev ? `once ${prev.name} is full` : "soon"}. People on the waitlist get first pick before it opens to everyone.`;
  const f = $("#waitlistForm");
  f.firstName.value ||= me.firstName || "";
  f.lastName.value ||= me.lastName || "";
  f.phone.value ||= me.phone || "";
  $("#wErr").textContent = "";
  $("#waitlistDlg").showModal();
}
$("#waitlistForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = { firstName: f.firstName.value.trim(), lastName: f.lastName.value.trim(), phone: f.phone.value.trim(), squaresWanted: Number(f.squaresWanted.value), seller, boardId: state.waitBoard };
  try {
    const r = await api("/api/waitlist", { method: "POST", body });
    store.me = { firstName: body.firstName, lastName: body.lastName, phone: body.phone };
    $("#waitlistDlg").close();
    const wb = state.data?.boards.find((x) => x.id === state.waitBoard);
    toast(r.updated ? "Updated your waitlist spot." : `You're on the ${wb?.name ?? ""} waitlist. You get first pick when it opens.`);
  } catch (err) {
    $("#wErr").textContent = err.message;
  }
});

// ---------------- order page ----------------
async function showOrder(code) {
  $("#tabs").innerHTML = "";
  let order;
  try {
    ({ order } = await api(`/api/order/${encodeURIComponent(code)}`));
  } catch (e) {
    $("#main").innerHTML = `<div class="banner bad">We couldn't find order ${esc(code)}.</div><p><a href="/">Back to the board</a></p>`;
    return;
  }
  store.addCode(order.code);
  const amt = money(order.amountCents);
  const squares = `${order.squareLabels.join(", ")} on Board ${order.boardId}`;
  const splitLine = order.coNames?.length ? `<p class="small">Names on ${order.squares.length > 1 ? "these squares" : "this square"}: <strong>${[order.firstName, ...order.coNames].map(esc).join(", ")}</strong>. ${esc(order.firstName)} pays and collects any winnings.</p>` : "";
  let body = "";
  if (order.status === "paid") {
    body = `<div class="banner good"><strong>You're in, ${esc(order.firstName)}! ✅</strong><br>Payment received for ${squares}.</div>
      <p class="small muted">Numbers are drawn once the board fills. Check back here or on the board during the game.</p>`;
  } else if (order.status === "pending" && order.method === "venmo") {
    body = `<div class="banner warn"><strong>Almost done: pay ${amt} on Venmo.</strong><br>${squares} are held for you (${timeLeft(order.expiresAt)}).</div>
      ${order.venmoLink ? `<a class="btn big venmo" href="${esc(order.venmoLink)}">Pay ${amt} with Venmo</a>` : ""}
      <ol class="steps small">
        <li>Tap the button. Venmo opens with the amount and note filled in.</li>
        <li><strong>Leave the note as is</strong>: it's how we match your payment: <code>${esc(order.venmoNote)}</code></li>
        <li>This page turns green once your payment is verified (usually within a few minutes).</li>
      </ol>
      ${order.venmoUsername ? `<p class="small muted">Paying by hand? Send ${amt} to <strong>@${esc(order.venmoUsername)}</strong> with the note <strong>${esc(order.venmoNote)}</strong>.</p>` : ""}`;
  } else if (order.status === "pending") {
    body = `<div class="banner warn"><strong>Pay ${amt} cash to ${esc(order.sellerName)}.</strong><br>${squares} are held for you (${timeLeft(order.expiresAt)}). Once ${esc(order.sellerName)} has your cash, this page turns green.</div>`;
  } else {
    body = `<div class="banner bad"><strong>This hold has ended.</strong><br>${squares} went back on the board because they weren't paid in time. If you already paid, contact ${esc(order.sellerName)}.</div>`;
  }
  body += splitLine;
  body += `<p class="small"><strong>Save this page.</strong> Bookmark it or keep the link. It's where you check your squares and payment, and we don't send texts.</p>`;
  $("#main").innerHTML = `
    <div class="card">
      <div class="spread"><h2 style="margin:0">Order <span class="big-code">${esc(order.code)}</span></h2>
        <span class="badge ${order.status === "paid" ? "paid" : order.status === "pending" ? "pending" : "danger"}">${order.status === "paid" ? "Paid" : order.status === "pending" ? "Unpaid" : "Ended"}</span></div>
      ${body}
      <p class="small muted">Bookmark this page to check your status. Ordered ${when(order.createdAt)}.</p>
    </div>
    <div id="w2"></div>
    <p><a class="btn ghost" href="/?board=${order.boardId}">← Back to the board</a></p>`;
  // Offer the waitlist for the next board of the same game, if one is waiting to open.
  api("/api/boards").then((d) => {
    state.data = d;
    const ob = d.boards.find((x) => x.id === order.boardId);
    const nw = ob && d.boards.find((x) => x.gameId === ob.gameId && x.id > ob.id && x.status === "closed");
    if (nw && $("#w2")) $("#w2").outerHTML = `<div class="card spread"><div><strong>Want a square on ${esc(nw.name)} too?</strong><div class="small muted">It opens once ${esc(ob.name)} is full. The waitlist gets first pick.</div></div><button class="btn ghost" data-joinwait="${nw.id}">Join waitlist</button></div>`;
  }).catch(() => {});
  if (order.status === "pending") setTimeout(() => document.visibilityState === "visible" ? showOrder(code) : setTimeout(() => showOrder(code), 15000), 15000);
}

// ---------------- start ----------------
const orderCode = params.get("order");
if (orderCode) {
  showOrder(orderCode.toUpperCase());
} else {
  loadMyOrders().then(() => state.data && render());
  load();
  setInterval(() => { if (document.visibilityState === "visible" && !$("#checkout").open) load(); }, 20000);
}
