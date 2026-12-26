// Ek hi profit definition — saari screens (dashboard, bills, reports,
// expenses, monthly closing, financial) yahi use karti hain.
//
//   Bill amount (GST ke saath, customer ne jo diya)
//   − GST (sarkar ko dena hai, hamara paisa nahi)      = Sales (GST ke bina)
//   − Replacement cost (bika maal aaj ke rate par dobara
//     banane ki laagat: silver sale-day rate + making + packaging)
//   − Exchange par wapas aaye purane piece ka profit reversal (GST ke bina)
//   = Gross profit (before expenses and silver adjustment)
//   + Silver adjustment (confirmed matching se)
//   − Kharcha (expenses)
//   = Net profit
//
// Acquisition cost (asal khareed laagat) sirf inventory reconciliation ke
// liye hai, profit ke liye nahi — dono hamesha label karke alag dikhao.

export const PROFIT_FORMULA =
  "Net profit = Retail sales (excl. GST) + Wholesale sales (as billed, no GST) − Replacement cost " +
  "(retail: sale-day rate + making + packaging; wholesale: silver + making, no packaging) " +
  "− Exchange profit reversal + Silver adjustment (confirmed) − Expenses. " +
  "Retail GST payable is excluded from profit. Gross profit is before expenses and silver adjustment.";

// Wholesale bill: Mayank ka niyam (26 Dec 2026) — packaging nahi,
// GST bilkul nahi. Jo amount bill me likha, wahi final sale hai.
// Purane wholesale bills me saleType nahi tha, customer naam se pehchano.
export function isWholesaleSale(sale) {
  return (
    sale?.saleType === "wholesale" ||
    /^\s*wholesale\s*$/i.test(sale?.customerSnapshot?.name || "")
  );
}

// Wholesale cost me packaging kabhi nahi. Purane bill (jaise 000020)
// ke snapshot me packaging juda tha — padhte waqt ghata do, taaki
// purana bill bhi sahi profit dikhaye bina data badle.
export function itemReplacementCost(item, sale) {
  const cost = item?.replacementCostAtSale ?? item?.costAtSale;
  if (cost == null || !Number.isFinite(Number(cost))) return null;
  if (isWholesaleSale(sale)) {
    return round2(num(cost) - num(item?.packagingCostAtSale));
  }
  return round2(cost);
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const round2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;

// GST jo bill ke andar shamil hai. Tax snapshot ho toh wahi, warna rate se.
// Snapshot ka totalTax 0 = snapshot bana hi nahi (schema default 0 hai),
// asal GST 0 nahi — use missing maan kar rate se nikalo.
export function gstInBill(sale) {
  if (isWholesaleSale(sale)) return 0;
  const snap = sale?.taxSnapshot || {};
  if (
    snap.totalTax != null &&
    Number.isFinite(Number(snap.totalTax)) &&
    num(snap.totalTax) > 0
  ) {
    return round2(snap.totalTax);
  }
  const rate = num(snap.rate) || 3;
  const net = num(sale?.netAmount);
  return round2(net - net / (1 + rate / 100));
}

export function salesExGst(sale) {
  // Wholesale: GST hai hi nahi, billed amount hi sale hai.
  if (isWholesaleSale(sale)) return round2(sale?.netAmount);
  const snap = sale?.taxSnapshot || {};
  if (snap.taxableValue != null && Number.isFinite(Number(snap.taxableValue)) && num(snap.taxableValue) > 0) {
    return round2(snap.taxableValue);
  }
  return round2(num(sale?.netAmount) - gstInBill(sale));
}

// Ek piece ka profit. Retail: finalPrice GST-inclusive hai, GST ghatao.
// Wholesale (sale pass karo): finalPrice hi sale hai, packaging bhi nahi.
export function itemProfitExGst(item, gstRate = 3, sale = null) {
  const cost = itemReplacementCost(item, sale);
  if (cost == null) return null;
  if (isWholesaleSale(sale)) return round2(num(item.finalPrice) - cost);
  const exGst = num(item.finalPrice) / (1 + num(gstRate) / 100);
  return round2(exGst - cost);
}

// Exchange me wapas aaye piece ka purana profit, GST ke bina.
// returnedProfitReversed purane bills me GST-inclusive snapshot hai;
// creditAmount par GST ghata kar ex-GST karte hain.
export function returnedProfitExGst(sale) {
  const reversed = num(sale?.returnedProfitReversed);
  if (!reversed) return 0;
  if (sale?.profitBasis === "ex_gst") return round2(reversed);
  const rate = num(sale?.taxSnapshot?.rate) || 3;
  const credit = (sale?.replacedItems || []).reduce(
    (s, r) => s + num(r.creditAmount),
    0
  ) || num(sale?.replacementCredit);
  const gstOnCredit = credit - credit / (1 + rate / 100);
  return round2(reversed - gstOnCredit);
}

// Poore bill ka profit breakdown. Cost missing ho toh grossProfit null —
// andaza nahi lagate.
export function billProfit(sale) {
  const billedInclGst = round2(sale?.netAmount);
  const gstPayable = gstInBill(sale);
  const sales = salesExGst(sale);

  let replacementCost = 0;
  let acquisitionCost = 0;
  let missingCost = 0;
  for (const item of sale?.items || []) {
    const cost = itemReplacementCost(item, sale);
    if (cost == null) missingCost += 1;
    else replacementCost += cost;
    const acq = item.actualAcquisitionCost ?? item.calculatedSourceCost;
    if (acq != null && Number.isFinite(Number(acq))) acquisitionCost += num(acq);
  }

  const exchangeReversal = returnedProfitExGst(sale);
  const complete = missingCost === 0 && (sale?.items || []).length > 0;

  return {
    billedInclGst,
    gstPayable,
    salesExGst: sales,
    replacementCost: complete ? round2(replacementCost) : null,
    acquisitionCost: round2(acquisitionCost),
    exchangeProfitReversal: exchangeReversal,
    grossProfit: complete
      ? round2(sales - replacementCost - exchangeReversal)
      : null,
    missingCostItems: missingCost,
    complete,
  };
}

// Kai bills ka kul. Net = gross + silver adjustment − kharcha (+ other income).
export function profitSummary(sales, { expenses = 0, silverAdjustment = 0, otherIncome = 0 } = {}) {
  let billed = 0, gst = 0, exGst = 0, replacement = 0, acquisition = 0, reversal = 0, gross = 0, missing = 0;
  // Complete tabhi jab har bill complete ho — bina items wala bill
  // missingCost 0 rakhta hai lekin uska profit bhi unknown hai.
  let complete = true;
  for (const sale of sales || []) {
    const b = billProfit(sale);
    billed += b.billedInclGst;
    gst += b.gstPayable;
    exGst += b.salesExGst;
    acquisition += b.acquisitionCost;
    reversal += b.exchangeProfitReversal;
    missing += b.missingCostItems;
    if (!b.complete) complete = false;
    if (b.complete) {
      replacement += b.replacementCost;
      gross += b.grossProfit;
    }
  }
  return {
    billedInclGst: round2(billed),
    gstPayable: round2(gst),
    salesExGst: round2(exGst),
    replacementCost: complete ? round2(replacement) : null,
    acquisitionCost: round2(acquisition),
    exchangeProfitReversal: round2(reversal),
    grossProfit: complete ? round2(gross) : null,
    silverAdjustment: round2(silverAdjustment),
    expenses: round2(expenses),
    otherIncome: round2(otherIncome),
    netProfit: complete
      ? round2(gross + num(silverAdjustment) + num(otherIncome) - num(expenses))
      : null,
    missingCostItems: missing,
    complete,
    formula: PROFIT_FORMULA,
  };
}
