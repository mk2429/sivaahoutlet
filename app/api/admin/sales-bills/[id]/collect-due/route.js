import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import mongoose from "mongoose";

import connectDB from "../../../../../../lib/db";
import { verifyAdminToken } from "../../../../../../lib/admin-auth";
import { monthLockError } from "../../../../../../lib/month-lock";
import { paymentLines } from "../../../../../../lib/payments";

import Sale from "../../../../../models/Sale";
import Customer from "../../../../../models/Customer";
import OutletTransaction from "../../../../../models/OutletTransaction";

// Due collection: bill ka baaki paisa baad me aaya.
// - paymentHistory me dated line judti hai, cash/bank usi mahine me
//   ginata hai jis mahine paisa aaya (band mahina nahi badalta).
// - Ledger me sale_collection entry audit ke liye banti hai; cash
//   paymentHistory se ginata hai isliye entry do baar nahi ginati.
// - Profit par asar nahi: sale/profit bill wale mahine me pehle hi gina tha.

const METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Other"];
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

async function isAdmin() {
  const cookieStore = await cookies();
  const token = cookieStore.get("sivaah_admin_access")?.value;
  return Boolean(token && verifyAdminToken(token));
}

export async function POST(request, { params }) {
  let session = null;
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid bill ID." }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const amount = round2(body.amount);
    const method = String(body.method || "Cash");
    const note = String(body.note || "").trim().slice(0, 300);
    const dateText = String(body.date || "").trim();
    const collectionDate = dateText
      ? new Date(`${dateText}T12:00:00+05:30`)
      : new Date();

    if (!METHODS.includes(method)) {
      return NextResponse.json({ error: "Select a valid payment method." }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Amount must be greater than ₹0." }, { status: 400 });
    }
    if (Number.isNaN(collectionDate.getTime())) {
      return NextResponse.json({ error: "Enter a valid date." }, { status: 400 });
    }
    if (collectionDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      return NextResponse.json({ error: "Collection date cannot be in the future." }, { status: 400 });
    }

    await connectDB();

    // Month-lock collection date par lagta hai, bill date par nahi —
    // purane bill ka due khule mahine me collect ho sakta hai.
    const lockError = await monthLockError(collectionDate);
    if (lockError) {
      return NextResponse.json({ error: lockError }, { status: 409 });
    }

    session = await mongoose.startSession();
    let result = null;

    await session.withTransaction(async () => {
      const sale = await Sale.findById(id).session(session);
      if (!sale) throw new Error("BILL_NOT_FOUND");
      if (sale.status !== "completed") throw new Error("BILL_CANCELLED");

      const due = round2(sale.balance);
      if (due <= 0) throw new Error("NO_DUE");
      if (amount > due) throw new Error(`OVERPAY:${due}`);

      // Purane bill me paymentHistory nahi hai: pehle initial lines
      // bill date ke saath bhar do taaki cash ka mahina sahi rahe.
      if (!sale.paymentHistory?.length) {
        sale.paymentHistory = paymentLines(sale.toObject()).map((l) => ({
          method: METHODS.includes(l.method) ? l.method : "Other",
          amount: l.amount,
          date: l.date,
          kind: "initial",
        }));
      }

      sale.paymentHistory.push({
        method,
        amount,
        date: collectionDate,
        kind: "due_collection",
        note,
        recordedBy: "Admin",
      });
      sale.amountPaid = round2(sale.amountPaid + amount);
      sale.balance = round2(due - amount);

      // paymentSummary kul method-wise rakho (purani screens ke liye)
      const summary = new Map();
      for (const l of sale.paymentHistory) {
        summary.set(l.method, round2((summary.get(l.method) || 0) + l.amount));
      }
      sale.paymentSummary = [...summary.entries()].map(([m, a]) => ({ method: m, amount: a }));
      if (summary.size === 1) sale.paymentMethod = [...summary.keys()][0];
      else if (summary.size > 1) sale.paymentMethod = "Split";

      await sale.save({ session });

      await OutletTransaction.create(
        [
          {
            transactionDate: collectionDate,
            type: "sale_collection",
            amount,
            amountPaise: Math.round(amount * 100),
            category: "Due Collection",
            description: `Bill ${sale.billNumber} ka due collect hua${note ? ` — ${note}` : ""}`,
            person: "Customer",
            paymentMethod: method,
            account: method === "Cash" ? "Cash" : "Bank",
            direction: "in",
            profitTreatment: "none",
            reference: sale.billNumber,
            createdBy: "Admin",
          },
        ],
        { session }
      );

      if (sale.customerId) {
        await Customer.updateOne(
          { _id: sale.customerId, "bills.saleId": sale._id },
          { $set: { "bills.$.amountPaid": sale.amountPaid } },
          { session }
        );
      }

      result = {
        billNumber: sale.billNumber,
        collected: amount,
        amountPaid: sale.amountPaid,
        balance: sale.balance,
      };
    });

    return NextResponse.json({
      success: true,
      message: `Bill ${result.billNumber}: ₹${result.collected} due collected. Outstanding due ₹${result.balance}.`,
      details: result,
    });
  } catch (error) {
    console.error("Due collection error:", error);
    if (String(error.message).startsWith("OVERPAY:")) {
      return NextResponse.json(
        { error: `The due is only ₹${error.message.split(":")[1]}; you cannot collect more than that.` },
        { status: 400 }
      );
    }
    const messages = {
      BILL_NOT_FOUND: ["Bill not found.", 404],
      BILL_CANCELLED: ["Due cannot be collected for a cancelled bill.", 409],
      NO_DUE: ["This bill has no outstanding due.", 409],
    };
    const known = messages[error.message];
    return NextResponse.json(
      { error: known ? known[0] : "Could not record the due collection. Nothing was saved." },
      { status: known ? known[1] : 500 }
    );
  } finally {
    if (session) await session.endSession();
  }
}
