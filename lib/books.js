// Single accounting cutover for go-live. Historical records stay in the
// cloned database for stock/bill lookup, but the live books open clean on
// 26 December 2026, after the Mayank-Krishna settlement, from the verified
// OutletOpeningBalance snapshot. Supplier and founder balances open at zero.
export const TESTING_MODE = false;
// Configurable go-live cutover. Set NEXT_PUBLIC_BOOKS_CUTOVER_DATE
// (YYYY-MM-DD) in Vercel before changing the opening date; the same
// value is read by server routes and client screens.
const configuredCutover =
  process.env.NEXT_PUBLIC_BOOKS_CUTOVER_DATE || "2026-12-26";
export const CUTOVER_DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/.test(configuredCutover)
  ? configuredCutover
  : "2026-12-26";
export const CUTOVER_MONTH = CUTOVER_DATE_TEXT.slice(0, 7);
export const CUTOVER_DATE = new Date(`${CUTOVER_DATE_TEXT}T00:00:00.000+05:30`);
export const SUPPLIER_NAME = "Mayank (Supplier)";

export function paiseToRupees(paise) {
  return Number(((Number(paise) || 0) / 100).toFixed(2));
}

export function roundGrams(value) {
  return Number((Number(value) || 0).toFixed(3));
}

// Split a purchase batch's outstanding amount into silver and labour in
// proportion to its recorded costs. Extra charges stay in labour/other so
// silver grams are never overstated.
export function purchaseOutstandingSplit(purchase) {
  const outstandingPaise = Math.max(0, Number(purchase?.outstandingPaise) || 0);
  const silverCostPaise = Math.max(0, Number(purchase?.silverCostPaise) || 0);
  const totalCostPaise = Math.max(0, Number(purchase?.totalCostPaise) || 0);
  const silverPaise =
    totalCostPaise > 0
      ? Math.round((outstandingPaise * silverCostPaise) / totalCostPaise)
      : 0;
  const labourPaise = outstandingPaise - silverPaise;
  const totalWeight = Math.max(0, Number(purchase?.totalWeightGrams) || 0);
  const silverGrams =
    totalCostPaise > 0 && silverCostPaise > 0
      ? roundGrams((totalWeight * outstandingPaise) / totalCostPaise)
      : 0;
  return { outstandingPaise, silverPaise, labourPaise, silverGrams };
}

// Krishna's unpaid half-share payable to Mayank as supplier.
// Opening snapshot carries the pre-December (November) half-share;
// December-onward purchase batches add half of their outstanding split.
// As batches are paid, this share falls with the outstanding amount.
export function supplierPayableSummary({ opening, purchases = [] }) {
  const openingSilverGrams = roundGrams(opening?.supplierSilverGrams);
  const openingLabourPaise = Math.max(
    0,
    Number(opening?.supplierLabourPaise) || 0
  );
  const openingSilverPaise = Math.max(
    0,
    Number(opening?.supplierSilverPaise) || 0
  );

  let purchaseDuePaise = 0;
  let purchaseSilverPaise = 0;
  let purchaseLabourPaise = 0;
  let purchaseSilverGrams = 0;
  const bySupplier = new Map();

  for (const purchase of purchases) {
    const split = purchaseOutstandingSplit(purchase);
    purchaseDuePaise += split.outstandingPaise;
    purchaseSilverPaise += split.silverPaise;
    purchaseLabourPaise += split.labourPaise;
    purchaseSilverGrams += split.silverGrams;
    const name = purchase.supplierName || "Supplier";
    bySupplier.set(name, (bySupplier.get(name) || 0) + split.outstandingPaise);
  }

  const krishnaSilverGrams = roundGrams(
    openingSilverGrams + purchaseSilverGrams / 2
  );
  const krishnaLabourPaise = Math.round(
    openingLabourPaise + purchaseLabourPaise / 2
  );
  const krishnaSilverPaise = Math.round(
    openingSilverPaise + purchaseSilverPaise / 2
  );

  return {
    // Outlet's recorded purchase-batch due (December onward).
    total: paiseToRupees(purchaseDuePaise),
    silver: paiseToRupees(purchaseSilverPaise),
    labour: paiseToRupees(purchaseLabourPaise),
    silverGrams: roundGrams(purchaseSilverGrams),
    bySupplier: [...bySupplier.entries()].map(([supplier, paise]) => ({
      supplier,
      due: paiseToRupees(paise),
    })),
    // The amount Mayank actually has to receive from Krishna.
    payableToMayankSupplier: {
      supplier: SUPPLIER_NAME,
      from: "Krishna (half share)",
      silverGrams: krishnaSilverGrams,
      silverValue: paiseToRupees(krishnaSilverPaise),
      labour: paiseToRupees(krishnaLabourPaise),
      totalValue: paiseToRupees(krishnaSilverPaise + krishnaLabourPaise),
      openingSilverGrams,
      openingLabour: paiseToRupees(openingLabourPaise),
    },
  };
}
