"use client";

import { useEffect, useMemo, useState } from "react";
import {
  calculateCreditGrams,
  calculateLifetimeExchange,
} from "@/lib/exchange";

const money = (v) =>
  "₹" + Math.round(Number(v) || 0).toLocaleString("en-IN");
const grams = (v) => `${(Number(v) || 0).toFixed(3)}g`;

const box = {
  border: "1px solid #e5e7eb",
  borderRadius: 12,
  padding: 16,
  marginBottom: 16,
  background: "#fff",
};
const label = { display: "block", fontSize: 13, fontWeight: 600, margin: "10px 0 4px" };
const input = {
  width: "100%",
  padding: "10px 12px",
  border: "1px solid #d1d5db",
  borderRadius: 8,
  fontSize: 15,
  boxSizing: "border-box",
};

export default function ExchangePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const [mode, setMode] = useState("lifetime_exchange");
  const [oldSource, setOldSource] = useState("bill");
  const [search, setSearch] = useState("");
  const [oldItems, setOldItems] = useState([]);
  const [selectedOld, setSelectedOld] = useState(null);
  const [manual, setManual] = useState({ name: "", weight: "", billNumber: "", invoiceVerified: false });
  const [nonSilverWeight, setNonSilverWeight] = useState("0");
  const [purity, setPurity] = useState("92.5");
  const [conditionConfirmed, setConditionConfirmed] = useState(false);
  const [unusedConfirmed, setUnusedConfirmed] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [newPieceKey, setNewPieceKey] = useState("");
  const [newSearch, setNewSearch] = useState("");
  const [makingPerGram, setMakingPerGram] = useState("");
  const [useWalletGrams, setUseWalletGrams] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [amountPaid, setAmountPaid] = useState("");

  async function load(q = "") {
    const res = await fetch(`/api/admin/exchange${q ? `?q=${encodeURIComponent(q)}` : ""}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || "Load nahi hua");
    return json;
  }

  useEffect(() => {
    load()
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function searchOld() {
    try {
      setError("");
      const json = await load(search.trim());
      setOldItems(json.oldItems || []);
      if (!json.oldItems?.length) setError("Koi purana bill/item nahi mila. Bill number ya mobile se khojo.");
    } catch (e) {
      setError(e.message);
    }
  }

  const silverRate = data?.silverRate || 0;
  const customer = (data?.customers || []).find((c) => c.id === customerId);
  const newPiece = (data?.stockPieces || []).find(
    (p) => `${p.productId}:${p.pieceId}` === newPieceKey
  );
  const oldWeight =
    oldSource === "bill" ? selectedOld?.weight || 0 : Number(manual.weight) || 0;

  const credit = useMemo(
    () =>
      calculateCreditGrams({
        weight: oldWeight,
        nonSilverWeight: Number(nonSilverWeight) || 0,
        purity: Number(purity) || 92.5,
      }),
    [oldWeight, nonSilverWeight, purity]
  );

  const walletGramsUsed =
    useWalletGrams && customer ? customer.exchangeCreditGrams : 0;
  const effectiveMaking =
    makingPerGram === "" ? newPiece?.makingPerGram || 0 : Number(makingPerGram) || 0;

  const calc =
    mode === "lifetime_exchange" && newPiece
      ? calculateLifetimeExchange({
          creditGrams: credit.creditGrams,
          walletGramsUsed,
          newItemWeight: newPiece.weight,
          makingPerGram: effectiveMaking,
          silverRate,
        })
      : null;

  const sevenDayPayable =
    mode === "seven_day" && newPiece && selectedOld
      ? Math.max(0, Math.round(newPiece.finalPrice - selectedOld.fullCredit))
      : 0;
  const payable =
    mode === "lifetime_exchange"
      ? Math.round(calc?.payableByCustomer || 0)
      : mode === "seven_day"
        ? sevenDayPayable
        : 0;

  const filteredStock = (data?.stockPieces || [])
    .filter((p) =>
      `${p.name} ${p.sku} ${p.category}`
        .toLowerCase()
        .includes(newSearch.toLowerCase())
    )
    .slice(0, 60);

  async function submit() {
    try {
      setSaving(true);
      setError("");
      setMessage("");
      const body = {
        mode,
        oldSource,
        saleId: selectedOld?.saleId,
        pieceId: selectedOld?.pieceId,
        manualName: manual.name,
        manualWeight: manual.weight,
        manualBillNumber: manual.billNumber,
        invoiceVerified: manual.invoiceVerified,
        nonSilverWeight: Number(nonSilverWeight) || 0,
        purity: Number(purity) || 92.5,
        conditionConfirmed,
        unusedConfirmed,
        customerId: customerId || selectedOld?.customerId || null,
        newPiece: newPiece
          ? { productId: newPiece.productId, pieceId: newPiece.pieceId }
          : null,
        makingPerGram: makingPerGram === "" ? undefined : Number(makingPerGram),
        useWalletGrams,
        paymentMethod,
        amountPaid: amountPaid === "" ? undefined : Number(amountPaid),
      };
      const res = await fetch("/api/admin/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Save nahi hua");
      setMessage(
        json.message +
          (json.sale ? ` Bill kholne ke liye: /sale/invoice/${json.sale.id}` : "")
      );
      setSelectedOld(null);
      setNewPieceKey("");
      setAmountPaid("");
      const fresh = await load();
      setData(fresh);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <main style={{ padding: 20 }}>Loading…</main>;

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: 16, fontFamily: "system-ui" }}>
      <h1 style={{ fontSize: 24, marginBottom: 4 }}>Silver Exchange</h1>
      <p style={{ color: "#374151", marginTop: 0 }}>
        Aaj ka silver rate: <b>{money(silverRate)}/g</b> · Cash buyback nahi hota —
        credit sirf nayi khareed me chalega, bacha credit wallet me carry forward.
      </p>

      <div style={{ ...box, background: "#fffbeb", borderColor: "#fde68a" }}>
        <b>Formula:</b> Purana 10g (925) = <b>9.25g pure silver credit</b>.
        Naya item 10g, making ₹30/g, rate ₹155 ho toh customer dega:
        making 10 × ₹30 = ₹300 + balance silver 0.75g × ₹155 = ₹116.25
        + GST. Stones/non-silver weight pehle minus hota hai.
      </div>

      {error && <p style={{ color: "#b91c1c", fontWeight: 600 }}>{error}</p>}
      {message && <p style={{ color: "#065f46", fontWeight: 600 }}>{message}</p>}

      <section style={box}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>1. Kya karna hai?</h2>
        {[
          ["lifetime_exchange", "Lifetime Exchange — purana silver minus, sirf making + balance silver"],
          ["seven_day", "7-Day Exchange — bina pehna item, full bill value credit"],
          ["credit_only", "Credit Jama — purana item dekar credit grams wallet me (naya item abhi nahi)"],
        ].map(([value, text]) => (
          <label key={value} style={{ display: "block", padding: "6px 0" }}>
            <input
              type="radio"
              name="mode"
              checked={mode === value}
              onChange={() => setMode(value)}
            />{" "}
            {text}
          </label>
        ))}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>2. Purana item (sirf Sivaah ka 925, original invoice zaroori)</h2>
        <label style={{ marginRight: 16 }}>
          <input type="radio" checked={oldSource === "bill"} onChange={() => setOldSource("bill")} />{" "}
          System bill se
        </label>
        <label>
          <input type="radio" checked={oldSource === "manual"} onChange={() => setOldSource("manual")} />{" "}
          Manual (invoice haath me hai, bill system me nahi)
        </label>

        {oldSource === "bill" ? (
          <>
            <label style={label}>Bill number / naam / mobile se khojo (kitna bhi purana bill)</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input style={input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="SV/2026-27/000001 ya mobile" />
              <button onClick={searchOld} style={{ padding: "10px 16px", borderRadius: 8 }}>Khojo</button>
            </div>
            {oldItems.map((item) => (
              <label key={`${item.saleId}:${item.pieceId}`} style={{ display: "block", padding: "8px 0", borderBottom: "1px solid #f3f4f6" }}>
                <input
                  type="radio"
                  name="old"
                  checked={selectedOld?.pieceId === item.pieceId && selectedOld?.saleId === item.saleId}
                  onChange={() => {
                    setSelectedOld(item);
                    if (item.customerId) setCustomerId(item.customerId);
                  }}
                />{" "}
                <b>{item.name}</b> · {grams(item.weight)} · Bill {item.billNumber} ·{" "}
                {new Date(item.saleDate).toLocaleDateString("en-IN")} · {item.customerName}
                {item.withinSevenDays ? " · 7 din ke andar" : " · 7 din se purana"}
                {" "}· Full value {money(item.fullCredit)}
              </label>
            ))}
          </>
        ) : (
          <>
            <label style={label}>Item ka naam</label>
            <input style={input} value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="Ring / Chain / Pendant" />
            <label style={label}>Weight (gram)</label>
            <input style={input} type="number" step="0.001" value={manual.weight} onChange={(e) => setManual({ ...manual, weight: e.target.value })} />
            <label style={label}>Original invoice number</label>
            <input style={input} value={manual.billNumber} onChange={(e) => setManual({ ...manual, billNumber: e.target.value })} />
            <label style={{ display: "block", marginTop: 10 }}>
              <input type="checkbox" checked={manual.invoiceVerified} onChange={(e) => setManual({ ...manual, invoiceVerified: e.target.checked })} />{" "}
              Original invoice dekh liya, Sivaah ka hi hai
            </label>
          </>
        )}

        <label style={label}>Stones / non-silver weight minus (gram)</label>
        <input style={input} type="number" step="0.001" min="0" value={nonSilverWeight} onChange={(e) => setNonSilverWeight(e.target.value)} />
        <label style={label}>Tested purity % (925 = 92.5)</label>
        <input style={input} type="number" step="0.1" value={purity} onChange={(e) => setPurity(e.target.value)} />
        <p>
          Net silver weight: <b>{grams(credit.netSilverWeight)}</b> →{" "}
          <b>Credit: {grams(credit.creditGrams)} pure silver</b>
          {mode === "seven_day" && selectedOld
            ? ` (7-day me full bill value ${money(selectedOld.fullCredit)} credit hoga)`
            : ""}
        </p>
        <label style={{ display: "block" }}>
          <input type="checkbox" checked={conditionConfirmed} onChange={(e) => setConditionConfirmed(e.target.checked)} />{" "}
          Item Sivaah ka 925 hai, reasonable condition me hai, selected product hai
        </label>
        {mode === "seven_day" && (
          <label style={{ display: "block", marginTop: 6 }}>
            <input type="checkbox" checked={unusedConfirmed} onChange={(e) => setUnusedConfirmed(e.target.checked)} />{" "}
            Item bina pehna hua hai
          </label>
        )}
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>3. Customer</h2>
        <select style={input} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          <option value="">Walk-in / bill wala customer</option>
          {(data?.customers || []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.phone} · Credit {grams(c.exchangeCreditGrams)} · Wallet {money(c.walletBalance)}
            </option>
          ))}
        </select>
        {customer && customer.exchangeCreditGrams > 0 && mode === "lifetime_exchange" && (
          <label style={{ display: "block", marginTop: 10 }}>
            <input type="checkbox" checked={useWalletGrams} onChange={(e) => setUseWalletGrams(e.target.checked)} />{" "}
            Pehle ka bacha credit {grams(customer.exchangeCreditGrams)} is exchange me istemal karo
          </label>
        )}
      </section>

      {mode !== "credit_only" && (
        <section style={box}>
          <h2 style={{ marginTop: 0, fontSize: 17 }}>4. Naya item (discount ke saath combine nahi hoga)</h2>
          <input style={input} value={newSearch} onChange={(e) => setNewSearch(e.target.value)} placeholder="Naam / SKU se khojo" />
          <select
            style={{ ...input, marginTop: 8 }}
            value={newPieceKey}
            onChange={(e) => setNewPieceKey(e.target.value)}
          >
            <option value="">Stock se naya piece chuno</option>
            {filteredStock.map((p) => (
              <option key={`${p.productId}:${p.pieceId}`} value={`${p.productId}:${p.pieceId}`}>
                {p.name} · {p.sku} · {grams(p.weight)} · Making ₹{p.makingPerGram}/g · Keemat {money(p.finalPrice)}
              </option>
            ))}
          </select>
          {mode === "lifetime_exchange" && (
            <>
              <label style={label}>Making charges ₹/gram (khali = item ki default making)</label>
              <input style={input} type="number" step="0.01" value={makingPerGram} onChange={(e) => setMakingPerGram(e.target.value)} placeholder={newPiece ? String(newPiece.makingPerGram) : ""} />
            </>
          )}
        </section>
      )}

      <section style={{ ...box, background: "#f9fafb" }}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>Hisaab</h2>
        {mode === "credit_only" && (
          <p>Wallet me jama hoga: <b>{grams(credit.creditGrams)} pure silver credit</b>. Cash nahi milega.</p>
        )}
        {mode === "seven_day" && newPiece && selectedOld && (
          <p>
            Naya item {money(newPiece.finalPrice)} − full credit {money(selectedOld.fullCredit)} ={" "}
            <b>Customer dega {money(payable)}</b>
            {selectedOld.fullCredit > newPiece.finalPrice
              ? ` · Bacha ${money(selectedOld.fullCredit - newPiece.finalPrice)} wallet me jayega`
              : ""}
          </p>
        )}
        {mode === "lifetime_exchange" && calc && newPiece && (
          <div style={{ lineHeight: 1.7 }}>
            <div>Purana credit: {grams(credit.creditGrams)}{walletGramsUsed > 0 ? ` + wallet ${grams(walletGramsUsed)}` : ""} = <b>{grams(calc.totalCreditGrams)}</b></div>
            <div>Naya item: {grams(newPiece.weight)} · Making {grams(newPiece.weight)} × ₹{effectiveMaking} = <b>{money(calc.makingTotal)}</b></div>
            <div>Balance silver: {grams(calc.balanceGrams)} × {money(silverRate)} = <b>{money(calc.balanceSilverValue)}</b></div>
            <div>GST ({calc.gstRate}%): <b>{money(calc.gstAmount)}</b></div>
            <div style={{ fontSize: 18 }}>Customer dega: <b>{money(payable)}</b></div>
            {calc.surplusGrams > 0 && (
              <div>Bacha credit <b>{grams(calc.surplusGrams)}</b> wallet me carry forward hoga (cash nahi).</div>
            )}
          </div>
        )}
        {mode !== "credit_only" && (
          <>
            <label style={label}>Payment method</label>
            <select style={input} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              {["Cash", "UPI", "Card", "Bank Transfer", "Other"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <label style={label}>Customer se liya paisa (khali = poora {money(payable)})</label>
            <input style={input} type="number" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} placeholder={String(payable)} />
          </>
        )}
        <button
          onClick={submit}
          disabled={saving}
          style={{
            marginTop: 16,
            width: "100%",
            padding: 14,
            borderRadius: 10,
            border: "none",
            background: "#111827",
            color: "#fff",
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {saving ? "Save ho raha hai…" : "Exchange Confirm Karo (final hai, reverse nahi hoga)"}
        </button>
      </section>

      {(data?.recentEntries || []).length > 0 && (
        <section style={box}>
          <h2 style={{ marginTop: 0, fontSize: 17 }}>Haal ke exchange</h2>
          {data.recentEntries.map((e) => (
            <div key={e._id} style={{ padding: "6px 0", borderBottom: "1px solid #f3f4f6", fontSize: 14 }}>
              <b>{e.entryNumber}</b> · {e.mode} · {e.oldItemName} {grams(e.oldWeight)} → credit {grams(e.creditGrams)}
              {e.newBillNumber ? ` · Bill ${e.newBillNumber}` : ""} · {e.customerName} ·{" "}
              {new Date(e.createdAt).toLocaleDateString("en-IN")}
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
