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
