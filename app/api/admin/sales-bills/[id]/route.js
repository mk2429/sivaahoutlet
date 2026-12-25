import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import mongoose from "mongoose";

import connectDB from "../../../../../lib/db";
import { verifyAdminToken } from "../../../../../lib/admin-auth";
import { monthLockError } from "../../../../../lib/month-lock";
import { paymentLines } from "../../../../../lib/payments";

import Sale from "../../../../models/Sale";
import Product from "../../../../models/Product";
import Customer from "../../../../models/Customer";
import JewelleryLedger from "../../../../models/JewelleryLedger";
import SilverMatch from "../../../../models/SilverMatch";
import OutletTransaction from "../../../../models/OutletTransaction";

// Bill cancel = poora reversal, ek transaction me:
// 1. Bikey pieces wapas inStock
// 2. Exchange me aaye purane pieces wapas customer ke (sold), original
//    bill par isReplaced flag hatao
// 3. Wallet: istemal hua wapas credit, surplus credit wapas debit
//    (balance kam ho toh cancel rukega — paisa pehle hi kharch ho chuka)
// 4. Customer bill snapshot hatao
// 5. Jewellery ledger entries (sale + exchange stock_in) void
// 6. Silver matches reverse (is bill ke sale matches + exchange receipt
//    ko replacement bana kar hue matches)
// 7. Refund: jitna paisa aaya tha utna customer_refund ledger entry se
//    wapas (method-wise Cash/Bank). Cancelled bill ki collection cash me
//    rehti hai, refund use kaat deta hai — net zero, audit saaf.
//    Due baaki tha toh woh khatm (balance 0), refund sirf paid ka.
// Month-lock: band mahine ka bill cancel nahi hoga.

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

async function isAdmin() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("sivaah_admin_access")?.value;
    return Boolean(token && verifyAdminToken(token));
  } catch {
    return false;
  }
}

async function setPieceStatus(session, productId, pieceId, from, to, label) {
  const update = await Product.updateOne(
    { _id: productId, pieces: { $elemMatch: { _id: pieceId, status: from } } },
    { $set: { "pieces.$.status": to } },
    { session }
  );
  if (update.modifiedCount !== 1) {
    throw new Error(`STOCK_NOT_AVAILABLE:${label}`);
  }
}

async function recalcStock(session, productIds) {
  for (const productId of productIds) {
    const product = await Product.findById(productId).session(session);
    if (!product) throw new Error("PRODUCT_NOT_FOUND");
    product.stockQuantity = product.pieces.filter(
      (piece) => piece.status === "inStock"
    ).length;
    await product.save({ session });
  }
}

export async function DELETE(request, { params }) {
  let session = null;
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const expectedCode = process.env.SALE_DELETE_CODE;
    if (!expectedCode) {
      return NextResponse.json(
        { error: "SALE_DELETE_CODE is not configured on the server." },
        { status: 500 }
      );
    }
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid bill ID." }, { status: 400 });
    }
    const body = await request.json().catch(() => ({}));
    const reason = String(body.reason || "").trim().slice(0, 500);
    if (!reason) {
      return NextResponse.json(
        { error: "Cancellation reason is required." },
        { status: 400 }
      );
    }
    if (String(body.deleteCode || "") !== expectedCode) {
      return NextResponse.json({ error: "Incorrect delete code." }, { status: 403 });
    }

    await connectDB();
    session = await mongoose.startSession();
    let result = null;

    await session.withTransaction(async () => {
      const sale = await Sale.findById(id).session(session);
      if (!sale) throw new Error("BILL_NOT_FOUND");
      if (sale.status !== "completed") throw new Error("BILL_ALREADY_CANCELLED");

      const lockError = await monthLockError(sale.createdAt, { session });
      if (lockError) throw new Error(`MONTH_LOCKED:${lockError}`);
      const cancelLock = await monthLockError(new Date(), { session });
      if (cancelLock) throw new Error(`MONTH_LOCKED:${cancelLock}`);

      const items = sale.items || [];
      if (!items.length) throw new Error("BILL_HAS_NO_ITEMS");
      if (items.some((item) => item.isReplaced)) {
        throw new Error("ITEM_ALREADY_REPLACED");
      }
      // Policy: exchange ek baar ho gaya toh reverse/cancel nahi hota
      // (sivaah.in/offline-policies 1.7).
      if (sale.exchangeDetails?.entryNumber) {
        throw new Error("EXCHANGE_NOT_REVERSIBLE");
      }

      const affectedProducts = new Set();

      // 1. Bikey pieces wapas stock me
      for (const item of items) {
        if (
          !mongoose.Types.ObjectId.isValid(String(item.productId || "")) ||
          !mongoose.Types.ObjectId.isValid(String(item.pieceId || ""))
        ) {
          throw new Error("INVALID_STOCK_REFERENCE");
        }
        await setPieceStatus(
          session, item.productId, item.pieceId, "sold", "inStock",
          item.name || "Unknown product"
        );
        affectedProducts.add(String(item.productId));
      }

      // 2. Exchange reversal: purana piece customer ko wapas (sold),
      //    original bill ka isReplaced flag hatao
      for (const rep of sale.replacedItems || []) {
        await setPieceStatus(
          session, rep.productId, rep.pieceId, "inStock", "sold",
          `${rep.name} (exchange wala purana piece stock me nahi hai — shayad dobara bik gaya)`
        );
        affectedProducts.add(String(rep.productId));

        const oldSale = await Sale.findById(rep.originalSaleId).session(session);
        if (oldSale) {
          const target = oldSale.items.find(
            (it) =>
              String(it.productId) === String(rep.productId) &&
              String(it.pieceId) === String(rep.pieceId)
          );
          if (target && String(target.replacedInSaleId || "") === String(sale._id)) {
            target.isReplaced = false;
            target.replacedAt = null;
            target.replacedInSaleId = null;
            target.replacedInBillNumber = "";
            await oldSale.save({ session });
          }
          if (oldSale.customerId) {
            await Customer.updateOne(
              { _id: oldSale.customerId, "bills.saleId": oldSale._id },
              { $set: { "bills.$[b].items.$[i].isReplaced": false } },
              {
                arrayFilters: [
                  { "b.saleId": oldSale._id },
                  { "i.pieceId": rep.pieceId },
                ],
                session,
              }
            );
          }
        }
      }

      await recalcStock(session, affectedProducts);

      // 3+4. Wallet reversal + customer bill snapshot hatao
      let walletReversed = 0;
      if (sale.customerId) {
        const customer = await Customer.findById(sale.customerId).session(session);
        if (customer) {
          let balance = round2(customer.walletBalance);
          const walletCredited = round2(sale.walletCredited);
          const walletUsed = round2(sale.walletUsed);

          if (walletCredited > 0) {
            if (balance < walletCredited) {
              throw new Error(`WALLET_SPENT:${walletCredited}:${balance}`);
            }
            balance = round2(balance - walletCredited);
            customer.walletTransactions.push({
              type: "debit",
              amount: walletCredited,
              balanceAfter: balance,
              reason: `Bill ${sale.billNumber} cancel — exchange surplus credit wapas`,
              saleId: sale._id,
              billNumber: sale.billNumber,
            });
            walletReversed -= walletCredited;
          }
          if (walletUsed > 0) {
            balance = round2(balance + walletUsed);
            customer.walletTransactions.push({
              type: "credit",
              amount: walletUsed,
              balanceAfter: balance,
              reason: `Bill ${sale.billNumber} cancel — wallet paisa wapas`,
              saleId: sale._id,
              billNumber: sale.billNumber,
            });
            walletReversed += walletUsed;
          }
          customer.walletBalance = balance;
          customer.bills = (customer.bills || []).filter(
            (b) => String(b.saleId) !== String(sale._id)
          );
          await customer.save({ session });
        }
      }

      // 5. Jewellery ledger void (sale + exchange stock_in dono)
      const ledgerEntries = await JewelleryLedger.find({
        saleId: sale._id,
        isVoided: { $ne: true },
      }).session(session);
      const ledgerIds = ledgerEntries.map((e) => e._id);
      const ledgerResult = await JewelleryLedger.updateMany(
        { _id: { $in: ledgerIds } },
        {
          $set: {
            isVoided: true,
            voidReason: `Bill ${sale.billNumber} cancelled: ${reason}`,
          },
        },
        { session }
      );

      // 6. Silver matches reverse: is bill ki sale ke matches, aur woh
      //    matches jisme exchange receipt replacement bani thi
      const matchResult = await SilverMatch.updateMany(
        {
          status: "confirmed",
          $or: [
            { saleId: sale._id },
            { replacementLedgerEntryId: { $in: ledgerIds } },
            { saleLedgerEntryId: { $in: ledgerIds } },
          ],
        },
        {
          $set: {
            status: "reversed",
            reversalReason: `Bill ${sale.billNumber} cancelled: ${reason}`,
            reversedAt: new Date(),
          },
        },
        { session }
      );

      // Sale par silver adjustment snapshot saaf karo
      sale.silverReplacementAdjustment = 0;
      sale.actualProfitAfterReplenishment = sale.profitAtSale;
      for (const item of sale.items) {
        item.silverReplacementAdjustment = 0;
        item.actualProfitAfterReplenishment = item.profitAtSale;
      }

      // 7. Refund ledger entries, method-wise
      const refundLines = paymentLines(sale.toObject());
      const refundTotal = round2(refundLines.reduce((t, l) => t + l.amount, 0));
      const byMethod = new Map();
      for (const line of refundLines) {
        byMethod.set(line.method, round2((byMethod.get(line.method) || 0) + line.amount));
      }
      for (const [method, amount] of byMethod.entries()) {
        if (amount <= 0) continue;
        await OutletTransaction.create(
          [
            {
              transactionDate: new Date(),
              type: "customer_refund",
              amount,
              amountPaise: Math.round(amount * 100),
              category: "Bill Cancel Refund",
              description: `Bill ${sale.billNumber} cancel — customer ko refund: ${reason}`,
              person: "Customer",
              paymentMethod: ["Cash", "UPI", "Card", "Bank Transfer", "Other"].includes(method)
                ? method
                : "Other",
              account: method === "Cash" ? "Cash" : "Bank",
              direction: "out",
              profitTreatment: "none",
              reference: sale.billNumber,
              createdBy: "Admin",
            },
          ],
          { session }
        );
      }

      // Due collection ledger entries bhi void (paisa refund me gaya)
      await OutletTransaction.updateMany(
        {
          type: "sale_collection",
          reference: sale.billNumber,
          isVoided: { $ne: true },
        },
        {
          $set: {
            isVoided: true,
            voidReason: `Bill ${sale.billNumber} cancelled: ${reason}`,
          },
        },
        { session }
      );

      sale.status = "cancelled";
      sale.cancellationReason = reason;
      sale.cancelledAt = new Date();
      sale.refundAmount = refundTotal;
      sale.refundedAt = refundTotal > 0 ? new Date() : null;
      sale.balance = 0;
      await sale.save({ session });

      result = {
        billNumber: sale.billNumber,
        restoredPieces: items.length,
        exchangePiecesReturned: (sale.replacedItems || []).length,
        walletReversed: round2(walletReversed),
        refundAmount: refundTotal,
        voidedLedgerEntries: ledgerResult.modifiedCount,
        reversedSilverMatches: matchResult.modifiedCount,
      };
    });

    return NextResponse.json({
      success: true,
      message:
        `Bill ${result.billNumber} cancel ho gaya. Stock wapas, ` +
        `refund ₹${result.refundAmount}, wallet reversal ₹${result.walletReversed}, ` +
        `silver matches reversed ${result.reversedSilverMatches}.`,
      details: result,
    });
  } catch (error) {
    console.error("Bill cancellation error:", error);
    const msg = String(error.message || "");
    if (msg.startsWith("MONTH_LOCKED:")) {
      return NextResponse.json({ error: msg.slice("MONTH_LOCKED:".length) }, { status: 409 });
    }
    if (msg.startsWith("STOCK_NOT_AVAILABLE:")) {
      return NextResponse.json(
        { error: `Cancel safe nahi hai: ${msg.split(":").slice(1).join(":")} — piece sold/stock state me nahi hai. Kuch save nahi hua.` },
        { status: 409 }
      );
    }
    if (msg.startsWith("WALLET_SPENT:")) {
      const [, credited, balance] = msg.split(":");
      return NextResponse.json(
        { error: `Customer wallet me ₹${credited} exchange credit gaya tha, ab balance sirf ₹${balance} hai — paisa kharch ho chuka hai. Pehle wallet hisaab tay karo, phir cancel karo. Kuch save nahi hua.` },
        { status: 409 }
      );
    }
    const messages = {
      BILL_NOT_FOUND: ["Bill nahi mila.", 404],
      BILL_ALREADY_CANCELLED: ["Ye bill pehle se cancelled hai.", 409],
      BILL_HAS_NO_ITEMS: ["Bill me item snapshot nahi hai.", 409],
      INVALID_STOCK_REFERENCE: ["Stock reference galat hai. Kuch save nahi hua.", 409],
      PRODUCT_NOT_FOUND: ["Product nahi mila. Kuch save nahi hua.", 409],
      EXCHANGE_NOT_REVERSIBLE: ["Exchange wala bill cancel/reverse nahi hota — policy ke hisaab se exchange final hai. Kuch save nahi hua.", 409],
      ITEM_ALREADY_REPLACED: ["Is bill ka piece exchange me ja chuka hai — pehle woh exchange bill cancel karo. Kuch save nahi hua.", 409],
    };
    const known = messages[msg];
    return NextResponse.json(
      { error: known ? known[0] : "Bill cancel nahi ho paya. Kuch save nahi hua." },
      { status: known ? known[1] : 500 }
    );
  } finally {
    if (session) await session.endSession();
  }
}
