// New report from the office (owner's Office direction, 31 Dec 2026): the phones' "Write manually", with the same records.
// A report is made with a type (Blank or one of the phones' preset types) and, optionally, one of the company's saved
// templates. Field work (Walk & Talk, Checklist answers, From photos) stays on the phones. Rules copied from the iPhone
// (ReportBuilder.swift, ReportOutline.swift, ReportAI.meta; docs/blank-report.md):
//   Blank:     title "", details line, heading "", text ""
//   A type:    title "{Type} · {Mon d}", details line, Summary + an empty text block, Key observations + list (no sentence is
//              written for the contractor: owner, 31 Dec 2026)
//   Template:  title from the template, details line, then each section: heading, then its body (text "" / list of items)
// Everything is pushed in one go with base 0 (new records); the service's plan rule (the one free report) still applies.
import { api } from "./api.js";
import { store, team, canChange, job, allJobs, putRecord } from "./store.js";
import { h, add, icon, announce } from "./dom.js";

export const TYPES = ["Roof inspection", "Storm damage", "Insurance documentation", "Remodel progress", "Pre-job assessment", "Existing conditions",
  "Job completion", "Punch list", "Final walkthrough", "Warranty", "Production handoff", "Maintenance"];
const LIST = "list";
let templates = null;      // the company's saved templates, asked once per page

const longDate = (d = new Date()) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const shortDate = (d = new Date()) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const myName = () => (store.user && (store.user.name || "").trim()) || "";
export function detailsLine(j, type) {
  const t = String(type || "").trim();
  let m = (t ? `${t} report · ` : "") + `${(j.data.address || "").trim() || j.data.name || ""} · ${longDate()}`;
  if (myName()) m += ` · Prepared by ${myName()}`;
  return m;
}

/// The blocks of a new report, in order: [kind, text, items].
export function starterBlocks(j, type, outline) {
  const specs = [];
  if (outline) {
    const title = String(outline.title || "").trim();
    specs.push(["title", title, []], ["meta", detailsLine(j, type), []]);
    for (const s of outline.sections || []) {
      specs.push(["heading", String(s.heading || ""), []]);
      const body = Array.isArray(s.blocks) && s.blocks.length ? s.blocks : [{ kind: "text" }, ...((s.items || []).length ? [{ kind: LIST, items: s.items }] : [])];
      for (const b of body) {
        if (b.kind === LIST) specs.push(["bullets", "", (b.items || []).length ? b.items.map(String) : [""]]);
        else if (b.kind === "text") specs.push(["paragraph", "", []]);
      }
    }
    return { title, specs };
  }
  if (!type) return { title: "", specs: [["title", "", []], ["meta", detailsLine(j, ""), []], ["heading", "", []], ["paragraph", "", []]] };
  const title = `${type} · ${shortDate()}`;
  return { title, specs: [["title", title, []], ["meta", detailsLine(j, type), []], ["heading", "Summary", []],
    ["paragraph", "", []], ["heading", "Key observations", []], ["bullets", "", [""]]] };
}

/// Makes the report on the service and returns its id (or throws a Problem with a sentence to show).
// `attempt` (follow-up item 8): what one open sheet is making, made when the sheet opens and kept for every retry: the
// report's id, and after the first try its blocks and data, so a retry after the service saved it but the reply was lost
// makes no second report (the retry finds it already there and is done).
export async function makeReport(jobId, type, outline, attempt = { id: crypto.randomUUID().toUpperCase() }) {
  const j = job(jobId);
  if (!j) throw new Error("That job isn't here anymore.");
  const now = attempt.now || Date.now();
  attempt.now = now;
  // (Another job chosen after a failed try is another report: a new id.)
  if (attempt.built && attempt.built.jobId !== jobId) { attempt.id = crypto.randomUUID().toUpperCase(); attempt.built = null; }
  const built = attempt.built || (attempt.built = { jobId, ...starterBlocks(j, type, outline), ids: null });
  const { title, specs } = built, id = attempt.id;
  built.ids = built.ids || specs.map(() => crypto.randomUUID().toUpperCase());
  const data = { jobID: jobId, title, reportType: type || "", status: "draft", createdAt: now, updatedAt: now, submittedAt: null, transcript: "",
    signoffName: null, signoffRole: null, signoffMethod: null, signoffAt: null, signoffSignature: null, signoffLatitude: null, signoffLongitude: null,
    signoffRequestedAt: null, style: null, cover: null, coverPhotoID: null, ...(store.user && store.user.id ? { authorId: store.user.id } : {}) };
  const blocks = specs.map(([kind, text, items], order) => ({ kind: "block", id: built.ids[order], base: 0,
    data: { reportID: id, order, kind, text, items, aiDrafted: false, photoID: null } }));
  const got = await api.push(team().id, [{ kind: "report", id, data, base: 0 }, ...blocks]);
  const no = (got.refused || [])[0];
  if (no) throw new Error(no.error || "The report couldn't be made.");
  // Already there: an earlier try of this same sheet was saved (only this sheet ever uses this id). Its copy is taken.
  const had = (got.conflicts || []).filter((c) => c && !c.deleted);
  for (const c of had) putRecord(c);
  if (had.some((c) => c.kind === "report" && c.id === id)) return id;
  const seq = new Map((got.saved || []).map((s) => [`${s.kind}:${s.id}`, s.seq]));
  const mine = { updatedAt: now, updatedBy: store.user ? store.user.id : "", deleted: false };
  putRecord({ kind: "report", id, data, seq: seq.get(`report:${id}`) || 0, ...mine });
  for (const b of blocks) putRecord({ kind: "block", id: b.id, data: b.data, seq: seq.get(`block:${b.id}`) || 0, ...mine });
  return id;
}

/// The New report sheet. `jobId` fixes the job (from a job's page); from Reports the job is chosen here.
export function openNewReport({ jobId = "", opener = "", onMade }) {
  if (!canChange() || document.getElementById("newreport-sheet")) return;
  if (!store.loaded) { announce("Getting your team's jobs. Try again in a moment."); return; }
  let busy = false;
  const fixed = job(jobId);
  const attempt = { id: crypto.randomUUID().toUpperCase() };      // this sheet's one report, made once (see makeReport)
  const body = h("div", { class: "sheet-body" });
  const d = h("dialog", { class: "sheet", id: "newreport-sheet", "aria-labelledby": "newreport-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "newreport-title", text: "New report" }),
      h("button", { class: "icon-btn", type: "button", id: "newreport-close", "aria-label": "Close", title: "Close", onclick: () => { if (!busy) d.close(); } }, icon("close"))), body);
  d.addEventListener("cancel", (ev) => { if (busy) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  const jobs = fixed ? [] : allJobs();
  const jobPick = !fixed && h("select", { class: "field", id: "newreport-job" },
    h("option", { value: "", text: "Choose a job" }), jobs.map((j) => h("option", { value: j.id, text: [j.data.name || "Untitled job", j.data.address].filter(Boolean).join(" · ") })));
  const typePick = h("select", { class: "field", id: "newreport-type", "aria-describedby": "newreport-type-note" },
    h("option", { value: "", text: "Blank" }), TYPES.map((t) => h("option", { value: t, text: t })));
  const tplPick = h("select", { class: "field", id: "newreport-template", disabled: true }, h("option", { value: "", text: "Getting your company's templates…" }));
  const err = h("p", { class: "error", role: "alert", id: "newreport-error", hidden: true });
  const go = h("button", { class: "btn btn-filled", type: "button", id: "newreport-make" }, "Open report");
  add(body,
    fixed ? h("p", { class: "muted", id: "newreport-job-fixed", text: `For ${fixed.data.name || "this job"}` })
      : h("div", { class: "search" }, h("label", { for: "newreport-job", text: "Job" }), jobPick),
    h("div", { class: "search" }, h("label", { for: "newreport-type", text: "Type of report" }), typePick,
      h("p", { class: "style-note", id: "newreport-type-note", text: "Named at the top of the report. Blank starts with no type and one empty section." })),
    h("div", { class: "search" }, h("label", { for: "newreport-template", text: "Start from" }), tplPick,
      h("p", { class: "style-note", id: "newreport-template-note", text: "A template your team saved in the Anthus app: its title, headings and checklist items. Never photos or notes." })),
    h("p", { class: "muted small", text: "Walk & Talk, checklists and photos are done on a phone or tablet. Here you write the report and add photos from the job." }),
    err, h("div", { class: "actions" }, go));
  const fillTemplates = () => {
    tplPick.textContent = "";
    add(tplPick, h("option", { value: "", text: "The type above (no template)" }), (templates || []).map((t) => h("option", { value: t.id, text: t.name || t.outline?.title || "Untitled template" })));
    tplPick.disabled = !(templates || []).length;
    if (!(templates || []).length) tplPick.firstChild.textContent = "No saved templates yet";
  };
  if (templates) fillTemplates();
  else api.templates(team().id).then((got) => { templates = Array.isArray(got.templates) ? got.templates : []; fillTemplates(); }).catch(() => { templates = null; tplPick.textContent = ""; add(tplPick, h("option", { value: "", text: "Templates couldn't be loaded" })); });
  go.onclick = async () => {
    const jid = fixed ? fixed.id : jobPick.value;
    err.hidden = true;
    if (!jid) { err.hidden = false; err.textContent = "Choose the job this report is for."; jobPick.focus(); return; }
    const tpl = (templates || []).find((t) => t.id === tplPick.value);
    busy = true; go.disabled = true; go.textContent = "Making the report…";
    try {
      const id = await makeReport(jid, typePick.value, tpl ? tpl.outline : null, attempt);
      busy = false; d.close();
      announce("Report made. You can write in it now; changes save automatically.");
      onMade(id);
    } catch (e) {
      busy = false; go.disabled = false; go.textContent = "Open report";
      err.hidden = false; err.textContent = e.kind === "offline" ? "You're offline. Try again when you're back online. The report is only ever made once." : e.message;
    }
  };
  document.body.appendChild(d);
  d.showModal();
  (fixed ? typePick : jobPick).focus();
}
export const forgetTemplates = () => { templates = null; };
