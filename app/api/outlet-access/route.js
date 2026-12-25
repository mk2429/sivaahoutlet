import { NextResponse } from "next/server";
import { createOutletToken, OUTLET_COOKIE, outletPinConfigured } from "@/lib/outlet-auth";

export async function POST(request) {
  try {
    if (!outletPinConfigured()) {
      return NextResponse.json(
        { success: false, message: "OUTLET_PIN server par set nahi hai. Mayank ko bolo Vercel me set kare." },
        { status: 500 }
      );
    }
    const { pin } = await request.json();
    if (typeof pin !== "string" || pin.length > 100 || pin !== process.env.OUTLET_PIN) {
      return NextResponse.json(
        { success: false, message: "PIN galat hai." },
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
      { success: false, message: "PIN check nahi ho paya." },
      { status: 400 }
    );
  }
}
