"use client";

// Admin me sirf exchange history hai. Exchange karna salesperson ka
// kaam hai — sale dashboard (/sale) ke Replace / Exchange section se.

import { useEffect, useState } from "react";
import Link from "next/link";

const money = (v) => "₹" + Math.round(Number(v) || 0).toLocaleString("en-IN");
const grams = (v) => `${(Number(v) || 0).toFixed(3)}g`;

const MODE_LABEL = {
  seven_day: "7-Day Exchange",
  lifetime_exchange: "Purana Silver Exchange",
  credit_only: "Credit Jama",
};

export default function ExchangeHistoryPage() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/admin/exchange", { cache: "no-store" });
        const json = await res.json();
        if (!res.ok || !json.success)
          throw new Error(json.error || "History load nahi hui");
        setEntries(json.entries || []);
      } catch (e) {
        setError(e.message || "History load nahi hui");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: 20 }}>
      <Link href="/admin">← Admin</Link>
      <h1 style={{ margin: "12px 0 4px" }}>Silver Exchange — History</h1>
      <p style={{ color: "#6b7280", marginTop: 0 }}>
        Exchange yahan se nahi hota. Salesperson sale dashboard (
        <Link href="/sale">/sale</Link>) ke Replace / Exchange section se karta
        hai. Yahan sirf record dikhta hai.
      </p>

      {loading && <p>Loading…</p>}
      {error && <p style={{ color: "#b91c1c" }}>{error}</p>}
      {!loading && !error && entries.length === 0 && (
        <p>Abhi tak koi exchange nahi hua.</p>
      )}

      <div style={{ display: "grid", gap: 10 }}>
        {entries.map((e) => (
          <article
            key={e._id}
            style={{
              border: "1px solid #e5e7eb",
              borderRadius: 12,
              padding: 14,
              background: "#fff",
              fontSize: 14,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <strong>
                {e.entryNumber} · {MODE_LABEL[e.mode] || e.mode}
              </strong>
              <span style={{ color: "#6b7280" }}>
                {new Date(e.createdAt).toLocaleString("en-IN")}
              </span>
            </div>
            <div style={{ marginTop: 6, color: "#374151" }}>
              Customer: {e.customerName}
              {e.customerPhone ? ` (${e.customerPhone})` : ""} · Salesperson:{" "}
              {e.salespersonName || "—"}
            </div>
            <div style={{ color: "#374151" }}>
              Purana: {e.oldItemName} bill weight{" "}
              {grams(e.billWeight || e.oldWeight)}
              {Number(e.weightDifference || 0) > 0.001
                ? ` · tola hua ${grams(e.actualReturnedWeight || e.oldWeight)} (kam ${grams(e.weightDifference)}${e.weightDifferenceReason ? ` — ${e.weightDifferenceReason}` : ""})`
                : ""}{" "}
              (bill {e.originalBillNumber || "—"}) → credit{" "}
              {grams(e.creditGrams)} pure silver
            </div>
            {e.newItemName && (
              <div style={{ color: "#374151" }}>
                Naya: {e.newItemName} {grams(e.newItemWeight)} · bill{" "}
                {e.newBillNumber} · customer ne diya{" "}
                {money(e.amountPaidByCustomer)}
                {e.newItemPrice > 0
                  ? ` · naya ${money(e.newItemPrice)} − purana silver ${grams(e.creditGrams)} × ₹${e.silverRate} = − ${money(e.creditValue)}`
                  : ""}
                {e.surplusRupees > 0
                  ? ` · bacha ${money(e.surplusRupees)} wallet rupees me`
                  : e.walletGramsCredited > 0
                    ? ` · bacha credit ${grams(e.walletGramsCredited)} wallet me`
                    : ""}
              </div>
            )}
            {e.mode === "credit_only" && (
              <div style={{ color: "#374151" }}>
                Credit wallet me jama: {grams(e.walletGramsCredited)}
              </div>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}
