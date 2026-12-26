import mongoose from "mongoose";

const PaymentLineSchema = new mongoose.Schema(
  {
    method: {
      type: String,
      enum: ["Cash", "UPI", "Card", "Bank Transfer", "Other"],
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

// Har payment ki dated line: pehli payment bill ke din, due collection
// baad me apni date ke saath. Cash/bank usi mahine me ginata hai jis
// mahine paisa aaya — band mahina due collection se nahi badalta.
const PaymentHistorySchema = new mongoose.Schema(
  {
    method: {
      type: String,
      enum: ["Cash", "UPI", "Card", "Bank Transfer", "Other"],
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    date: { type: Date, required: true, default: Date.now },
    kind: {
      type: String,
      enum: ["initial", "due_collection"],
      default: "initial",
    },
    note: { type: String, default: "", trim: true, maxlength: 300 },
    recordedBy: { type: String, default: "", trim: true },
  },
  { _id: true }
);

const ReplacedItemSnapshotSchema = new mongoose.Schema(
  {
    originalSaleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sale",
      required: true,
    },
    originalBillNumber: { type: String, required: true },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    pieceId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    name: { type: String, required: true },
    sku: { type: String, default: "" },
    batchId: { type: String, default: "" },
    weight: { type: Number, required: true, min: 0 }, // actual returned weight
    billWeight: { type: Number, default: 0, min: 0 },
    actualReturnedWeight: { type: Number, default: 0, min: 0 },
    weightDifference: { type: Number, default: 0 },
    weightDifferenceReason: { type: String, default: "", trim: true, maxlength: 500 },
    creditAmount: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const SaleItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    pieceId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    name: { type: String, required: true },
    sku: { type: String, default: "" },
    category: { type: String, default: "" },
    batchId: { type: String, default: "" },
    hsnCode: { type: String, default: "7113" },

    weight: { type: Number, required: true, min: 0 },
    listPrice: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    finalPrice: { type: Number, required: true, min: 0 },

    // Existing cost information
    actualAcquisitionCost: { type: Number, default: null, min: 0 },
    calculatedSourceCost: { type: Number, default: null, min: 0 },
    replacementCostAtSale: { type: Number, default: null, min: 0 },

    // Permanent sale-time snapshots
    packagingCostAtSale: { type: Number, default: 0, min: 0 },
    costAtSale: { type: Number, default: null, min: 0 },
    profitAtSale: { type: Number, default: null },

    // Cumulative confirmed silver replacement adjustment
    silverReplacementAdjustment: {
      type: Number,
      default: 0,
    },

    // Original profit + cumulative silver adjustment
    actualProfitAfterReplenishment: {
      type: Number,
      default: null,
    },

    // Exchange tracking so replaced items are excluded from future 7-day search
    isReplaced: {
      type: Boolean,
      default: false,
    },
    replacedAt: {
      type: Date,
      default: null,
    },
    replacedInSaleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sale",
      default: null,
    },
    replacedInBillNumber: {
      type: String,
      default: "",
    },
  },
  { _id: false }
);

const SaleSchema = new mongoose.Schema(
  {
    billNumber: {
      type: String,
      required: true,
      unique: true,
    },

    silverRateAtSale: {
      type: Number,
      required: true,
      min: 0,
    },

    // Bill kis type ka hai. Wholesale bill replace/exchange me nahi
    // aayega. Purane bills me ye field nahi hai — woh retail mane
    // jate hain (wholesale purane bill customer naam se pehchane jate
    // hain jahan zaroori hai).
    saleType: {
      type: String,
      enum: ["retail", "wholesale", "exchange"],
      default: "retail",
    },

    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },

    customerSnapshot: {
      name: { type: String, default: "Walk-in Customer" },
      whatsappNumber: { type: String, default: "" },
      address: { type: String, default: "" },
      gstin: { type: String, default: "" },
    },

    items: {
      type: [SaleItemSchema],
      required: true,
    },

    replacedItems: {
      type: [ReplacedItemSnapshotSchema],
      default: [],
    },
    replacementCredit: {
      type: Number,
      default: 0,
      min: 0,
    },
    walletUsed: {
      type: Number,
      default: 0,
      min: 0,
    },
    walletCredited: {
      type: Number,
      default: 0,
      min: 0,
    },

    discount: {
      discountId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Discount",
        default: null,
      },
      name: { type: String, default: "" },
      type: { type: String, default: "" },
      value: { type: Number, default: 0 },
    },

    grossAmount: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    netAmount: { type: Number, required: true, min: 0 },

    // Bill-level totals: derived from individual pieces
    totalCostAtSale: { type: Number, default: 0, min: 0 },
    // "ex_gst": profitAtSale snapshots GST ke bina hain (naye bills).
    // "legacy": purane bills, profit me GST shamil tha — lib/profit.js
    // padhte waqt GST ghata deta hai, data badla nahi jata.
    profitBasis: { type: String, enum: ["legacy", "ex_gst", "no_gst"], default: "legacy" },
    returnedProfitReversed: { type: Number, default: 0 },
    profitAtSale: { type: Number, default: 0 },

    silverReplacementAdjustment: {
      type: Number,
      default: 0,
    },

    actualProfitAfterReplenishment: {
      type: Number,
      default: 0,
    },

    taxSnapshot: {
      rate: { type: Number, default: 3 },
      taxableValue: { type: Number, default: 0 },
      cgst: { type: Number, default: 0 },
      sgst: { type: Number, default: 0 },
      igst: { type: Number, default: 0 },
      totalTax: { type: Number, default: 0 },
      inclusive: { type: Boolean, default: true },
      placeOfSupplyStateCode: { type: String, default: "09" },
    },

    amountPaid: { type: Number, default: 0, min: 0 },
    balance: { type: Number, default: 0, min: 0 },

    paymentMethod: {
      type: String,
      enum: ["Cash", "UPI", "Card", "Bank Transfer", "Other", "Split"],
      default: "Cash",
    },

    paymentSummary: {
      type: [PaymentLineSchema],
      default: [],
    },

    paymentHistory: {
      type: [PaymentHistorySchema],
      default: [],
    },

    // Exchange ka snapshot (bill par breakup dikhane ke liye).
    // Poora record ExchangeEntry me hai.
    exchangeDetails: {
      entryNumber: { type: String, default: "" },
      mode: { type: String, default: "" },
      oldItemName: { type: String, default: "" },
      oldWeight: { type: Number, default: 0 }, // actual returned weight
      billWeight: { type: Number, default: 0 },
      actualReturnedWeight: { type: Number, default: 0 },
      weightDifference: { type: Number, default: 0 },
      weightDifferenceReason: { type: String, default: "" },
      nonSilverWeight: { type: Number, default: 0 },
      oldPurity: { type: Number, default: 92.5 },
      creditGrams: { type: Number, default: 0 },
      walletGramsUsed: { type: Number, default: 0 },
      walletGramsCredited: { type: Number, default: 0 },
      silverRate: { type: Number, default: 0 },
      craftsmanship: { type: Number, default: 0 },
      plating: { type: Number, default: 0 },
      makingTotal: { type: Number, default: 0 },
      balanceGrams: { type: Number, default: 0 },
      balanceSilverValue: { type: Number, default: 0 },
      // Paise-minus hisaab (25 Dec 2026 se): naya price − purana silver value
      subtotal: { type: Number, default: 0 },
      discountAmount: { type: Number, default: 0 },
      newItemPrice: { type: Number, default: 0 },
      creditValue: { type: Number, default: 0 },
      walletCreditValue: { type: Number, default: 0 },
      walletRupeesUsed: { type: Number, default: 0 },
      surplusRupees: { type: Number, default: 0 },
    },

    refundAmount: { type: Number, default: 0, min: 0 },
    refundedAt: { type: Date, default: null },

    salespersonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Salesperson",
      default: null,
      index: true,
    },
    salespersonUniqueId: { type: String, default: "" },
    salespersonName: { type: String, default: "" },

    cancellationReason: { type: String, trim: true, maxlength: 500, default: "" },
    cancelledAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["completed", "cancelled"],
      default: "completed",
    },
  },
  { timestamps: true }
);

export default mongoose.models.Sale ||
  mongoose.model("Sale", SaleSchema);