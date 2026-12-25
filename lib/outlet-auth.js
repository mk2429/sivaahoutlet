import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyAdminToken } from "./admin-auth";

// POS / salesperson access admin se alag hai.
// - Admin cookie hamesha chalega.
// - OUTLET_PIN env set ho toh salesperson ko ek baar /outlet-access par
//   PIN daalna hoga; cookie 30 din chalegi. Admin password staff ko
//   dene ki zaroorat nahi, aur PIN se admin nahi khulta.
// - OUTLET_PIN set na ho toh purana flow chalta rahega (live tootega nahi),
//   lekin customer data tab tak khula hai — go-live se pehle Vercel me
//   OUTLET_PIN zaroor set karo.

export const OUTLET_COOKIE = "sivaah_outlet_access";

export function outletPinConfigured() {
  return Boolean(process.env.OUTLET_PIN);
}

export function createOutletToken(pin) {
  return createHmac("sha256", String(pin))
    .update("sivaah-outlet-session")
    .digest("hex");
}

export function verifyOutletToken(token) {
  const pin = process.env.OUTLET_PIN;
  if (!pin || typeof token !== "string") return false;
  const expected = Buffer.from(createOutletToken(pin));
  const received = Buffer.from(token);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

// true = access hai. OUTLET_PIN na ho toh transition ke liye true.
export async function hasOutletAccess() {
  if (!outletPinConfigured()) return true;
  const cookieStore = await cookies();
  if (verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value)) return true;
  return verifyOutletToken(cookieStore.get(OUTLET_COOKIE)?.value);
}

export async function isAdminRequest() {
  const cookieStore = await cookies();
  return verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value);
}
