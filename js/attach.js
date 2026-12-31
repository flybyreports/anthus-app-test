// Edited copies (owner's Office direction, 31 Dec 2026): a Word file edited outside Anthus, or a final PDF, attached back
// to the report it came from. Each is a separate copy kept with the report and its job; it never changes the report,
// its sign-off, its submitted PDF or a client link, and clients never see it (it lives in the Team only panel).
// Record: attachment { jobID, reportID, name, fileName, mime, size, createdAt, addedBy, addedByName }; file: attach-<id>.<ext>.
// Deleting follows "Editors can delete job content" (the service enforces it too).
import { api } from "./api.js";
import { store, team, canChange, canDeleteWork, putRecord, dropRecord, report, isSubmitted } from "./store.js";
import { h, add, icon, announce, when } from "./dom.js";
import { notice } from "./photos.js";

const KINDS = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" };
const MOST = 50 * 1024 * 1024;
const confirmGone = { id: "" };
export const attachmentsOf = (reportId) => [...store.records.values()].filter((r) => r.kind === "attachment" && !r.deleted && r.data && r.data.reportID === reportId)
  .sort((a, b) => (Number(b.data.createdAt) || 0) - (Number(a.data.createdAt) || 0));
const size = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const what = (a) => a.data.mime === KINDS.pdf ? "PDF" : "Word";

async function save(a, button) {
  const label = button.textContent;
  button.disabled = true; button.textContent = "Getting the file…";
  try {
    const blob = await api.file(store.teamId, a.data.fileName);
    const url = URL.createObjectURL(blob);
    const link = h("a", { href: url, download: a.data.name || a.data.fileName });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    announce("The file was saved to your downloads.");
  } catch (e) { notice(e.kind === "missing" ? "That file isn't on the service." : e.message); }
  finally { button.disabled = false; button.textContent = label; }
}

async function attach(r, file, route) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!KINDS[ext]) return notice("Attach a Word file (.docx) or a PDF.");
  if (file.size > MOST) return notice("Files can be up to 50 MB.");
  const id = crypto.randomUUID().toUpperCase(), fileName = `attach-${id}.${ext}`;
  const me = store.user || {};
  const data = { jobID: r.data.jobID, reportID: r.id, name: file.name.slice(0, 120), fileName, mime: KINDS[ext], size: file.size, createdAt: Date.now(),
    addedBy: me.id || "", addedByName: (me.name || me.email || "").slice(0, 80) };
  notice(`Attaching ${file.name}…`);
  try {
    await api.putFile(team().id, fileName, await file.arrayBuffer(), KINDS[ext]);
    const got = await api.push(team().id, [{ kind: "attachment", id, data, base: 0 }]);
    const no = (got.refused || [])[0];
    if (no) throw new Error(no.error || "That wasn't attached.");
    const seq = (got.saved || []).find((x) => x.id === id)?.seq || 0;
    putRecord({ kind: "attachment", id, data, seq, updatedAt: Date.now(), updatedBy: me.id || "", deleted: false });
    announce(`${file.name} attached to this report.`); notice(`${file.name} attached. The report itself is unchanged.`);
  } catch (e) {
    notice(e.kind === "offline" ? "You're offline. Nothing was attached; try again when you're back online." : e.message);
  }
  route.redraw("attach-add");
}

async function remove(a, route) {
  try {
    const got = await api.push(team().id, [{ kind: "attachment", id: a.id, data: a.data, deleted: true, base: a.seq || 0 }]);
    const no = (got.refused || [])[0];
    if (no) throw new Error(no.error || "That wasn't removed.");
    try { await api.removeFile(team().id, a.data.fileName); } catch { /* the record is gone; the file goes with the company's other files */ }
    dropRecord("attachment", a.id); announce(`${a.data.name} removed.`);
  } catch (e) { notice(e.message); }
  confirmGone.id = ""; route.redraw("attach-add");
}

// ---------------------------------------------------------------- Delivered versions ("Use as final report")
// Every edited PDF sent as the report's final version, newest first, as the service keeps them (never changed afterwards).
const delivered = { all: null, asking: false };
export const deliveriesOf = (reportId) => (delivered.all || []).filter((d) => d.reportId === reportId);
export const latestDelivery = (reportId) => deliveriesOf(reportId)[0] || null;
export function loadDeliveries(route) {
  if (delivered.all || delivered.asking || !team()) return;
  delivered.asking = true;
  api.deliveries(team().id).then((got) => { delivered.all = got.deliveries || []; delivered.asking = false; route && route.redraw(); })
    .catch(() => { delivered.asking = false; delivered.all = delivered.all || []; });
}
export const forgetDeliveries = () => { delivered.all = null; };
export const STATE_WORDS = { sent: "Sent", awaiting_signoff: "Awaiting sign-off", signed_off: "Signed off" };
export function stateChip(d) {
  return d.state === "signed_off" ? h("span", { class: "chip chip-ok", id: `delivery-state-${d.id}` }, icon("signed"), `Signed off by ${d.signedName || "the client"}`)
    : d.state === "awaiting_signoff" ? h("span", { class: "chip chip-draft", id: `delivery-state-${d.id}` }, icon("waiting"), "Awaiting sign-off")
    : h("span", { class: "chip chip-ok", id: `delivery-state-${d.id}` }, icon("check"), "Sent");
}
const toWords = (d) => (d.to || []).join(", ");

/// On the report's page, above the report: the version the client was given, when it was an edited PDF.
export function deliveredBanner(r, route) {
  const list = deliveriesOf(r.id);
  if (!list.length) return null;
  const d = list[0];
  return h("section", { class: "card delivered", id: "delivered", "aria-labelledby": "delivered-h" },
    h("h2", { id: "delivered-h" }, icon("reports"), "Delivered as an edited PDF"),
    h("p", { class: "chips" }, h("span", { class: "chip chip-draft", text: "Edited PDF" }), stateChip(d)),
    h("p", { class: "item-meta", id: "delivered-line", text: [d.name, `Sent ${when(d.sentAt)} to ${toWords(d)}`, d.sentByName ? `by ${d.sentByName}` : "",
      d.signedAt ? `signed off ${when(d.signedAt)}` : ""].filter(Boolean).join(" · ") }),
    h("p", { class: "muted small", text: d.state === "awaiting_signoff" ? "Your client was asked to approve this PDF on the job's client link. The client link shows only this PDF for this report."
      : "The client link shows only this PDF for this report. The report in Anthus below stays as it was." }),
    h("div", { class: "actions" }, h("button", { class: "btn btn-outline", type: "button", id: `delivered-get-${d.id}`, onclick: (ev) => getDelivered(d, ev.currentTarget) }, "Download the delivered PDF")),
    list.length > 1 ? h("details", { class: "earlier-deliveries", id: "earlier-deliveries" }, h("summary", { text: `Earlier deliveries (${list.length - 1})` }),
      h("ul", { class: "notes" }, list.slice(1).map((x) => h("li", { class: "note-item" }, h("p", { class: "note-text" }, h("strong", { text: x.name }), " ", stateChip(x)),
        h("p", { class: "item-meta", text: `Sent ${when(x.sentAt)} to ${toWords(x)}` }),
        h("button", { class: "btn btn-text", type: "button", id: `delivered-get-${x.id}`, onclick: (ev) => getDelivered(x, ev.currentTarget) }, "Download"))))) : null);
}
async function getDelivered(d, button) {
  const label = button.textContent; button.disabled = true; button.textContent = "Getting the file…";
  try {
    const blob = await api.deliveredPdf(team().id, d.id), url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: d.name || "Report.pdf" }); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000); announce("The file was saved to your downloads.");
  } catch (e) { notice(e.message); } finally { button.disabled = false; button.textContent = label; }
}

/// "Use as final report": preview the exact PDF, then send it. Nothing goes until Send is pressed.
async function useAsFinal(a, r, route) {
  if (document.getElementById("final-sheet")) return;
  const signed = !!r.data.signoffAt, requires = !!(team() && team().requireSignoff);
  const needs = signed || requires;
  let busy = false, url = "";
  const body = h("div", { class: "sheet-body" });
  const d = h("dialog", { class: "sheet sheet-wide", id: "final-sheet", "aria-labelledby": "final-h" },
    h("header", { class: "sheet-top" }, h("h2", { id: "final-h", text: "Use as final report" }),
      h("button", { class: "icon-btn", type: "button", id: "final-close", "aria-label": "Close", title: "Close", onclick: () => { if (!busy) d.close(); } }, icon("close"))), body);
  d.addEventListener("cancel", (ev) => { if (busy) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); if (url) URL.revokeObjectURL(url); document.getElementById(`attach-final-${a.id}`)?.focus(); });
  const frame = h("iframe", { class: "final-preview", id: "final-preview", title: `Preview of ${a.data.name}` });
  const to = h("input", { class: "field", id: "final-to", type: "email", autocomplete: "email", placeholder: "client@example.com", multiple: true });
  const note = h("textarea", { class: "field", id: "final-note", rows: 3, maxlength: 1000 });
  const err = h("p", { class: "error", role: "alert", id: "final-error", hidden: true });
  const go = h("button", { class: "btn btn-filled", type: "button", id: "final-send" }, "Send this PDF");
  add(body,
    h("p", { class: "muted", id: "final-what", text: `This exact file is what your client gets: ${a.data.name}. The report in Anthus stays as it is, and earlier versions are kept.` }),
    frame,
    needs && h("p", { class: "note", id: "final-signoff" }, icon("waiting"), signed
      ? "This report was signed for its Anthus version. Your client will be asked to approve this PDF on the job's client link; until then it shows Awaiting sign-off."
      : "Your company requires sign-off. Your client will be asked to approve this PDF on the job's client link; until then it shows Awaiting sign-off."),
    h("div", { class: "search" }, h("label", { for: "final-to", text: "Client's email" }), to),
    h("div", { class: "search" }, h("label", { for: "final-note", text: "Note (optional)" }), note),
    err, h("div", { class: "actions" }, go));
  go.onclick = async () => {
    err.hidden = true;
    busy = true; go.disabled = true; go.textContent = "Sending…";
    try {
      const got = await api.deliver(team().id, r.id, { attachment: a.id, to: to.value, note: note.value, tzOffset: new Date().getTimezoneOffset() });
      // A draft delivered becomes submitted, as Send does (through /push, the phones' way).
      const live = report(r.id);
      if (live && !isSubmitted(live)) {
        const now = Date.now(), data = { ...live.data, status: "submitted", submittedAt: now, updatedAt: now };
        try { const p = await api.push(team().id, [{ kind: "report", id: live.id, data, base: live.seq || 0 }]); const sv = (p.saved || [])[0]; if (sv) putRecord({ ...live, data, seq: sv.seq }); } catch { /* the delivery stands; the status catches up on the next save */ }
      }
      delivered.all = [got.delivery, ...(delivered.all || [])];
      busy = false; d.close();
      const said = got.delivery.state === "awaiting_signoff" ? "Sent. It shows Awaiting sign-off until your client approves it on the link." : "Sent to your client.";
      announce(said); notice(said); route.redraw("delivered-h");
    } catch (e) {
      busy = false; go.disabled = false; go.textContent = "Send this PDF";
      err.hidden = false; err.textContent = e.kind === "offline" ? "You're offline. Nothing was sent." : e.message;
    }
  };
  document.body.appendChild(d); d.showModal(); to.focus();
  go.disabled = true; go.textContent = "Getting the PDF…";
  try { url = URL.createObjectURL(await api.file(store.teamId, a.data.fileName)); frame.src = url; go.disabled = false; go.textContent = "Send this PDF"; }
  catch (e) { frame.replaceWith(h("p", { class: "error", text: "The PDF couldn't be shown. " + (e.message || "") })); go.disabled = true; }
}

/// The Team only panel's "Edited copies" part.
export function attachments(r, route) {
  const list = attachmentsOf(r.id);
  const input = h("input", { type: "file", id: "attach-file", accept: ".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document", hidden: true,
    onchange: (ev) => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (f) attach(r, f, route); } });
  const rows = list.map((a) => h("li", { class: "note-item attach-item", id: `attach-${a.id}` },
    h("p", { class: "note-text" }, h("strong", { text: a.data.name || a.data.fileName })),
    h("p", { class: "item-meta", text: [what(a), size(Number(a.data.size) || 0), a.data.addedByName, a.data.createdAt ? when(Number(a.data.createdAt)) : ""].filter(Boolean).join(" · ") }),
    confirmGone.id === a.id
      ? h("div", { class: "confirm", role: "group", "aria-label": "Remove this edited copy?" },
          h("p", { text: "Remove this edited copy? The report itself stays as it is." }),
          h("div", { class: "actions" },
            h("button", { class: "btn btn-danger", type: "button", id: `attach-remove-yes-${a.id}`, onclick: () => remove(a, route) }, "Remove"),
            h("button", { class: "btn btn-outline", type: "button", id: `attach-remove-no-${a.id}`, onclick: () => { confirmGone.id = ""; route.redraw(`attach-remove-${a.id}`); } }, "Keep it")))
      : h("div", { class: "actions" },
          a.data.mime === KINDS.pdf && canChange() && h("button", { class: "btn btn-outline", type: "button", id: `attach-final-${a.id}`, onclick: () => useAsFinal(a, r, route) }, "Use as final report"),
          h("button", { class: "btn btn-text", type: "button", id: `attach-get-${a.id}`, onclick: (ev) => save(a, ev.currentTarget) }, "Download"),
          canDeleteWork() && h("button", { class: "btn btn-text", type: "button", id: `attach-remove-${a.id}`, onclick: () => { confirmGone.id = a.id; route.redraw(`attach-remove-no-${a.id}`); } }, "Remove"))));
  return h("section", { class: "attachments", id: "attachments", "aria-labelledby": "attach-h" },
    h("h3", { id: "attach-h", text: `Edited copies (${list.length})` }),
    h("p", { class: "muted small", text: "A Word file edited outside Anthus, or a final PDF, kept with this report for your team. Attaching changes nothing for your client; a PDF can be sent as the final report with Use as final report." }),
    list.length ? h("ul", { class: "notes" }, rows) : null,
    canChange() && h("button", { class: "btn btn-outline", type: "button", id: "attach-add", onclick: () => input.click() }, "Attach a file"),
    input);
}
