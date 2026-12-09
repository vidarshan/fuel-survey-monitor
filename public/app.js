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
  $("#who").replaceChildren(...(state.me ? [ic("user"), state.me.name] : []));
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
  $("#who").hidden = out;
  document.querySelector('#tabs [data-tab="accounts"]').hidden = !isManager();
  if (out) { showLogin(); return; }
  $("#login").hidden = true;
  if (state.tab === "accounts" && !isManager()) setTab("today");
  renderToday();
  renderHistory();
  if (isManager()) renderAccounts();
}

function renderToday() {
  const root = $("#tab-today");
  const date = bcToday();
  const editable = canEdit();
  const done = new Map(state.today.map((r) => [`${r.slot}|${r.station}`, r]));
  const total = SLOTS.reduce((n, sl) => n + stationsFor(sl).length, 0);
  const pct = Math.round((state.today.length / total) * 100);
  const bar = $("#daybar");
  bar.setAttribute("aria-valuenow", String(pct));
  bar.title = `${state.today.length} of ${total} surveys done today`;
  bar.firstElementChild.style.width = `${pct}%`;

  root.replaceChildren(
    tzBanner(),
    dashboardEl(),
    el("div", { class: "date-head" },
      el("div", {}, el("strong", {}, fmtDay(date)), el("div", { class: "muted" }, "BC time ", el("span", { class: "bc-clock" }, fmtClock()))),
      el("span", { class: "progress" }, `${state.today.length} / ${total} done`)
    ),
    ...SLOTS.map((slot) => {
      const sc = SCHEDULE[slot];
      const ws = windowState(slot, date);
      const wsLabel = { open: "Open now", upcoming: "Upcoming", closed: "Window closed" }[ws];
      const sts = stationsFor(slot);
      const n = sts.filter((st) => done.has(`${slot}|${st.id}`)).length;
      return el("div", { class: `card slot-${ws}` },
        el("div", { class: "row" },
          el("div", {},
            el("strong", {}, `Survey ${slot}`), el("span", { class: `win win-${ws}` }, wsLabel),
            el("div", { class: "muted" }, `${fmt12(sc.start)} – ${fmt12(sc.end)}`)),
          el("span", { class: "progress" }, `${n} / ${sts.length}`)),
        el("div", { class: "fuels" }, fuelsFor(slot, date).map((f) => el("span", { class: `fuel fuel-${f.toLowerCase()}` }, f))),
        fuelsFor(slot, date).includes("Propane") ? el("div", { class: "propane-note" }, ic("flame"), "Tuesday: Propane must be surveyed in this survey as well.") : null,
        ...sts.map((st) => {
          const r = done.get(`${slot}|${st.id}`);
          return el("div", { class: "row station" },
            el("div", { class: `st-logo st-${st.id}` }, el("img", { src: st.icon, alt: "", draggable: "false" })),
            el("div", { class: "grow" },
              el("div", {}, el("strong", {}, st.name), el("span", { class: "muted" }, ` · ${st.addr}`)),
              r
                ? el("div", { class: "status-done" }, ic("check"), `${r.user_name} · ${fmtTime(r.confirmed_at)}`)
                : el("div", { class: ws === "closed" ? "status-missed" : "status-pending" }, ws === "closed" ? "Not confirmed" : "Pending")),
            r
              ? mayEdit(date, r)
                ? el("button", { class: "small", ...(editable ? {} : { disabled: "" }), onclick: () => undo(date, slot, st) }, "Undo")
                : el("span", { class: "lockbadge", title: `Only ${r.user_name}, a supervisor or a manager can undo this` }, ic("lock"), "Locked")
              : el("button", { class: "primary small", ...(editable ? {} : { disabled: "" }), onclick: () => confirmSlot(date, slot, st) }, "Done"));
        }));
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

let dashOpen = false; // collapsed by default; remembered across re-renders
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
  const d = el("details", { class: "dash" },
    el("summary", {},
      el("span", { class: "dash-title" }, ic("chart-column"), "Weekly dashboard"),
      el("span", { class: "muted" }, `${pctOf(cur.completed, cur.required)}% · ${cur.completed}/${cur.required}`)),
    el("div", { class: "dash-body" }, content));
  d.open = dashOpen;
  d.addEventListener("toggle", () => { dashOpen = d.open; });
  return d;
}

const openDays = new Set(); // days the user expanded; remembered across the periodic re-render
function renderHistory() {
  const root = $("#tab-history");
  const today = bcToday();
  const thisWeek = weekStart(today);
  const rec = new Map(state.history.map((r) => [`${r.date}|${r.slot}|${r.station}`, r]));
  const weeks = [];

  for (let w = 0; w <= HISTORY_WEEKS_BACK; w++) {
    const ws = addDays(thisWeek, -7 * w);
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i)).filter((d) => d <= today).reverse();
    let need = 0, got = 0;
    const dayEls = days.map((date) => {
      const pills = SLOTS.map((slot) => {
        const sts = stationsFor(slot);
        const n = sts.filter((st) => rec.has(`${date}|${slot}|${st.id}`)).length;
        need += sts.length; got += n;
        const full = n === sts.length;
        const state_ = full ? "done" : date < today ? "missed" : n ? "partial" : "pending";
        const label = full ? ic("check") : n ? `${n}/${sts.length}` : date < today ? ic("x") : "·";
        return el("span", { class: `pill ${state_}`, title: `Survey ${slot}` }, el("b", {}, `S${slot}`), label);
      });
      const detail = SLOTS.map((slot) => el("div", { class: "hd-slot" },
        el("div", { class: "hd-title" }, `Survey ${slot}`, el("span", { class: "muted" }, `  ${fmt12(SCHEDULE[slot].start)} – ${fmt12(SCHEDULE[slot].end)} · ${fuelsFor(slot, date).join(", ")}`)),
        ...stationsFor(slot).map((st) => {
          const r = rec.get(`${date}|${slot}|${st.id}`);
          return el("div", { class: "hd-line" },
            el("span", { class: r ? "status-done" : date < today ? "status-missed" : "status-pending" }, r ? ic("check") : date < today ? ic("x") : "·"),
            el("span", {}, st.name),
            el("span", { class: "muted hd-who" }, r ? `${r.user_name} · ${fmtTime(r.confirmed_at)}` : date < today ? "Not confirmed" : "Pending"),
            date !== today && mayEdit(date, r)
              ? el("button", { class: `small hd-act${r ? "" : " primary"}`, ...(canEdit() ? {} : { disabled: "" }),
                  onclick: () => (r ? undo(date, slot, st) : confirmSlot(date, slot, st)) }, r ? "Undo" : "Done")
              : null);
        })));
      const d = el("details", { class: "day" },
        el("summary", {}, el("span", { class: "day-name" }, date === today ? "Today" : fmtDay(date)), el("span", { class: "pills" }, pills)),
        el("div", { class: "day-body" }, detail));
      d.open = openDays.has(date);
      d.addEventListener("toggle", () => { d.open ? openDays.add(date) : openDays.delete(date); });
      return d;
    });

    const complete = addDays(ws, 6) < today; // the whole Sun-Sat week is in the past
    const pct = need ? Math.round((got / need) * 100) : 0;
    weeks.push(el("div", { class: "card week" },
      el("div", { class: "week-head" },
        el("div", {}, el("strong", {}, w === 0 ? "This week" : `${fmtShort(ws)} – ${fmtShort(addDays(ws, 6))}`),
          el("div", { class: "muted" }, w === 0 ? `${fmtShort(ws)} – ${fmtShort(addDays(ws, 6))}` : `${got} of ${need} surveys · ${pct}%`)),
        complete
          ? el("button", { class: "small", type: "button", onclick: (e) => downloadWeek(ws, e.currentTarget) }, ic("download"), "Report")
          : el("span", { class: "muted small-note" }, `${got} / ${need} · ${pct}%`)),
      el("div", { class: "bar", role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100" },
        el("i", { style: `width:${pct}%` })),
      w === 0 ? el("p", { class: "muted small-note", style: "margin:6px 0 0" }, "Report is available once the week (Sun–Sat) is complete.") : null,
      ...dayEls));
  }
  root.replaceChildren(...weeks);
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

  root.replaceChildren(
    tzBanner(),
    ...(reqs.length ? [el("h2", { class: "sec" }, `Account requests (${reqs.length})`), ...reqs] : []),
    form,
    ...(dupNote ? [dupNote] : []),
    ...(list.length ? list : [el("p", { class: "muted" }, "No accounts yet.")]),
    el("p", {}, el("button", { class: "small", onclick: exportData }, "Export all data (JSON)"))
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
function askConfirm(slot, st, date = bcToday()) {
  return new Promise((resolve) => {
    const box = $("#confirm");
    const sc = SCHEDULE[slot];
    $("#confirm-title").textContent = `Confirm Survey ${slot} · ${st.name}`;
    $("#confirm-sub").textContent = `${st.addr} · ${fmt12(sc.start)} – ${fmt12(sc.end)} BC time · ${fuelsFor(slot, date).join(", ")}`;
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
async function confirmSlot(date, slot, st) {
  if (!canEdit()) return toast("Editing is disabled outside the BC time zone.");
  if (!state.me) return showLogin();
  if (!(await askConfirm(slot, st, date))) return;
  if (!canEdit()) return;
  try {
    await api("/surveys", { method: "POST", body: JSON.stringify({ date, slot, station: st.id }) });
    toast(`Survey ${slot} · ${st.name} confirmed`);
  } catch (e) { toast(e.message); }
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
$("#who").addEventListener("click", async () => {
  if (!confirm(`Log out ${state.me?.name || ""}?`)) return;
  try { await api("/logout", { method: "POST" }); } catch {}
  state.me = null; state.users = []; state.today = []; state.history = [];
  render();
});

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
}
function currentTheme() { try { return localStorage.getItem(THEME_KEY) || "auto"; } catch { return "auto"; } }
$("#theme").addEventListener("click", () => {
  const next = { auto: "light", light: "dark", dark: "auto" }[currentTheme()];
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  applyTheme(next);
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(currentTheme()));
applyTheme(currentTheme());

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
