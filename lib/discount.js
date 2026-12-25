// Discount date/SKU helpers.
//
// Admin form se endDate sirf date (YYYY-MM-DD) aati hai. Uska matlab hai
// woh poora din IST me valid — raat 11:59:59 IST tak, UTC midnight
// (subah 5:30 IST) par khatm nahi.
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function parseDiscountEndDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (DATE_ONLY.test(text)) {
    const date = new Date(`${text}T23:59:59.999+05:30`);
    // 2026-02-30 jaisi galat date aage roll ho jati hai — invalid mano.
    const istDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
    return istDay === text ? date : new Date(NaN);
  }
  return new Date(value);
}

// Purane saved discounts me endDate UTC midnight par hai (date-only ko
// new Date() se save kiya gaya tha). Use bhi usi IST din ke end tak
// valid mano, taaki bina re-save kiye purana discount sahi chale.
// Naye records pehle se 23:59:59.999 IST par save hote hain.
export function discountEndInstant(endDate) {
  if (!endDate) return null;
  const date = new Date(endDate);
  if (Number.isNaN(date.getTime())) return null;
  const isUtcMidnight =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;
  if (!isUtcMidnight) return date;
  const day = date.toISOString().slice(0, 10);
  return new Date(`${day}T23:59:59.999+05:30`);
}

export function isDiscountExpired(discount, now = new Date()) {
  const end = discountEndInstant(discount?.endDate);
  return Boolean(end && end < now);
}

// SKU match case-insensitive: discount me SKU uppercase save hota hai,
// product SKU mixed-case ho sakta hai.
export function discountSkuMatches(skus, sku) {
  const target = String(sku || "").trim().toUpperCase();
  if (!target) return false;
  return (skus || []).some(
    (value) => String(value || "").trim().toUpperCase() === target
  );
}
