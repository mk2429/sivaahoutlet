import { NextResponse } from "next/server";
import connectDB from "@/lib/db";
import { isAdminRequest } from "@/lib/outlet-auth";
import ExchangeEntry from "@/app/models/ExchangeEntry";

// Admin me exchange ka sirf record/history dikhta hai.
// Exchange karna salesperson ka kaam hai — sale dashboard (/sale) ke
// Replace / Exchange section se hota hai, outlet PIN ke saath.

export async function GET() {
  if (!(await isAdminRequest())) {
    return NextResponse.json(
      { success: false, error: "Admin login required." },
      { status: 401 }
    );
  }
  try {
    await connectDB();
    const entries = await ExchangeEntry.find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return NextResponse.json({ success: true, entries });
  } catch (e) {
    console.error("Exchange history error:", e);
    return NextResponse.json(
      { success: false, error: e.message || "Could not load history." },
      { status: 500 }
    );
  }
}

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      error:
        "Exchanges cannot be completed from Admin. Use Replace / Exchange on the sale dashboard (/sale).",
    },
    { status: 405 }
  );
}
