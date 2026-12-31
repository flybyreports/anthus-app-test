// "Download Word (.docx)": the report as an editable Word document, the same file the Android app's Word copy makes
// (DocxExporter.kt), in the report's look: a Step 2 preset (Photo report, Inspection report, Insurance documentation,
// each with or without Full-width photos) when the report's `style` is one, laid out from the same plan as the PDF
// (pdf/preset.js); otherwise the classic copy, whatever the classic look. No look has a cover page in Word, as on the
// phones. Edit in Google Docs (gdocs.js) uploads this same file. A real document: named styles
// in Arial, real bulleted lists, photos as inline pictures with their captions, two across in plain tables whose rows
// never split, a header with the company's name and a footer with the report's name and the page number.
// It is an editable copy, so the sign-off signature is left out (the sign-off sentence stays).
//
// What goes in comes from the same model as the office's PDF (pdf/make.js: blocks, photos, company look, the line
// under each photo), so the Word file holds what the PDF holds. The line under a photo is the phones' client-copy line
// (`clientLine` in make.js), as in the phones' Word copies. On top of it this applies the phone's rule for what a
// client copy shows (ClientBlocks): no empty headings, text or lists, no unanswered checklist lines, and no heading
// with nothing under it. Making the file never changes the report and never marks it sent or submitted.
//
// The file is put together here in the browser: Word's format is a zip of XML parts, written below with no library
// (stored, not compressed: the photos are JPEG already).

import { model, newAssets, jpeg } from "./pdf/make.js";
import { STANDARD } from "./pdf/look.js";
import { visible, listItems, plan, photoRefs, stampFor, evidenceFacts } from "./pdf/preset.js";
import { printedTotals, hasOptional, totals, money, percent, discountLabel, itemSub } from "./estimate.js";
import { singleInSection } from "./pdf/layout.js";
export { visible };

const EMU = 914400;                           // Word's units per inch
// Page and margins in twentieths of a point: US Letter, 0.75 inch all round.
const PAGE_W = 12240, PAGE_H = 15840, MARGIN = 1080, TEXT_W = PAGE_W - 2 * MARGIN;
// The longest side a photo is stored at: sharp at full width in print, never made bigger than it is.
export const PHOTO_MAX_PX = 2000;
// Sizes in half-points, as Word counts them.
const TITLE_SZ = 44, H1_SZ = 28, H2_SZ = 26, BODY_SZ = 22, CAPTION_SZ = 20, META_SZ = 19;
const META_INK = "595959";                    // gray for metadata: 7:1 against white, clear in print
// A section's only photo (owner's report review, 31 Dec 2026): the text width, no taller than 40% of the usable page
// height (9.5 inches between the margins), shape kept, at the left; its caption under it.
const SINGLE_W = TEXT_W / 1440, SINGLE_H = 3.8;      // never enlarged past 150 dots to the inch either
export const NOTE = "Editable copy of the report created in Anthus.";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NS_WP = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

// The company's report color made dark enough to read as words on white: the phone's ReportColour.ink, in whole
// numbers as the phone works it out, so the hex written is the phone's to the digit.
function accentHex(colour) {
  const h = String(colour ?? "").trim().replace(/^#/, "");
  const rgb = /^[0-9a-fA-F]{6}$/.test(h) ? parseInt(h, 16) : parseInt(STANDARD, 16);
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  const lum = (v) => { const lin = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255); };
  const contrastWhite = (v) => 1.05 / (lum(v) + 0.05);
  let out = rgb, k = 1.0;
  while (contrastWhite(out) < 4.5 && k > 0.05) {
    k -= 0.05;
    out = (Math.trunc(r * k) << 16) | (Math.trunc(g * k) << 8) | Math.trunc(b * k);
  }
  return out.toString(16).toUpperCase().padStart(6, "0");
}

// What a client copy shows (the phone's ClientBlocks: no empty headings, text or lists, no unanswered checklist lines, no
// heading with nothing under it) is `visible` in pdf/preset.js, shared with the presets' PDF.

// A paragraph of words that must stay on the page with the first photos after it: it follows a heading (or another such
// paragraph) and the next thing after the run of paragraphs is photos (owner's report review, 31 Dec 2026: no heading or
// caption left alone at the foot of a page). `parts`: [{ t: "heading" | "text" | "photos" | ... }].
function keepsWithPhotos(parts, k) {
  let a = k;
  while (a > 0 && parts[a - 1].t === "text") a--;
  if (a === 0 || parts[a - 1].t !== "heading") return false;
  let b = k;
  while (b + 1 < parts.length && parts[b + 1].t === "text") b++;
  return !!parts[b + 1] && parts[b + 1].t === "photos";
}

// A section's only photo narrower than the text width (its height capped) is centered, its caption and capture line
// centered under it at the photo's width, at least 160 pt (owner's follow-up, 31 Dec 2026). `pictureXml` is the picture's
// paragraph; returns { picture, o } where `o` are the paragraph options for the lines under it ({} when it spans the width).
function centerSingle(pictureXml) {
  const cx = Number((/<wp:extent cx="(\d+)"/.exec(pictureXml) || [])[1] || 0), w = Math.round(cx / EMU * 1440);
  if (!cx || w >= TEXT_W - 10) return { picture: pictureXml, o: {} };
  const inset = Math.max(0, Math.trunc((TEXT_W - Math.max(w, 160 * 20)) / 2));
  return { picture: pictureXml.replace("</w:pPr>", '<w:jc w:val="center"/></w:pPr>'), o: { align: "center", inset } };
}

// The document so far with its last paragraph (in a table, the last one of its last row) set to keep with the next.
function keepLastWithNext(xml) {
  const at = Math.max(xml.lastIndexOf("<w:p>"), xml.lastIndexOf("<w:p "));
  if (at < 0) return xml;
  const end = xml.indexOf("</w:p>", at);
  const p = xml.slice(at, end);
  if (p.includes("<w:keepNext/>")) return xml;
  let q;
  if (p.includes("<w:pPr>")) {
    const style = /^<w:p[^>]*><w:pPr>(<w:pStyle [^>]*\/>)?/.exec(p);
    q = style ? p.slice(0, style[0].length) + "<w:keepNext/>" + p.slice(style[0].length) : p;
  } else q = p.replace(/^<w:p([^>]*)>/, "<w:p$1><w:pPr><w:keepNext/></w:pPr>");
  return xml.slice(0, at) + q + xml.slice(end);
}

// ---- Pieces of the document, as the phone writes them ----
function runs(text, o = {}) {
  return String(text).split("\n").map((line, i) => {
    const rpr = (o.bold ? "<w:b/>" : "") + (o.caps ? "<w:caps/>" : "") + (o.color ? `<w:color w:val="${o.color}"/>` : "") +
      (o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : "");
    return (i > 0 ? "<w:r><w:br/></w:r>" : "") + `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`;
  }).join("");
}
// `level` 1 is a list item under another (the presets' Findings at a glance); `runs` replaces the text with ready-made runs.
function para(text, o = {}) {
  const spacing = o.before == null && o.after == null ? "" : "<w:spacing" + (o.before != null ? ` w:before="${o.before}"` : "") + (o.after != null ? ` w:after="${o.after}"` : "") + "/>";
  const level = o.level || 0;
  const ppr = (o.style ? `<w:pStyle w:val="${o.style}"/>` : "") + (o.keepNext ? "<w:keepNext/>" : "") +
    // The list is named on the paragraph as well as in its style, which every editor reads.
    (o.bullet ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>` : "") + spacing +
    (o.bullet && level > 0 ? `<w:ind w:left="${360 * (level + 1)}" w:hanging="360"/>` : "") +
    (o.inset ? `<w:ind w:left="${o.inset}" w:right="${o.inset}"/>` : "") + (o.align ? `<w:jc w:val="${o.align}"/>` : "");
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${o.runs != null ? o.runs : runs(text, o)}</w:p>`;
}
// A picture placed in the text (inline, never floating), `inches` wide, kept with the caption under it.
function picture(relId, n, inches, ratio) {
  const cx = Math.trunc(inches * EMU), cy = Math.trunc(inches * ratio * EMU);
  return '<w:p><w:pPr><w:pStyle w:val="Picture"/><w:keepNext/></w:pPr><w:r><w:drawing>' +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>";
}

function styles(accent) {
  const sz = (n) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`;
  const pStyle = (id, name, ppr, rpr, o = {}) => {
    const basedOn = o.basedOn === undefined ? "Normal" : o.basedOn;
    return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>` + (basedOn ? `<w:basedOn w:val="${basedOn}"/>` : "") +
      (o.next ? `<w:next w:val="${o.next}"/>` : "") + "<w:qFormat/>" +
      `<w:pPr>${ppr}${o.heading != null ? `<w:outlineLvl w:val="${o.heading}"/>` : ""}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  };
  return XML + `<w:styles ${NS_W}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>${sz(BODY_SZ)}` +
    '<w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>${sz(BODY_SZ)}</w:rPr></w:style>` +
    pStyle("Title", "Title", '<w:keepNext/><w:spacing w:before="0" w:after="60"/>', `<w:b/>${sz(TITLE_SZ)}`) +
    pStyle("Subtitle", "Subtitle", '<w:keepNext/><w:spacing w:before="0" w:after="120"/>', `<w:color w:val="404040"/>${sz(H2_SZ)}`) +
    pStyle("Heading1", "heading 1", '<w:keepNext/><w:keepLines/><w:spacing w:before="280" w:after="100"/>', `<w:b/><w:color w:val="${accent}"/>${sz(H1_SZ)}`, { next: "Normal", heading: 0 }) +
    pStyle("Heading2", "heading 2", '<w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="80"/>', `<w:b/>${sz(H2_SZ)}`, { next: "Normal", heading: 1 }) +
    pStyle("Caption", "caption", '<w:keepNext/><w:spacing w:before="40" w:after="20"/>', `<w:b/>${sz(CAPTION_SZ)}`) +
    pStyle("Metadata", "Metadata", '<w:spacing w:before="0" w:after="200"/>', `<w:color w:val="${META_INK}"/>${sz(META_SZ)}`) +
    pStyle("Picture", "Picture", '<w:spacing w:before="60" w:after="40"/>', "") +
    pStyle("ListBullet", "List Bullet", '<w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/><w:ind w:left="360" w:hanging="360"/>', "") +
    pStyle("Header", "header", '<w:spacing w:after="0"/>', `<w:color w:val="${META_INK}"/>${sz(META_SZ)}`) +
    pStyle("Footer", "footer", `<w:tabs><w:tab w:val="right" w:pos="${TEXT_W}"/></w:tabs><w:spacing w:after="0"/>`, `<w:color w:val="${META_INK}"/>${sz(META_SZ)}`) +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    "</w:styles>";
}
// One bulleted list: a round bullet in the report color; the presets add a second level (a dash, in gray).
const numbering = (accent, twoLevels = false) => XML + `<w:numbering ${NS_W}>` +
  `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="${twoLevels ? "multilevel" : "singleLevel"}"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/>` +
  '<w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr>' +
  `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="${accent}"/></w:rPr></w:lvl>` +
  (twoLevels ? '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="–"/><w:lvlJc w:val="left"/>' +
    `<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="${META_INK}"/></w:rPr></w:lvl>` : "") +
  "</w:abstractNum>" +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
// Footer: the report's name on the left, "Page N" on the right (an automatic page number).
const footer = (name) => XML + `<w:ftr ${NS_W} ${NS_R}><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>${runs(name)}<w:r><w:tab/></w:r>` +
  '<w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
  '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
// Header: the company's name on pages after the first (the first has its own heading); empty for the first page's.
const header = (text) => XML + `<w:hdr ${NS_W} ${NS_R}><w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr>` + (text ? runs(text, { caps: true }) : "") + "</w:p></w:hdr>";

// The name the phone gives the file: the report's printed title, without the letters a file name cannot hold.
export const docxName = (title) => ((String(title || "").replace(/[/\\?%*|"<>:]/g, "-").trim()) || "Report") + ".docx";

// The photo for the copy: never more than PHOTO_MAX_PX on its long side, never made bigger (the size jpeg() makes).
function copySize(a) {
  const scale = Math.min(1, PHOTO_MAX_PX / Math.max(a.w, a.h));
  return { w: Math.max(1, Math.round(a.w * scale)), h: Math.max(1, Math.round(a.h * scale)) };
}

// The estimate, like the PDF (layout.js estimate; Android's DocxExporter.estimate): a plain two-column table the full text
// width, each item with its quantity × unit price (and "Optional") in a smaller muted line under it and its amount on the
// right, a thin rule under each item and no vertical lines; then Subtotal, the discount and Tax rows when there are any,
// the bold Total, "With all optional items" while the client has not chosen; "Good until <date>" and the terms under the
// table. Simple table markup (no nested tables, nothing floating), so it stays editable and comes through Google Docs.
// Left out while the company has estimates off.
const AMOUNT_W = 2040;                         // the amount column: 90 pt and the 12 pt gap, as on the PDF
function estimateXml(m, b) {
  const e = b.estimate;
  if (!m.estimatesOn || !e || !e.items.length) return "";
  const t = printedTotals(e);
  const itemW = TEXT_W - AMOUNT_W;
  const RULE = '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>';
  // One row: the words on the left (`sub` under them), the amount on the right. Rows never split across a page.
  const row = (left, right, o = {}) => {
    // Every row keeps with the next, so Word and Google Docs keep the estimate together when it fits a page and never
    // leave the total alone (the PDF's rule; a longer one breaks where it must).
    const run = { bold: o.bold, size: o.size, color: o.color, keepNext: true };
    const space = o.rule ? { before: 60, after: 60 } : { before: 30, after: 30 };
    const cell = (w, inner) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${o.rule ? `<w:tcBorders>${RULE}</w:tcBorders>` : ""}</w:tcPr>${inner}</w:tc>`;
    const leftXml = o.sub ? para(left, { ...run, before: space.before, after: 0 }) + para(o.sub, { size: META_SZ - 1, color: META_INK, before: 0, after: space.after, keepNext: true })
      : para(left, { ...run, ...space });
    return "<w:tr><w:trPr><w:cantSplit/></w:trPr>" + cell(itemW, leftXml) + cell(AMOUNT_W, para(right, { ...run, ...space, align: "right" })) + "</w:tr>";
  };
  // A long estimate (more than 15 items, about where the PDF's runs past a page) starts with a column header row,
  // "Item" and "Amount" in the muted label style, marked to repeat at the top of each page the table runs on to.
  let rows = e.items.length > 15 ? '<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' +
    `<w:tc><w:tcPr><w:tcW w:w="${itemW}" w:type="dxa"/><w:tcBorders>${RULE}</w:tcBorders></w:tcPr>${para("Item", { style: "Metadata", before: 0, after: 40, keepNext: true })}</w:tc>` +
    `<w:tc><w:tcPr><w:tcW w:w="${AMOUNT_W}" w:type="dxa"/><w:tcBorders>${RULE}</w:tcBorders></w:tcPr>${para("Amount", { style: "Metadata", before: 0, after: 40, keepNext: true, align: "right" })}</w:tc></w:tr>` : "";
  e.items.forEach((it, n) => { rows += row(it.what, t.amounts[n] !== null ? money(t.amounts[n]) : "", { sub: itemSub(e, it), rule: true }); });
  const small = { size: CAPTION_SZ, color: META_INK };
  if (t.hasTax || t.hasDiscount) rows += row("Subtotal", money(t.subtotal), small);
  if (t.hasDiscount) rows += row(discountLabel(e.discount), "-" + money(t.discount), small);
  if (t.hasTax) rows += row(`Tax ${percent(e.taxBasisPoints || 0)}`, money(t.tax), small);
  rows += row("Total", money(t.total), { bold: true, size: H2_SZ });
  if (hasOptional(e) && e.chosen === null) rows += row("With all optional items", money(totals(e.items, e.taxBasisPoints, e.discount).total), small);
  const none = (side) => `<w:${side} w:val="nil"/>`;
  let out = para("Estimate", { style: "Heading2", keepNext: true }) +
    `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(none).join("")}</w:tblBorders>` +
    '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>' +
    '<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>' +
    `<w:tblGrid><w:gridCol w:w="${itemW}"/><w:gridCol w:w="${AMOUNT_W}"/></w:tblGrid>${rows}</w:tbl>`;
  if (e.goodUntil) out += para(e.goodUntil, { style: "Metadata", before: 80, after: 60 });
  if (e.terms && e.terms.trim()) out += para("Terms", { bold: true, size: META_SZ, color: META_INK, keepNext: true, before: e.goodUntil ? 0 : 80, after: 20 }) + para(e.terms.trim(), { style: "Metadata" });
  // A paragraph after the table, so whatever comes next never joins it (Word and Docs merge tables that touch).
  if (!e.goodUntil && !(e.terms && e.terms.trim())) out += para("", { after: 0 });
  return out;
}

// The body of a Step 2 preset, from the same plan as the PDF (pdf/preset.js; Android's DocxExporter presetBody).
// `nextPic` numbers each picture; `addMedia` stores its bytes. Returns the body's XML.
async function presetBody(m, assets, blocks, nextPic, addMedia) {
  const preset = m.preset.preset, p = plan(preset, blocks), fullWidth = p.fullWidth(m.preset.fullWidth);   // one photo: always full width
  const cols = fullWidth ? 1 : 2, cell = TEXT_W / cols;
  // The widest a picture may be in its cell and the tallest: a square box two across, as on the PDF. Never wider than
  // the photo's own dots allow at 150 to the inch.
  const boxW = fullWidth ? 7.0 : 3.35, boxH = fullWidth ? 5.5 : 3.35;
  const sized = (size, w0, h0) => { const ratio = size.h / Math.max(size.w, 1); let w = Math.min(w0, size.w / 150); if (w * ratio > h0) w = h0 / ratio; return w; };
  // `whole`: the box's width whatever the photo's own dots (a section's only photo spans the text width).
  const photoXml = async (c, w0, h0, whole = false) => {
    const a = c.photo.key ? assets.map.get(c.photo.key) : null;
    if (!a) return null;
    const size = copySize(a);
    const bytes = await jpeg(assets, c.photo.key, PHOTO_MAX_PX, 0.85);
    const n = nextPic();
    const [rel, ratio] = addMedia(bytes, false, size.w, size.h);
    return picture(rel, n, whole ? Math.min(w0, h0 / ratio, size.w / 150) : sized(size, w0, h0), ratio);
  };
  const table = (widths, cells, border = false) => `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((x, y) => x + y, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    (border ? '<w:tblBorders><w:bottom w:val="single" w:sz="4" w:color="D9D9D9"/></w:tblBorders>' : "") +
    "</w:tblPr><w:tblGrid>" + widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("") + "</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>" +
    widths.map((w, k) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${cells[k] || "<w:p/>"}</w:tc>`).join("") + "</w:tr></w:tbl>";
  let out = "";
  p.parts.forEach((part, k) => { part.keep = part.t === "text" && keepsWithPhotos(p.parts, k); });
  for (const part of p.parts) {
    if (part.t === "heading") out += para(part.text, { style: "Heading1" });
    else if (part.t === "text") out += para(part.text, { keepNext: part.keep });
    else if (part.t === "bullets") { for (const item of listItems(part.block)) out += para(item, { style: "ListBullet", bullet: true }); }
    else if (part.t === "glance") {
      out += para("Findings at a glance", { style: "Heading1" });
      for (const e of part.entries) {
        const refs = photoRefs(e.photoNumbers);
        out += para("", { style: "ListBullet", bullet: true, keepNext: e.items.length > 0, runs: runs(e.heading, { bold: true }) + (refs ? runs(`  ·  ${refs}`, { color: META_INK }) : "") + (e.finding ? runs(`  —  ${e.finding}`) : "") });
        for (const item of e.items) out += para(item, { style: "ListBullet", bullet: true, level: 1 });
      }
    } else if (part.t === "photos" && preset === "insurance") {
      for (const c of part.cells) {
        // Evidence N, then the photo with its caption and capture details beside it (or under it, full width). One item
        // never splits across a page: the heading keeps with the next, every paragraph inside keeps with the next but the
        // item's last, and table rows never split, so Word and Google Docs move the whole item to the next page.
        const facts = evidenceFacts(c.photo, m.job), cap = String(c.block.text || "").trim();
        const single = part.single && !fullWidth;      // a section's only photo: across the page, as full width
        const pictureXml = single ? await photoXml(c, SINGLE_W, SINGLE_H, true) : await photoXml(c, fullWidth ? 7.0 : 4.2, fullWidth ? 5.9 : 4.15);
        if (!pictureXml) continue;
        out += para(`Evidence ${c.number}`, { style: "Heading2", before: 240, keepNext: true });
        const fact = ([k, v], last) => para(k, { style: "Metadata", after: 0, keepNext: true }) + para(v, { size: CAPTION_SZ, after: 80, keepNext: !last });
        if (fullWidth || single) {
          // The photo across the page, the caption, then the details three across in a plain table, as on the PDF.
          const ctr = single ? centerSingle(pictureXml) : { picture: pictureXml, o: {} };
          out += ctr.picture + (cap ? para(cap, { after: 100, keepNext: true, ...ctr.o }) : "");
          const colW = Math.trunc(TEXT_W / 3), widths = [colW, colW, TEXT_W - 2 * colW];
          const rows = [];
          for (let k = 0; k < facts.length; k += 3) rows.push(facts.slice(k, k + 3));
          out += `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
            '<w:tblBorders><w:bottom w:val="single" w:sz="4" w:color="D9D9D9"/></w:tblBorders>' +
            '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="144" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
            widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("") + "</w:tblGrid>" +
            rows.map((r, ri) => "<w:tr><w:trPr><w:cantSplit/></w:trPr>" + widths.map((w, k) =>
              `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${r[k] ? fact(r[k], ri === rows.length - 1) : "<w:p/>"}</w:tc>`).join("") + "</w:tr>").join("") +
            "</w:tbl>";
        } else {
          const details = (cap ? para(cap, { after: 100, keepNext: true }) : "") + facts.map((f, k) => fact(f, k === facts.length - 1)).join("");
          const left = Math.trunc(TEXT_W * 0.62);
          out += table([left, TEXT_W - left], [pictureXml.replace("<w:keepNext/>", ""), details], true);
        }
      }
    } else if (part.t === "photos") {
      const cells = [], single = part.single && !fullWidth;
      for (const c of part.cells) {
        const pictureXml = single ? await photoXml(c, SINGLE_W, SINGLE_H, true) : await photoXml(c, boxW, boxH);
        if (!pictureXml) continue;
        const cap = String(c.block.text || "").trim();
        const ctr = single ? centerSingle(pictureXml) : { picture: pictureXml, o: {} };
        cells.push((c.label != null ? para(c.label, { bold: true, size: CAPTION_SZ, color: "404040", keepNext: true, after: 40 }) : "") + ctr.picture +
          para(`Photo ${c.number}` + (cap ? ` · ${cap}` : ""), { style: "Caption", ...ctr.o }) + para(stampFor(c), { style: "Metadata", ...ctr.o }));
      }
      // Two equal cells to a row, the last photo alone at the same width on the left; one column when full width.
      if (fullWidth || single) out += cells.join("");
      else for (let k = 0; k < cells.length; k += cols) out += table(Array(cols).fill(cell), cells.slice(k, k + cols));
    } else if (part.t === "other") out += estimateXml(m, part.block);
  }
  return out;
}

// Writes the Word file from the PDF's model (make.js `model`). Returns { files, title } where files are the zip's parts.
export async function parts(m, assets) {
  const accent = accentHex(m.colour);
  const company = String(m.company || "");
  const blocks = visible(m.blocks, { estimatesOn: m.estimatesOn });
  const titleBlock = blocks.find((b) => b.kind === "title");
  const printedTitle = String((titleBlock && titleBlock.text) || "").trim() || String(m.reportTitle || "").trim() || "Report";
  const media = [];      // [name in the document, bytes]
  const addMedia = (bytes, png, w, h) => {
    media.push([`image${media.length + 1}.${png ? "png" : "jpg"}`, bytes]);
    return [`rImg${media.length}`, h / Math.max(w, 1)];
  };
  let body = "", pic = 0;

  const jobName = String((m.job && m.job.name) || "").trim();
  const split = !!jobName && printedTitle.startsWith(jobName + " · ") && printedTitle.length > jobName.length + 3;
  const preset = m.preset ? m.preset.preset : null;
  let hasLogo = false;
  if (m.logo) {
    const a = assets.map.get(m.logo.key);
    if (a && a.blob) {
      const [rel, ratio] = addMedia(new Uint8Array(await a.blob.arrayBuffer()), true, a.w, a.h); pic += 1;
      body += picture(rel, pic, Math.min(1.6, (preset ? 0.5 : 0.6) / ratio), ratio);
      hasLogo = true;
    }
  }
  // A preset prints the logo, or the company's name when there is no logo.
  if (company.trim() && (!preset || !hasLogo)) body += para(company, { bold: true, color: accent, size: META_SZ, caps: true, after: 60 });
  body += para(split ? printedTitle.slice(jobName.length + 3) : printedTitle, { style: "Title" });
  if (split) body += para(jobName, { style: "Subtitle" });
  const facts = [["Address", (m.job && m.job.address) || ""], ["Date", m.dateLong], ["Visit date", m.visitDate ? m.visitDate.long : ""], ["Prepared by", m.preparedBy || ""], ["Client", (m.job && m.job.contactName) || ""]]
    .filter((f) => String(f[1]).trim());
  if (preset) {
    // The job's details as stacked labels in a plain two-column table that wraps, as on the PDF.
    const details = ["Address", "Date", "Visit date", "Client", "Prepared by"].map((k) => facts.find((f) => f[0] === k)).filter(Boolean);
    if (details.length) {
      const cell = TEXT_W / 2;
      body += `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
        '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="D9D9D9"/><w:bottom w:val="single" w:sz="4" w:color="D9D9D9"/></w:tblBorders>' +
        '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
        `<w:tblGrid><w:gridCol w:w="${cell}"/><w:gridCol w:w="${cell}"/></w:tblGrid>`;
      for (let k = 0; k < details.length; k += 2) {
        body += "<w:tr><w:trPr><w:cantSplit/></w:trPr>";
        for (let c = 0; c < 2; c++) {
          const f = details[k + c];
          body += `<w:tc><w:tcPr><w:tcW w:w="${cell}" w:type="dxa"/></w:tcPr>` + (f ? para(f[0], { style: "Metadata", before: 80, after: 0 }) + para(f[1], { after: 80 }) : "<w:p/>") + "</w:tc>";
        }
        body += "</w:tr>";
      }
      body += "</w:tbl>";
    }
  }
  // The facts as stacked "Label: value" lines that wrap, the labels in bold.
  else if (facts.length) body += '<w:p><w:pPr><w:spacing w:after="160"/></w:pPr>' +
    facts.map((f, k) => (k > 0 ? "<w:r><w:br/></w:r>" : "") + runs(`${f[0]}: `, { bold: true, size: CAPTION_SZ }) + runs(f[1], { size: CAPTION_SZ })).join("") + "</w:p>";
  body += para(NOTE, { style: "Metadata" });
  if (preset) body += await presetBody(m, assets, blocks, () => ++pic, addMedia);

  // Photo numbers: counted over the photos the copy prints, so a photo whose picture could not be read keeps its number.
  const numbers = new Map();
  { let n = 0; for (const b of blocks) if (b.kind === "photo") numbers.set(b, ++n); }
  const rest = preset ? [] : blocks.filter((b) => b.kind !== "title" && b.kind !== "meta");
  const restParts = rest.map((b) => ({ t: b.kind === "paragraph" ? "text" : b.kind === "photo" ? "photos" : b.kind }));
  for (let i = 0; i < rest.length; i++) {
    const b = rest[i], t = String(b.text || "").trim();
    if (b.kind === "heading") { if (t) body += para(t, { style: "Heading1" }); }
    else if (b.kind === "paragraph") { if (t) body += para(t, { keepNext: keepsWithPhotos(restParts, i) }); }
    else if (b.kind === "estimate") body += estimateXml(m, b);
    // Unanswered checklist lines are left out, as on the PDF.
    else if (b.kind === "bullets") { for (const item of listItems(b)) body += para(item, { style: "ListBullet", bullet: true }); }
    else if (b.kind === "photo") {
      // Photos in a row go two across in a plain table, each with its caption underneath.
      let n = 0;
      while (i + n < rest.length && rest[i + n].kind === "photo") n++;
      const run = rest.slice(i, i + n), cells = [];
      for (const pb of run) {
        const p = pb.photo, a = p && p.key ? assets.map.get(p.key) : null;
        if (!a) continue;
        const size = copySize(a);
        const bytes = await jpeg(assets, p.key, PHOTO_MAX_PX, 0.85);
        pic += 1;
        const [rel, ratio] = addMedia(bytes, false, size.w, size.h);
        // A section's only photo spans the text width, no taller than 40% of the page; otherwise one photo is 5 inches.
        const single = run.length === 1 && singleInSection(rest, i);
        const wide = single ? SINGLE_W : run.length === 1 ? 5.0 : 3.25, most = single ? SINGLE_H : 4.2;
        let w = wide * ratio > most ? most / ratio : wide;           // tall photos are kept to a sensible height
        if (single) w = Math.min(w, size.w / 150);                    // never enlarged past 150 dots to the inch
        const cap = String(pb.text || "").trim();
        const ctr = single ? centerSingle(picture(rel, pic, w, ratio)) : { picture: picture(rel, pic, w, ratio), o: {} };
        cells.push(ctr.picture + para(`Photo ${numbers.get(pb) || 0}` + (cap ? ` · ${cap}` : ""), { style: "Caption", ...ctr.o }) + para(p.clientLine ?? p.stamp, { style: "Metadata", ...ctr.o }));
      }
      if (cells.length === 1) body += cells[0];
      else for (let k = 0; k < cells.length; k += 2) {
        // Two equal cells; the row never splits across pages and has no set height. An unpaired last photo keeps the
        // same width, at the left.
        const cell = TEXT_W / 2;
        body += `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>` +
          `<w:tblGrid><w:gridCol w:w="${cell}"/><w:gridCol w:w="${cell}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>`;
        for (let c = 0; c < 2; c++) body += `<w:tc><w:tcPr><w:tcW w:w="${cell}" w:type="dxa"/></w:tcPr>${cells[k + c] || "<w:p/>"}</w:tc>`;
        body += "</w:tr></w:tbl>";
      }
      i += n - 1;
    }
  }
  // The sign-off sentence, without the signature picture (this is the editable copy).
  const so = m.signoff;
  if (so) {
    body += para("Sign-off", { style: "Heading1" });
    // An approval on the report link has no signature, so the copy does not point to one.
    body += para(so.link ? `Approved by ${so.name} on the report link, ${so.when}.` : `Approved by ${so.who || so.name} on ${so.when}. The signature is on the PDF.`, { size: CAPTION_SZ });
  }

  // The optional report footer (owner's report review, 31 Dec 2026): the company's contact details that are set, at the
  // end. No QR code in the Word copy.
  if (m.footer && m.footer.details.length) {
    // The line never goes alone onto a page of its own: the last paragraph before it keeps with the next, so Word and
    // Google Docs move the line with the last block (an estimate's rows already keep with each other).
    body = keepLastWithNext(body);
    // (A thin rule above the first line: pBdr sits before spacing in the paragraph's properties, as Word expects.)
    // Always one compact line, "Company · phone · email · website" (owner, 31 Dec 2026): the Word copy never has a QR code,
    // so it prints as the PDF does without a client link.
    const lines = [[String(m.footer.company || "").trim(), ...m.footer.details].filter(Boolean).join(" · ")];
    lines.forEach((x, k) => {
      const p = para(x, { style: "Metadata", before: k === 0 ? 360 : 0, after: k === lines.length - 1 ? 0 : 20, keepNext: k < lines.length - 1 });
      body += k === 0 ? p.replace("<w:spacing", '<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="D9D9D9"/></w:pBdr><w:spacing') : p;
    });
  }

  // The company's name at the top of every page after the first, when there is one; the first page has its own.
  const hasHeader = !!company.trim();
  const sect = "<w:sectPr>" +
    (hasHeader ? '<w:headerReference w:type="default" r:id="rHdr"/><w:headerReference w:type="first" r:id="rHdrFirst"/>' : "") +
    '<w:footerReference w:type="default" r:id="rFtr"/><w:footerReference w:type="first" r:id="rFtr"/>' +
    `<w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="540" w:footer="540" w:gutter="0"/>` +
    "<w:titlePg/></w:sectPr>";
  const document = `${XML}<w:document ${NS_W} ${NS_R} ${NS_WP}><w:body>${body}${sect}</w:body></w:document>`;
  const docRels = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rStyles" Type="${REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rNumbering" Type="${REL}/numbering" Target="numbering.xml"/>` +
    `<Relationship Id="rFtr" Type="${REL}/footer" Target="footer1.xml"/>` +
    (hasHeader ? `<Relationship Id="rHdr" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rHdrFirst" Type="${REL}/header" Target="header2.xml"/>` : "") +
    media.map((x, k) => `<Relationship Id="rImg${k + 1}" Type="${REL}/image" Target="media/${x[0]}"/>`).join("") + "</Relationships>";
  const wml = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>' +
    `<Override PartName="/word/document.xml" ContentType="${wml}.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${wml}.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="${wml}.numbering+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="${wml}.footer+xml"/>` +
    (hasHeader ? `<Override PartName="/word/header1.xml" ContentType="${wml}.header+xml"/><Override PartName="/word/header2.xml" ContentType="${wml}.header+xml"/>` : "") +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const rels = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
  // The document's own title (shown by Word and Docs as the file's title), and who made it.
  const core = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:title>${esc(printedTitle)}</dc:title>${hasHeader ? `<dc:creator>${esc(company)}</dc:creator>` : ""}</cp:coreProperties>`;

  const files = [["[Content_Types].xml", types], ["_rels/.rels", rels], ["docProps/core.xml", core], ["word/document.xml", document],
    ["word/_rels/document.xml.rels", docRels], ["word/styles.xml", styles(accent)], ["word/numbering.xml", numbering(accent, !!preset)], ["word/footer1.xml", footer(printedTitle)]];
  if (hasHeader) files.push(["word/header1.xml", header(company.trim())], ["word/header2.xml", header("")]);
  for (const [name, bytes] of media) files.push([`word/media/${name}`, bytes]);
  return { files, title: printedTitle };
}

// ---- A zip with its parts stored as they are ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export function zip(files, at = new Date()) {
  const enc = new TextEncoder();
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const day = ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const chunks = [], central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === "string" ? enc.encode(content) : content;
    const nameBytes = enc.encode(name), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true);
    head.setUint16(10, time, true); head.setUint16(12, day, true); head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, nameBytes.length, true); head.setUint16(28, 0, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x0800, true); dir.setUint16(10, 0, true);
    dir.setUint16(12, time, true); dir.setUint16(14, day, true); dir.setUint32(16, crc, true); dir.setUint32(20, data.length, true); dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true); dir.setUint32(42, offset, true);
    chunks.push(new Uint8Array(head.buffer), nameBytes, data);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dirSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

// The whole thing for one report: { bytes, name, missing } (missing: photos not uploaded from the phone yet, left out
// as they are from the PDF). Reads the report; never writes anything.
export async function makeDocx(reportId) {
  const assets = newAssets();
  const { m, missing } = await model(reportId, assets);
  const { files, title } = await parts(m, assets);
  return { bytes: zip(files), name: docxName(title), missing };
}

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export function save(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: DOCX_TYPE }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
