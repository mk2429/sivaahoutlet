import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import { hasOutletAccess } from "@/lib/outlet-auth";
import { monthLockError } from "@/lib/month-lock";
import { calculatePiecePricing, decodeBatchId, PACKAGING_COST } from "@/lib/pricing";
import {
  calculateCreditGrams,
  calculateLifetimeExchange,
  isWithinSevenDays,
  round2,
  round3,
} from "@/lib/exchange";
import Product from "@/app/models/Product";
import Customer from "@/app/models/Customer";
import Sale from "@/app/models/Sale";
import InvoiceCounter from "@/app/models/InvoiceCounter";
import JewelleryLedger from "@/app/models/JewelleryLedger";
import ExchangeEntry from "@/app/models/ExchangeEntry";
import Discount from "@/app/models/Discount";
import { discountSkuMatches, isDiscountExpired } from "@/lib/discount";
import { resolveSalesperson } from "@/lib/salesperson";

// Salesperson sale dashboard (/sale) se chalta hai, outlet PIN auth ke saath.
// Admin me sirf history hai (/admin/exchange), action wahan nahi hota.
// Exchange policy (sivaah.in/offline-policies):
// - Cash buyback NAHI, deduction % NAHI.
// - Credit grams = pure silver (925 par 92.5%), stones/non-silver minus.
// - Mayank ka niyam: paise minus. Purane silver ki value
//   (credit grams x aaj ka system rate) naye item ki poori keemat
//   (GST sahit) me se minus. Customer wahi bacha paisa deta hai.
// - Bacha paisa wallet rupees me carry forward, cash/transfer nahi.
// - Rate ek hi hai: system rate GST-sahit hai (₹152/g photo me).
//   Selling breakup me silver GST-bina dikhta hai (152/1.03=147.57,
//   4.5g=₹664) — rate alag nahi, sirf GST alag nikala hai.
// - Sirf Sivaah ka 925, original invoice zaroori, reasonable condition,
//   discount + split payment chalega (Mayank 25 Dec), exchange reverse nahi hota.

function error(message, status = 400) {
  return NextResponse.json({ success: false, error: message }, { status });
}

async function getSilverRate() {
  const doc = await mongoose.connection.db
    .collection("silverrates")
    .findOne({ metal: "silver" });
  return Number(doc?.ratePerGram) || 0;
}

async function generateBillNumber(session) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const startYear = month >= 4 ? year : year - 1;
  const financialYear = `${startYear}-${String(startYear + 1).slice(-2)}`;
  const counter = await InvoiceCounter.findOneAndUpdate(
    { financialYear },
    { $inc: { lastNumber: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true, session }
  );
  return `SV/${financialYear}/${String(counter.lastNumber).padStart(6, "0")}`;
}

async function generateEntryNumber(session) {
  const counter = await mongoose.connection.db
    .collection("exchangecounters")
    .findOneAndUpdate(
      { _id: "exchange" },
      { $inc: { lastNumber: 1 } },
      { upsert: true, returnDocument: "after", session }
    );
  const n = counter?.lastNumber || counter?.value?.lastNumber || 1;
  return `EXC-${String(n).padStart(6, "0")}`;
}

export async function GET(request) {
  if (!(await hasOutletAccess()))
    return error("Outlet PIN required. Enter it at /outlet-access.", 401);
  try {
    await connectDB();
    const q = (new URL(request.url).searchParams.get("q") || "").trim();
    const silverRate = await getSilverRate();

    // Purana bill kitna bhi purana ho — lifetime exchange ke liye search.
    // Response me cost/profit bilkul nahi hai.
    let oldItems = [];
    if (q.length >= 2) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const sales = await Sale.find({
        status: "completed",
        saleType: { $ne: "wholesale" },
        "customerSnapshot.name": { $not: /^\s*wholesale\s*$/i },
        $or: [
          { billNumber: regex },
          { "customerSnapshot.name": regex },
          { "customerSnapshot.whatsappNumber": regex },
          { "items.sku": regex },
          { "items.name": regex },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();
      for (const sale of sales) {
        for (const item of sale.items || []) {
          if (item.isReplaced) continue;
          oldItems.push({
            saleId: String(sale._id),
            billNumber: sale.billNumber,
            saleDate: sale.createdAt,
            withinSevenDays: isWithinSevenDays(sale.createdAt),
            customerId: sale.customerId ? String(sale.customerId) : null,
            customerName: sale.customerSnapshot?.name || "Walk-in Customer",
            customerPhone: sale.customerSnapshot?.whatsappNumber || "",
            productId: String(item.productId),
            pieceId: String(item.pieceId),
            name: item.name,
            sku: item.sku || "",
            weight: Number(item.weight || 0),
          });
        }
      }
    }

    return NextResponse.json({ success: true, silverRate, oldItems });
  } catch (e) {
    console.error("Exchange GET error:", e);
    return error(e.message || "Could not load exchange data.", 500);
  }
}

export async function POST(request) {
  if (!(await hasOutletAccess()))
    return error("Outlet PIN required. Enter it at /outlet-access.", 401);
  let session;
  try {
    const body = await request.json();
    const mode = body.mode;
    if (!["seven_day", "lifetime_exchange"].includes(mode)) {
      return error("Select a mode: 7-day replace or old silver exchange.");
    }
    const allowedMethods = ["Cash", "UPI", "Card", "Bank Transfer", "Other"];
    let paymentMethod = [...allowedMethods, "Split"].includes(body.paymentMethod)
      ? body.paymentMethod
      : "Cash";
    if (!body.salespersonId && !String(body.salespersonName || "").trim()) {
      return error("Please select a salesperson.");
    }
    if (body.conditionConfirmed !== true) {
      return error("Please confirm that the item is Sivaah 925 silver and in reasonable condition.");
    }

    await connectDB();
    const salesperson = await resolveSalesperson({
      salespersonId: body.salespersonId,
      salespersonName: body.salespersonName,
    });
    if (!salesperson) {
      return error("Please select a valid salesperson.");
    }
    const lockError = await monthLockError(new Date());
    if (lockError) return error(lockError, 409);
    const silverRate = await getSilverRate();
    if (!silverRate || silverRate <= 0) {
      return error("Set today's silver rate first (Admin → Silver Rate).");
    }

    // ---- Purana item ----
    let oldSale = null;
    let oldItem = null;
    let oldName = "";
    let oldSku = "";
    let oldWeight = 0; // actual returned weight (credit is based on this)
    let billWeight = 0; // bill par likha weight
    let actualReturnedWeight = 0;
    let weightDifference = 0;
    let weightDifferenceReason = "";
    let fullCredit = 0;
    // Purana item sirf bike hue maal me se aayega (sold piece select),
    // manual entry nahi hai.
    const oldSource = "bill";
    if (body.oldSource === "manual") {
      return error("Manual entry is not available — select the old item from the sold-pieces list.");
    }
    const nonSilverWeight = Math.max(0, Number(body.nonSilverWeight) || 0);
    // Sirf 925 lete/bechte hain — purity fixed 92.5, koi input nahi.
    const oldPurity = 92.5;

    if (oldSource === "bill") {
      if (
        !mongoose.Types.ObjectId.isValid(body.saleId) ||
        !mongoose.Types.ObjectId.isValid(body.pieceId)
      ) {
        return error("Select the old bill/item.");
      }
      oldSale = await Sale.findById(body.saleId);
      if (!oldSale || oldSale.status !== "completed") {
        return error("Old bill not found or cancelled.");
      }
      if (
        oldSale.saleType === "wholesale" ||
        /^\s*wholesale\s*$/i.test(oldSale.customerSnapshot?.name || "")
      ) {
        return error("Replace/exchange is not available on wholesale bills.");
      }
      oldItem = (oldSale.items || []).find(
        (it) => String(it.pieceId) === String(body.pieceId)
      );
      if (!oldItem) return error("This item is not on that bill.");
      if (oldItem.isReplaced) {
        return error("This item has already been exchanged.");
      }
      // Piece asal me abhi sold hona chahiye — returned/exchanged piece
      // dobara wapis nahi hoga.
      const oldProduct = await Product.findById(oldItem.productId)
        .select("pieces._id pieces.status")
        .lean();
      const oldPiece = (oldProduct?.pieces || []).find(
        (piece) => String(piece._id) === String(oldItem.pieceId)
      );
      if (!oldPiece || oldPiece.status !== "sold") {
        return error("This piece has already been returned/exchanged and cannot be exchanged again.");
      }
      oldName = oldItem.name;
      oldSku = oldItem.sku || "";
      billWeight = round3(Number(oldItem.weight || 0));
      // Toota hua / hissa gayab item: salesperson tola hua asal weight
      // daal sakta hai. Item phir bhi bike hue maal se hi chuna jata hai.
      const rawActual = body.actualReturnedWeight;
      actualReturnedWeight =
        rawActual === undefined || rawActual === null || rawActual === ""
          ? billWeight
          : round3(Number(rawActual));
      weightDifferenceReason = String(body.weightDifferenceReason || "")
        .trim()
        .slice(0, 500);
      if (!Number.isFinite(actualReturnedWeight) || actualReturnedWeight <= 0) {
        return error("Enter a valid weighed weight for the returned item (greater than 0).");
      }
      if (actualReturnedWeight > billWeight + 0.001) {
        return error(
          `Weighed weight (${actualReturnedWeight.toFixed(3)}g) exceeds bill weight (${billWeight.toFixed(3)}g) — exchange cannot proceed. Reweigh the item; if it is still higher, contact the administrator.`
        );
      }
      weightDifference = round3(billWeight - actualReturnedWeight);
      if (weightDifference > 0.001 && !weightDifferenceReason) {
        return error(
          "Weight is below the bill weight — enter a reason (for example, broken, missing part, or missing lock). Exchange cannot proceed without a reason."
        );
      }
      if (mode === "seven_day" && weightDifference > 0.001) {
        return error(
          "The item is damaged or underweight, so 7-day full exchange does not apply. Use the Old Silver Exchange tab, where credit is based on the weighed weight."
        );
      }
      oldWeight = actualReturnedWeight;
      const itemsSum = (oldSale.items || []).reduce(
        (s, it) => s + Number(it.finalPrice || 0),
        0
      );
      fullCredit = Math.round(Number(oldItem.finalPrice || 0));
      if (itemsSum > 0 && Math.abs(itemsSum - Number(oldSale.netAmount || 0)) >= 1) {
        fullCredit = Math.round(
          (Number(oldItem.finalPrice || 0) / itemsSum) *
            Number(oldSale.netAmount || 0)
        );
      }
      if (mode === "seven_day") {
        if (!isWithinSevenDays(oldSale.createdAt)) {
          return error(
            `Bill ${oldSale.billNumber} is more than 7 days old — use lifetime exchange.`
          );
        }
        if (body.unusedConfirmed !== true) {
          return error("For 7-day exchange, confirm that the item is unworn.");
        }
      }
    }
    if (!Number.isFinite(oldWeight) || oldWeight <= 0) {
      return error("Old item weight is invalid.");
    }
    if (nonSilverWeight >= oldWeight) {
      return error("Stone/non-silver weight must be less than the weighed weight.");
    }

    const { netSilverWeight, creditGrams } = calculateCreditGrams({
      weight: oldWeight,
      nonSilverWeight,
    });
    const creditValue = round2(creditGrams * silverRate);

    // ---- Customer ----
    // Exchange hamesha purane bill wale customer par hi hoga — credit/
    // wallet kisi aur ke naam nahi jayega. Purana bill walk-in tha
    // (customerId nahi) toh wallet ke liye customer chuna ja sakta hai.
    if (
      oldSale?.customerId &&
      body.customerId &&
      String(body.customerId) !== String(oldSale.customerId)
    ) {
      return error(
        `This bill belongs to ${oldSale.customerSnapshot?.name || "another customer"} — exchange must be for the same customer. Change the customer and try again.`
      );
    }
    let customer = null;
    const customerId = oldSale?.customerId || body.customerId || null;
    if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
      customer = await Customer.findById(customerId);
    }
    const customerName =
      customer?.name ||
      String(body.customerName || "").trim() ||
      oldSale?.customerSnapshot?.name ||
      "Walk-in Customer";
    const customerPhone =
      customer?.whatsappNumber ||
      String(body.customerPhone || "").trim() ||
      oldSale?.customerSnapshot?.whatsappNumber ||
      "";

    // Wallet grams istemal (pehle ka bacha credit)
    let walletGramsUsed = 0;
    if (body.useWalletGrams === true && customer && mode === "lifetime_exchange") {
      walletGramsUsed = round3(Number(customer.exchangeCreditGrams) || 0);
    }

    // ---- Naya item ----
    let newPieceInfo = null;
    let calc = null;
    let payable = 0;
    let walletGramsCredited = 0;
    let walletRupeesCredited = 0;
    let discount = null;
    let discountAmount = 0;
    let walletRupeesUsed = 0;
    {
      const { productId, pieceId } = body.newPiece || {};
      if (
        !mongoose.Types.ObjectId.isValid(productId) ||
        !mongoose.Types.ObjectId.isValid(pieceId)
      ) {
        return error("Select a new item from stock.");
      }
      const product = await Product.findById(productId);
      const piece = product?.pieces?.id(pieceId);
      if (!product || !piece || piece.status !== "inStock") {
        return error("The new item is not in stock. Refresh the page.", 409);
      }
      const batch = decodeBatchId(piece.batchId);
      if (!batch) return error(`${product.name}: invalid batch ID.`);
      const pricing = calculatePiecePricing({
        weight: piece.weight,
        batch,
        currentSilverRate: silverRate,
      });
      if (pricing.sp == null) return error("Could not calculate the new item price.");
      // Naye item ki poori selling price (GST sahit) — purana silver
      // isi me se paise me minus hoga. Batch labour cost andar ka
      // hisaab hai, salesperson ko nahi dikhta.
      newPieceInfo = {
        product,
        piece,
        batch,
        weight: Number(piece.weight),
        listPrice: pricing.sp,
        finalPrice: pricing.spAfterDiscount ?? pricing.sp,
        costAtSale: pricing.cpToday,
        actualAcquisitionCost: piece.actualAcquisitionCost ?? null,
        calculatedSourceCost: piece.calculatedSourceCost ?? pricing.cpSource,
      };

      if (mode === "lifetime_exchange") {
        // Discount: normal sale / 7-Day jaisi hi eligibility aur 15% cap.
        if (body.discountId) {
          if (!mongoose.Types.ObjectId.isValid(body.discountId)) {
            return error("Invalid discount.");
          }
          discount = await Discount.findById(body.discountId).lean();
          if (!discount || !discount.active) {
            return error("This discount is not active.");
          }
          const now = new Date();
          if (discount.startDate && new Date(discount.startDate) > now) {
            return error("This discount has not started yet.");
          }
          if (isDiscountExpired(discount, now)) {
            return error("This discount has expired.");
          }
          if (newPieceInfo.listPrice < Number(discount.minBillAmount || 0)) {
            return error(`Minimum bill amount is ₹${discount.minBillAmount}.`);
          }
          if (newPieceInfo.weight < Number(discount.minWeightGrams || 0)) {
            return error(`Minimum weight is ${discount.minWeightGrams}g.`);
          }
          const qualifies =
            discount.applicability === "category"
              ? (discount.categories || []).includes(newPieceInfo.product.category)
              : discount.applicability === "sku"
              ? discountSkuMatches(discount.skus, newPieceInfo.product.sku)
              : true;
          if (!qualifies) {
            return error("This item does not qualify for this discount.");
          }
          const raw =
            discount.type === "percentage"
              ? (newPieceInfo.listPrice * Number(discount.value || 0)) / 100
              : Number(discount.value || 0);
          discountAmount = round2(
            Math.min(raw, newPieceInfo.listPrice * 0.15)
          );
        }
        // Order: Subtotal - Discount - Old Item Value - Wallet = Payable
        calc = calculateLifetimeExchange({
          creditGrams,
          walletGramsUsed,
          newItemPrice: newPieceInfo.listPrice,
          discountAmount,
          silverRate,
        });
        walletRupeesCredited = Math.round(calc.surplusRupees);
        if (body.useWallet === true && calc.payableByCustomer > 0) {
          if (!customer) return error("Select a customer to use wallet.");
          walletRupeesUsed = Math.min(
            Math.max(0, Math.round(Number(customer.walletBalance || 0))),
            Math.round(calc.payableByCustomer)
          );
        }
        payable = Math.max(
          0,
          Math.round(calc.payableByCustomer) - walletRupeesUsed
        );
        if (walletRupeesCredited > 0 && !customer) {
          return error("Surplus will be credited to the wallet — select a customer.");
        }
      } else {
        // seven_day: full bill value credit, surplus wallet rupees me
        payable = Math.max(0, Math.round(newPieceInfo.finalPrice - fullCredit));
        walletRupeesCredited = Math.max(
          0,
          Math.round(fullCredit - newPieceInfo.finalPrice)
        );
        if (walletRupeesCredited > 0 && !customer) {
          return error("Surplus credit will be added to the wallet — select a customer.");
        }
      }
    }

    const amountPaid =
      body.amountPaid === undefined || body.amountPaid === ""
        ? payable
        : Number(body.amountPaid);
    if (
      !Number.isFinite(amountPaid) ||
      amountPaid < 0 ||
      amountPaid > payable ||
      !Number.isInteger(amountPaid)
    ) {
      return error(`Amount received must be a whole rupee between ₹0 and ₹${payable}.`);
    }
    // Split payment: normal sale jaisa hi paymentSummary.
    const paymentSummary = Array.isArray(body.paymentSummary)
      ? body.paymentSummary
          .map((line) => ({
            method: line?.method,
            amount: Math.round(Number(line?.amount || 0)),
          }))
          .filter((line) => line.amount > 0)
      : [];
    const paymentTotal = paymentSummary.reduce(
      (sum, line) => sum + line.amount,
      0
    );
    if (
      paymentSummary.some(
        (line) =>
          !allowedMethods.includes(line.method) ||
          !Number.isFinite(line.amount) ||
          line.amount < 0
      ) ||
      (paymentSummary.length > 0 && paymentTotal !== amountPaid)
    ) {
      return error("Payment breakdown must equal the amount received.");
    }
    if (!paymentSummary.length && amountPaid > 0) {
      paymentSummary.push({
        method: allowedMethods.includes(paymentMethod) ? paymentMethod : "Cash",
        amount: amountPaid,
      });
    }
    const distinctMethods = [...new Set(paymentSummary.map((l) => l.method))];
    paymentMethod =
      distinctMethods.length > 1
        ? "Split"
        : distinctMethods[0] || paymentMethod;

    const gstRate = Number(process.env.GST_RATE || 3);
    session = await mongoose.startSession();
    let savedEntry = null;
    let savedSale = null;

    await session.withTransaction(async () => {
      const entryNumber = await generateEntryNumber(session);
      const now = new Date();

      // A. Purana piece exchange stock me (returned — naya keh kar nahi bikega)
      let exchangeStockProductId = null;
      let exchangeStockPieceId = null;
      if (oldSource === "bill") {
        const upd = await Product.updateOne(
          {
            _id: oldItem.productId,
            pieces: { $elemMatch: { _id: oldItem.pieceId, status: "sold" } },
          },
          { $set: { "pieces.$.status": "returned" } },
          { session }
        );
        if (upd.modifiedCount !== 1) {
          throw new Error("The old piece is not shown as sold in stock — check inventory first.");
        }
        exchangeStockProductId = oldItem.productId;
        exchangeStockPieceId = oldItem.pieceId;
        const p = await Product.findById(oldItem.productId).session(session);
        if (p) {
          p.stockQuantity = p.pieces.filter((x) => x.status === "inStock").length;
          await p.save({ session });
        }
        const oldSaleDoc = await Sale.findById(oldSale._id).session(session);
        const target = oldSaleDoc.items.find(
          (it) => String(it.pieceId) === String(oldItem.pieceId)
        );
        if (!target || target.isReplaced) {
          throw new Error("This item has already been exchanged.");
        }
        target.isReplaced = true;
        target.replacedAt = now;
        target.replacedInBillNumber = entryNumber;
        await oldSaleDoc.save({ session });
      }

      // B. Customer wallet: purane gram credit debit, bacha paisa wallet rupees me
      if (customer && (walletGramsUsed > 0 || walletGramsCredited > 0 || walletRupeesCredited > 0 || walletRupeesUsed > 0)) {
        const custDoc = await Customer.findById(customer._id).session(session);
        let gramsBalance = round3(Number(custDoc.exchangeCreditGrams) || 0);
        if (walletGramsUsed > 0) {
          if (gramsBalance < walletGramsUsed) {
            throw new Error("The customer wallet does not have enough credit grams.");
          }
          gramsBalance = round3(gramsBalance - walletGramsUsed);
          custDoc.exchangeCreditTransactions.push({
            type: "debit",
            grams: walletGramsUsed,
            balanceAfter: gramsBalance,
            reason: `Exchange ${entryNumber} me istemal`,
            entryNumber,
          });
        }
        if (walletGramsCredited > 0) {
          gramsBalance = round3(gramsBalance + walletGramsCredited);
          custDoc.exchangeCreditTransactions.push({
            type: "credit",
            grams: walletGramsCredited,
            balanceAfter: gramsBalance,
            reason: `Exchange ${entryNumber} ka bacha credit`,
            entryNumber,
          });
        }
        custDoc.exchangeCreditGrams = gramsBalance;
        if (walletRupeesUsed > 0) {
          const bal = Math.round(Number(custDoc.walletBalance || 0));
          if (bal < walletRupeesUsed) {
            throw new Error("Insufficient customer wallet balance.");
          }
          custDoc.walletBalance = bal - walletRupeesUsed;
          custDoc.walletTransactions.push({
            type: "debit",
            amount: walletRupeesUsed,
            balanceAfter: custDoc.walletBalance,
            reason: `Redeemed on exchange ${entryNumber}`,
            billNumber: entryNumber,
          });
        }
        if (walletRupeesCredited > 0) {
          const bal =
            Math.round(Number(custDoc.walletBalance || 0)) + walletRupeesCredited;
          custDoc.walletBalance = bal;
          custDoc.walletTransactions.push({
            type: "credit",
            amount: walletRupeesCredited,
            balanceAfter: bal,
            reason: `Exchange surplus ${entryNumber} (bacha paisa wallet rupees me)`,
            billNumber: entryNumber,
          });
        }
        await custDoc.save({ session });
      }

      // C. Naya item: Sale bill poori keemat (GST sahit) ka banta hai,
      // purana silver replacementCredit me minus dikhta hai — bilkul
      // normal replace bill jaisa. Cash sirf amountPaid ginata hai,
      // baaki due balance me. Profit andar ka hisaab: sales GST-bina
      // − replacement cost (aaj ke rate par silver + labour + packaging).
      // Purana silver creditValue par inventory me in hota hai (neeche D).
      // Seven-day: full credit minus, purana profit reverse.
      if (newPieceInfo) {
        const upd = await Product.updateOne(
          {
            _id: newPieceInfo.product._id,
            pieces: {
              $elemMatch: { _id: newPieceInfo.piece._id, status: "inStock" },
            },
          },
          { $set: { "pieces.$.status": "sold" } },
          { session }
        );
        if (upd.modifiedCount !== 1) {
          throw new Error("The new item has just been sold — refresh the page.");
        }
        const p = await Product.findById(newPieceInfo.product._id).session(session);
        if (p) {
          p.stockQuantity = p.pieces.filter((x) => x.status === "inStock").length;
          await p.save({ session });
        }

        let netAmount, taxableValue, totalTax, profitAtSale, itemCostForReport;
        let returnedProfitReversed = 0;
        if (mode === "lifetime_exchange") {
          netAmount = Math.round(calc.newItemPrice);
          taxableValue = round2(netAmount / (1 + gstRate / 100));
          totalTax = round2(netAmount - taxableValue);
          itemCostForReport = newPieceInfo.costAtSale;
          profitAtSale = round2(taxableValue - itemCostForReport);
        } else {
          netAmount = Math.round(newPieceInfo.finalPrice);
          taxableValue = round2(netAmount / (1 + gstRate / 100));
          totalTax = round2(netAmount - taxableValue);
          itemCostForReport = newPieceInfo.costAtSale;
          const oldCost = Number(
            oldItem?.costAtSale ?? oldItem?.replacementCostAtSale ?? 0
          );
          returnedProfitReversed =
            oldSale?.profitBasis === "ex_gst" && oldItem?.profitAtSale != null
              ? Number(oldItem.profitAtSale)
              : round2(fullCredit / (1 + gstRate / 100) - oldCost);
          profitAtSale = round2(
            taxableValue - itemCostForReport - returnedProfitReversed
          );
        }

        const billNumber = await generateBillNumber(session);
        const [sale] = await Sale.create(
          [
            {
              billNumber,
              saleType: "exchange",
              silverRateAtSale: silverRate,
              customerId: customer?._id || null,
              customerSnapshot: {
                name: customerName,
                whatsappNumber: customerPhone,
                address: "",
                gstin: "",
              },
              items: [
                {
                  productId: newPieceInfo.product._id,
                  pieceId: newPieceInfo.piece._id,
                  name: newPieceInfo.product.name,
                  sku: newPieceInfo.product.sku || "",
                  category: newPieceInfo.product.category || "",
                  batchId: newPieceInfo.piece.batchId,
                  hsnCode: "7113",
                  weight: newPieceInfo.weight,
                  listPrice: newPieceInfo.listPrice,
                  discountAmount:
                    mode === "lifetime_exchange"
                      ? discountAmount
                      : round2(newPieceInfo.listPrice - newPieceInfo.finalPrice),
                  finalPrice:
                    mode === "lifetime_exchange"
                      ? calc.newItemPrice
                      : newPieceInfo.finalPrice,
                  actualAcquisitionCost: newPieceInfo.actualAcquisitionCost,
                  calculatedSourceCost: newPieceInfo.calculatedSourceCost,
                  replacementCostAtSale: itemCostForReport,
                  packagingCostAtSale: PACKAGING_COST,
                  costAtSale: itemCostForReport,
                  profitAtSale: round2(taxableValue - itemCostForReport),
                },
              ],
              replacedItems: [
                {
                  originalSaleId: oldSale._id,
                  originalBillNumber: oldSale.billNumber,
                  productId: oldItem.productId,
                  pieceId: oldItem.pieceId,
                  name: oldName,
                  sku: oldSku,
                  batchId: oldItem.batchId || "",
                  weight: oldWeight,
                  billWeight,
                  actualReturnedWeight,
                  weightDifference,
                  weightDifferenceReason,
                  creditAmount:
                    mode === "seven_day" ? fullCredit : Math.round(creditValue),
                },
              ],
              replacementCredit:
                mode === "seven_day" ? fullCredit : Math.round(creditValue),
              walletUsed:
                mode === "lifetime_exchange"
                  ? Math.round(calc.walletCreditValue) + walletRupeesUsed
                  : 0,
              walletCredited: walletRupeesCredited,
              discount: discount
                ? {
                    discountId: discount._id,
                    name: discount.name || "",
                    type: discount.type || "",
                    value: Number(discount.value || 0),
                  }
                : undefined,
              grossAmount: newPieceInfo.listPrice,
              discountAmount:
                mode === "lifetime_exchange"
                  ? discountAmount
                  : round2(newPieceInfo.listPrice - newPieceInfo.finalPrice),
              netAmount,
              totalCostAtSale: itemCostForReport,
              profitBasis: "ex_gst",
              returnedProfitReversed,
              profitAtSale,
              taxSnapshot: {
                rate: gstRate,
                taxableValue,
                cgst: round2(totalTax / 2),
                sgst: round2(totalTax - round2(totalTax / 2)),
                igst: 0,
                totalTax,
                inclusive: true,
                placeOfSupplyStateCode: "09",
              },
              amountPaid,
              balance: round2(payable - amountPaid),
              paymentMethod,
              paymentSummary,
              paymentHistory: paymentSummary.map((line) => ({
                method: line.method,
                amount: line.amount,
                date: now,
                kind: "initial",
                note: `Exchange ${entryNumber}`,
              })),
              ...salesperson,
              exchangeDetails: {
                entryNumber,
                mode,
                oldItemName: oldName,
                oldWeight,
                billWeight,
                actualReturnedWeight,
                weightDifference,
                weightDifferenceReason,
                nonSilverWeight,
                oldPurity,
                creditGrams,
                walletGramsUsed,
                walletGramsCredited,
                silverRate,
                subtotal: calc?.subtotal || 0,
                discountAmount: mode === "lifetime_exchange" ? discountAmount : 0,
                newItemPrice: calc?.newItemPrice || 0,
                creditValue: mode === "lifetime_exchange" ? creditValue : 0,
                walletCreditValue: calc?.walletCreditValue || 0,
                walletRupeesUsed,
                surplusRupees: calc?.surplusRupees || 0,
              },
              status: "completed",
            },
          ],
          { session }
        );
        savedSale = sale;

        await JewelleryLedger.create(
          [
            {
              entryDate: now,
              movementType: "sale",
              direction: "out",
              productId: newPieceInfo.product._id,
              pieceId: newPieceInfo.piece._id,
              saleId: sale._id,
              billNumber,
              sku: newPieceInfo.product.sku || "",
              productName: newPieceInfo.product.name,
              batchId: newPieceInfo.piece.batchId,
              weight: newPieceInfo.weight,
              sourceSilverRate: silverRate,
              labourPerGram: newPieceInfo.batch.labourPerGram,
              actualAcquisitionCost: newPieceInfo.actualAcquisitionCost,
              calculatedSourceCost: newPieceInfo.calculatedSourceCost,
              reason: `Exchange sale ${entryNumber}`,
              reference: billNumber,
            },
          ],
          { session }
        );
      }

      // D. Purana silver ledger me in
      await JewelleryLedger.create(
        [
          {
            entryDate: now,
            movementType: "customer_return",
            direction: "in",
            productId: exchangeStockProductId,
            pieceId: exchangeStockPieceId,
            saleId: savedSale?._id || null,
            billNumber: savedSale?.billNumber || entryNumber,
            sku: oldSku,
            productName: oldName,
            weight: oldWeight,
            sourceSilverRate: silverRate,
            labourPerGram: 0,
            actualAcquisitionCost: creditValue,
            calculatedSourceCost: creditValue,
            reason: `Exchange old silver in ${entryNumber} (bill ${billWeight}g, weighed ${actualReturnedWeight}g${weightDifference > 0.001 ? `, less ${weightDifference}g: ${weightDifferenceReason}` : ""}, credit ${creditGrams}g pure)`,
            reference: entryNumber,
          },
        ],
        { session }
      );

      // E. Exchange record
      const [entry] = await ExchangeEntry.create(
        [
          {
            entryNumber,
            mode,
            customerId: customer?._id || null,
            customerName,
            customerPhone,
            oldItemSource: oldSource,
            originalSaleId: oldSale?._id || null,
            originalBillNumber: oldSale?.billNumber || "",
            invoiceVerified: true,
            conditionConfirmed: true,
            oldProductId: oldItem?.productId || null,
            oldPieceId: oldItem?.pieceId || null,
            oldItemName: oldName,
            oldItemSku: oldSku,
            oldWeight,
            billWeight,
            actualReturnedWeight,
            weightDifference,
            weightDifferenceReason,
            nonSilverWeight,
            netSilverWeight,
            oldPurity,
            creditGrams,
            exchangeStockProductId,
            exchangeStockPieceId,
            silverRate,
            creditValue,
            sevenDayFullCredit: mode === "seven_day" ? fullCredit : 0,
            walletGramsUsed,
            walletGramsCredited,
            walletRupeesCredited,
            newSaleId: savedSale?._id || null,
            newBillNumber: savedSale?.billNumber || "",
            newItemName: newPieceInfo?.product?.name || "",
            newItemWeight: newPieceInfo?.weight || 0,
            subtotal: calc?.subtotal || 0,
            discountId: discount?._id || null,
            discountName: discount?.name || "",
            discountAmount: mode === "lifetime_exchange" ? discountAmount : 0,
            walletRupeesUsed,
            newItemPrice: calc?.newItemPrice || 0,
            walletCreditValue: calc?.walletCreditValue || 0,
            surplusRupees: calc?.surplusRupees || 0,
            payableExGst:
              mode === "lifetime_exchange"
                ? round2(calc.newItemPrice / (1 + gstRate / 100))
                : 0,
            gstAmount:
              mode === "lifetime_exchange"
                ? round2(calc.newItemPrice - calc.newItemPrice / (1 + gstRate / 100))
                : 0,
            payableByCustomer: payable,
            amountPaidByCustomer: amountPaid,
            paymentMethod,
            paymentSummary,
            ...salesperson,
            note: String(body.note || "").slice(0, 500),
          },
        ],
        { session }
      );
      savedEntry = entry;
    });

    return NextResponse.json(
      {
        success: true,
        entry: savedEntry,
        sale: savedSale
          ? { id: String(savedSale._id), billNumber: savedSale.billNumber }
          : null,
        message: `Exchange completed. Bill ${savedSale?.billNumber}. Collected ₹${amountPaid.toLocaleString("en-IN")} from the customer${walletRupeesCredited > 0 ? `, surplus ₹${walletRupeesCredited.toLocaleString("en-IN")} credited to the wallet` : ""}.`,
      },
      { status: 201 }
    );
  } catch (e) {
    console.error("Exchange POST error:", e);
    return error(e.message || "Could not save the exchange.", 500);
  } finally {
    if (session) await session.endSession();
  }
}
