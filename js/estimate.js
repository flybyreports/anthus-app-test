// An estimate block as the report's printed copies show it (the PDF in pdf/layout.js and the Word copy in docx.js).
// A port of the Android app's Estimates.kt: Estimate.parse reads the block's data, EstimateMath works out the money
// exactly as every app and the service do (the service's docs/estimate-math-cases.json): whole cents, never floating
// point, the steps that can grow large in BigInt. The office does not edit estimates; it only prints what the phones wrote.
//
// On the wire an estimate block is an ordinary block (kind "estimate") whose priced items are in `lines` (objects);
// `items` is one readable line per item for older apps. Data written before that move kept the objects in `items`.

export const PRICE_MOST = 99_999_999, ITEMS_MOST = 100, BP_MOST = 2500;
const QTY = /^(\d{1,5})(?:\.(\d{1,2}))?$/;
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.trunc(x) : null);
const text = (x) => (x === undefined || x === null ? "" : String(x));

// The block's data (the record's `data`) as an estimate: { items, taxName, taxBasisPoints, goodForDays, discount, terms,
// chosen }. Anything unreadable comes back as an estimate with no items.
export function parseEstimate(d) {
  if (!isObj(d)) return { items: [], taxName: null, taxBasisPoints: null, goodForDays: null, discount: null, terms: null, chosen: null };
  const list = Array.isArray(d.lines) ? d.lines : Array.isArray(d.items) && d.items.some(isObj) ? d.items : [];
  const items = list.slice(0, ITEMS_MOST).map((o, i) => (isObj(o) ? {
    id: text(o.id) || `item${i}`,
    what: text(o.what),
    qty: text(o.qty) || "1",
    unit: text(o.unit),
    priceCents: num(o.priceCents),
    taxed: typeof o.taxed === "boolean" ? o.taxed : true,
    optional: o.optional === true,
    suggested: o.optional === true && o.suggested === true,
  } : null)).filter(Boolean);
  const x = d.discount;
  const discount = isObj(x) && (x.type === "amount" || x.type === "percent")
    ? { type: x.type, amountCents: num(x.amountCents), basisPoints: num(x.basisPoints), label: text(x.label) } : null;
  return {
    items,
    taxName: text(d.taxName) || null,
    taxBasisPoints: num(d.taxBasisPoints),
    goodForDays: num(d.goodForDays),
    discount,
    terms: d.terms === undefined || d.terms === null ? null : String(d.terms),
    chosen: Array.isArray(d.chosen) ? d.chosen.filter((c) => typeof c === "string") : null,
  };
}

// ---- The money ----
// The quantity in hundredths ("2.5" -> 250n); missing counts as "1". Null when it isn't a quantity.
function hundredths(qty) {
  const m = QTY.exec(qty === undefined || qty === null ? "1" : String(qty));
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] || "").padEnd(2, "0")) : null;
}
// round-half-up(qty x price) in cents, or null when not priced (or the quantity can't be read).
export function amount(qty, priceCents) {
  const h = hundredths(qty);
  if (h === null || priceCents === null || priceCents === undefined || priceCents < 0 || priceCents > PRICE_MOST) return null;
  return Number((h * BigInt(priceCents) + 50n) / 100n);
}
// { amounts, subtotal, discount, tax, total, hasTax, hasDiscount, unpriced } for these items. An item with no amount is in
// no total. A discount comes off the subtotal (an amount, never more than the subtotal, or a percent of it); the taxed
// part shrinks in proportion; tax is on the taxed items only.
export function totals(items, taxBasisPoints, discount) {
  const bp = taxBasisPoints !== null && taxBasisPoints !== undefined && taxBasisPoints >= 0 && taxBasisPoints <= BP_MOST ? taxBasisPoints : null;
  const hasTax = bp !== null && bp > 0;
  const amounts = items.map((it) => amount(it.qty, it.priceCents));
  let sub = 0n, taxed = 0n;
  items.forEach((it, i) => { if (amounts[i] !== null) { sub += BigInt(amounts[i]); if (it.taxed) taxed += BigInt(amounts[i]); } });
  let disc = 0n;
  if (discount && discount.type === "amount" && discount.amountCents !== null && discount.amountCents >= 0 && discount.amountCents <= PRICE_MOST)
    disc = BigInt(discount.amountCents) < sub ? BigInt(discount.amountCents) : sub;
  else if (discount && discount.type === "percent" && discount.basisPoints !== null && discount.basisPoints >= 0 && discount.basisPoints <= 10000)
    disc = (sub * BigInt(discount.basisPoints) + 5000n) / 10000n;
  // round-half-up(disc x taxed / subtotal) = (2 x disc x taxed + subtotal) / (2 x subtotal)
  const off = sub > 0n ? (2n * disc * taxed + sub) / (2n * sub) : 0n;
  const tax = hasTax ? ((taxed - off) * BigInt(bp) + 5000n) / 10000n : 0n;
  return { amounts, subtotal: Number(sub), discount: Number(disc), tax: Number(tax), total: Number(sub - disc + tax), hasTax, hasDiscount: disc > 0n,
    unpriced: amounts.some((a) => a === null) };
}
// The items the client gets: every item that isn't optional, and the optional ones chosen (before the client has chosen,
// `chosen` null: the ones the business suggests).
export const included = (e, chosen) => e.items.filter((it) => !it.optional || (chosen ? chosen.includes(it.id) : it.suggested));
export const hasOptional = (e) => e.items.some((it) => it.optional);
// What the printed copies show: every item's own amount, and the sums of the items that count.
export function printedTotals(e) {
  const all = totals(e.items, e.taxBasisPoints, e.discount);
  return hasOptional(e) ? { ...totals(included(e, e.chosen), e.taxBasisPoints, e.discount), amounts: all.amounts } : all;
}

// ---- Words ----
const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
// "$4,850.00": dollars and cents, always.
export const money = (cents) => (cents < 0 ? "-$" : "$") + `${group(Math.floor(Math.abs(cents) / 100))}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
// "5.3%" from 530 basis points, "6%" from 600, "8.25%" from 825.
export const percent = (bp) => `${Math.trunc(bp / 100)}${bp % 100 ? "." + String(bp % 100).padStart(2, "0").replace(/0+$/, "") : ""}%`;
// The discount's line: its label ("Discount" when none), with the percent for a percent discount ("Discount 10%").
export function discountLabel(d) {
  const label = String(d.label || "").trim() || "Discount";
  return d.type === "percent" && !label.includes("%") ? `${label} ${percent(d.basisPoints || 0)}` : label;
}
// "40 ft", "2", "" (a quantity of 1 with no unit says nothing).
export const qtyLine = (it) => (it.unit.trim() ? `${it.qty} ${it.unit}` : it.qty !== "1" ? it.qty : "");
// The line under an item's name: "12 bundles × $42.50", and for an optional item whether the client chose it.
export const qtyPrice = (it) => { const q = qtyLine(it); return [q, it.priceCents !== null && q ? "× " + money(it.priceCents) : ""].filter(Boolean).join(" "); };
export function itemSub(e, it) {
  const s = qtyPrice(it);
  if (!it.optional) return s;
  return [s, e.chosen === null ? "Optional" : e.chosen.includes(it.id) ? "Optional · Chosen" : "Optional · Not chosen"].filter(Boolean).join(" · ");
}
export const goodFor = (days) => `Good for ${days} ${days === 1 ? "day" : "days"}`;
