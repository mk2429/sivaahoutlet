import mongoose from "mongoose";

// Har exchange ka permanent record (policy: sivaah.in/offline-policies).
// Cash buyback nahi hota. Modes:
// - seven_day: 7 din ke andar bina pehna item, full bill value credit
// - lifetime_exchange: purane pure silver ki value (credit grams x rate)
//   naye item ki poori keemat me se minus, bacha wallet rupees me
// - credit_only: purana item jama, credit grams wallet me carry forward
// Exchange reverse nahi hota, isliye cancelled status nahi hai.
const ExchangeEntrySchema = new mongoose.Schema(
  {
    entryNumber: { type: String, required: true, unique: true },
    mode: {
      type: String,
      enum: ["seven_day", "lifetime_exchange", "credit_only"],
      required: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },
    customerName: { type: String, default: "Walk-in Customer" },
    customerPhone: { type: String, default: "" },

    // Purana item — sirf Sivaah ka 925, original invoice zaroori
    oldItemSource: { type: String, enum: ["bill", "manual"], required: true },
    originalSaleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sale",
      default: null,
    },
    originalBillNumber: { type: String, default: "" },
    invoiceVerified: { type: Boolean, default: false },
    conditionConfirmed: { type: Boolean, default: false },
    oldProductId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
    oldPieceId: { type: mongoose.Schema.Types.ObjectId, default: null },
    oldItemName: { type: String, required: true },
    oldItemSku: { type: String, default: "" },
    oldWeight: { type: Number, required: true, min: 0 }, // actual returned weight (credit is based on this)
    billWeight: { type: Number, default: 0, min: 0 }, // bill par likha weight
    actualReturnedWeight: { type: Number, default: 0, min: 0 }, // weighed weight
    weightDifference: { type: Number, default: 0 }, // bill minus actual (damaged/missing part)
    weightDifferenceReason: { type: String, default: "", trim: true, maxlength: 500 },
    nonSilverWeight: { type: Number, default: 0, min: 0 },
    netSilverWeight: { type: Number, default: 0, min: 0 },
    oldPurity: { type: Number, default: 92.5, min: 0, max: 100 },
    creditGrams: { type: Number, default: 0, min: 0 },
    exchangeStockProductId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
    exchangeStockPieceId: { type: mongoose.Schema.Types.ObjectId, default: null },

    // Hisaab snapshot (us din ka rate)
    silverRate: { type: Number, required: true, min: 0 },
    creditValue: { type: Number, default: 0, min: 0 }, // creditGrams x rate
    sevenDayFullCredit: { type: Number, default: 0, min: 0 },
    walletGramsUsed: { type: Number, default: 0, min: 0 },
    walletGramsCredited: { type: Number, default: 0, min: 0 },
    walletRupeesCredited: { type: Number, default: 0, min: 0 },

    // Naya item (credit_only me khaali)
    newSaleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sale",
      default: null,
    },
    newBillNumber: { type: String, default: "" },
    newItemName: { type: String, default: "" },
    newItemWeight: { type: Number, default: 0, min: 0 },
    // Selling breakup ke making components (labour cost nahi)
    craftsmanship: { type: Number, default: 0, min: 0 },
    plating: { type: Number, default: 0, min: 0 },
    makingTotal: { type: Number, default: 0, min: 0 },
    balanceGrams: { type: Number, default: 0, min: 0 },
    balanceSilverValue: { type: Number, default: 0, min: 0 },
    // Paise-minus hisaab snapshot
    subtotal: { type: Number, default: 0, min: 0 },
    discountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Discount",
      default: null,
    },
    discountName: { type: String, default: "" },
    discountAmount: { type: Number, default: 0, min: 0 },
    walletRupeesUsed: { type: Number, default: 0, min: 0 },
    newItemPrice: { type: Number, default: 0, min: 0 },
    walletCreditValue: { type: Number, default: 0, min: 0 },
    surplusRupees: { type: Number, default: 0, min: 0 },
    payableExGst: { type: Number, default: 0, min: 0 },
    gstAmount: { type: Number, default: 0, min: 0 },
    payableByCustomer: { type: Number, default: 0, min: 0 },
    amountPaidByCustomer: { type: Number, default: 0, min: 0 },
    paymentMethod: {
      type: String,
      enum: ["Cash", "UPI", "Card", "Bank Transfer", "Other", "Split"],
      default: "Cash",
    },
    paymentSummary: {
      type: [
        {
          method: {
            type: String,
            enum: ["Cash", "UPI", "Card", "Bank Transfer", "Other"],
            required: true,
          },
          amount: { type: Number, required: true, min: 0 },
          _id: false,
        },
      ],
      default: [],
    },
    salespersonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Salesperson",
      default: null,
      index: true,
    },
    salespersonUniqueId: { type: String, default: "" },
    salespersonName: { type: String, default: "" },
    note: { type: String, default: "", trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

ExchangeEntrySchema.index({ createdAt: -1 });

export default mongoose.models.ExchangeEntry ||
  mongoose.model("ExchangeEntry", ExchangeEntrySchema);
