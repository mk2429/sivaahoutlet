import { NextResponse } from "next/server";
import { hasOutletAccess } from "../../../../lib/outlet-auth";
import mongoose from "mongoose";

import connectDB from "../../../../lib/db";

import Product from "../../../models/Product";
import Customer from "../../../models/Customer";
import Discount from "../../../models/Discount";

// Ek hi selling price har jagah: lib/pricing calculatePiecePricing
// (dashboard wala sp). Pehle yahan 15% wala alag formula tha, isliye
// sale page par ₹1,699 aur dashboard par ₹1,799 dikhta tha.
import {
  decodeBatchId,
  calculatePiecePricing,
  calculateSellingBreakdown,
} from "../../../../lib/pricing";

export async function GET() {
  if (!(await hasOutletAccess())) return NextResponse.json({ success: false, error: "Outlet PIN chahiye. /outlet-access par PIN daalo.", message: "Outlet PIN chahiye." }, { status: 401 });
  try {
    await connectDB();

    const [customers, products, discounts, rateDoc] = await Promise.all([
      Customer.find({}).sort({ name: 1 }).limit(2000).lean(),

      Product.find({ active: { $ne: false } }).lean(),

      Discount.find({ active: true }).sort({ name: 1 }).lean(),

      mongoose.connection.db
        .collection("silverrates")
        .findOne({ metal: "silver" }),
    ]);

    const silverRate = Number(rateDoc?.ratePerGram || 0);
    const pieces = [];

    for (const product of products) {
      for (const piece of product.pieces || []) {
        if (piece.status !== "inStock") continue;

        const batch = decodeBatchId(piece.batchId);

        if (!batch || silverRate <= 0) continue;

        const weight = Number(piece.weight || 0);

        if (!Number.isFinite(weight) || weight <= 0) continue;

        const pricing = calculatePiecePricing({
          weight,
          batch,
          currentSilverRate: silverRate,
        });
        const listPrice = pricing.sp;

        if (!listPrice) continue;

        // Exchange making = selling breakup ke components
        // (Craftsmanship + Rhodium Plating). Batch labour cost
        // salesperson ko kabhi nahi bhejte.
        const breakup = calculateSellingBreakdown({
          price: listPrice,
          weight,
          silverRateInclusive: silverRate,
        });

        pieces.push({
          productId: String(product._id),
          pieceId: String(piece._id),
          name: product.name,
          sku: product.sku || "",
          category: product.category || "",
          image: product.image || product.images?.[0] || "",
          batchId: piece.batchId,
          weight,
          listPrice,
          sellingMakingTotal: breakup.totalMaking,
          craftsmanship: breakup.craftsmanship,
          plating: breakup.plating,
        });
      }
    }

    return NextResponse.json({
      customers: customers.map((customer) => ({
        _id: String(customer._id),
        name: customer.name || "",
        whatsappNumber: customer.whatsappNumber || "",
        address: customer.address || "",
        walletBalance: Number(customer.walletBalance || 0),
        exchangeCreditGrams: Number(customer.exchangeCreditGrams || 0),
      })),

      pieces,

      discounts: discounts.map((discount) => ({
        _id: String(discount._id),
        name: discount.name || "",
        type: discount.type || "percentage",
        value: Number(discount.value || 0),
        applicability: discount.applicability || "all",
        categories: discount.categories || [],
        skus: discount.skus || [],
        minBillAmount: Number(discount.minBillAmount || 0),
        minWeightGrams: Number(discount.minWeightGrams || 0),
        startDate: discount.startDate || null,
        endDate: discount.endDate || null,
      })),

      silverRate,
    });
  } catch (error) {
    console.error("Sale options error:", error);

    return NextResponse.json(
      { error: "Unable to load sale options." },
      { status: 500 }
    );
  }
}