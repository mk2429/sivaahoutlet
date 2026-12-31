import { NextResponse } from "next/server";

import connectDB from "@/lib/db";
import Product from "@/app/models/Product";


// Read-only: list every physically available piece for a manual stock check.
// This endpoint never changes stock.
export async function GET() {
  try {
    await connectDB();
    const products = await Product.find({ active: { $ne: false } })
      .select("sku name category image pieces")
      .lean();

    const pieces = [];
    for (const p of products) {
      for (const piece of p.pieces || []) {
        if (piece.status !== "inStock") continue;
        pieces.push({
          id: String(piece._id),
          sku: p.sku || "",
          name: p.name || "",
          category: p.category || "Uncategorised",
          image: p.image || "",
          weight: Number(piece.weight || 0),
          batchId: piece.batchId || "",
          receivedAt: piece.receivedAt || null,
        });
      }
    }
    pieces.sort((a, b) =>
      a.category.localeCompare(b.category) ||
      a.name.localeCompare(b.name) ||
      a.sku.localeCompare(b.sku) ||
      b.weight - a.weight
    );

    return NextResponse.json({
      success: true,
      pieces,
      totalPieces: pieces.length,
      totalGrams: Number(pieces.reduce((s, x) => s + x.weight, 0).toFixed(3)),
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error?.message || "Could not load stock" },
      { status: 500 }
    );
  }
}
