import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import { hasOutletAccess } from "@/lib/outlet-auth";
import { monthLockError } from "@/lib/month-lock";
import { calculatePiecePricing, calculateSellingBreakdown, decodeBatchId, PACKAGING_COST } from "@/lib/pricing";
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

// Salesperson sale dashboard (/sale) se chalta hai, outlet PIN auth ke saath.
// Admin me sirf history hai (/admin/exchange), action wahan nahi hota.
// Exchange policy (sivaah.in/offline-policies):
// - Cash buyback NAHI, deduction % NAHI.
// - Credit = pure silver grams (925 par 92.5%), stones/non-silver minus.
// - Customer: naye item ke full weight ki making + balance silver
//   (naya weight − credit grams) aaj ke rate par + GST.
// - Bacha credit wallet grams me carry forward, cash/transfer nahi.
// - Sirf Sivaah ka 925, original invoice zaroori, reasonable condition,
//   discount ke saath combine nahi, exchange reverse nahi hota.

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
    return error("Outlet PIN chahiye. /outlet-access par PIN daalo.", 401);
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
    return error(e.message || "Exchange data load nahi hua.", 500);
  }
}

export async function POST(request) {
  if (!(await hasOutletAccess()))
    return error("Outlet PIN chahiye. /outlet-access par PIN daalo.", 401);
  let session;
  try {
    const body = await request.json();
    const mode = body.mode;
    if (!["seven_day", "lifetime_exchange"].includes(mode)) {
      return error("Mode chuno: 7-day replace ya purana silver exchange. Credit jama ab nahi hota.");
    }
    const paymentMethod = ["Cash", "UPI", "Card", "Bank Transfer", "Other"].includes(
      body.paymentMethod
    )
      ? body.paymentMethod
      : "Cash";
    if (!String(body.salespersonName || "").trim()) {
      return error("Salesperson chuno.");
    }
    if (body.conditionConfirmed !== true) {
      return error("Confirm karo: item Sivaah ka 925 hai aur reasonable condition me hai.");
    }

    await connectDB();
    const lockError = await monthLockError(new Date());
    if (lockError) return error(lockError, 409);
    const silverRate = await getSilverRate();
    if (!silverRate || silverRate <= 0) {
      return error("Pehle aaj ka silver rate set karo (Admin → Silver Rate).");
    }

    // ---- Purana item ----
    let oldSale = null;
    let oldItem = null;
    let oldName = "";
    let oldSku = "";
    let oldWeight = 0; // asal wapis weight (credit isi par banta hai)
    let billWeight = 0; // bill par likha weight
    let actualReturnedWeight = 0;
    let weightDifference = 0;
    let weightDifferenceReason = "";
    let fullCredit = 0;
    // Purana item sirf bike hue maal me se aayega (sold piece select),
    // manual entry nahi hai.
    const oldSource = "bill";
    if (body.oldSource === "manual") {
      return error("Manual entry band hai — purana item bike hue pieces ki list se chuno.");
    }
    const nonSilverWeight = Math.max(0, Number(body.nonSilverWeight) || 0);
    // Sirf 925 lete/bechte hain — purity fixed 92.5, koi input nahi.
    const oldPurity = 92.5;

    if (oldSource === "bill") {
      if (
        !mongoose.Types.ObjectId.isValid(body.saleId) ||
        !mongoose.Types.ObjectId.isValid(body.pieceId)
      ) {
        return error("Purana bill/item chuno.");
      }
      oldSale = await Sale.findById(body.saleId);
      if (!oldSale || oldSale.status !== "completed") {
        return error("Purana bill nahi mila ya cancelled hai.");
      }
      oldItem = (oldSale.items || []).find(
        (it) => String(it.pieceId) === String(body.pieceId)
      );
      if (!oldItem) return error("Ye item us bill par nahi hai.");
      if (oldItem.isReplaced) {
        return error("Ye item pehle hi exchange ho chuka hai.");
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
        return error("Ye piece pehle hi wapis/exchange ho chuka hai — dobara exchange nahi hoga.");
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
        return error("Wapis item ka tola hua weight sahi daalo (0 se zyada).");
      }
      if (actualReturnedWeight > billWeight + 0.001) {
        return error(
          `Tola hua weight (${actualReturnedWeight.toFixed(3)}g) bill weight (${billWeight.toFixed(3)}g) se zyada hai — exchange nahi hoga. Weight dobara tolo, phir bhi zyada ho toh Mayank/admin se baat karo.`
        );
      }
      weightDifference = round3(billWeight - actualReturnedWeight);
      if (weightDifference > 0.001 && !weightDifferenceReason) {
        return error(
          "Weight bill se kam hai — wajah likho (toota hai / hissa gayab / lock missing jaisa). Bina wajah exchange nahi hoga."
        );
      }
      if (mode === "seven_day" && weightDifference > 0.001) {
        return error(
          "Item toota hai ya weight kam hai — 7-day full exchange nahi lagega. 'Purana Silver Exchange' tab se karo, wahan tole hue weight par credit milega."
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
            `Bill ${oldSale.billNumber} 7 din se purana hai — lifetime exchange use karo.`
          );
        }
        if (body.unusedConfirmed !== true) {
          return error("7-day exchange ke liye confirm karo ki item bina pehna hua hai.");
        }
      }
    }
    if (!Number.isFinite(oldWeight) || oldWeight <= 0) {
      return error("Purane item ka weight sahi nahi hai.");
    }
    if (nonSilverWeight >= oldWeight) {
      return error("Stones/non-silver weight tole hue weight se kam hona chahiye.");
    }

    const { netSilverWeight, creditGrams } = calculateCreditGrams({
      weight: oldWeight,
      nonSilverWeight,
    });
    const creditValue = round2(creditGrams * silverRate);

    // ---- Customer ----
    let customer = null;
    const customerId = body.customerId || oldSale?.customerId || null;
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
    {
      const { productId, pieceId } = body.newPiece || {};
      if (
        !mongoose.Types.ObjectId.isValid(productId) ||
        !mongoose.Types.ObjectId.isValid(pieceId)
      ) {
        return error("Naya item stock se chuno.");
      }
      const product = await Product.findById(productId);
      const piece = product?.pieces?.id(pieceId);
      if (!product || !piece || piece.status !== "inStock") {
        return error("Naya item stock me nahi hai. Page refresh karo.", 409);
      }
      const batch = decodeBatchId(piece.batchId);
      if (!batch) return error(`${product.name}: batch ID sahi nahi hai.`);
      const pricing = calculatePiecePricing({
        weight: piece.weight,
        batch,
        currentSilverRate: silverRate,
      });
      if (pricing.sp == null) return error("Naye item ki keemat nahi bani.");
      // Making = selling-price breakup ke components
      // (Craftsmanship + Rhodium Plating). Batch labour cost
      // (andar ka kharcha) customer se nahi lagta, salesperson
      // ko dikhta bhi nahi. Salesperson making badal nahi sakta.
      const breakup = calculateSellingBreakdown({
        price: pricing.sp,
        weight: Number(piece.weight),
        silverRateInclusive: silverRate,
      });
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
        craftsmanship: breakup.craftsmanship,
        plating: breakup.plating,
        sellingMakingTotal: breakup.totalMaking,
      };

      if (mode === "lifetime_exchange") {
        calc = calculateLifetimeExchange({
          creditGrams,
          walletGramsUsed,
          newItemWeight: newPieceInfo.weight,
          makingTotal: newPieceInfo.sellingMakingTotal,
          craftsmanship: newPieceInfo.craftsmanship,
          plating: newPieceInfo.plating,
          silverRate,
          gstRate: Number(process.env.GST_RATE || 3),
        });
        payable = Math.round(calc.payableByCustomer);
        walletGramsCredited = calc.surplusGrams;
        if (walletGramsCredited > 0 && !customer) {
          return error("Bacha credit wallet me jayega — customer chuno.");
        }
      } else {
        // seven_day: full bill value credit, surplus wallet rupees me
        payable = Math.max(0, Math.round(newPieceInfo.finalPrice - fullCredit));
        walletRupeesCredited = Math.max(
          0,
          Math.round(fullCredit - newPieceInfo.finalPrice)
        );
        if (walletRupeesCredited > 0 && !customer) {
          return error("Bacha credit wallet me jayega — customer chuno.");
        }
      }
    }

    const amountPaid =
      body.amountPaid === undefined || body.amountPaid === ""
        ? payable
        : Number(body.amountPaid);
    if (!Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > payable) {
      return error(`Customer se liya paisa ₹0 se ₹${payable} ke beech hona chahiye.`);
    }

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
          throw new Error("Purana piece stock me 'sold' nahi dikha — pehle inventory check karo.");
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
          throw new Error("Ye item pehle hi exchange ho chuka hai.");
        }
        target.isReplaced = true;
        target.replacedAt = now;
        target.replacedInBillNumber = entryNumber;
        await oldSaleDoc.save({ session });
      }

      // B. Customer wallet: grams debit/credit, rupees surplus (7-day)
      if (customer && (walletGramsUsed > 0 || walletGramsCredited > 0 || walletRupeesCredited > 0)) {
        const custDoc = await Customer.findById(customer._id).session(session);
        let gramsBalance = round3(Number(custDoc.exchangeCreditGrams) || 0);
        if (walletGramsUsed > 0) {
          if (gramsBalance < walletGramsUsed) {
            throw new Error("Customer ke wallet me itna credit gram nahi hai.");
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
        if (walletRupeesCredited > 0) {
          const bal =
            Math.round(Number(custDoc.walletBalance || 0)) + walletRupeesCredited;
          custDoc.walletBalance = bal;
          custDoc.walletTransactions.push({
            type: "credit",
            amount: walletRupeesCredited,
            balanceAfter: bal,
            reason: `7-day exchange surplus ${entryNumber}`,
            billNumber: entryNumber,
          });
        }
        await custDoc.save({ session });
      }

      // C. Naya item: Sale bill.
      // Lifetime: bill amount = selling making (craftsmanship+plating)
      // + balance silver + GST (customer jo deta hai).
      // Profit = selling making − asal labour − packaging
      // (balance silver ka paisa silver ki laagat se kat jata hai,
      //  credit silver inventory me aa gaya hai).
      // Seven-day: bill amount = naye item ki keemat, full credit minus,
      // purana profit reverse.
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
          throw new Error("Naya item abhi bik gaya — page refresh karo.");
        }
        const p = await Product.findById(newPieceInfo.product._id).session(session);
        if (p) {
          p.stockQuantity = p.pieces.filter((x) => x.status === "inStock").length;
          await p.save({ session });
        }

        let netAmount, taxableValue, totalTax, profitAtSale, itemCostForReport;
        let returnedProfitReversed = 0;
        if (mode === "lifetime_exchange") {
          taxableValue = calc.payableExGst;
          totalTax = calc.gstAmount;
          netAmount = Math.round(calc.payableByCustomer);
          // Asal laagat jo is bill par padti hai: labour + packaging +
          // balance silver (credit silver purane item se aa gaya)
          itemCostForReport = round2(
            newPieceInfo.weight * newPieceInfo.batch.labourPerGram +
              PACKAGING_COST +
              calc.balanceSilverValue
          );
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
                  listPrice:
                    mode === "lifetime_exchange"
                      ? netAmount
                      : newPieceInfo.listPrice,
                  discountAmount:
                    mode === "lifetime_exchange"
                      ? 0
                      : round2(newPieceInfo.listPrice - newPieceInfo.finalPrice),
                  finalPrice:
                    mode === "lifetime_exchange"
                      ? netAmount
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
              walletUsed: 0,
              walletCredited: walletRupeesCredited,
              grossAmount:
                mode === "lifetime_exchange"
                  ? netAmount
                  : newPieceInfo.listPrice,
              discountAmount:
                mode === "lifetime_exchange"
                  ? 0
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
              paymentSummary:
                amountPaid > 0 ? [{ method: paymentMethod, amount: amountPaid }] : [],
              paymentHistory:
                amountPaid > 0
                  ? [
                      {
                        method: paymentMethod,
                        amount: amountPaid,
                        date: now,
                        kind: "initial",
                        note: `Exchange ${entryNumber}`,
                      },
                    ]
                  : [],
              salespersonName: String(body.salespersonName || ""),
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
                craftsmanship: calc?.craftsmanship || 0,
                plating: calc?.plating || 0,
                makingTotal: calc?.makingTotal || 0,
                balanceGrams: calc?.balanceGrams || 0,
                balanceSilverValue: calc?.balanceSilverValue || 0,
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
            reason: `Exchange old silver in ${entryNumber} (bill ${billWeight}g, tola hua ${actualReturnedWeight}g${weightDifference > 0.001 ? `, kam ${weightDifference}g: ${weightDifferenceReason}` : ""}, credit ${creditGrams}g pure)`,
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
            craftsmanship: calc?.craftsmanship || 0,
            plating: calc?.plating || 0,
            makingTotal: calc?.makingTotal || 0,
            balanceGrams: calc?.balanceGrams || 0,
            balanceSilverValue: calc?.balanceSilverValue || 0,
            payableExGst: calc?.payableExGst || 0,
            gstAmount: calc?.gstAmount || 0,
            payableByCustomer: payable,
            amountPaidByCustomer: amountPaid,
            paymentMethod,
            salespersonName: String(body.salespersonName || ""),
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
        message: `Exchange ho gaya. Bill ${savedSale?.billNumber}. Customer se ₹${amountPaid.toLocaleString("en-IN")} liya${walletGramsCredited > 0 ? `, bacha ${walletGramsCredited}g credit wallet me gaya` : ""}${walletRupeesCredited > 0 ? `, bacha ₹${walletRupeesCredited.toLocaleString("en-IN")} wallet me gaya` : ""}.`,
      },
      { status: 201 }
    );
  } catch (e) {
    console.error("Exchange POST error:", e);
    return error(e.message || "Exchange save nahi hua.", 500);
  } finally {
    if (session) await session.endSession();
  }
}
