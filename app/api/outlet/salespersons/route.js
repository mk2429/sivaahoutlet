import { NextResponse } from "next/server";
import { hasOutletAccess } from "@/lib/outlet-auth";
import connectDB from "@/lib/db";
import Salesperson from "@/app/models/Salesperson";

export async function GET() {
  if (!(await hasOutletAccess())) return NextResponse.json({ success: false, error: "Outlet PIN chahiye. /outlet-access par PIN daalo.", message: "Outlet PIN chahiye." }, { status: 401 });
  try {
    await connectDB();

    const salespersons = await Salesperson.find({})
      .select("uniqueId name")
      .sort({ name: 1 })
      .lean();

    return NextResponse.json({
      salespersons: salespersons.map((person) => ({
        uniqueId: person.uniqueId,
        name: person.name || "",
      })),
    });
  } catch (error) {
    console.error("Outlet salesperson fetch error:", error);

    return NextResponse.json(
      { error: "Unable to fetch salespersons." },
      { status: 500 }
    );
  }
}