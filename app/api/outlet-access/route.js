import { NextResponse } from "next/server";
import { createOutletToken, OUTLET_COOKIE, outletPinConfigured } from "@/lib/outlet-auth";

export async function POST(request) {
  try {
    if (!outletPinConfigured()) {
      // No PIN required for go-live; the sale dashboard is open.
      return NextResponse.json({ success: true, pinRequired: false });
    }
    const { pin } = await request.json();
    if (typeof pin !== "string" || pin.length > 100 || pin !== process.env.OUTLET_PIN) {
      return NextResponse.json(
        { success: false, message: "Incorrect PIN." },
        { status: 401 }
      );
    }
    const response = NextResponse.json({ success: true });
    response.cookies.set(OUTLET_COOKIE, createOutletToken(pin), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
    return response;
  } catch {
    return NextResponse.json(
      { success: false, message: "Could not verify the PIN." },
      { status: 400 }
    );
  }
}
