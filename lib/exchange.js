// Exchange hisaab — Sivaah Offline Policies (sivaah.in/offline-policies)
// + Mayank ki bill line. UI aur API dono yahi formula use karte hain.
//
// Policy:
// - Exchange only hai, cash buyback NAHI. Credit cash me nahi milta,
//   dusre ko transfer nahi hota, bacha credit agli khareed me carry
//   forward hota hai (wallet grams).
// - Credit = pure silver content. 925 me 92.5% pure silver hai:
//   10g purana item = 9.25g credit. Sirf 925 lete/bechte hain,
//   isliye purity fixed 92.5 hai — koi purity box/input nahi.
//   Stones / non-silver weight pehle minus hota hai.
// - Mayank ka niyam (25 Dec 2026): paise minus karo. Purane silver
//   ki value aaj ke system rate par nikalo aur naye item ki poori
//   keemat (GST sahit) me se minus kar do.
//   Customer dega = Naya item price − (credit grams x aaj ka rate).
// - Bacha paisa wallet rupees me carry forward, cash nahi.
// - Sirf Sivaah se kharida 925, original invoice zaroori, reasonable
//   condition, selected products. Discount + split payment chalega (Mayank 25 Dec),
//   exchange reverse nahi hota.
// - 7 din exchange (Mayank ki bill line, page par nahi hai): 7 din ke
//   andar bina pehna item bill ke saath full value par badla jata hai.
//
// Rate basis: system me ek hi rate store hota hai (photo me ₹152/g),
// woh GST-sahit hai. Selling breakup me silver value GST-bina dikhti
// hai: ₹152/1.03 = ₹147.57/g, 4.5g x ₹147.57 = ₹664. Isliye breakup
// ka silver ₹664 hai, rate alag nahi hai. Exchange me purana silver
// GST-sahit keemat me se minus hota hai, isliye credit bhi usi
// GST-sahit system rate (₹152) par banta hai — ek hi rate har jagah.
// Example: naya ₹1,799, purana 3.6g -> credit 3.330g x ₹152 =
//   ₹506.16 minus, customer dega ₹1,292.84 (bill ₹1,293 round).

export const BILL_TERMS_LINE = "7 Days Exchange, Terms & Conditions Apply";

export const BILL_PLATING_LINE =
  "6 Month Plating Warranty · Lifetime Replating ₹199/piece";

export const BILL_TERMS = [
  "Unworn items may be exchanged within 7 days with the original invoice.",
  "Thereafter, the pure-silver value of the old item at today's rate is deducted from the new item price (92.5% for 925 silver — 9.25g pure silver for 10g).",
  "Exchange credit is not payable in cash or transferable; any surplus will be carried forward. Exchanges are final.",
  "6-month plating warranty; thereafter, lifetime replating is ₹199 per piece. Full policy: sivaah.in/offline-policies",
];

export const round2 = (v) =>
  Math.round((Number(v) || 0) * 100 + Number.EPSILON) / 100;
export const round3 = (v) =>
  Math.round((Number(v) || 0) * 1000 + Number.EPSILON) / 1000;

// Sirf 925 silver lete/bechte hain — purity fixed hai, input nahi.
export const SILVER_PURITY = 92.5;

// Purane item se credit grams.
// netSilverWeight = kul weight − stones/non-silver weight
// creditGrams = netSilverWeight x 92.5%
export function calculateCreditGrams({ weight, nonSilverWeight = 0 }) {
  const netSilverWeight = round3(
    Math.max(0, (Number(weight) || 0) - (Number(nonSilverWeight) || 0))
  );
  const creditGrams = round3((netSilverWeight * SILVER_PURITY) / 100);
  return { netSilverWeight, creditGrams };
}

// Lifetime exchange ka poora hisaab — paise minus wala niyam.
// walletGramsUsed: pehle ka bacha gram credit, woh bhi aaj ke rate
// par paise me badal kar minus hota hai.
// Surplus (credit naye item se zyada) wallet rupees me jata hai.
export function calculateLifetimeExchange({
  creditGrams,
  walletGramsUsed = 0,
  newItemPrice,
  discountAmount = 0,
  silverRate,
}) {
  const rate = Number(silverRate) || 0;
  const subtotal = round2(Number(newItemPrice) || 0);
  const discount = round2(Math.min(subtotal, Math.max(0, Number(discountAmount) || 0)));
  const price = round2(subtotal - discount);
  const creditValue = round2((Number(creditGrams) || 0) * rate);
  const walletCreditValue = round2((Number(walletGramsUsed) || 0) * rate);
  const totalMinus = round2(creditValue + walletCreditValue);
  return {
    subtotal,
    discountAmount: discount,
    newItemPrice: price,
    silverRate: rate,
    creditGrams: round3(Number(creditGrams) || 0),
    creditValue,
    walletGramsUsed: round3(Number(walletGramsUsed) || 0),
    walletCreditValue,
    totalMinus,
    payableByCustomer: round2(Math.max(0, price - totalMinus)),
    surplusRupees: round2(Math.max(0, totalMinus - price)),
  };
}

// 7-din ki seema IST calendar dinon me hai, server ke timezone me
// nahi: bill wala IST din aur aaj ke IST din ka antar <= 7 ho to
// andar hai. (Server UTC par chale to purana setHours(0,0,0,0)
// seema ko 5:30 ghante idhar-udhar kar deta tha — raat ke bill
// galat din me gin jate the.)
function indiaDayNumber(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)])
  );
  return (
    Date.UTC(values.year, values.month - 1, values.day) / 86400000
  );
}

export function isWithinSevenDays(saleDate, now = new Date()) {
  const start = new Date(saleDate);
  const current = new Date(now);
  if (Number.isNaN(start.getTime()) || Number.isNaN(current.getTime())) {
    return false;
  }
  return indiaDayNumber(current) - indiaDayNumber(start) <= 7;
}
