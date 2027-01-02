// The Team page's people and activity: who is on the team, pending invites, and (for team admins) inviting people,
// changing roles, signing people out of all devices, handing the company over, removing people, the
// "Editors can delete job content" setting and the company's activity log.
// Only team admins (role "owner", shown as Admin) get any of the controls; everyone else sees the list as it is.
// The service checks every one of these again, so a control shown by mistake can never do more than the person may.

import { api } from "./api.js";
import { store, team, isAdmin, ROLE_NAMES, ROLE_MEANS, keepTeam, refreshTeam, knowsTeamSettings, isPrimaryOwner, job, report } from "./store.js";
import { h, add, icon, time, dayName, announce } from "./dom.js";
import { notice } from "./photos.js";

const ROLES = ["owner", "editor", "viewer"];
const nameOf = (m) => m.name || m.email.split("@")[0];
const initials = (s) => String(s || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const errorLine = (id) => h("p", { class: "error", role: "alert", id, hidden: true });
const say = (line, text) => { line.hidden = !text; line.textContent = ""; if (text) add(line, icon("close"), text); };
const OFFLINE = "Couldn't reach Anthus. Check your internet connection and try again.";
const told = (e) => (e && e.kind === "offline" ? OFFLINE : (e && e.message) || "That didn't work. Try again in a minute.");

// What the page remembers while it is open: the teammate whose menu is open.
const tui = { menu: "", asked: 0, team: "" };
export function dropTeam() {
  tui.menu = "";
  for (const id of ["team-sheet", "team-ask"]) document.getElementById(id)?.close();
}

// ---------------------------------------------------------------- Tabs
export function teamTabs(route) {
  if (!isAdmin()) return null;
  const tab = (key, label, name, href) => h("a", { class: "tab item-title" + (route.tab === key ? " is-on" : ""), id: `team-tab-${key || "people"}`, href,
    "aria-current": route.tab === key ? "page" : null }, icon(name), label);
  return h("nav", { class: "tabs", "aria-label": "Team" }, tab("", "People", "team", "#/team"), tab("activity", "Activity", "history", "#/team/activity"));
}

// An admin on a phone can change any of this at any time, so the page asks again now and then while it is open.
export function freshTeam(route) {
  if (!route || Date.now() - tui.asked < 15_000 || document.querySelector("#team-sheet, #team-ask")) return;
  tui.asked = Date.now();
  const teamId = store.teamId;
  refreshTeam().then((changed) => { if (changed && store.teamId === teamId) route.redraw(); }, () => {});
}

// ---------------------------------------------------------------- People
export function peopleBlock(t, route) {
  if (tui.team !== t.id) { tui.team = t.id; tui.menu = ""; }
  const admin = isAdmin(t);
  const n = (t.members || []).length;
  const head = h("div", { class: "block-head" },
    h("h2", { id: "people-h" }, "People ", h("span", { class: "seg-n", text: String(n) })),
    admin && h("button", { class: "btn btn-filled", type: "button", id: "invite-open", onclick: () => openInvite(route, "invite-open") }, icon("invite"), "Invite teammate"));
  const list = h("ul", { class: "people", "aria-labelledby": "people-h" });
  for (const m of t.members || []) list.appendChild(memberRow(t, m, admin, route));
  for (const email of t.invites || []) list.appendChild(inviteRow(t, email, admin, route));
  return h("section", { class: "team-people", id: "team-people" }, head, list);
}

function memberRow(t, m, admin, route) {
  const me = m.id === store.user.id, primary = isPrimaryOwner(m.id, t);
  const li = h("li", { class: "person", id: `person-${m.id}` },
    h("span", { class: "avatar", "aria-hidden": "true", text: initials(m.name || m.email) }),
    h("span", { class: "person-main" },
      h("span", { class: "person-name" }, h("span", { class: "item-title", text: nameOf(m) + (me ? " (you)" : "") }),
        primary && h("span", { class: "chip chip-owner", id: `primary-${m.id}` }, icon("owner"), "Primary owner")),
      h("span", { class: "item-sub", text: m.email })),
    h("span", { class: "person-role" }, h("span", { class: "chip chip-draft", text: ROLE_NAMES[m.role] || "Editor" }), h("span", { class: "item-meta", text: ROLE_MEANS[m.role] || "" })));
  // Everyone has a menu on their own row (sign out of all devices, leave the company); admins have one on every row.
  if (!admin && !me) return li;
  const open = tui.menu === m.id;
  const button = h("button", { class: "icon-btn", type: "button", id: `person-menu-${m.id}`, "aria-label": `Options for ${nameOf(m)}`, title: "Options",
    "aria-haspopup": "menu", "aria-expanded": String(open), "aria-controls": open ? `person-menu-list-${m.id}` : null,
    onclick: () => { tui.menu = open ? "" : m.id; route.redraw(open ? `person-menu-${m.id}` : admin ? `person-role-${m.id}` : `person-signout-${m.id}`); } }, icon("more"));
  add(li, h("span", { class: "person-more" }, button, open && memberMenu(t, m, route)));
  return li;
}

// A teammate's menu. Up and down move between its items; Escape or a click elsewhere closes it.
function memberMenu(t, m, route) {
  const me = m.id === store.user.id, primary = isPrimaryOwner(m.id, t);
  const close = (focus = true) => { tui.menu = ""; route.redraw(focus ? `person-menu-${m.id}` : ""); };
  const item = (id, name, label, run, danger) => h("button", { class: "menu-item" + (danger ? " menu-danger" : ""), type: "button", role: "menuitem", id,
    onclick: () => { tui.menu = ""; route.redraw(); run(); } }, icon(name), label);
  const admin = isAdmin(t);
  const items = [
    admin && item(`person-role-${m.id}`, "person", "Change role", () => openRole(m, route)),
    item(`person-signout-${m.id}`, "logout", "Sign out of all devices", () => askSignOut(m, route)),
    admin && !primary && item(`person-handover-${m.id}`, "owner", "Make primary owner", () => askHandover(m, route)),
    admin && !me && item(`person-remove-${m.id}`, "bin", "Remove from team", () => askRemove(m, route), true),
    me && item(`person-leave-${m.id}`, "logout", "Leave company", () => askLeave(m, route), true),
  ].filter(Boolean);
  const menu = h("div", { class: "menu", role: "menu", id: `person-menu-list-${m.id}`, "aria-label": `Options for ${nameOf(m)}`,
    onkeydown: (ev) => {
      const all = [...menu.querySelectorAll(".menu-item")], at = all.indexOf(document.activeElement);
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); }
      else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); all[(at + (ev.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus(); }
      else if (ev.key === "Home" || ev.key === "End") { ev.preventDefault(); all[ev.key === "Home" ? 0 : all.length - 1].focus(); }
      else if (ev.key === "Tab") close(false);
    } }, items);
  // A click anywhere outside closes it (set up after this click has finished).
  setTimeout(() => {
    const away = (ev) => {
      if (!document.contains(menu)) return document.removeEventListener("click", away, true);
      if (menu.contains(ev.target) || ev.target.closest?.(`#person-menu-${CSS.escape(m.id)}`)) return;
      document.removeEventListener("click", away, true);
      if (tui.menu === m.id) close(false);
    };
    document.addEventListener("click", away, true);
  }, 0);
  return menu;
}

function inviteRow(t, email, admin, route) {
  const role = (t.inviteRoles || {})[email] || "editor", key = email.replace(/[^A-Za-z0-9]/g, "-");
  return h("li", { class: "person", id: `invite-${key}` },
    h("span", { class: "avatar avatar-wait", "aria-hidden": "true" }, icon("clock")),
    h("span", { class: "person-main" }, h("span", { class: "item-title", text: email }), h("span", { class: "item-sub", text: "Invited. They join when they sign in with this email address." }),
      admin && h("span", { class: "invite-actions" },
        h("button", { class: "btn btn-text btn-small", type: "button", id: `invite-resend-${key}`, onclick: (ev) => resend(email, role, route, ev.currentTarget) }, "Resend"),
        h("button", { class: "btn btn-text btn-small", type: "button", id: `invite-cancel-${key}`, onclick: () => askCancel(email, route) }, "Cancel invite"))),
    h("span", { class: "person-role" }, h("span", { class: "chip chip-draft", text: ROLE_NAMES[role] || "Editor" })));
}

// ---------------------------------------------------------------- Dialogs
function sheet(title, opener, sub) {
  document.getElementById("team-sheet")?.close();
  let busy = false;
  const body = h("div", { class: "sheet-body" }, sub && h("p", { class: "muted", id: "team-sheet-sub", text: sub }));
  const d = h("dialog", { class: "sheet", id: "team-sheet", "aria-labelledby": "team-sheet-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "team-sheet-title", text: title }),
      h("button", { class: "icon-btn", type: "button", id: "team-sheet-close", "aria-label": "Close", title: "Close", onclick: () => { if (!busy) d.close(); } }, icon("close"))), body);
  d.addEventListener("cancel", (ev) => { if (busy) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  return { d, body, setBusy: (b) => { busy = b; } };
}

// A question before something that can't simply be undone. `run` does it; a refusal is shown in the question itself
// (it stays open), and a sign-in that has ended goes to the page's usual handling.
function ask({ name, title, message, more = [], yes, danger, run, opener, route }) {
  document.getElementById("team-ask")?.close();
  const problem = errorLine("team-ask-problem");
  const go = h("button", { class: "btn " + (danger ? "btn-danger" : "btn-filled"), type: "button", id: "team-ask-yes" }, yes);
  const no = h("button", { class: "btn btn-outline", type: "button", id: "team-ask-no" }, "Cancel");
  let busy = false;
  const d = h("dialog", { class: "ask", id: "team-ask", "aria-labelledby": "team-ask-t", "aria-describedby": "team-ask-m" },
    h("span", { class: "ask-icon" + (danger ? " ask-icon-danger" : ""), "aria-hidden": "true" }, icon(name)),
    h("h2", { id: "team-ask-t", text: title }), h("p", { id: "team-ask-m", text: message }), ...more, problem,
    h("div", { class: "actions" }, go, no));
  no.addEventListener("click", () => { if (!busy) d.close(); });
  go.addEventListener("click", async () => {
    if (busy) return;
    busy = true; go.disabled = true; no.disabled = true; say(problem, "");
    try {
      const after = await run();
      busy = false; d.close();
      if (after) after();
    } catch (e) {
      busy = false; go.disabled = false; no.disabled = false;
      if (e && e.kind === "signedout") { d.close(); return route.problem(e); }
      say(problem, told(e)); go.focus();
    }
  });
  d.addEventListener("cancel", (ev) => { if (busy) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  no.focus();
}

// The company that was showing when a reply arrives is the one it is kept for. A reply that no longer has this person
// in the company (they removed or demoted themselves elsewhere) is handled like any other loss of access.
function took(me, route) {
  if (keepTeam(me)) return true;
  route.problem({ kind: "forbidden", message: "" });
  return false;
}

// ---- Invite teammate
function roleChoices(name, chosen, disabled = new Set()) {
  return h("fieldset", { class: "choices", id: `${name}-roles` }, h("legend", { text: "Role" }),
    ROLES.map((r) => h("label", { class: "choice choice-two" + (disabled.has(r) ? " is-off" : "") },
      h("input", { type: "radio", name, value: r, id: `${name}-${r}`, checked: r === chosen, disabled: disabled.has(r) }),
      h("span", { class: "choice-words" }, h("span", { class: "item-title", text: ROLE_NAMES[r] }), h("span", { class: "style-note", text: ROLE_MEANS[r] })))));
}
const chosenRole = (form, name) => (form.querySelector(`input[name="${name}"]:checked`) || {}).value || "editor";

function openInvite(route, opener) {
  const t = team();
  const s = sheet("Invite teammate", opener, `They get an email with how to join ${t.name}. There is no password: they sign in with a code sent to this address.`);
  const email = h("input", { class: "field", id: "invite-email", type: "email", autocomplete: "off", inputmode: "email", required: true, placeholder: "name@company.com", "aria-describedby": "invite-problem" });
  const problem = errorLine("invite-problem");
  const go = h("button", { class: "btn btn-filled", type: "submit", id: "invite-send" }, "Send invite");
  const form = h("form", { novalidate: true, id: "invite-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (go.disabled) return;
    const value = email.value.trim().toLowerCase(), role = chosenRole(form, "invite-role");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { say(problem, "Enter their email address, like name@company.com."); email.focus(); return; }
    if ((t.members || []).some((m) => m.email.toLowerCase() === value)) { say(problem, "They're already on the team."); email.focus(); return; }
    go.disabled = true; s.setBusy(true); say(problem, "");
    const teamId = store.teamId;
    try {
      const me = await api.invite(teamId, value, role);
      s.setBusy(false);
      if (store.teamId !== teamId) return s.d.close();
      if (!took(me, route)) return s.d.close();
      const joined = (team().members || []).some((m) => m.email.toLowerCase() === value);
      const said = joined ? `${value} already had an account, so they're on the team now as ${ROLE_NAMES[role]}.` : `Invite sent to ${value}.`;
      s.d.close(); route.redraw("invite-open"); notice(said); announce(said);
    } catch (e) {
      s.setBusy(false); go.disabled = false;
      if (e && e.kind === "signedout") { s.d.close(); return route.problem(e); }
      // The service's own sentence, as it is: "Your plan is full. Move to a bigger plan, or add them as a viewer."
      say(problem, told(e)); email.focus();
    }
  } },
    h("div", { class: "search" }, h("label", { for: "invite-email", text: "Email address" }), email),
    roleChoices("invite-role", "editor"), problem,
    h("div", { class: "actions" }, go, h("button", { class: "btn btn-outline", type: "button", id: "invite-cancel", onclick: () => s.d.close() }, "Cancel")));
  add(s.body, form);
  email.focus();
}

async function resend(email, role, route, button) {
  button.disabled = true;
  const teamId = store.teamId;
  try {
    const me = await api.invite(teamId, email, role);
    if (store.teamId !== teamId || !took(me, route)) return;
    const said = `Invite sent again to ${email}.`;
    route.redraw(button.id); notice(said); announce(said);
  } catch (e) {
    if (e && e.kind === "signedout") return route.problem(e);
    button.disabled = false; notice(told(e));
  }
}

function askCancel(email, route) {
  ask({ name: "mail", title: "Cancel this invite?", message: `${email} won't be able to join with this invite. You can invite them again later.`,
    yes: "Cancel invite", danger: true, opener: "invite-open", route,
    run: async () => {
      const teamId = store.teamId, me = await api.cancelInvite(teamId, email);
      if (store.teamId !== teamId || !took(me, route)) return null;
      return () => { route.redraw("invite-open"); const said = `The invite for ${email} was canceled.`; notice(said); announce(said); };
    } });
}

// ---- Change role
function openRole(m, route) {
  const t = team(), me = m.id === store.user.id, primary = isPrimaryOwner(m.id, t);
  const opener = `person-menu-${m.id}`;
  const s = sheet("Change role", opener, `${nameOf(m)} · ${m.email}`);
  const problem = errorLine("role-problem");
  const go = h("button", { class: "btn btn-filled", type: "submit", id: "role-save" }, "Save");
  // The primary owner is always an admin: someone else is made primary owner first.
  const off = primary ? new Set(["editor", "viewer"]) : new Set();
  const form = h("form", { novalidate: true, id: "role-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (go.disabled) return;
    const to = chosenRole(form, "role-pick");
    if (to === m.role) return s.d.close();
    go.disabled = true; s.setBusy(true); say(problem, "");
    const teamId = store.teamId;
    try {
      const reply = await api.setRole(teamId, m.id, to);
      s.setBusy(false);
      if (store.teamId !== teamId || !took(reply, route)) return s.d.close();
      const said = me ? `Your role is now ${ROLE_NAMES[to]}.` : `${nameOf(m)} is now ${to === "owner" ? "an Admin" : `a ${ROLE_NAMES[to]}`}.`;
      s.d.close(); route.redraw(isAdmin() ? opener : ""); notice(said); announce(said);
    } catch (e) {
      s.setBusy(false); go.disabled = false;
      if (e && e.kind === "signedout") { s.d.close(); return route.problem(e); }
      say(problem, told(e));
    }
  } },
    roleChoices("role-pick", m.role, off),
    primary && h("p", { class: "note", id: "role-primary-note" }, icon("owner"), `${me ? "You are" : `${nameOf(m)} is`} the primary owner, who is always an admin. To change this, make someone else the primary owner first.`),
    !primary && me && m.role === "owner" && h("p", { class: "note", id: "role-self-note" }, icon("warn"), "If you choose another role, you can no longer manage the team or its settings."),
    problem,
    h("div", { class: "actions" }, go, h("button", { class: "btn btn-outline", type: "button", id: "role-cancel", onclick: () => s.d.close() }, "Cancel")));
  add(s.body, form);
  (form.querySelector("input:checked") || go).focus();
}

// ---- Sign out of all devices
function askSignOut(m, route) {
  const me = m.id === store.user.id;
  ask({ name: "logout", title: me ? "Sign out of all devices?" : `Sign ${nameOf(m)} out of all devices?`,
    message: me ? "You'll be signed out on every phone, tablet and browser, including this one. To keep working, sign in again with your email address."
      : `${nameOf(m)} will be signed out on every phone, tablet and browser. They stay on the team and can sign in again with their email address. We'll email them to say so.`,
    yes: "Sign out", danger: true, opener: `person-menu-${m.id}`, route,
    run: async () => {
      const got = await api.signOutEverywhere(store.teamId, m.id);
      // Signing yourself out ends this page's own sign-in too: back to the sign-in page, saying why.
      if (me || got.self) return () => route.signedOut("You signed out of all devices, including this one. Sign in again to continue.");
      return () => { const said = `${nameOf(m)} was signed out of all devices.`; notice(said); announce(said); };
    } });
}

// ---- Make primary owner
// The words the service uses when the company changes hands (shown before, so nobody is surprised afterwards).
const planNoteFor = (name) => `The current plan stays with whoever bought it until it ends; then ${name} chooses a plan.`;
function askHandover(m, route) {
  const name = nameOf(m), t = team();
  ask({ name: "owner", title: `Make ${name} the primary owner?`,
    message: `${name} becomes the primary owner of ${t.name}${m.role === "owner" ? "" : " and an admin"}. You stay on the team as an admin until they change that.`,
    more: [h("p", { class: "note", id: "handover-plan" }, icon("payments"), planNoteFor(name))],
    yes: "Make primary owner", opener: `person-menu-${m.id}`, route,
    run: async () => {
      const teamId = store.teamId, got = await api.handover(teamId, m.id);
      if (store.teamId !== teamId || !took(got, route)) return null;
      return () => { const said = `${name} is now the primary owner. ${got.planNote || planNoteFor(name)}`; route.redraw(`person-menu-${m.id}`); notice(said); announce(said); };
    } });
}

// ---- Remove from team
function askRemove(m, route) {
  const name = nameOf(m), t = team();
  ask({ name: "bin", title: `Remove ${name} from the team?`,
    message: `${name} loses access to ${t.name}'s jobs, photos and reports right away. The work they did stays with the company. You can invite them again later.`,
    yes: "Remove", danger: true, opener: "invite-open", route,
    run: async () => {
      const teamId = store.teamId, me = await api.removeMember(teamId, m.id);
      if (store.teamId !== teamId || !took(me, route)) return null;
      return () => { route.redraw("invite-open"); const said = `${name} was removed from the team.`; notice(said); announce(said); };
    } });
}

// ---- Leave company (anyone, for themselves). The service refuses the last admin, and says so in the question.
function askLeave(m, route) {
  const t = team();
  ask({ name: "logout", title: `Leave ${t.name}?`,
    message: `You'll lose access to ${t.name}'s jobs, photos and reports right away. The work you did stays with the company. To come back, a team admin has to invite you again.`,
    yes: "Leave company", danger: true, opener: `person-menu-${m.id}`, route,
    run: async () => {
      const teamId = store.teamId, name = t.name;
      await api.removeMember(teamId, m.id);
      // This page no longer has the company: it shows another one the person is in, or says they're on none.
      return () => route.problem({ kind: "forbidden", message: "", notice: `You left ${name}.` });
    } });
}

// ---------------------------------------------------------------- Read-only settings and saving
// Someone who can't change a setting sees its state in words (owner's review, 31 Dec 2026): "On" or "Off", styled as a
// label, not as a chip or button (no border, no pointer, not focusable), beside "Set by your team admin."
const stateLabel = (on, id) => h("span", { class: "setting-state" + (on ? " is-on" : ""), id }, on && icon("check"), on ? "On" : "Off");
// An admin's switch says it is saving while it is, then "Saved" for a few seconds (the toast says what changed).
function savingLine(st, id) {
  if (st.saving) return h("span", { class: "style-note setting-saving", id, role: "status" }, "Saving…");
  if (Date.now() - (st.savedAt || 0) < 4000) {
    setTimeout(() => { const e = document.getElementById(id); if (e) e.textContent = ""; }, 4000 - (Date.now() - st.savedAt));
    return h("span", { class: "style-note setting-saving", id, role: "status" }, icon("check"), "Saved");
  }
  return h("span", { class: "style-note setting-saving", id, role: "status" });
}

// A save that failed offers the same change again (owner's review, 1 Jan 2027): the switch is back at its real value, the
// note says what went wrong, and "Try again" sends what was wanted (`st.want`) through the switch's own save.
const retrySwitch = (st, switchId, id) => typeof st.want === "boolean" && h("button", { class: "btn btn-text", type: "button", id, onclick: () => {
  const sw = document.getElementById(switchId);
  if (!sw || sw.disabled) return;
  sw.checked = st.want; sw.dispatchEvent(new Event("change"));
} }, "Try again");

// ---------------------------------------------------------------- "Editors can delete job content"
// Renamed (owner, 31 Dec 2026; was "Editors can delete photos and reports"): the same setting, the same behavior.
const DELETE_NAME = "Editors can delete job content", DELETE_MEANS = "When off, only admins can delete jobs, visits, photos and videos, reports, scanned docs and edited copies. Editors can still change what's in a report.";
const del = { saving: false, problem: "", team: "", savedAt: 0 };
export function deleteSetting(t, route) {
  if (!knowsTeamSettings(t)) return null;
  if (del.team !== t.id) { del.team = t.id; del.saving = false; del.problem = ""; }
  const on = t.teamSettings.editorsCanDelete;
  const words = (...more) => h("span", { class: "switch-words" }, h("span", { class: "switch-name", id: "delete-name", text: DELETE_NAME }), h("span", { class: "style-note", id: "delete-means", text: DELETE_MEANS }), ...more);
  if (!isAdmin(t)) {
    return h("div", { class: "switch switch-fixed", id: "delete-fixed" }, words(h("span", { class: "style-note", text: "Set by your team admin." })),
      stateLabel(on, "delete-state"));
  }
  const input = h("input", { type: "checkbox", role: "switch", id: "delete-switch", checked: on, disabled: del.saving, "aria-describedby": "delete-means", onchange: async (ev) => {
    const want = ev.target.checked, teamId = t.id;
    del.saving = true; del.problem = ""; del.want = want; ev.target.disabled = true; route.redraw("delete-switch");
    try {
      const got = await api.setTeamSettings(teamId, { editorsCanDelete: want });
      const now = got && got.settings && got.settings.editorsCanDelete;
      if (typeof now !== "boolean") throw new Error("");
      const mine = store.teams.find((x) => x.id === teamId);
      if (mine) mine.teamSettings = { ...(mine.teamSettings || {}), ...got.settings };
      const said = now ? "Editors can now delete job content." : "Now only admins can delete job content.";
      del.savedAt = Date.now(); notice(said); announce(said);
    } catch (e) {
      del.saving = false;
      if (e && e.kind === "signedout") return route.problem(e);
      del.problem = `${e && e.kind === "offline" ? OFFLINE : e && e.kind === "forbidden" ? e.message : "Couldn't save that. Try again in a minute."} The setting was not changed.`;
      announce(del.problem);
    }
    del.saving = false;
    if (store.teamId === teamId) route.redraw("delete-switch");
  } });
  return add(document.createDocumentFragment(),
    h("label", { class: "switch", for: "delete-switch" }, words(savingLine(del, "delete-saving")), input, h("span", { class: "switch-track", "aria-hidden": "true" })),
    del.problem && h("p", { class: "note note-warn team-note", role: "alert", id: "delete-problem" }, icon("warn"), h("span", { text: del.problem }), retrySwitch(del, "delete-switch", "delete-retry")));
}

// ---------------------------------------------------------------- "Share the technician's first name and photo with clients"
// Phase 4 (31 Dec 2026; the team setting `shareTechWithClients`, off by default): what the client link's status card may
// show about who is coming. A team admin turns it on; everyone else sees whether it is on. The photo is the person's
// profile photo, set in the app on their phone (this page does not upload one).
// What clients see, exactly (owner's review, 31 Dec 2026; checked against the service's appointments.js cardFor).
// (Owner's copy, 1 Jan 2027. Off by default.)
const TECH_NAME = "Share the technician's first name and photo with clients", TECH_MEANS = "Show clients the first name and photo of the technician assigned to their next confirmed visit. If there's no photo, show an initial instead. Contact details and location are never shared.";
const tech = { saving: false, problem: "", team: "", savedAt: 0 };
export const knowsShareTech = (t = team()) => knowsTeamSettings(t) && typeof t.teamSettings.shareTechWithClients === "boolean";
export function shareTechSetting(t, route) {
  if (!knowsShareTech(t)) return null;
  if (tech.team !== t.id) Object.assign(tech, { team: t.id, saving: false, problem: "" });
  const on = t.teamSettings.shareTechWithClients;
  const words = (...more) => h("span", { class: "switch-words" }, h("span", { class: "switch-name", id: "tech-name", text: TECH_NAME }), h("span", { class: "style-note", id: "tech-means", text: TECH_MEANS }), ...more);
  if (!isAdmin(t)) {
    return h("div", { class: "switch switch-fixed team-note", id: "tech-fixed" }, words(h("span", { class: "style-note", text: "Set by your team admin." })),
      stateLabel(on, "tech-state"));
  }
  const input = h("input", { type: "checkbox", role: "switch", id: "tech-switch", checked: on, disabled: tech.saving, "aria-describedby": "tech-means", onchange: async (ev) => {
    const want = ev.target.checked, teamId = t.id;
    tech.saving = true; tech.problem = ""; tech.want = want; ev.target.disabled = true; route.redraw("tech-switch");
    try {
      const got = await api.setTeamSettings(teamId, { shareTechWithClients: want });
      const now = got && got.settings && got.settings.shareTechWithClients;
      if (typeof now !== "boolean") throw new Error("");
      const mine = store.teams.find((x) => x.id === teamId);
      if (mine) mine.teamSettings = { ...(mine.teamSettings || {}), ...got.settings };
      const said = now ? "Clients now see the technician's first name and photo." : "Clients no longer see the technician's name and photo.";
      tech.savedAt = Date.now(); notice(said); announce(said);
    } catch (e) {
      tech.saving = false;
      if (e && e.kind === "signedout") return route.problem(e);
      tech.problem = `${e && e.kind === "offline" ? OFFLINE : e && e.kind === "forbidden" ? e.message : "Couldn't save that. Try again in a minute."} The setting was not changed.`;
      announce(tech.problem);
    }
    tech.saving = false;
    if (store.teamId === teamId) route.redraw("tech-switch");
  } });
  return add(document.createDocumentFragment(),
    h("label", { class: "switch team-note", for: "tech-switch" }, words(savingLine(tech, "tech-saving")), input, h("span", { class: "switch-track", "aria-hidden": "true" })),
    tech.problem && h("p", { class: "note note-warn team-note", role: "alert", id: "tech-problem" }, icon("warn"), h("span", { text: tech.problem }), retrySwitch(tech, "tech-switch", "tech-retry")));
}

// ---------------------------------------------------------------- "Contact details on reports" (the report footer)
// The optional footer on a report's last page (owner's report review, 31 Dec 2026; the team setting `reportFooter`, off
// by default): the company's contact details that are set and, when the job has a client link, a QR code to it labeled
// "View your job online" (the PDF only; the Word copy gets the contact details). A team admin turns it on and fills in
// the details here; everyone else sees whether it is on. The phones offer the same setting.
const FOOTER_NAME = "Show contact details on reports", FOOTER_MEANS = "The end of each report shows your contact details below, and a QR code to the client link when the job has one and there is room. Details left blank are left out.";
const FOOTER_FIELDS = [["phone", "Phone", "tel", 40, "tel"], ["email", "Email", "email", 120, "email"], ["website", "Website", "url", 200, "url"]];
const foot = { saving: false, problem: "", team: "", draft: null };
export const knowsFooter = (t = team()) => !!t && !!t.teamSettings && !!t.teamSettings.reportFooter && typeof t.teamSettings.reportFooter.on === "boolean";
export function footerSetting(t, route) {
  if (!knowsFooter(t)) return null;
  if (foot.team !== t.id) Object.assign(foot, { team: t.id, saving: false, problem: "", draft: null });
  const f = t.teamSettings.reportFooter;
  const words = (...more) => h("span", { class: "switch-words" }, h("span", { class: "switch-name", id: "footer-name", text: FOOTER_NAME }), h("span", { class: "style-note", id: "footer-means", text: FOOTER_MEANS }), ...more);
  if (!isAdmin(t)) {
    const shown = FOOTER_FIELDS.map(([k]) => String(f[k] || "").trim()).filter(Boolean).join(" · ");
    return h("div", { class: "switch switch-fixed", id: "footer-fixed" }, words(f.on && shown ? h("span", { id: "footer-details", text: shown }) : null, h("span", { class: "style-note", text: "Set by your team admin." })),
      stateLabel(f.on, "footer-state"));
  }
  const draft = foot.draft || (foot.draft = { phone: f.phone || "", email: f.email || "", website: f.website || "" });
  const save = async (fields, focusId, said) => {
    const teamId = t.id;
    foot.saving = true; foot.problem = ""; foot.again = () => save(fields, focusId, said);
    route.redraw(focusId);
    try {
      const got = await api.setTeamSettings(teamId, { reportFooter: fields });
      const now = got && got.settings && got.settings.reportFooter;
      if (!now || typeof now.on !== "boolean") throw new Error("");
      const mine = store.teams.find((x) => x.id === teamId);
      if (mine) mine.teamSettings = { ...(mine.teamSettings || {}), ...got.settings };
      foot.draft = { phone: now.phone || "", email: now.email || "", website: now.website || "" };
      foot.savedAt = Date.now();
      const text = said(now);
      notice(text); announce(text);
    } catch (e) {
      foot.saving = false;
      if (e && e.kind === "signedout") return route.problem(e);
      foot.problem = `${e && e.kind === "offline" ? OFFLINE : e && (e.kind === "forbidden" || e.code === "bad_report_footer") ? e.message : "Couldn't save that. Try again in a minute."} Nothing was changed.`;
      announce(foot.problem);
    }
    foot.saving = false;
    if (store.teamId === teamId) route.redraw(focusId);
  };
  const input = h("input", { type: "checkbox", role: "switch", id: "footer-switch", checked: f.on, disabled: foot.saving, "aria-describedby": "footer-means",
    onchange: (ev) => save({ on: ev.target.checked }, "footer-switch", (now) => (now.on ? "Reports now end with your contact details." : "Reports no longer show your contact details.")) });
  const fields = FOOTER_FIELDS.map(([k, label, type, most, ac]) => h("div", { class: "search footer-field" }, h("label", { for: `footer-${k}`, text: label }),
    h("input", { class: "field", id: `footer-${k}`, type, maxlength: String(most), autocomplete: ac, value: draft[k], disabled: foot.saving, spellcheck: "false",
      oninput: (ev) => { draft[k] = ev.target.value; } })));
  const form = h("form", { class: "footer-form", id: "footer-form", novalidate: true, onsubmit: (ev) => {
    ev.preventDefault();
    const fieldsNow = Object.fromEntries(FOOTER_FIELDS.map(([k]) => [k, String(draft[k] || "").trim()]));
    save(fieldsNow, "footer-save", (now) => (now.on ? "Contact details on reports saved." : "Contact details saved. They aren't shown on reports while this is off."));
  } },
    // While it is off the details can still be filled in and saved, ready for when it is turned on.
    !f.on && h("p", { class: "note footer-off", id: "footer-off" }, icon("eye"), "Not shown on reports while off. Save your details now, and they appear once you turn this on."),
    ...fields, h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "submit", id: "footer-save", disabled: foot.saving }, foot.saving ? "Saving…" : "Save contact details")));
  return add(document.createDocumentFragment(),
    h("label", { class: "switch", for: "footer-switch" }, words(savingLine(foot, "footer-saving")), input, h("span", { class: "switch-track", "aria-hidden": "true" })),
    form,
    foot.problem && h("p", { class: "note note-warn team-note", role: "alert", id: "footer-problem" }, icon("warn"), h("span", { text: foot.problem }),
      foot.again && h("button", { class: "btn btn-text", type: "button", id: "footer-retry", onclick: () => { if (!foot.saving) foot.again(); } }, "Try again")));
}

// ---------------------------------------------------------------- Activity
// Newest first, a page of 50 at a time, grouped by day. Asked for again each time the tab is opened (and at most once a
// minute while it stays open); "Show more" goes further back.
const act = { team: "", items: [], next: null, loading: false, problem: "", asked: 0, more: false };
export function activityPage(route) {
  const t = team();
  if (act.team !== t.id) Object.assign(act, { team: t.id, items: [], next: null, loading: false, problem: "", asked: 0, more: false });
  // (Asked after this drawing has finished: the answer draws the page again.)
  if (!act.loading && !act.more && Date.now() - act.asked > 60_000) { act.loading = true; setTimeout(() => load(route, false, true), 0); }
  const box = h("section", { class: "team-activity", id: "team-activity", "aria-labelledby": "activity-h" },
    h("div", { class: "block-head" }, h("h2", { id: "activity-h", text: "Activity" }),
      h("button", { class: "btn btn-text", type: "button", id: "activity-refresh", disabled: act.loading, onclick: () => { act.more = false; load(route, false); } }, "Refresh")),
    h("p", { class: "muted small activity-intro", text: "What people on the team did in the last 180 days: jobs and reports created, photos added, reports submitted, people invited and settings changed. Everyday edits aren't listed." }));
  if (act.problem && !act.items.length) return add(box, h("p", { class: "note note-warn team-note", role: "alert", id: "activity-problem" }, icon("warn"), act.problem));
  if (!act.items.length) return add(box, act.loading || !act.asked ? h("p", { class: "muted pad", id: "activity-loading", text: "Getting the team's activity…" })
    : h("div", { class: "empty", id: "activity-empty" }, icon("history"), h("p", { class: "empty-title", text: "Nothing yet" }), h("p", { text: "When people on the team add work or change things, it shows here." })));
  const days = new Map();
  for (const it of act.items) {
    const k = dayName(it.at);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(it);
  }
  for (const [day, items] of days) {
    add(box, h("h3", { class: "day-name activity-day", text: day }), h("ul", { class: "people activity-list" }, items.map(line)));
  }
  if (act.problem) add(box, h("p", { class: "note note-warn team-note", role: "alert", id: "activity-problem" }, icon("warn"), act.problem));
  if (act.next) add(box, h("div", { class: "actions activity-more" }, h("button", { class: "btn btn-outline", type: "button", id: "activity-more", disabled: act.loading, onclick: () => load(route, true) }, act.loading ? "Getting more…" : "Show more")));
  else add(box, h("p", { class: "muted small activity-end", id: "activity-end", text: "That's everything from the last 180 days." }));
  return box;
}

// Lines the office words itself (the scheduled job's reminders, 2 Jan 2027): [who, what, icon]. "Sent" means handed to
// the mail service, never that it arrived.
const OWN_WORDS = {
  review_reminder_sent: (p) => ["Anthus", `sent the client a review reminder${p.number ? ` (invoice ${p.number})` : ""}`, "mail"],
  review_reminder_failed: (p) => ["Anthus", `couldn't send the client a review reminder${p.number ? ` (invoice ${p.number})` : ""}. The mail service refused it.`, "warn"],
  estimate_reminder_failed: (p) => ["Anthus", `couldn't send the client a reminder about ${p.title ? `estimate ${p.title}` : "an estimate"}. The mail service refused it.`, "warn"],
  estimate_reminders_stopped: (p) => ["The client", `stopped estimate reminders${p.title ? ` for ${p.title}` : ""}`, "person"],
};
function line(it) {
  const person = !!it.userId, j = it.jobId ? job(it.jobId) : null;
  const r = it.kind === "report" && it.recordId && !/deleted$/.test(it.action) ? report(it.recordId) : null;      // (report_deleted; "deleted" in lines logged before the action names)
  // The job it happened on, as a link (to the report itself when it is a report that is still here). A job this page
  // doesn't have (deleted since, or not fetched yet) is named without a link.
  // A line about a job itself already names it, so its link just says "Open job".
  const self = it.kind === "job";
  const where = it.jobId && (j || (it.jobTitle && !self))
    ? (j ? h("a", { href: r ? `#/reports/report/${r.id}` : `#/jobs/job/${j.id}`, class: "activity-job small", id: `activity-link-${it.id}`, text: self ? "Open job" : r ? `Open report · ${j.data.name || it.jobTitle || "Untitled job"}` : j.data.name || it.jobTitle || "Untitled job" })
      : h("span", { class: "item-sub", text: it.jobTitle }))
    : null;
  const said = OWN_WORDS[it.action] ? OWN_WORDS[it.action](it.params || {}) : null;
  return h("li", { class: "person activity-item", id: `activity-${it.id}` },
    person ? h("span", { class: "avatar avatar-small", "aria-hidden": "true", text: initials(it.userName) }) : h("span", { class: "avatar avatar-small avatar-wait", "aria-hidden": "true" }, icon(said ? said[2] : it.userName === "Client" ? "person" : "link")),
    h("span", { class: "person-main" }, h("span", { id: `activity-words-${it.id}` }, h("strong", { text: said ? said[0] : it.userName }), " ", said ? said[1] : it.summary), where),
    h("span", { class: "item-meta activity-time", text: time(it.at) }));
}

async function load(route, more, quiet = false) {
  const teamId = store.teamId;
  act.loading = true; act.problem = "";
  if (more) act.more = true;
  if (!quiet) route.redraw(more ? "activity-more" : "activity-refresh");
  try {
    const got = await api.activity(teamId, more ? act.next : 0);
    if (act.team !== teamId) return;
    const items = Array.isArray(got.items) ? got.items : [];
    if (more) { const seen = new Set(act.items.map((x) => x.id)); act.items = act.items.concat(items.filter((x) => !seen.has(x.id))); }
    else act.items = items;
    act.next = got.next || null;
    // Jobs made a moment ago may not be on this page yet: fetch them, so their lines can link to them.
    if (items.some((x) => x.jobId && !job(x.jobId))) route.sync();
  } catch (e) {
    if (e && e.kind === "signedout") { act.loading = false; return route.problem(e); }
    if (act.team !== teamId) return;
    act.problem = e && e.kind === "forbidden" ? "Only a team admin can see the activity log." : told(e);
  }
  act.loading = false; act.asked = Date.now();
  if (store.teamId === teamId) route.redraw(more ? (act.next ? "activity-more" : "activity-end") : "");
}
