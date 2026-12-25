import mongoose from "mongoose";
import Salesperson from "@/app/models/Salesperson";

const normalize = (value) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/**
 * Resolve the salesperson for a new bill by ID first, then by exact
 * normalized name for older clients. Returns null when no active
 * salesperson matches, so callers can reject the bill clearly.
 */
export async function resolveSalesperson({ salespersonId, salespersonName } = {}) {
  let person = null;

  if (salespersonId && mongoose.Types.ObjectId.isValid(salespersonId)) {
    person = await Salesperson.findOne({
      _id: salespersonId,
      isActive: { $ne: false },
    }).lean();
  }

  if (!person && normalize(salespersonName)) {
    const candidates = await Salesperson.find({ isActive: { $ne: false } })
      .select("uniqueId name")
      .lean();
    person =
      candidates.find(
        (candidate) => normalize(candidate.name) === normalize(salespersonName)
      ) || null;
  }

  if (!person) return null;

  return {
    salespersonId: person._id,
    salespersonUniqueId: person.uniqueId || "",
    salespersonName: String(person.name || "").trim(),
  };
}

export function salespersonSaleMatch(person) {
  const name = normalize(person?.name);
  return {
    status: { $ne: "cancelled" },
    $or: [
      { salespersonId: person?._id },
      {
        $and: [
          {
            $or: [
              { salespersonId: { $exists: false } },
              { salespersonId: null },
            ],
          },
          {
            $expr: {
              $eq: [
                {
                  $toLower: {
                    $trim: { input: { $ifNull: ["$salespersonName", ""] } },
                  },
                },
                name,
              ],
            },
          },
        ],
      },
    ],
  };
}
