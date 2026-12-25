import OutletMonthClose from "../app/models/OutletMonthClose.js";

// Month-lock (sole-truth rule):
// Once a month is closed (OutletMonthClose status "closed"), no financial
// entry dated in that month — or any earlier month — may be created,
// voided or cancelled. A later closed month also locks earlier months,
// because changing an earlier month would break the closed month's opening.
// Corrections go in the current open month instead.
// Draft / reopened months are NOT locked. Reads and the monthly-closing
// route itself never call this helper.

export function monthKeyForDate(value) {
  if (typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return value;
  }

  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}`;
}

// Returns a clear error message string if the given date/month falls in a
// closed month, otherwise null. Caller must have connected to the DB first.
// Invalid dates return null so each route's own date validation reports them.
export async function monthLockError(value, { session } = {}) {
  const entryMonthKey = monthKeyForDate(value);

  if (!entryMonthKey) return null;

  const query = OutletMonthClose.findOne({
    status: "closed",
    monthKey: { $gte: entryMonthKey },
  })
    .sort({ monthKey: 1 })
    .select("monthKey")
    .lean();

  if (session) query.session(session);

  const closed = await query;

  if (!closed) return null;

  return (
    `${entryMonthKey} ka mahina band (closed) hai — is date me entry, ` +
    `void ya cancel nahi ho sakta. Correction current khule mahine ` +
    `ki date se karo. (Month ${closed.monthKey} is closed; ` +
    `backdated entries are not allowed.)`
  );
}
