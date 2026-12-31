// Lays a report out on US Letter pages. This is a line-for-line port of the iPhone app's exporter
// (FlyBy/Services/PDFExporter.swift): same page, margins, header by style, facts strip, headings, paragraphs,
// bullets, photo rows filled by shape (photos are never cropped), captions, sign-off block and page foot.
// When the phone's exporter changes, change this the same way.
//
// It does not draw. It returns pages, each a list of simple instructions (text, rectangle, line, picture), which
// write.js turns into a PDF and paint.js draws on the screen for the preview, so the two always agree.
//
//   rect    { x, y, w, h, color, r }                         filled, corners rounded by r
//   line    { x0, x1, y, color, width }                      horizontal rule
//   text    { s, x, top, size, weight, color, kern, alpha }  one line; `top` is the top of its line box
//   check   { x, top, size, color }                          the tick in "On site ✓" (Roboto has no such letter)
//   image   { key, pixels, quality, x, y, w, h, clip: { x, y, w, h, r } }
// All numbers are points from the top left corner of the page.

import { parse, hex, ink, textOn, tint, STANDARD } from "./look.js";
import { plan, visible, presetHeader, presetBody } from "./preset.js";
import { printedTotals, hasOptional, totals, money, percent, discountLabel, itemSub } from "../estimate.js";

export const PAGE = { w: 612, h: 792 };
// The phone sets its text in the iPhone's system font. Its line is 1.193 times the type size, with the baseline
// 0.952 down; Roboto is laid out on the same grid so that lines, gaps and page breaks fall where the phone's do.
export const LINE = 1.193, ASCENT = 0.952, CHECK = 0.82;

const RULE = "#E3DFE9", MUTED = "#625B71", GRAY = "#808080", DARK = "#555555", BLACK = "#000000", WHITE = "#FFFFFF";
// Type sizes for what is printed with each photo and in the facts at the top (the phones' change of 30 Dec 2026: metadata
// 9.5–10 pt with enough contrast to read and to print in gray; MUTED is above 4.5:1 on white).
const CAPTION_PT = 10, CAPTION_SMALL_PT = 9.5, STAMP_PT = 9.5, FACT_LABEL_PT = 9.5, FACT_VALUE_PT = 10, FACT_LABEL_H = 14;
// Tabs and odd spaces become plain spaces; anything else a font cannot print is dropped.
const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\t\u00A0\u2007\u202F]/g, " ").replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u2028\u2029\uFEFF]/g, "");
const trimmed = (s) => String(s ?? "").trim();
// A section with exactly one photo (owner's report review, 31 Dec 2026): the photo spans the text width, no taller than
// this share of the page's usable height, its shape kept; its caption under it at the same width. Every look.
export const SINGLE_PHOTO_PAGE = 0.4, SINGLE_PHOTO_MAX_H = 270;      // 40% of the 676 pt between margin and foot (the phones' 270 pt)
const SINGLE_DPI = 150, CAPTION_MIN_W = 160;      // never enlarged past 150 dots to the inch; a caption never narrower than 160 pt
// Whether the photo at `i` in `body` (the shown blocks under the title) is the only photo of its section.
export function singleInSection(body, i) {
  let a = i, b = i;
  while (a > 0 && body[a - 1].kind !== "heading") a--;
  while (b + 1 < body.length && body[b + 1].kind !== "heading") b++;
  return body.slice(a, b + 1).filter((x) => x.kind === "photo" && x.photo && x.photo.key).length === 1;
}

// m: see make.js (`model`). measure(text, size, weight) gives the width of a piece of text in points.
// The optional report footer's whole block always prints on the last page (owner's follow-up, 31 Dec 2026): when it does
// not fit under the last words, the report is laid out again with the last complete block on that page (a section, an
// evidence item, the estimate or the sign-off) moved to a new page, and the footer goes with it. Never a page that
// holds only the footer, in any look.
export function layout(m, measure) {
  const first = layoutOnce(m, measure, {});
  if (!first.footerMiss) return first;
  const moved = layoutOnce(m, measure, { breakBefore: first.footerMiss });
  if (!moved.footerMiss) return moved;
  // The moved block and the footer are taller than a page together (a block that fills a page): the footer is left out
  // rather than given a page of its own.
  return layoutOnce(m, measure, { noFooter: true });
}
// The least height a section's only photo may shrink to, rather than move to a new page and leave half a page empty:
// 25% of the usable page height (owner's follow-up, 31 Dec 2026).
export const SINGLE_PHOTO_MIN_H = 676 * 0.25;
function layoutOnce(m, measure, opts) {
  const margin = 50, contentWidth = PAGE.w - margin * 2, bottom = PAGE.h - margin - 16;
  // The company's report color: `band` fills the header, `brand` is the same color made dark enough to read as
  // words on white, `onBand` is the color of words printed on the header.
  const colour = parse(m.colour) || parse(STANDARD);
  const band = hex(colour), brand = hex(ink(colour)), onBand = hex(textOn(colour)), wash = hex(tint(colour));
  const style = m.style, cover = m.cover, company = m.company || "", firm = company || "Anthus", job = m.job;
  // The page the report proper starts on: 2 when there is a cover page in front.
  const firstBody = cover.on ? 2 : 1;
  const pages = [];
  let ops = null, y = 0, pageNo = 0;
  // Letters the PDF's font has no shape for (emoji) are left out rather than printed as empty boxes (see make.js).
  const printable = measure.printable || ((s) => s);

  const width = (s, size, weight) => {
    const parts = s.split("✓");
    return parts.reduce((sum, p) => sum + (p ? measure(p, size, weight) : 0), 0) + (parts.length - 1) * CHECK * size;
  };
  const attr = (s, size, o = {}) => ({ s: clean(printable(String(s ?? ""))), size, weight: o.weight || "regular", color: o.color || BLACK, kern: o.spaced ? size * 0.08 : 0,
    center: !!o.center, spacing: o.spacing ?? 2, alpha: o.alpha ?? 1, keepMinus: !!o.keepMinus });
  const wide = (s, a) => width(s, a.size, a.weight) + a.kern * [...s].length;
  function wrap(a, w) {
    if (a.wrapped === w) return a.lines;
    const out = [];
    for (const para of a.s.split("\n")) {
      // A line may end after a space or after a hyphen inside a word. `keepMinus` (the presets): a hyphen that starts a
      // word, the minus of "-122.27120", stays with it.
      let line = "";
      for (let token of para.match(a.keepMinus ? /[^\s-]+-+(?=[^\s-])|\S+\s*|\s+/g : /[^\s-]*-+(?=[^\s-])|\S+\s*|\s+/g) || []) {
        if (wide((line + token).trimEnd(), a) <= w) { line += token; continue; }
        if (line.trim()) { out.push(line.trimEnd()); line = ""; }
        while (wide(token.trimEnd(), a) > w && [...token].length > 1) {      // one word wider than the line: broken by letter
          const chars = [...token];
          let n = chars.length - 1;
          while (n > 1 && wide(chars.slice(0, n).join(""), a) > w) n--;
          out.push(chars.slice(0, n).join(""));
          token = chars.slice(n).join("");
        }
        line = token;
      }
      out.push(line.trimEnd());
    }
    a.wrapped = w; a.lines = out;
    return out;
  }
  const pitch = (a) => a.size * LINE + a.spacing;
  const height = (a, w) => { if (!a.s) return 0; const n = wrap(a, w).length; return Math.ceil(n * a.size * LINE + (n - 1) * a.spacing); };
  function put(s, x, top, a) {
    const parts = s.split("✓");
    parts.forEach((part, i) => {
      if (part) { ops.push({ t: "text", s: part, x, top, size: a.size, weight: a.weight, color: a.color, kern: a.kern, alpha: a.alpha }); x += wide(part, a); }
      if (i < parts.length - 1) { ops.push({ t: "check", x, top, size: a.size, color: a.color }); x += CHECK * a.size + a.kern; }
    });
  }
  const draw = (a, x, top, w) => wrap(a, w).forEach((ln, i) => put(ln, a.center ? x + (w - wide(ln, a)) / 2 : x, top + i * pitch(a), a));
  const drawAt = (a, x, top) => put(a.s, x, top, a);
  const line = (y0, o = {}) => ops.push({ t: "line", x0: margin, x1: o.to ?? PAGE.w - margin, y: y0, color: o.color || RULE, width: o.width ?? 0.8 });
  const fill = (x, top, w, h, color, r = 0) => ops.push({ t: "rect", x, y: top, w, h, color, r });

  function newPage() {
    ops = []; pages.push(ops);
    pageNo += 1;
    // The first page has its own header; later pages carry the company name small at the top.
    if (pageNo > firstBody) drawAt(attr(firm.toUpperCase(), 8.5, { color: brand, spaced: true }), margin, margin - 22);
    line(PAGE.h - margin + 3, { width: 0.7 });
    const pn = attr(`Page ${pageNo - firstBody + 1}`, 8.5, { color: GRAY });
    drawAt(pn, PAGE.w - margin - wide(pn.s, pn), PAGE.h - margin + 6);
    let foot = clean(m.reportTitle);
    if ([...foot].length > 80) foot = [...foot].slice(0, 79).join("") + "…";
    drawAt(attr(foot, 8.5, { color: GRAY }), margin, PAGE.h - margin + 6);
    y = margin;
  }
  const ensure = (h) => { if (y + h > bottom) newPage(); };
  // Where each complete block starts (a section, an evidence item, the estimate, the sign-off), for the footer's room;
  // `opts.breakBefore` starts that block on a new page.
  let blockNo = 0;
  const blockStarts = [];
  function startBlock() {
    const id = ++blockNo;
    if (opts.breakBefore === id && y > margin + 1) newPage();
    blockStarts.push({ id, page: pageNo, y });
  }
  function text(s, size, o) {
    const w = (o.width ?? contentWidth) - (o.indent || 0);
    const a = attr(s, size, o);
    const h = height(a, w);
    y += o.before || 0;
    if (h > bottom - margin) {
      // Longer than a whole page (the phone lets this run off the foot): here it carries on line by line.
      for (const ln of wrap(a, w)) { ensure(a.size * LINE); put(ln, margin + (o.indent || 0), y, a); y += pitch(a); }
      y += o.after - a.spacing;
      return;
    }
    ensure(h);
    draw(a, margin + (o.indent || 0), y, w);
    y += h + o.after;
  }

  const gap = 14;
  const picture = (c, x, top, w, h, radius = 4) => ops.push({ t: "image", key: c.key, pixels: c.pixels, quality: c.quality || 0.7, x, y: top, w, h, clip: { x, y: top, w, h, r: radius } });
  // A picture that fills a box, cut to it from the middle (the photo-led header and a square cover photo only).
  function filling(c, x, top, w, h) {
    const scale = Math.max(w / c.pw, h / c.ph), iw = c.pw * scale, ih = c.ph * scale;
    ops.push({ t: "image", key: c.key, pixels: c.pixels, quality: c.quality || 0.7, x: x + w / 2 - iw / 2, y: top + h / 2 - ih / 2, w: iw, h: ih, clip: { x, y: top, w, h, r: 0 } });
  }
  // "Photo N", worked out once from what the client sees (as the phones and the Word copy do): a photo whose picture
  // can't be read keeps its number.
  const numbers = new Map();
  { let n = 0; for (const b of visible(m.blocks)) if (b.kind === "photo") numbers.set(b, ++n); }
  function cell(pb, cellWidth, maxHeight, pixels) {
    const p = pb.photo;
    if (!p || !p.key) return null;
    const photoNo = numbers.get(pb) || 0;
    const ratio = p.h / Math.max(p.w, 1);
    let w = cellWidth, h = w * ratio;
    if (h > maxHeight) { h = maxHeight; w = h / ratio; }
    const cap = trimmed(pb.text);
    return { key: p.key, pixels, w, h, caption: `Photo ${photoNo}${cap ? ` · ${cap}` : ""}`,
      // The phones' one line for client copies (30 Dec 2026), the same as the Word copy's: nothing about a place not recorded.
      stamp: p.clientLine ?? p.stamp };
  }
  const sized = (c, w, h) => ({ ...c, w, h });
  // One row of whole photos at a shared height, each as wide as its own shape needs, captions underneath.
  function shapedRow(cells, small) {
    const caps = cells.map((c) => [attr(c.caption, small ? CAPTION_SMALL_PT : CAPTION_PT, { weight: "semibold", spacing: 1.5 }), attr(c.stamp, STAMP_PT, { color: MUTED, spacing: 1.5 })]);
    const imageH = Math.max(0, ...cells.map((c) => c.h));
    const tw = (c) => c.capW || c.w;      // a section's only photo: its caption at least 160 pt wide
    const textH = Math.max(0, ...cells.map((c, k) => height(caps[k][0], tw(c)) + 2 + height(caps[k][1], tw(c))));
    ensure(imageH + 6 + textH);
    let x = margin;
    cells.forEach((c, k) => {
      // A section's only photo narrower than the text width (its height capped): centered, its caption centered under
      // it at the photo's width (owner's follow-up, 31 Dec 2026).
      const centered = !!c.capW && c.w < contentWidth - 0.5;
      const px = centered ? margin + (contentWidth - c.w) / 2 : x, tx = centered ? margin + (contentWidth - tw(c)) / 2 : x;
      if (centered) { caps[k][0].center = true; caps[k][1].center = true; }
      picture(c, px, y, c.w, c.h);
      draw(caps[k][0], tx, y + imageH + 6, tw(c));
      draw(caps[k][1], tx, y + imageH + 6 + height(caps[k][0], tw(c)) + 2, tw(c));
      x += c.w + gap;
    });
    y += imageH + 6 + textH + 16;
  }
  // A lone upright photo: the whole photo on the left, with its caption, tags, time and place beside it
  // instead of beneath, so the page is not left two-thirds empty.
  function tallPhotoBesideWords(c, tags, area) {
    const w = Math.min(contentWidth * 0.42, c.w), h = c.h;
    const textX = margin + w + 16, textW = contentWidth - w - 16;
    const cap = attr(c.caption, 11, { weight: "semibold", spacing: 2 });
    const tagLine = tags.length ? attr(tags.join("  ·  "), STAMP_PT, { weight: "semibold", color: brand, spacing: 1.5 }) : null;
    // Time, accuracy and place each get a line of their own beside the photo.
    // (The area's own name can hold a " · ", as in "Rear slope · north": it stays on one line.)
    const named = !!area && c.stamp.startsWith(area + " · ");
    const rest = named ? c.stamp.slice(area.length + 3) : c.stamp;
    const stamp = attr((named ? area + "\n" : "") + rest.split(" · ").join("\n"), STAMP_PT, { color: MUTED, spacing: 2.5 });
    ensure(Math.max(h, height(cap, textW) + 60));
    picture(c, margin, y, w, h);
    let ty = y + 2;
    draw(cap, textX, ty, textW); ty += height(cap, textW) + 6;
    if (tagLine) { draw(tagLine, textX, ty, textW); ty += height(tagLine, textW) + 6; }
    draw(stamp, textX, ty, textW); ty += height(stamp, textW);
    y = Math.max(y + h, ty) + 16;
  }
  // A run of photos. Every photo is shown whole (never cropped): rows are filled by shape, so three upright
  // photos or two wide ones share a line at one height. `across` is how many wide photos fit a line in this style.
  const singleMaxH = SINGLE_PHOTO_MAX_H;
  // The height of a row's captions and stamps with its photos at height h (their widths follow the photos' shapes).
  const rowTextH = (cells, h, small) => Math.max(0, ...cells.map((c) => { const w = h * c.w / Math.max(c.h, 1);
    return height(attr(c.caption, small ? CAPTION_SMALL_PT : CAPTION_PT, { weight: "semibold", spacing: 1.5 }), w) + 2 + height(attr(c.stamp, STAMP_PT, { color: MUTED, spacing: 1.5 }), w); }));
  // The rows a run of photos makes, sized by shape: [{ cells, h, small, tall | plain }]. `tall`: a lone upright photo beside
  // its words; `plain`: a lone photo printed at its size (never made smaller to fit).
  function gridRows(run, across, single) {
    const small = across >= 3;
    const maxH = small ? 190 : 270, minH = small ? 105 : 150;
    const loaded = [];
    for (const pb of run) { const c = cell(pb, 1000, 100_000, run.length === 1 ? 1600 : 1100); if (c) loaded.push([c, pb]); }
    if (loaded.length === 1) {
      const [c, pb] = loaded[0];
      const ratio = c.h / Math.max(c.w, 1);
      if (single) {
        // The only photo of its section: the full text width, at most 40% of the usable page height, at the left.
        const pw = pb.photo.w || 0, w0 = Math.min(contentWidth, pw ? pw * 72 / SINGLE_DPI : contentWidth);
        const h = Math.min(singleMaxH, w0 * ratio);
        return [{ cells: [{ ...sized(c, h / ratio, h), capW: Math.min(contentWidth, Math.max(h / ratio, CAPTION_MIN_W)) }], h, small: false, plain: true, single: true }];
      }
      if (ratio > 1.1) { const h = Math.min(300, contentWidth * 0.42 * ratio); return [{ cells: [sized(c, h / ratio, h)], h, tall: true, pb }]; }
      const h = Math.min(240, contentWidth * ratio);
      return [{ cells: [sized(c, h / ratio, h)], h, small: false, plain: true }];
    }
    const aspect = (c) => c.w / Math.max(c.h, 1);
    const rowHeight = (row) => (contentWidth - gap * (row.length - 1)) / Math.max(row.reduce((s, c) => s + aspect(c), 0), 0.01);
    const pairedW = (contentWidth - gap * (across - 1)) / across;
    const out = [];
    const flush = (row, last = false) => {
      if (!row.length) return;
      let h = Math.min(maxH, rowHeight(row));
      if (last && out.length > 0 && row.length < across) h = Math.min(h, ...row.map((c) => pairedW / Math.max(aspect(c), 0.01)));
      out.push({ cells: row, h, small: small || row.length >= 3, aspect });
    };
    let row = [];
    for (const [c] of loaded) {
      if (row.length && rowHeight(row) <= maxH && rowHeight([...row, c]) < minH) { flush(row); row = []; }
      row.push(c);
      if (rowHeight(row) <= maxH && (row.length >= across + 1 || rowHeight(row) <= (maxH + minH) / 2)) { flush(row); row = []; }
    }
    flush(row, true);
    return out;
  }
  // The least room the first row of a run needs on a page (a row may be printed down to 70% to stay on it), so a heading
  // and the words under it are never left at the foot of a page without their first photos.
  function firstRowNeed(run, across, single) {
    const r = gridRows(run, across, single)[0];
    if (!r) return 0;
    if (r.tall) { const c = r.cells[0], tw = contentWidth - c.w - 16; return Math.max(c.h, height(attr(c.caption, 11, { weight: "semibold", spacing: 2 }), tw) + 60); }
    if (r.plain && r.single) return singleNeed(r.cells[0], Math.min(r.h, SINGLE_PHOTO_MIN_H));
    if (r.plain) { const c = r.cells[0], w = c.capW || c.w; return r.h + 6 + height(attr(c.caption, CAPTION_PT, { weight: "semibold", spacing: 1.5 }), w) + 2 + height(attr(c.stamp, STAMP_PT, { color: MUTED, spacing: 1.5 }), w); }
    return r.h * 0.7 + 6 + rowTextH(r.cells, r.h * 0.7, r.small);
  }
  // A section's only photo at height h: the room it needs with its caption and stamp (at the photo's width, at least 160 pt).
  function singleNeed(c, h) {
    const w = h * c.w / Math.max(c.h, 1), tw = Math.min(contentWidth, Math.max(w, CAPTION_MIN_W));
    return h + 6 + height(attr(c.caption, CAPTION_PT, { weight: "semibold", spacing: 1.5 }), tw) + 2 + height(attr(c.stamp, STAMP_PT, { color: MUTED, spacing: 1.5 }), tw);
  }
  function photoGrid(run, across, single = false) {
    for (const r of gridRows(run, across, single)) {
      if (r.tall) { tallPhotoBesideWords(r.cells[0], r.pb.photo.tags || [], r.pb.photo.area || ""); continue; }
      if (r.plain && r.single) {
        // Before it moves to a new page, the photo shrinks to the room left (shape kept), down to 25% of the usable
        // page height; it moves only if it still does not fit.
        const c = r.cells[0], room = bottom - y;
        let h = r.h;
        if (singleNeed(c, h) > room && singleNeed(c, Math.min(h, SINGLE_PHOTO_MIN_H)) <= room) {
          let lo = Math.min(h, SINGLE_PHOTO_MIN_H), hi = h;
          for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (singleNeed(c, mid) <= room) lo = mid; else hi = mid; }
          h = lo;
        }
        const w = h * c.w / Math.max(c.h, 1);
        shapedRow([{ ...c, w, h, capW: Math.min(contentWidth, Math.max(w, CAPTION_MIN_W)) }], false);
        continue;
      }
      if (r.plain) { shapedRow(r.cells, false); continue; }
      // A row that misses the foot of the page by a little is made slightly smaller (down to 70%) instead of leaving its
      // heading behind and half a page empty; the room its captions need at that size is counted exactly.
      let h = r.h;
      const fits = (x) => x + 6 + rowTextH(r.cells, x, r.small) <= bottom - y;
      if (!fits(h) && fits(h * 0.7)) { let lo = h * 0.7, hi = h; for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; } h = lo; }
      shapedRow(r.cells.map((c) => sized(c, h * r.aspect(c), h)), r.small);
    }
  }

  // ---- What goes in the header ----
  const blocks = m.blocks;
  const titleBlock = blocks.find((b) => b.kind === "title");
  const fullTitle = (titleBlock && trimmed(titleBlock.text)) || m.reportTitle || "";
  const metaBlock = blocks.find((b) => b.kind === "meta");
  const meta = metaBlock ? trimmed(metaBlock.text) : "";
  // Titles start as "Job name · Report type". Printed, the report type is the headline and the job goes beneath it.
  // A title someone rewrote is printed as they wrote it.
  const jobName = trimmed(job && job.name);
  const split = !!jobName && fullTitle.startsWith(jobName + " · ") && fullTitle.length > jobName.length + 3;
  const title = split ? fullTitle.slice(jobName.length + 3) : fullTitle;
  const subline = split ? jobName : "";
  const kindLine = (subline || (m.reportType || "Report") + " report").toUpperCase();
  const facts = [["Address", (job && job.address) || ""], ["Date", m.dateShort], ["Visit date", m.visitDate ? m.visitDate.short : ""], ["Prepared by", m.preparedBy || ""], ["Company", company], ["Client", (job && job.contactName) || ""]]
    .filter((f) => trimmed(f[1]));
  const factHeights = (columns, w) => {
    const colW = (w - 10 * (columns - 1)) / columns, rows = [];
    for (let i = 0; i < facts.length; i += columns) rows.push(Math.max(0, ...facts.slice(i, i + columns).map((f) => height(attr(f[1], FACT_VALUE_PT), colW))));
    return { colW, rows };
  };
  const factRows = (columns, w) => factHeights(columns, w).rows.reduce((sum, h) => sum + FACT_LABEL_H + h + 8, 0);
  function factGrid(left, top, w, columns) {
    const { colW, rows } = factHeights(columns, w);
    let rowTop = top;
    rows.forEach((h, n) => {
      facts.slice(n * columns, n * columns + columns).forEach((f, k) => {
        const x = left + k * (colW + 10);
        drawAt(attr(f[0], FACT_LABEL_PT, { color: MUTED }), x, rowTop);
        draw(attr(f[1], FACT_VALUE_PT), x, rowTop + FACT_LABEL_H, colW);
      });
      rowTop += FACT_LABEL_H + h + 8;
    });
  }
  // The company's logo, when one has been added, sits at the top right of the first page in every style.
  const logo = m.logo;
  const logoWidth = (h) => (logo ? Math.min(150, logo.w / Math.max(logo.h, 1) * h) : 0);
  function drawLogo(top, h, onColour) {
    if (!logo) return;
    const w = logoWidth(h), lh = w * logo.h / Math.max(logo.w, 1), x = PAGE.w - margin - w;
    // On the colored band the logo gets a white plate, so dark logos stay readable.
    if (onColour) fill(x - 6, top - 5, w + 12, lh + 10, WHITE, 6);
    ops.push({ t: "image", key: logo.key, x, y: top, w, h: lh, clip: null });
  }
  const logoRoom = logo ? logoWidth(40) + 26 : 0;
  const firstPhoto = blocks.find((b) => b.kind === "photo" && b.photo);

  // ---- Optional cover page: logo, company, photo, title, address and date, centered. It has no page number. ----
  if (cover.on) {
    ops = []; pages.push(ops);
    pageNo += 1;
    // The cover photo, the same rule in every app: the photo chosen for the cover, if it is still there; otherwise none
    // when "No cover photo" was chosen for this report (`noPhoto` in the report's own cover); otherwise the first photo.
    const chosenBlock = m.coverPhotoID ? blocks.find((b) => b.photo && b.photo.id === m.coverPhotoID) : null;
    const chosen = (m.coverPhotoID && m.jobPhotos && m.jobPhotos[m.coverPhotoID]) || (chosenBlock && chosenBlock.photo) || null;
    const source = chosen || (m.coverOwn && cover.noPhoto ? null : firstPhoto && firstPhoto.photo) || null;
    const photo = source && source.key ? { key: source.key, pixels: 1800, quality: 0.75, pw: source.w, ph: source.h } : null;
    const frac = cover.layout === "small" ? 0.42 : cover.layout === "large" ? 1 : 0.68;
    let pw = contentWidth * frac, ph = 0;
    if (photo) {
      ph = cover.square ? pw : pw * photo.ph / Math.max(photo.pw, 1);
      const maxH = cover.layout === "large" ? 420 : 360;
      if (ph > maxH) { pw *= maxH / ph; ph = maxH; }
    }
    const showLogo = cover.logo ? logo : null;
    const titleA = attr(title, 26, { weight: "bold", center: true });
    const address = (job && job.address) || "";
    // Work out the height of everything first, so the block sits in the middle of the page.
    let total = 0;
    if (showLogo) total += 64 + 14;
    if (cover.company && company) total += 28;
    if (photo) total += ph + 28;
    if (cover.title) total += height(titleA, contentWidth) + 10 + (subline ? 30 : 0);
    if (cover.address && address) total += 20;
    if (cover.date) total += 18;
    y = Math.max(margin, (PAGE.h - total) / 2 - 20);
    fill(0, 0, PAGE.w, 10, band);
    const centred = (a, after) => { draw(a, margin, y, contentWidth); y += height(a, contentWidth) + after; };
    if (showLogo) {
      const lh = 64, lw = Math.min(220, showLogo.w / Math.max(showLogo.h, 1) * lh);
      ops.push({ t: "image", key: showLogo.key, x: (PAGE.w - lw) / 2, y, w: lw, h: lh, clip: null });
      y += lh + 14;
    }
    if (cover.company && company) centred(attr(company.toUpperCase(), 11, { weight: "bold", color: brand, spaced: true, center: true }), 14);
    if (photo) {
      const x = (PAGE.w - pw) / 2;
      if (cover.square) filling(photo, x, y, pw, ph);            // center-cropped to a square, the one place a photo is cut
      else ops.push({ t: "image", key: photo.key, pixels: 1800, quality: 0.75, x, y, w: pw, h: ph, clip: null });
      y += ph + 28;
    }
    if (cover.title) {
      centred(titleA, subline ? 6 : 10);
      if (subline) centred(attr(subline, 14, { color: DARK, center: true }), 12);
    }
    if (cover.address && address) centred(attr(address, 11.5, { color: MUTED, center: true }), 6);
    if (cover.date) centred(attr(m.dateLong, 10.5, { color: MUTED, center: true }), 0);
  }

  // ---- A Step 2 preset (preset.js), when the report's own style is one: its header and body, drawn with these helpers ----
  // Words in two styles on shared lines (Findings at a glance: the heading in bold, its photo numbers muted).
  function richLines(runs, size, w) {
    const tokens = [];
    for (const r of runs) {
      const a = attr(printable(r.s), size, { weight: r.weight, color: r.color });
      for (let s of a.s.match(/\S+\s*|\s+/g) || []) {
        while (wide(s.trimEnd(), a) > w && [...s].length > 1) {      // one word wider than the line: broken by letter
          const chars = [...s];
          let n = chars.length - 1;
          while (n > 1 && wide(chars.slice(0, n).join(""), a) > w) n--;
          tokens.push({ s: chars.slice(0, n).join(""), a });
          s = chars.slice(n).join("");
        }
        tokens.push({ s, a });
      }
    }
    const lineWidth = (l) => l.reduce((sum, t, i) => sum + wide(i === l.length - 1 ? t.s.trimEnd() : t.s, t.a), 0);
    const lines = [];
    let cur = [];
    for (const t of tokens) {
      if (!cur.length && !t.s.trim() && lines.length) continue;            // no line starts with a space
      if (!cur.length || lineWidth([...cur, t]) <= w) { cur.push(t); continue; }
      lines.push(cur);
      cur = t.s.trim() ? [t] : [];
    }
    if (cur.length) lines.push(cur);
    return lines;
  }
  const linesHeight = (n, size) => (n ? Math.ceil(n * size * LINE + (n - 1) * 2) : 0);
  function drawRich(lines, size, x0, top) {
    lines.forEach((l, i) => {
      let x = x0;
      const segs = [];
      l.forEach((t, k) => {
        const s = k === l.length - 1 ? t.s.trimEnd() : t.s;
        if (segs.length && segs[segs.length - 1].a === t.a) segs[segs.length - 1].s += s; else segs.push({ s, a: t.a });
      });
      for (const g of segs) { if (g.s) put(g.s, x, top + i * (size * LINE + 2), g.a); x += wide(g.s, g.a); }
    });
  }
  const presetDraw = () => ({
    margin, contentWidth, bottom, gap, brand, muted: MUTED, ascent: ASCENT, job,
    get y() { return y; }, set y(v) { y = v; }, startBlock, singleMinH: SINGLE_PHOTO_MIN_H,
    ensure, height, draw, drawAt, picture, words, other, richLines, linesHeight, drawRich,
    attr: (s, size, o = {}) => attr(printable(String(s ?? "")), size, { ...o, keepMinus: true }), text: (s, size, o) => text(printable(String(s ?? "")), size, { ...o, keepMinus: true }),
    line: (top) => line(top), push: (op) => ops.push(op),
  });

  // ---- First page header, by style ----
  newPage();
  const preset = m.preset ? presetDraw() : null;
  if (preset) presetHeader(m, preset, title, subline, meta);
  else if (style === "classic") {
    const tA = attr(title, 22, { weight: "bold", color: onBand });
    const tW = contentWidth - logoRoom;
    const bandH = Math.max(34 + height(tA, tW) + 20, logo ? 84 : 0);
    fill(0, 0, PAGE.w, bandH, band);
    drawAt(attr(kindLine, 8, { color: onBand, alpha: 0.86, spaced: true }), margin, 21);
    draw(tA, margin, 38, tW);
    drawLogo((bandH - 40) / 2, 40, true);
    y = bandH;
    if (facts.length) {
      const h = factRows(4, contentWidth) + 12;
      fill(0, y, PAGE.w, h, wash);
      factGrid(margin, y + 10, contentWidth, 4);
      y += h;
    } else if (meta) { y += 10; text(meta, 10.5, { color: DARK, after: 0 }); }
    y += 16;
  } else if (style === "sheet") {
    drawAt(attr(firm.toUpperCase(), 8.5, { color: MUTED, spaced: true }), margin, margin - 22);
    drawLogo(y - 6, 36, false);
    text(title, 20, { weight: "bold", after: 2, width: contentWidth - logoRoom });
    text(kindLine, 8, { color: MUTED, after: 6, spaced: true });
    line(y, { color: BLACK, width: 1.6 });
    y += 10;
    if (facts.length) {
      const h = factRows(3, contentWidth - 20) + 12;
      fill(margin, y, contentWidth, h, "#F6F5F8", 5);
      factGrid(margin + 10, y + 10, contentWidth - 20, 3);
      y += h;
    } else if (meta) text(meta, 10.5, { color: DARK, after: 0 });
    y += 14;
  } else {
    // An experiment (m.photoLedHeader, see config.js): other ways to start the page. Anything but A, B or C is
    // "today", the band below, exactly as the phone draws it.
    const start = ["A", "B", "C"].includes(m.photoLedHeader) ? m.photoLedHeader : "today";
    const lead = firstPhoto && firstPhoto.photo.key ? firstPhoto.photo : null;
    let beside = null;
    if (start === "today") {
      // The report's first photo becomes a wide cover across the top of the page.
      if (lead) {
        filling({ key: lead.key, pixels: 1600, pw: lead.w, ph: lead.h }, 0, 0, PAGE.w, 190);
        y = 190 + 18;
      }
    } else if (start === "B") {
      fill(0, 0, PAGE.w, 10, band);      // a slim line of the company color, as on the cover page
    } else if (start === "C" && lead) {
      // The first photo, whole, to the right of the title: narrower when it is upright. It still appears in its section.
      const ratio = lead.h / Math.max(lead.w, 1);
      let w = ratio > 1 ? 170 : 230, h = w * ratio;
      if (h > 240) { h = 240; w = h / ratio; }
      beside = { w, h, x: PAGE.w - margin - w, top: y + (logo ? 38 + 12 : 0) };      // under the logo when there is one
      picture({ key: lead.key, pixels: 1100 }, beside.x, beside.top, w, h);
    }
    const headW = beside ? contentWidth - beside.w - 20 : contentWidth;
    drawLogo(y, 38, false);
    text(kindLine, 8, { color: MUTED, after: 3, spaced: true, width: headW });
    text(title, 24, { weight: "bold", after: 8, width: Math.min(headW, contentWidth - logoRoom) });
    // Beside a photo the column is narrow, so each fact gets a line of its own instead of breaking in the middle of a name.
    const factLine = facts.map((f) => (f[0] === "Prepared by" || f[0] === "Visit date" ? `${f[0]} ${f[1]}` : f[1])).join(beside ? "\n" : "   ·   ");
    const shown = factLine || meta;
    if (shown) {
      const rule = beside ? { to: margin + headW } : {};
      line(y, rule);
      text(shown, 9.5, { color: MUTED, before: 6, after: 6, width: headW });
      line(y, rule);
    }
    if (beside) y = Math.max(y, beside.top + beside.h + 4);
    y += 14;
  }

  // ---- Body ----
  function heading(t, room) {
    ensure(room);
    if (style === "classic") text(t.toUpperCase(), 10, { weight: "bold", color: brand, before: 10, after: 6, spaced: true });
    else if (style === "sheet") {
      text(t.toUpperCase(), 9.5, { weight: "bold", before: 10, after: 3, spaced: true });
      line(y, { color: BLACK });
      y += 7;
    } else {
      // No section numbers (the phones' change of 30 Dec 2026): the heading alone, at the margin.
      y += 10;
      ensure(30);
      const a = attr(t, 13, { weight: "bold" });
      draw(a, margin, y + 2, contentWidth);
      y += height(a, contentWidth) + 2 + 6;
    }
  }
  // A checklist line ("#3 Question? Failed. Note: …") split into its words, result and note.
  function status(item) {
    const got = /^(#\d+ [\s\S]*?) (Pass|Failed|N\/A|Flagged for review|Not answered)\.( Note: [\s\S]*)?$/.exec(item);
    return got ? { body: got[1], result: got[2], note: got[3] ? got[3].trim() : "" } : null;
  }
  const CHIPS = { Pass: ["Pass", "#E3F4EA", "#1F7A4D"], Failed: ["Failed", "#FBE4E2", "#B3261E"], "Flagged for review": ["Flagged", "#FDF0D9", "#B26A00"] };
  function words(b, w = contentWidth) {
    const t = trimmed(b.text);
    if (b.kind === "paragraph") { if (t) text(t, 11, { after: 8, width: w }); return; }
    if (b.kind !== "bullets") return;
    for (const item of b.items || []) {
      if (!String(item).trim()) continue;
      ensure(16);
      const s = status(clean(item));
      if (!s) {
        drawAt(attr("•", 11, { color: brand }), margin + 2, y);
        text(item, 11, { indent: 14, after: 4, width: w });
        continue;
      }
      // Unanswered items are left out; the summary gives the count.
      if (s.result === "Not answered") continue;
      const [label, back, inkC] = CHIPS[s.result] || [s.result, "#EEECF1", MUTED];
      const chip = attr(label, 8.5, { weight: "bold", color: inkC });
      const chipW = wide(chip.s, chip) + 14;
      const a = attr(s.body + (s.note ? "\n" + s.note : ""), 11);
      const tw = w - chipW - 12;
      const h = height(a, tw);
      ensure(Math.min(h, bottom - margin));
      draw(a, margin, y, tw);
      const cx = margin + w - chipW;
      fill(cx, y + 1, chipW, 14, back, 7);
      drawAt(chip, cx + 7, y + 2.5);
      y += h + 5;
      line(y, { to: margin + w, width: 0.6 });
      y += 5;
    }
    y += 4;
  }
  const wordsHeight = (list, w) => list.reduce((sum, b) => {
    if (b.kind === "paragraph") return sum + (trimmed(b.text) ? height(attr(trimmed(b.text), 11), w) + 8 : 0);
    if (b.kind === "bullets") return sum + (b.items || []).reduce((s, item) => s + height(attr(item, 11), w - 14) + 4, 4);
    return sum;
  }, 0);

  // The estimate, as Android prints it (PdfExporter.estimate): each item (what, its quantity × unit price underneath,
  // its amount on the right), Subtotal, the discount and Tax lines when there are any, Total, "With all optional items"
  // while the client has not chosen, "Good until <date>" and the terms. Only while the company has estimates on.
  function estimate(b) {
    const e = b.estimate;
    if (!m.estimatesOn || !e || !e.items.length) return;
    // Optional items say so and count only when chosen (the approved copy names them).
    const t = printedTotals(e);
    const amountW = 90, leftW = contentWidth - amountW - 12;
    const rowParts = (left, size, o = {}) => {
      const color = o.color || BLACK, weight = o.bold ? "bold" : "regular";
      const l = attr(left, size, { weight, color }), sl = o.sub ? attr(o.sub, 9, { color: MUTED }) : null;
      return { l, sl, h: height(l, leftW) + (sl ? height(sl, leftW) : 0) + 2, color, weight };
    };
    const row = (left, right, size = 11, o = {}) => {
      const p = rowParts(left, size, o);
      ensure(p.h + 8);
      draw(p.l, margin, y, leftW);
      if (p.sl) draw(p.sl, margin, y + height(p.l, leftW) + 1, leftW);
      const r = attr(right, size, { weight: p.weight, color: p.color });
      drawAt(r, margin + contentWidth - wide(r.s, r), y + size * (1 - ASCENT));      // its baseline a type size below the row's top
      y += p.h + 5;
    };
    // What it prints, measured first (owner's follow-up, 31 Dec 2026: never a total alone on a page): the title, each item
    // (its row and the rule under it), the totals, "Good until" and the terms.
    const titleA = attr("Estimate", 13, { weight: "bold", color: brand }), titleH = 10 + height(titleA, contentWidth) + 8;
    const itemH = e.items.map((it) => rowParts(it.what, 11, { sub: itemSub(e, it) }).h + 5 + 5);
    const tails = [];
    if (t.hasTax || t.hasDiscount) tails.push(["Subtotal", money(t.subtotal), 10, { color: MUTED }]);
    if (t.hasDiscount) tails.push([discountLabel(e.discount), "-" + money(t.discount), 10, { color: MUTED }]);
    if (t.hasTax) tails.push([`Tax ${percent(e.taxBasisPoints || 0)}`, money(t.tax), 10, { color: MUTED }]);
    tails.push(["Total", money(t.total), 13, { bold: true }]);
    if (hasOptional(e) && e.chosen === null) tails.push(["With all optional items", money(totals(e.items, e.taxBasisPoints, e.discount).total), 10, { color: MUTED }]);
    const goodA = e.goodUntil ? attr(e.goodUntil, 9.5, { color: MUTED }) : null;
    const tailH = tails.reduce((sum, [l, , size, o]) => sum + rowParts(l, size, o).h + 5, 0) + (goodA ? height(goodA, contentWidth) + 4 : 0);
    const sum = (list) => list.reduce((x, v) => x + v, 0);
    const headerH = 9.5 * LINE + 3 + 5;
    const whole = titleH + headerH + sum(itemH) + tailH;
    // The column header of every estimate, as the phones print it ("Item", "Amount", in the muted label style of
    // "Address" and "Date"), at its start and again at the top of each page a long one carries on to.
    const header = () => {
      const a = attr("Item", 9.5, { color: MUTED }), r = attr("Amount", 9.5, { color: MUTED });
      drawAt(a, margin, y); drawAt(r, margin + contentWidth - wide(r.s, r), y);
      y += 9.5 * LINE + 3; line(y, { width: 0.6 }); y += 5;
    };
    if (whole <= bottom - margin) ensure(whole);           // the title, items, total and "Good until" together when they fit
    else ensure(titleH + headerH + sum(itemH.slice(0, 3)));
    text("Estimate", 13, { weight: "bold", color: brand, before: 10, after: 8 });
    const long = whole > bottom - margin;
    header();
    const n = e.items.length;
    e.items.forEach((it, i) => {
      // A long estimate may also carry on to a new page before any item but the last two, to make room for the report
      // footer under its end (see layout).
      if (long && i > 0 && i <= n - 2) {
        const id = ++blockNo;
        if (opts.breakBefore === id && y > margin + 1) { newPage(); header(); }
        blockStarts.push({ id, page: pageNo, y });
      }
      // The total never goes on without at least the last two items.
      const need = i === Math.max(0, n - 2) ? sum(itemH.slice(i)) + tailH : itemH[i];
      if (y + need > bottom) { newPage(); header(); }
      row(it.what, t.amounts[i] !== null ? money(t.amounts[i]) : "", 11, { sub: itemSub(e, it) });
      line(y, { width: 0.6 }); y += 5;
    });
    for (const [l, r, size, o] of tails) row(l, r, size, o);
    // The day it is good until (the day it was issued plus its days), so it still means something when read later.
    if (e.goodUntil) text(e.goodUntil, 9.5, { color: MUTED, after: 4 });
    if (e.terms && e.terms.trim()) { text("Terms", 9.5, { weight: "bold", color: MUTED, before: 4, after: 2 }); text(e.terms.trim(), 9.5, { color: DARK, after: 8 }); }
    y += 6;
  }
  // A block that is neither a heading, text, a list nor a photo, printed the same way in every look.
  function other(b) { if (b.kind === "estimate") estimate(b); }

  // Only what the client should see (the phones' ClientBlocks, as the Word copy): no empty headings, text or lists, no
  // unanswered checklist lines, no heading with nothing under it.
  const body = visible(blocks, { estimatesOn: m.estimatesOn }).filter((b) => b.kind !== "title" && b.kind !== "meta");
  const photoRun = (from) => { let n = 0; while (from + n < body.length && body[from + n].kind === "photo") n++; return n; };
  // The room a heading at `bi` needs with what must stay with it: its own lines, the paragraphs right under it (a paragraph
  // is never split unless it is longer than a page) and the first row of the photos after them; a list's first lines; an
  // estimate's first lines.
  function headingRoom(bi) {
    let room = 40, k = bi + 1;
    while (k < body.length && body[k].kind === "paragraph") {
      const h = height(attr(trimmed(body[k].text), 11), contentWidth);
      room += (h > bottom - margin ? 3 * 11 * LINE : h) + 8; k++;
    }
    const next = body[k];
    if (next && next.kind === "photo") { const n = photoRun(k); room += firstRowNeed(body.slice(k, k + n), style === "sheet" ? 3 : 2, n === 1 && singleInSection(body, k)); }
    else if (next && next.kind === "bullets") room += 40;
    else if (next && next.kind === "estimate") room += 110;
    else if (k === bi + 1) room += 30;
    return room;
  }
  if (preset) presetBody(plan(m.preset.preset, visible(blocks, { estimatesOn: m.estimatesOn })), m.preset.preset, m.preset.fullWidth, preset);
  for (let bi = 0; !preset && bi < body.length; bi++) {
    const b = body[bi];
    if (b.kind === "heading") {
      const t = trimmed(b.text);
      if (!t) continue;
      startBlock();
      // Keep a heading on the same page as what follows it: its words (each paragraph is kept whole) and the first row
      // of its photos with their captions, so no heading or caption is left alone at the foot of a page.
      const room = Math.min(headingRoom(bi), bottom - margin - 40);
      let sideBySide = false;
      if (style === "photo") {
        // Photo-led: the section's words go on the left with its photos stacked on the right, when that fits. Only text
        // and lists go beside the photos; anything else in the section (an estimate) is printed in full after them.
        const rest = [];
        for (let k = bi + 1; k < body.length && body[k].kind !== "heading"; k++) rest.push(body[k]);
        const sectionWords = rest.filter((x) => x.kind === "paragraph" || x.kind === "bullets");
        const afterwards = rest.filter((x) => x.kind !== "photo" && x.kind !== "paragraph" && x.kind !== "bullets");
        const sectionPhotos = rest.filter((x) => x.kind === "photo" && x.photo);
        const leftW = contentWidth * 0.6, rightW = contentWidth - leftW - gap;
        // (A section with one photo prints it large under its words instead, as in every look.)
        if (sectionPhotos.length >= 2 && sectionPhotos.length <= 3 && sectionWords.length) {
          const cells = sectionPhotos.map((x) => cell(x, rightW, 150, 1100)).filter(Boolean);
          const capA = (c) => [attr(c.caption, CAPTION_SMALL_PT, { weight: "semibold", spacing: 1.5 }), attr(c.stamp, STAMP_PT, { color: MUTED, spacing: 1.5 })];
          const capH = (c) => capA(c).map((a) => height(a, rightW));
          const rightH = cells.reduce((sum, c) => { const h = capH(c); return sum + c.h + 5 + h[0] + 2 + h[1] + 12; }, 0);
          const need = Math.max(wordsHeight(sectionWords, leftW), rightH);
          const fitsHere = y + 50 + need <= bottom;
          if (need <= bottom - margin - 60 && cells.length && (fitsHere || bottom - y < 220)) {
            sideBySide = true;
            // The heading and its whole section move to a new page together if they don't fit here.
            heading(t, 50 + need);
            let py = y;
            for (const c of cells) {
              const x = margin + leftW + gap, [cap, stamp] = capA(c), h = capH(c);
              picture(c, x, py, c.w, c.h);
              draw(cap, x, py + c.h + 5, rightW);
              draw(stamp, x, py + c.h + 5 + h[0] + 2, rightW);
              py += c.h + 5 + h[0] + 2 + h[1] + 12;
            }
            for (const w of sectionWords) words(w, leftW);
            y = Math.max(y, py) + 4;
            for (const x of afterwards) other(x);
            line(y);
            y += 4;
            bi += rest.length;
          }   // too tall to sit side by side: the plain flow below
        }
      }
      if (!sideBySide) heading(t, room);
    } else if (b.kind === "paragraph" || b.kind === "bullets") words(b);
    else if (b.kind === "photo") {
      const run = photoRun(bi);
      photoGrid(body.slice(bi, bi + run), style === "sheet" ? 3 : 2, run === 1 && singleInSection(body, bi));
      bi += run - 1;
    } else { if (b.kind === "estimate") startBlock(); other(b); }
  }

  // The optional report footer (owner's report review, 31 Dec 2026; make.js footerFor): at the foot of the last page, the
  // company's contact details that are set and, when the job has a client link, a QR code to it labeled "View your job
  // online". Drawn on a new page only when the last one has no room left for it.
  function reportFooter() {
    const f = m.footer;
    if (!f || (!f.details.length && !f.qr)) return;
    // Only the room it needs (owner, 31 Dec 2026). With a client link: the block, the contact lines on the left and on the
    // right the code (60 pt, about 2 cm, which phones read easily) with its label beside it, clear of the code's quiet
    // zone. Without one (none, or revoked): one compact line, "Company · phone · email · website", in the muted small
    // style just above the page's running footer.
    const qrSize = 60, label = attr("View your job online", 9.5, { color: MUTED });
    const labelW = f.qr ? wide(label.s, label) : 0, right = f.qr ? qrSize + 12 + labelW + 16 : 0;
    const lines = f.details.map((s) => attr(s, 9.5, { color: DARK }));
    const textW = contentWidth - right;
    const compact = f.qr ? null : attr([trimmed(f.company), ...f.details].filter(Boolean).join(" · "), 8.5, { color: MUTED });
    const blockH = f.qr ? 10 + Math.max(lines.reduce((sum, a) => sum + height(a, textW) + 2, 0), qrSize) : height(compact, contentWidth);
    // It always prints whole on the last page: when it does not fit under the last words, the report is laid out again
    // with the last complete block on this page moved to a new page (see layout).
    if (y + (f.qr ? 10 : 8) + blockH > bottom) {
      const last = [...blockStarts].reverse().find((x) => x.page === pageNo && x.y > margin + 1);
      if (opts.noFooter) return;            // never a page that holds only the footer
      if (!opts.breakBefore && last) { pages.footerMiss = last.id; return; }
      pages.footerMiss = -1; return;
    }
    if (!f.qr) { draw(compact, margin, bottom - blockH, contentWidth); y = bottom; return; }
    let top = bottom - blockH;
    line(top);
    top += 10;
    let ty = top;
    for (const a of lines) { draw(a, margin, ty, textW); ty += height(a, textW) + 2; }
    const x0 = PAGE.w - margin - qrSize, cell = qrSize / f.qr.n;
    // One rectangle per run of dark modules in a row (the code is drawn, not a picture, so it stays sharp).
    f.qr.dark.forEach((row, r) => {
      for (let c = 0; c < f.qr.n;) {
        if (!row[c]) { c++; continue; }
        let e = c; while (e < f.qr.n && row[e]) e++;
        fill(x0 + c * cell, top + r * cell, (e - c) * cell, cell, BLACK);
        c = e;
      }
    });
    drawAt(label, x0 - 12 - labelW, top + qrSize / 2 - label.size * LINE / 2);
    y = bottom;
  }

  // Sign-off from the client or manager goes at the end, kept together on one page.
  const so = m.signoff;
  if (so) {
    startBlock();
    ensure(so.sig ? 170 : 90);
    text("Sign-off", 15, { weight: "semibold", color: brand, before: 14, after: 6 });
    if (so.link) text(`Approved by ${so.name} on the report link, ${so.when}${so.old ? ", for an earlier version of this report" : ""}.`, 11, { after: 8 });
    else {
      text(`Approved by ${so.who || so.name} on ${so.when}.`, 11, { after: 4 });
      text(so.how, 9.5, { color: DARK, after: 8 });
    }
    if (so.sig) {
      const h = 60, w = Math.min(contentWidth * 0.6, so.sig.w / Math.max(so.sig.h, 1) * h);
      ops.push({ t: "image", key: so.sig.key, x: margin, y, w, h, clip: null });
      y += h + 4;
      line(y, { to: margin + 240, color: GRAY, width: 0.5 });
      y += 4;
      text(so.name, 9.5, { color: DARK, after: 4 });
    }
  }
  reportFooter();
  return pages;
}
