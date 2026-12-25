import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import mongoose from "mongoose";

import connectDB from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { monthLockError } from "@/lib/month-lock";
import OutletPurchase from "@/app/models/OutletPurchase";
import OutletTransaction from "@/app/models/OutletTransaction";

// Supplier due settlement: purchase batch ka baaki paisa baad me diya.
// - OutletPurchase.amountPaidPaise badhta hai, outstandingPaise ghatta
//   hai, payments[] me dated line judti hai — sab ek transaction me.
// - Ledger: outlet-paid = ek supplier_payment (out). Founder-paid =
//   Mayank/Krishna half-half capital_contribution (in) + supplier_payment
//   (out), bilkul stock-purchase payment jaisa — outlet cash/bank net
//   zero, dono founder ledgers me aadha-aadha dikhta hai.
// - Silver in-kind: method "Silver", grams × rate = amount, account
//   "Other" — cash/bank ko haath nahi lagta.
// - Month-lock payment date par hai, purchase date par nahi — purane
//   batch ka due khule mahine me diya ja sakta hai.

const METHODS = ["Cash", "UPI", "Bank Transfer", "Card", "Silver", "Other"];

async function isAdmin() {
  try {
    const token = (await cookies()).get("sivaah_admin_access")?.value;
    return token ? Boolean(await verifyAdminToken(token)) : false;
  } catch {
    return false;
  }
}

function error(message, status = 400) {
  return NextResponse.json({ success: false, message }, { status });
}

function paiseToRupees(paise) {
  return Number(((Number(paise) || 0) / 100).toFixed(2));
}

function getAccount(method) {
  if (method === "Cash") return "Cash";
  if (method === "Silver" || method === "Other") return "Other";
  return "Bank";
}

export async function POST(request, { params }) {
  let session = null;
  try {
    if (!(await isAdmin())) return error("Unauthorized", 401);

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return error("Invalid purchase batch ID.");
    }

    const body = await request.json().catch(() => ({}));
    const method = String(body.method || "Cash").trim();
    const source = body.source === "founder" ? "founder" : "outlet";
    const note = String(body.note || "").trim().slice(0, 300);
    const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 100);
    const dateText = String(body.date || "").trim();
    const paymentDate = dateText
      ? new Date(`${dateText}T12:00:00+05:30`)
      : new Date();

    if (!METHODS.includes(method)) {
      return error("Select a valid payment method.");
    }
    if (Number.isNaN(paymentDate.getTime())) {
      return error("Enter a valid date.");
    }
    if (paymentDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      return error("Payment date cannot be in the future.");
    }

    let amountPaise;
    let silverGrams = 0;
    let silverRatePerGram = 0;

    if (method === "Silver") {
      silverGrams = Number(body.silverGrams || 0);
      silverRatePerGram = Number(body.silverRatePerGram || 0);
      if (!(silverGrams > 0) || !(silverRatePerGram > 0)) {
        return error("Silver payment requires both grams and rate per gram.");
      }
      amountPaise = Math.round(silverGrams * silverRatePerGram * 100);
    } else {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return error("Amount must be greater than ₹0.");
      }
      amountPaise = Math.round(amount * 100);
      if (Math.abs(amount * 100 - amountPaise) > 1e-7) {
        return error("Amount cannot have more than two decimal places.");
      }
    }
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      return error("Enter a valid amount.");
    }

    await connectDB();

    const lockError = await monthLockError(paymentDate);
    if (lockError) return error(lockError, 409);

    // Idempotent retry: same key dobara aaye to payment dobara nahi lagega.
    if (idempotencyKey) {
      const existing = await OutletTransaction.findOne({
        idempotencyKey,
        type: "supplier_payment",
      }).lean();
      if (existing) {
        const purchase = await OutletPurchase.findById(id)
          .select("purchaseNumber amountPaidPaise outstandingPaise")
          .lean();
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: "This payment has already been recorded.",
          details: purchase
            ? {
                purchaseId: String(purchase._id),
                purchaseNumber: purchase.purchaseNumber,
                amountPaid: paiseToRupees(purchase.amountPaidPaise),
                outstanding: paiseToRupees(purchase.outstandingPaise),
              }
            : null,
        });
      }
    }

    session = await mongoose.startSession();
    let result = null;

    await session.withTransaction(async () => {
      const purchase = await OutletPurchase.findById(id).session(session);
      if (!purchase) throw Object.assign(new Error("Purchase batch not found."), { status: 404 });
      if (purchase.isVoided || purchase.status !== "received") {
        throw Object.assign(new Error("Due cannot be paid for a cancelled/void batch."), { status: 409 });
      }

      const outstandingPaise = Number(purchase.outstandingPaise) || 0;
      if (outstandingPaise <= 0) {
        throw Object.assign(new Error("This batch has no outstanding due."), { status: 409 });
      }
      if (amountPaise > outstandingPaise) {
        throw Object.assign(
          new Error(`The due is only ₹${paiseToRupees(outstandingPaise)}; you cannot pay more than that.`),
          { status: 400 }
        );
      }

      const account = getAccount(method);
      const base = {
        transactionDate: paymentDate,
        purchaseId: purchase._id,
        paymentMethod: method === "Silver" ? "Other" : method,
        account,
        paymentSource: source,
        silverGrams,
        silverRatePerGram,
        reference: purchase.invoiceNumber || purchase.purchaseNumber,
        createdBy: "admin",
      };

      const transactions = [];
      if (source === "founder") {
        const mayankPaise = Math.floor(amountPaise / 2);
        const krishnaPaise = amountPaise - mayankPaise;
        // Silver in-kind: har founder ke hisse ke gram hi uski capital
        // entry par likho, stock-purchase route jaisa hi. Pehle dono
        // halves aur supplier_payment — teeno par poore gram chadh
        // jate the (triple record). Ab capital-in kul = poore gram,
        // supplier-out = poore gram, paiso ki tarah.
        const mayankGrams =
          amountPaise > 0
            ? Math.round(((silverGrams * mayankPaise) / amountPaise) * 1000000) /
              1000000
            : 0;
        const krishnaGrams =
          Math.round((silverGrams - mayankGrams) * 1000000) / 1000000;
        for (const [person, paise, grams] of [
          ["Mayank", mayankPaise, mayankGrams],
          ["Krishna", krishnaPaise, krishnaGrams],
        ]) {
          if (paise <= 0) continue;
          transactions.push({
            ...base,
            silverGrams: grams,
            type: "capital_contribution",
            amount: paiseToRupees(paise),
            amountPaise: paise,
            ...(idempotencyKey
              ? { idempotencyKey: `${idempotencyKey}-founder-${person}` }
              : {}),
            category: "Founder Stock Payment",
            description: `${person} half share for supplier due ${purchase.purchaseNumber}`,
            person,
            direction: "in",
            profitTreatment: "capital",
          });
        }
      }
      transactions.push({
        ...base,
        type: "supplier_payment",
        amount: paiseToRupees(amountPaise),
        amountPaise,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        category: "Supplier Payment",
        description:
          `Supplier due paid for ${purchase.purchaseNumber}` +
          (purchase.supplierName ? ` (${purchase.supplierName})` : "") +
          ` — ${source === "founder" ? "founder paid" : "outlet paid"}` +
          (method === "Silver" ? `, ${silverGrams}g silver @ ₹${silverRatePerGram}/g` : "") +
          (note ? ` — ${note}` : ""),
        person: "Supplier",
        direction: "out",
        profitTreatment: "none",
      });

      const created = await OutletTransaction.insertMany(transactions, { session });
      const paymentTransaction = created[created.length - 1];

      purchase.payments.push({
        transactionId: paymentTransaction._id,
        method,
        account,
        source,
        silverGrams,
        silverRatePerGram,
        amountPaise,
      });
      purchase.amountPaidPaise = (Number(purchase.amountPaidPaise) || 0) + amountPaise;
      purchase.outstandingPaise = outstandingPaise - amountPaise;
      await purchase.save({ session });

      result = {
        purchaseId: String(purchase._id),
        purchaseNumber: purchase.purchaseNumber,
        paid: paiseToRupees(amountPaise),
        source,
        method,
        amountPaid: paiseToRupees(purchase.amountPaidPaise),
        outstanding: paiseToRupees(purchase.outstandingPaise),
      };
    });

    return NextResponse.json({
      success: true,
      message:
        `${result.purchaseNumber}: ₹${result.paid} supplier due paid. ` +
        `(${result.source === "founder" ? "founder paid, half-half" : "outlet paid"}). ` +
        `Outstanding due ₹${result.outstanding}.`,
      details: result,
    });
  } catch (e) {
    console.error("Supplier due payment error:", e);
    if (e?.code === 11000) {
      return error("Duplicate payment detected — refresh and check the due.", 409);
    }
    return error(e.message || "Could not record the supplier due payment. Nothing was saved.", e.status || 500);
  } finally {
    if (session) await session.endSession();
  }
}
