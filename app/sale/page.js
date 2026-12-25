"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import "./sale.css";
import Link from "next/link";
import {
  calculateCreditGrams,
  calculateLifetimeExchange,
} from "@/lib/exchange";

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(Math.round(Number(value) || 0));

const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Other"];

function getDiscountStatus(discount, context) {
  const { currentTime, gross, totalWeight, selectedPieces } = context;

  if (!selectedPieces.length) {
    return {
      eligible: false,
      reason: "Select jewellery first",
    };
  }

  if (
    discount.startDate &&
    new Date(discount.startDate).getTime() > currentTime
  ) {
    return {
      eligible: false,
      reason: `Starts ${new Date(discount.startDate).toLocaleDateString(
        "en-IN"
      )}`,
    };
  }

  if (discount.endDate && new Date(discount.endDate).getTime() < currentTime) {
    return {
      eligible: false,
      reason: "Offer expired",
    };
  }

  if (gross < Number(discount.minBillAmount || 0)) {
    return {
      eligible: false,
      reason: `Minimum bill ${money(discount.minBillAmount)} required`,
    };
  }

  if (totalWeight < Number(discount.minWeightGrams || 0)) {
    return {
      eligible: false,
      reason: `Minimum weight ${Number(discount.minWeightGrams)} g required`,
    };
  }

  if (discount.applicability === "category") {
    const matches = selectedPieces.some((piece) =>
      (discount.categories || []).includes(piece.category)
    );

    if (!matches) {
      return {
        eligible: false,
        reason: `Only for: ${(discount.categories || []).join(", ")}`,
      };
    }
  }

  if (discount.applicability === "sku") {
    const matches = selectedPieces.some((piece) =>
      (discount.skus || []).includes(piece.sku)
    );

    if (!matches) {
      return {
        eligible: false,
        reason: `Only for SKU: ${(discount.skus || []).join(", ")}`,
      };
    }
  }

  return {
    eligible: true,
    reason: "Eligible",
  };
}

export default function SaleDashboard() {
  const [data, setData] = useState({
    customers: [],
    pieces: [],
    discounts: [],
  });

  const [salespersons, setSalespersons] = useState([]);

  // Replaceable sold items from last 7 days
  const [replaceablePool, setReplaceablePool] = useState([]);
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [replaceSearch, setReplaceSearch] = useState("");
  const [selectedReplacements, setSelectedReplacements] = useState([]);

  // Customer wallet toggle
  const [useWallet, setUseWallet] = useState(false);

  // Exchange: 7-day replace (existing) / purana silver lifetime.
  // Dono me purana item bike hue pieces ki list se hi chuna jata hai.
  const [exchangeMode, setExchangeMode] = useState("seven");
  const [silverRate, setSilverRate] = useState(0);
  const [oldModalOpen, setOldModalOpen] = useState(false);
  const [oldSearch, setOldSearch] = useState("");
  const [oldResults, setOldResults] = useState([]);
  const [oldSearching, setOldSearching] = useState(false);
  const [oldSearched, setOldSearched] = useState(false);
  const [selectedOld, setSelectedOld] = useState(null);
  const [actualWeight, setActualWeight] = useState("");
  const [weightReason, setWeightReason] = useState("");
  const [nonSilverWeight, setNonSilverWeight] = useState("0");
  const [conditionConfirmed, setConditionConfirmed] = useState(false);
  const [useWalletGrams, setUseWalletGrams] = useState(false);
  const [exchangeMessage, setExchangeMessage] = useState("");

  const [customerId, setCustomerId] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerFormError, setCustomerFormError] = useState("");
  const [newCustomer, setNewCustomer] = useState({
    name: "",
    whatsappNumber: "",
    gender: "",
    address: "",
    dateOfBirth: "",
    anniversaryDate: "",
  });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState([]);

  const [discountId, setDiscountId] = useState("");
  const [salespersonName, setSalespersonName] = useState("");

  const [splitPayment, setSplitPayment] = useState(false);
  const [singlePaymentMethod, setSinglePaymentMethod] = useState("Cash");
  const [singlePaymentAmount, setSinglePaymentAmount] = useState("0");

  const [payments, setPayments] = useState([
    { method: "Cash", amount: "0" },
    { method: "UPI", amount: "0" },
  ]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [optionsResponse, salespersonsResponse, replaceableResponse] =
        await Promise.all([
          fetch("/api/outlet/sale-options", {
            cache: "no-store",
          }),
          fetch("/api/outlet/salespersons", {
            cache: "no-store",
          }),
          fetch("/api/outlet/replaceable-items", {
            cache: "no-store",
          }),
        ]);

      if (optionsResponse.status === 401) {
        window.location.href = "/outlet-access";
        return;
      }
      const optionsResult = await optionsResponse.json();

      if (!optionsResponse.ok) {
        throw new Error(
          optionsResult.error || "Could not load sale options."
        );
      }

      setData({
        customers: optionsResult.customers || [],
        pieces: optionsResult.pieces || [],
        discounts: optionsResult.discounts || [],
      });
      setSilverRate(Number(optionsResult.silverRate || 0));

      if (replaceableResponse.ok) {
        const repResult = await replaceableResponse.json();
        setReplaceablePool(repResult.items || []);
      } else {
        setReplaceablePool([]);
      }

      if (salespersonsResponse.ok) {
        const salespersonResult = await salespersonsResponse.json();

        const people = Array.isArray(salespersonResult)
          ? salespersonResult
          : salespersonResult.salespersons || [];

        const uniquePeople = people
          .filter((person) => person && person.name)
          .map((person) => ({
            name: String(person.name).trim(),
          }))
          .filter((person) => person.name)
          .filter(
            (person, index, all) =>
              all.findIndex((p) => p.name === person.name) === index
          )
          .sort((a, b) => a.name.localeCompare(b.name));

        setSalespersons(uniquePeople);
      } else {
        setSalespersons([]);
      }
    } catch (err) {
      setError(err.message || "Could not load sale options.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOptions();
    setCurrentTime(Date.now());
  }, [loadOptions]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();

    if (!q) {
      return data.customers.slice(0, 30);
    }

    return data.customers
      .filter((customer) =>
        [
          customer.name,
          customer.whatsappNumber,
          customer.mobile,
          customer.phone,
        ].some((value) => String(value || "").toLowerCase().includes(q))
      )
      .slice(0, 30);
  }, [data.customers, customerSearch]);

  const selectedCustomer = data.customers.find(
    (customer) => customer._id === customerId
  );

  useEffect(() => {
    setUseWallet(false);
    setUseWalletGrams(false);
  }, [customerId]);

  const filteredReplaceableItems = useMemo(() => {
    const q = replaceSearch.trim().toLowerCase();
    const selectedKeys = new Set(selectedReplacements.map((r) => r.key));

    const available = replaceablePool.filter(
      (item) => !selectedKeys.has(item.key)
    );

    if (!q) return available.slice(0, 50);

    return available
      .filter((item) =>
        [
          item.billNumber,
          item.name,
          item.sku,
          item.customerName,
          item.customerPhone,
          String(item.weight),
          item.batchId,
        ].some((val) => String(val || "").toLowerCase().includes(q))
      )
      .slice(0, 50);
  }, [replaceablePool, replaceSearch, selectedReplacements]);

  const filteredPieces = useMemo(() => {
    const q = search.trim().toLowerCase();

    const pieces = !q
      ? data.pieces
      : data.pieces.filter((piece) =>
          [piece.name, piece.sku, piece.category, piece.batchId].some(
            (value) => String(value || "").toLowerCase().includes(q)
          )
        );

    return pieces.slice(0, q ? 150 : 100);
  }, [data.pieces, search]);

  const selectedPieces = useMemo(
    () =>
      selected
        .map((id) =>
          data.pieces.find(
            (piece) => `${piece.productId}:${piece.pieceId}` === id
          )
        )
        .filter(Boolean),
    [selected, data.pieces]
  );

  const gross = selectedPieces.reduce(
    (sum, piece) => sum + Number(piece.listPrice || 0),
    0
  );

  const totalWeight = selectedPieces.reduce(
    (sum, piece) => sum + Number(piece.weight || 0),
    0
  );

  const discountOptions = useMemo(() => {
    if (!currentTime) return [];

    return data.discounts.map((discount) => ({
      ...discount,
      eligibility: getDiscountStatus(discount, {
        currentTime,
        gross,
        totalWeight,
        selectedPieces,
      }),
    }));
  }, [currentTime, data.discounts, gross, totalWeight, selectedPieces]);

  const eligibleDiscounts = useMemo(
    () => discountOptions.filter((discount) => discount.eligibility.eligible),
    [discountOptions]
  );

  useEffect(() => {
    if (
      discountId &&
      !eligibleDiscounts.some((discount) => discount._id === discountId)
    ) {
      setDiscountId("");
    }
  }, [discountId, eligibleDiscounts]);

  const selectedDiscount = eligibleDiscounts.find(
    (discount) => discount._id === discountId
  );

  const discountTotal = selectedDiscount
    ? selectedPieces.reduce((sum, piece) => {
        let eligible = true;

        if (selectedDiscount.applicability === "category") {
          eligible = (selectedDiscount.categories || []).includes(
            piece.category
          );
        } else if (selectedDiscount.applicability === "sku") {
          eligible = (selectedDiscount.skus || []).includes(piece.sku);
        }

        if (!eligible) return sum;

        const raw =
          selectedDiscount.type === "percentage"
            ? (Number(piece.listPrice || 0) *
                Number(selectedDiscount.value || 0)) /
              100
            : Number(selectedDiscount.value || 0);

        return sum + Math.min(raw, Number(piece.listPrice || 0) * 0.15);
      }, 0)
    : 0;

  // New items invoice total
  const net = Math.max(0, Math.round(gross - discountTotal));

  // Total credit from replaced/returned items
  const replacementCredit = Math.round(
    selectedReplacements.reduce(
      (sum, item) => sum + Number(item.creditValue || 0),
      0
    )
  );

  // Difference after subtracting replaced item credit
  const afterReplacement = net - replacementCredit;

  // If replaced item cost MORE than new item(s), surplus goes to Customer Wallet
  const walletCreditToAdd =
    afterReplacement < 0 ? Math.abs(afterReplacement) : 0;

  // Customer's existing wallet balance
  const customerWalletBalance = Math.max(
    0,
    Math.round(Number(selectedCustomer?.walletBalance || 0))
  );

  // Wallet redemption if toggled on and there is a positive payable left
  const walletApplied =
    useWallet && afterReplacement > 0
      ? Math.min(customerWalletBalance, afterReplacement)
      : 0;

  // ---- Purana silver exchange hisaab (Mayank ka niyam: paise minus)
  // Credit grams = (tola weight − stone weight) x 92.5%.
  // Purane silver ki value = credit grams x aaj ka system rate.
  // Customer dega = naye item ki poori keemat (GST sahit) − woh value.
  // Bacha paisa wallet rupees me. Discount combine nahi.
  const isLifetime = exchangeMode === "lifetime";
  const billWeight = Number(selectedOld?.weight || 0);
  // Toota item: tola hua asal weight haath se daal sakte hain.
  // Credit asal weight par banta hai, bill weight par nahi.
  const oldWeight =
    actualWeight === "" ? billWeight : Number(actualWeight || 0);
  const weightDiff = Math.round((billWeight - oldWeight) * 1000) / 1000;
  // Sirf 925 — purity fixed 92.5, koi purity box nahi.
  const { creditGrams: oldCreditGrams } = calculateCreditGrams({
    weight: oldWeight,
    nonSilverWeight: Number(nonSilverWeight || 0),
  });
  const customerCreditGrams = Math.max(
    0,
    Number(selectedCustomer?.exchangeCreditGrams || 0)
  );
  const walletGramsUsed =
    isLifetime && useWalletGrams ? customerCreditGrams : 0;
  const newPieceForExchange =
    selectedPieces.length === 1 ? selectedPieces[0] : null;
  const exchangeCalc =
    isLifetime && newPieceForExchange && oldWeight > 0 && silverRate > 0
      ? calculateLifetimeExchange({
          creditGrams: oldCreditGrams,
          walletGramsUsed,
          newItemPrice: Number(newPieceForExchange.listPrice || 0),
          silverRate,
        })
      : null;

  // Final cash/UPI payable at counter
  const finalPayable = isLifetime
    ? Math.round(exchangeCalc?.payableByCustomer || 0)
    : Math.max(0, afterReplacement - walletApplied);

  const amountPaid = splitPayment
    ? payments.reduce(
        (sum, payment) =>
          sum + Math.max(0, Math.round(Number(payment.amount || 0))),
        0
      )
    : Math.max(0, Math.round(Number(singlePaymentAmount || 0)));

  const balance = Math.max(0, finalPayable - amountPaid);

  useEffect(() => {
    if (!splitPayment) {
      setSinglePaymentAmount(String(finalPayable));
    }
  }, [finalPayable, splitPayment]);

  function togglePiece(piece) {
    const id = `${piece.productId}:${piece.pieceId}`;

    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : [...previous, id]
    );
  }

  function addReplacementItem(item) {
    setSelectedReplacements((prev) => {
      if (prev.some((r) => r.key === item.key)) return prev;
      return [...prev, item];
    });
    setReplaceModalOpen(false);
    setReplaceSearch("");
  }

  function removeReplacementItem(key) {
    setSelectedReplacements((prev) => prev.filter((r) => r.key !== key));
  }

  async function searchOldItems(queryOverride) {
    // Wahi sold-items list jo 7-Day Replace use karta hai, bas yahan
    // 7 din ki limit nahi hai — kitna bhi purana bika piece milega.
    const q = (queryOverride ?? oldSearch).trim();
    setOldSearching(true);
    setError("");
    try {
      const res = await fetch(
        `/api/outlet/replaceable-items?scope=all&q=${encodeURIComponent(q)}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        window.location.href = "/outlet-access";
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.success)
        throw new Error(json.error || "Bika hua item nahi mila.");
      setOldResults(json.items || []);
      setOldSearched(true);
    } catch (err) {
      setError(err.message || "Purana item search nahi hua.");
    } finally {
      setOldSearching(false);
    }
  }

  function selectOldItem(item) {
    setSelectedOld(item);
    setActualWeight(String(item.weight ?? ""));
    setWeightReason("");
    setOldModalOpen(false);
    setOldSearch("");
    setOldResults([]);
    setOldSearched(false);
    // Bill wala customer hi default rahe, agar pehle se koi chuna nahi hai
    if (!customerId && item.customerId) setCustomerId(item.customerId);
  }

  function oldItemPayload() {
    return {
      saleId: selectedOld?.saleId || null,
      pieceId: selectedOld?.pieceId || null,
      actualReturnedWeight: oldWeight,
      weightDifferenceReason: weightReason.trim(),
      nonSilverWeight: Number(nonSilverWeight || 0),
      conditionConfirmed,
    };
  }

  function validateOldItem() {
    if (!selectedOld)
      return "Purana item bike hue pieces ki list se chuno (⇄ Purana Item button).";
    if (!Number.isFinite(oldWeight) || oldWeight <= 0)
      return "Wapis item ka tola hua weight sahi daalo (0 se zyada).";
    if (oldWeight > billWeight + 0.001)
      return `Tola hua weight (${oldWeight.toFixed(3)}g) bill weight (${billWeight.toFixed(3)}g) se zyada hai — exchange nahi hoga. Dobara tolo, phir bhi zyada ho toh Mayank/admin se baat karo.`;
    if (weightDiff > 0.001 && !weightReason.trim())
      return "Weight bill se kam hai — wajah likho (toota hai / hissa gayab / lock missing).";
    if (Number(nonSilverWeight || 0) >= oldWeight && oldWeight > 0)
      return "Stone/non-silver weight tole hue weight se kam hona chahiye.";
    if (!conditionConfirmed)
      return "Confirm karo: item Sivaah ka 925 hai aur reasonable condition me hai.";
    return "";
  }

  async function submitExchange() {
    // lifetime_exchange — API bill, wallet surplus rupees, returned
    // stock, ledger sab sambhalta hai.
    const oldError = validateOldItem();
    if (oldError) {
      setError(oldError);
      return;
    }
    if (isLifetime) {
      if (selectedPieces.length !== 1) {
        setError("Exchange me naya item sirf 1 piece chuno.");
        return;
      }
      if (!exchangeCalc) {
        setError("Hisaab nahi bana — silver rate / purana weight check karo.");
        return;
      }
      if (exchangeCalc.surplusRupees > 0 && !customerId) {
        setError("Bacha credit wallet me jayega — customer chuno.");
        return;
      }
    }
    setSaving(true);
    setError("");
    setExchangeMessage("");
    try {
      const res = await fetch("/api/outlet/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "lifetime_exchange",
          customerId: customerId || null,
          ...oldItemPayload(),
          useWalletGrams,
          newPiece: newPieceForExchange
            ? {
                productId: newPieceForExchange.productId,
                pieceId: newPieceForExchange.pieceId,
              }
            : null,
          paymentMethod: singlePaymentMethod,
          amountPaid,
          salespersonName,
        }),
      });
      if (res.status === 401) {
        window.location.href = "/outlet-access";
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.success)
        throw new Error(json.error || "Exchange save nahi hua.");
      if (json.sale?.id) {
        window.location.href = `/sale/invoice/${encodeURIComponent(json.sale.id)}`;
        return;
      }
      setExchangeMessage(json.message || "Exchange ho gaya.");
      setSaving(false);
      loadOptions();
    } catch (err) {
      setError(err.message || "Exchange save nahi hua.");
      setSaving(false);
    }
  }

  function enterSplitPayment() {
    setPayments([
      { method: singlePaymentMethod, amount: String(finalPayable) },
      { method: "UPI", amount: "0" },
    ]);
    setSplitPayment(true);
  }

  function cancelSplitPayment() {
    setSplitPayment(false);
    setPayments([
      { method: singlePaymentMethod, amount: String(finalPayable) },
      { method: "UPI", amount: "0" },
    ]);
  }

  function updatePayment(index, key, value) {
    setPayments((previous) =>
      previous.map((payment, i) =>
        i === index ? { ...payment, [key]: value } : payment
      )
    );
  }

  function addPaymentRow() {
    setPayments((previous) => [...previous, { method: "UPI", amount: "0" }]);
  }

  function removePaymentRow(index) {
    setPayments((previous) =>
      previous.length <= 2
        ? previous
        : previous.filter((_, i) => i !== index)
    );
  }

  async function handleAddCustomer() {
    setCustomerFormError("");

    const name = newCustomer.name.trim();
    const whatsappNumber = newCustomer.whatsappNumber.replace(/\D/g, "");

    if (!name) {
      setCustomerFormError("Please enter customer name.");
      return;
    }

    if (whatsappNumber.length !== 10) {
      setCustomerFormError("Enter a valid 10-digit mobile number.");
      return;
    }

    if (!newCustomer.gender) {
      setCustomerFormError("Please select gender.");
      return;
    }

    setCustomerSaving(true);

    try {
      const response = await fetch("/api/outlet/customers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...newCustomer,
          name,
          whatsappNumber,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || result.error || "Could not add customer."
        );
      }

      if (!result.customer?._id) {
        throw new Error(
          "Customer saved, but customer details were not returned."
        );
      }

      const customer = result.customer;

      setData((previous) => ({
        ...previous,
        customers: [
          customer,
          ...previous.customers.filter((item) => item._id !== customer._id),
        ],
      }));

      setCustomerId(customer._id);
      setCustomerSearch("");
      setCustomerPickerOpen(false);

      setNewCustomer({
        name: "",
        whatsappNumber: "",
        gender: "",
        address: "",
        dateOfBirth: "",
        anniversaryDate: "",
      });

      setAddCustomerOpen(false);
    } catch (err) {
      setCustomerFormError(err.message || "Could not add customer.");
    } finally {
      setCustomerSaving(false);
    }
  }

  async function completeSale(event) {
    event.preventDefault();
    setError("");

    if (!customerId || !selectedCustomer) {
      window.alert("Please select a customer before creating the bill.");
      return;
    }
    if (!salespersonName.trim()) {
      window.alert("Please select a salesperson.");
      return;
    }
    if (isLifetime) {
      await submitExchange();
      return;
    }
    if (!selectedPieces.length) {
      setError("Select at least one jewellery piece.");
      return;
    }

    if (!Number.isFinite(amountPaid) || amountPaid < 0) {
      setError("Enter a valid payment amount.");
      return;
    }

    if (amountPaid > finalPayable) {
      setError("Total payment cannot exceed the payable amount.");
      return;
    }

    if (splitPayment && payments.length < 2 && finalPayable > 0) {
      setError("Add at least two payment methods for split payment.");
      return;
    }

    if (
      splitPayment &&
      payments.some(
        (payment) =>
          !Number.isFinite(Number(payment.amount || 0)) ||
          Number(payment.amount || 0) < 0
      )
    ) {
      setError("Enter valid payment amounts.");
      return;
    }

    const paymentSummary = splitPayment
      ? payments
          .map((payment) => ({
            method: payment.method,
            amount: Math.max(0, Math.round(Number(payment.amount || 0))),
          }))
          .filter((payment) => payment.amount > 0)
      : amountPaid > 0
      ? [
          {
            method: singlePaymentMethod,
            amount: amountPaid,
          },
        ]
      : [];

    const distinctMethods = [
      ...new Set(paymentSummary.map((payment) => payment.method)),
    ];

    const paymentMethod =
      distinctMethods.length > 1
        ? "Split"
        : distinctMethods[0] || singlePaymentMethod || "Cash";

    setSaving(true);

    try {
      const response = await fetch("/api/outlet/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerId: customerId || null,
          items: selectedPieces.map((piece) => ({
            productId: piece.productId,
            pieceId: piece.pieceId,
          })),
          replacedItems: selectedReplacements.map((rep) => ({
            saleId: rep.saleId,
            productId: rep.productId,
            pieceId: rep.pieceId,
          })),
          useWallet,
          discountId: discountId || null,
          paymentMethod,
          amountPaid,
          paymentSummary,
          salespersonName,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Could not save the sale.");
      }

      if (!result.sale?._id) {
        throw new Error(
          "Sale saved, but the invoice ID was not returned."
        );
      }

      window.location.href = `/sale/invoice/${encodeURIComponent(
        result.sale._id
      )}`;
    } catch (err) {
      setError(err.message || "Could not save the sale.");
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <main className="sale-shell">
        <p>Loading Sale Dashboard…</p>
      </main>
    );
  }

  return (
    <main className="sale-shell">
      <header className="sale-topbar">
        <div>
          <div className="sale-eyebrow">SIVAAH OUTLET</div>
          <h1>New Sale</h1>
          <p>Select the customer, exact jewellery pieces and payment.</p>
        </div>

        <Link href="/" className="sale-home-button">
          ← Home
        </Link>
      </header>

      {error && <div className="sale-alert">{error}</div>}

      <form className="sale-layout" onSubmit={completeSale}>
        {/* CUSTOMER AND INVENTORY */}
        <section className="sale-panel">
          <div className="sale-section-heading">
            <span>01</span>
            <h2>Customer</h2>
          </div>

          <label className="sale-label" htmlFor="customer-search">
            Search customer by name or mobile
          </label>
          <div className="sale-customer-row">
            <div className="sale-customer-picker">
              <input
                id="customer-search"
                value={
                  customerPickerOpen
                    ? customerSearch
                    : selectedCustomer
                    ? `${selectedCustomer.name}${
                        selectedCustomer.whatsappNumber
                          ? ` — ${selectedCustomer.whatsappNumber}`
                          : ""
                      }`
                    : customerSearch
                }
                onChange={(event) => {
                  setCustomerSearch(event.target.value);
                  setCustomerId("");
                  setCustomerPickerOpen(true);
                }}
                onFocus={() => setCustomerPickerOpen(true)}
                placeholder="Type customer name or mobile number…"
                autoComplete="off"
              />

              {customerId && (
                <button
                  className="sale-clear-customer"
                  type="button"
                  onClick={() => {
                    setCustomerId("");
                    setCustomerSearch("");
                    setCustomerPickerOpen(true);
                  }}
                >
                  Change
                </button>
              )}

              {customerPickerOpen && (
                <div className="sale-customer-results">
                  {filteredCustomers.map((customer) => (
                    <button
                      type="button"
                      className="sale-customer-option"
                      key={customer._id}
                      onClick={() => {
                        setCustomerId(customer._id);
                        setCustomerSearch("");
                        setCustomerPickerOpen(false);
                      }}
                    >
                      <strong>
                        {customer.name || "Unnamed customer"}
                        {Number(customer.walletBalance || 0) > 0 && (
                          <span
                            style={{
                              marginLeft: "8px",
                              fontSize: "11px",
                              background: "#ecfdf5",
                              color: "#065f46",
                              padding: "2px 6px",
                              borderRadius: "6px",
                            }}
                          >
                            Wallet: {money(customer.walletBalance)}
                          </span>
                        )}
                      </strong>
                      <small>
                        {customer.whatsappNumber ||
                          customer.mobile ||
                          customer.phone ||
                          "No mobile number"}
                      </small>
                    </button>
                  ))}

                  {filteredCustomers.length === 0 && (
                    <p className="sale-empty sale-customer-no-results">
                      No customers match that name or number.
                    </p>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="sale-add-customer"
              onClick={() => {
                setCustomerFormError("");
                setNewCustomer({
                  name: "",
                  whatsappNumber: "",
                  gender: "",
                  address: "",
                  dateOfBirth: "",
                  anniversaryDate: "",
                });
                setAddCustomerOpen(true);
              }}
            >
              <span>＋</span> Add
            </button>
          </div>

          {/* CUSTOMER WALLET BANNER */}
          {exchangeMode === "seven" && selectedCustomer && customerWalletBalance > 0 && (
            <div
              style={{
                marginTop: "10px",
                padding: "10px 12px",
                borderRadius: "10px",
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                fontSize: "13px",
              }}
            >
              <div>
                <strong style={{ color: "#065f46" }}>
                  Wallet Balance Available: {money(customerWalletBalance)}
                </strong>
                <div style={{ color: "#047857", fontSize: "12px" }}>
                  Redeem against this purchase
                </div>
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  fontWeight: 600,
                  color: "#065f46",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={useWallet}
                  onChange={(e) => setUseWallet(e.target.checked)}
                />
                Use Wallet
              </label>
            </div>
          )}

          <div className="sale-section-heading sale-inventory-heading">
            <span>02</span>
            <h2>Available Jewellery</h2>
            <small>{data.pieces.length} pieces</small>
          </div>

          <input
            className="sale-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search product, SKU, category or batch…"
          />

          <div className="sale-piece-list">
            {filteredPieces.map((piece) => {
              const id = `${piece.productId}:${piece.pieceId}`;
              const isSelected = selected.includes(id);

              return (
                <article
                  className={`sale-piece-card ${
                    isSelected ? "is-selected" : ""
                  }`}
                  key={id}
                >
                  <div className="sale-piece-photo-wrap">
                    {piece.image ? (
                      <img
                        className="sale-piece-photo"
                        src={piece.image}
                        alt={piece.name || "Jewellery product"}
                      />
                    ) : (
                      <div className="sale-piece-photo sale-piece-photo-placeholder">
                        <span>925</span>
                        <small>SIVAAH</small>
                      </div>
                    )}
                  </div>

                  <div className="sale-piece-details">
                    <strong>{piece.name}</strong>
                    <small>Batch: {piece.batchId || "N/A"}</small>
                    <small>SKU: {piece.sku || "N/A"}</small>
                  </div>

                  <div className="sale-piece-action">
                    <strong style={{ color: "green" }}>
                      {money(piece.listPrice)}
                    </strong>

                    <small style={{ color: "red" }}>
                      {Number(piece.weight || 0).toFixed(3)} g
                    </small>

                    <button
                      type="button"
                      className={`sale-add-button ${
                        isSelected ? "is-added" : ""
                      }`}
                      onClick={() => togglePiece(piece)}
                      aria-label={
                        isSelected
                          ? `Remove ${piece.name} from bill`
                          : `Add ${piece.name} to bill`
                      }
                    >
                      {isSelected ? "✓ Added" : "+ Add"}
                    </button>
                  </div>
                </article>
              );
            })}

            {filteredPieces.length === 0 && (
              <p className="sale-empty">No available pieces found.</p>
            )}
          </div>
        </section>

        {/* BILL SUMMARY AND PAYMENT */}
        <aside className="sale-panel sale-summary-panel">
          <div className="sale-section-heading">
            <span>03</span>
            <h2>Bill Summary</h2>
          </div>

          <div className="sale-selected-list">
            {selectedPieces.length === 0 ? (
              <p className="sale-empty">No items selected yet.</p>
            ) : (
              selectedPieces.map((piece) => (
                <div
                  className="sale-selected-item"
                  key={`${piece.productId}:${piece.pieceId}`}
                >
                  <div>
                    <strong>{piece.name}</strong>
                    <small>
                      SKU: {piece.sku || "N/A"} ·{" "}
                      <b>{Number(piece.weight || 0).toFixed(3)} g</b>
                    </small>
                  </div>

                  <div className="sale-selected-price">
                    <strong>{money(piece.listPrice)}</strong>
                    <button
                      type="button"
                      onClick={() => togglePiece(piece)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* REPLACE / EXCHANGE SECTION — salesperson yahin se karta hai */}
          <div
            style={{
              marginTop: "12px",
              marginBottom: "12px",
              padding: "12px",
              borderRadius: "10px",
              border: "1px dashed #d1d5db",
              background: "#fafafa",
            }}
          >
            <strong style={{ fontSize: "13px" }}>Replace / Exchange</strong>
            <div
              style={{
                display: "flex",
                gap: "6px",
                marginTop: "8px",
                flexWrap: "wrap",
              }}
            >
              {[
                ["seven", "7-Day Replace"],
                ["lifetime", "Purana Silver Exchange"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setExchangeMode(mode);
                    setSplitPayment(false);
                    setError("");
                    setExchangeMessage("");
                    if (mode !== "seven") setDiscountId("");
                  }}
                  style={{
                    padding: "6px 10px",
                    borderRadius: "999px",
                    border: "1px solid #111827",
                    background:
                      exchangeMode === mode ? "#111827" : "#fff",
                    color: exchangeMode === mode ? "#fff" : "#111827",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {exchangeMessage && (
              <div
                style={{
                  marginTop: "10px",
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "#ecfdf5",
                  border: "1px solid #6ee7b7",
                  color: "#065f46",
                  fontSize: "13px",
                }}
              >
                {exchangeMessage}
              </div>
            )}

            {exchangeMode === "seven" && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    marginTop: "10px",
                  }}
                >
                  <div style={{ fontSize: "11px", color: "#6b7280" }}>
                    Bina pehna item, bill ke saath, last 7 days me bika ho —
                    full value credit. Item toota ho ya weight kam ho toh
                    yahan nahi — &quot;Purana Silver Exchange&quot; tab se karo,
                    wahan tole hue weight par credit milega.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReplaceSearch("");
                      setReplaceModalOpen(true);
                    }}
                    style={{
                      padding: "6px 12px",
                      borderRadius: "8px",
                      border: "1px solid #111827",
                      background: "#111827",
                      color: "#fff",
                      fontSize: "12px",
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    ⇄ Replace
                  </button>
                </div>

                {selectedReplacements.length > 0 && (
                  <div style={{ marginTop: "10px", display: "grid", gap: "8px" }}>
                    {selectedReplacements.map((rep) => (
                      <div
                        key={rep.key}
                        style={{
                          padding: "8px 10px",
                          borderRadius: "8px",
                          background: "#fff",
                          border: "1px solid #e5e7eb",
                          fontSize: "12px",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <div>
                          <strong>{rep.name}</strong>
                          <div style={{ color: "#6b7280" }}>
                            Bill: {rep.billNumber} · {rep.weight.toFixed(3)} g ·{" "}
                            {rep.customerName}
                          </div>
                          <span
                            style={{
                              display: "inline-block",
                              marginTop: "3px",
                              fontSize: "10px",
                              fontWeight: 600,
                              color: "#065f46",
                              background: "#ecfdf5",
                              padding: "1px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            ✓ Returns to Stock
                          </span>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <strong style={{ color: "#b91c1c", display: "block" }}>
                            − {money(rep.creditValue)}
                          </strong>
                          <button
                            type="button"
                            onClick={() => removeReplacementItem(rep.key)}
                            style={{
                              background: "none",
                              border: "none",
                              color: "#dc2626",
                              fontSize: "11px",
                              cursor: "pointer",
                              padding: 0,
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {isLifetime && (
              <div style={{ marginTop: "10px", fontSize: "12px" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                  }}
                >
                  <div style={{ fontSize: "11px", color: "#6b7280" }}>
                    Bike hue maal me se purana piece wapis hoga — kitna bhi
                    purana bill chalega. Purane silver ki keemat aaj ke rate
                    par naye item ki keemat me se minus hogi (92.5% pure
                    silver — 10g par 9.25g). Naya item upar se 1 piece
                    chuno. Discount nahi lagega. Aaj ka rate:{" "}
                    {silverRate ? `₹${silverRate}/g` : "set nahi hai"}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOldSearch("");
                      setOldResults([]);
                      setOldSearched(false);
                      setOldModalOpen(true);
                      searchOldItems("");
                    }}
                    style={{
                      padding: "6px 12px",
                      borderRadius: "8px",
                      border: "1px solid #111827",
                      background: "#111827",
                      color: "#fff",
                      fontSize: "12px",
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    ⇄ Purana Item
                  </button>
                </div>

                {selectedOld && (
                  <div
                    style={{
                      marginTop: "10px",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      background: "#fff",
                      border: "1px solid #e5e7eb",
                      fontSize: "12px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <div>
                      <strong>{selectedOld.name}</strong>
                      <div style={{ color: "#6b7280" }}>
                        Bill: {selectedOld.billNumber} · bill weight{" "}
                        {billWeight.toFixed(3)} g · tola hua{" "}
                        {oldWeight.toFixed(3)} g
                        {weightDiff > 0.001
                          ? ` (kam ${weightDiff.toFixed(3)} g)`
                          : ""}{" "}
                        · {selectedOld.customerName}
                      </div>
                      <span
                        style={{
                          display: "inline-block",
                          marginTop: "3px",
                          fontSize: "10px",
                          fontWeight: 600,
                          color: "#065f46",
                          background: "#ecfdf5",
                          padding: "1px 6px",
                          borderRadius: "4px",
                        }}
                      >
                        ✓ Wapis hoga — credit {oldCreditGrams.toFixed(3)} g
                        pure silver
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOld(null);
                        setActualWeight("");
                        setWeightReason("");
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#dc2626",
                        fontSize: "11px",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      Remove
                    </button>
                  </div>
                )}

                {selectedOld && (
                  <div style={{ marginTop: "8px" }}>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "8px",
                      }}
                    >
                      <label>
                        Bill weight (g)
                        <input
                          className="sale-search"
                          type="number"
                          value={billWeight.toFixed(3)}
                          disabled
                        />
                      </label>
                      <label>
                        Tola hua weight (g) — toota ho toh badlo *
                        <input
                          className="sale-search"
                          type="number"
                          min="0"
                          step="0.001"
                          value={actualWeight}
                          onChange={(e) => setActualWeight(e.target.value)}
                        />
                      </label>
                    </div>
                    {oldWeight > billWeight + 0.001 && (
                      <div style={{ marginTop: "4px", color: "#b91c1c", fontWeight: 600 }}>
                        Tola hua weight bill se zyada hai — exchange nahi
                        hoga. Dobara tolo.
                      </div>
                    )}
                    {weightDiff > 0.001 && (
                      <label style={{ display: "block", marginTop: "8px" }}>
                        Weight kam kyu hai? Wajah likho * (kam{" "}
                        {weightDiff.toFixed(3)} g — credit tole hue weight
                        par milega)
                        <input
                          className="sale-search"
                          type="text"
                          placeholder="Jaise: chain tooti hai, ek hissa gayab hai"
                          value={weightReason}
                          onChange={(e) => setWeightReason(e.target.value)}
                        />
                      </label>
                    )}
                  </div>
                )}

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "8px",
                    marginTop: "8px",
                  }}
                >
                  <label>
                    Stone / non-silver weight (g)
                    <input
                      className="sale-search"
                      type="number"
                      min="0"
                      step="0.001"
                      value={nonSilverWeight}
                      onChange={(e) => setNonSilverWeight(e.target.value)}
                    />
                  </label>
                </div>

                <label
                  style={{
                    display: "flex",
                    gap: "6px",
                    alignItems: "center",
                    marginTop: "10px",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={conditionConfirmed}
                    onChange={(e) => setConditionConfirmed(e.target.checked)}
                  />
                  Item Sivaah ka 925 hai aur reasonable condition me hai *
                </label>

                {oldWeight > 0 && (
                  <div
                    style={{
                      marginTop: "10px",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      background: "#fff",
                      border: "1px solid #e5e7eb",
                    }}
                  >
                    <div>
                      Bill weight: <strong>{billWeight.toFixed(3)} g</strong>
                      {weightDiff > 0.001 ? (
                        <>
                          {" "}· tola hua:{" "}
                          <strong>{oldWeight.toFixed(3)} g</strong> (kam{" "}
                          {weightDiff.toFixed(3)} g)
                        </>
                      ) : null}{" "}
                      → credit:{" "}
                      <strong style={{ color: "#065f46" }}>
                        {oldCreditGrams.toFixed(3)} g pure silver
                      </strong>
                    </div>
                    {!newPieceForExchange && (
                      <div style={{ marginTop: "4px", color: "#b91c1c" }}>
                        Upar Available Jewellery se naya item 1 piece chuno.
                      </div>
                    )}
                    {exchangeCalc && (
                      <div style={{ marginTop: "6px", display: "grid", gap: "2px" }}>
                        <span>
                          Naya item: {newPieceForExchange.name}{" "}
                          {Number(newPieceForExchange.weight).toFixed(3)} g —{" "}
                          {money(exchangeCalc.newItemPrice)}
                        </span>
                        <span style={{ color: "#065f46" }}>
                          Purana silver minus: {oldCreditGrams.toFixed(3)} g
                          pure × ₹{silverRate} = −{" "}
                          {money(exchangeCalc.creditValue)}
                        </span>
                        {exchangeCalc.walletCreditValue > 0 && (
                          <span style={{ color: "#065f46" }}>
                            Wallet credit minus:{" "}
                            {exchangeCalc.walletGramsUsed.toFixed(3)} g × ₹
                            {silverRate} = −{" "}
                            {money(exchangeCalc.walletCreditValue)}
                          </span>
                        )}
                        {exchangeCalc.surplusRupees > 0 && (
                          <span style={{ color: "#065f46" }}>
                            Bacha paisa {money(exchangeCalc.surplusRupees)}{" "}
                            wallet rupees me jayega (cash nahi milega)
                          </span>
                        )}
                        <strong>
                          Customer dega: {money(exchangeCalc.payableByCustomer)}
                        </strong>
                      </div>
                    )}
                  </div>
                )}

                {customerCreditGrams > 0 && (
                  <label
                    style={{
                      display: "flex",
                      gap: "6px",
                      alignItems: "center",
                      marginTop: "10px",
                      color: "#065f46",
                      fontWeight: 600,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={useWalletGrams}
                      onChange={(e) => setUseWalletGrams(e.target.checked)}
                    />
                    Pehle ka bacha credit istemal karo (
                    {customerCreditGrams.toFixed(3)} g wallet me hai)
                  </label>
                )}
              </div>
            )}
          </div>

          {exchangeMode === "seven" && (
            <>
          <label className="sale-label" htmlFor="discount">
            Discounts
          </label>

          <select
            id="discount"
            value={discountId}
            onChange={(event) => setDiscountId(event.target.value)}
            className="sale-discount-select"
          >
            <option value="">No discount</option>

            {discountOptions.map((discount) => (
              <option
                key={discount._id}
                value={discount._id}
                disabled={!discount.eligibility.eligible}
                className={
                  discount.eligibility.eligible
                    ? "discount-eligible"
                    : "discount-ineligible"
                }
              >
                {discount.name} (
                {discount.type === "percentage"
                  ? `${discount.value}%`
                  : money(discount.value)}
                ) — {discount.eligibility.reason}
              </option>
            ))}
          </select>

          <p className="sale-help">
            Ineligible discounts are shown but cannot be selected. Eligibility
            is checked again by the server. The discount is capped at 15% per
            eligible item.
          </p>
            </>
          )}

          {isLifetime && (
            <div className="sale-totals">
              {exchangeCalc ? (
                <>
                  <div>
                    <span>Naya item</span>
                    <strong>{money(exchangeCalc.newItemPrice)}</strong>
                  </div>
                  <div style={{ color: "#065f46" }}>
                    <span>
                      Purana silver minus ({oldCreditGrams.toFixed(3)} g × ₹
                      {silverRate})
                    </span>
                    <strong>− {money(exchangeCalc.creditValue)}</strong>
                  </div>
                  {exchangeCalc.walletCreditValue > 0 && (
                    <div style={{ color: "#065f46" }}>
                      <span>Wallet credit minus</span>
                      <strong>− {money(exchangeCalc.walletCreditValue)}</strong>
                    </div>
                  )}
                  {exchangeCalc.surplusRupees > 0 && (
                    <div style={{ color: "#065f46" }}>
                      <span>Bacha paisa wallet rupees me</span>
                      <strong>+ {money(exchangeCalc.surplusRupees)}</strong>
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <span>Purana silver credit</span>
                  <strong>{oldCreditGrams.toFixed(3)} g</strong>
                </div>
              )}
              <div className="sale-grand-total">
                <span>Payable Now</span>
                <strong>{money(finalPayable)}</strong>
              </div>
            </div>
          )}

          {exchangeMode === "seven" && (
          <div className="sale-totals">
            <div>
              <span>Pieces</span>
              <strong>{selectedPieces.length}</strong>
            </div>

            <div>
              <span>Total weight</span>
              <strong>{totalWeight.toFixed(3)} g</strong>
            </div>

            <div>
              <span>Subtotal</span>
              <strong>{money(gross)}</strong>
            </div>

            <div>
              <span>Discount</span>
              <strong>− {money(discountTotal)}</strong>
            </div>

            <div>
              <span>New Items Total</span>
              <strong>{money(net)}</strong>
            </div>

            {replacementCredit > 0 && (
              <div style={{ color: "#b91c1c" }}>
                <span>Less: Replaced Item Credit</span>
                <strong>− {money(replacementCredit)}</strong>
              </div>
            )}

            {walletApplied > 0 && (
              <div style={{ color: "#065f46" }}>
                <span>Less: Wallet Redeemed</span>
                <strong>− {money(walletApplied)}</strong>
              </div>
            )}

            <div className="sale-grand-total">
              <span>Payable Now</span>
              <strong>{money(finalPayable)}</strong>
            </div>
          </div>

          )}

          {/* SURPLUS WALLET CREDIT NOTICE */}
          {exchangeMode === "seven" && walletCreditToAdd > 0 && (
            <div
              style={{
                marginTop: "10px",
                padding: "10px 12px",
                borderRadius: "8px",
                background: "#ecfdf5",
                border: "1px solid #6ee7b7",
                color: "#065f46",
                fontSize: "13px",
              }}
            >
              <strong>
                + {money(walletCreditToAdd)} Surplus Credit → Customer Wallet
              </strong>
              <div style={{ fontSize: "11px", marginTop: "2px" }}>
                Returned item value exceeds new item by{" "}
                {money(walletCreditToAdd)}. It will be added to{" "}
                {selectedCustomer?.name || "the customer"}&apos;s wallet
                (New balance: {money(customerWalletBalance + walletCreditToAdd)}).
              </div>
            </div>
          )}

          <div className="sale-section-heading sale-payment-heading">
            <span>04</span>
            <h2>Payment</h2>
          </div>

          <label className="sale-label" htmlFor="salesperson">
            Salesperson
          </label>

          <select
            id="salesperson"
            value={salespersonName}
            onChange={(event) => setSalespersonName(event.target.value)}
          >
            <option value="">Select salesperson</option>
            {salespersons.map((person) => (
              <option key={person.name} value={person.name}>
                {person.name}
              </option>
            ))}
          </select>

          {salespersons.length === 0 && (
            <p className="sale-help">
              No salesperson names were returned. Check that
              /api/outlet/salespersons is available.
            </p>
          )}

          {!splitPayment ? (
            <div className="sale-single-payment">
              <label className="sale-label" htmlFor="payment-method">
                Payment method
              </label>

              <select
                id="payment-method"
                value={singlePaymentMethod}
                onChange={(event) =>
                  setSinglePaymentMethod(event.target.value)
                }
                disabled={finalPayable === 0}
              >
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {method}
                  </option>
                ))}
              </select>

              <label className="sale-label" htmlFor="single-payment-amount">
                Amount received (₹)
              </label>

              <input
                id="single-payment-amount"
                type="number"
                min="0"
                max={finalPayable}
                step="1"
                inputMode="numeric"
                value={singlePaymentAmount}
                readOnly
                aria-label="Full payable amount"
                className="sale-amount-readonly"
              />

              {exchangeMode === "seven" && finalPayable > 0 && (
                <button
                  type="button"
                  className="sale-add-payment"
                  onClick={enterSplitPayment}
                >
                  + Split Payment
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="sale-payment-rows-heading">
                <label className="sale-label">Split payment breakdown</label>

                <button
                  type="button"
                  className="sale-add-payment"
                  onClick={addPaymentRow}
                >
                  + Add payment
                </button>
              </div>

              <div className="sale-payment-rows">
                {payments.map((payment, index) => (
                  <div className="sale-payment-row" key={index}>
                    <select
                      aria-label={`Payment method ${index + 1}`}
                      value={payment.method}
                      onChange={(event) =>
                        updatePayment(index, "method", event.target.value)
                      }
                    >
                      {PAYMENT_METHODS.map((method) => (
                        <option key={method} value={method}>
                          {method}
                        </option>
                      ))}
                    </select>

                    <input
                      aria-label={`Payment amount ${index + 1}`}
                      type="number"
                      min="0"
                      max={finalPayable}
                      step="1"
                      inputMode="numeric"
                      value={payment.amount}
                      onChange={(event) =>
                        updatePayment(index, "amount", event.target.value)
                      }
                      placeholder="Amount ₹"
                    />

                    {payments.length > 2 && (
                      <button
                        type="button"
                        className="sale-remove-payment"
                        onClick={() => removePaymentRow(index)}
                        aria-label={`Remove payment row ${index + 1}`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="sale-add-payment"
                onClick={cancelSplitPayment}
              >
                Cancel split payment
              </button>
            </>
          )}

          <div className="sale-payment-totals">
            <div>
              <span>Total received</span>
              <strong>{money(amountPaid)}</strong>
            </div>

            <div
              className={
                balance > 0 ? "sale-balance-due" : "sale-balance-clear"
              }
            >
              <span>{balance > 0 ? "Balance due" : "Balance"}</span>
              <strong>{money(balance)}</strong>
            </div>
          </div>

          <button
            className="sale-submit"
            type="submit"
            disabled={
              saving ||
              (exchangeMode === "seven" && selectedPieces.length === 0)
            }
          >
            {saving
              ? "Save ho raha hai…"
              : isLifetime
              ? "Exchange Complete Karo & Bill Kholo"
              : "Complete Sale & Open Invoice"}
          </button>

          <p className="sale-help">
            Once saved, the invoice will open automatically.
          </p>
        </aside>
      </form>

      {/* MODAL: SEARCH SOLD ITEMS FROM LAST 7 DAYS FOR REPLACEMENT */}
      {replaceModalOpen && (
        <div
          className="sale-customer-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setReplaceModalOpen(false);
            }
          }}
        >
          <section
            className="sale-customer-modal"
            style={{ maxWidth: "600px", width: "95%" }}
          >
            <div className="sale-customer-modal-header">
              <div>
                <span>EXCHANGE / RETURN (LAST 7 DAYS)</span>
                <h2>Select Sold Item to Replace</h2>
                <p>
                  Search by Bill #, Product Name, SKU, Customer Name, Mobile or
                  Weight.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setReplaceModalOpen(false)}
              >
                ×
              </button>
            </div>

            <div style={{ marginTop: "12px" }}>
              <input
                autoFocus
                className="sale-search"
                value={replaceSearch}
                onChange={(e) => setReplaceSearch(e.target.value)}
                placeholder="e.g. SV/2026-27/000012, Ring, Challa, 3.12, Rahul, 98765…"
              />
            </div>

            <div
              style={{
                marginTop: "12px",
                maxHeight: "360px",
                overflowY: "auto",
                display: "grid",
                gap: "8px",
              }}
            >
              {filteredReplaceableItems.length === 0 ? (
                <p className="sale-empty">
                  No replaceable sold items found in the last 7 days.
                </p>
              ) : (
                filteredReplaceableItems.map((item) => (
                  <div
                    key={item.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      padding: "10px 12px",
                      borderRadius: "10px",
                      border: "1px solid #e5e7eb",
                      background: "#fff",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong style={{ display: "block", fontSize: "14px" }}>
                        {item.name}
                      </strong>
                      <small style={{ color: "#4b5563", display: "block" }}>
                        Bill: <b>{item.billNumber}</b> ·{" "}
                        {new Date(item.saleDate).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                        })}{" "}
                        · Weight: <b>{item.weight.toFixed(3)} g</b>
                      </small>
                      <small style={{ color: "#6b7280", display: "block" }}>
                        SKU: {item.sku || "N/A"} · Buyer: {item.customerName}
                        {item.customerPhone ? ` (${item.customerPhone})` : ""}
                      </small>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <strong
                        style={{
                          display: "block",
                          color: "#065f46",
                          fontSize: "14px",
                        }}
                      >
                        Credit: {money(item.creditValue)}
                      </strong>
                      <button
                        type="button"
                        onClick={() => addReplacementItem(item)}
                        style={{
                          marginTop: "4px",
                          padding: "5px 12px",
                          borderRadius: "8px",
                          border: "none",
                          background: "#111827",
                          color: "#fff",
                          fontSize: "12px",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Select
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* MODAL: BIKE HUE PIECES ME SE PURANA ITEM (KITNA BHI PURANA) */}
      {oldModalOpen && (
        <div
          className="sale-customer-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setOldModalOpen(false);
            }
          }}
        >
          <section
            className="sale-customer-modal"
            style={{ maxWidth: "600px", width: "95%" }}
          >
            <div className="sale-customer-modal-header">
              <div>
                <span>PURANA SILVER EXCHANGE</span>
                <h2>Bika Hua Piece Chuno</h2>
                <p>
                  Bill #, SKU, item naam, customer naam ya mobile se dhundho.
                  Kitna bhi purana bill chalega. Jo piece pehle wapis ho
                  chuka hai woh nahi dikhega.
                </p>
              </div>

              <button type="button" onClick={() => setOldModalOpen(false)}>
                ×
              </button>
            </div>

            <div style={{ marginTop: "12px", display: "flex", gap: "6px" }}>
              <input
                autoFocus
                className="sale-search"
                style={{ flex: 1 }}
                value={oldSearch}
                onChange={(e) => setOldSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    searchOldItems();
                  }
                }}
                placeholder="e.g. SV/2026-27/000012, Ring, SKU, Rahul, 98765…"
              />
              <button
                type="button"
                onClick={() => searchOldItems()}
                disabled={oldSearching}
                style={{
                  padding: "6px 12px",
                  borderRadius: "8px",
                  border: "1px solid #111827",
                  background: "#111827",
                  color: "#fff",
                  fontSize: "12px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {oldSearching ? "…" : "Search"}
              </button>
            </div>

            <div
              style={{
                marginTop: "12px",
                maxHeight: "360px",
                overflowY: "auto",
                display: "grid",
                gap: "8px",
              }}
            >
              {oldSearching ? (
                <p className="sale-empty">Dhundh raha hai…</p>
              ) : oldResults.length === 0 ? (
                <p className="sale-empty">
                  {oldSearched
                    ? "Is search se koi bika hua piece nahi mila. Bill number / mobile check karo."
                    : "Search karo ya list load hone do."}
                </p>
              ) : (
                oldResults.map((item) => (
                  <div
                    key={item.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      padding: "10px 12px",
                      borderRadius: "10px",
                      border: "1px solid #e5e7eb",
                      background: "#fff",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong style={{ display: "block", fontSize: "14px" }}>
                        {item.name}
                      </strong>
                      <small style={{ color: "#4b5563", display: "block" }}>
                        Bill: <b>{item.billNumber}</b> ·{" "}
                        {new Date(item.saleDate).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}{" "}
                        · Weight: <b>{item.weight.toFixed(3)} g</b>
                      </small>
                      <small style={{ color: "#6b7280", display: "block" }}>
                        SKU: {item.sku || "N/A"} · Buyer: {item.customerName}
                        {item.customerPhone ? ` (${item.customerPhone})` : ""}
                      </small>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <strong
                        style={{
                          display: "block",
                          color: "#065f46",
                          fontSize: "14px",
                        }}
                      >
                        Credit: {(item.weight * 0.925).toFixed(3)} g
                      </strong>
                      <button
                        type="button"
                        onClick={() => selectOldItem(item)}
                        style={{
                          marginTop: "4px",
                          padding: "5px 12px",
                          borderRadius: "8px",
                          border: "none",
                          background: "#111827",
                          color: "#fff",
                          fontSize: "12px",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Select
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* ADD CUSTOMER MODAL */}
      {addCustomerOpen && (
        <div
          className="sale-customer-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !customerSaving) {
              setAddCustomerOpen(false);
            }
          }}
        >
          <section className="sale-customer-modal">
            <div className="sale-customer-modal-header">
              <div>
                <span>NEW CUSTOMER</span>
                <h2>Add Customer</h2>
                <p>Register a customer without leaving this bill.</p>
              </div>

              <button
                type="button"
                onClick={() => setAddCustomerOpen(false)}
                disabled={customerSaving}
              >
                ×
              </button>
            </div>

            {customerFormError && (
              <div className="sale-customer-modal-error">
                {customerFormError}
              </div>
            )}

            <div className="sale-customer-modal-fields">
              <label>
                Customer Name *
                <input
                  autoFocus
                  value={newCustomer.name}
                  maxLength={100}
                  placeholder="Enter full name"
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      name: e.target.value,
                    })
                  }
                />
              </label>

              <label>
                WhatsApp / Mobile Number *
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={newCustomer.whatsappNumber}
                  placeholder="10-digit mobile number"
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      whatsappNumber: e.target.value
                        .replace(/\D/g, "")
                        .slice(0, 10),
                    })
                  }
                />
              </label>

              <label>
                Gender *
                <select
                  value={newCustomer.gender}
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      gender: e.target.value,
                    })
                  }
                >
                  <option value="">Select gender</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                  <option value="Prefer not to say">
                    Prefer not to say
                  </option>
                </select>
              </label>

              <label>
                Address
                <textarea
                  rows={2}
                  value={newCustomer.address}
                  placeholder="House, street, town, PIN code"
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      address: e.target.value,
                    })
                  }
                />
              </label>

              <label>
                Date of Birth
                <input
                  type="date"
                  value={newCustomer.dateOfBirth}
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      dateOfBirth: e.target.value,
                    })
                  }
                />
              </label>

              <label>
                Anniversary Date
                <input
                  type="date"
                  value={newCustomer.anniversaryDate}
                  onChange={(e) =>
                    setNewCustomer({
                      ...newCustomer,
                      anniversaryDate: e.target.value,
                    })
                  }
                />
              </label>
            </div>

            <div className="sale-customer-modal-actions">
              <button
                type="button"
                className="sale-customer-cancel"
                disabled={customerSaving}
                onClick={() => setAddCustomerOpen(false)}
              >
                Cancel
              </button>

              <button
                type="button"
                className="sale-customer-save"
                disabled={customerSaving}
                onClick={handleAddCustomer}
              >
                {customerSaving ? "Saving..." : "Save & Select Customer"}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}