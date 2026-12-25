// Bill payments ki dated lines — cash/bank ka ek hi source.
// Naye bills me paymentHistory hota hai (initial + due collections).
// Purane bills me nahi hai: paymentSummary/amountPaid ko bill ki date
// par initial payment maan lete hain.

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function methodAccount(method) {
  return String(method || "").toLowerCase() === "cash" ? "Cash" : "Bank";
}

// Ek hi payment-breakdown validation — wholesale, retail aur exchange
// teeno yahi rules use karte hain (pehle sirf wholesale strict tha,
// retail/exchange galat summary chup-chaap badal dete the):
// - paymentMethod asal method ya "Split" ho, warna reject (koi silent
//   Cash/Split conversion nahi).
// - paymentSummary list ho (non-array reject); har line ka method asal
//   payment method ho ("Split" line nahi hota) aur amount > 0 ho
//   (zero/negative line reject, filter nahi).
// - Lines ka kul jod amountPaid ke barabar ho.
// - "Split" par kam se kam 2 alag methods ki lines; multiple methods
//   hon to paymentMethod "Split" hi ho; ek line ho to uska method
//   paymentMethod se match kare.
// - Summary na di ho aur paisa aaya ho to ek line paymentMethod se
//   banti hai; "Split" bina breakdown ke reject hai.
// Ek hi method ki do lines method-wise jod di jati hain.
// Returns { error } ya { paymentSummary } (normalized lines).
export const PAYMENT_METHODS = [
  "Cash",
  "UPI",
  "Card",
  "Bank Transfer",
  "Other",
  "Split",
];
export const PAYMENT_LINE_METHODS = PAYMENT_METHODS.filter(
  (method) => method !== "Split"
);

const round2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;

export function validatePaymentSummary({
  paymentMethod,
  paymentSummary,
  amountPaid,
} = {}) {
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return { error: "Invalid payment method." };
  }
  const paid = num(amountPaid);
  const summary = paymentSummary === undefined ? [] : paymentSummary;
  if (!Array.isArray(summary)) {
    return { error: "Payment breakdown must be a list of payment lines." };
  }
  const merged = new Map();
  for (const line of summary) {
    const method = String(line?.method || "").trim();
    const amount = Number(line?.amount);
    if (!PAYMENT_LINE_METHODS.includes(method)) {
      return {
        error: `Invalid payment method in breakdown: ${method || "(blank)"}.`,
      };
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return { error: "Every payment line must be greater than ₹0." };
    }
    merged.set(method, round2((merged.get(method) || 0) + amount));
  }
  const lines = [...merged.entries()].map(([method, amount]) => ({
    method,
    amount,
  }));
  if (lines.length > 0) {
    const total = round2(lines.reduce((sum, line) => sum + line.amount, 0));
    if (Math.abs(total - paid) > 0.001) {
      return {
        error: `Payment breakdown (₹${total}) must equal amount received (₹${paid}).`,
      };
    }
    if (paymentMethod === "Split" && lines.length < 2) {
      return {
        error:
          "Split payment needs at least two payment lines with different methods.",
      };
    }
    if (lines.length > 1 && paymentMethod !== "Split") {
      return {
        error:
          "Payment breakdown has multiple methods — payment method must be Split.",
      };
    }
    if (
      lines.length === 1 &&
      paymentMethod !== "Split" &&
      lines[0].method !== paymentMethod
    ) {
      return {
        error: "Payment breakdown method does not match the payment method.",
      };
    }
    return { paymentSummary: lines };
  }
  if (paymentMethod === "Split") {
    return {
      error:
        "Split payment needs a payment breakdown with at least two lines.",
    };
  }
  return {
    paymentSummary: paid > 0 ? [{ method: paymentMethod, amount: paid }] : [],
  };
}

export function paymentLines(sale) {
  const history = Array.isArray(sale?.paymentHistory)
    ? sale.paymentHistory.filter((l) => num(l.amount) > 0)
    : [];
  if (history.length) {
    return history.map((l) => ({
      method: l.method || "Other",
      amount: num(l.amount),
      date: l.date ? new Date(l.date) : new Date(sale.createdAt),
      kind: l.kind || "initial",
      account: methodAccount(l.method),
    }));
  }
  const paid = Math.max(0, num(sale?.amountPaid));
  if (paid <= 0) return [];
  const summary = (sale.paymentSummary || []).filter((l) => num(l.amount) > 0);
  const date = sale.createdAt ? new Date(sale.createdAt) : new Date();
  if (!summary.length || sale.paymentMethod === "Split" && !summary.length) {
    return [{ method: sale.paymentMethod || "Other", amount: paid, date, kind: "initial", account: methodAccount(sale.paymentMethod) }];
  }
  const lines = [];
  let remaining = Math.round(paid * 100);
  for (const l of summary) {
    if (remaining <= 0) break;
    const amt = Math.min(Math.round(num(l.amount) * 100), remaining);
    if (amt > 0) lines.push({ method: l.method, amount: amt / 100, date, kind: "initial", account: methodAccount(l.method) });
    remaining -= amt;
  }
  if (remaining > 0) {
    lines.push({ method: sale.paymentMethod || "Other", amount: remaining / 100, date, kind: "initial", account: methodAccount(sale.paymentMethod) });
  }
  return lines;
}

// Diye gaye period me aayi payments (due collection apni date par).
export function paymentsInPeriod(sales, start, end) {
  const lines = [];
  for (const sale of sales || []) {
    for (const line of paymentLines(sale)) {
      if (start && line.date < start) continue;
      if (end && line.date > end) continue;
      lines.push({ ...line, billNumber: sale.billNumber, saleId: String(sale._id || "") });
    }
  }
  return lines;
}

export function collectionTotals(lines) {
  const totals = { Cash: 0, Bank: 0, total: 0 };
  for (const l of lines || []) {
    totals[l.account] = Math.round((totals[l.account] + l.amount) * 100) / 100;
    totals.total = Math.round((totals.total + l.amount) * 100) / 100;
  }
  return totals;
}
