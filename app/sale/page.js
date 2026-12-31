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
      (discount.skus || []).some(
        (sku) =>
          String(sku || "").trim().toUpperCase() ===
          String(piece.sku || "").trim().toUpperCase()
      )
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

  // Exchange: 7-day replace / lifetime old silver exchange.
  // Both select the old item from sold pieces.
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
  const [salespersonId, setSalespersonId] = useState("");
  const salespersonName =
    salespersons.find((person) => person.id === salespersonId)?.name || "";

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
        return new Promise(() => {});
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
          .filter((person) => person && person.name && (person.id || person._id))
          .map((person) => ({
            id: String(person.id || person._id),
            uniqueId: person.uniqueId || "",
            name: String(person.name).trim(),
          }))
          .filter((person) => person.name)
          .filter(
            (person, index, all) =>
              all.findIndex((p) => p.id === person.id) === index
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
          [
            piece.name,
            piece.sku,
            piece.category,
            piece.batchId,
            Number(piece.weight || 0).toFixed(3),
            String(piece.weight || ""),
          ].some((value) => String(value || "").toLowerCase().includes(q))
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
          eligible = (selectedDiscount.skus || []).some(
            (sku) =>
              String(sku || "").trim().toUpperCase() ===
              String(piece.sku || "").trim().toUpperCase()
          );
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

  // Old silver exchange: credit grams = (actual weight - stone weight) x 92.5%.
  // Old item value = credit grams x today's system rate (GST inclusive).
  // Payable = new item price (GST inclusive) - old item value.
  const isLifetime = exchangeMode === "lifetime";
  const billWeight = Number(selectedOld?.weight || 0);
  // Broken items: actual weighed weight can be entered.
  // Credit is based on actual weight, not bill weight.
  const oldWeight =
    actualWeight === "" ? billWeight : Number(actualWeight || 0);
  const weightDiff = Math.round((billWeight - oldWeight) * 1000) / 1000;
  // 925 only - purity fixed at 92.5%.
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
          discountAmount: discountTotal,
          silverRate,
        })
      : null;

  const walletRupeesApplied =
    isLifetime && useWallet && exchangeCalc
      ? Math.min(
          customerWalletBalance,
          Math.round(exchangeCalc.payableByCustomer || 0)
        )
      : 0;

  // Final cash/UPI payable at counter
  const finalPayable = isLifetime
    ? exchangeCalc
      ? Math.max(
          0,
          Math.round(exchangeCalc.payableByCustomer || 0) -
            walletRupeesApplied
        )
      : net
    : Math.max(0, afterReplacement - walletApplied);

  const amountPaid = splitPayment
    ? payments.reduce(
        (sum, payment) =>
          sum + Math.max(0, Math.round(Number(payment.amount || 0))),
        0
      )
    : Math.max(0, Math.round(Number(singlePaymentAmount || 0)));

  const balance = Math.max(0, finalPayable - amountPaid);
  const paymentExceedsPayable = amountPaid > finalPayable;
  const oldItemError = isLifetime ? validateOldItem() : "";
  const completionIssues = [
    !customerId ? "Select a customer" : "",
    isLifetime && selectedPieces.length !== 1
      ? "Select one new item"
      : !isLifetime && selectedPieces.length === 0
        ? "Select at least one item"
        : "",
    isLifetime && !selectedOld ? "Select the old item" : "",
    isLifetime && selectedOld && oldItemError ? oldItemError : "",
    isLifetime && silverRate <= 0 ? "Silver rate is unavailable" : "",
    !salespersonId ? "Select a salesperson" : "",
    paymentExceedsPayable
      ? "Total payment cannot exceed the payable amount"
      : "",
  ].filter(Boolean);
  const canComplete = completionIssues.length === 0;

  useEffect(() => {
    if (!splitPayment) {
      setSinglePaymentAmount(String(finalPayable));
      return;
    }
    // Payable changed (item, discount, replace/exchange or wallet):
    // reset the split so stale rows can never over-collect.
    setPayments((previous) =>
      previous.map((payment, index) => ({
        ...payment,
        amount: index === 0 ? String(finalPayable) : "0",
      }))
    );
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
    // Same sold-items list as 7-Day Replace, without the 7-day limit.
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
        throw new Error(json.error || "Sold item not found.");
      setOldResults(json.items || []);
      setOldSearched(true);
    } catch (err) {
      setError(err.message || "Old item search failed.");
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
    // Default to the customer on the original bill.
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
      return "Select the old item.";
    if (!Number.isFinite(oldWeight) || oldWeight <= 0)
      return "Enter a valid weight.";
    if (oldWeight > billWeight + 0.001)
      return "Weight exceeds the bill weight.";
    if (weightDiff > 0.001 && !weightReason.trim())
      return "Enter the reason.";
    if (Number(nonSilverWeight || 0) >= oldWeight && oldWeight > 0)
      return "Stone weight must be less than the item weight.";
    if (!conditionConfirmed)
      return "Confirm the item condition.";
    return "";
  }

  async function submitExchange(paymentSummary, paymentMethod) {
    // The exchange API handles billing, wallet credit, returned stock and ledger.
    const oldError = validateOldItem();
    if (oldError) {
      setError(oldError);
      return;
    }
    if (isLifetime) {
      if (selectedPieces.length !== 1) {
        setError("Select only one new item for exchange.");
        return;
      }
      if (!exchangeCalc) {
        setError("Unable to calculate. Check the silver rate and old item weight.");
        return;
      }
      if (exchangeCalc.surplusRupees > 0 && !customerId) {
        setError("Select a customer for the wallet credit.");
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
          useWallet,
          discountId: discountId || null,
          newPiece: newPieceForExchange
            ? {
                productId: newPieceForExchange.productId,
                pieceId: newPieceForExchange.pieceId,
              }
            : null,
          paymentMethod,
          paymentSummary,
          amountPaid,
          salespersonId,
          salespersonName,
        }),
      });
      if (res.status === 401) {
        window.location.href = "/outlet-access";
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.success)
        throw new Error(json.error || "Exchange could not be saved.");
      if (json.sale?.id) {
        window.location.href = `/sale/invoice/${encodeURIComponent(json.sale.id)}`;
        return;
      }
      setExchangeMessage(json.message || "Exchange completed.");
      setSaving(false);
      loadOptions();
    } catch (err) {
      setError(err.message || "Exchange could not be saved.");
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
    if (!salespersonId || !salespersonName.trim()) {
      window.alert("Please select a salesperson.");
      return;
    }
    if (!isLifetime && !selectedPieces.length) {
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

    if (isLifetime) {
      await submitExchange(paymentSummary, paymentMethod);
      return;
    }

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
          salespersonId,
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
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <Link href="/sale/stock-check" className="sale-home-button">
            Stock Check
          </Link>
          <Link href="/" className="sale-home-button">
            ← Home
          </Link>
        </div>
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
          {selectedCustomer && customerWalletBalance > 0 && (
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
                  Wallet: {money(customerWalletBalance)}
                </strong>
                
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

          {/* REPLACE / EXCHANGE */}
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
                ["lifetime", "Old Silver Exchange"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setExchangeMode(mode);
                    setError("");
                    setExchangeMessage("");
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
                  <div style={{ fontSize: "11px", color: "#6b7280" }}>Last 7 days</div>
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
                    Rate: {silverRate ? `₹${silverRate}/g` : "—"}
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
                    ⇄ Old Item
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
                        Bill: {selectedOld.billNumber} · {oldWeight.toFixed(3)} g
                      </div>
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
                        Weight (g) *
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
                        Weight exceeds the bill weight.
                      </div>
                    )}
                    {weightDiff > 0.001 && (
                      <label style={{ display: "block", marginTop: "8px" }}>
                        Reason *
                        <input
                          className="sale-search"
                          type="text"
                          placeholder="Broken / missing part"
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
                    Stone Weight (g)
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
                  925 silver · condition confirmed *
                </label>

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
                    Wallet credit ({customerCreditGrams.toFixed(3)} g)
                  </label>
                )}
              </div>
            )}
          </div>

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

          {isLifetime && (
            <div className="sale-totals">
              {exchangeCalc ? (
                <>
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
                    <strong>{money(exchangeCalc.subtotal)}</strong>
                  </div>
                  <div>
                    <span>Discount</span>
                    <strong>− {money(exchangeCalc.discountAmount)}</strong>
                  </div>
                  <div style={{ color: "#065f46" }}>
                    <span>Less: Old Item Value</span>
                    <strong>− {money(exchangeCalc.creditValue)}</strong>
                  </div>
                  {exchangeCalc.walletCreditValue > 0 && (
                    <div style={{ color: "#065f46" }}>
                      <span>Less: Wallet Credit</span>
                      <strong>− {money(exchangeCalc.walletCreditValue)}</strong>
                    </div>
                  )}
                  {walletRupeesApplied > 0 && (
                    <div style={{ color: "#065f46" }}>
                      <span>Less: Wallet Redeemed</span>
                      <strong>− {money(walletRupeesApplied)}</strong>
                    </div>
                  )}
                  {exchangeCalc.surplusRupees > 0 && (
                    <div style={{ color: "#065f46" }}>
                      <span>Wallet Credit</span>
                      <strong>+ {money(exchangeCalc.surplusRupees)}</strong>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div><span>Subtotal</span><strong>{money(gross)}</strong></div>
                  <div><span>Discount</span><strong>− {money(discountTotal)}</strong></div>
                  <div><span>Less: Old Item Value</span><strong>− {money(oldCreditGrams * silverRate)}</strong></div>
                </>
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
                Wallet Credit: {money(walletCreditToAdd)}
              </strong>
              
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
            value={salespersonId}
            onChange={(event) => setSalespersonId(event.target.value)}
            required
          >
            <option value="">Select salesperson</option>
            {salespersons.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>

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

              {finalPayable > 0 && (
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

          {paymentExceedsPayable && (
            <div className="sale-alert" role="alert">
              Total payment cannot exceed the payable amount.
            </div>
          )}

          {!canComplete && (
            <p style={{ color: "#6b7280", fontSize: "12px", margin: "8px 0" }}>
              {completionIssues.join(" · ")}
            </p>
          )}

          <button
            className="sale-submit"
            type="submit"
            disabled={saving || !canComplete}
          >
            {saving
              ? "Saving…"
              : isLifetime
              ? "Complete Exchange"
              : "Complete Sale & Open Invoice"}
          </button>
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
                
                <h2>Replace Sold Item</h2>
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
                placeholder="Bill / name / mobile"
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
                  No items found.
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
                        − {money(item.creditValue)}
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

      {/* MODAL: OLD ITEM FROM SOLD PIECES (ANY AGE) */}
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
                
                <h2>Old Item</h2>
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
                placeholder="Bill / name / mobile"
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
                <p className="sale-empty">…</p>
              ) : oldResults.length === 0 ? (
                <p className="sale-empty">
                  "No items found."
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
                        − {money(item.weight * 0.925 * silverRate)}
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