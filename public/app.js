import { $, $$, api, esc, gridHtml, money, payoutRows, quarterTabs, scoreHtml, squareLabel, toast, when } from "/common.js";

const params = new URLSearchParams(location.search);
const state = { data: null, boardId: null, selected: new Set(), quarter: null };

const STATUS_TEXT = { open: "Open", priority: "Waitlist first", closed: "Not open yet", locked: "Numbers drawn" };

// ---------------- boards ----------------
async function load() {
  try {
    state.data = await api("/api/boards");
  } catch (e) {
    if (e.status === 401) { location.replace("/admin.html"); return; } // not logged in
    $("#main").innerHTML = `<div class="banner bad">Couldn't load the board. ${esc(e.message)}</div>`;
    return;
  }
  if (!state.boardId) {
    const b = state.data.boards;
    const firstSelling = b.find((x) => ["open", "priority"].includes(x.status) && x.counts.open > 0);
    const asked = Number(params.get("board"));
    state.boardId = b.some((x) => x.id === asked) ? asked : (firstSelling ?? b[0])?.id;
  }
  if (!board()) state.boardId = state.data.boards[0]?.id;
  if (!board()) { $("#main").innerHTML = `<p class="muted">No boards yet. Start one on the <a href="/admin.html#boards">Boards tab</a>.</p>`; return; }
  render();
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
  document.title = `${b.name} · Football Squares`;
  // The game under the board's name: title, teams, kickoff, stadium.
  const placeholder = (t) => ["AFC", "NFC", "TBD"].includes(t);
  const teamsLine = placeholder(b.teams.afc) || placeholder(b.teams.nfc) ? "Teams TBD" : `${b.teams.afc} ${superBowl ? "vs" : "at"} ${b.teams.nfc}`;
  const gameLine = [game.note && !b.name.includes(game.note) ? game.note : null, teamsLine, kick || null, game.venue || null].filter(Boolean).join(" · ");
  $("#subtitle").textContent = [`${money(b.priceCents)} a square`, b.rules.perScoreCents > 0 ? "pays on every score change" : null].filter(Boolean).join(" · ");
  const r = b.rules;
  const qAmt = (i) => r.quarterCents[i] || 0;

  $("#tabs").innerHTML = state.data.boards.map((x) => `
    <button class="tab" role="tab" data-board="${x.id}" aria-selected="${x.id === b.id}">${esc(x.name)}
      <span class="badge ${x.status}">${x.status === "open" || x.status === "priority" ? `${x.counts.open} left` : STATUS_TEXT[x.status]}</span></button>`).join("");

  const selling = ["open", "priority"].includes(b.status);
  let banner = "";
  if (b.status === "open") banner = b.counts.open ? `<div class="banner good"><strong>${b.counts.open} of ${b.size} squares left</strong> on ${esc(b.name)}. Tap squares, then add the person.</div>` : `<div class="banner warn"><strong>${esc(b.name)} is full.</strong> ${nextWaiting ? `Add people to the ${esc(nextWaiting.name)} waitlist below.` : ""}</div>`;
  if (b.status === "priority") banner = `<div class="banner warn"><strong>${esc(b.name)} is open to the waitlist first</strong>, until ${when(b.priorityUntil)}.</div>`;
  if (b.status === "closed") banner = `<div class="banner info"><strong>${esc(b.name)} isn't open yet.</strong> ${prevSelling ? `It opens once ${esc(prevSelling.name)} is full. Add people to its waitlist below.` : `Open it on the <a href="/admin.html#boards">Boards tab</a>.`}</div>`;
  if (b.status === "locked") banner = `<div class="banner info"><strong>Numbers are drawn.</strong> ${game.state.started ? "" : "Good luck!"} Tap ${b.numbers ? "Q1–Q4 to see each quarter's numbers" : ""}.</div>`;

  const gameCard = game.state.started ? `<div class="card"><h2>Live</h2>${scoreHtml(b, game)}<h3>Payouts on ${esc(b.name)}</h3>${payoutRows(b, game)}</div>` : "";

  const waitFor = b.status === "closed" ? b : nextWaiting;
  const waitCard = waitFor
    ? `<div class="card spread"><div><strong>Someone want a square on ${esc(waitFor.name)}?</strong><div class="small muted">${waitFor.id === b.id ? "It isn't open yet." : `It opens once ${esc(b.name)} is full.`} The waitlist gets first pick.</div></div><button class="btn ghost" data-joinwait="${waitFor.id}">Add to waitlist</button></div>` : "";

  const full = b.counts.paid + b.counts.pending;
  $("#main").innerHTML = `
    ${banner}
    ${gameCard}
    <div class="card">
      <div class="spread"><div><h2 style="margin:0">${esc(b.name)}</h2>${gameLine ? `<div class="small muted">${esc(gameLine)}</div>` : ""}</div><span class="small muted">${full}/${b.size} taken · ${b.counts.paid} paid</span></div>
      ${quarterTabs(b, q)}
      ${gridHtml(b, { quarter: q, selected: state.selected })}
      <div class="legend"><span class="l-open">Open</span><span class="l-sel">Picked</span><span class="l-pend">Held, unpaid</span><span class="l-paid">Paid</span>${b.payouts.lines.length ? '<span class="l-win">Winner this quarter</span>' : ""}</div>
    </div>
    ${waitCard}
    <div class="card" id="how">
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
`;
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
  const f = $("#checkoutForm");
  f.reset(); $("#splitNames").innerHTML = ""; syncAddName();
  f.seller.value = state.data.me;
  const n = state.selected.size;
  $("#coSummary").textContent = `${b.name}: ${[...state.selected].sort((a, b) => a - b).map(squareLabel).join(", ")} · ${money(n * b.priceCents)}`;
  const until = holdExpiry(state.data.games[b.gameId]?.startsAt);
  $("#coHold").textContent = `Held as unpaid until ${until.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. If they aren't paid by then, they go back on the board.`;
  $("#coErr").textContent = "";
  $("#checkout").showModal();
};

// Optional names for a split square (up to 3 more, so 4 names on a square).
function splitRow(value = "") {
  const d = document.createElement("div");
  d.className = "split-row";
  d.innerHTML = `<input type="text" class="split-name" maxlength="40" placeholder="Other first name" autocomplete="off" value="${esc(value)}">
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
    seller: f.seller.value,
    coNames: [...document.querySelectorAll(".split-name")].map((i) => i.value.trim()).filter(Boolean),
  };
  if (!body.firstName || !body.lastName) return ($("#coErr").textContent = "Enter a first and last name.");
  if (body.phone && body.phone.replace(/\D/g, "").length < 10) return ($("#coErr").textContent = "Enter a 10-digit phone number, or leave it blank.");
  btn.disabled = true;
  btn.textContent = "Adding…";
  try {
    const { order } = await api("/api/claim", { method: "POST", body });
    state.selected.clear();
    $("#checkout").close();
    toast(`${order.firstName} added: ${order.squareLabels.join(", ")}`);
    await load();
  } catch (err) {
    $("#coErr").textContent = err.message;
    if (err.taken) { err.taken.forEach((i) => state.selected.delete(i)); await load(); }
  } finally {
    btn.disabled = false;
    btn.textContent = "Add to the board";
  }
});

// ---------------- waitlist ----------------
function openWaitlist(boardId) {
  state.waitBoard = boardId;
  const wb = state.data?.boards.find((x) => x.id === boardId);
  const prev = wb && [...state.data.boards].reverse().find((x) => x.gameId === wb.gameId && x.id < wb.id && ["open", "priority"].includes(x.status));
  $("#wTitle").textContent = `${wb?.name ?? "Board"} waitlist`;
  $("#wText").textContent = `${wb?.name ?? "This board"} opens ${prev ? `once ${prev.name} is full` : "soon"}. `;
  const f = $("#waitlistForm");
  f.reset();
  $("#wErr").textContent = "";
  $("#waitlistDlg").showModal();
}
$("#waitlistForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = { firstName: f.firstName.value.trim(), lastName: f.lastName.value.trim(), phone: f.phone.value.trim(), squaresWanted: Number(f.squaresWanted.value), boardId: state.waitBoard };
  try {
    const r = await api("/api/waitlist", { method: "POST", body });
    $("#waitlistDlg").close();
    const wb = state.data?.boards.find((x) => x.id === state.waitBoard);
    toast(r.updated ? "Waitlist spot updated." : `Added to the ${wb?.name ?? ""} waitlist.`);
  } catch (err) {
    $("#wErr").textContent = err.message;
  }
});

// ---------------- start ----------------
load();
setInterval(() => { if (document.visibilityState === "visible" && !$("#checkout").open && !$("#waitlistDlg").open) load(); }, 20000);
