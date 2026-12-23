"use strict";

const SLOTS = [1, 2, 3, 4];
const HISTORY_WEEKS_BACK = 3; // current week + the 3 previous weeks (Sun-Sat, BC time)
// Survey schedule: window (24h, minutes from midnight) and fuels per slot.
const SCHEDULE = {
  1: { start: "05:00", end: "08:05", fuels: ["Regular"] },
  2: { start: "09:55", end: "12:05", fuels: ["Regular", "Diesel"], tuesday: ["Propane"] },
  3: { start: "13:55", end: "16:05", fuels: ["Regular"] },
  4: { start: "17:55", end: "20:05", fuels: ["Regular"] },
};
const STATIONS = [
  { id: "chevron", icon: "/icons/stations/chevron.svg", name: "Chevron", addr: "196 SE Marine Dr – Main St", slots: [1, 2, 3, 4] },
  { id: "petrocanada", icon: "/icons/stations/petrocanada.svg", name: "Petro-Canada", addr: "710 SE Marine Dr – Fraser St", slots: [1, 2, 3] },
  { id: "esso", icon: "/icons/stations/esso.svg", name: "Esso", addr: "688 SE Marine Dr – Fraser St", slots: [1, 2, 3] },
];
const stationsFor = (slot) => STATIONS.filter((st) => st.slots.includes(slot));
const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const fmt12 = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
};
const fuelsFor = (slot, date) => {
  const sc = SCHEDULE[slot];
  const isTue = new Date(date + "T12:00:00Z").getUTCDay() === 2;
  return isTue && sc.tuesday ? [...sc.fuels, ...sc.tuesday] : sc.fuels;
};
function windowState(slot, date) {
  const now = bcClock();
  if (date !== now.date) return date < now.date ? "closed" : "upcoming";
  const m = now.min;
  const sc = SCHEDULE[slot];
  return m < toMin(sc.start) ? "upcoming" : m <= toMin(sc.end) ? "open" : "closed";
}
const LS_TYPE = "fsm.loginType";

const $ = (s) => document.querySelector(s);
const state = { users: [], requests: [], me: null, today: [], history: [], tab: "today" };
const ROLES = ["Employee", "Supervisor", "Manager"];

// ---------- helpers ----------
const pad = (n) => String(n).padStart(2, "0");

// ---- British Columbia time ----
// BC ended seasonal clock changes: last change was spring-forward 2026-03-08 02:00 PST (10:00 UTC);
// after that BC stays on UTC-7 permanently. Devices with older tz data would still report UTC-8
// after Nov 1 2026, so we hard-code the new rule for instants on/after the switch and use Intl
// (America/Vancouver) only for earlier instants. Time is also corrected by the server's clock.
const BC_SWITCH_MS = Date.UTC(2026, 2, 8, 10, 0, 0);
let clockSkew = 0; // server time - device time, ms
const nowMs = () => Date.now() + clockSkew;
function bcOffsetMin(ms) {
  if (ms >= BC_SWITCH_MS) return -420;
  const v = new Intl.DateTimeFormat("en-US", { timeZone: "America/Vancouver", timeZoneName: "longOffset" })
    .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value || "";
  const m = /GMT([+-])(\d\d):(\d\d)/.exec(v);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -480;
}
function bcClock(ms = nowMs()) {
  const d = new Date(ms + bcOffsetMin(ms) * 60000);
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, min: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}
const bcToday = () => bcClock().date;
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const fmtDay = (iso) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const fmtMin = (min) => fmt12(`${pad(Math.floor(min / 60))}:${pad(min % 60)}`);
const fmtClock = (ms = nowMs()) => {
  const c = bcClock(ms), sec = Math.floor(ms / 1000) % 60;
  const h = Math.floor(c.min / 60), m = c.min % 60;
  return `${h % 12 || 12}:${pad(m)}:${pad(sec)} ${h < 12 ? "AM" : "PM"}`;
};
const fmtTime = (utc) => {
  const ms = Date.parse(utc.replace(" ", "T") + "Z");
  const c = bcClock(ms);
  return fmtMin(c.min);
};

// Editing is allowed only on devices set to a British Columbia time zone.
const BC_ZONES = new Set(["America/Vancouver", "Canada/Pacific", "America/Dawson_Creek", "America/Fort_Nelson", "America/Creston", "America/Cranbrook"]);
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
const IS_DEV = ["localhost", "127.0.0.1"].includes(location.hostname);
// TEMPORARILY OFF: set to true to block editing on devices outside a BC time zone.
const ENFORCE_BC_TZ = false;
const inBC = () => IS_DEV || !ENFORCE_BC_TZ || BC_ZONES.has(deviceZone());
const canEdit = () => inBC();

function tzBanner() {
  if (inBC()) return document.createDocumentFragment();
  return el("div", { class: "banner", role: "alert" },
    el("strong", {}, "Editing is disabled. "),
    `This device is set to ${deviceZone() || "an unknown time zone"}, not a British Columbia time zone. `,
    el("span", {}, "Surveys are scheduled in BC time (now ", el("b", { class: "bc-clock" }, fmtClock()), ", UTC−7). "),
    "Change the device time zone to Vancouver / Pacific to confirm surveys.");
}

// One-time "new feature" card for notifications. Remembered per device; hidden once dismissed or once
// notifications are switched on. (Temporary: delete this function, its call in renderToday and .promo CSS later.)
const PROMO_KEY = "fsm.promo.notify";
const promoSeen = () => { try { return localStorage.getItem(PROMO_KEY) === "1"; } catch { return true; } };
function dismissPromo() { try { localStorage.setItem(PROMO_KEY, "1"); } catch {} renderToday(); }
function notifyPromo() {
  if (!state.me || promoSeen()) return document.createDocumentFragment(); // not null: replaceChildren(null) would print "null"
  return el("div", { class: "promo", role: "region", "aria-label": "New feature" },
    el("div", { class: "promo-ic" }, ic("bell")),
    el("div", { class: "promo-body" },
      el("div", {}, el("span", { class: "promo-new" }, "New"), el("strong", {}, "Survey notifications")),
      el("p", {}, "Get a push when a survey opens or is about to close. Choose your own days and surveys."),
      el("div", { class: "promo-actions" },
        el("button", { class: "primary small", type: "button", onclick: () => { dismissPromo(); openAccount(); } }, "Set up"),
        el("button", { class: "small", type: "button", onclick: dismissPromo }, "Not now"))));
}

// Weeks start on SUNDAY (Sun-Sat), app-wide: dashboard, history, weekly reports.
const WEEK_STARTS_ON = 0; // 0 = Sunday
const weekStart = (iso) => addDays(iso, -((new Date(iso + "T12:00:00Z").getUTCDay() - WEEK_STARTS_ON + 7) % 7));
const fmtShort = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
}

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch("/api" + path, {
      ...opts,
      headers: opts.body ? { "content-type": "application/json" } : undefined,
    });
  } catch {
    throw new Error("You appear to be offline.");
  }
  const sd = Date.parse(res.headers.get("date") || "");
  if (sd) clockSkew = sd - Date.now();
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/login") { state.me = null; render(); throw new Error("Please log in."); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const isManager = () => state.me?.role === "Manager";
const isSupervisor = () => state.me?.role === "Supervisor";
// Override = confirm/undo other people's records. Manager: any past day. Supervisor: current Sun-Sat week only.
const canOverrideDate = (date) => {
  const today = bcToday();
  if (date > today) return false;
  return isManager() || (isSupervisor() && date >= weekStart(today));
};
// May the logged-in user change this slot's record (r = existing confirmation or undefined) on this date?
const mayEdit = (date, r) => {
  if (date > bcToday()) return false;
  if (date === bcToday()) return !r || r.user_id === state.me?.id || isManager() || isSupervisor();
  return canOverrideDate(date);
};


// ---------- data ----------
let requestsWarned = false;
async function loadUsers() {
  try { state.me = await api("/me"); } catch { state.me = null; }
  state.users = state.me ? await api("/users") : [];
  // Pending account requests are optional: if this fails (e.g. migration-006 not applied yet) the rest of the app must still work.
  state.requests = [];
  if (isManager()) {
    try { state.requests = await api("/requests"); }
    catch (e) { if (!requestsWarned) { requestsWarned = true; toast("Account requests unavailable: " + e.message, 6000); } }
  }
  $("#account").replaceChildren(...(state.me ? [ic("user"), el("span", { class: "acct-name" }, state.me.name), ic("chevron-down")] : []));
}

async function loadSurveys() {
  const to = bcToday();
  const from = addDays(weekStart(to), -7 * HISTORY_WEEKS_BACK);
  state.history = await api(`/surveys?from=${from}&to=${to}`);
  state.today = state.history.filter((r) => r.date === to);
}

async function refresh() {
  try {
    await loadUsers();
    if (state.me) await loadSurveys();
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ---------- rendering ----------
function render() {
  const out = !state.me;
  document.body.classList.toggle("loggedout", out);
  $("#account").hidden = out;
  $("#theme").hidden = !out;
  document.querySelector('#tabs [data-tab="accounts"]').hidden = !isManager();
  if (out) { showLogin(); return; }
  $("#login").hidden = true;
  if (state.tab === "accounts" && !isManager()) setTab("today");
  renderToday();
  renderHistory();
  if (isManager()) renderAccounts();
}

const fmtDur = (min) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${Math.max(min, 1)}m`);

// Summary card at the top of Today: date + live BC clock, today's progress (one bar per survey),
// what is happening next, and the "This week" link that opens the weekly dashboard.
function heroEl(date, done, total) {
  const nowMin = bcClock().min;
  const count = state.today.length;
  const week = weekStats(weekStart(date));
  const weekPct = week.required ? Math.round((week.completed / week.required) * 100) : 0;

  const segs = SLOTS.map((slot) => {
    const sts = stationsFor(slot);
    const n = sts.filter((st) => done.has(`${slot}|${st.id}`)).length;
    const ws = windowState(slot, date);
    return el("div", { class: `seg-bar ${ws === "open" ? "is-open" : ""}`, title: `Survey ${slot}: ${n} of ${sts.length} confirmed` },
      el("div", { class: "seg-track" }, el("i", { class: n === sts.length ? "full" : "", style: `width:${(n / sts.length) * 100}%` })),
      el("span", {}, `S${slot}`));
  });

  let next;
  const open = SLOTS.find((sl) => windowState(sl, date) === "open");
  const upcoming = SLOTS.find((sl) => windowState(sl, date) === "upcoming");
  if (count >= total) next = ["All surveys done today", "done"];
  else if (open) next = [`Survey ${open} · ${fmtDur(toMin(SCHEDULE[open].end) - nowMin)} left`, "open"];
  else if (upcoming) next = [`Survey ${upcoming} opens in ${fmtDur(toMin(SCHEDULE[upcoming].start) - nowMin)}`, ""];
  else next = ["Today's windows are closed", ""];

  return el("div", { class: "hero card" },
    el("div", { class: "hero-top" },
      el("div", {}, el("strong", { class: "hero-date" }, fmtDay(date)),
        el("div", { class: "muted" }, el("b", {}, String(count)), ` / ${total} done today`)),
      el("div", { class: "hero-time" }, el("span", { class: "hero-clock bc-clock" }, fmtClock()), el("div", { class: "muted" }, "BC time"))),
    el("div", { class: "seg-bars" }, segs),
    el("div", { class: "hero-foot" },
      el("span", { class: `hero-next ${next[1]}` }, next[0]),
      el("button", { class: "chip small hero-week", type: "button", title: "Weekly dashboard", "aria-expanded": String(dashOpen),
        onclick: () => { dashOpen = !dashOpen; renderToday(); } },
        `Week ${weekPct}%`, ic(dashOpen ? "chevron-up" : "chevron-down"))));
}

// Circular progress for a survey card: arc = confirmed / required stations, count in the middle.
function progressRing(n, total) {
  const R = 20, C = 2 * Math.PI * R;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  for (const cls of ["ring-track", "ring-arc"]) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("class", cls); c.setAttribute("cx", "24"); c.setAttribute("cy", "24"); c.setAttribute("r", String(R));
    if (cls === "ring-arc") { c.setAttribute("stroke-dasharray", String(C)); c.setAttribute("stroke-dashoffset", String(C * (1 - (total ? n / total : 0)))); }
    svg.append(c);
  }
  return el("span", { class: `ring ${n === total ? "full" : ""}`, role: "img", "aria-label": `${n} of ${total} confirmed` }, svg, el("b", {}, `${n}/${total}`));
}

const picks = new Map(); // `${date}|${slot}` -> Set of station ids ticked for a bulk Done (survives the per-minute re-render)

function renderToday() {
  const root = $("#tab-today");
  const date = bcToday();
  const editable = canEdit();
  const done = new Map(state.today.map((r) => [`${r.slot}|${r.station}`, r]));
  const total = SLOTS.reduce((n, sl) => n + stationsFor(sl).length, 0);

  root.replaceChildren(
    tzBanner(),
    notifyPromo(),
    heroEl(date, done, total),
    dashboardEl(),
    // The survey that is open right now goes first; the rest stay in order (Array.sort is stable).
    ...[...SLOTS].sort((a, b) => (windowState(b, date) === "open") - (windowState(a, date) === "open")).map((slot) => {
      const sc = SCHEDULE[slot];
      const ws = windowState(slot, date);
      const sts = stationsFor(slot);
      const n = sts.filter((st) => done.has(`${slot}|${st.id}`)).length;
      const range = `${fmt12(sc.start)} – ${fmt12(sc.end)}`;
      const allDone = n === sts.length;
      // Status pill: all done (green) / N missed (red, window over) / otherwise the window state.
      const pill = allDone ? ["All done", "win-done"]
        : ws === "closed" ? [`${sts.length - n} missed`, "win-miss"]
        : ws === "open" ? ["Open now", "win-open"] : ["Upcoming", "win-upcoming"];
      // Line under the title: live countdown while open (amber in the last 40 min), "opens in" before it starts.
      const mins = date === bcClock().date ? (ws === "open" ? toMin(sc.end) - bcClock().min : toMin(sc.start) - bcClock().min) : 0;
      const span = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${Math.max(m, 1)}m`);
      const sub = ws === "open" && date === bcClock().date
        ? el("div", { class: `slot-sub${mins <= 40 && !allDone ? " soon" : ""}` }, ic("clock"), `Closes ${fmt12(sc.end)} · `, el("b", {}, `${span(mins)} left`))
        : ws === "upcoming" && date === bcClock().date
          ? el("div", { class: "slot-sub muted" }, `${range} · opens in ${span(mins)}`)
          : el("div", { class: "slot-sub muted" }, range);

      // Multi-select: tick several pending stations, then one Done confirms them together.
      const pending = sts.filter((st) => !done.has(`${slot}|${st.id}`));
      const key = `${date}|${slot}`;
      const picked = (picks.get(key) || new Set());
      for (const id of [...picked]) if (!pending.some((st) => st.id === id)) picked.delete(id); // confirmed by someone else meanwhile
      picks.set(key, picked);
      const bar = el("div", { class: "pickbar" });
      const paintBar = () => {
        const all = picked.size === pending.length;
        const selAll = el("button", { type: "button", ...(editable ? {} : { disabled: "" }),
          onclick: () => { picked.clear(); if (!all) pending.forEach((st) => picked.add(st.id)); card.querySelectorAll(".pick input").forEach((i) => { i.checked = picked.has(i.dataset.id); }); paintBar(); } },
          all ? "Clear" : pending.length > 1 ? "Select all" : "Select");
        const go = el("button", { type: "button", class: "primary", ...(editable && picked.size ? {} : { disabled: "" }),
          onclick: () => confirmSlots(date, slot, pending.filter((st) => picked.has(st.id))) }, picked.size ? `Done · ${picked.size}` : "Done");
        bar.replaceChildren(selAll, go);
      };

      // Open card: a gentle pulsing glow. The negative delay keeps the pulse in phase when the card is re-rendered each minute.
      const card = el("div", { class: `card slot-${ws}${allDone ? " all-done" : ""}`, ...(ws === "open" ? { style: `animation-delay:-${Date.now() % 2800}ms` } : {}) },
        el("div", { class: "row" },
          el("div", { class: "slot-head" },
            el("div", { class: "slot-title" }, el("strong", {}, `Survey ${slot}`), el("span", { class: `win ${pill[1]}` }, pill[0])),
            sub),
          progressRing(n, sts.length)),
        el("div", { class: "fuels" }, fuelsFor(slot, date).map((f) => el("span", { class: `fuel fuel-${f.toLowerCase()}` }, f))),
        fuelsFor(slot, date).includes("Propane") ? el("div", { class: "propane-note" }, ic("flame"), "Tuesday: Propane must be surveyed in this survey as well.") : null,
        el("div", { class: "st-list" }, ...sts.map((st) => {
          const r = done.get(`${slot}|${st.id}`);
          const name = el("div", { class: "st-name" }, el("strong", {}, st.name), el("span", { class: "muted" }, ` · ${st.addr}`));
          if (r) {
            return el("div", { class: "st-row" },
              el("div", { class: "st-lg" }, el("div", { class: `st-logo st-${st.id}` }, el("img", { src: st.icon, alt: "", draggable: "false" })), el("i", { class: "st-badge" }, ic("check"))),
              el("div", { class: "grow" }, name, el("div", { class: "st-stat status-done" }, `${r.user_name} · ${fmtTime(r.confirmed_at)}`)),
              mayEdit(date, r)
                ? el("button", { type: "button", class: "small", ...(editable ? {} : { disabled: "" }), onclick: () => undo(date, slot, st) }, "Undo")
                : el("button", { type: "button", class: "small locked", "aria-disabled": "true", onclick: () => toast(`Only ${r.user_name}, a supervisor or a manager can undo this.`, 3500) }, ic("lock"), "Locked"));
          }
          const box = el("input", { type: "checkbox", "data-id": st.id, "aria-label": `Select ${st.name}`, ...(editable ? {} : { disabled: "" }),
            ...(picked.has(st.id) ? { checked: "" } : {}),
            onchange: (e) => { e.target.checked ? picked.add(st.id) : picked.delete(st.id); paintBar(); } });
          return el("label", { class: "st-row pick" },
            el("div", { class: "st-lg" }, el("div", { class: `st-logo st-${st.id}` }, el("img", { src: st.icon, alt: "", draggable: "false" }))),
            el("div", { class: "grow" }, name, el("div", { class: ws === "closed" ? "st-stat status-missed" : "st-stat status-pending" }, ws === "closed" ? "Not confirmed" : "Pending")),
            box);
        })),
        pending.length ? bar : null);
      if (pending.length) paintBar();
      return card;
    })
  );
}

// ---------- dashboard ----------
// For a Sun-Sat week: required = every scheduled station-survey; completed = confirmed;
// missed = not confirmed and its survey window has already closed. Each also lists which surveys they are.
function weekStats(ws) {
  const rec = new Map(state.history.map((r) => [`${r.date}|${r.slot}|${r.station}`, r]));
  const done = [], missed = [];
  let required = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(ws, i);
    for (const slot of SLOTS) for (const st of stationsFor(slot)) {
      required++;
      const r = rec.get(`${date}|${slot}|${st.id}`);
      if (r) done.push({ date, slot, st, r });
      else if (windowState(slot, date) === "closed") missed.push({ date, slot, st });
    }
  }
  return { required, completed: done.length, missed: missed.length, done, missedList: missed };
}

let dashOpen = false; // weekly dashboard panel, closed by default; remembered across re-renders
let dashSel = null;   // { ws, kind: "completed" | "missed" } - which list is expanded
function toggleSel(ws, kind) {
  dashSel = dashSel && dashSel.ws === ws && dashSel.kind === kind ? null : { ws, kind };
  renderToday();
}

// Which surveys were completed / missed, grouped by day (newest first) so it's easy to see the day and time.
function surveyListEl(stats, kind) {
  const items = kind === "completed" ? stats.done : stats.missedList;
  if (!items.length) return el("p", { class: "muted small-note dl-empty" }, kind === "completed" ? "No surveys completed yet." : "No missed surveys. Nice work.");
  const byDay = new Map();
  for (const it of items) byDay.set(it.date, [...(byDay.get(it.date) || []), it]);
  const days = [...byDay.keys()].sort().reverse();
  return el("div", { class: `dlist dl-${kind}` }, days.map((date) =>
    el("div", { class: "dl-day" },
      el("div", { class: "dl-head" }, el("strong", {}, fmtDay(date)), el("span", { class: "muted" }, `${byDay.get(date).length}`)),
      byDay.get(date).sort((x, y) => x.slot - y.slot || x.st.name.localeCompare(y.st.name)).map((it) =>
        el("div", { class: "dl-row" },
          el("span", { class: kind === "completed" ? "status-done" : "status-missed" }, ic(kind === "completed" ? "check" : "x")),
          el("div", { class: "dl-main" },
            el("div", {}, el("strong", {}, `Survey ${it.slot}`), el("span", { class: "muted" }, ` · ${it.st.name}`)),
            el("div", { class: "muted small-note" },
              `${fmt12(SCHEDULE[it.slot].start)} – ${fmt12(SCHEDULE[it.slot].end)}`,
              kind === "completed" ? ` · ${it.r.user_name}, ${fmtTime(it.r.confirmed_at)}` : " · Not confirmed")))))));
}

function dashboardEl() {
  const thisWeek = weekStart(bcToday());
  const weekLabel = (ws) => `${fmtShort(ws)} – ${fmtShort(addDays(ws, 6))}`;
  const seg = (n, total, cls) => n ? el("i", { class: cls, style: `width:${(n / total) * 100}%`, title: `${n}` }) : null;
  const pctOf = (n, t) => (t ? Math.round((n / t) * 100) : 0);
  const sel = (ws, kind) => dashSel && dashSel.ws === ws && dashSel.kind === kind;

  const cur = weekStats(thisWeek);
  const tile = (label, n, cls) => el("div", { class: `stat ${cls}` }, el("div", { class: "stat-n" }, String(n)), el("div", { class: "stat-l" }, label));
  const tileBtn = (ws, kind, label, n, cls) => el("button", {
    type: "button", class: `stat ${cls}${sel(ws, kind) ? " on" : ""}`, "aria-pressed": String(!!sel(ws, kind)),
    title: `Show ${kind} surveys`, onclick: () => toggleSel(ws, kind) },
    el("div", { class: "stat-n" }, String(n)),
    el("div", { class: "stat-l" }, label, ic(sel(ws, kind) ? "chevron-up" : "chevron-down")));
  const panel = (ws, stats) => dashSel && dashSel.ws === ws ? surveyListEl(stats, dashSel.kind) : null;

  const past = [1, 2, 3].map((w) => {
    const ws = addDays(thisWeek, -7 * w);
    const st = weekStats(ws);
    const link = (kind, n, label, cls) => el("button", { type: "button", class: `nlink ${cls}${sel(ws, kind) ? " on" : ""}`, onclick: () => toggleSel(ws, kind) },
      el("b", {}, String(n)), ` ${label}`);
    return el("div", { class: "card week" },
      el("div", { class: "week-head" },
        el("strong", {}, weekLabel(ws)),
        el("span", { class: "muted" }, `${pctOf(st.completed, st.required)}% completed`)),
      el("div", { class: "stack" }, seg(st.completed, st.required, "s-done"), seg(st.missed, st.required, "s-miss")),
      el("div", { class: "nums" },
        el("span", {}, el("b", {}, String(st.required)), " required"),
        link("completed", st.completed, "completed", "n-done"),
        link("missed", st.missed, "missed", "n-miss")),
      panel(ws, st));
  });

  const content = [
    el("div", { class: "card week" },
      el("div", { class: "week-head" },
        el("div", {}, el("strong", {}, "This week"), el("div", { class: "muted" }, weekLabel(thisWeek))),
        el("span", { class: "big-pct" }, `${pctOf(cur.completed, cur.required)}%`)),
      el("div", { class: "stack" }, seg(cur.completed, cur.required, "s-done"), seg(cur.missed, cur.required, "s-miss")),
      el("div", { class: "stats" },
        tile("Required", cur.required, "st-req"),
        tileBtn(thisWeek, "completed", "Completed", cur.completed, "st-done"),
        tileBtn(thisWeek, "missed", "Missed", cur.missed, "st-miss")),
      panel(thisWeek, cur)),
    el("h2", { class: "sec" }, "Previous weeks"),
    ...past,
    el("p", { class: "muted small-note" }, "Tap Completed or Missed to see which surveys, with the day and time. Missed = not confirmed after its survey window closed. Weeks run Sunday–Saturday (BC time).")
  ];
  // Opened/closed from the "This week" button in the summary card above (heroEl).
  return dashOpen ? el("div", { class: "dash-panel" }, content) : document.createDocumentFragment();
}

// History: one card per Sun-Sat week, newest first. The current week is open by default; tapping a week
// header opens it (one at a time). An open week is a grid of days x Survey 1-4 with one circle per cell;
// tapping a day shows that day's stations inline (who confirmed, or Undo/Done for those allowed).
let histOpen; // week start that is open; undefined = current week, null = all closed
let histDay = null; // selected date inside the open week

function dayDetail(date, rec, today) {
  return el("div", { class: "day-detail" },
    el("div", { class: "dd-title" }, date === today ? `Today · ${fmtDay(date)}` : fmtDay(date)),
    ...SLOTS.map((slot) => el("div", { class: "hd-slot" },
      el("div", { class: "hd-title" }, `Survey ${slot}`, el("span", { class: "muted" }, `  ${fmt12(SCHEDULE[slot].start)} – ${fmt12(SCHEDULE[slot].end)} · ${fuelsFor(slot, date).join(", ")}`)),
      ...stationsFor(slot).map((st) => {
        const r = rec.get(`${date}|${slot}|${st.id}`);
        const closed = windowState(slot, date) === "closed";
        return el("div", { class: "hd-line" },
          el("span", { class: r ? "status-done" : closed ? "status-missed" : "status-pending" }, r ? ic("check") : closed ? ic("x") : "·"),
          el("span", {}, st.name),
          el("span", { class: "muted hd-who" }, r ? `${r.user_name} · ${fmtTime(r.confirmed_at)}` : closed ? "Not confirmed" : "Pending"),
          date !== today && mayEdit(date, r)
            ? el("button", { class: `small hd-act${r ? "" : " primary"}`, ...(canEdit() ? {} : { disabled: "" }),
                onclick: () => (r ? undo(date, slot, st) : confirmSlot(date, slot, st)) }, r ? "Undo" : "Done")
            : null);
      }))));
}

// One cell: how many stations are confirmed for this survey on this day.
function histCell(date, slot, rec) {
  const sts = stationsFor(slot);
  const done = sts.filter((st) => rec.has(`${date}|${slot}|${st.id}`)).length;
  const ws = windowState(slot, date);
  let kind, mark = null, label;
  if (done === sts.length) { kind = "ok"; mark = ic("check"); label = "done"; }
  else if (done > 0) { kind = "part"; label = `${done} of ${sts.length} stations`; }
  else if (ws === "closed") { kind = "no"; mark = ic("x"); label = "missed"; }
  else if (ws === "open") { kind = "now"; label = "open now"; }
  else { kind = "fut"; label = "not yet"; }
  return el("span", { class: `m ${kind}`, title: `Survey ${slot}: ${label}`, "aria-label": `Survey ${slot}: ${label}` }, mark);
}

function renderHistory() {
  const root = $("#tab-history");
  const today = bcToday();
  const thisWeek = weekStart(today);
  const open = histOpen === undefined ? thisWeek : histOpen;
  const rec = new Map(state.history.map((r) => [`${r.date}|${r.slot}|${r.station}`, r]));
  const weeks = [];
  const totals = []; // per-week totals for the summary card

  for (let w = 0; w <= HISTORY_WEEKS_BACK; w++) {
    const ws = addDays(thisWeek, -7 * w);
    const isOpen = open === ws;
    const stats = weekStats(ws);
    const got = stats.completed;
    const perDay = SLOTS.reduce((n, sl) => n + stationsFor(sl).length, 0);
    const daysSoFar = [0, 1, 2, 3, 4, 5, 6].filter((k) => addDays(ws, k) <= today).length;
    const need = perDay * daysSoFar; // surveys scheduled up to today
    totals.push({ ws, w, got, need, pct: need ? Math.round((got / need) * 100) : 0 });
    const complete = addDays(ws, 6) < today; // the whole Sun-Sat week is in the past
    const range = `${fmtShort(ws)} – ${fmtShort(addDays(ws, 6))}`;
    const verdict = stats.missed
      ? el("span", { class: "wk-st bad" }, `${stats.missed} missed`)
      : el("span", { class: "wk-st ok" }, complete ? "All done" : "On track", ic("check"));

    const head = el("button", { type: "button", class: "wk-head", "aria-expanded": String(isOpen),
      onclick: () => { histOpen = isOpen ? null : ws; histDay = null; renderHistory(); } },
      el("span", { class: "wk-t" }, el("strong", {}, w === 0 ? "This week" : range), w === 0 ? el("small", { class: "muted" }, range) : null),
      verdict, ic(isOpen ? "chevron-up" : "chevron-down"));

    let body = null;
    if (isOpen) {
      const rows = [];
      for (let i = 0; i < 7; i++) {
        const date = addDays(ws, i);
        const dt = new Date(date + "T12:00:00Z");
        const name = el("span", { class: "gd" }, dt.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" }), el("small", {}, String(dt.getUTCDate())));
        if (date > today) {
          rows.push(el("div", { class: "gr is-future" }, name, ...SLOTS.map(() => el("span", { class: "m fut" }))));
          continue;
        }
        const sel = histDay === date;
        rows.push(el("button", { type: "button", class: `gr${sel ? " sel" : ""}${date === today ? " is-today" : ""}`, "aria-pressed": String(sel),
          "aria-label": fmtDay(date), onclick: () => { histDay = sel ? null : date; renderHistory(); } },
          name, ...SLOTS.map((slot) => histCell(date, slot, rec))));
        if (sel) rows.push(dayDetail(date, rec, today));
      }
      body = el("div", { class: "wk-body" },
        el("div", { class: "gh" }, el("span"), ...SLOTS.map((s) => el("span", {}, `S${s}`))),
        ...rows,
        el("div", { class: "wk-key" },
          el("span", {}, el("i", { class: "k-ok" }), "Done"), el("span", {}, el("i", { class: "k-part" }), "Partly"), el("span", {}, el("i", { class: "k-no" }), "Missed")),
        complete ? el("div", { class: "wk-foot" }, el("button", { class: "small", type: "button", onclick: (e) => downloadWeek(ws, e.currentTarget) }, ic("download"), "Download report")) : null);
    }
    weeks.push(el("div", { class: `card wk${isOpen ? " open" : ""}` }, head, body));
  }
  root.replaceChildren(historyHero(totals), ...weeks, el("p", { class: "muted small-note" }, "S1–S4 are the four daily surveys. Weeks run Sunday–Saturday (BC time). Tap a day to see each station."));
}

// Summary banner for the History tab (same look as the Today card): overall completion and one bar per week.
function historyHero(stats) {
  const got = stats.reduce((n, x) => n + x.got, 0), need = stats.reduce((n, x) => n + x.need, 0);
  const pct = need ? Math.round((got / need) * 100) : 0;
  const missed = stats.reduce((n, x) => n + weekStats(x.ws).missed, 0);
  const bars = [...stats].reverse().map((x) => // oldest to newest
    el("div", { class: "seg-bar", title: `${fmtShort(x.ws)} – ${fmtShort(addDays(x.ws, 6))}: ${x.pct}%` },
      el("div", { class: "seg-track" }, el("i", { class: x.pct >= 100 ? "full" : "", style: `width:${x.pct}%` })),
      el("span", {}, x.w === 0 ? "This wk" : fmtShort(x.ws))));
  return el("div", { class: "hero card" },
    el("div", { class: "hero-top" },
      el("div", {}, el("strong", { class: "hero-date" }, `Last ${stats.length} weeks`), el("div", { class: "muted" }, "Weeks run Sun–Sat, BC time")),
      el("span", { class: "hero-clock" }, `${pct}%`)),
    el("div", { class: "hero-prog" }, el("b", {}, String(got)), ` / ${need} surveys completed`),
    el("div", { class: "seg-bars" }, bars),
    el("div", { class: "hero-foot" },
      el("span", { class: `hero-next ${missed ? "" : "done"}` }, missed ? `${missed} survey${missed === 1 ? "" : "s"} missed` : "No missed surveys")));
}

// ---------- weekly report (CSV) ----------
const csvCell = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
async function downloadWeek(ws, btn) {
  const we = addDays(ws, 6);
  if (we >= bcToday()) return toast("That week is not complete yet.");
  btn.disabled = true;
  try {
    const rows = await api(`/surveys?from=${ws}&to=${we}`);
    const rec = new Map(rows.map((r) => [`${r.date}|${r.slot}|${r.station}`, r]));
    const out = [["Week", "Date", "Day", "Survey", "Window (BC time)", "Station", "Address", "Fuels", "Status", "Confirmed by", "Role", "Confirmed at (BC time)"]];
    let need = 0, got = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ws, i);
      const day = new Date(date + "T12:00:00Z").toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });
      for (const slot of SLOTS) for (const st of stationsFor(slot)) {
        const r = rec.get(`${date}|${slot}|${st.id}`);
        need++; if (r) got++;
        const ms = r ? Date.parse(r.confirmed_at.replace(" ", "T") + "Z") : 0;
        out.push([`${ws} to ${we}`, date, day, `Survey ${slot}`, `${fmt12(SCHEDULE[slot].start)} - ${fmt12(SCHEDULE[slot].end)}`,
          st.name, st.addr, fuelsFor(slot, date).join(" / "), r ? "Completed" : "Missed",
          r?.user_name || "", r?.user_role || "", r ? `${bcClock(ms).date} ${fmtMin(bcClock(ms).min)}` : ""]);
      }
    }
    out.push([], ["Summary", `${got} of ${need} completed`, `${need ? Math.round((got / need) * 100) : 0}%`]);
    const csv = "\uFEFF" + out.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = el("a", { href: url, download: `fuel-survey-report_${ws}_to_${we}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("Report downloaded");
  } catch (e) { toast(e.message); }
  btn.disabled = false;
}

function renderAccounts() {
  const root = $("#tab-accounts");
  const dis = canEdit() ? {} : { disabled: "" };
  const input = el("input", { type: "text", placeholder: "Full name", maxlength: "60", required: "", autocomplete: "off", ...dis });
  const role = el("select", { "aria-label": "Role", ...dis }, ROLES.map((r) => el("option", { value: r }, r)));
  const pin = el("input", { type: "text", inputmode: "numeric", pattern: "[0-9]*", maxlength: "4", placeholder: "0000", required: "", autocomplete: "off", "aria-label": "Passcode", ...dis });
  const pinLen = () => 4;
  const syncPin = () => { pin.maxLength = pinLen(); pin.value = pin.value.slice(0, pinLen()); };
  role.addEventListener("change", syncPin);
  pin.addEventListener("input", () => { pin.value = pin.value.replace(/\D/g, "").slice(0, pinLen()); });
  const gen = el("button", { type: "button", class: "small", ...dis, onclick: () => { pin.value = randomPin(pinLen()); } }, "Generate");
  const form = el("form", { class: "card add-person", onsubmit: async (e) => {
    e.preventDefault();
    if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
    if (pin.value.length !== pinLen()) return toast(`Passcode must be ${pinLen()} digits.`);
    try {
      const name = input.value.trim(), code = pin.value;
      await api("/users", { method: "POST", body: JSON.stringify({ name, role: role.value, pin: code }) });
      input.value = ""; pin.value = "";
      await refresh();
      toast(`${name} added. Passcode: ${code} (share it privately)`, 9000);
    } catch (er) { toast(er.message); }
  }},
    el("h2", {}, "Add a person"),
    el("label", { class: "fld" }, el("span", {}, "Name"), input),
    el("div", { class: "fld-row" },
      el("label", { class: "fld" }, el("span", {}, "Role"), role),
      el("label", { class: "fld" }, el("span", {}, "Passcode (4 digits)"), el("div", { class: "pin-row" }, pin, gen))),
    el("button", { class: "primary wide", type: "submit", ...dis }, "Add person"),
    el("p", { class: "muted small-note", style: "margin:0" }, "Managers can add people directly, or approve requests above. Supervisors can override survey records for the current week (Sun–Sat); managers can override any past record."));

  const dupCount = state.users.filter((u) => u.dup_pin).length;
  const dupNote = dupCount ? el("p", { class: "login-error" }, `${dupCount} accounts share a PIN with someone else and can't log in until it's reset. Use "Reset passcode" on them.`) : null;
  const list = state.users.map((u) =>
    el("div", { class: "card row acct" },
      el("div", {},
        el("span", {}, u.name, state.me?.id === u.id ? el("span", { class: "muted" }, "  (you)") : null),
        el("div", {},
          el("span", { class: `role role-${(u.role || "Employee").toLowerCase()}` }, u.role || "Employee"),
          u.has_pin ? null : el("span", { class: "role nopin" }, "no passcode"),
          u.dup_pin ? el("span", { class: "role nopin" }, "PIN shared - reset it") : null)),
      el("div", { class: "btns" },
        el("button", { class: "small", ...dis, onclick: () => resetPin(u) }, "Reset passcode"),
        state.me?.id === u.id ? null : el("button", { class: "small danger", ...dis, onclick: () => removeUser(u) }, "Remove"))));

  const reqs = state.requests.map((q) =>
    el("div", { class: "card row acct" },
      el("div", {},
        el("div", {}, q.name),
        el("div", { class: "muted small-note" }, "Passcode ", el("span", { class: "req-pin" }, q.pin))),
      el("div", { class: "btns" },
        el("button", { class: "small primary", ...dis, onclick: () => approveRequest(q) }, "Approve"),
        el("button", { class: "small danger", ...dis, onclick: () => declineRequest(q) }, "Decline"))));

  const roleCount = (r) => state.users.filter((u) => (u.role || "Employee") === r).length;
  const hero = el("div", { class: "hero card" },
    el("div", { class: "hero-top" },
      el("div", {}, el("strong", { class: "hero-date" }, "People"), el("div", { class: "muted" }, "Who can log in and what they can do")),
      el("span", { class: "hero-clock" }, String(state.users.length))),
    el("div", { class: "hero-tiles" }, ROLES.map((r) =>
      el("div", { class: "hero-tile" }, el("b", {}, String(roleCount(r))), el("span", {}, r === "Employee" ? "Employees" : `${r}s`)))),
    el("div", { class: "hero-foot" },
      el("span", { class: `hero-next ${reqs.length ? "open" : ""}` }, reqs.length ? `${reqs.length} account request${reqs.length === 1 ? "" : "s"} waiting` : "No pending requests"),
      el("button", { class: "chip small hero-week lead-ic", type: "button", onclick: exportData }, ic("download"), "Export data")));

  root.replaceChildren(
    tzBanner(),
    hero,
    ...(reqs.length ? [el("h2", { class: "sec" }, `Account requests (${reqs.length})`), ...reqs] : []),
    form,
    ...(dupNote ? [dupNote] : []),
    ...(list.length ? list : [el("p", { class: "muted" }, "No accounts yet.")])
  );
}
async function approveRequest(q) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  const role = (prompt(`Approve ${q.name} as which role? Type Employee, Supervisor or Manager:`, "Employee") || "").trim();
  if (!role) return;
  const match = ROLES.find((r) => r.toLowerCase() === role.toLowerCase());
  if (!match) return toast("Role must be Employee, Supervisor or Manager.");
  try { await api(`/requests/${q.id}`, { method: "POST", body: JSON.stringify({ role: match }) }); toast(`${q.name} approved as ${match}`); }
  catch (e) { toast(e.message); }
  await refresh();
}
async function declineRequest(q) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  if (!confirm(`Decline the request from "${q.name}"?`)) return;
  try { await api(`/requests/${q.id}`, { method: "DELETE" }); }
  catch (e) { toast(e.message); }
  await refresh();
}
function randomPin(n) {
  const a = crypto.getRandomValues(new Uint32Array(n));
  return [...a].map((x) => x % 10).join("");
}
async function resetPin(u) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  const n = 4;
  const code = prompt(`New ${n}-digit passcode for ${u.name}:`, randomPin(n));
  if (code == null) return;
  if (!new RegExp(`^\\d{${n}}$`).test(code)) return toast(`Passcode must be exactly ${n} digits.`);
  try { await api(`/users/${u.id}/pin`, { method: "POST", body: JSON.stringify({ pin: code }) }); toast(`${u.name}'s passcode is now ${code} (share it privately)`, 9000); }
  catch (e) { toast(e.message); }
  await refresh();
}

// ---------- completion checklist ----------
const CHECKLIST = [
  "Survey done within the survey time window",
  "Photos attached and visible",
  "Station information is correct",
  null, // All required fuel grades completed (filled in per survey)
  "Observed prices are correct",
];
function askConfirm(slot, sts, date = bcToday()) {
  return new Promise((resolve) => {
    const box = $("#confirm");
    const sc = SCHEDULE[slot];
    const one = sts.length === 1;
    $("#confirm-title").textContent = one ? `Confirm Survey ${slot} · ${sts[0].name}` : `Confirm Survey ${slot} · ${sts.length} stations`;
    $("#confirm-sub").textContent = `${one ? sts[0].addr : sts.map((x) => x.name).join(", ")} · ${fmt12(sc.start)} – ${fmt12(sc.end)} BC time · ${fuelsFor(slot, date).join(", ")}${one ? "" : ". The checklist applies to every station."}`;
    const fuels = fuelsFor(slot, date);
    const items = CHECKLIST.map((t) => t ?? `All required fuel grades completed (${fuels.join(", ")})`);
    $("#confirm-list").replaceChildren(...items.map((t) => el("li", {}, el("span", { class: "tick", "aria-hidden": "true" }, ic("check")), t)));
    const past = date !== bcToday();
    const late = past || windowState(slot, date) !== "open";
    const note = $("#confirm-note");
    note.hidden = !late;
    note.textContent = !late ? "" : past ? `You are recording a past survey (${fmtDay(date)}).` : "Heads up: the survey window is not open right now.";
    box.hidden = false;
    $("#confirm-ok").focus();
    const done = (v) => {
      box.hidden = true;
      $("#confirm-ok").onclick = $("#confirm-cancel").onclick = box.onclick = null;
      document.removeEventListener("keydown", onKey);
      resolve(v);
    };
    const onKey = (e) => { if (e.key === "Escape") done(false); };
    document.addEventListener("keydown", onKey);
    $("#confirm-ok").onclick = () => done(true);
    $("#confirm-cancel").onclick = () => done(false);
    box.onclick = (e) => { if (e.target === box) done(false); };
  });
}

// ---------- actions ----------
const confirmSlot = (date, slot, st) => confirmSlots(date, slot, [st]);
async function confirmSlots(date, slot, sts) {
  if (!sts.length) return;
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  if (!state.me) return showLogin();
  if (!(await askConfirm(slot, sts, date))) return;
  if (!canEdit()) return;
  const ok = [], failed = [];
  for (const st of sts) { // one at a time: each station is its own record, and a failure on one must not stop the rest
    try { await api("/surveys", { method: "POST", body: JSON.stringify({ date, slot, station: st.id }) }); ok.push(st); }
    catch (e) { failed.push(`${st.name}: ${e.message}`); }
  }
  picks.delete(`${date}|${slot}`);
  toast(failed.length ? failed.join(" · ") : ok.length === 1 ? `Survey ${slot} · ${ok[0].name} confirmed` : `Survey ${slot} · ${ok.length} stations confirmed`, failed.length ? 5000 : undefined);
  await refresh();
}

async function undo(date, slot, st) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  if (!confirm(`Undo Survey ${slot} · ${st.name}?`)) return;
  try { await api(`/surveys?date=${date}&slot=${slot}&station=${st.id}`, { method: "DELETE" }); }
  catch (e) { toast(e.message); }
  await refresh();
}

async function removeUser(u) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  if (!confirm(`Remove "${u.name}"? Their past confirmations are kept.`)) return;
  try { await api(`/users/${u.id}`, { method: "DELETE" }); toast("Account removed"); }
  catch (e) { toast(e.message); }
  await refresh();
}

function exportData() { location.href = "/api/export"; }

// ---------- login ----------
function showLogin() {
  $("#login").hidden = false;
  try { const t = localStorage.getItem(LS_TYPE); const r = t && document.querySelector(`input[name="login-type"][value="${t}"]`); if (r) r.checked = true; } catch {}
  if (!$("#login-form").hidden && !$("#login-pin").matches(":focus")) $("#login-pin").focus();
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#login-error"), btn = $("#login-ok");
  err.hidden = true; btn.disabled = true;
  try {
    const type = document.querySelector('input[name="login-type"]:checked').value;
    await api("/login", { method: "POST", body: JSON.stringify({ type, pin: $("#login-pin").value }) });
    try { localStorage.setItem(LS_TYPE, type); } catch {}
    $("#login-pin").value = "";
    await refresh();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; $("#login-pin").value = ""; $("#login-pin").focus(); }
  btn.disabled = false;
});
$("#pin-toggle").addEventListener("click", (e) => {
  const inp = $("#login-pin"), show = inp.type === "password";
  inp.type = show ? "text" : "password";
  e.currentTarget.textContent = show ? "Hide" : "Show";
  e.currentTarget.setAttribute("aria-label", show ? "Hide PIN" : "Show PIN");
  e.currentTarget.setAttribute("aria-pressed", String(show));
  inp.focus();
});
// ---- request an account (public) ----
const showRequest = (on) => { $("#login-form").hidden = on; $("#request-form").hidden = !on; $("#req-msg").hidden = true; if (on) $("#req-name").focus(); };
$("#show-request").addEventListener("click", () => showRequest(true));
$("#hide-request").addEventListener("click", () => showRequest(false));
$("#req-pin").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, ""); });
$("#request-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#req-msg"), btn = $("#req-ok");
  msg.hidden = true; btn.disabled = true;
  try {
    await api("/requests", { method: "POST", body: JSON.stringify({ name: $("#req-name").value, pin: $("#req-pin").value }) });
    $("#req-name").value = ""; $("#req-pin").value = "";
    showRequest(false);
    toast("Request sent. A manager needs to approve it before you can log in.", 7000);
  } catch (ex) { msg.textContent = ex.message; msg.hidden = false; }
  btn.disabled = false;
});
$("#login-pin").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, ""); });
// ---------- tabs ----------
function setTab(name) {
  state.tab = name;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["today", "history", "accounts"]) $(`#tab-${t}`).hidden = t !== name;
}
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));

// ---------- theme (auto / light / dark) ----------
const THEME_KEY = "fsm.theme";
const THEME_ICON = { auto: ["sun-moon", "Auto"], light: ["sun", "Light"], dark: ["moon", "Dark"] };
function applyTheme(mode) {
  if (mode === "light" || mode === "dark") document.documentElement.dataset.theme = mode;
  else delete document.documentElement.dataset.theme;
  const dark = mode === "dark" || (mode === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0b1220" : "#0047BA";
  $("#theme").replaceChildren(ic(THEME_ICON[mode][0]), THEME_ICON[mode][1]);
  document.querySelectorAll("#me-theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
}
function currentTheme() { try { return localStorage.getItem(THEME_KEY) || "auto"; } catch { return "auto"; } }
function setTheme(mode) {
  try { localStorage.setItem(THEME_KEY, mode); } catch {}
  applyTheme(mode);
}
// Logged-out screen: the header chip cycles through the modes. Logged in: the Account menu has a 3-way control.
$("#theme").addEventListener("click", () => setTheme({ auto: "light", light: "dark", dark: "auto" }[currentTheme()]));
$("#me-theme").replaceChildren(...Object.entries(THEME_ICON).map(([mode, [icon, label]]) =>
  el("button", { type: "button", class: "opt", "data-mode": mode, onclick: () => setTheme(mode) }, ic(icon), label)));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(currentTheme()));
applyTheme(currentTheme());

// ---------- account menu (profile, notifications, log out) ----------
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pushOK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const urlB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
let nPrefs = { day_slots: 0xFFFFFFF, on_open: 1, on_closing: 1 }; // day_slots: 4-bit survey mask per day, Sunday = bits 0-3
let nDay = new Date().getDay(); // day being edited in the Account sheet
const daySlots = (d) => (nPrefs.day_slots >> (4 * d)) & 15;
const popcount = (n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1);
let vapidKey = null;

async function deviceSub() {
  if (!pushOK) return null;
  try { return await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch { return null; }
}
const toggleBit = (mask, i) => mask ^ (1 << i);

function paintPrefs() {
  $("#n-open").checked = !!nPrefs.on_open;
  $("#n-closing").checked = !!nPrefs.on_closing;
  $("#n-days").replaceChildren(...DAY_NAMES.map((name, i) => {
    const n = popcount(daySlots(i));
    return el("button", {
      type: "button", class: "opt day", "aria-label": `${name}: ${n ? `${n} survey${n === 1 ? "" : "s"}` : "none"}`, "aria-pressed": String(i === nDay), "data-on": n ? "1" : "0",
      onclick: () => { nDay = i; paintPrefs(); },
    }, el("span", {}, name[0]), el("small", {}, String(n)));
  }));
  $("#n-day-label").textContent = `Surveys on ${DAY_NAMES[nDay]}`;
  $("#n-slots").replaceChildren(...SLOTS.map((n) =>
    el("button", {
      type: "button", class: "slot-opt", "aria-pressed": String(!!(daySlots(nDay) & (1 << (n - 1)))),
      onclick: () => { nPrefs.day_slots ^= 1 << (4 * nDay + n - 1); paintPrefs(); savePrefs(); },
    }, el("strong", {}, `Survey ${n}`), el("span", { class: "muted" }, `${fmt12(SCHEDULE[n].start)} – ${fmt12(SCHEDULE[n].end)}`))));
}
$("#n-copy").addEventListener("click", () => {
  const m = daySlots(nDay);
  nPrefs.day_slots = 0; for (let d = 0; d < 7; d++) nPrefs.day_slots |= m << (4 * d);
  paintPrefs(); savePrefs();
});
async function savePrefs() {
  try { await api("/push", { method: "PUT", body: JSON.stringify(nPrefs) }); toast("Saved.", 1200); }
  catch (ex) { toast(ex.message || "Could not save."); }
}
async function paintDevice() {
  const sw = $("#n-device"), hint = $("#n-hint");
  const sub = await deviceSub();
  const blocked = pushOK && Notification.permission === "denied";
  const on = !!sub && pushOK && Notification.permission === "granted";
  sw.checked = on;
  sw.disabled = !pushOK || blocked;
  hint.hidden = pushOK && !blocked;
  hint.textContent = !pushOK
    ? "This browser can't show notifications. On iPhone or iPad, add the app to your Home Screen first, then open it from there."
    : "Notifications are blocked for this site. Allow them in your browser settings.";
  $("#n-opts").classList.toggle("off", !on);
  $("#n-opts").querySelectorAll("input, button").forEach((c) => { c.disabled = !on; });
  return sub;
}
async function loadNotify() {
  try {
    const r = await api("/push");
    vapidKey = r.key; nPrefs = r.prefs; nDay = new Date().getDay();
  } catch (ex) { toast(ex.message); }
  paintPrefs();
  const sub = await paintDevice();
  // Re-claim this device for the logged-in user (covers a shared phone whose previous user never logged out).
  if (sub && Notification.permission === "granted") {
    const k = sub.toJSON().keys;
    api("/push", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint, keys: k }) }).catch(() => {});
  }
}
$("#n-device").addEventListener("change", async (e) => {
  const sw = e.target;
  sw.disabled = true;
  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    if (!sw.checked) {
      if (existing) { await api("/push", { method: "DELETE", body: JSON.stringify({ endpoint: existing.endpoint }) }); await existing.unsubscribe(); }
      toast("Notifications off for this device.");
    } else {
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications were not allowed.");
      if (!vapidKey) throw new Error("Notifications are not set up on the server yet.");
      const s = existing || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapidKey) });
      await api("/push", { method: "POST", body: JSON.stringify({ endpoint: s.endpoint, keys: s.toJSON().keys }) });
      toast("Notifications on for this device.");
      try { localStorage.setItem(PROMO_KEY, "1"); } catch {}
    }
  } catch (ex) { toast(ex.message || "Could not change notifications.", 4000); }
  await paintDevice();
});
$("#n-open").addEventListener("change", (e) => { nPrefs.on_open = e.target.checked ? 1 : 0; savePrefs(); });
$("#n-closing").addEventListener("change", (e) => { nPrefs.on_closing = e.target.checked ? 1 : 0; savePrefs(); });

// While the Account sheet is open the page behind it must not scroll.
const lockScroll = (on) => { document.documentElement.classList.toggle("modal-open", on); document.body.classList.toggle("modal-open", on); };

function openAccount() {
  if (!state.me) return;
  $("#me-name").textContent = state.me.name;
  const role = $("#me-role");
  role.textContent = state.me.role;
  role.className = `role role-${state.me.role.toLowerCase()}`;
  applyTheme(currentTheme());
  $("#account-sheet").hidden = false;
  lockScroll(true);
  $("#account-sheet").querySelector(".me-sheet").scrollTop = 0;
  $("#me-close").focus();
  loadNotify();
}
const closeAccount = (refocus = true) => {
  $("#account-sheet").hidden = true;
  $("#account-sheet").querySelector(".me-sheet").style.transform = "";
  lockScroll(false);
  if (refocus === true) $("#account").focus();
};
$("#me-close").replaceChildren(ic("x"));
$("#logout").replaceChildren(ic("log-out"), "Log out");
$("#account").addEventListener("click", openAccount);
(() => {
  const sheet = $("#account-sheet").querySelector(".me-sheet");
  let y0 = null;
  const start = (e) => { y0 = e.touches[0].clientY; sheet.style.transition = "none"; };
  const move = (e) => { if (y0 == null) return; const dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
  const end = (e) => {
    if (y0 == null) return;
    const dy = (e.changedTouches[0]?.clientY ?? y0) - y0; y0 = null;
    sheet.style.transition = "";
    if (dy > 90) closeAccount(); else sheet.style.transform = "";
  };
  for (const part of [sheet.querySelector(".me-grab"), sheet.querySelector(".me-head")]) {
    part.addEventListener("touchstart", start, { passive: true });
    part.addEventListener("touchmove", move, { passive: true });
    part.addEventListener("touchend", end);
    part.addEventListener("touchcancel", end);
  }
})();
$("#me-close").addEventListener("click", () => closeAccount());
$("#me-done").addEventListener("click", () => closeAccount());
$("#account-sheet").addEventListener("click", (e) => { if (e.target.id === "account-sheet") closeAccount(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#account-sheet").hidden) closeAccount(); });
$("#logout").addEventListener("click", async () => {
  if (!confirm(`Log out ${state.me?.name || ""}?`)) return;
  const sub = await deviceSub();
  try { await api("/logout", { method: "POST", body: JSON.stringify({ endpoint: sub?.endpoint || null }) }); } catch {}
  try { await sub?.unsubscribe(); } catch {}
  closeAccount(false);
  state.me = null; state.users = []; state.today = []; state.history = [];
  render();
});

// ---------- live clock ----------
// Re-reads the current time every second: updates the clock text, re-renders the schedule when the
// minute changes (survey windows open/close), and reloads data when the BC date rolls over.
let lastMin = -1, lastDate = "";
function tick() {
  const c = bcClock();
  document.querySelectorAll(".bc-clock").forEach((n) => { n.textContent = fmtClock(); });
  if (lastDate && c.date !== lastDate) { lastDate = c.date; lastMin = c.min; refresh(); return; }
  if (c.min !== lastMin) {
    lastMin = c.min; lastDate = c.date;
    if (state.me || state.users.length) renderToday();
  }
}
setInterval(tick, 1000);
window.addEventListener("focus", () => { tick(); });

// ---------- lifecycle ----------
document.addEventListener("visibilitychange", () => { if (!document.hidden) { tick(); refresh(); } });
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
refresh();
