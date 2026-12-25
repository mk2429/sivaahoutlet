import { NextResponse } from "next/server";
import { hasOutletAccess } from "@/lib/outlet-auth";
import connectDB from "@/lib/db";
import Salesperson from "@/app/models/Salesperson";

export async function GET() {
  if (!(await hasOutletAccess())) return NextResponse.json({ success: false, error: "Outlet PIN required. Enter it at /outlet-access.", message: "Outlet PIN required." }, { status: 401 });
  try {
    await connectDB();

    // Sirf active salespersons sale dropdown me; legacy records
    // (isActive field hi nahi) active maane jayenge.
    const salespersons = await Salesperson.find({ isActive: { $ne: false } })
      .select("uniqueId name")
      .sort({ name: 1 })
      .lean();

    return NextResponse.json({
      salespersons: salespersons.map((person) => ({
        id: String(person._id),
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