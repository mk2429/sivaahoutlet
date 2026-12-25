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
// - Customer deta hai: naye item ke FULL weight ki making
//   + balance weight (naya weight − credit grams) ki silver value
//   aaj ke rate par + GST.
// - Sirf Sivaah se kharida 925, original invoice zaroori, reasonable
//   condition, selected products, discount ke saath combine nahi,
//   exchange reverse nahi hota.
// - 7 din exchange (Mayank ki bill line, page par nahi hai): 7 din ke
//   andar bina pehna item bill ke saath full value par badla jata hai.
//
// Making = naye item ke selling-price breakup wale components
// (Craftsmanship + Rhodium Plating), batch labour cost NAHI.
// Example: purana 3.6g, naya 4.5g (SP ₹1,799 = Silver ₹664 +
//   Craftsmanship ₹865 + Plating ₹216 + GST ₹54), rate ₹152/g
//   credit = 3.330g, balance = 1.170g x ₹152 = ₹177.84
//   making = ₹865 + ₹216 = ₹1,081, kul GST-bina = ₹1,258.84,
//   + GST 3% ₹37.77 = ₹1,296.61 (bill ₹1,297 round).

export const BILL_TERMS_LINE = "7 Days Exchange, Terms & Conditions Apply";

export const BILL_PLATING_LINE =
  "6 Month Plating Warranty · Lifetime Replating ₹199/piece";

export const BILL_TERMS_HINGLISH = [
  "7 din ke andar bina pehna hua item original bill ke saath badla ja sakta hai.",
  "Uske baad exchange par purane item ke pure silver ka credit milta hai (925 par 92.5% — 10g par 9.25g). Naye item ki poori making + balance silver ki keemat aaj ke rate par + GST lagega.",
  "Exchange credit cash me nahi milta aur transfer nahi hota; bacha credit agli khareed me chalega. Exchange final hai, reverse nahi hota.",
  "6 month plating warranty hai; uske baad lifetime replating ₹199/piece. Poori policy: sivaah.in/offline-policies",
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

// Lifetime exchange ka poora hisaab.
// walletGramsUsed: pehle ka bacha credit jo is baar istemal ho raha hai.
export function calculateLifetimeExchange({
  creditGrams,
  walletGramsUsed = 0,
  newItemWeight,
  // Selling-price breakup ke making components ka kul
  // (Craftsmanship + Rhodium Plating). Batch labour cost kabhi nahi.
  makingTotal: sellingMakingTotal,
  craftsmanship = 0,
  plating = 0,
  silverRate,
  gstRate = 3,
}) {
  const totalCreditGrams = round3(
    (Number(creditGrams) || 0) + (Number(walletGramsUsed) || 0)
  );
  const newWeight = Number(newItemWeight) || 0;
  const balanceGrams = round3(Math.max(0, newWeight - totalCreditGrams));
  const surplusGrams = round3(Math.max(0, totalCreditGrams - newWeight));
  const makingTotal = round2(Number(sellingMakingTotal) || 0);
  const balanceSilverValue = round2(balanceGrams * (Number(silverRate) || 0));
  const payableExGst = round2(makingTotal + balanceSilverValue);
  const gstAmount = round2((payableExGst * gstRate) / 100);
  return {
    totalCreditGrams,
    balanceGrams,
    surplusGrams, // wallet me carry forward
    craftsmanship: round2(Number(craftsmanship) || 0),
    plating: round2(Number(plating) || 0),
    makingTotal,
    balanceSilverValue,
    payableExGst,
    gstRate,
    gstAmount,
    payableByCustomer: round2(payableExGst + gstAmount),
  };
}

export function isWithinSevenDays(saleDate, now = new Date()) {
  const start = new Date(saleDate);
  if (Number.isNaN(start.getTime())) return false;
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  sevenDaysAgo.setHours(0, 0, 0, 0);
  return start >= sevenDaysAgo;
}
