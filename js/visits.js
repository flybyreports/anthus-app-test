// Assigned visits: who goes to which job on which day, and the reports to complete there.
// Deliberately not a calendar: a visit has a day and, if it matters, a time of day (no lengths, no reminders).
// Admins and editors assign and change; viewers look.
// The record is the Android app's (see store.js), so a visit made here is the same thing as one made on a phone.

import { store, team, canChange, personName, job, allJobs, visit, visitsOf, allVisits, visitDone, visitReports, visitTime, visitWindow, visitCanceled, visitPeople, saveVisit, canDeleteWork,
  localDay, dayDate, addDays, VISIT_REPORTS, NOTE_MAX, reportLabel, sameReport } from "./store.js";
import { api } from "./api.js";
import { h, add, icon, date, count, announce } from "./dom.js";
import { notice } from "./photos.js";

// What the page remembers while it is open: "today" or "week" (the switch at the top), the week showing (0 is this
// week: today and the six days after it), the visit whose "Remove?" is showing, and the visit being saved.
export const vui = { mode: "week", week: 0, confirm: "", busy: "" };

const VIEWER = "Your role is Viewer, so you can look at visits but not assign or change them. Ask a team admin or editor.";
const NOT_ALLOWED = "Your role on this team doesn't allow changing visits. Ask a team admin or editor.";
const OFFLINE = "Couldn't save that. Check your internet connection and try again.";

// "Today", "Tomorrow", "Yesterday" or the date in words (the phone's rule).
export function dayLabel(day) {
  const today = localDay();
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  const d = dayDate(day);
  return d ? date(d.getTime()) : String(day || "");
}
const words = (day, how) => { const d = dayDate(day); return d ? d.toLocaleDateString("en-US", how) : String(day || ""); };
const who = (data) => data.assigneeName || "Someone";
const jobName = (j) => (j && j.data.name) || "Untitled job";
const reportsOf = (data) => visitReports({ data });
const isLate = (v) => !visitDone(v) && !visitCanceled(v) && String(v.data.day) < localDay();
// Which week a day is in, counted in steps of seven days from today (0: today and the six days after it, -1: the
// seven days before today). Both are noon on this computer, so a clock change never moves the count.
export const weekOf = (day, today) => Math.floor(Math.round((dayDate(day) - dayDate(today)) / 86_400_000) / 7);
// A visit's time in this browser's own way of writing times ("9:00 AM" in US English), or "" when it has none.
const clock = (t) => new Date(2000, 0, 1, Number(t.slice(0, 2)), Number(t.slice(3))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export function timeLabel(v) { const t = visitTime(v); return t ? clock(t) : ""; }

// ---------------------------------------------------------------- Arrival (Phase 4, 31 Dec 2026)
// An exact time, a morning or afternoon window, or any time: the phones' VisitArrival. Rows use the short words; the
// hours are spelled out only under the Arrival choice (and on a canceled visit, where there is room).
const WINDOW_SHORT = { morning: "Morning", afternoon: "Afternoon" };
const WINDOW_LONG = { morning: "Morning (8 AM to noon)", afternoon: "Afternoon (noon to 5 PM)" };
/// "9:30 AM", "Morning", "Afternoon" or "Any time".
export const arrivalShort = (v) => timeLabel(v) || WINDOW_SHORT[visitWindow(v)] || "Any time";
/// "9:30 AM", "Morning (8 AM to noon)", "Afternoon (noon to 5 PM)" or "Any time".
export const arrivalLong = (v) => timeLabel(v) || WINDOW_LONG[visitWindow(v)] || "Any time";
/// The arrival in a few words, or "" for any time (the Visits page's rows, as the phones' visit lists: nothing then).
const arrivalWord = (v) => timeLabel(v) || WINDOW_SHORT[visitWindow(v)] || "";

// "Arrival": Exact time (the browser's own time field), Morning, Afternoon or Any time, as a group of chips that wrap.
// `start` is { time: "HH:mm" | "", window: "morning" | "afternoon" | "" }. read() gives { time, window } or { problem }.
function arrivalPicker(prefix, start) {
  let kind = start.time ? "exact" : WINDOW_SHORT[start.window] ? start.window : "any";
  const timeField = h("input", { class: "field", id: `${prefix}-time`, type: "time", value: start.time || "" });
  const timeBox = h("div", { class: "search arrival-time" }, h("label", { for: `${prefix}-time`, text: "Time" }), timeField);
  const hours = h("p", { class: "style-note arrival-hours", id: `${prefix}-hours` });
  const chips = [["exact", "Exact time"], ["morning", "Morning"], ["afternoon", "Afternoon"], ["any", "Any time"]].map(([k, label]) =>
    h("label", { class: "arrival-chip", for: `${prefix}-arrival-${k}` },
      h("input", { type: "radio", name: `${prefix}-arrival`, value: k, id: `${prefix}-arrival-${k}`, checked: k === kind,
        onchange: () => { kind = k; if (k === "exact" && !timeField.value) timeField.value = "09:00"; paint(); } }),
      icon("check", "arrival-check"), h("span", { text: label })));
  function paint() {
    timeBox.hidden = kind !== "exact";
    hours.textContent = WINDOW_LONG[kind] || "";
    hours.hidden = !WINDOW_LONG[kind];
  }
  paint();
  const el = h("fieldset", { class: "choices arrival", id: `${prefix}-arrival` }, h("legend", { text: "Arrival" }),
    h("div", { class: "arrival-chips" }, chips), hours, timeBox);
  return { el, timeField,
    read() {
      if (kind !== "exact") return { time: "", window: kind === "any" ? "" : kind };
      const at = /^([01]\d|2[0-3]):[0-5]\d/.exec(timeField.value)?.[0] || "";
      if (timeField.validity.badInput || !at) return { problem: "Finish the time, or choose Morning, Afternoon or Any time." };
      return { time: at, window: "" };
    } };
}

// ---------------------------------------------------------------- Saving
// `mine` is what this person wants: { fields } (those fields change), { remove: true }, or { whole } (the visit as a
// whole: a new one, or one put back after someone else removed it). `base` is the change number last seen (0: new).
async function send(id, mine, base, route, said, focus) {
  const v = visit(id);
  if (!mine.whole && !v) {
    // Removed by someone else, and this page already knows: there is nothing left to change.
    const told = "This visit isn't here anymore. Someone on your team removed it.";
    vui.confirm = ""; notice(told); route.redraw();
    return mine.remove ? "saved" : told;
  }
  const data = mine.whole || { ...v.data, ...(mine.fields || {}) };
  vui.busy = id;
  let got;
  try { got = await saveVisit(id, data, base, !!mine.remove); }
  catch (e) {
    vui.busy = "";
    if (e.kind === "signedout") { route.problem(e); return "failed"; }
    const told = e.kind === "forbidden" ? NOT_ALLOWED : e.kind === "offline" ? OFFLINE : e.message;
    notice(told);
    route.redraw();
    return told;
  }
  vui.busy = "";
  if (got.refused) {
    // Deleting is admin-only in this company: the visit stays where it was, and the page says so.
    vui.confirm = ""; notice(got.refused); announce(got.refused); route.redraw(focus);
    return got.refused;
  }
  if (got.conflict) {
    if (mine.remove && !got.theirs) { vui.confirm = ""; notice("Someone else already removed this visit."); route.redraw(); return "saved"; }
    route.redraw();
    conflict(id, data, mine, got, route, said, focus);
    return "conflict";
  }
  if (!got.ok) return "failed";
  vui.confirm = "";
  announce(said);
  route.redraw(focus);
  return "saved";
}

// Someone else changed (or removed) the visit first. As in the report editor: both versions, and a choice.
function describe(data) {
  const box = h("div", { class: "conflict-words" });
  if (!data) return add(box, h("p", { class: "muted", text: "Removed" }));
  const j = job(data.jobID), reports = reportsOf(data);
  return add(box,
    h("p", {}, h("strong", { text: [who(data), dayLabel(data.day), arrivalShort({ data })].filter(Boolean).join(" · ") })),
    h("p", { text: jobName(j) }),
    reports.length > 0 && h("p", { text: "To complete: " + reports.map(reportLabel).join(", ") }),
    data.note && h("p", { text: `“${data.note}”` }),
    h("p", { text: visitDone({ data }) ? "Done" : "Not yet" }));
}
function conflict(id, data, mine, got, route, said, focus) {
  document.getElementById("visit-conflict")?.close();
  const theirs = got.theirs, by = theirs ? personName(theirs.updatedBy) : "";
  let keep = false;
  const d = h("dialog", { class: "ask visit-conflict", id: "visit-conflict", "aria-labelledby": "visit-conflict-t", "aria-describedby": "visit-conflict-m" },
    h("span", { class: "ask-icon", "aria-hidden": "true" }, icon("warn")),
    h("h2", { id: "visit-conflict-t", text: theirs ? "Someone else changed this visit while you were changing it" : "Someone else removed this visit while you were changing it" }),
    h("p", { id: "visit-conflict-m", text: "Nothing has been lost. Both versions are below. Choose which one to keep." }),
    h("div", { class: "conflict-cols" },
      h("div", { class: "conflict-col", id: "visit-conflict-yours" }, h("p", { class: "conflict-who", text: "Yours" }), describe(mine.remove ? null : data)),
      h("div", { class: "conflict-col", id: "visit-conflict-their" }, h("p", { class: "conflict-who", text: by ? `Theirs (${by})` : "Theirs" }), describe(theirs ? theirs.data : null))),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-filled", type: "button", id: "visit-conflict-mine", onclick: () => { keep = true; d.close(); } }, "Keep mine"),
      h("button", { class: "btn btn-outline", type: "button", id: "visit-conflict-theirs", onclick: () => d.close() }, "Use theirs")));
  d.addEventListener("close", () => {
    d.remove();
    if (!keep) { announce("Their version was used."); return route.redraw(document.getElementById(focus) ? focus : ""); }
    // Mine again, on top of theirs: the fields changed here keep that change, everything else stays as they left it.
    send(id, theirs ? mine : { whole: data }, got.seq, route, said, focus);
  });
  document.body.appendChild(d);
  d.showModal();
  document.getElementById("visit-conflict-theirs").focus();
}

// ---------------------------------------------------------------- One visit in a list
// `onJob`: the list is on the job's own page, so the row leads with the person and the day instead of the job.
function row(v, route, onJob) {
  if (visitCanceled(v)) return canceledRow(v, route, onJob);
  const d = v.data, j = job(d.jobID), done = visitDone(v), late = isLate(v), reports = reportsOf(d), can = canChange(), busy = vui.busy === v.id;
  const title = `visit-title-${v.id}`;
  // On a job's page the arrival is always said ("Any time" too, as the phones' job screen); on the Visits page only
  // when there is one (as the phones' visit lists).
  const where = [onJob ? arrivalShort(v) : arrivalWord(v), !onJob && d.day !== localDay() && late ? dayLabel(d.day) : "", !onJob && j ? j.data.address : ""].filter(Boolean).join(" · ");
  const li = h("li", { class: "visit", id: `visit-${v.id}` },
    h("div", { class: "visit-main" },
      onJob ? h("span", { class: "item-title", id: title, text: `${who(d)} · ${dayLabel(d.day)}` })
        : h("a", { class: "item-title", id: title, href: `#/jobs/job/${d.jobID}`, text: jobName(j) }),
      where && h("span", { class: "item-sub", text: where }),
      reports.length > 0 && h("span", { class: "item-sub", text: "To complete: " + reports.map(reportLabel).join(", ") }),
      d.note && h("span", { class: "item-meta", text: `“${d.note}”` + (d.createdBy ? ` · ${d.createdBy}` : "") })),
    !onJob && h("span", { class: "visit-who" }, icon("person"), h("span", { text: who(d) })),
    done ? h("span", { class: "chip chip-ok visit-state" }, icon("check"), "Done")
      : h("span", { class: "chip chip-draft visit-state" }, late && icon("clock"), late ? "Not done yet" : "Not yet"),
    requestCard(v, route));
  if (!can) return li;
  if (vui.confirm === v.id && canDeleteWork()) return add(li, removeConfirm(v, route, onJob));
  const press = (fields, said, focus) => (ev) => { if (vui.busy) return; ev.currentTarget.disabled = true; send(v.id, { fields }, v.seq || 0, route, said, focus); };
  return add(li, h("div", { class: "visit-actions" },
    done ? h("button", { class: "btn btn-text", type: "button", id: `visit-undo-${v.id}`, disabled: busy, "aria-describedby": title, onclick: press({ doneAt: null }, "Marked not done.", `visit-done-${v.id}`) }, "Mark not done")
      : h("button", { class: "btn btn-outline", type: "button", id: `visit-done-${v.id}`, disabled: busy, "aria-describedby": title, onclick: press({ doneAt: Date.now() }, "Marked done.", `visit-undo-${v.id}`) }, icon("check"), "Mark done"),
    h("button", { class: "btn btn-text", type: "button", id: `visit-change-${v.id}`, disabled: busy, "aria-describedby": title, onclick: () => openForm({ visitId: v.id, route, opener: `visit-change-${v.id}`, fromVisits: !onJob }) }, "Change"),
    // (Not offered to an editor while a team admin has made deleting admin-only: see "Editors can delete" on the Team page.)
    removeButton(v, route, title, busy)));
}
const removeButton = (v, route, title, busy) => canDeleteWork() && h("button", { class: "btn btn-text", type: "button", id: `visit-remove-${v.id}`, disabled: busy, "aria-describedby": title, onclick: () => { vui.confirm = v.id; route.redraw(`visit-remove-no-${v.id}`); } }, "Remove");
function removeConfirm(v, route, onJob) {
  const d = v.data, j = job(d.jobID), busy = vui.busy === v.id;
  return h("div", { class: "confirm visit-confirm", role: "group", "aria-label": "Remove this visit?" },
    h("p", {}, h("strong", { text: "Remove this visit? " }), `${who(d)}'s visit to ${jobName(j)} (${dayLabel(d.day)}) will be removed for everyone on your team.`),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-danger", type: "button", id: `visit-remove-yes-${v.id}`, disabled: busy, onclick: (ev) => {
        ev.currentTarget.disabled = true;
        send(v.id, { remove: true }, v.seq || 0, route, "The visit was removed.", onJob ? "job-visit-assign" : "visits-assign");
      } }, "Remove"),
      h("button", { class: "btn btn-outline", type: "button", id: `visit-remove-no-${v.id}`, onclick: () => { vui.confirm = ""; route.redraw(`visit-remove-${v.id}`); } }, "Keep it")));
}

// A visit the client canceled on their link (Phase 4): muted, the name struck through, its arrival, and "Canceled by
// client · “reason”". Nothing to do on it but remove it (for those allowed to delete): a new visit is assigned instead.
// Only a job's own page lists these; they are never work to do on Today or the Visits page.
function canceledLine(d) {
  const by = d.canceledBy === "client" || !d.canceledBy ? "Canceled by client" : "Canceled";
  const why = String(d.cancelReason || "").trim();
  return why ? `${by} · “${why}”` : by;
}
function canceledRow(v, route, onJob) {
  const d = v.data, j = job(d.jobID), title = `visit-title-${v.id}`, busy = vui.busy === v.id;
  const li = h("li", { class: "visit visit-canceled", id: `visit-${v.id}` },
    h("div", { class: "visit-main" },
      h("span", { class: "item-title visit-struck", id: title, text: onJob ? `${who(d)} · ${dayLabel(d.day)}` : `${jobName(j)} · ${who(d)} · ${dayLabel(d.day)}` }),
      h("span", { class: "item-sub", text: arrivalLong(v) }),
      h("span", { class: "item-sub visit-canceled-line", id: `visit-canceled-${v.id}` }, icon("canceled"), h("span", { text: canceledLine(d) }))));
  if (!canChange() || !canDeleteWork()) return li;
  if (vui.confirm === v.id) return add(li, removeConfirm(v, route, onJob));
  return add(li, h("div", { class: "visit-actions" }, removeButton(v, route, title, busy)));
}
// ---------------------------------------------------------------- Clients' reschedule requests (Phase 4)
// A client asks on their link to move a visit; the request waits until someone here answers. Accept moves the visit (the
// service saves it, and it arrives with the next pull); Propose another time and Decline leave it where it is. The client
// is emailed either way. The list is asked for when a job's page or the Visits page is drawn, at most once a minute (as
// the phones read it). Viewers see the request but not the buttons.
const reqs = { team: "", at: 0, loading: false, pending: new Map(), sending: new Set(), menu: "" };
const REQ_WORDS = {
  accept: "Visit moved. The client gets an email.",
  decline: "Request declined. The client gets an email.",
  propose: "Another time sent to the client.",
  already: "That request has already been answered.",
  offline: "Couldn't send that. Check your connection and try again.",
};
function ensureRequests(route) {
  const teamId = store.teamId;
  if (reqs.team !== teamId) Object.assign(reqs, { team: teamId, at: 0, loading: false, pending: new Map(), sending: new Set(), menu: "" });
  if (!teamId || reqs.loading || Date.now() - reqs.at < 60_000) return;
  reqs.loading = true;
  // (Asked after this drawing has finished: a changed answer draws the page again.)
  setTimeout(async () => {
    let got = null;
    try { got = await api.appointmentRequests(teamId); }
    catch (e) { if (e && e.kind === "signedout") { reqs.loading = false; return route.problem(e); } }
    reqs.loading = false;
    reqs.at = Date.now();      // (also after a failure: asked again in a minute, and what was known stays)
    if (!got || store.teamId !== teamId) return;
    const before = JSON.stringify([...reqs.pending.values()].map((r) => r.id));
    reqs.pending = pendingByVisit(Array.isArray(got.requests) ? got.requests : []);
    if (JSON.stringify([...reqs.pending.values()].map((r) => r.id)) !== before) route.redraw();
  }, 0);
}
// The pending request for each visit (by its id, lower case): the newest, should there be two.
function pendingByVisit(list) {
  const out = new Map();
  for (const r of [...list].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))) {
    if (!r || r.status !== "pending" || typeof r.id !== "string" || typeof r.visitId !== "string" || !dayDate(r.day)) continue;
    const k = r.visitId.toLowerCase();
    if (!out.has(k)) out.set(k, { ...r, window: ["morning", "afternoon", "any"].includes(r.window) ? r.window : "any", note: String(r.note || "").trim() });
  }
  return out;
}
const requestFor = (v) => (visitCanceled(v) || visitDone(v) ? null : reqs.pending.get(String(v.id).toLowerCase()) || null);
// "Today", "Tomorrow", or the weekday, month and day ("Wed, Jan 6").
function shortDay(day) {
  const today = localDay();
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  return words(day, { weekday: "short", month: "short", day: "numeric" });
}
/// "Client asked for Wed, Jan 6, Afternoon"
const askedLine = (r) => `Client asked for ${shortDay(r.day)}, ${WINDOW_SHORT[r.window] || "Any time"}`;

// Under a visit with a pending request: a tinted card with the request and the client's note; for anyone who can change
// visits, Accept (the one clear next action), Decline, and Propose another time in a More menu.
function requestCard(v, route) {
  const r = requestFor(v);
  if (!r) return null;
  const busy = reqs.sending.has(r.id), open = reqs.menu === r.id;
  const card = h("div", { class: "visit-request", id: `visit-request-${v.id}`, role: "group", "aria-label": "Reschedule request" },
    icon("reschedule", "visit-request-icon"),
    h("div", { class: "visit-request-words" },
      h("p", { class: "visit-request-line", id: `visit-request-line-${v.id}`, text: askedLine(r) }),
      r.note && h("p", { class: "item-meta", id: `visit-request-note-${v.id}`, text: `“${r.note}”` })));
  if (!canChange()) return card;
  const more = h("button", { class: "icon-btn", type: "button", id: `visit-request-more-${v.id}`, "aria-label": "More for this request", title: "More", disabled: busy,
    "aria-haspopup": "menu", "aria-expanded": String(open), "aria-controls": open ? `visit-request-menu-${v.id}` : null,
    onclick: () => { reqs.menu = open ? "" : r.id; route.redraw(open ? `visit-request-more-${v.id}` : `visit-request-propose-${v.id}`); } }, icon("more"));
  return add(card, h("div", { class: "visit-request-actions" },
    h("button", { class: "btn btn-filled btn-small", type: "button", id: `visit-request-accept-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => decide(v, r, "accept", {}, route) }, "Accept"),
    h("button", { class: "btn btn-text", type: "button", id: `visit-request-decline-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => decide(v, r, "decline", {}, route) }, "Decline"),
    h("span", { class: "visit-request-more" }, more, open && requestMenu(v, r, route))));
}
// The More menu: Propose another time. Up and down, Escape or a click elsewhere, as the Team page's menus.
function requestMenu(v, r, route) {
  const close = (focus = true) => { reqs.menu = ""; route.redraw(focus ? `visit-request-more-${v.id}` : ""); };
  const menu = h("div", { class: "menu", role: "menu", id: `visit-request-menu-${v.id}`, "aria-label": "More for this request",
    onkeydown: (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); }
      else if (ev.key === "Tab") close(false);
    } },
    h("button", { class: "menu-item", type: "button", role: "menuitem", id: `visit-request-propose-${v.id}`,
      onclick: () => { reqs.menu = ""; route.redraw(); openPropose(v, r, route); } }, icon("reschedule"), "Propose another time"));
  setTimeout(() => {
    const away = (ev) => {
      if (!document.contains(menu)) return document.removeEventListener("click", away, true);
      if (menu.contains(ev.target) || ev.target.closest?.(`#visit-request-more-${CSS.escape(v.id)}`)) return;
      document.removeEventListener("click", away, true);
      if (reqs.menu === r.id) close(false);
    };
    document.addEventListener("click", away, true);
  }, 0);
  return menu;
}

// Sends an answer. Returns "" when it went, "failed" when signed out, or the words saying why not. Those words are shown
// as a notice, except in the Propose dialog while the request is still there (the dialog says them itself).
async function decide(v, r, action, extra, route, inDialog = false) {
  if (reqs.sending.has(r.id)) return "failed";
  const teamId = store.teamId, key = String(r.visitId).toLowerCase();
  reqs.sending.add(r.id); route.redraw();
  let told = "";
  try {
    await api.answerRequest(teamId, r.id, { action, ...extra });
    reqs.pending.delete(key);
  } catch (e) {
    if (e && e.kind === "signedout") { reqs.sending.delete(r.id); route.problem(e); return "failed"; }
    // Already answered (on a phone, say), or its visit was removed or canceled: it leaves the list, which is read again.
    if (e && ["already_decided", "visit_gone", "unknown_request"].includes(e.code)) { reqs.pending.delete(key); reqs.at = 0; told = e.code === "already_decided" ? REQ_WORDS.already : e.message; }
    else told = e && e.kind === "offline" ? REQ_WORDS.offline : (e && e.message) || REQ_WORDS.offline;
  }
  reqs.sending.delete(r.id);
  if (store.teamId !== teamId) return told || "failed";
  const change = document.getElementById(`visit-change-${v.id}`) ? `visit-change-${v.id}` : "";
  if (told) {
    if (!inDialog || !requestFor(v)) { notice(told); announce(told); }
    route.redraw(requestFor(v) ? `visit-request-accept-${v.id}` : change);
    return told;
  }
  notice(REQ_WORDS[action]); announce(REQ_WORDS[action]);
  route.redraw(change);
  if (action === "accept") route.sync();      // the visit moved on the service: it shows here with the next pull, asked for now
  return "";
}

// Propose another time: a day (from today), an arrival and an optional note to the client. The visit stays as it is
// until the client agrees.
function openPropose(v, r, route) {
  if (document.getElementById("propose-sheet")) return;
  const today = localDay(), opener = `visit-request-more-${v.id}`;
  const start = r.day > today ? r.day : today;
  const err = h("p", { class: "error", role: "alert", id: "propose-problem", hidden: true });
  const say = (text) => { err.hidden = !text; err.textContent = ""; if (text) add(err, icon("close"), text); };
  const dayField = h("input", { class: "field", id: "propose-day", type: "date", required: true, min: today, value: start });
  const arrival = arrivalPicker("propose", { time: "", window: r.window === "any" ? "" : r.window });
  const note = h("textarea", { class: "field", id: "propose-note", rows: "3", maxlength: "500", "aria-describedby": "propose-note-hint" });
  const submit = h("button", { class: "btn btn-filled", type: "submit", id: "propose-send" }, "Send to client");
  let working = false;
  const form = h("form", { novalidate: true, id: "propose-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (working) return;
    const day = dayField.value;
    if (!dayDate(day)) { say("Choose the day."); return dayField.focus(); }
    if (day < today) { say("Choose a day from today on."); return dayField.focus(); }
    const a = arrival.read();
    if (a.problem) { say(a.problem); return arrival.timeField.focus(); }
    const extra = { day, ...(a.time ? { time: a.time } : { window: a.window || "any" }) };
    const words = note.value.trim().slice(0, 500);
    if (words) extra.note = words;
    working = true; submit.disabled = true; submit.textContent = "Sending…"; say("");
    const told = await decide(v, r, "propose", extra, route, true);
    working = false; submit.disabled = false; submit.textContent = "Send to client";
    if (told === "failed") return;
    if (!told || !requestFor(v)) return d.close();      // sent; or already answered, and the notice says so
    say(told);
  } },
    h("p", { class: "muted", id: "propose-asked", text: askedLine(r) }),
    h("div", { class: "search" }, h("label", { for: "propose-day", text: "Which day" }), dayField),
    arrival.el,
    h("div", { class: "search" }, h("label", { for: "propose-note", text: "Note to the client (optional)" }), note,
      h("p", { class: "style-note", id: "propose-note-hint", text: "The visit stays as it is until the client agrees. They get an email." })),
    err,
    h("div", { class: "actions" }, submit, h("button", { class: "btn btn-outline", type: "button", id: "propose-cancel", onclick: () => { if (!working) d.close(); } }, "Cancel")));
  const d = h("dialog", { class: "sheet", id: "propose-sheet", "aria-labelledby": "propose-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "propose-title", text: "Propose another time" }),
      h("button", { class: "icon-btn", type: "button", id: "propose-close", "aria-label": "Close", title: "Close", onclick: () => { if (!working) d.close(); } }, icon("close"))),
    h("div", { class: "sheet-body" }, form));
  d.addEventListener("cancel", (ev) => { if (working) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); (document.getElementById(opener) || document.getElementById(`visit-change-${v.id}`))?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  dayField.focus();
}

const list = (visits, route, onJob = false) => h("ul", { class: "visit-list" }, visits.map((v) => row(v, route, onJob)));

// ---------------------------------------------------------------- The Visits page: today, or the week ahead
// "Today": what is not done from earlier days, then today. "Next 7 days" (owner, 31 Dec; was "This week"): the same, then today and the six days after
// it, by day and then by person (days with nobody assigned are left out). The arrows step seven days at a time from
// today: week N is today + 7×N and the six days after it, so no two weeks ever overlap (N = 0 is "Next 7 days").
export function visitsPage(route) {
  const t = team(), today = localDay(), can = canChange(), onToday = vui.mode === "today";
  ensureRequests(route);
  const start = addDays(today, onToday ? 0 : vui.week * 7), end = addDays(start, 6);
  const name = onToday ? "Today" : vui.week === 0 ? "Next 7 days" : vui.week === -1 ? "Previous 7 days" : `7 days from ${words(start, { month: "short", day: "numeric" })}`;
  const range = onToday ? words(today, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : `${words(start, { weekday: "short", month: "short", day: "numeric" })} to ${words(end, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`;
  const move = (by, focus) => () => { vui.week = by === 0 ? 0 : vui.week + by; vui.confirm = ""; route.redraw(focus); announce(document.getElementById("visits-week").textContent); };
  const show = (mode) => () => { if (vui.mode === mode) return; vui.mode = mode; vui.week = 0; vui.confirm = ""; route.redraw(`visits-mode-${mode}`); announce(document.getElementById("visits-week").textContent); };
  const modes = [["today", "Today"], ["week", "Next 7 days"]].map(([mode, label]) =>
    h("button", { class: "seg" + (vui.mode === mode ? " is-on" : ""), type: "button", id: `visits-mode-${mode}`, "aria-pressed": vui.mode === mode ? "true" : "false", onclick: show(mode) }, icon("check", "seg-check"), label));
  const box = h("div", { class: "page visits-page" },
    h("header", { class: "page-head" }, h("p", { class: "overline", text: t.name }), h("h1", { text: "Visits" }),
      h("p", { class: "muted", text: "Who is going to which job on which day, and the reports to complete there. A time of day is optional." })),
    h("div", { class: "segs visits-switch", role: "group", "aria-label": "Show" }, modes),
    h("div", { class: "visits-bar" },
      h("div", { class: "visits-weeks", role: "group", "aria-label": onToday ? "Day" : "7 days" },
        !onToday && h("button", { class: "icon-btn", type: "button", id: "visits-prev", "aria-label": "7 days earlier", title: "7 days earlier", onclick: move(-1, "visits-prev") }, icon("back")),
        !onToday && h("button", { class: "icon-btn", type: "button", id: "visits-next", "aria-label": "7 days later", title: "7 days later", onclick: move(1, "visits-next") }, icon("next")),
        h("div", { class: "visits-when" }, h("h2", { id: "visits-week", text: name }), h("p", { class: "item-sub", id: "visits-range", text: range })),
        !onToday && vui.week !== 0 && h("button", { class: "btn btn-text", type: "button", id: "visits-this-week", onclick: move(0, "visits-next") }, "Back to next 7 days")),
      can && h("button", { class: "btn btn-filled", type: "button", id: "visits-assign", onclick: () => openForm({ route, opener: "visits-assign", fromVisits: true }) }, "Assign a visit")),
    !can && h("p", { class: "note visits-note", id: "visits-viewer" }, icon("lock"), VIEWER));
  if (!store.loaded) return add(box, h("p", { class: "muted", text: "Getting your team's work…" }));

  const all = allVisits();
  if (!all.length) {
    return add(box, h("div", { class: "empty", id: "visits-none" }, icon("visits"), h("p", { class: "empty-title", text: "No visits yet" }),
      h("p", { text: can ? "Assign a visit to say who goes to which job on which day, and which reports to complete there." : "Visits your team assigns will be listed here, by day." })));
  }
  const on = (day) => all.filter((v) => v.data.day === day);
  const heading = (day) => dayLabel(day) === "Today" || dayLabel(day) === "Tomorrow" ? dayLabel(day) + " " : words(day, { weekday: "long" }) + ", ";
  const section = (day, visits, id, byPerson = false) => h("section", { class: "block visit-day", id, "aria-labelledby": id + "-h" },
    h("h2", { id: id + "-h" }, heading(day), h("span", { class: "muted", text: words(day, { month: "short", day: "numeric" }) })),
    !visits.length ? h("p", { class: "muted", text: "Nobody is assigned." }) : !byPerson ? list(visits, route) : people(visits));
  // The day's visits person by person: the person signed in first, as "Name (you)" (the assign form's way), then the rest
  // by name; each person's in the day's order. Headed in title small, muted (the existing .item-title + .item-sub).
  const people = (visits) => {
    const me = store.user ? store.user.id : "";
    const mine = new Set(visits.filter((v) => me && v.data.assigneeID === me).map((v) => who(v.data)));
    const names = [...new Set(visits.map((v) => who(v.data)))].sort((a, b) => (mine.has(b) - mine.has(a)) || a.localeCompare(b));
    return h("div", { class: "visit-people" }, names.flatMap((n) => [h("h3", { class: "visit-person item-title item-sub", text: mine.has(n) ? `${n} (you)` : n }), list(visits.filter((v) => who(v.data) === n), route)]));
  };

  if (!onToday && vui.week !== 0) {
    for (let i = 0; i < 7; i++) add(box, section(addDays(start, i), on(addDays(start, i)), `visits-day-${addDays(start, i)}`));
    return box;
  }
  // Today and this week: what is still open from earlier days is called out first (from any week, so nothing is
  // forgotten). Then today (on "Next 7 days", each day ahead that has visits). On "Next 7 days" the last six days
  // follow, with what was done on them.
  const late = all.filter(isLate);
  if (late.length) {
    add(box, h("section", { class: "block visit-day", id: "visits-overdue", "aria-labelledby": "visits-overdue-h" },
      h("h2", { id: "visits-overdue-h" }, "Not done yet ", h("span", { class: "muted", text: `(${late.length})` })),
      h("p", { class: "note note-warn visits-late" }, icon("warn"), late.length === 1 ? "1 visit from an earlier day isn't done yet." : `${late.length} visits from earlier days aren't done yet.`),
      list(late, route)));
  }
  if (onToday) add(box, section(today, on(today), "visits-today"));
  else {
    const days = [];
    for (let day = today; day <= end; day = addDays(day, 1)) if (on(day).length) days.push(day);
    if (!days.length) add(box, h("p", { class: "muted block", id: "visits-week-none", text: "No visits in the next 7 days." }));
    for (const day of days) add(box, section(day, on(day), day === today ? "visits-today" : `visits-day-${day}`, true));
  }
  for (let day = addDays(today, -6); !onToday && day < today; day = addDays(day, 1)) {
    const done = on(day).filter(visitDone);
    if (done.length) add(box, section(day, done, `visits-day-${day}`, true));
  }
  return box;
}

// ---------------------------------------------------------------- On a job's page
export function jobVisits(j, route) {
  const visits = visitsOf(j.id), can = canChange();
  if (!visits.length && !can) return null;
  if (visits.length) ensureRequests(route);
  return h("section", { class: "block", id: "job-visits", "aria-labelledby": "job-visits-h" },
    h("div", { class: "block-head" }, h("h2", { id: "job-visits-h" }, "Visits ", h("span", { class: "muted", text: `(${visits.length})` })),
      can && h("button", { class: "btn btn-outline", type: "button", id: "job-visit-assign", onclick: () => openForm({ jobId: j.id, route, opener: "job-visit-assign" }) }, "Assign a visit")),
    visits.length ? list(visits, route, true) : h("p", { class: "muted", id: "job-visits-none", text: "Nobody is assigned to this job yet." }));
}

// ---------------------------------------------------------------- On Today: one line, only when there are visits today
export function todayLine() {
  const today = localDay(), visits = allVisits().filter((v) => v.data.day === today);
  if (!visits.length) return null;
  return h("div", { class: "day" }, h("a", { class: "card visits-today", id: "today-visits", href: "#/visits", onclick: () => { vui.mode = "today"; vui.week = 0; } },
    icon("visits"), h("span", { class: "item-title", text: `${count(visits.length, "visit")} today, ${visits.filter(visitDone).length} done` }), icon("next")));
}

// ---------------------------------------------------------------- Assign a visit / Change visit
// From the Visits page the job is chosen in the form; from a job's page it is that job. With `visitId` the form
// changes that visit (its job stays).
/// "Assign a visit" from another page (Today's empty state): the same form, for any job.
export const assignVisit = (route, opener) => openForm({ route, opener });
function openForm({ jobId = "", visitId = "", route, opener = "", fromVisits = false }) {
  if (document.getElementById("visit-form-sheet") || !store.loaded) return;      // the jobs are not here until the first pull has finished
  const was = visitId ? visit(visitId) : null;
  if (visitId && !was) return;
  const base = was ? was.seq || 0 : 0, old = was ? was.data : null, today = localDay();
  const fixedJob = job(old ? old.jobID : jobId), jobs = fixedJob ? [] : allJobs();
  const people = visitPeople();
  // Someone who has since left the team (or become a viewer) stays as they are on a visit they already have.
  if (old && old.assigneeID && !people.some((p) => p.id === old.assigneeID)) people.push({ id: old.assigneeID, name: who(old) });
  // What the visit already says is kept as it was written ("Roof Inspection", "roof-inspection" or "Roof inspection" all
  // tick "Roof inspection"); a report ticked here for the first time is written as VISIT_REPORTS says.
  const stored = old ? reportsOf(old) : [];
  const options = [...VISIT_REPORTS, ...stored.filter((r) => !VISIT_REPORTS.some((o) => sameReport(o.write, r))).map((r) => ({ label: r, write: r }))]
    .map((o) => ({ ...o, write: stored.find((r) => sameReport(o.write, r)) ?? o.write }));
  const me = store.user ? store.user.id : "";
  let person = old ? old.assigneeID : (people.find((p) => p.id === me) || people[0] || { id: "" }).id;
  let day = old && dayDate(old.day) ? old.day : today, working = false;
  const chosen = new Set(options.filter((o) => stored.some((r) => sameReport(o.write, r))).map((o) => o.write));

  const err = h("p", { class: "error", role: "alert", id: "visit-problem", hidden: true });
  const say = (text) => { err.hidden = !text; err.textContent = ""; if (text) add(err, icon("close"), text); };
  const jobField = !fixedJob && h("select", { class: "field", id: "visit-job", required: true },
    h("option", { value: "", text: "Choose a job" }), jobs.map((j) => h("option", { value: j.id, text: [jobName(j), j.data.address].filter(Boolean).join(" · ") })));
  const dateField = h("input", { class: "field", id: "visit-day", type: "date", required: true, value: day, onchange: (ev) => { if (dayDate(ev.target.value)) { day = ev.target.value; paintDay(); } }, oninput: (ev) => { if (dayDate(ev.target.value)) { day = ev.target.value; paintDay(); } } });
  const quick = [["today", "Today", () => today], ["tomorrow", "Tomorrow", () => addDays(today, 1)], ["other", "Another day", null]].map(([key, label, pick]) =>
    h("button", { class: "seg", type: "button", id: `visit-day-${key}`, onclick: () => { if (pick) { day = pick(); dateField.value = day; paintDay(); } else { dateField.focus(); try { dateField.showPicker(); } catch { /* the field is in focus; typing a date works */ } } } }, icon("check", "seg-check"), label));
  function paintDay() {
    const which = day === today ? 0 : day === addDays(today, 1) ? 1 : 2;
    quick.forEach((b, i) => { b.classList.toggle("is-on", i === which); b.setAttribute("aria-pressed", i === which ? "true" : "false"); });
  }
  paintDay();
  // Arrival (Phase 4): an exact time (the browser's own time field), Morning, Afternoon or Any time (the default).
  const oldTime = old ? visitTime(was) : "", oldWindow = old ? visitWindow(was) : "";
  const arrival = arrivalPicker("visit", { time: oldTime, window: oldWindow });
  const note = h("textarea", { class: "field", id: "visit-note", rows: "3", maxlength: String(NOTE_MAX), placeholder: "e.g. Check the chimney flashing", "aria-describedby": "visit-note-hint" });
  note.value = old ? String(old.note || "").slice(0, NOTE_MAX) : "";
  const submit = h("button", { class: "btn btn-filled", type: "submit", id: "visit-save" }, old ? "Save" : "Assign");

  const form = h("form", { novalidate: true, id: "visit-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (working) return;
    const j = fixedJob || job(jobField.value), p = people.find((x) => x.id === person);
    if (!j) { say("Choose the job to visit."); return jobField.focus(); }
    if (!p) { say("Choose who is going."); return form.querySelector("input[name=visit-who]")?.focus(); }
    if (!dayDate(dateField.value)) { say("Choose the day."); return dateField.focus(); }
    const a = arrival.read();
    if (a.problem) { say(a.problem); return arrival.timeField.focus(); }
    const at = a.time, win = a.window;
    day = dateField.value;
    const reports = options.filter((o) => chosen.has(o.write)).map((o) => o.write), words = note.value.trim().slice(0, NOTE_MAX);
    let mine, id = visitId;
    if (old) {
      // Only what was changed here is sent as a change, so someone else's change to the rest is not undone.
      const fields = {};
      // Given to someone else: whoever gave it is now the one check-in alerts tell, as on the phones (createdByID).
      if (p.id !== old.assigneeID) { fields.assigneeID = p.id; fields.assigneeName = p.name; if (me) fields.createdByID = me; }
      if (day !== old.day) fields.day = day;
      // The arrival as one thing: a time clears the window and a window clears the time (null, so every app knows it
      // was taken off). Only the keys that differ from what the visit holds are sent.
      if (at !== oldTime || win !== oldWindow) {
        if ((old.time ?? null) !== (at || null)) fields.time = at || null;
        if ((old.window ?? null) !== (win || null)) fields.window = win || null;
      }
      if (JSON.stringify(reports) !== JSON.stringify(reportsOf(old))) fields.templates = reports;
      if (words !== String(old.note || "")) fields.note = words;
      if (!Object.keys(fields).length) return d.close();
      mine = { fields };
    } else {
      id = crypto.randomUUID().toUpperCase();
      mine = { whole: { jobID: j.id, assigneeID: p.id, assigneeName: p.name, day, templates: reports, note: words, createdBy: personName(me) || store.user?.name || "", ...(me ? { createdByID: me } : {}), createdAt: Date.now(), doneAt: null, ...(at ? { time: at } : {}), ...(win ? { window: win } : {}) } };
    }
    working = true; submit.disabled = true; say("");
    const said = old ? "The visit was changed." : `Visit assigned to ${p.name} for ${dayLabel(day)}.`;
    const got = await send(id, mine, base, route, said, opener);
    working = false; submit.disabled = false;
    if (got === "saved") {
      // From the Visits page, the day or week the visit is now in is the one showing, so it is seen.
      if (fromVisits && !(vui.mode === "today" && day === today)) {
        vui.mode = "week";
        vui.week = weekOf(day, today);
        route.redraw(opener);
      }
      d.close(); notice(said);
    }
    else if (got === "conflict") d.close();
    else if (got !== "failed") say(got);
  } },
    fixedJob ? h("div", { class: "visit-for", id: "visit-for" }, h("span", { class: "item-title", text: jobName(fixedJob) }), fixedJob.data.address && h("span", { class: "item-sub", text: fixedJob.data.address }))
      : h("div", { class: "search" }, h("label", { for: "visit-job", text: "Job" }), jobField),
    h("fieldset", { class: "choices", id: "visit-who" }, h("legend", { text: "Who is going" }),
      people.map((p) => h("label", { class: "choice" },
        h("input", { type: "radio", name: "visit-who", value: p.id, id: `visit-who-${p.id}`, checked: p.id === person, onchange: () => { person = p.id; } }),
        h("span", { text: p.name + (p.id === me ? " (you)" : "") })))),
    h("fieldset", { class: "choices" }, h("legend", { text: "Which day" }),
      h("div", { class: "segs", role: "group", "aria-label": "Which day" }, quick),
      h("div", { class: "search" }, h("label", { for: "visit-day", text: "Date" }), dateField)),
    arrival.el,
    h("fieldset", { class: "choices", id: "visit-reports" }, h("legend", { text: "Reports to complete" }),
      h("p", { class: "style-note", text: "Optional. They see these on the visit so they know what's expected." }),
      options.map((o, i) => h("label", { class: "choice" },
        h("input", { type: "checkbox", id: `visit-report-${i}`, value: o.write, checked: chosen.has(o.write), onchange: (ev) => { if (ev.target.checked) chosen.add(o.write); else chosen.delete(o.write); } }),
        h("span", { text: o.label })))),
    h("div", { class: "search" }, h("label", { for: "visit-note", text: "Note (optional)" }), note,
      h("p", { class: "style-note", id: "visit-note-hint", text: `Up to ${NOTE_MAX} characters.` })),
    err,
    h("div", { class: "actions" }, submit, h("button", { class: "btn btn-outline", type: "button", id: "visit-cancel", onclick: () => { if (!working) d.close(); } }, "Cancel")));

  const d = h("dialog", { class: "sheet", id: "visit-form-sheet", "aria-labelledby": "visit-form-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "visit-form-title", text: old ? "Change visit" : "Assign a visit" }),
      h("button", { class: "icon-btn", type: "button", id: "visit-close", "aria-label": "Close", title: "Close", onclick: () => { if (!working) d.close(); } }, icon("close"))),
    h("div", { class: "sheet-body" },
      !fixedJob && !jobs.length ? h("p", { class: "muted", id: "visit-no-jobs", text: "There are no jobs yet. Jobs your team creates in Anthus on a phone or tablet can be given visits here." })
        : !people.length ? h("p", { class: "muted", text: "There is nobody on the team who can make reports yet." }) : form));
  d.addEventListener("cancel", (ev) => { if (working) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  (jobField || form.querySelector("input[name=visit-who]:checked") || form.querySelector("input[name=visit-who]") || d).focus?.();
}

// Leaving the company or signing out: nothing of a visit stays open.
export function dropVisits() {
  vui.mode = "week"; vui.week = 0; vui.confirm = ""; vui.busy = "";
  Object.assign(reqs, { team: "", at: 0, loading: false, pending: new Map(), sending: new Set(), menu: "" });
  document.getElementById("visit-form-sheet")?.close(); document.getElementById("propose-sheet")?.close(); document.getElementById("visit-conflict")?.remove();
}
