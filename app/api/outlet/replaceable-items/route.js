import { NextResponse } from "next/server";
import { hasOutletAccess } from "@/lib/outlet-auth";
import connectDB from "@/lib/db";
import Sale from "@/app/models/Sale";
import Product from "@/app/models/Product";

// Bike hue pieces ki list — dono exchange flow yahi use karte hain:
// - default (7-Day Replace): last 7 days ke sold items
// - ?scope=all&q=... (Old Silver Exchange): kitna bhi purana sold item,
//   bill number / customer naam / mobile / SKU / item naam se search.
// Jo piece pehle exchange/return ho chuka hai (isReplaced ya piece status
// "sold" nahi hai) woh list me nahi aata.
export async function GET(request) {
  if (!(await hasOutletAccess())) return NextResponse.json({ success: false, error: "Outlet PIN required. Enter it at /outlet-access.", message: "Outlet PIN required." }, { status: 401 });
  try {
    await connectDB();

    const params = new URL(request.url).searchParams;
    const scopeAll = params.get("scope") === "all";
    const q = (params.get("q") || "").trim();

    const filter = {
      status: "completed",
      saleType: { $ne: "wholesale" },
      "customerSnapshot.name": { $not: /^\s*wholesale\s*$/i },
    };
    if (!scopeAll) {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      filter.createdAt = { $gte: sevenDaysAgo };
    } else if (q) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [
        { billNumber: regex },
        { "customerSnapshot.name": regex },
        { "customerSnapshot.whatsappNumber": regex },
        { "items.sku": regex },
        { "items.name": regex },
      ];
    }

    const sales = await Sale.find(filter)
      .sort({ createdAt: -1 })
      .limit(scopeAll ? 100 : 200)
      .lean();

    // Piece asal me abhi "sold" hai ya nahi — exchanged/returned piece
    // dobara exchange nahi hoga, chahe bill par flag miss ho gaya ho.
    const productIds = [
      ...new Set(
        sales.flatMap((sale) =>
          (sale.items || []).map((item) => String(item.productId))
        )
      ),
    ];
    const products = productIds.length
      ? await Product.find({ _id: { $in: productIds } })
          .select("pieces._id pieces.status")
          .lean()
      : [];
    const pieceStatus = new Map();
    for (const product of products) {
      for (const piece of product.pieces || []) {
        pieceStatus.set(String(piece._id), piece.status);
      }
    }

    const items = [];
    const qLower = q.toLowerCase();

    for (const sale of sales) {
      const saleItems = Array.isArray(sale.items) ? sale.items : [];
      const itemsSum = saleItems.reduce(
        (sum, it) => sum + Number(it.finalPrice || 0),
        0
      );

      saleItems.forEach((item, itemIndex) => {
        if (item.isReplaced) return;
        if (pieceStatus.get(String(item.pieceId)) !== "sold") return;

        // Search bill/customer par match hua ho toh us bill ke saare
        // pieces dikhao; SKU/naam search par sirf matching piece.
        if (scopeAll && qLower) {
          const billMatch = [
            sale.billNumber,
            sale.customerSnapshot?.name,
            sale.customerSnapshot?.whatsappNumber,
          ].some((v) => String(v || "").toLowerCase().includes(qLower));
          const itemMatch = [item.sku, item.name].some((v) =>
            String(v || "").toLowerCase().includes(qLower)
          );
          if (!billMatch && !itemMatch) return;
        }

        let creditValue = Math.round(Number(item.finalPrice || 0));
        if (
          itemsSum > 0 &&
          Math.abs(itemsSum - Number(sale.netAmount || 0)) >= 1
        ) {
          creditValue = Math.round(
            (Number(item.finalPrice || 0) / itemsSum) *
              Number(sale.netAmount || 0)
          );
        }

        items.push({
          key: `${sale._id}:${item.pieceId}:${itemIndex}`,
          saleId: String(sale._id),
          billNumber: sale.billNumber,
          saleDate: sale.createdAt,
          customerId: sale.customerId ? String(sale.customerId) : null,
          customerName: sale.customerSnapshot?.name || "Walk-in Customer",
          customerPhone: sale.customerSnapshot?.whatsappNumber || "",
          productId: String(item.productId),
          pieceId: String(item.pieceId),
          name: item.name,
          sku: item.sku || "",
          category: item.category || "",
          batchId: item.batchId || "",
          weight: Number(item.weight || 0),
          listPrice: Number(item.listPrice || 0),
          finalPrice: Number(item.finalPrice || 0),
          creditValue,
        });
      });
    }

    return NextResponse.json({
      success: true,
      items: items.slice(0, 100),
    });
  } catch (error) {
    console.error("Replaceable items fetch error:", error);
    return NextResponse.json(
      { success: false, error: "Could not load sold items." },
      { status: 500 }
    );
  }
}
