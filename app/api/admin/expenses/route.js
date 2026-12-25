
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import connectDB from "../../../../lib/db";
import { verifyAdminToken } from "../../../../lib/admin-auth";
import OutletTransaction from "../../../models/OutletTransaction";
import OutletOpeningBalance from "../../../models/OutletOpeningBalance";
import OutletPurchase from "../../../models/OutletPurchase";
import { CUTOVER_DATE, CUTOVER_DATE_TEXT, supplierPayableSummary } from "../../../../lib/books";
import Sale from "../../../models/Sale";
import { monthLockError } from "../../../../lib/month-lock";
import { profitSummary } from "../../../../lib/profit";
import { paymentLines, paymentsInPeriod, collectionTotals as datedCollectionTotals } from "../../../../lib/payments";

const BOOKS_START_DATE = CUTOVER_DATE;

const TYPES = {
  expense: { direction: "out", treatment: "expense" },
  capital_contribution: { direction: "in", treatment: "capital" },
  founder_loan: { direction: "in", treatment: "loan" },
  founder_withdrawal: { direction: "out", treatment: "withdrawal" },
  inventory_purchase: { direction: "out", treatment: "inventory" },
  supplier_payment: { direction: "out", treatment: "none" },
  other_income: { direction: "in", treatment: "income" },
  customer_refund: { direction: "out", treatment: "none" },
  other_outflow: { direction: "out", treatment: "none" },
  opening_balance: { direction: "in", treatment: "opening" },
  transfer: { direction: "out", treatment: "transfer" },
};

const ACCOUNTS = ["Cash", "Bank"];
const FOUNDERS = ["Mayank", "Krishna"];

const METHODS = [
  "Cash",
  "UPI",
  "Bank Transfer",
  "Card",
  "Other",
];

const PEOPLE = [
  "Mayank",
  "Krishna",
  "Shared",
  "Supplier",
  "Customer",
  "Other",
  "",
];

function errorResponse(message, status = 400) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

async function authorize() {
  const cookieStore = await cookies();
  const token = cookieStore.get("sivaah_admin_access")?.value;

  if (!token) return false;

  try {
    return Boolean(await verifyAdminToken(token));
  } catch {
    return false;
  }
}

function parseDate(value, endOfDay = false) {
  if (!value) return null;

  const suffix = endOfDay
    ? "T23:59:59.999+05:30"
    : "T00:00:00.000+05:30";

  const result = new Date(`${value}${suffix}`);

  return Number.isNaN(result.getTime()) ? null : result;
}

function buildDateFilter(from, to, field) {
  const filter = {};

  if (from || to) {
    filter[field] = {};

    if (from) filter[field].$gte = from;
    if (to) filter[field].$lte = to;
  }

  return filter;
}

const num = (value) => {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
};

const sum = (items, getter) =>
  items.reduce((total, item) => total + num(getter(item)), 0);

function methodToAccount(method) {
  return String(method || "").toLowerCase() === "cash"
    ? "Cash"
    : "Bank";
}

function getSaleCollections(sale) {
  const paid = Math.max(0, num(sale.amountPaid));

  const summary = Array.isArray(sale.paymentSummary)
    ? sale.paymentSummary
    : [];

  const entries = summary
    .map((entry) => ({
      method: entry.method || sale.paymentMethod || "Other",
      amount: Math.max(0, num(entry.amount)),
    }))
    .filter((entry) => entry.amount > 0);

  if (paid <= 0) return [];

  if (entries.length === 0) {
    return [
      {
        method: sale.paymentMethod || "Other",
        amount: paid,
        account: methodToAccount(sale.paymentMethod),
      },
    ];
  }

  const result = [];
  let remainingPaise = Math.round(paid * 100);

  for (const entry of entries) {
    if (remainingPaise <= 0) break;

    const entryPaise = Math.round(entry.amount * 100);
    const allocatedPaise = Math.min(entryPaise, remainingPaise);

    if (allocatedPaise > 0) {
      result.push({
        method: entry.method,
        amount: allocatedPaise / 100,
        account: methodToAccount(entry.method),
      });

      remainingPaise -= allocatedPaise;
    }
  }

  if (remainingPaise > 0) {
    result.push({
      method: sale.paymentMethod || "Other",
      amount: remainingPaise / 100,
      account: methodToAccount(sale.paymentMethod),
    });
  }

  return result;
}

function collectionTotals(sales) {
  const totals = {
    Cash: 0,
    Bank: 0,
    total: 0,
  };

  for (const sale of sales) {
    for (const collection of getSaleCollections(sale)) {
      totals[collection.account] += collection.amount;
      totals.total += collection.amount;
    }
  }

  return totals;
}

function calculateManualAccountBalances(transactions) {
  const balances = {
    Cash: 0,
    Bank: 0,
  };

  for (const transaction of transactions) {
    // Due collection ka cash bill ki paymentHistory se ginata hai;
    // sale_collection ledger entry sirf audit hai, do baar mat gino.
    if (transaction.type === "sale_collection") continue;
    const amount = num(transaction.amount);
    const account = transaction.account;

    if (!ACCOUNTS.includes(account)) continue;

    if (transaction.type === "transfer") {
      balances[account] -= amount;

      if (ACCOUNTS.includes(transaction.transferToAccount)) {
        balances[transaction.transferToAccount] += amount;
      }

      continue;
    }

    balances[account] +=
      transaction.direction === "in" ? amount : -amount;
  }

  return balances;
}

// ======================================================
// GET — FINANCIAL OVERVIEW + LEDGER DATA
// ======================================================

export async function GET(request) {
  if (!(await authorize())) {
    return errorResponse("Unauthorized", 401);
  }

  try {
    await connectDB();

    const { searchParams } = new URL(request.url);

    const fromText = searchParams.get("from") || "";
    const toText = searchParams.get("to") || "";

    const from = parseDate(fromText);
    const to = parseDate(toText, true);

    if (fromText && !from) {
      return errorResponse("Invalid start date");
    }

    if (toText && !to) {
      return errorResponse("Invalid end date");
    }

    if (from && to && from > to) {
      return errorResponse("Start date cannot be after end date");
    }

    const effectiveFrom =
      from && from > BOOKS_START_DATE
        ? from
        : BOOKS_START_DATE;

    const periodTransactionFilter = {
      ...buildDateFilter(
        effectiveFrom,
        to,
        "transactionDate"
      ),
      isVoided: false,
    };

    const periodSaleFilter = {
      ...buildDateFilter(
        effectiveFrom,
        to,
        "createdAt"
      ),
      status: "completed",
    };

    const [
      periodTransactions,
      periodSales,
      allTransactions,
      allSales,
    ] = await Promise.all([
      OutletTransaction.find(periodTransactionFilter)
        .sort({
          transactionDate: -1,
          createdAt: -1,
        })
        .lean(),

      Sale.find(periodSaleFilter).lean(),

      OutletTransaction.find({
        isVoided: false,
        transactionDate: {
          $gte: BOOKS_START_DATE,
        },
      }).lean(),

      // Cash ke liye cancelled bills bhi: unki collection aayi thi,
      // refund ledger entry se wapas jayegi — net zero, audit saaf.
      // November bill ki December due-collection bhi cash me aayegi;
      // paymentsInPeriod date se filter karta hai, Nov collection nahi.
      Sale.find({
        $or: [
          { createdAt: { $gte: BOOKS_START_DATE } },
          { "paymentHistory.date": { $gte: BOOKS_START_DATE } },
        ],
      }).lean(),
    ]);

    const [openingSnapshot, supplierPurchases] = await Promise.all([
      OutletOpeningBalance.findOne({ effectiveDate: CUTOVER_DATE }).lean(),
      OutletPurchase.find({
        isVoided: { $ne: true },
        status: "received",
        purchaseDate: { $gte: CUTOVER_DATE },
      }).select("outstandingPaise supplierName silverCostPaise labourCostPaise totalCostPaise totalWeightGrams").lean(),
    ]);
    const openingBalances = {
      cash: (openingSnapshot?.cashPaise || 0) / 100,
      bank: (openingSnapshot?.bankPaise || 0) / 100,
      verified: openingSnapshot?.verified === true,
    };

    const periodCollections = datedCollectionTotals(
      paymentsInPeriod(allSales, effectiveFrom, to || null)
    );
    const lifetimeCollections = datedCollectionTotals(
      paymentsInPeriod(allSales, BOOKS_START_DATE, null)
    );

    const manualBalances =
      calculateManualAccountBalances(allTransactions);

    const accountBalances = ACCOUNTS.map((account) => ({
      account,
      salesCollections: lifetimeCollections[account],
      manualNetMovement: manualBalances[account],
      openingBalance: account === "Cash" ? openingBalances.cash : openingBalances.bank,
      balance:
        (account === "Cash" ? openingBalances.cash : openingBalances.bank) +
        lifetimeCollections[account] +
        manualBalances[account],
    }));

    const expenses = sum(
      periodTransactions.filter(
        (t) => t.profitTreatment === "expense"
      ),
      (t) => t.amount
    );

    const capitalAdded = sum(
      periodTransactions.filter(
        (t) => t.type === "capital_contribution"
      ),
      (t) => t.amount
    );

    const founderLoans = sum(
      periodTransactions.filter(
        (t) => t.type === "founder_loan"
      ),
      (t) => t.amount
    );

    const founderWithdrawals = sum(
      periodTransactions.filter(
        (t) => t.type === "founder_withdrawal"
      ),
      (t) => t.amount
    );

    const inventoryPurchases = sum(
      periodTransactions.filter(
        (t) => t.type === "inventory_purchase"
      ),
      (t) => t.amount
    );

    const supplierPayments = sum(
      periodTransactions.filter(
        (t) => t.type === "supplier_payment"
      ),
      (t) => t.amount
    );

    const otherIncome = sum(
      periodTransactions.filter(
        (t) => t.profitTreatment === "income"
      ),
      (t) => t.amount
    );

    const refunds = sum(
      periodTransactions.filter(
        (t) => t.type === "customer_refund"
      ),
      (t) => t.amount
    );

    const billedSales = sum(
      periodSales,
      (sale) => sale.netAmount
    );

    const outstanding = sum(
      periodSales,
      (sale) => sale.balance
    );

    // Ek hi profit definition (lib/profit.js): GST ke bina.
    const periodProfit = profitSummary(periodSales, {
      expenses,
      otherIncome,
    });
    // Cost missing ho to profit null (incomplete) — 0 dikhana jhooth
    // hai, andaza nahi lagate (lib/profit.js ka hi niyam).
    const estimatedProductProfit = periodProfit.grossProfit;
    const salesWithUnknownCost = periodProfit.missingCostItems;

    const founderSummary = ["Mayank", "Krishna"].map(
      (person) => ({
        person,

        capitalAdded: sum(
          periodTransactions.filter(
            (t) =>
              t.type === "capital_contribution" &&
              t.person === person
          ),
          (t) => t.amount
        ),

        loansGiven: sum(
          periodTransactions.filter(
            (t) =>
              t.type === "founder_loan" &&
              t.person === person
          ),
          (t) => t.amount
        ),

        withdrawals: sum(
          periodTransactions.filter(
            (t) =>
              t.type === "founder_withdrawal" &&
              t.person === person
          ),
          (t) => t.amount
        ),

        // Business expense founder ne apni jeb se diya: outlet cash/bank
        // untouched, lekin business ko founder ko paisa dena hai (payable).
        expensesPaidFromPocket: sum(
          periodTransactions.filter(
            (t) =>
              t.type === "expense" &&
              t.person === person &&
              (t.paymentSource === "founder" || t.account === "Founder")
          ),
          (t) => t.amount
        ),
      })
    );

    // Founder payable lifetime hai (selected period ka nahi): books start
    // se ab tak ke loan + jeb se diye kharche − withdrawals/repayments.
    // Negative matlab founder ne payable se zyada nikaal liya hai.
    for (const founder of founderSummary) {
      const person = founder.person;
      founder.lifetimeLoansGiven = sum(
        allTransactions.filter(
          (t) => t.type === "founder_loan" && t.person === person
        ),
        (t) => t.amount
      );
      founder.lifetimeExpensesPaidFromPocket = sum(
        allTransactions.filter(
          (t) =>
            t.type === "expense" &&
            t.person === person &&
            (t.paymentSource === "founder" || t.account === "Founder")
        ),
        (t) => t.amount
      );
      founder.lifetimeWithdrawals = sum(
        allTransactions.filter(
          (t) => t.type === "founder_withdrawal" && t.person === person
        ),
        (t) => t.amount
      );
      founder.lifetimeCapitalAdded = sum(
        allTransactions.filter(
          (t) => t.type === "capital_contribution" && t.person === person
        ),
        (t) => t.amount
      );
      founder.openingPayable =
        (openingSnapshot?.founders || []).find((f) => f.founder === person)
          ?.loanOutstanding || 0;
      founder.payableToFounder =
        founder.openingPayable +
        founder.lifetimeLoansGiven +
        founder.lifetimeExpensesPaidFromPocket -
        founder.lifetimeWithdrawals;
      founder.netFounderBalance =
        founder.lifetimeCapitalAdded + founder.payableToFounder;
    }

    return NextResponse.json({
      success: true,

      summary: {
        billedSales,
        saleCollections: periodCollections.total,
        cashCollections: periodCollections.Cash,
        bankCollections: periodCollections.Bank,
        outstanding,
        expenses,
        capitalAdded,
        founderLoans,
        founderWithdrawals,
        founderExpensesPaid: sum(founderSummary, (f) => f.expensesPaidFromPocket),
        founderPayable: sum(founderSummary, (f) => f.payableToFounder),
        inventoryPurchases,
        supplierPayments,
        otherIncome,
        refunds,
        estimatedProductProfit,
        profitBreakdown: periodProfit,
        gstPayable: periodProfit.gstPayable,
        salesExGst: periodProfit.salesExGst,

        // Refund profit se nahi kat-ta: cancelled bill periodSales
        // (sirf completed) me hai hi nahi, uska profit pehle se
        // bahar hai — refund sirf cash wapas hai, dobara kaatna
        // double-count hoga. Cost missing ho to yeh bhi null hai.
        estimatedOperatingResult: periodProfit.netProfit,
        profitComplete: periodProfit.complete,

        salesWithUnknownCost,
        openingBalances,
        supplierDue: supplierPayableSummary({
          opening: openingSnapshot,
          purchases: supplierPurchases,
        }),
      },

      accountBalances,
      founderSummary,
      sales: periodSales,
      transactions: periodTransactions,

      booksStartDate: CUTOVER_DATE_TEXT,

      note:
        `Books begin on ${CUTOVER_DATE_TEXT} from verified opening balances. Collections are recorded on the payment date (due collections on their collection date). Profit excludes GST; GST payable is shown separately. Verify opening balances before relying on Cash and Bank balances.`,
    });
  } catch (error) {
    console.error("Expenses GET error:", error);

    return errorResponse(
      "Failed to load accounting data",
      500
    );
  }
}

// ======================================================
// POST — CREATE LEDGER TRANSACTION
// ======================================================

export async function POST(request) {
  if (!(await authorize())) {
    return errorResponse("Unauthorized", 401);
  }

  let postedIdempotencyKey = "";

  try {
    await connectDB();

    const body = await request.json();

    const {
      transactionDate,
      type,
      amount,
      idempotencyKey = "",
      category,
      description = "",
      person = "",
      paymentMethod,
      account,
      reference = "",
      transferToAccount = "",
    } = body;

    if (!TYPES[type]) {
      return errorResponse("Invalid transaction type");
    }

    const value = Number(amount);

    if (!Number.isFinite(value) || value <= 0) {
      return errorResponse("Amount must be greater than zero");
    }

    const amountPaise = Math.round(value * 100);

    if (
      !Number.isSafeInteger(amountPaise) ||
      Math.abs(value * 100 - amountPaise) > 1e-7
    ) {
      return errorResponse(
        "Amount must have no more than two decimal places"
      );
    }

    if (
      !transactionDate ||
      Number.isNaN(new Date(transactionDate).getTime())
    ) {
      return errorResponse("A valid transaction date is required");
    }

    const parsedTransactionDate = new Date(transactionDate);

    if (parsedTransactionDate < BOOKS_START_DATE) {
      return errorResponse(
        `Transaction date cannot be before ${CUTOVER_DATE_TEXT} (opening balances carry the earlier period)`
      );
    }


    const safeIdempotencyKey =
      String(idempotencyKey || "").trim();

    postedIdempotencyKey = safeIdempotencyKey;

    if (safeIdempotencyKey.length > 120) {
      return errorResponse("Idempotency key is too long");
    }

    if (safeIdempotencyKey) {
      const existing = await OutletTransaction.findOne({
        idempotencyKey: safeIdempotencyKey,
      }).lean();

      if (existing) {
        return NextResponse.json({
          success: true,
          transaction: existing,
          duplicate: true,
        });
      }
    }

// Month-lock: backdated entry in a closed month is rejected.
    // (opening_balance type bhi yahi se aata hai — band mahine ki date
    // se opening entry bhi nahi chalegi; opening-balances route alag hai.)
    const lockError = await monthLockError(parsedTransactionDate);
    if (lockError) return errorResponse(lockError, 409);

    if (!String(category || "").trim()) {
      return errorResponse("Category is required");
    }

    if (!PEOPLE.includes(person)) {
      return errorResponse("Invalid person");
    }

    const founderPaidExpense =
      type === "expense" && FOUNDERS.includes(person);

    // Transfer me method account se banta hai: Cash se nikala to "Cash",
    // Bank se nikala (Bank -> Cash) to "Bank Transfer". Client "Bank"
    // bhej de to bhi yahi sahi method save hoga.
    const effectivePaymentMethod =
      type === "transfer"
        ? account === "Cash"
          ? "Cash"
          : "Bank Transfer"
        : paymentMethod;

    if (!METHODS.includes(effectivePaymentMethod)) {
      return errorResponse("Invalid payment method");
    }

    if (!founderPaidExpense && !ACCOUNTS.includes(account)) {
      return errorResponse("Account must be Cash or Bank");
    }

    if (
      type === "transfer" &&
      (
        !ACCOUNTS.includes(transferToAccount) ||
        transferToAccount === account
      )
    ) {
      return errorResponse(
        "Choose the other account as transfer destination"
      );
    }

    if (
      [
        "capital_contribution",
        "founder_loan",
        "founder_withdrawal",
      ].includes(type) &&
      !["Mayank", "Krishna"].includes(person)
    ) {
      return errorResponse(
        "Select Mayank or Krishna for this founder transaction"
      );
    }

    const config = TYPES[type];

    const transaction = await OutletTransaction.create({
      transactionDate: parsedTransactionDate,
      type,
      amount: amountPaise / 100,
      amountPaise,
      idempotencyKey: safeIdempotencyKey || undefined,
      category: String(category).trim(),
      description: String(description).trim(),
      person,
      paymentMethod: founderPaidExpense ? "Other" : effectivePaymentMethod,
      // Paid personally by founder gaya paisa outlet Cash/Bank ko haath nahi lagata.
      account: founderPaidExpense ? "Founder" : account,
      paymentSource: founderPaidExpense ? "founder" : "outlet",
      direction: config.direction,
      profitTreatment: config.treatment,
      reference: String(reference).trim(),
      transferToAccount:
        type === "transfer" ? transferToAccount : "",
    });

    return NextResponse.json(
      {
        success: true,
        transaction,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error?.code === 11000 && postedIdempotencyKey) {
      const existing = await OutletTransaction.findOne({
        idempotencyKey: postedIdempotencyKey,
      }).lean();

      if (existing) {
        return NextResponse.json({
          success: true,
          transaction: existing,
          duplicate: true,
        });
      }
    }

    console.error("Expenses POST error:", error);

    return errorResponse(
      "Failed to save transaction",
      500
    );
  }
}

// System se bani/linked entry yahan se void nahi hogi — void karne se
// purchase/bill ka hisaab ledger se alag ho jayega. Correction usi flow
// se karo jahan se entry bani thi (purchase / bill cancel / due collection).
function systemLinkedVoidBlock(tx) {
  if (tx.purchaseId) {
    return "This entry is linked to a stock purchase and cannot be voided here. Correct it from the purchase record.";
  }
  if (tx.type === "sale_collection") {
    return "This is a system entry for a due collection linked to a bill and cannot be voided here.";
  }
  if (tx.category === "Bill Cancel Refund") {
    return "This is a system entry for a cancelled-bill refund and cannot be voided here.";
  }
  if (tx.reversalOf || tx.reversedBy) {
    return "This entry is linked to a reversal and cannot be voided here.";
  }
  return null;
}

// ======================================================
// DELETE — VOID LEDGER TRANSACTION
// ======================================================

export async function DELETE(request) {
  if (!(await authorize())) {
    return errorResponse("Unauthorized", 401);
  }

  try {
    await connectDB();

    const { searchParams } = new URL(request.url);

    const id = searchParams.get("id");
    const reason = String(
      searchParams.get("reason") || ""
    ).trim();

    if (!id) {
      return errorResponse("Transaction ID is required");
    }

    if (!reason) {
      return errorResponse("A correction reason is required");
    }

    if (reason.length > 500) {
      return errorResponse("Reason cannot exceed 500 characters");
    }

    const current = await OutletTransaction.findById(id);

    if (!current) {
      return errorResponse("Transaction not found", 404);
    }

    if (current.isVoided) {
      return errorResponse(
        "Transaction is already voided",
        409
      );
    }

    const voidBlock = systemLinkedVoidBlock(current);
    if (voidBlock) return errorResponse(voidBlock, 409);

    // Month-lock: band mahine ki entry void nahi hogi; correction
    // current khule mahine me karo.
    const lockError = await monthLockError(
      current.transactionDate || current.createdAt
    );
    if (lockError) return errorResponse(lockError, 409);

    current.isVoided = true;
    current.voidReason = reason;

    await current.save();

    return NextResponse.json({
      success: true,
      transaction: current,
    });
  } catch (error) {
    console.error("Expenses DELETE error:", error);

    return errorResponse(
      "Failed to void transaction",
      500
    );
  }
}
