import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyAdminToken } from "./admin-auth";

// POS / salesperson access admin se alag hai.
// - Admin cookie hamesha chalega.
// - OUTLET_PIN env set ho toh salesperson ko ek baar /outlet-access par
//   PIN daalna hoga; cookie 30 din chalegi. Admin password staff ko
//   dene ki zaroorat nahi, aur PIN se admin nahi khulta.
// - OUTLET_PIN set na ho toh production me fail-closed: sirf admin cookie
//   chalegi, salesperson access band. Dev me transition ke liye khula hai.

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

// true = access hai. OUTLET_PIN na ho toh production me fail-closed
// (admin cookie phir bhi chalegi); dev me transition ke liye khula.
export async function hasOutletAccess() {
  const cookieStore = await cookies();
  if (verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value)) return true;
  if (!outletPinConfigured()) return process.env.NODE_ENV !== "production";
  return verifyOutletToken(cookieStore.get(OUTLET_COOKIE)?.value);
}

export async function isAdminRequest() {
  const cookieStore = await cookies();
  return verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value);
}
