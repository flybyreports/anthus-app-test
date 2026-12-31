// The Step 2 report presets (owner's brief, 30 Dec 2026): Photo report, Inspection report and Insurance documentation,
// each also with Full-width photos. A preset is the layout only, drawn from the same report; the report's type stays in
// its title. A port of the Android app's ReportPreset.kt (PresetPlan) and PresetPdf.kt (presetBody), which follow the
// iPhone's ReportPreset.swift: same parts, same order, same words, same sizes. The PDF (layout.js) and the Word copy
// (docx.js) both print from the same plan, so they always agree. When the phones' presets change, change this the same way.
//
// Nothing here is written that the report does not hold, apart from the photo labels ("Photo 3", "Evidence 3"), the photo
// numbers beside each finding and the capture details Insurance documentation spells out.

// ---- What a client copy shows (the phones' ClientBlocks) ----
const UNANSWERED = /^#\d+ [\s\S]*? Not answered\.( Note: [\s\S]*)?$/;
// A list's items as the client sees them: only those with words, and never a checklist item that was not answered.
export const listItems = (b) => (b.items || []).flatMap((s) => String(s ?? "").split("\n")).filter((s) => s.trim() && !UNANSWERED.test(s.trim()));
// `o.estimatesOn`: false while the company has estimates off, so an estimate prints nothing (left out here).
function hasContent(b, o = {}) {
  switch (b.kind) {
    case "title": case "meta": return true;
    case "bullets": return listItems(b).length > 0;
    case "photo": return !!b.photo;
    case "estimate": return o.estimatesOn !== false && !!(b.estimate && b.estimate.items.length);      // printed only while the company has estimates on
    default: return !!String(b.text || "").trim();
  }
}
// What fills a section under its heading: words, a list, or a photo that prints. An estimate carries its own title
// ("Estimate"), so a heading with only an estimate under it would sit straight on top of another title: it is left out,
// as is a heading with nothing under it at all (owner's report review, 31 Dec 2026: no empty headings, in any look).
export const fillsSection = (b) => b.kind !== "title" && b.kind !== "meta" && b.kind !== "heading" && b.kind !== "estimate" &&
  (b.kind !== "photo" || !!(b.photo && b.photo.key));
// No empty headings, text or lists, no unanswered checklist lines, and no heading with nothing under it.
export function visible(blocks, o = {}) {
  const kept = blocks.filter((b) => hasContent(b, o));
  return kept.filter((b, i) => {
    if (b.kind !== "heading") return true;
    for (const x of kept.slice(i + 1)) {
      if (x.kind === "heading") return false;
      if (fillsSection(x)) return true;
    }
    return false;
  });
}

// ---- The plan: what a preset prints, in order (PresetPlan.of) ----
// The single-photo area rule (Photo report): two or more sections next to each other that hold only photos, one or two
// each, share one photo grid; each photo then carries its section heading as a small label above it.
export const MERGE_MAX_PHOTOS = 2;
// Parts: { t: "heading", text } | { t: "text", text } | { t: "bullets", block } | { t: "photos", cells, single } | { t: "other", block }
// `single`: the run is the only photo of its section, so it prints larger (owner's report review, 31 Dec 2026; see
// presetBody); never for the Photo report's shared grid of single-photo areas.
//        | { t: "glance", entries: [{ heading, photoNumbers, items, finding }] }   (`finding`: see findingOf)
// A cell: { block, photo, number, label, heading }, `label` set only for photos of merged sections.
export function plan(preset, shown) {
  const numbers = new Map();
  { let n = 0; for (const b of shown) if (b.kind === "photo") numbers.set(b, ++n); }
  const body = shown.filter((b) => b.kind !== "title" && b.kind !== "meta");
  const sections = [];
  let heading = null, current = [];
  for (const b of body) {
    if (b.kind === "heading") {
      if (heading !== null || current.length) sections.push({ heading, blocks: current });
      heading = String(b.text || "").trim(); current = [];
    } else current.push(b);
  }
  if (heading !== null || current.length) sections.push({ heading, blocks: current });
  const photosOf = (s) => s.blocks.filter((b) => b.kind === "photo");
  const photoOnly = (s) => s.blocks.length > 0 && s.blocks.every((b) => b.kind === "photo");
  const cell = (b, label, head) => (b.photo ? { block: b, photo: b.photo, number: numbers.get(b) || 0, label, heading: head } : null);

  const parts = [];
  // A section's blocks in order; runs of photos become one photos part.
  const sectionBody = (s) => {
    let run = [];
    const single = s.blocks.filter((b) => b.kind === "photo" && b.photo && b.photo.key).length === 1;
    const flush = () => { if (run.length) { parts.push({ t: "photos", cells: run, single: single && run.length === 1 }); run = []; } };
    for (const b of s.blocks) {
      if (b.kind === "photo") { const c = cell(b, null, s.heading); if (c) run.push(c); continue; }
      flush();
      if (b.kind === "paragraph") parts.push({ t: "text", text: String(b.text || "").trim() });
      else if (b.kind === "bullets") parts.push({ t: "bullets", block: b });
      else parts.push({ t: "other", block: b });
    }
    flush();
  };
  if (preset === "photo-report") {
    for (let i = 0; i < sections.length;) {
      let j = i;
      while (j < sections.length && sections[j].heading !== null && photoOnly(sections[j]) && photosOf(sections[j]).length <= MERGE_MAX_PHOTOS) j++;
      if (j - i >= 2) {
        parts.push({ t: "photos", cells: sections.slice(i, j).flatMap((s) => photosOf(s).map((b) => cell(b, s.heading, s.heading)).filter(Boolean)) });
        i = j;
        continue;
      }
      const s = sections[i];
      if (s.heading !== null) parts.push({ t: "heading", text: s.heading });
      sectionBody(s);
      i += 1;
    }
  } else if (preset === "inspection") {
    // Findings at a glance: each headed section that has a list or photos, with its photo numbers and its list items.
    // Those lists are printed there only (once), so the sections below hold the text and photos.
    const glance = new Map();
    sections.forEach((s, k) => {
      if (s.heading === null) return;
      const items = s.blocks.filter((b) => b.kind === "bullets").flatMap(listItems);
      const nums = photosOf(s).filter((b) => b.photo).map((b) => numbers.get(b));
      const first = s.blocks.find((b) => b.kind === "paragraph" && String(b.text || "").trim());
      if (items.length || nums.length) glance.set(k, { heading: s.heading, photoNumbers: nums, items, finding: first ? findingOf(first.text) : "" });
    });
    if (glance.size) parts.push({ t: "glance", entries: [...glance.values()] });
    sections.forEach((s, k) => {
      const listed = glance.has(k) && glance.get(k).items.length > 0;
      const rest = listed ? s.blocks.filter((b) => b.kind !== "bullets") : s.blocks;
      if (!rest.length) return;             // a section that was only a list: it is in the glance, once
      // What is left prints on its own (an estimate, with its own title): no heading over nothing.
      if (s.heading !== null && rest.some(fillsSection)) parts.push({ t: "heading", text: s.heading });
      sectionBody({ heading: s.heading, blocks: rest });
    });
  } else {
    for (const s of sections) {
      if (s.heading !== null) parts.push({ t: "heading", text: s.heading });
      sectionBody(s);
    }
  }
  const photoCount = parts.reduce((n, p) => n + (p.t === "photos" ? p.cells.length : 0), 0);
  // A report with exactly one photo prints it full width (aspect ratio kept), whatever was chosen.
  return { parts, photoCount, fullWidth: (chosen) => chosen || photoCount === 1 };
}

// Findings at a glance: the contractor's own words for a section, short (owner's follow-up, 31 Dec 2026): the first
// sentence of its first paragraph, cut at a word to about 120 letters with "…". Nothing added, nothing inferred.
export const FINDING_MAX = 120;
export function findingOf(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  const m = /^.*?[.!?](?=\s|$)/.exec(t);
  let s = m ? m[0] : t;
  if ([...s].length <= FINDING_MAX) return s;
  const cut = [...s].slice(0, FINDING_MAX).join("");
  const at = cut.lastIndexOf(" ");
  return (at > FINDING_MAX / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–—]+$/, "") + "…";
}

// "Photo 4", "Photos 1–3", "Photos 1, 3, 5–6".
export function photoRefs(nums) {
  if (!nums.length) return "";
  const sorted = [...new Set(nums)].sort((a, b) => a - b), ranges = [];
  let start = sorted[0], prev = start;
  for (const n of [...sorted.slice(1), null]) {
    if (n === prev + 1) { prev = n; continue; }
    ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = n; prev = n;
  }
  return (sorted.length === 1 ? "Photo " : "Photos ") + ranges.join(", ");
}

// The photo's line of capture details, without the area when the area is printed just above it (its heading or label).
// The contractor's caption is never touched.
export function stampFor(c) {
  const line = c.photo.presetLine || "", area = String(c.photo.area || "").trim(), above = c.label ?? c.heading;
  return area && above != null && area === String(above).trim() && line.startsWith(area + " · ") ? line.slice(area.length + 3) : line;
}

const ON_SITE_RADIUS_M = 200;
const roundedMeters = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
// Unknown is never shown as off site: "No" only when the photo is clearly outside the radius even allowing for its
// location accuracy, and only against a pin a person set (an address or "Pin here now").
export function onSiteText(p, job) {
  if (!job || job.lat === null || job.lon === null || job.pinFromCapture || p.toJob === null) return "Not checked (the job has no confirmed site)";
  if (p.toJob < ON_SITE_RADIUS_M) return `Yes (within ${ON_SITE_RADIUS_M} m of the job site)`;
  const acc = p.accuracy || 0;
  return p.toJob - acc >= ON_SITE_RADIUS_M ? `No (about ${roundedMeters(p.toJob)} from the job site)`
    : `Not confirmed (within the location's accuracy of ±${Math.round(acc)} m)`;
}
const FACING = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
// Insurance documentation: the capture details as labelled lines, spelled out. Only what was recorded is stated; a
// missing place says "Not recorded", never a guessed one. Nothing here says an insurer accepts anything.
export function evidenceFacts(p, job) {
  const out = [];
  if (p.video) out.push(["Type", "Video still"]);
  if (String(p.area || "").trim()) out.push(["Area", String(p.area).trim()]);
  out.push(["Taken", p.takenText]);
  if (p.lat !== null && p.lon !== null) {
    out.push(["Location", "Recorded" + (p.accuracy !== null ? ` (±${Math.round(p.accuracy)} m)` : "")]);
    out.push(["Coordinates", `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`]);
    out.push(["On site", onSiteText(p, job)]);
  } else {
    out.push(["Location", "Not recorded"]);
    out.push(["On site", "Unknown (no location recorded)"]);
  }
  if (p.heading !== null) out.push(["Facing", FACING[Math.floor((((p.heading % 360) + 360) % 360 + 22.5) / 45) % 8]]);
  return out;
}

// ---- The PDF (PresetPdf.kt) ----
// `d` is what layout.js lends: its page position (d.y), page breaks, text helpers and colors, so the presets share the
// footer, the company line on later pages, lists (with checklist labels) and the sign-off.
const DKGRAY = "#444444", BLACK = "#000000";
const CAPTION_PT = 10, STAMP_PT = 9.5;
const MIN_DPI = 150;                     // never printed larger than the photo's own dots allow at 150 to the inch

// The header: the logo (or the company's name), the title and job, then the job's details as stacked labels in two
// columns that wrap. No band.
export function presetHeader(m, d, title, subline, meta) {
  const { margin, contentWidth } = d;
  if (m.logo) {
    const w = Math.min(160, m.logo.w / Math.max(m.logo.h, 1) * 34), h = w * m.logo.h / Math.max(m.logo.w, 1);
    d.push({ t: "image", key: m.logo.key, x: margin, y: d.y, w, h, clip: null });
    d.y += h + 14;
  } else if (String(m.company || "").trim()) d.text(m.company.toUpperCase(), 9.5, { weight: "bold", color: d.brand, spaced: true, after: 10 });
  d.text(title, 22, { weight: "bold", after: subline ? 2 : 10 });
  if (subline) d.text(subline, 13, { color: DKGRAY, after: 12 });
  const details = [["Address", (m.job && m.job.address) || ""], ["Date", m.dateLong], ["Visit date", m.visitDate ? m.visitDate.long : ""], ["Client", (m.job && m.job.contactName) || ""], ["Prepared by", m.preparedBy || ""]]
    .filter((f) => String(f[1]).trim());
  if (details.length) {
    d.line(d.y);
    d.y += 8;
    const colW = (contentWidth - 10) / 2;
    for (let i = 0; i < details.length; i += 2) {
      const row = details.slice(i, i + 2), values = row.map((f) => d.attr(f[1], 10.5));
      row.forEach((f, k) => {
        const x = margin + k * (colW + 10);
        d.drawAt(d.attr(f[0], 9.5, { color: d.muted }), x, d.y + 9.5 - d.ascent * 9.5);
        d.draw(values[k], x, d.y + 14, colW);
      });
      d.y += 14 + Math.max(...values.map((a) => d.height(a, colW))) + 8;
    }
    d.line(d.y);
  } else if (meta) d.text(meta, 10, { color: d.muted, after: 0 });
  d.y += 14;
}

// The body, from the plan.
export function presetBody(p, preset, chosenFullWidth, d) {
  const { margin, contentWidth, bottom, gap } = d;
  const fullWidth = p.fullWidth(chosenFullWidth);
  // The whole photo in a box: as wide as the box allows by its shape, never cropped or enlarged.
  const fit = (ph, boxW, boxH) => {
    const ratio = ph.h / Math.max(ph.w, 1);
    let w = Math.min(boxW, ph.w * 72 / MIN_DPI), h = w * ratio;
    if (h > boxH) { h = boxH; w = h / ratio; }
    return [w, h];
  };
  const picture = (key, pixels, x, top, w, h) => d.picture({ key, pixels, quality: 0.7 }, x, top, w, h, 0);
  // A section's only photo, when the photos are otherwise two across (the full-width option and a report with one photo
  // stay as they are): the text width, at most 40% of the usable page height, shape kept, at the left.
  // (270 pt: 40% of the usable height, as the phones; never enlarged past 150 dots to the inch.)
  const singleMaxH = 270;
  const singleSize = (ph) => { const ratio = ph.h / Math.max(ph.w, 1); let w = Math.min(contentWidth, ph.w * 72 / MIN_DPI), h = w * ratio; if (h > singleMaxH) { h = singleMaxH; w = h / ratio; } return [w, h]; };

  // ---- Photo report and Inspection: equal columns (two, or one with the full-width option) ----
  const cols = fullWidth ? 1 : 2;
  const cellW = (contentWidth - gap * (cols - 1)) / cols;
  const boxH = fullWidth ? 400 : cellW;             // a square box two across: wide and upright photos both read well
  const laid = (c, single = false) => {
    if (!c.photo.key) return null;
    const [w, h] = single ? singleSize(c.photo) : fit(c.photo, cellW, boxH), caption = String(c.block.text || "").trim();
    const tw = single ? Math.min(contentWidth, Math.max(w, 160)) : cellW;      // a single photo's caption: as wide as the photo, at least 160 pt
    // A section's only photo narrower than the text width: centered, its caption centered under it at the photo's width.
    const centered = single && w < contentWidth - 0.5;
    const label = c.label != null ? d.attr(c.label, 10, { weight: "bold", color: DKGRAY }) : null;
    const cap = d.attr(`Photo ${c.number}` + (caption ? ` · ${caption}` : ""), CAPTION_PT, { weight: "bold", center: centered });
    const stamp = d.attr(stampFor(c), STAMP_PT, { color: d.muted, center: centered });
    return { c, key: c.photo.key, w, h, tw, single, centered, label, labelH: label ? d.height(label, tw) : 0, cap, capH: d.height(cap, tw), stamp, stampH: d.height(stamp, tw) };
  };
  // A single photo at the largest height (not below the 25% floor) whose row fits in `room`; unchanged when none does.
  const resize = (l, h) => { const w = h * l.w / Math.max(l.h, 1), tw = Math.min(contentWidth, Math.max(w, 160));
    return { ...l, w, h, tw, centered: w < contentWidth - 0.5, capH: d.height(l.cap, tw), stampH: d.height(l.stamp, tw),
      cap: { ...l.cap, center: w < contentWidth - 0.5 }, stamp: { ...l.stamp, center: w < contentWidth - 0.5 } }; };
  const singleAt = (l, room) => {
    const floor = Math.min(l.h, d.singleMinH);
    if (rowH([resize(l, floor)]) > room) return l;
    let lo = floor, hi = l.h;
    for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (rowH([resize(l, mid)]) <= room) lo = mid; else hi = mid; }
    return resize(l, lo);
  };
  const labelH = (row) => { const h = Math.max(...row.map((l) => l.labelH)); return h > 0 ? h + 4 : 0; };
  // Each caption sits right under its own photo, so a row is as tall as its tallest photo and caption.
  const rowH = (row) => labelH(row) + Math.max(...row.map((l) => l.h + 6 + l.capH + 2 + l.stampH));
  const gridRow = (input) => {
    let row = input;
    // A row that misses the foot of the page by a little is printed slightly smaller (never below 85%) rather than
    // leaving the space empty and moving to the next page.
    const room = bottom - d.y;
    if (rowH(row) > room && !row[0].single) {
      const tallest = Math.max(...row.map((l) => l.h)), fixed = rowH(row) - tallest, s = (room - fixed) / tallest;
      if (s >= 0.85) row = row.map((l) => ({ ...l, w: l.w * s, h: l.h * s }));
    } else if (rowH(row) > room && row[0].single) {
      // A section's only photo shrinks to the room left (shape kept) before it moves to a new page, down to 25% of the
      // usable page height (owner's follow-up, 31 Dec 2026); it moves only if it still does not fit.
      row = [singleAt(row[0], room)];
    }
    const lh = labelH(row);
    d.ensure(rowH(row));
    row.forEach((l, k) => {
      const x = margin + k * (cellW + gap);
      const px = l.centered ? margin + (contentWidth - l.w) / 2 : x, tx = l.centered ? margin + (contentWidth - l.tw) / 2 : x;
      if (l.label) d.draw(l.label, x, d.y, l.tw);
      picture(l.key, fullWidth || l.single ? 1800 : 1100, px, d.y + lh, l.w, l.h);
      d.draw(l.cap, tx, d.y + lh + l.h + 6, l.tw);
      d.draw(l.stamp, tx, d.y + lh + l.h + 6 + l.capH + 2, l.tw);
    });
    d.y += rowH(row) + 14;
  };
  const chunked = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

  // ---- Insurance documentation: one evidence photo at a time, large, its details beside or under it ----
  const evidence = (c, single = false) => {
    if (!c.photo.key) return null;
    const title = d.attr(`Evidence ${c.number}`, 12, { weight: "bold" }), titleH = d.height(title, contentWidth);
    const caption = String(c.block.text || "").trim();
    const facts = evidenceFacts(c.photo, d.job);
    if (!fullWidth && !single) {
      // The photo on the left, up to about two-thirds of the line; its caption and details in a column right beside it.
      const [w, h] = fit(c.photo, contentWidth * 0.62, 280);
      const sideX = margin + w + 16, sideW = contentWidth - w - 16;
      const cap = caption ? d.attr(caption, 10.5) : null, capH = cap ? d.height(cap, sideW) : 0;
      const ls = facts.map(([k, v]) => { const a = d.attr(k, 9.5, { color: d.muted }), b = d.attr(v, 10); return [a, d.height(a, sideW), b, d.height(b, sideW)]; });
      const sideH = (cap ? capH + 10 : 0) + ls.reduce((sum, [, ah, , bh]) => sum + ah + 1 + bh + 7, 0);
      const need = titleH + 6 + Math.max(h, sideH);
      return { height: need + 24, draw: () => {
        d.ensure(need);
        d.draw(title, margin, d.y, contentWidth);
        const top = d.y + titleH + 6;
        picture(c.photo.key, 1800, margin, top, w, h);
        let sy = top;
        if (cap) { d.draw(cap, sideX, sy, sideW); sy += capH + 10; }
        for (const [a, ah, b, bh] of ls) { d.draw(a, sideX, sy, sideW); sy += ah + 1; d.draw(b, sideX, sy, sideW); sy += bh + 7; }
        d.y = top + Math.max(h, sideH) + 10;
        d.line(d.y); d.y += 14;
      } };
    }
    // Full width: the photo across the page (never enlarged), then the caption and the details in three columns. A
    // section's only photo (not full width otherwise) is laid out the same way, at most 40% of the usable page height.
    const [w0, h0] = single ? singleSize(c.photo) : fit(c.photo, contentWidth, 430);
    const colW = (contentWidth - 20) / 3;
    const rows = chunked(facts, 3).map((r) => r.map(([k, v]) => { const a = d.attr(k, 9.5, { color: d.muted }), b = d.attr(v, 10); return [a, d.height(a, colW), b, d.height(b, colW)]; }));
    const rowHeight = (r) => Math.max(...r.map(([, ah, , bh]) => ah + 1 + bh));
    const factsH = rows.reduce((sum, r) => sum + rowHeight(r) + 7, 0);
    // A section's only photo narrower than the text width is centered, its caption centered under it at its width
    // (at least 160 pt); before the item moves to a new page the photo shrinks to the room left, down to 25% of the
    // usable page height (owner's follow-up, 31 Dec 2026).
    const at = (h) => {
      const w = single ? h * w0 / Math.max(h0, 1) : w0, centered = single && w < contentWidth - 0.5;
      const capW = centered ? Math.min(contentWidth, Math.max(w, 160)) : contentWidth;
      const cap = caption ? d.attr(caption, 10.5, { center: centered }) : null, capH = cap ? d.height(cap, capW) : 0;
      return { w, h, centered, capW, cap, capH, need: titleH + 6 + h + 8 + (cap ? capH + 8 : 0) + factsH };
    };
    const full = at(h0), least = single ? at(Math.min(h0, d.singleMinH)) : full;
    return { height: full.need + 14, least: least.need + 14, draw: () => {
      let g = full;
      const room = bottom - d.y;
      if (single && full.need > room && least.need <= room) {
        let lo = least.h, hi = h0;
        for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (at(mid).need <= room) lo = mid; else hi = mid; }
        g = at(lo);
      }
      d.ensure(g.need);
      d.draw(title, margin, d.y, contentWidth); d.y += titleH + 6;
      picture(c.photo.key, 1800, g.centered ? margin + (contentWidth - g.w) / 2 : margin, d.y, g.w, g.h); d.y += g.h + 8;
      if (g.cap) { d.draw(g.cap, g.centered ? margin + (contentWidth - g.capW) / 2 : margin, d.y, g.capW); d.y += g.capH + 8; }
      for (const r of rows) {
        r.forEach(([a, ah, b], k) => { const x = margin + k * (colW + 10); d.draw(a, x, d.y, colW); d.draw(b, x, d.y + ah + 1, colW); });
        d.y += rowHeight(r) + 7;
      }
      d.line(d.y); d.y += 14;
    } };
  };

  // ---- Findings at a glance (Inspection): only the report's own headings, list items and photo numbers ----
  const glance = (entries) => {
    d.ensure(80);
    d.text("Findings at a glance", 14, { weight: "bold", before: 4, after: 6 });
    for (const e of entries) {
      const refs = photoRefs(e.photoNumbers);
      const runs = [{ s: e.heading, weight: "bold", color: BLACK }, ...(refs ? [{ s: "  ·  " + refs, weight: "regular", color: d.muted }] : []),
        ...(e.finding ? [{ s: "  —  " + e.finding, weight: "regular", color: BLACK }] : [])];
      const lines = d.richLines(runs, 11, contentWidth - 14), h = d.linesHeight(lines.length, 11);
      d.ensure(h + 4);
      d.drawAt(d.attr("•", 11, { color: d.brand }), margin + 2, d.y + 11 - d.ascent * 11);
      d.drawRich(lines, 11, margin + 14, d.y);
      d.y += h + 3;
      for (const item of e.items) {
        d.ensure(14);
        d.drawAt(d.attr("–", 10.5, { color: d.muted }), margin + 16, d.y + 10.5 - d.ascent * 10.5);
        d.text(item, 10.5, { indent: 28, after: 3 });
      }
      d.y += 4;
    }
    d.y += 4; d.line(d.y); d.y += 6;
  };

  const heading = (t, room) => {
    d.startBlock();
    d.y += 12;
    d.ensure(room);
    d.text(t, 14, { weight: "bold", after: 6 });
  };

  const parts = p.parts;
  let pending = null, pendingEvidence = null;      // the next run, measured early to keep its heading with its first row
  parts.forEach((part, k) => {
    if (part.t === "heading") {
      // Keep the heading with its observation text and the first row of its photos (one finding together).
      let room = 30, n = k + 1;
      while (parts[n] && parts[n].t === "text") { room += d.height(d.attr(parts[n].text, 11), contentWidth) + 8; n += 1; }
      const next = parts[n];
      if (next && next.t === "photos" && preset !== "insurance") {
        pending = next.cells.map((c) => laid(c, next.single && !fullWidth)).filter(Boolean);
        const r = chunked(pending, cols)[0];
        room += r ? (r[0].single ? rowH([resize(r[0], Math.min(r[0].h, d.singleMinH))]) : rowH(r) - Math.max(...r.map((l) => l.h)) * 0.15) : 0;
      } else if (next && next.t === "photos") {
        pendingEvidence = next.cells.length ? evidence(next.cells[0], next.single && !fullWidth) : null;
        room += pendingEvidence ? (pendingEvidence.least ?? pendingEvidence.height) : 0;
      } else if (next && next.t === "other") room += 110;      // an estimate's title and first lines
      else room += 40;
      heading(part.text, Math.min(room, bottom - margin - 40));
    } else if (part.t === "text") d.text(part.text, 11, { after: 8 });
    else if (part.t === "bullets") d.words(part.block);
    else if (part.t === "glance") { d.startBlock(); glance(part.entries); }
    else if (part.t === "photos") {
      if (preset === "insurance") part.cells.forEach((c, n) => {
        const withHeading = n === 0 && !!pendingEvidence;      // the first item goes with its section's heading
        const ev = withHeading ? pendingEvidence : evidence(c, part.single && !fullWidth);
        if (n === 0) pendingEvidence = null;
        if (ev && !withHeading) d.startBlock();
        if (ev) ev.draw();
      });
      else {
        const rows = pending || part.cells.map((c) => laid(c, part.single && !fullWidth)).filter(Boolean);
        pending = null;
        chunked(rows, cols).forEach(gridRow);
      }
    }
    else if (part.t === "other") { d.startBlock(); d.other(part.block); }      // an estimate, printed as in every look
  });
}
