import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyAdminToken } from "./admin-auth";

// Salesperson (POS) access is separate from admin access.
// - The admin cookie always works.
// - No PIN is required by default (owner decision for go-live): if
//   OUTLET_PIN is not set, the sale dashboard is open and only the
//   admin area stays password-protected.
// - If OUTLET_PIN is set later, salespeople enter it once at
//   /outlet-access; the cookie lasts 30 days and never opens admin.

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

export async function hasOutletAccess() {
  const cookieStore = await cookies();
  if (verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value)) return true;
  if (!outletPinConfigured()) return true;
  return verifyOutletToken(cookieStore.get(OUTLET_COOKIE)?.value);
}

export async function isAdminRequest() {
  const cookieStore = await cookies();
  return verifyAdminToken(cookieStore.get("sivaah_admin_access")?.value);
}
