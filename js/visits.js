// Assigned visits: who goes to which job on which day, and the reports to complete there.
// Deliberately not a calendar: a visit has a day and, if it matters, a time of day (no lengths, no reminders).
// Admins and editors assign and change; viewers look.
// The record is the Android app's (see store.js), so a visit made here is the same thing as one made on a phone.

import { pull, store, team, canChange, personName, job, allJobs, visit, visitsOf, allVisits, visitDone, visitReports, visitTime, visitWindow, visitCanceled, visitPeople, saveVisit, canDeleteWork,
  dayDate, addDays, jobToday, zoneFor, browserZone, VISIT_REPORTS, NOTE_MAX, reportLabel, sameReport, shareFor, loadShares, putRecord } from "./store.js";
import { api } from "./api.js";
import { h, add, icon, date, count, announce } from "./dom.js";
import { notice } from "./photos.js";

// What the page remembers while it is open: "today" or "week" (the switch at the top), the week showing (0 is this
// week: today and the six days after it), the visit whose "Remove?" is showing, and the visit being saved.
// `jump`: the visit a "Needs response" link was opened for (its job's page brings it into view once).
// `share`: the job whose client link a "Share link" press opened (its page brings the link card into view once).
export const vui = { mode: "week", week: 0, confirm: "", busy: "", jump: "", share: "" };

const VIEWER = "Your role is Viewer, so you can look at visits but not assign or change them. Ask a team admin or editor.";
const NOT_ALLOWED = "Your role on this team doesn't allow changing visits. Ask a team admin or editor.";
const OFFLINE = "Couldn't save that. Check your internet connection and try again.";

// "Today", "Tomorrow", "Yesterday" or the date in words (the phone's rule), today being the job's own day in its time zone
// (no job: the company's), never this computer's.
export function dayLabel(day, jobId = "") {
  const today = jobToday(jobId);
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
const isLate = (v) => !visitDone(v) && !visitCanceled(v) && String(v.data.day) < jobToday(v.data.jobID);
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
function arrivalPicker(prefix, start, changed = () => {}) {
  let kind = start.time ? "exact" : WINDOW_SHORT[start.window] ? start.window : "any";
  const timeField = h("input", { class: "field", id: `${prefix}-time`, type: "time", value: start.time || "", oninput: () => changed(), onchange: () => changed() });
  const timeBox = h("div", { class: "search arrival-time" }, h("label", { for: `${prefix}-time`, text: "Time" }), timeField);
  const hours = h("p", { class: "style-note arrival-hours", id: `${prefix}-hours` });
  const chips = [["exact", "Exact time"], ["morning", "Morning"], ["afternoon", "Afternoon"], ["any", "Any time"]].map(([k, label]) =>
    h("label", { class: "arrival-chip", for: `${prefix}-arrival-${k}` },
      h("input", { type: "radio", name: `${prefix}-arrival`, value: k, id: `${prefix}-arrival-${k}`, checked: k === kind,
        onchange: () => { kind = k; if (k === "exact" && !timeField.value) timeField.value = "09:00"; paint(); changed(); } }),
      icon("check", "arrival-check"), h("span", { text: label })));
  function paint() {
    timeBox.hidden = kind !== "exact";
    // Any time says what it means (owner's review, 31 Dec 2026): no window, any time that day.
    hours.textContent = kind === "any" ? "Any time that day" : WINDOW_LONG[kind] || "";
    hours.hidden = kind === "exact";
  }
  paint();
  const el = h("fieldset", { class: "choices arrival", id: `${prefix}-arrival` }, h("legend", { text: "Arrival" }),
    h("div", { class: "arrival-chips" }, chips), hours, timeBox);
  return { el, timeField,
    // The exact time as it stands ("HH:mm"), or "" while a window or Any time is chosen (or the time isn't finished).
    exact: () => (kind === "exact" ? /^([01]\d|2[0-3]):[0-5]\d/.exec(timeField.value)?.[0] || "" : ""),
    read() {
      if (kind !== "exact") return { time: "", window: kind === "any" ? "" : kind };
      const at = /^([01]\d|2[0-3]):[0-5]\d/.exec(timeField.value)?.[0] || "";
      if (timeField.validity.badInput || !at) return { problem: "Finish the time, or choose Morning, Afternoon or Any time." };
      return { time: at, window: "" };
    } };
}

// ---------------------------------------------------------------- One person, one exact time (owner, 1 Jan 2027)
// The service's rule (appointments.js clashFor), said here before anything is sent: the same person can't have two open
// visits (not canceled, not done) at the same exact time on a day (refused); two exact times less than 60 minutes apart
// are a potential overlap (a warning, and it goes ahead). Morning, Afternoon and Any time never clash, nor do two people.
const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export function clashOf(visitId, personId, day, time) {
  if (!time || !personId || !dayDate(day)) return null;
  let near = null;
  for (const o of allVisits()) {
    const t = visitTime(o);
    if (o.id === visitId || o.data.assigneeID !== personId || o.data.day !== day || visitDone(o) || visitCanceled(o) || !t) continue;
    const gap = Math.abs(minutesOf(t) - minutesOf(time));
    if (gap >= 60) continue;
    // (The other visit's day and job are named too, follow-up item 6: "… on Fri, Jan 8 (Henderson roof replacement).")
    const hit = { kind: gap === 0 ? "clash" : "overlap", time: clock(t), name: who(o.data), visitId: o.id, dayText: weekday(day), job: jobName(job(o.data.jobID)) };
    if (gap === 0) return hit;
    near = near || hit;
  }
  return near;
}
// Final review P1-06: a clash is a refusal, in the error color at Arrival, naming the day, the person, the other job and the
// time; an overlap is only a warning (amber) that can be confirmed.
const CLASH = (hit) => `${hit.name} already has a visit at ${hit.time} on ${hit.dayText} (${hit.job}). Choose another time.`;
// The overlap question's words (follow-up item 6; the phones say the same): "{Name} has another visit at {time} on {day} ({job})."
export const OVERLAP_BODY = (hit) => `${hit.name} has another visit at ${hit.time} on ${hit.dayText} (${hit.job}).`;
const OVERLAP = (hit) => `Potential overlap: ${OVERLAP_BODY(hit)}`;
// The warning line of a form: shown while the time chosen is less than an hour from another visit of that person.
// A potential overlap is asked about before anything is sent or saved (owner, 1 Jan 2027): a Material 3 basic dialog over
// the form, headline and supporting text, two text buttons with the confirming one on the right ("Send anyway" or "Save
// anyway"). Choose another time (was Go back) and Escape return to the form with everything as typed. Resolves true only to go ahead.
// At 200% zoom or 320 px wide it takes the width there is (16 px margins), scrolls when taller than the window, stacks its
// buttons when they don't fit side by side, and gives focus back to what had it.
export function confirmOverlap(hit, yes) {
  return new Promise((done) => {
    document.getElementById("overlap-ask")?.close();
    const before = document.activeElement;
    let go = false;
    const back = h("button", { class: "btn btn-text", type: "button", id: "overlap-ask-back" }, "Choose another time");
    const ok = h("button", { class: "btn btn-text", type: "button", id: "overlap-ask-yes" }, yes);
    const d = h("dialog", { class: "ask overlap-ask", id: "overlap-ask", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "overlap-ask-t", "aria-describedby": "overlap-ask-m" },
      h("h2", { id: "overlap-ask-t", text: "Potential overlap" }),
      h("p", { id: "overlap-ask-m", text: OVERLAP_BODY(hit) }),
      h("div", { class: "actions" }, back, ok));
    back.addEventListener("click", () => d.close());
    ok.addEventListener("click", () => { go = true; d.close(); });
    // (The modal dialog already makes the page behind it inert; Tab also goes round its two buttons only.)
    d.addEventListener("keydown", (ev) => {
      if (ev.key !== "Tab") return;
      const at = [back, ok].indexOf(document.activeElement);
      if (ev.shiftKey ? at <= 0 : at === 1) { ev.preventDefault(); (ev.shiftKey ? ok : back).focus(); }
    });
    d.addEventListener("close", () => { d.remove(); if (before && before.isConnected) before.focus(); done(go); });
    document.body.appendChild(d);
    d.showModal();
    back.focus();
  });
}
function overlapNote(id) {
  const el = h("p", { class: "note note-amber visit-overlap", id, role: "status", hidden: true });
  return { el, show(hit) { el.hidden = !(hit && hit.kind === "overlap"); el.textContent = ""; if (!el.hidden) add(el, icon("warn"), h("span", { text: OVERLAP(hit) })); } };
}

// ---------------------------------------------------------------- Saving
// `mine` is what this person wants: { fields } (those fields change), { remove: true }, or { whole } (the visit as a
// whole: a new one, or one put back after someone else removed it). `base` is the change number last seen (0: new).
// `confirmed`: the other visit an overlap question was already answered about (follow-up item 6). The service checks again
// when it saves: a clash found then is refused (someone booked that time during the question), and an overlap with any
// other visit is said after saving.
const sameBut = (a, b) => { const x = { ...(a || {}) }, y = { ...(b || {}) }; delete x.clientNotice; delete y.clientNotice; return JSON.stringify(x) === JSON.stringify(y); };
let lastRefusal = "", lastAnswer = "";
async function send(id, mine, base, route, said, focus, confirmed = "") {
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
  lastRefusal = got.refused ? got.code || "" : "";
  if (got.refused) {
    // Deleting is admin-only in this company: the visit stays where it was, and the page says so. (A clash or a past day
    // refused while the form is open is said in the form, at its field: final review P1-06.)
    vui.confirm = "";
    if (!(document.getElementById("visit-form-sheet") && ["visit_clash", "day_past"].includes(got.code))) { notice(got.refused); announce(got.refused); }
    route.redraw(focus);
    return got.refused;
  }
  if (got.conflict) {
    if (mine.remove && !got.theirs) { vui.confirm = ""; notice("Someone else already removed this visit."); route.redraw(); return "saved"; }
    // The only difference is the service's own "Client not notified" (it changed after an email went or didn't): nobody
    // else edited the visit, so this save goes on top without asking.
    if (v && got.theirs && !mine.whole && sameBut(v.data, got.theirs.data)) return send(id, mine, got.seq, route, said, focus, confirmed);
    route.redraw();
    conflict(id, data, mine, got, route, said, focus);
    return "conflict";
  }
  if (!got.ok) return "failed";
  vui.confirm = "";
  const late = (got.warnings || []).find((w) => w && w.id === id && w.code === "visit_overlap" && w.overlap && w.overlap.visitId !== confirmed);
  if (late) {
    const o = late.overlap, words = `Saved. ${OVERLAP({ name: (mine.whole || mine.fields || {}).assigneeName || (v && who(v.data)) || "This person", time: o.time ? clock(o.time) : o.timeText, dayText: weekday(o.day), job: o.jobName || "another job" })}`;
    notice(words); announce(words);
  } else announce(said);
  route.redraw(focus);
  return "saved";
}

// Someone else changed (or removed) the visit first. As in the report editor: both versions, and a choice.
function describe(data) {
  const box = h("div", { class: "conflict-words" });
  if (!data) return add(box, h("p", { class: "muted", text: "Removed" }));
  const j = job(data.jobID), reports = reportsOf(data);
  return add(box,
    h("p", {}, h("strong", { text: [who(data), dayLabel(data.day, data.jobID), arrivalShort({ data })].filter(Boolean).join(" · ") })),
    h("p", { text: jobName(j) }),
    reports.length > 0 && h("p", { text: "To complete: " + reports.map(reportLabel).join(", ") }),
    data.note && h("p", { text: `“${data.note}”` }),
    h("p", { text: stateWords({ data }) }));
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
// The visit's own status, kept apart from any request about it (owner's review, 31 Dec 2026; was "Not yet"): "Done",
// "Not done yet" once its day has passed (the phones' words), otherwise "Scheduled". A request is its own card.
// (Final review: the shared state words. A booked visit is "Confirmed", as on the phones and the client's page.)
const stateWords = (v) => (visitDone(v) ? "Done" : isLate(v) ? "Not done yet" : "Confirmed");
// `onJob`: the list is on the job's own page, so the row leads with the person and the day instead of the job.
function row(v, route, onJob) {
  if (visitCanceled(v)) return canceledRow(v, route, onJob);
  const d = v.data, j = job(d.jobID), done = visitDone(v), late = isLate(v), reports = reportsOf(d), can = canChange();
  // While an answer to this visit's request is on its way (accept, decline or propose), the visit itself can't be changed,
  // marked done or removed either: nothing may land on top of the answer.
  const busy = vui.busy === v.id || answering(v);
  const title = `visit-title-${v.id}`;
  // On a job's page the arrival is always said ("Any time" too, as the phones' job screen); on the Visits page only
  // when there is one (as the phones' visit lists).
  // (On a job's page, "Current visit: …" below says the arrival when there is a request or proposal, so it isn't said twice.)
  const current = requestFor(v) || proposalFor(v);
  const where = [onJob ? (current ? "" : arrivalShort(v)) : arrivalWord(v), !onJob && d.day !== jobToday(d.jobID) && late ? dayLabel(d.day, d.jobID) : "", !onJob && j ? j.data.address : ""].filter(Boolean).join(" · ");
  // Assigned to someone who has left the company (journeys review, B5): said on the row, with Reassign.
  const gone = !done && !!d.assigneeID && !!team() && !(team().members || []).some((m) => m.id === d.assigneeID);
  const li = h("li", { class: "visit", id: `visit-${v.id}` },
    h("div", { class: "visit-main" },
      gone && h("span", { class: "visit-gone", id: `visit-gone-${v.id}` }, icon("warn"), h("span", { text: "Assigned to someone no longer on the team" })),
      onJob ? h("span", { class: "item-title", id: title, text: `${who(d)} · ${dayLabel(d.day, d.jobID)}` })
        : h("a", { class: "item-title", id: title, href: `#/jobs/job/${d.jobID}`, text: jobName(j) }),
      where && h("span", { class: "item-sub", text: where }),
      // With a request or a proposal about it, the time the visit is booked for is said in full, so it is never taken
      // for the time asked for.
      current && !current.unavailable && h("span", { class: "visit-current", id: `visit-current-${v.id}`, text: `Current visit: ${currentLine(v)}` }),
      reports.length > 0 && h("span", { class: "item-sub", text: "To complete: " + reports.map(reportLabel).join(", ") }),
      d.note && h("span", { class: "item-meta", text: `“${d.note}”` + (d.createdBy ? ` · ${d.createdBy}` : "") })),
    !onJob && h("span", { class: "visit-who" }, icon("person"), h("span", { text: who(d) })),
    done ? h("span", { class: "chip chip-ok visit-state", id: `visit-state-${v.id}` }, icon("check"), "Done")
      : h("span", { class: "chip chip-draft visit-state", id: `visit-state-${v.id}` }, late && icon("clock"), stateWords(v)),
    noticeBox(v, route), requestCard(v, route));
  if (!can) return li;
  if (vui.confirm === v.id && canDeleteWork() && !untold(v)) return add(li, removeConfirm(v, route, onJob));
  const press = (fields, said, focus) => (ev) => { if (vui.busy || answering(v)) return; ev.currentTarget.disabled = true; send(v.id, { fields }, v.seq || 0, route, said, focus); };
  return add(li, h("div", { class: "visit-actions" },
    done ? h("button", { class: "btn btn-text", type: "button", id: `visit-undo-${v.id}`, disabled: busy, "aria-describedby": title, onclick: press({ doneAt: null }, "Marked not done.", `visit-done-${v.id}`) }, "Mark not done")
      : h("button", { class: "btn btn-outline", type: "button", id: `visit-done-${v.id}`, disabled: busy, "aria-describedby": title, onclick: press({ doneAt: Date.now() }, "Marked done.", `visit-undo-${v.id}`) }, icon("check"), "Mark done"),
    gone && h("button", { class: "btn btn-outline", type: "button", id: `visit-reassign-${v.id}`, disabled: busy, "aria-describedby": `visit-gone-${v.id}`, onclick: () => { if (!answering(v)) openForm({ visitId: v.id, route, opener: `visit-reassign-${v.id}`, fromVisits: !onJob }); } }, "Reassign"),
    h("button", { class: "btn btn-text", type: "button", id: `visit-change-${v.id}`, disabled: busy, "aria-describedby": title, onclick: () => { if (!answering(v)) openForm({ visitId: v.id, route, opener: `visit-change-${v.id}`, fromVisits: !onJob }); } }, "Change"),
    // An upcoming visit is canceled, not removed (journeys review, B1): it stays as canceled, and the client is told.
    // Remove stays for a done or past visit only (canceled ones have their own row); the phones match (follow-up).
    !done && !late && h("button", { class: "btn btn-text", type: "button", id: `visit-cancel-${v.id}`, disabled: busy, "aria-describedby": title, onclick: () => { if (!answering(v)) openCancel(v, route, onJob); } }, "Cancel visit"),
    // (Not offered to an editor while a team admin has made deleting admin-only: see "Editors can delete" on the Team page.)
    (done || late) && removeButton(v, route, title, busy)));
}

// Cancel visit (B1): a Material 3 dialog with an optional reason for the client; the visit is kept as canceled
// (canceledAt, canceledBy "team", cancelReason, canceledByID, canceledByName) and the service emails the client once.
// A failed save keeps the dialog open with the reason as typed.
function openCancel(v, route, onJob, loaded = false) {
  // (Whether the client has an email on file is said in the dialog: the links are read first when not known yet.)
  if (store.shares === null && !loaded) { loadShares().catch(() => {}).then(() => openCancel(v, route, onJob, true)); return; }
  document.getElementById("cancel-ask")?.close();
  const d = v.data, j = job(d.jobID), emailed = clientHasEmail(d.jobID), me = store.user ? store.user.id : "";
  // Who will be told, said before anything is done (follow-up item 3): the client's email on the job's link, or that
  // there is none and someone here has to contact them.
  const email = emailed ? String((shareFor(d.jobID) || {}).client_email || "") : "";
  // (Final review: the words all three apps use. The address isn't repeated in the dialog.)
  const toWords = emailed ? "The client will be emailed." : NO_EMAIL_CANCEL;
  const reason = h("textarea", { class: "field", id: "cancel-reason", rows: "3", maxlength: "500", "aria-describedby": "cancel-reason-hint" });
  const err = h("p", { class: "error", role: "alert", id: "cancel-problem", hidden: true });
  const say = (text) => { err.hidden = !text; err.textContent = ""; if (text) add(err, icon("close"), h("span", { text })); };
  const back = h("button", { class: "btn btn-text", type: "button", id: "cancel-ask-back" }, "Keep visit");
  // (Destructive: the error color as well as its words. Final review polish.)
  const go = h("button", { class: "btn btn-text btn-destructive", type: "button", id: "cancel-ask-yes" }, "Cancel visit");
  let working = false;
  const dlg = h("dialog", { class: "ask cancel-ask", id: "cancel-ask", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "cancel-ask-t", "aria-describedby": "cancel-ask-m" },
    h("h2", { id: "cancel-ask-t", text: "Cancel this visit?" }),
    h("p", { id: "cancel-ask-m", text: `${who(d)}'s visit to ${jobName(j)} on ${dayLabel(d.day, d.jobID)} will be canceled. It stays on the job as canceled.` }),
    h("p", { class: emailed ? "cancel-ask-to" : "cancel-ask-to cancel-ask-none", id: "cancel-ask-to" }, icon(emailed ? "mail" : "warn"), h("span", { text: toWords })),
    h("div", { class: "search" }, h("label", { for: "cancel-reason", text: "Reason for the client (optional)" }), reason,
      h("p", { class: "style-note", id: "cancel-reason-hint", text: emailed ? "Included in the email and shown on their page." : "Shown on their page." })),
    err,
    h("div", { class: "actions" }, back, go));
  back.addEventListener("click", () => { if (!working) dlg.close(); });
  go.addEventListener("click", async () => {
    if (working) return;
    working = true; go.disabled = back.disabled = true; say("");
    const fields = { canceledAt: Date.now(), canceledBy: "team", cancelReason: reason.value.trim().slice(0, 500), ...(me ? { canceledByID: me, canceledByName: personName(me) || store.user?.name || "" } : {}) };
    // (Whether the email really went shows on the visit as "Client not notified" if it didn't; this says what happens.)
    const said = `Visit canceled. ${toWords}`;
    const got = await send(v.id, { fields }, v.seq || 0, route, said, onJob ? "job-visit-assign" : "visits-assign");
    working = false; go.disabled = back.disabled = false;
    if (got === "saved") { dlg.close(); notice(said); }
    else if (got === "conflict" || got === "failed") dlg.close();
    else say(got);
  });
  dlg.addEventListener("keydown", (ev) => {
    if (ev.key !== "Tab") return;
    const f = [...dlg.querySelectorAll("textarea, button:not([disabled])")], at = f.indexOf(document.activeElement);
    if (ev.shiftKey ? at <= 0 : at === f.length - 1) { ev.preventDefault(); f[ev.shiftKey ? f.length - 1 : 0].focus(); }
  });
  dlg.addEventListener("cancel", (ev) => { if (working) ev.preventDefault(); });
  dlg.addEventListener("close", () => { dlg.remove(); document.getElementById(`visit-cancel-${v.id}`)?.focus(); });
  document.body.appendChild(dlg);
  dlg.showModal();
  reason.focus();
}
// Final review P0-03: never while the client hasn't been told of the visit's change ("Client not notified" is open): the
// canceled entry and its contact task stay until it is told or emailed (the service refuses it too, notice_open).
const removeButton = (v, route, title, busy) => canDeleteWork() && !untold(v) && h("button", { class: "btn btn-text", type: "button", id: `visit-remove-${v.id}`, disabled: busy, "aria-describedby": title, onclick: () => { if (answering(v)) return; vui.confirm = v.id; route.redraw(`visit-remove-no-${v.id}`); } }, "Remove");
function removeConfirm(v, route, onJob) {
  const d = v.data, j = job(d.jobID), busy = vui.busy === v.id || answering(v);
  return h("div", { class: "confirm visit-confirm", role: "group", "aria-label": "Remove this visit?" },
    h("p", {}, h("strong", { text: "Remove this visit? " }), `${who(d)}'s visit to ${jobName(j)} (${dayLabel(d.day, d.jobID)}) will be removed for everyone on your team.`),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-danger", type: "button", id: `visit-remove-yes-${v.id}`, disabled: busy, onclick: (ev) => {
        if (answering(v)) return;
        ev.currentTarget.disabled = true;
        send(v.id, { remove: true }, v.seq || 0, route, "The visit was removed.", onJob ? "job-visit-assign" : "visits-assign");
      } }, "Remove"),
      h("button", { class: "btn btn-outline", type: "button", id: `visit-remove-no-${v.id}`, onclick: () => { vui.confirm = ""; route.redraw(`visit-remove-${v.id}`); } }, "Keep it")));
}

// A visit the client canceled on their link (Phase 4): a muted row (owner's review, 31 Dec 2026: nothing struck through)
// with a "Canceled" status, its arrival, and "Canceled by client · “reason”". Kept as history. Nothing to do on it but
// remove it (for those allowed to delete, after asking): a new visit is assigned instead.
// Only a job's own page lists these; they are never work to do on Today or the Visits page.
function canceledLine(d) {
  const by = d.canceledBy === "client" || !d.canceledBy ? "Canceled by client" : d.canceledByName ? `Canceled by ${d.canceledByName}` : "Canceled by your team";
  const why = String(d.cancelReason || "").trim();
  return why ? `${by} · “${why}”` : by;
}
function canceledRow(v, route, onJob) {
  const d = v.data, j = job(d.jobID), title = `visit-title-${v.id}`, busy = vui.busy === v.id;
  const li = h("li", { class: "visit visit-canceled", id: `visit-${v.id}` },
    h("div", { class: "visit-main" },
      h("span", { class: "item-title", id: title, text: onJob ? `${who(d)} · ${dayLabel(d.day, d.jobID)}` : `${jobName(j)} · ${who(d)} · ${dayLabel(d.day, d.jobID)}` }),
      h("span", { class: "item-sub", text: arrivalLong(v) }),
      h("span", { class: "item-sub visit-canceled-line", id: `visit-canceled-${v.id}`, text: canceledLine(d) })),
    h("span", { class: "chip visit-state chip-canceled", id: `visit-state-${v.id}` }, icon("canceled"), "Canceled"),
    noticeBox(v, route), requestCard(v, route));
  if (!canChange() || !canDeleteWork() || untold(v)) return li;
  if (vui.confirm === v.id) return add(li, removeConfirm(v, route, onJob));
  return add(li, h("div", { class: "visit-actions" }, removeButton(v, route, title, busy)));
}
// ---------------------------------------------------------------- Clients' reschedule requests (Phase 4)
// A client asks on their link to move a visit; the request waits until someone here answers. Accept moves the visit (the
// service saves it, and it arrives with the next pull); Propose another time and Decline leave it where it is. The client
// is emailed either way. The list is asked for when a job's page, the Visits page or Today is drawn, at most once a minute
// (as the phones read it). Viewers see the request but not the buttons.
// Owner's review (31 Dec 2026): the visit's own time ("Current visit") stays on the row, the request is its own card with
// the three decisions in view, and a proposal sent from here shows as "Awaiting client confirmation" until the visit is
// moved to that time.
// `sending`: request id -> the answer on its way. `failed`: request id -> { action, told } for an answer that didn't go
// (the card says so and offers Try again). `moved`: the newest client accept seen (`seen`: the list was read once), so a
// client's own accept, which moves the visit on the service, brings the visit in with the list.
const reqs = { team: "", at: 0, loading: false, pending: new Map(), proposed: new Map(), sending: new Map(), failed: new Map(), moved: 0, seen: false };
const fresh = () => ({ team: store.teamId, at: 0, loading: false, pending: new Map(), proposed: new Map(), sending: new Map(), failed: new Map(), moved: 0, seen: false });
const answering = (v) => { const r = reqs.pending.get(String(v.id).toLowerCase()); return !!(r && reqs.sending.has(r.id)); };
// What the client was told is said as it happened (journeys review, B4): the service's emailStatus after an answer,
// and for a cancel the link's email on file.
export const EMAILED = "The client was emailed.";
export const NO_EMAIL = "No email on file for this client. Share the link or call them.";
export const NO_EMAIL_CANCEL = "No email on file. You'll need to contact the client.";
const NOT_SENT = "The email to the client didn't go. Share the link or call them.";
const toldWords = (got) => (got && got.emailStatus === "sent" ? EMAILED : got && got.emailStatus === "failed" ? NOT_SENT : got && got.emailStatus === undefined && got.emailed ? EMAILED : NO_EMAIL);
const clientHasEmail = (jobId) => { const s = shareFor(jobId); return !!(s && s.appointment && s.appointment.clientEmailSet); };
const REQ_WORDS = {
  accept: "Visit moved.",
  decline: "Request declined.",
  propose: "Another time proposed.",
  already: "That request has already been answered.",
  offline: "Couldn't send that. Check your connection and try again.",
};
const SENDING = { accept: "Accepting…", decline: "Declining…", propose: "Sending…" };
const RECENT_MS = 30 * 86_400_000;      // as the client's page: a proposal older than 30 days is no longer shown
function ensureRequests(route) {
  const teamId = store.teamId;
  if (reqs.team !== teamId) Object.assign(reqs, fresh());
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
    const before = requestsKey();
    const list = Array.isArray(got.requests) ? got.requests : [];
    // A client accepted a proposal on their link since the last look: the service moved the visit, so the visits are
    // read again first and the card, the count and the visit's new time are drawn together.
    const moved = Math.max(0, ...list.map((r) => (r && r.acceptedBy === "client" ? Number(r.clientAcceptedAt) || 0 : 0)));
    const clientAccepted = reqs.seen && moved > reqs.moved;
    reqs.moved = Math.max(reqs.moved, moved); reqs.seen = true;
    // (An answer on its way keeps its card until it lands.)
    const keep = [...reqs.pending.entries()].filter(([, r]) => reqs.sending.has(r.id));
    reqs.pending = pendingByVisit(list);
    for (const [k, r] of keep) reqs.pending.set(k, r);
    reqs.proposed = proposedByVisit(list);
    for (const id of [...reqs.failed.keys()]) if (![...reqs.pending.values()].some((r) => r.id === id)) reqs.failed.delete(id);
    if (clientAccepted) { try { await pull(); } catch { /* the next pull brings it */ } if (store.teamId === teamId) route.redraw(); return; }
    if (requestsKey() !== before) route.redraw();
  }, 0);
}
const requestsKey = () => JSON.stringify([[...reqs.pending.values()].map((r) => r.id + (r.tried || "")), [...reqs.proposed.values()].map((r) => r.id)]);
const newestFirst = (list) => [...list].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
const oneWindow = (w) => (["morning", "afternoon", "any"].includes(w) ? w : "any");
// The pending request for each visit (by its id, lower case): the newest, should there be two.
function pendingByVisit(list) {
  const out = new Map();
  for (const r of newestFirst(list)) {
    if (!r || r.status !== "pending" || r.actionable === false || typeof r.id !== "string" || typeof r.visitId !== "string" || !dayDate(r.day)) continue;
    const k = r.visitId.toLowerCase();
    const c = r.proposalConflict && dayDate(r.proposalConflict.day) ? r.proposalConflict : null;
    if (!out.has(k)) out.set(k, { ...r, window: oneWindow(r.window), note: String(r.note || "").trim(),
      tried: c ? whenLong(c.day, /^([01]\d|2[0-3]):[0-5]\d$/.test(c.time || "") ? c.time : "", oneWindow(c.window)) : "" });
  }
  return out;
}
// The proposal sent from here that the client hasn't confirmed yet, per visit: the visit's newest request, when it is
// "proposed", recent, and for a day not yet past. (Whether the visit is already at that time is decided when drawn.)
function proposedByVisit(list) {
  const out = new Map(), seen = new Set();
  for (const r of newestFirst(list)) {
    if (!r || typeof r.visitId !== "string") continue;
    const k = r.visitId.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const a = r.answer || {}, on = visit(r.visitId) || visit(r.visitId.toUpperCase()) || visit(k);
    if (r.status !== "proposed" || !dayDate(a.day) || a.day < jobToday(on ? on.data.jobID : "") || Date.now() - (Number(r.decidedAt) || 0) > RECENT_MS) continue;
    out.set(k, { ...r, answer: { ...a, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time || "") ? a.time : "", window: a.time ? "" : oneWindow(a.window), note: String(a.note || "").trim() } });
  }
  return out;
}
// (A canceled visit has one kind of request: the client asking for a NEW visit after it, follow-up item 1.)
const requestFor = (v) => { if (visitDone(v)) return null; const r = reqs.pending.get(String(v.id).toLowerCase()) || null; return visitCanceled(v) ? (r && r.newVisit ? r : null) : r; };
function proposalFor(v) {
  if (visitDone(v) || requestFor(v)) return null;
  const p = reqs.proposed.get(String(v.id).toLowerCase());
  if (!p || (visitCanceled(v) && !p.newVisit)) return null;
  if (visitCanceled(v)) return p;
  // The visit is already at the proposed time (the client said yes, and someone moved it): nothing is waiting.
  const a = p.answer, at = visitTime(v), win = visitWindow(v) || (at ? "" : "any");
  if (v.data.day === a.day && (a.time ? at === a.time : !at && win === (a.window || "any"))) return null;
  return p;
}
/// "Fri, Jan 8" (weekday, month and day: summaries always say the weekday).
const weekday = (day) => words(day, { weekday: "short", month: "short", day: "numeric" });
/// "Fri, Jan 8 · Afternoon (noon to 5 PM)", "Fri, Jan 8 · 10:00 AM" or "Fri, Jan 8 · Any time".
const whenLong = (day, time, window) => `${weekday(day)} · ${time ? clock(time) : WINDOW_LONG[window] || "Any time"}`;
/// The visit as it stands: "Sun, Jan 3 · Morning".
const currentLine = (v) => `${weekday(v.data.day)} · ${arrivalShort(v)}`;
const askedText = (r) => whenLong(r.day, "", r.window);
/// "Thu, Jan 7 · Afternoon": the client's own request, short (a button's words).
const askedShort = (r) => `${weekday(r.day)} · ${WINDOW_SHORT[r.window] || "Any time"}`;

// Under a visit with a pending request: the tinted card, "Reschedule requested", the time asked for and the client's note;
// for anyone who can change visits, the three decisions in view (they wrap on a narrow screen): Accept new time (the one
// filled button), Propose another time and Decline request. While an answer is on its way none of them can be pressed.
function requestCard(v, route) {
  const r = requestFor(v);
  if (!r) return awaitingCard(v);
  if (r.unavailable) return unavailableCard(v, r, route);
  const doing = reqs.sending.get(r.id), busy = !!doing || vui.busy === v.id, failed = doing ? null : reqs.failed.get(r.id);
  const card = h("div", { class: "visit-request", id: `visit-request-${v.id}`, role: "group", "aria-labelledby": `visit-request-title-${v.id}`, "aria-busy": busy ? "true" : null },
    icon("reschedule", "visit-request-icon"),
    h("div", { class: "visit-request-words" },
      h("h3", { class: "visit-request-title", id: `visit-request-title-${v.id}`, text: r.newVisit ? "New visit requested" : "Reschedule requested" }),
      h("p", { class: "visit-request-line", id: `visit-request-line-${v.id}`, text: askedText(r) }),
      r.newVisit && h("p", { class: "visit-request-hint", id: `visit-request-new-${v.id}`, text: "The client asked for a new visit after this one was canceled. Accept books a new visit for the same person; nothing is booked until you answer." }),
      r.note && h("p", { class: "visit-request-note", id: `visit-request-note-${v.id}`, text: `“${r.note}”` }),
      // The client pressed Accept on a time proposed from here, but the person had another visit by then: it is back to answer.
      // Accept new time is then about the time the client first asked for (the service accepts r.day and r.window), never
      // the proposed time that was taken: the button names it.
      r.tried && h("p", { class: "visit-request-hint", id: `visit-request-tried-${v.id}`, text: `The client tried to accept ${r.tried}, but that time is no longer free. The visit hasn't moved. Accept the time they first asked for, or propose another time.` })));
  if (!canChange()) return card;
  // An answer that didn't go: the three decisions are back, with what went wrong and the same answer to try again.
  // (When the time asked for is no longer possible, the way on is Propose another time, never the same answer again.)
  if (failed) add(card, h("p", { class: "error visit-request-problem", role: "alert", id: `visit-request-problem-${v.id}` }, icon("close"), h("span", { text: failed.told }),
    failed.plain ? null : failed.propose ? h("button", { class: "btn btn-text", type: "button", id: `visit-request-retry-${v.id}`, onclick: () => openPropose(v, r, route) }, "Propose another time")
      : h("button", { class: "btn btn-text", type: "button", id: `visit-request-retry-${v.id}`, onclick: () => decide(v, r, failed.action, {}, route) }, "Try again")));
  const label = (action, words) => (doing === action ? SENDING[action] : words);
  return add(card, h("div", { class: "visit-request-actions" },
    h("button", { class: "btn btn-filled", type: "button", id: `visit-request-accept-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => decide(v, r, "accept", {}, route) }, label("accept", r.newVisit ? `Book ${askedShort(r)}` : r.tried ? `Accept ${askedShort(r)}` : "Accept new time")),
    h("button", { class: "btn btn-text", type: "button", id: `visit-request-propose-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => openPropose(v, r, route) }, "Propose another time"),
    h("button", { class: "btn btn-text", type: "button", id: `visit-request-decline-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => decide(v, r, "decline", {}, route) }, label("decline", "Decline request"))));
}
// Final review P0-02, wireframe B: the time the client asked for is known to be no longer possible (the service says so:
// its day has passed in the job's zone). No Accept: the current confirmed visit, the time asked for with why it can't be
// had, and exactly one way on, Propose another time (the filled button), with Decline request beside it. The day shown is
// the service's own (r.unavailable.day, the request's day), so the card and any refusal name the same day.
export const UNAVAILABLE_LINE = "This time is no longer available. The current visit is still booked.";
export const UNAVAILABLE_LINE_NEW = "This time is no longer available. No visit is booked.";
export const UNAVAILABLE_NEXT = "Choose a new time or decline.";
function unavailableCard(v, r, route) {
  const doing = reqs.sending.get(r.id), busy = !!doing || vui.busy === v.id, failed = doing ? null : reqs.failed.get(r.id);
  const asked = `${weekday(r.unavailable.day || r.day)} · ${WINDOW_SHORT[r.window] || "Any time"}`;
  const card = h("div", { class: "visit-request visit-request-unavailable", id: `visit-request-${v.id}`, role: "group", "aria-labelledby": `visit-request-title-${v.id}`, "aria-busy": busy ? "true" : null },
    icon("reschedule", "visit-request-icon"),
    h("div", { class: "visit-request-words" },
      h("h3", { class: "visit-request-title", id: `visit-request-title-${v.id}`, text: r.newVisit ? "New visit requested" : "Reschedule requested" }),
      !r.newVisit && h("div", { class: "visit-request-part visit-request-confirmed", id: `visit-request-current-${v.id}` },
        h("p", { class: "visit-request-overline", text: "Current confirmed visit" }), h("p", { class: "visit-request-when", text: `${weekday(v.data.day)} · ${arrivalShort(v)}` })),
      h("div", { class: "visit-request-part visit-request-asked", id: `visit-request-asked-${v.id}` },
        h("p", { class: "visit-request-overline", text: "Client requested" }), h("p", { class: "visit-request-when", id: `visit-request-line-${v.id}`, text: asked }),
        h("p", { class: "visit-request-hint", id: `visit-request-gone-${v.id}`, text: r.newVisit ? UNAVAILABLE_LINE_NEW : UNAVAILABLE_LINE }),
        h("p", { class: "visit-request-hint", id: `visit-request-next-${v.id}`, text: UNAVAILABLE_NEXT })),
      r.note && h("p", { class: "visit-request-note", id: `visit-request-note-${v.id}`, text: `“${r.note}”` })));
  if (!canChange()) return card;
  if (failed && !failed.propose) add(card, h("p", { class: "error visit-request-problem", role: "alert", id: `visit-request-problem-${v.id}` }, icon("close"), h("span", { text: failed.told })));
  return add(card, h("div", { class: "visit-request-actions visit-request-stack" },
    h("button", { class: "btn btn-filled", type: "button", id: `visit-request-propose-${v.id}`, disabled: busy, "aria-describedby": `visit-request-gone-${v.id}`, onclick: () => openPropose(v, r, route) }, "Propose another time"),
    h("button", { class: "btn btn-outline", type: "button", id: `visit-request-decline-${v.id}`, disabled: busy, "aria-describedby": `visit-request-line-${v.id}`,
      onclick: () => decide(v, r, "decline", {}, route) }, doing === "decline" ? SENDING.decline : "Decline request")));
}
// After Propose another time: the same card, saying what was sent and that the current visit stays until the client
// agrees. Nothing to press: the client accepts on their link, the service moves the visit, and this goes.
export const AWAITING = "The current visit stays scheduled until the client accepts. It will then update automatically.";
export const AWAITING_NEW = "No visit is booked until the client accepts. It will then be booked automatically.";
function awaitingCard(v) {
  const p = proposalFor(v);
  if (!p) return null;
  return h("div", { class: "visit-request visit-awaiting", id: `visit-awaiting-${v.id}`, role: "group", "aria-labelledby": `visit-awaiting-title-${v.id}` },
    icon("waiting", "visit-request-icon"),
    h("div", { class: "visit-request-words" },
      h("h3", { class: "visit-request-title", id: `visit-awaiting-title-${v.id}`, text: "Awaiting client confirmation" }),
      h("p", { class: "visit-request-line", id: `visit-awaiting-line-${v.id}`, text: `Proposed: ${whenLong(p.answer.day, p.answer.time, p.answer.window)}` }),
      p.answer.note && h("p", { class: "visit-request-note", id: `visit-awaiting-note-${v.id}`, text: `Your note: “${p.answer.note}”` }),
      h("p", { class: "visit-request-hint", id: `visit-awaiting-hint-${v.id}`, text: p.newVisit ? AWAITING_NEW : AWAITING })));
}

// Sends an answer. Returns "" when it went, "failed" when signed out, or the words saying why not. Those words are shown
// as a notice, except in the Propose dialog while the request is still there (the dialog says them itself).
async function decide(v, r, action, extra, route, inDialog = false) {
  if (reqs.sending.has(r.id)) return "failed";
  const teamId = store.teamId, key = String(r.visitId).toLowerCase();
  reqs.sending.set(r.id, action); reqs.failed.delete(r.id); route.redraw(document.activeElement && document.activeElement.id);
  let told = "", got = null, proposeNext = false, changedNow = false;
  lastAnswer = "";
  try {
    // (Accept is checked against the visit as this card drew it, final review P0-02: a visit changed since is refused.)
    const seq = action === "accept" && !r.newVisit && Number.isInteger(v.seq) ? { visitSeq: v.seq } : {};
    got = await api.answerRequest(teamId, r.id, { action, ...seq, ...extra });
    // Accepted: the service moved the visit. It is read here before the card goes, so the visit's new time, the card
    // and the Needs response count all change in one drawing.
    if (action === "accept" && store.teamId === teamId) { try { await pull(); } catch { /* the next pull brings it */ } }
    reqs.pending.delete(key);
    // A proposal shows as awaiting the client at once (the service keeps it as "proposed").
    if (action === "propose" && got && got.request && got.request.status === "proposed") {
      const more = proposedByVisit([got.request]);
      if (more.has(key)) reqs.proposed.set(key, more.get(key));
    } else reqs.proposed.delete(key);
  } catch (e) {
    if (e && e.kind === "signedout") { reqs.sending.delete(r.id); route.problem(e); return "failed"; }
    // Already answered (on a phone, say), or its visit was removed or canceled: it leaves the list, which is read again.
    if (e && ["already_decided", "visit_gone", "unknown_request"].includes(e.code)) { reqs.pending.delete(key); reqs.at = 0; told = e.code === "already_decided" ? REQ_WORDS.already : e.message; }
    else told = e && e.kind === "offline" ? REQ_WORDS.offline : (e && e.message) || REQ_WORDS.offline;
    if (e && e.data && e.data.proposeInstead) proposeNext = true;
    lastAnswer = (e && e.code) || "";
    // The visit changed while this was answered (a phone moved it, say): the visit as stored and the request (still open)
    // come back; the card is drawn again from them, with the current visit as it now stands. The time asked for no longer
    // possible: the request comes back marked unavailable, and the card becomes wireframe B (the same day as the refusal).
    if (e && e.data && e.data.visit && e.data.visit.data) putRecord({ ...e.data.visit, updatedAt: Date.now(), deleted: false });
    if (e && e.data && e.data.request && e.data.request.status === "pending") {
      const fresh = pendingByVisit([{ ...e.data.request, actionable: true }]);
      if (fresh.has(key)) reqs.pending.set(key, fresh.get(key));
      if (e.code === "visit_changed") { changedNow = true; try { await pull(); } catch { /* the next pull brings it */ } }
    }
  }
  reqs.at = 0;      // the list is read again after every answer, so the count and the cards are the service's own
  reqs.sending.delete(r.id);
  if (store.teamId !== teamId) return told || "failed";
  const change = document.getElementById(`visit-change-${v.id}`) ? `visit-change-${v.id}` : "";
  if (told) {
    // Still there to answer: the card says what went wrong and offers the same answer again (the Propose dialog says it
    // itself, and its Send to client button is the retry).
    if (requestFor(v) && action !== "propose") reqs.failed.set(r.id, { action, told, propose: proposeNext || !!(requestFor(v) || {}).unavailable, plain: changedNow });
    if (!inDialog || !requestFor(v)) { notice(told); announce(told); }
    const f = reqs.failed.get(r.id), now = requestFor(v);
    route.redraw(now && now.unavailable ? `visit-request-propose-${v.id}` : f && !f.plain ? `visit-request-retry-${v.id}` : now ? `visit-request-accept-${v.id}` : change);
    ensureRequests(route);
    return told;
  }
  const said = [action === "accept" && r.newVisit ? "New visit booked." : REQ_WORDS[action], toldWords(got), got && got.warning && got.warning.message].filter(Boolean).join(" ");
  notice(said); announce(said);
  route.redraw(change);
  ensureRequests(route);
  return "";
}

// ---------------------------------------------------------------- The office's exception queues (final review polish)
// Each shows its first three, then "See all (N)", which shows the rest in place. The count is in the heading only (no
// subtitle repeating it). Each item opens its visit on the job's page, brought into view and focused (vui.jump).
const QUEUE_FIRST = 3, queueOpen = new Set();
function queueItems(id, list, draw, route) {
  const all = queueOpen.has(id) || list.length <= QUEUE_FIRST;
  return [h("div", { class: "items items-card", id: `${id}-items` }, (all ? list : list.slice(0, QUEUE_FIRST)).map(draw)),
    !all && h("button", { class: "btn btn-text queue-more", type: "button", id: `${id}-more`, onclick: () => { queueOpen.add(id); route.redraw(`${id}-items`); } }, `See all (${list.length})`)];
}
// ---------------------------------------------------------------- "Needs response" on Today and the Visits page
// Every visit with a client's request still waiting, oldest request first, each a link to the visit on its job's page
// (where the three decisions are). Canceled and done visits never count. Nothing waiting: nothing shown.
export function needsResponse(route, where) {
  ensureRequests(route);
  if (!store.loaded) return null;
  // (Canceled visits too: a client may ask for a new visit after one, follow-up item 1.)
  const waiting = everyVisit().map((v) => [v, requestFor(v)]).filter(([, r]) => r).sort(([, a], [, b]) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  if (!waiting.length) return null;
  const id = `${where}-needs-response`, n = waiting.length;
  return h("section", { class: "block needs-response", id, "aria-labelledby": `${id}-h` },
    h("h2", { id: `${id}-h` }, "Needs response ", h("span", { class: "muted", id: `${id}-count`, text: `(${n})` })),
    ...queueItems(id, waiting, ([v, r]) => {
      const j = job(v.data.jobID);
      return h("a", { class: "item needs-response-item", id: `${where}-nr-${v.id}`, href: `#/${where === "today" ? "today" : "jobs"}/job/${v.data.jobID}`, onclick: () => { vui.jump = v.id; } },
        h("span", { class: "needs-response-top" }, icon("reschedule"), h("span", { class: "item-title", text: jobName(j) })),
        h("span", { class: "item-sub", text: `${who(v.data)} · ${visitCanceled(v) ? "Canceled visit" : "Current visit"}: ${currentLine(v)}` }),
        h("span", { class: "item-sub needs-response-asked", text: r.newVisit ? `Asked for a new visit: ${askedText(r)}` : `Asked for ${askedText(r)}` }));
    }, route));
}

// ---------------------------------------------------------------- "Client not notified" (owner's follow-up, item 4)
// A visit whose change the client couldn't be emailed about carries clientNotice (the service's field, synced to every
// app) until an email about it goes or someone marks it as told. Said on the visit, with Share link, Copy link and Mark as
// told; once marked, who marked it and when, as a manual confirmation (never as an email).
const everyVisit = () => allJobs().flatMap((j) => visitsOf(j.id));
const CHANGE_WORDS = { moved: "The visit was moved.", canceled: "The visit was canceled.", accepted: "The client's new time was accepted.", proposed: "Another time was proposed.",
  declined: "The client's request was declined.", new_visit: "A new visit was booked." };
const REASON_WORDS = { no_email: "No email on file for this client.", failed: "The email to the client didn't go." };
const untold = (v) => { const n = v.data.clientNotice; return n && typeof n === "object" && n.state === "not_notified" ? n : null; };
// In the job's time zone, naming the zone when it isn't this computer's ("Jan 2, 3:05 PM EST").
const whenShort = (ms, tz = browserZone()) => new Date(Number(ms)).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz,
  ...(tz !== browserZone() ? { timeZoneName: "short" } : {}) });
// How it was told (final review P1-07), said in the line: "(phone call)". Older marks, and "Other", say "(manual)".
export const TOLD_HOW = [["phone_call", "Phone call", "phone call"], ["text", "Text message", "text message"], ["in_person", "In person", "in person"], ["shared_link", "Shared the link myself", "shared the link"], ["other", "Other", "manual"]];
const howWords = (m) => (TOLD_HOW.find((x) => x[0] === m) || TOLD_HOW[4])[2];
export const toldLine = (n, tz) => `Marked as told by ${n.resolvedByName || "someone on your team"}, ${whenShort(n.resolvedAt, tz)} (${howWords(n.resolvedMethod)})`;
// Viewers are told who acts, never asked to mark it (final review P1-07).
export const OFFICE_CONTACTS = "The office needs to contact the client.";
const UNDO_MS = 2 * 60_000;
const tellBusy = new Set(), tellErr = new Map();
function shareLink(v, route) {
  const jid = v.data.jobID;
  if (location.hash.startsWith(`#/jobs/job/${jid}`) || location.hash.startsWith(`#/today/job/${jid}`)) {
    const card = document.getElementById("client-link");
    if (card) { card.scrollIntoView({ block: "start" }); card.focus({ preventScroll: true }); return; }
  }
  vui.share = jid; location.hash = `#/jobs/job/${jid}`;
}
async function copyLink(v) {
  const s = shareFor(v.data.jobID);
  if (!s || !s.url) return;
  try { await navigator.clipboard.writeText(s.url); const w = "Link copied. Send it to the client, then mark as told."; notice(w); announce(w); }
  catch { notice("Couldn't copy the link. Open Share with client on the job's page to copy it."); }
}
// Mark as told asks first how they told the client (a Material 3 dialog: the ways as radio buttons, Cancel and Mark as
// told). It is saved as their own confirmation with the method, who, when and the visit's revision, never as an email.
function openTold(v, route) {
  if (tellBusy.has(v.id)) return;
  document.getElementById("told-ask")?.close();
  const n = untold(v);
  if (!n) return;
  let how = "phone_call";
  const back = h("button", { class: "btn btn-text", type: "button", id: "told-ask-back" }, "Cancel");
  const go = h("button", { class: "btn btn-text", type: "button", id: "told-ask-yes" }, "Mark as told");
  const dlg = h("dialog", { class: "ask told-ask", id: "told-ask", "aria-modal": "true", "aria-labelledby": "told-ask-t", "aria-describedby": "told-ask-m" },
    h("h2", { id: "told-ask-t", text: "Mark as told?" }),
    h("p", { id: "told-ask-m", text: "This records that you told the client yourself. It isn't an email." }),
    h("fieldset", { class: "choices", id: "told-how" }, h("legend", { text: "How did you tell them?" }),
      TOLD_HOW.map(([k, label]) => h("label", { class: "choice" }, h("input", { type: "radio", name: "told-how", value: k, id: `told-how-${k}`, checked: k === how, onchange: () => { how = k; } }), h("span", { text: label })))),
    h("div", { class: "actions" }, back, go));
  back.addEventListener("click", () => dlg.close());
  go.addEventListener("click", () => { dlg.close(); markTold(v, route, how, n.id || ""); });
  dlg.addEventListener("close", () => { dlg.remove(); document.getElementById(`visit-told-btn-${v.id}`)?.focus(); });
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector("input[name=told-how]:checked")?.focus();
}
async function markTold(v, route, method, noticeId) {
  if (tellBusy.has(v.id)) return;
  tellBusy.add(v.id); tellErr.delete(v.id); route.redraw(`visit-told-btn-${v.id}`);
  let words = "", focus = `visit-told-undo-${v.id}`;
  try {
    const got = await api.clientTold(store.teamId, v.id, { method, ...(noticeId ? { noticeId } : {}) });
    if (got && got.visit) putRecord({ ...got.visit, updatedAt: Date.now(), deleted: false });
    words = "Marked as told. Saved as your own confirmation, not an email.";
    // (Undo is offered on the line for two minutes: drawn again when that time is up.)
    if (got && got.undoUntil) setTimeout(() => route.redraw(), Math.max(0, got.undoUntil - Date.now()) + 500);
  } catch (e) {
    if (e && e.kind === "signedout") { tellBusy.delete(v.id); return route.problem(e); }
    // Actionable problems stay on the visit, in context (not a passing toast).
    const why = e && e.kind === "offline" ? "Couldn't save that. Check your internet connection and try again." : (e && e.message) || "That wasn't saved. Try again.";
    if (e && e.data && e.data.visit) putRecord({ ...e.data.visit, updatedAt: Date.now(), deleted: false });
    if (e && e.code === "nothing_to_mark") { try { await pull(); } catch { /* the next pull brings it */ } }
    tellErr.set(v.id, why); words = ""; focus = `visit-told-btn-${v.id}`; announce(why);
  }
  tellBusy.delete(v.id);
  if (words) { notice(words); announce(words); }
  route.redraw(document.getElementById(focus) ? focus : `visit-${v.id}`);
}
async function undoTold(v, route) {
  const n = v.data.clientNotice;
  if (tellBusy.has(v.id) || !n) return;
  tellBusy.add(v.id); route.redraw(`visit-told-undo-${v.id}`);
  let words = "";
  try {
    const got = await api.undoClientTold(store.teamId, v.id, n.id ? { noticeId: n.id } : {});
    if (got && got.visit) putRecord({ ...got.visit, updatedAt: Date.now(), deleted: false });
    words = "Undone. The client still needs to be told.";
  } catch (e) {
    if (e && e.kind === "signedout") { tellBusy.delete(v.id); return route.problem(e); }
    if (e && e.data && e.data.visit) putRecord({ ...e.data.visit, updatedAt: Date.now(), deleted: false });
    words = e && e.kind === "offline" ? "Couldn't undo that. Check your internet connection and try again." : (e && e.message) || "That wasn't undone.";
  }
  tellBusy.delete(v.id);
  notice(words); announce(words);
  route.redraw(document.getElementById(`visit-told-btn-${v.id}`) ? `visit-told-btn-${v.id}` : `visit-${v.id}`);
}
function noticeBox(v, route) {
  const n = v.data.clientNotice;
  if (!n || typeof n !== "object") return null;
  if (n.state === "told" && n.resolvedAt) {
    // Undo (final review P1-07): for the person who marked it, for two minutes.
    const mine = store.user && n.resolvedByID === store.user.id && Date.now() - Number(n.resolvedAt) < UNDO_MS && canChange();
    return h("p", { class: "visit-told", id: `visit-told-${v.id}` }, icon("person"), h("span", { id: `visit-told-line-${v.id}`, text: toldLine(n, zoneFor(v.data.jobID)) }),
      mine && h("button", { class: "btn btn-text", type: "button", id: `visit-told-undo-${v.id}`, disabled: tellBusy.has(v.id), "aria-describedby": `visit-told-line-${v.id}`, onclick: () => undoTold(v, route) }, "Undo"));
  }
  if (n.state !== "not_notified") return null;
  const s = shareFor(v.data.jobID), busy = tellBusy.has(v.id), line = `visit-notice-line-${v.id}`, problem = tellErr.get(v.id);
  return h("div", { class: "visit-notice", id: `visit-notice-${v.id}`, role: "group", "aria-labelledby": `visit-notice-title-${v.id}` },
    icon("warn", "visit-notice-icon"),
    h("div", { class: "visit-notice-words" },
      h("h3", { class: "visit-notice-title", id: `visit-notice-title-${v.id}`, text: "Client not notified" }),
      h("p", { class: "visit-notice-line", id: line, text: `${CHANGE_WORDS[n.change] || "The visit changed."} ${REASON_WORDS[n.reason] || REASON_WORDS.failed} ${canChange() ? "Tell them another way, then mark it as told." : OFFICE_CONTACTS}` }),
      problem && canChange() && h("p", { class: "error visit-notice-problem", role: "alert", id: `visit-notice-problem-${v.id}` }, icon("close"), h("span", { text: problem }))),
    canChange() && h("div", { class: "visit-notice-actions" },
      h("button", { class: "btn btn-outline", type: "button", id: `visit-share-${v.id}`, "aria-describedby": line, onclick: () => shareLink(v, route) }, icon("link"), "Share link"),
      s && s.url && h("button", { class: "btn btn-text", type: "button", id: `visit-copy-${v.id}`, "aria-describedby": line, onclick: () => copyLink(v) }, "Copy link"),
      h("button", { class: "btn btn-text", type: "button", id: `visit-told-btn-${v.id}`, disabled: busy, "aria-describedby": line, onclick: () => openTold(v, route) }, busy ? "Saving…" : "Mark as told")));
}
// On Today and the Visits page: every visit today or later whose client wasn't told, each a link to it on its job's page.
export function notNotifiedQueue(route, where) {
  if (!store.loaded) return null;
  const list = everyVisit().filter((v) => untold(v) && String(v.data.day) >= jobToday(v.data.jobID)).sort((a, b) => (a.data.day < b.data.day ? -1 : a.data.day > b.data.day ? 1 : 0));
  if (!list.length) return null;
  const id = `${where}-not-notified`, n = list.length;
  return h("section", { class: "block needs-response not-notified", id, "aria-labelledby": `${id}-h` },
    h("h2", { id: `${id}-h` }, "Client not notified ", h("span", { class: "muted", id: `${id}-count`, text: `(${n})` })),
    ...queueItems(id, list, (v) => {
      const j = job(v.data.jobID), x = untold(v);
      return h("a", { class: "item needs-response-item", id: `${where}-nn-${v.id}`, href: `#/${where === "today" ? "today" : "jobs"}/job/${v.data.jobID}`, onclick: () => { vui.jump = v.id; } },
        h("span", { class: "needs-response-top" }, icon("warn"), h("span", { class: "item-title", text: jobName(j) })),
        h("span", { class: "item-sub", text: `${who(v.data)} · ${visitCanceled(v) ? "Canceled visit" : "Visit"}: ${currentLine(v)}` }),
        h("span", { class: "item-sub needs-response-asked", text: `${CHANGE_WORDS[x.change] || "The visit changed."} ${REASON_WORDS[x.reason] || REASON_WORDS.failed}` }));
    }, route));
}
// Work assigned to someone who has left the company (follow-up item 7): every open visit of theirs, not only on its job.
export function departedQueue(route, where) {
  if (!store.loaded || !team()) return null;
  const members = new Set((team().members || []).map((m) => m.id));
  if (!members.size) return null;
  const list = allVisits().filter((v) => !visitDone(v) && v.data.assigneeID && !members.has(v.data.assigneeID));
  if (!list.length) return null;
  const id = `${where}-departed`, n = list.length;
  return h("section", { class: "block needs-response departed", id, "aria-labelledby": `${id}-h` },
    h("h2", { id: `${id}-h` }, "Assigned to someone who has left ", h("span", { class: "muted", id: `${id}-count`, text: `(${n})` })),
    ...queueItems(id, list, (v) => {
      const j = job(v.data.jobID);
      return h("a", { class: "item needs-response-item", id: `${where}-gone-${v.id}`, href: `#/${where === "today" ? "today" : "jobs"}/job/${v.data.jobID}`, onclick: () => { vui.jump = v.id; } },
        h("span", { class: "needs-response-top" }, icon("person"), h("span", { class: "item-title", text: jobName(j) })),
        h("span", { class: "item-sub", text: `${who(v.data)} · ${currentLine(v)}` }));
    }, route));
}

// Propose another time: the current visit and the time asked for, a proposed date (from today), an arrival and an
// optional note to the client. The header (title, Close) and the footer (Send to client, Cancel) stay in view; the rest
// scrolls. The visit stays as it is until the client agrees.
function openPropose(v, r, route) {
  if (document.getElementById("propose-sheet")) return;
  const today = jobToday(v.data.jobID), opener = `visit-request-propose-${v.id}`;
  const start = r.day > today ? r.day : today;
  const err = h("p", { class: "error", role: "alert", id: "propose-problem", hidden: true });
  const say = (text) => { err.hidden = !text; err.textContent = ""; if (text) add(err, icon("close"), text); };
  const dayErr = h("p", { class: "error field-error", role: "alert", id: "propose-day-problem", hidden: true });
  const timeErr = h("p", { class: "error field-error", role: "alert", id: "propose-time-problem", hidden: true });
  const sayAt = (el, text, field) => { el.hidden = !text; el.textContent = ""; if (text) add(el, icon("close"), h("span", { text })); if (field) { if (text) field.setAttribute("aria-invalid", "true"); else field.removeAttribute("aria-invalid"); } };
  const dayField = h("input", { class: "field", id: "propose-day", type: "date", required: true, min: today, value: start, "aria-describedby": "propose-day-problem" });
  // The proposed time against the assigned person's other visits: the same exact time can't be sent; less than an hour
  // from one is said here first, and can still be sent.
  const overlap = overlapNote("propose-overlap");
  const paintClash = () => { say(""); sayAt(dayErr, "", dayField); sayAt(timeErr, "", arrival.timeField); overlap.show(clashOf(v.id, v.data.assigneeID, dayField.value, arrival.exact())); };
  dayField.addEventListener("input", paintClash); dayField.addEventListener("change", paintClash);
  const arrival = arrivalPicker("propose", { time: "", window: r.window === "any" ? "" : r.window }, paintClash);
  const note = h("textarea", { class: "field", id: "propose-note", rows: "3", maxlength: "500" });
  const submit = h("button", { class: "btn btn-filled", type: "submit", id: "propose-send" }, "Send to client");
  let working = false;
  const form = h("form", { class: "sheet-form", novalidate: true, id: "propose-form", "aria-describedby": "propose-foot-note", onsubmit: async (ev) => {
    ev.preventDefault();
    if (working) return;
    const day = dayField.value;
    if (!dayDate(day)) { say("Choose the proposed date."); return dayField.focus(); }
    if (day < today) { sayAt(dayErr, "Choose a day from today on.", dayField); return dayField.focus(); }
    const a = arrival.read();
    if (a.problem) { say(a.problem); return arrival.timeField.focus(); }
    const hit = clashOf(v.id, v.data.assigneeID, day, a.time);
    if (hit && hit.kind === "clash") { sayAt(timeErr, CLASH(hit), arrival.timeField); return arrival.timeField.focus(); }
    if (hit && hit.kind === "overlap") {
      working = true; const yes = await confirmOverlap(hit, "Send anyway"); working = false;
      if (!yes) return submit.focus();
    }
    const extra = { day, ...(a.time ? { time: a.time } : { window: a.window || "any" }) };
    const words = note.value.trim().slice(0, 500);
    if (words) extra.note = words;
    working = true; submit.disabled = true; submit.textContent = "Sending…"; say("");
    const told = await decide(v, r, "propose", extra, route, true);
    working = false; submit.disabled = false; submit.textContent = "Send to client";
    if (told === "failed") return;
    if (!told || !requestFor(v)) return d.close();      // sent; or already answered, and the notice says so
    if (lastAnswer === "visit_clash") { sayAt(timeErr, told, arrival.timeField); return arrival.timeField.focus(); }
    if (lastAnswer === "day_past") { sayAt(dayErr, told, dayField); return dayField.focus(); }
    say(told);
  } },
    h("div", { class: "sheet-scroll" },
      h("dl", { class: "propose-summary" },
        h("div", {}, h("dt", { text: "Current visit" }), h("dd", { id: "propose-current", text: currentLine(v) })),
        h("div", {}, h("dt", { text: "Client asked for" }), h("dd", { id: "propose-asked", text: askedText(r) }))),
      h("div", { class: "search" }, h("label", { for: "propose-day", text: "Proposed date" }), dayField, dayErr),
      arrival.el, timeErr, overlap.el,
      h("div", { class: "search" }, h("label", { for: "propose-note", text: "Note to the client (optional)" }), note)),
    h("div", { class: "sheet-foot" },
      err,
      h("p", { class: "style-note", id: "propose-foot-note", text: `${AWAITING} We'll email the client your proposal.` }),
      h("div", { class: "actions" }, submit, h("button", { class: "btn btn-outline", type: "button", id: "propose-cancel", onclick: () => { if (!working) d.close(); } }, "Cancel"))));
  const d = h("dialog", { class: "sheet sheet-pinned", id: "propose-sheet", "aria-labelledby": "propose-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "propose-title", text: "Propose another time" }),
      h("button", { class: "icon-btn", type: "button", id: "propose-close", "aria-label": "Close", title: "Close", onclick: () => { if (!working) d.close(); } }, icon("close"))),
    form);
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
  const t = team(), today = jobToday(), can = canChange(), onToday = vui.mode === "today";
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

  add(box, needsResponse(route, "visits"), notNotifiedQueue(route, "visits"), departedQueue(route, "visits"));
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
  // Opened by "Share link" on a visit elsewhere: the client link card is brought into view once.
  if (vui.share === j.id) { vui.share = ""; setTimeout(() => { const c = document.getElementById("client-link"); if (c) { c.scrollIntoView({ block: "start" }); c.focus({ preventScroll: true }); } }, 60); }
  // Opened from "Needs response": that visit is brought into view once, its first decision in focus.
  if (vui.jump && visits.some((v) => v.id === vui.jump)) {
    const id = vui.jump; vui.jump = "";
    setTimeout(() => { const el = document.getElementById(`visit-${id}`); if (!el) return; el.scrollIntoView({ block: "center" }); (document.getElementById(`visit-request-accept-${id}`) || document.getElementById(`visit-request-propose-${id}`) || document.getElementById(`visit-told-btn-${id}`) || el.querySelector("button, a"))?.focus({ preventScroll: true }); }, 60);
  }
  return h("section", { class: "block", id: "job-visits", "aria-labelledby": "job-visits-h" },
    h("div", { class: "block-head" }, h("h2", { id: "job-visits-h" }, "Visits ", h("span", { class: "muted", text: `(${visits.length})` })),
      can && h("button", { class: "btn btn-outline", type: "button", id: "job-visit-assign", onclick: () => openForm({ jobId: j.id, route, opener: "job-visit-assign" }) }, "Assign a visit")),
    visits.length ? list(visits, route, true) : h("p", { class: "muted", id: "job-visits-none", text: "Nobody is assigned to this job yet." }));
}

// ---------------------------------------------------------------- On Today: one line, only when there are visits today
export function todayLine() {
  const visits = allVisits().filter((v) => v.data.day === jobToday(v.data.jobID));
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
  const base = was ? was.seq || 0 : 0, old = was ? was.data : null;
  // Today in the job's time zone (a job chosen in the form: its zone from then on).
  let today = jobToday(old ? old.jobID : jobId);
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
  // Changing a visit never moves it to a day in the past (owner's review, 31 Dec 2026); a visit already on a past day can
  // still be changed otherwise. (Assign a visit still takes an earlier day, to record a visit already made.)
  const earliest = !old ? "" : dayDate(old.day) && old.day < today ? old.day : today;
  const chosen = new Set(options.filter((o) => stored.some((r) => sameReport(o.write, r))).map((o) => o.write));

  let paintClash = () => {};      // (set once the arrival choice is made, below)
  const err = h("p", { class: "error", role: "alert", id: "visit-problem", hidden: true });
  const say = (text) => { err.hidden = !text; err.textContent = ""; if (text) add(err, icon("close"), text); };
  // Final review P1-06: a refused past day is said at Which day, and a clash at Arrival, each under its own field and kept
  // until that field changes; the rest of the form stays as typed.
  const dayErr = h("p", { class: "error field-error", role: "alert", id: "visit-day-problem", hidden: true });
  const timeErr = h("p", { class: "error field-error", role: "alert", id: "visit-time-problem", hidden: true });
  const sayAt = (el, text, field) => { el.hidden = !text; el.textContent = ""; if (text) add(el, icon("close"), h("span", { text })); if (field) { if (text) field.setAttribute("aria-invalid", "true"); else field.removeAttribute("aria-invalid"); } };
  const jobField = !fixedJob && h("select", { class: "field", id: "visit-job", required: true },
    h("option", { value: "", text: "Choose a job" }), jobs.map((j) => h("option", { value: j.id, text: [jobName(j), j.data.address].filter(Boolean).join(" · ") })));
  const dateField = h("input", { class: "field", id: "visit-day", type: "date", required: true, "aria-describedby": "visit-day-problem", min: earliest || null, value: day, onchange: (ev) => { if (dayDate(ev.target.value)) { day = ev.target.value; paintDay(); } }, oninput: (ev) => { if (dayDate(ev.target.value)) { day = ev.target.value; paintDay(); } } });
  const quick = [["today", "Today", () => today], ["tomorrow", "Tomorrow", () => addDays(today, 1)], ["other", "Another day", null]].map(([key, label, pick]) =>
    h("button", { class: "seg", type: "button", id: `visit-day-${key}`, onclick: () => { if (pick) { day = pick(); dateField.value = day; paintDay(); } else { dateField.focus(); try { dateField.showPicker(); } catch { /* the field is in focus; typing a date works */ } } } }, icon("check", "seg-check"), label));
  function paintDay() {
    sayAt(dayErr, "", dateField);
    paintClash();
    const which = day === today ? 0 : day === addDays(today, 1) ? 1 : 2;
    quick.forEach((b, i) => { b.classList.toggle("is-on", i === which); b.setAttribute("aria-pressed", i === which ? "true" : "false"); });
  }
  paintDay();
  // Arrival (Phase 4): an exact time (the browser's own time field), Morning, Afternoon or Any time (the default).
  const oldTime = old ? visitTime(was) : "", oldWindow = old ? visitWindow(was) : "";
  // One person, one exact time: checked for a new visit, and for one whose person, day or time is being changed (a visit
  // that already clashes keeps its other edits). The overlap warning shows as soon as the choice is made.
  const overlap = overlapNote("visit-overlap");
  const hitNow = (at) => (!old || person !== old.assigneeID || dateField.value !== old.day || at !== oldTime ? clashOf(visitId, person, dateField.value, at) : null);
  const arrival = arrivalPicker("visit", { time: oldTime, window: oldWindow }, () => paintClash());
  paintClash = () => { say(""); sayAt(timeErr, "", arrival.timeField); overlap.show(hitNow(arrival.exact())); };
  // "Send confirmation to the client" (journeys review, B3): offered while the job has no client link, or one with no
  // email on file (otherwise "Visit confirmed" goes by itself). It takes the email, makes the link if needed and sends the
  // existing "Visit confirmed" email once the visit is saved.
  const confirmSend = h("input", { type: "checkbox", id: "visit-confirm-send" });
  const confirmEmail = h("input", { class: "field", id: "visit-confirm-email", type: "email", autocomplete: "off", inputmode: "email", maxlength: "200", placeholder: "name@example.com" });
  const emailRow = h("div", { class: "search", id: "visit-confirm-email-row", hidden: true }, h("label", { for: "visit-confirm-email", text: "Client's email" }), confirmEmail);
  const confirmBox = h("fieldset", { class: "choices", id: "visit-confirm", hidden: true }, h("legend", { text: "Client confirmation" }),
    h("label", { class: "choice" }, confirmSend, h("span", { text: "Send confirmation to the client" })), emailRow,
    h("p", { class: "style-note", id: "visit-confirm-note", text: "They get the Visit confirmed email, with a link to follow this job. No email on file for this client yet." }));
  confirmSend.addEventListener("change", () => { emailRow.hidden = !confirmSend.checked; if (confirmSend.checked) confirmEmail.focus(); });
  const jobNow = () => (fixedJob ? fixedJob.id : jobField ? jobField.value : "");
  const paintConfirm = () => { const jid = jobNow(); confirmBox.hidden = !(canChange() && jid && store.shares !== null && !clientHasEmail(jid)); };
  if (jobField) jobField.addEventListener("change", () => { paintConfirm(); const was = today; today = jobToday(jobField.value); if (today !== was) paintDay(); });
  if (store.shares === null) loadShares().then(paintConfirm).catch(() => {}); else paintConfirm();
  const confirming = () => !confirmBox.hidden && confirmSend.checked;
  const note = h("textarea", { class: "field", id: "visit-note", rows: "3", maxlength: String(NOTE_MAX), placeholder: "e.g. Check the chimney flashing", "aria-describedby": "visit-note-hint" });
  note.value = old ? String(old.note || "").slice(0, NOTE_MAX) : "";
  const submit = h("button", { class: "btn btn-filled", type: "submit", id: "visit-save" }, old ? "Save changes" : "Assign");

  const form = h("form", { class: "sheet-form", novalidate: true, id: "visit-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (working) return;
    const j = fixedJob || job(jobField.value), p = people.find((x) => x.id === person);
    if (!j) { say("Choose the job to visit."); return jobField.focus(); }
    if (!p) { say("Choose who is going."); return form.querySelector("input[name=visit-who]")?.focus(); }
    if (!dayDate(dateField.value)) { say("Choose the day."); return dateField.focus(); }
    if (old && dateField.value < today && dateField.value !== old.day) { sayAt(dayErr, "Choose today or a later day.", dateField); return dateField.focus(); }
    const a = arrival.read();
    if (a.problem) { say(a.problem); return arrival.timeField.focus(); }
    const at = a.time, win = a.window;
    const hit = hitNow(at);
    if (hit && hit.kind === "clash") { sayAt(timeErr, CLASH(hit), arrival.timeField); return arrival.timeField.focus(); }
    const clientEmail = confirming() ? confirmEmail.value.trim().toLowerCase() : "";
    if (confirming() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) { say("Enter the client's email, like name@example.com."); return confirmEmail.focus(); }
    if (hit && hit.kind === "overlap") {
      working = true; const yes = await confirmOverlap(hit, "Save anyway"); working = false;
      if (!yes) return submit.focus();
    }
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
      if (!Object.keys(fields).length && !clientEmail) return d.close();
      mine = Object.keys(fields).length ? { fields } : null;
    } else {
      id = crypto.randomUUID().toUpperCase();
      mine = { whole: { jobID: j.id, assigneeID: p.id, assigneeName: p.name, day, templates: reports, note: words, createdBy: personName(me) || store.user?.name || "", ...(me ? { createdByID: me } : {}), createdAt: Date.now(), doneAt: null, ...(at ? { time: at } : {}), ...(win ? { window: win } : {}) } };
    }
    working = true; submit.disabled = true; submit.setAttribute("aria-busy", "true"); say("");
    const said = old ? "The visit was changed." : `Visit assigned to ${p.name} for ${dayLabel(day, j.id)}.`;
    const got = mine ? await send(id, mine, base, route, said, opener, hit && hit.kind === "overlap" ? hit.visitId : "") : "saved";
    // The confirmation goes once the visit is saved (the service sends "Visit confirmed" for the visit as it stands).
    let told = "";
    if (got === "saved" && clientEmail) {
      try {
        const r = await api.setClientEmail(store.teamId, j.id, clientEmail, id);
        told = r.visitConfirmation === "sent" ? " Confirmation sent to the client." : r.visitConfirmation === "already_sent" ? " The client already has this confirmation."
          : r.visitConfirmation === "not_upcoming" ? " No confirmation sent: that day has passed." : " The client's email was saved.";
        loadShares().catch(() => {});
      } catch (e) {
        if (e && e.kind === "signedout") { working = false; d.close(); return route.problem(e); }
        told = ` The visit was saved, but the confirmation didn't go: ${(e && e.message) || "try again from the job's client link."}`;
      }
    }
    working = false; submit.disabled = false; submit.removeAttribute("aria-busy");
    if (got === "saved") {
      // From the Visits page, the day or week the visit is now in is the one showing, so it is seen.
      if (fromVisits && !(vui.mode === "today" && day === jobToday())) {
        vui.mode = "week";
        vui.week = weekOf(day, jobToday());
        route.redraw(opener);
      }
      d.close(); notice(mine ? said + told : told.trim());
    }
    else if (got === "conflict") d.close();
    // (The service's own refusals, checked when it saved: said where they belong. Someone booked that time meanwhile.)
    else if (got !== "failed" && lastRefusal === "visit_clash") { sayAt(timeErr, got, arrival.timeField); arrival.timeField.focus(); }
    else if (got !== "failed" && lastRefusal === "day_past") { sayAt(dayErr, got, dateField); dateField.focus(); }
    else if (got !== "failed") say(got);
  } },
    h("div", { class: "sheet-scroll" },
    fixedJob ? h("div", { class: "visit-for", id: "visit-for" }, h("span", { class: "item-title", text: jobName(fixedJob) }), fixedJob.data.address && h("span", { class: "item-sub", text: fixedJob.data.address }))
      : h("div", { class: "search" }, h("label", { for: "visit-job", text: "Job" }), jobField),
    h("fieldset", { class: "choices", id: "visit-who" }, h("legend", { text: "Who is going" }),
      people.map((p) => h("label", { class: "choice" },
        h("input", { type: "radio", name: "visit-who", value: p.id, id: `visit-who-${p.id}`, checked: p.id === person, onchange: () => { person = p.id; paintClash(); } }),
        h("span", { text: p.name + (p.id === me ? " (you)" : "") })))),
    h("fieldset", { class: "choices" }, h("legend", { text: "Which day" }),
      h("div", { class: "segs", role: "group", "aria-label": "Which day" }, quick),
      h("div", { class: "search" }, h("label", { for: "visit-day", text: "Date" }), dateField), dayErr),
    arrival.el, timeErr, overlap.el, confirmBox,
    h("fieldset", { class: "choices", id: "visit-reports" }, h("legend", { text: "Reports to complete" }),
      h("p", { class: "style-note", text: "Optional. They see these on the visit so they know what's expected." }),
      options.map((o, i) => h("label", { class: "choice" },
        h("input", { type: "checkbox", id: `visit-report-${i}`, value: o.write, checked: chosen.has(o.write), onchange: (ev) => { if (ev.target.checked) chosen.add(o.write); else chosen.delete(o.write); } }),
        h("span", { text: o.label })))),
    h("div", { class: "search" }, h("label", { for: "visit-note", text: "Note (optional)" }), note,
      h("p", { class: "style-note", id: "visit-note-hint", text: `Up to ${NOTE_MAX} characters.` }))),
    // The footer stays in view however long the form is (owner's review, 31 Dec 2026).
    h("div", { class: "sheet-foot" }, err,
      h("div", { class: "actions" }, submit, h("button", { class: "btn btn-outline", type: "button", id: "visit-cancel", onclick: () => { if (!working) d.close(); } }, "Cancel"))));

  const d = h("dialog", { class: "sheet sheet-pinned", id: "visit-form-sheet", "aria-labelledby": "visit-form-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "visit-form-title", text: old ? "Change visit" : "Assign a visit" }),
      h("button", { class: "icon-btn", type: "button", id: "visit-close", "aria-label": "Close", title: "Close", onclick: () => { if (!working) d.close(); } }, icon("close"))),
    !fixedJob && !jobs.length ? h("div", { class: "sheet-body" }, h("p", { class: "muted", id: "visit-no-jobs", text: "There are no jobs yet. Jobs your team creates in Anthus on a phone or tablet can be given visits here." }))
      : !people.length ? h("div", { class: "sheet-body" }, h("p", { class: "muted", text: "There is nobody on the team who can make reports yet." })) : form);
  d.addEventListener("cancel", (ev) => { if (working) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  (jobField || form.querySelector("input[name=visit-who]:checked") || form.querySelector("input[name=visit-who]") || d).focus?.();
}

// Leaving the company or signing out: nothing of a visit stays open.
export function dropVisits() {
  vui.mode = "week"; vui.week = 0; vui.confirm = ""; vui.busy = ""; vui.jump = ""; vui.share = "";
  Object.assign(reqs, fresh(), { team: "" });
  document.getElementById("visit-form-sheet")?.close(); document.getElementById("propose-sheet")?.close(); document.getElementById("visit-conflict")?.remove();
}
