"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export default function PurchaseBatchesDashboard() {
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState(null);
  const [payForm, setPayForm] = useState(null);
  const [paying, setPaying] = useState(false);
  const [payMessage, setPayMessage] = useState("");

  const loadBatches = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/purchase-batches", {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Could not load purchase batches.");
      }
      setBatches(data.batches || []);
    } catch (err) {
      setError(err.message || "Could not load purchase batches.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  function openPayForm(batch) {
    setPayMessage("");
    setError("");
    setPayForm({
      batchId: batch._id,
      amount: batch.outstanding || "",
      method: "Cash",
      source: "outlet",
      silverGrams: "",
      silverRatePerGram: "",
      date: new Date().toLocaleDateString("en-CA", {
        timeZone: "Asia/Kolkata",
      }),
      // Ek form-open = ek idempotency key: double-click/retry par
      // payment dobara nahi lagega.
      idempotencyKey:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? `due-${crypto.randomUUID()}`
          : `due-${Date.now()}`,
    });
  }

  async function submitPay(batch) {
    if (!payForm || paying) return;
    setPaying(true);
    setPayMessage("");
    setError("");
    try {
      const res = await fetch(`/api/admin/purchase-batches/${batch._id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(payForm.amount),
          method: payForm.method,
          source: payForm.source,
          silverGrams: Number(payForm.silverGrams),
          silverRatePerGram: Number(payForm.silverRatePerGram),
          date: payForm.date,
          idempotencyKey: payForm.idempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Could not record the due payment.");
      }
      setPayMessage(data.message || "Due payment recorded.");
      setPayForm(null);
      await loadBatches();
    } catch (err) {
      setError(err.message || "Could not record the due payment.");
    } finally {
      setPaying(false);
    }
  }

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return batches;

    return batches.filter((b) => {
      const pieceMatch = (b.pieces || []).some(
        (p) =>
          p.productName.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.batchId.toLowerCase().includes(q)
      );
      return (
        b.uniqueBatchNo.toLowerCase().includes(q) ||
        b.supplierName.toLowerCase().includes(q) ||
        b.invoiceNumber.toLowerCase().includes(q) ||
        pieceMatch
      );
    });
  }, [batches, search]);

  const totals = useMemo(() => {
    return filteredBatches.reduce(
      (acc, b) => {
        acc.pieces += b.totalPieces || 0;
        acc.weight += b.totalWeight || 0;
        acc.value += b.totalValue || 0;
        acc.outstanding += b.outstanding || 0;
        return acc;
      },
      { pieces: 0, weight: 0, value: 0, outstanding: 0 }
    );
  }, [filteredBatches]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-500">
            SIVAAH STOCK RECEIPTS
          </p>
          <h1 className="mt-1 text-2xl font-bold">
            Added Purchase Batches & Lots
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Complete record of every stock batch added to the outlet with unique
            purchase number, acquisition silver &amp; labour rates, pieces, and
            total value.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadBatches}
            className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-gray-50"
          >
            ↻ Refresh
          </button>
          <Link
            href="/admin"
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800"
          >
            ← Back to Admin
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {payMessage && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          {payMessage}
        </div>
      )}

      {/* SUMMARY CARDS */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-gray-500">Total Batches / Bills</p>
          <p className="mt-1 text-2xl font-bold">{filteredBatches.length}</p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-gray-500">Total Pieces Added</p>
          <p className="mt-1 text-2xl font-bold">{totals.pieces}</p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-gray-500">Total Silver Weight Added</p>
          <p className="mt-1 text-2xl font-bold">
            {totals.weight.toFixed(3)} g
          </p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-gray-500">Total Purchase Value</p>
          <p className="mt-1 text-2xl font-bold">{money(totals.value)}</p>
          {totals.outstanding > 0 && (
            <p className="mt-0.5 text-xs text-amber-700">
              Due: {money(totals.outstanding)}
            </p>
          )}
        </div>
      </div>

      {/* SEARCH */}
      <div className="rounded-xl border bg-white p-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by Unique Batch No. (PUR-...), Supplier, Invoice No., Product Name, SKU, or 14-digit Batch ID..."
          className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-black focus:outline-none"
        />
      </div>

      {/* BATCHES LIST */}
      {loading ? (
        <div className="rounded-xl border bg-white p-10 text-center text-sm text-gray-500">
          Loading purchase batches...
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="rounded-xl border bg-white p-10 text-center text-sm text-gray-500">
          No purchase batches found.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredBatches.map((batch) => {
            const isExpanded = expandedId === batch._id;

            return (
              <div
                key={batch._id}
                className="overflow-hidden rounded-xl border bg-white"
              >
                {/* BATCH HEADER ROW */}
                <div
                  onClick={() =>
                    setExpandedId(isExpanded ? null : batch._id)
                  }
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-4 p-4 hover:bg-gray-50"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-black px-2.5 py-0.5 font-mono text-xs font-semibold text-white">
                        {batch.uniqueBatchNo}
                      </span>
                      <span className="text-sm font-semibold text-gray-900">
                        {batch.supplierName}
                      </span>
                      {batch.invoiceNumber && (
                        <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                          Inv: {batch.invoiceNumber}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500">
                      Date: <strong>{formatDate(batch.purchaseDate)}</strong> •{" "}
                      {batch.totalProducts} products • {batch.totalPieces} pieces •{" "}
                      <strong>{batch.totalWeight.toFixed(3)} g</strong> • Acq.
                      Silver:{" "}
                      <strong>{money(batch.averageSilverRate)}/g</strong> • Avg.
                      Labour: <strong>{money(batch.averageLabourRate)}/g</strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-6 text-right">
                    <div>
                      <p className="text-xs text-gray-500">Silver + Labour</p>
                      <p className="text-xs font-medium text-gray-700">
                        {money(batch.silverCost)} + {money(batch.labourCost)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-gray-500">Total Value</p>
                      <p className="text-base font-bold text-gray-900">
                        {money(batch.totalValue)}
                      </p>
                      {batch.outstanding > 0 ? (
                        <p className="text-[11px] font-medium text-amber-700">
                          Due: {money(batch.outstanding)}
                        </p>
                      ) : (
                        <p className="text-[11px] text-green-700">Paid</p>
                      )}
                    </div>

                    <span className="text-sm font-semibold text-gray-500">
                      {isExpanded ? "▲ Hide" : "▼ Pieces"}
                    </span>
                  </div>
                </div>

                {/* EXPANDED PIECES TABLE */}
                {isExpanded && (
                  <div className="border-t bg-gray-50 p-4">
                    <div className="mb-3 flex flex-wrap gap-4 text-xs text-gray-600">
                      <span>Silver Cost: {money(batch.silverCost)}</span>
                      <span>Labour Cost: {money(batch.labourCost)}</span>
                      <span>GST: {money(batch.gst)}</span>
                      <span>Transport: {money(batch.transport)}</span>
                      <span>Other: {money(batch.otherCharges)}</span>
                      {batch.notes && <span>Notes: {batch.notes}</span>}
                    </div>

                    {/* SUPPLIER DUE PAYMENT */}
                    {batch.outstanding > 0 && (
                      <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                        {payForm?.batchId !== batch._id ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-medium text-amber-800">
                              Supplier due outstanding: {money(batch.outstanding)}{" "}
                              (paid {money(batch.amountPaid)} / total{" "}
                              {money(batch.totalValue)})
                            </p>
                            <button
                              type="button"
                              onClick={() => openPayForm(batch)}
                              className="rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-800"
                            >
                              Pay Due
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="text-xs text-gray-600">
                              Kisne diya
                              <select
                                value={payForm.source}
                                onChange={(e) =>
                                  setPayForm({ ...payForm, source: e.target.value })
                                }
                                className="mt-1 block rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                              >
                                <option value="outlet">Outlet (cash/bank)</option>
                                <option value="founder">Founder (Mayank/Krishna half-half)</option>
                              </select>
                            </label>
                            <label className="text-xs text-gray-600">
                              Method
                              <select
                                value={payForm.method}
                                onChange={(e) =>
                                  setPayForm({ ...payForm, method: e.target.value })
                                }
                                className="mt-1 block rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                              >
                                {["Cash", "UPI", "Bank Transfer", "Card", "Silver", "Other"].map(
                                  (m) => (
                                    <option key={m} value={m}>{m}</option>
                                  )
                                )}
                              </select>
                            </label>
                            {payForm.method === "Silver" ? (
                              <>
                                <label className="text-xs text-gray-600">
                                  Silver (grams)
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.001"
                                    value={payForm.silverGrams}
                                    onChange={(e) =>
                                      setPayForm({ ...payForm, silverGrams: e.target.value })
                                    }
                                    className="mt-1 block w-28 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                                  />
                                </label>
                                <label className="text-xs text-gray-600">
                                  Rate (₹/g)
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={payForm.silverRatePerGram}
                                    onChange={(e) =>
                                      setPayForm({ ...payForm, silverRatePerGram: e.target.value })
                                    }
                                    className="mt-1 block w-28 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                                  />
                                </label>
                              </>
                            ) : (
                              <label className="text-xs text-gray-600">
                                Amount (₹)
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  max={batch.outstanding}
                                  value={payForm.amount}
                                  onChange={(e) =>
                                    setPayForm({ ...payForm, amount: e.target.value })
                                  }
                                  className="mt-1 block w-32 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                                />
                              </label>
                            )}
                            <label className="text-xs text-gray-600">
                              Date
                              <input
                                type="date"
                                value={payForm.date}
                                onChange={(e) =>
                                  setPayForm({ ...payForm, date: e.target.value })
                                }
                                className="mt-1 block rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={paying}
                              onClick={() => submitPay(batch)}
                              className="rounded-lg bg-black px-3 py-2 text-xs font-semibold text-white hover:bg-gray-800 disabled:opacity-50"
                            >
                              {paying ? "Paying…" : "Confirm Payment"}
                            </button>
                            <button
                              type="button"
                              disabled={paying}
                              onClick={() => setPayForm(null)}
                              className="rounded-lg border px-3 py-2 text-xs font-medium hover:bg-gray-50"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {batch.pieces.length === 0 ? (
                      <p className="text-xs text-gray-500">
                        No piece-level breakdown stored for this batch.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border bg-white">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-gray-100 text-gray-600">
                            <tr>
                              <th className="px-3 py-2">#</th>
                              <th className="px-3 py-2">Product</th>
                              <th className="px-3 py-2">SKU</th>
                              <th className="px-3 py-2">14-Digit Batch ID</th>
                              <th className="px-3 py-2 text-right">
                                Weight (g)
                              </th>
                              <th className="px-3 py-2 text-right">
                                Acq. Silver (₹/g)
                              </th>
                              <th className="px-3 py-2 text-right">
                                Labour (₹/g)
                              </th>
                              <th className="px-3 py-2 text-right">
                                Extra Alloc.
                              </th>
                              <th className="px-3 py-2 text-right">
                                Piece Cost
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {batch.pieces.map((p, i) => (
                              <tr key={p.pieceId || i}>
                                <td className="px-3 py-2 text-gray-500">
                                  {i + 1}
                                </td>
                                <td className="px-3 py-2 font-medium">
                                  {p.productName}
                                </td>
                                <td className="px-3 py-2 font-mono text-gray-600">
                                  {p.sku || "—"}
                                </td>
                                <td className="px-3 py-2 font-mono text-gray-600">
                                  {p.batchId || "—"}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {p.weight.toFixed(3)} g
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {money(p.acquisitionSilverRate)}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {money(p.acquisitionLabourPerGram)}
                                </td>
                                <td className="px-3 py-2 text-right text-gray-500">
                                  {money(p.allocatedExtraCost)}
                                </td>
                                <td className="px-3 py-2 text-right font-semibold">
                                  {money(p.totalCost)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}