import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import connectDB from "@/lib/db";
import OutletPurchase from "@/app/models/OutletPurchase";
import { verifyAdminToken } from "@/lib/admin-auth";

async function isAdmin() {
  try {
    const token = (await cookies()).get("sivaah_admin_access")?.value;
    return token ? Boolean(await verifyAdminToken(token)) : false;
  } catch {
    return false;
  }
}

function paiseToRupees(paise) {
  return Number(((Number(paise) || 0) / 100).toFixed(2));
}

export async function GET() {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    await connectDB();

    const purchases = await OutletPurchase.find({})
      .sort({ purchaseDate: -1, createdAt: -1 })
      .lean();

    const batches = purchases.map((doc) => {
      const pieces = [];

      for (const prod of doc.products || []) {
        for (const item of prod.items || []) {
          pieces.push({
            pieceId: item.pieceId ? String(item.pieceId) : "",
            productName: prod.productName || "925 Silver Item",
            sku: prod.sku || "",
            batchId: item.batchId || "",
            weight: Number(item.weight) || 0,
            acquisitionSilverRate: Number(item.silverRatePerGram) || 0,
            acquisitionLabourPerGram: Number(item.labourPerGram) || 0,
            silverCost: paiseToRupees(item.silverCostPaise),
            labourCost: paiseToRupees(item.labourCostPaise),
            allocatedExtraCost: paiseToRupees(item.allocatedExtraCostPaise),
            totalCost: paiseToRupees(item.acquisitionCostPaise),
          });
        }
      }

      return {
        _id: String(doc._id),
        uniqueBatchNo: doc.purchaseNumber || `PUR-${String(doc._id).slice(-8)}`,
        purchaseDate: doc.purchaseDate || doc.createdAt,
        supplierName: doc.supplierName || "—",
        supplierPhone: doc.supplierPhone || "",
        invoiceNumber: doc.invoiceNumber || "",
        reference: doc.reference || "",
        notes: doc.notes || "",
        status: doc.status || "received",
        totalProducts: Number(doc.totalProducts) || (doc.products || []).length,
        totalPieces: Number(doc.totalPieces) || pieces.length,
        totalWeight: Number(doc.totalWeightGrams) || 0,
        averageSilverRate: Number(doc.averageSilverRatePerGram) || 0,
        averageLabourRate: Number(doc.averageLabourPerGram) || 0,
        silverCost: paiseToRupees(doc.silverCostPaise),
        labourCost: paiseToRupees(doc.labourCostPaise),
        gst: paiseToRupees(doc.gstPaise),
        transport: paiseToRupees(doc.transportPaise),
        otherCharges: paiseToRupees(doc.otherChargesPaise),
        totalValue: paiseToRupees(doc.totalCostPaise),
        amountPaid: paiseToRupees(doc.amountPaidPaise),
        outstanding: paiseToRupees(doc.outstandingPaise),
        pieces,
      };
    });

    return NextResponse.json({ success: true, batches });
  } catch (error) {
    console.error("[Purchase Batches GET Error]:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to load batches." },
      { status: 500 }
    );
  }
}