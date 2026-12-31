// "Edit in Google Docs" (owner, 31 Dec 2026): the report's Word copy (the same file as Download Word) becomes a Google Doc
// in the person's own Google Drive. Google's own popup asks for permission to make files (drive.file only: Anthus can
// see only files it made); the service swaps the one-time code and uploads the Word file, and answers with the Doc's link.
// Nothing about the person's Google account is kept by Anthus. The last Doc made from a report is remembered in this
// browser only, so pressing again offers it ("Open Google Doc") instead of making a copy each time ("New Google Doc copy").
// If Google can't take the report (too large, or refused), the person is offered Download Word.
import { api } from "./api.js";
import { store } from "./store.js";
import { h, icon, announce } from "./dom.js";
import { notice } from "./photos.js";

export const CLIENT_ID = "897088956482-49ru2jfk74a2vc6rbjadno9d6p3c2lbn.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
let ready = null;
/// Google's script, asked for once the report page shows, so the popup can open straight from the click.
export function warmGoogle() {
  if (ready) return ready;
  ready = new Promise((done, fail) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => done(window.google); s.onerror = () => { ready = null; fail(new Error("Google couldn't be reached.")); };
    document.head.appendChild(s);
  });
  return ready;
}
const KEY = (id) => `anthus-gdoc-${store.teamId}-${id}`;
const remembered = (id) => { try { return JSON.parse(localStorage.getItem(KEY(id)) || "null"); } catch { return null; } };
const toBase64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function make(r, button, fallback) {
  const label = button.lastChild.textContent;
  let google;
  try { google = window.google && window.google.accounts ? window.google : await warmGoogle(); }
  catch { return notice("Google couldn't be reached. Check your connection, or use Download Word."); }
  // The popup has to open from the click itself; the Word file is made while Google asks.
  const { makeDocx } = await import("./docx.js");
  const word = makeDocx(r.id);
  const client = google.accounts.oauth2.initCodeClient({ client_id: CLIENT_ID, scope: SCOPE, ux_mode: "popup", select_account: false,
    // Google's window can skip asking which account when it already has this one (people often use the same address);
    // Google ignores the hint otherwise.
    login_hint: (store.user && store.user.email) || undefined,
    callback: async (resp) => {
      if (!resp || !resp.code) { notice("Google Docs wasn't allowed, so nothing was made. You can use Download Word instead."); return; }
      button.disabled = true; button.lastChild.textContent = "Making the Google Doc…"; announce("Making the Google Doc…");
      try {
        const { bytes, name } = await word;
        const got = await api.googleDoc(store.teamId, { code: resp.code, name: name.replace(/\.docx$/i, ""), docx: toBase64(bytes) });
        try { localStorage.setItem(KEY(r.id), JSON.stringify({ url: got.url, at: Date.now() })); } catch { /* private browsing */ }
        window.open(got.url, "_blank", "noopener");
        announce("Google Doc made. It's a copy: edits there don't change this report.");
        notice("Google Doc made and opened. It's a copy in your Google Drive: edits there don't change this report.");
      } catch (e) {
        notice(`${e.message || "Google Docs couldn't make this one."}`);
        if (e.code === "too_large" || e.code === "google") fallback();
      } finally { button.disabled = false; button.lastChild.textContent = label; }
    },
    error_callback: () => notice("The Google window was closed, so nothing was made.") });
  client.requestCode();
}

/// The buttons: "Edit in Google Docs", or once one was made from this browser, "Open Google Doc" and "New Google Doc copy".
export function googleButtons(r, fallback) {
  warmGoogle().catch(() => {});
  const last = remembered(r.id);
  const makeBtn = h("button", { class: "btn btn-outline", type: "button", id: "google-doc", onclick: (ev) => make(r, ev.currentTarget, fallback) },
    icon("reports"), last ? "New Google Doc copy" : "Edit in Google Docs");
  if (!last) return [makeBtn];
  return [h("a", { class: "btn btn-outline", id: "google-doc-open", href: last.url, target: "_blank", rel: "noopener", title: "The Google Doc made from this report in this browser" }, icon("reports"), "Open Google Doc"), makeBtn];
}
