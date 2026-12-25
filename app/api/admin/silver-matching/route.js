
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { monthKeyForDate, monthLockError } from "@/lib/month-lock";

import JewelleryLedger from "@/app/models/JewelleryLedger";
import SilverMatch from "@/app/models/SilverMatch";
import Sale from "@/app/models/Sale";

async function authorized() {
    try {
        const token = (await cookies()).get("sivaah_admin_access")?.value;
        return token ? Boolean(await verifyAdminToken(token)) : false;
    } catch {
        return false;
    }
}

function error(message, status = 400) {
    return NextResponse.json(
        { success: false, message },
        { status }
    );
}

// Convert grams to integer milligrams for accurate calculations.
function toMilligrams(value) {
    return Math.round(Number(value || 0) * 1000);
}

function fromMilligrams(value) {
    return Number((value / 1000).toFixed(3));
}

// Calendar day in India time. Same-day rule: stock received on the
// same day as a sale can replace that sale, whatever the time order.
function indiaDayKey(date) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date(date));
}

export async function GET() {
    if (!(await authorized())) {
        return error("Unauthorized", 401);
    }

    try {
        await connectDB();

        // 1. Get all active confirmed matches.
        const matches = await SilverMatch.find({
            status: "confirmed",
        })
            .select(
                "saleLedgerEntryId replacementLedgerEntryId matchedGrams"
            )
            .lean();

        // Calculate already matched weight against each ledger entry.
        const matchedSaleMap = new Map();
        const matchedReplacementMap = new Map();

        for (const match of matches) {
            const saleId = String(match.saleLedgerEntryId);
            const replacementId = String(match.replacementLedgerEntryId);
            const grams = toMilligrams(match.matchedGrams);

            matchedSaleMap.set(
                saleId,
                (matchedSaleMap.get(saleId) || 0) + grams
            );

            matchedReplacementMap.set(
                replacementId,
                (matchedReplacementMap.get(replacementId) || 0) + grams
            );
        }

        // 2. Find valid completed sales.
        const saleEntries = await JewelleryLedger.find({
            movementType: "sale",
            direction: "out",
            isVoided: false,
            saleId: { $ne: null },
        })
            .sort({ entryDate: 1, createdAt: 1 })
            .lean();

        const saleIds = [
            ...new Set(saleEntries.map((entry) => String(entry.saleId))),
        ];

        const sales = await Sale.find({
            _id: { $in: saleIds },
            status: "completed",
        })
            .select("_id billNumber silverRateAtSale createdAt")
            .lean();

        const salesMap = new Map(
            sales.map((sale) => [String(sale._id), sale])
        );

        // 3. Build the unmatched sales queue (FIFO).
        const unmatchedSales = [];

        for (const entry of saleEntries) {
            const sale = salesMap.get(String(entry.saleId));

            if (!sale) continue;

            const totalMilligrams = toMilligrams(entry.weight);
            const matchedMilligrams =
                matchedSaleMap.get(String(entry._id)) || 0;

            const remainingMilligrams =
                totalMilligrams - matchedMilligrams;

            if (remainingMilligrams <= 0) continue;

            unmatchedSales.push({
                saleLedgerEntryId: String(entry._id),
                saleId: String(sale._id),
                billNumber: sale.billNumber,
                pieceId: entry.pieceId
                    ? String(entry.pieceId)
                    : null,
                productId: entry.productId
                    ? String(entry.productId)
                    : null,
                productName: entry.productName,
                sku: entry.sku,
                batchId: entry.batchId,
                saleDate: entry.entryDate,
                totalGrams: fromMilligrams(totalMilligrams),
                matchedGrams: fromMilligrams(matchedMilligrams),
                remainingGrams: fromMilligrams(remainingMilligrams),
                saleSilverRatePerGram: Number.isFinite(Number(sale.silverRateAtSale))
                    ? Number(sale.silverRateAtSale)
                    : 0,
                // POST skips sales without a positive rate; preview must too.
                rateAvailable:
                    Number.isFinite(Number(sale.silverRateAtSale)) &&
                    Number(sale.silverRateAtSale) > 0,
            });
        }

        // 4. Find eligible replacement stock receipts.
        // Opening stock, adjustments and customer returns are excluded.
        const replacementEntries = await JewelleryLedger.find({
            movementType: "stock_in",
            direction: "in",
            isVoided: false,
        })
            .sort({ entryDate: 1, createdAt: 1 })
            .lean();

        const availableReplacementStock = [];

        for (const entry of replacementEntries) {
            const totalMilligrams = toMilligrams(entry.weight);

            const matchedMilligrams =
                matchedReplacementMap.get(String(entry._id)) || 0;

            const remainingMilligrams =
                totalMilligrams - matchedMilligrams;

            if (remainingMilligrams <= 0) continue;

            availableReplacementStock.push({
                replacementLedgerEntryId: String(entry._id),
                pieceId: entry.pieceId
                    ? String(entry.pieceId)
                    : null,
                productId: entry.productId
                    ? String(entry.productId)
                    : null,
                productName: entry.productName,
                sku: entry.sku,
                batchId: entry.batchId,
                receivedDate: entry.entryDate,
                totalGrams: fromMilligrams(totalMilligrams),
                matchedGrams: fromMilligrams(matchedMilligrams),
                remainingGrams: fromMilligrams(remainingMilligrams),
                replacementSilverRatePerGram:
                    entry.sourceSilverRate === null ||
                    entry.sourceSilverRate === undefined
                        ? null
                        : Number(entry.sourceSilverRate),
                labourPerGram:
                    entry.labourPerGram === null ||
                    entry.labourPerGram === undefined
                        ? null
                        : Number(entry.labourPerGram),
                // Zero rate is NOT eligible: POST skips rate <= 0 receipts,
                // so preview/summary must treat 0 the same way.
                rateAvailable:
                    entry.sourceSilverRate !== null &&
                    entry.sourceSilverRate !== undefined &&
                    Number.isFinite(Number(entry.sourceSilverRate)) &&
                    Number(entry.sourceSilverRate) > 0,
            });
        }

        // Band mahine ki receipt ka match usi mahine me date hoga,
        // isliye woh allocation confirm nahi ho sakta. Preview/simulation
        // me use shamil mat karo (POST bhi use skip karke report karta
        // hai) — warna preview woh grams dikhayega jo match honge hi nahi.
        const closedMonthByKey = new Map();
        for (const item of availableReplacementStock) {
            const key = monthKeyForDate(item.receivedDate);
            item.monthKey = key;
            if (!closedMonthByKey.has(key)) {
                closedMonthByKey.set(
                    key,
                    Boolean(await monthLockError(item.receivedDate))
                );
            }
            item.closedMonth = closedMonthByKey.get(key);
        }
        const skippedClosedMonthReceipts = availableReplacementStock.filter(
            (item) => item.closedMonth && item.rateAvailable
        );

        // 5. Summary.
        const totalUnmatchedMilligrams = unmatchedSales.reduce(
            (sum, item) => sum + toMilligrams(item.remainingGrams),
            0
        );

        const totalReplacementMilligrams = availableReplacementStock.reduce(
            (sum, item) => sum + toMilligrams(item.remainingGrams),
            0
        );

        const rateValidReplacementMilligrams =
            availableReplacementStock
                .filter((item) => item.rateAvailable)
                .reduce(
                    (sum, item) => sum + toMilligrams(item.remainingGrams),
                    0
                );

        // Eligibility from simulation, not a raw sum: run the same FIFO
        // the POST runs (positive rates only, same-day rule, a receipt
        // only matches sales already queued — leftover receipt grams do
        // not carry forward to later sales). eligibleReplacementGrams is
        // therefore the grams that would actually match right now.
        const simEvents = [
            ...unmatchedSales
                .filter((item) => item.rateAvailable)
                .map((item) => ({
                    type: "sale",
                    date: new Date(item.saleDate),
                    remainingMg: toMilligrams(item.remainingGrams),
                })),
            ...availableReplacementStock
                .filter((item) => item.rateAvailable && !item.closedMonth)
                .map((item) => ({
                    type: "receipt",
                    date: new Date(item.receivedDate),
                    remainingMg: toMilligrams(item.remainingGrams),
                })),
        ].sort((a, b) => {
            const dayDifference = indiaDayKey(a.date).localeCompare(indiaDayKey(b.date));
            if (dayDifference !== 0) return dayDifference;
            if (a.type !== b.type) return a.type === "sale" ? -1 : 1;
            return a.date.getTime() - b.date.getTime();
        });

        const simQueue = [];
        let simulatedMatchedMilligrams = 0;

        for (const event of simEvents) {
            if (event.type === "sale") {
                simQueue.push(event);
                continue;
            }
            let receiptRemainingMg = event.remainingMg;
            while (receiptRemainingMg > 0 && simQueue.length > 0) {
                const matchedMg = Math.min(simQueue[0].remainingMg, receiptRemainingMg);
                if (matchedMg <= 0) {
                    simQueue.shift();
                    continue;
                }
                simQueue[0].remainingMg -= matchedMg;
                receiptRemainingMg -= matchedMg;
                simulatedMatchedMilligrams += matchedMg;
                if (simQueue[0].remainingMg === 0) simQueue.shift();
            }
        }

        const simulatedRemainingMilligrams = simQueue.reduce(
            (sum, item) => sum + item.remainingMg,
            0
        );
        const eligibleReplacementMilligrams = simulatedMatchedMilligrams;

        const matchHistoryDocs = await SilverMatch.find({})
            .sort({ matchDate: -1, createdAt: -1 })
            .limit(100)
            .lean();
        const historySaleIds = [...new Set(matchHistoryDocs.map(m=>String(m.saleId)))];
        const historySales = historySaleIds.length ? await Sale.find({_id:{$in:historySaleIds}}).select("_id billNumber").lean() : [];
        const historyBill = new Map(historySales.map(sale=>[String(sale._id), sale.billNumber]));
        const matchHistory = matchHistoryDocs.map(m=>({...m, _id:String(m._id), saleId:String(m.saleId), pieceId:String(m.pieceId), saleLedgerEntryId:String(m.saleLedgerEntryId), replacementLedgerEntryId:String(m.replacementLedgerEntryId), billNumber: historyBill.get(String(m.saleId)) || ""}));

        return NextResponse.json({
            success: true,
            matchHistory,
            summary: {
                unmatchedSalesCount: unmatchedSales.length,
                replacementEntriesCount:
                    availableReplacementStock.length,
                totalUnmatchedGrams:
                    fromMilligrams(totalUnmatchedMilligrams),
                totalReplacementGrams:
                    fromMilligrams(totalReplacementMilligrams),
                // Simulation-usable grams (see above), not raw stock sum.
                eligibleReplacementGrams:
                    fromMilligrams(eligibleReplacementMilligrams),
                rateValidReplacementGrams:
                    fromMilligrams(rateValidReplacementMilligrams),
                simulatedMatchedGrams:
                    fromMilligrams(simulatedMatchedMilligrams),
                simulatedRemainingUnmatchedGrams:
                    fromMilligrams(simulatedRemainingMilligrams),
                skippedSalesWithoutRate: unmatchedSales.filter(
                    (item) => !item.rateAvailable
                ).length,
                skippedReceiptsWithoutRate: availableReplacementStock.filter(
                    (item) => !item.rateAvailable
                ).length,
                skippedClosedMonthReceipts: skippedClosedMonthReceipts.length,
                skippedClosedMonthGrams: fromMilligrams(
                    skippedClosedMonthReceipts.reduce(
                        (sum, item) => sum + toMilligrams(item.remainingGrams),
                        0
                    )
                ),
                closedMonths: [
                    ...new Set(
                        skippedClosedMonthReceipts.map((item) => item.monthKey)
                    ),
                ],
                insufficientReplacementStock:
                    simulatedRemainingMilligrams > 0,
            },
            unmatchedSales,
            availableReplacementStock,
            note: "Same-day rule: stock received on the same day as a sale can match that sale. Read-only preview; no matches created yet.",
        });
    } catch (e) {
        console.error("Silver matching GET error:", e);

        return error(
            "Unable to load silver matching data.",
            500
        );
    }
}


export async function POST() {
    if (!(await authorized())) {
        return error("Unauthorized", 401);
    }

    let session = null;
    let lockOwner = null;
    let lockAcquired = false;

    try {
        await connectDB();

        // Prevent two matching requests from running simultaneously.
        lockOwner = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

        const lockCollection =
            mongoose.connection.collection("silverMatchingLocks");

        const now = new Date();

        try {
            const lockResult = await lockCollection.updateOne(
                {
                    _id: "global",
                    $or: [
                        { lockedUntil: { $lte: now } },
                        { lockedUntil: { $exists: false } },
                    ],
                },
                {
                    $set: {
                        owner: lockOwner,
                        lockedUntil: new Date(now.getTime() + 120000),
                    },
                },
                { upsert: true }
            );

            lockAcquired =
                lockResult.modifiedCount === 1 ||
                lockResult.upsertedCount === 1;
        } catch (lockError) {
            if (lockError.code === 11000) {
                return error(
                    "Another silver matching operation is running. Please try again.",
                    409
                );
            }

            throw lockError;
        }

        if (!lockAcquired) {
            return error(
                "Another silver matching operation is running.",
                409
            );
        }

        session = await mongoose.startSession();

        let result = null;

        await session.withTransaction(async () => {
            // 1. Load existing confirmed matches.
            const existingMatches = await SilverMatch.find({
                status: "confirmed",
            })
                .session(session)
                .lean();

            const matchedSales = new Map();
            const matchedReceipts = new Map();

            function addMatched(map, id, grams) {
                const key = String(id);
                map.set(
                    key,
                    (map.get(key) || 0) + Math.round(grams * 1000)
                );
            }

            for (const match of existingMatches) {
                addMatched(
                    matchedSales,
                    match.saleLedgerEntryId,
                    match.matchedGrams
                );

                addMatched(
                    matchedReceipts,
                    match.replacementLedgerEntryId,
                    match.matchedGrams
                );
            }

            // 2. Load eligible sale ledger entries.
            const saleEntries = await JewelleryLedger.find({
                movementType: "sale",
                direction: "out",
                isVoided: false,
                saleId: { $ne: null },
            })
                .sort({ entryDate: 1, createdAt: 1 })
                .session(session)
                .lean();

            const saleIds = [
                ...new Set(
                    saleEntries.map((entry) => String(entry.saleId))
                ),
            ];

            const sales = await Sale.find({
                _id: { $in: saleIds },
                status: "completed",
            })
                .select("_id billNumber silverRateAtSale")
                .session(session)
                .lean();

            const salesMap = new Map(
                sales.map((sale) => [String(sale._id), sale])
            );

            // 3. Load eligible replacement receipts.
            const receipts = await JewelleryLedger.find({
                movementType: "stock_in",
                direction: "in",
                isVoided: false,
            })
                .sort({ entryDate: 1, createdAt: 1 })
                .session(session)
                .lean();

            // 4. Create a chronological event stream.
            const events = [];

            let skippedSales = 0;
            let skippedReceipts = 0;

            for (const entry of saleEntries) {
                const sale = salesMap.get(String(entry.saleId));

                if (!sale) continue;

                const rate = Number(sale.silverRateAtSale);

                if (!Number.isFinite(rate) || rate <= 0) {
                    skippedSales += 1;
                    continue;
                }

                const totalMg = Math.round(Number(entry.weight) * 1000);
                const alreadyMatched =
                    matchedSales.get(String(entry._id)) || 0;

                const remainingMg = totalMg - alreadyMatched;

                if (remainingMg < 0) {
                    throw new Error(
                        `Existing matches exceed sold weight for ledger entry ${entry._id}`
                    );
                }

                if (remainingMg === 0) continue;

                events.push({
                    type: "sale",
                    date: new Date(entry.entryDate),
                    entry,
                    sale,
                    remainingMg,
                });
            }

            for (const entry of receipts) {
                const rate = Number(entry.sourceSilverRate);

                if (!Number.isFinite(rate) || rate <= 0) {
                    skippedReceipts += 1;
                    continue;
                }

                const totalMg = Math.round(Number(entry.weight) * 1000);
                const alreadyMatched =
                    matchedReceipts.get(String(entry._id)) || 0;

                const remainingMg = totalMg - alreadyMatched;

                if (remainingMg < 0) {
                    throw new Error(
                        `Existing matches exceed receipt weight for ledger entry ${entry._id}`
                    );
                }

                if (remainingMg === 0) continue;

                events.push({
                    type: "receipt",
                    date: new Date(entry.entryDate),
                    entry,
                    remainingMg,
                    rate,
                });
            }

            // Same-day rule: within one calendar day (India time) sales
            // enter the queue before receipts, so stock received that
            // day can match that day's sale even if it arrived earlier
            // in the day. Receipts from earlier days still cannot match
            // later sales: their leftover is not carried forward.
            events.sort((a, b) => {
                const dayDifference = indiaDayKey(a.date).localeCompare(indiaDayKey(b.date));
                if (dayDifference !== 0) return dayDifference;
                if (a.type !== b.type) return a.type === "sale" ? -1 : 1;
                return a.date.getTime() - b.date.getTime();
            });

            // 5. FIFO allocation.
            // Month-lock: match receipt ki date (matchDate) par date
            // hota hai aur monthly closing use usi mahine me ginata
            // hai, isliye band mahine me allocation confirm nahi ho
            // sakta. Pehle poori run hi reject ho jati thi — ek band
            // mahine ki receipt saari matching rok deti thi (deadlock).
            // Ab: band mahine wali allocations skip + report hoti hain,
            // khule mahine wali confirm hoti hain. Band receipt queue
            // ke grams bhi nahi khaati, taaki baad ki khuli receipt
            // usi sale ko match kar sake. (Sale ka mahina lock nahi
            // hai: purani sale ko current receipt se match karna hi
            // normal flow hai.)
            const lockByMonth = new Map();
            for (const event of events) {
                if (event.type !== "receipt") continue;
                const key = monthKeyForDate(event.date);
                event.monthKey = key;
                if (!lockByMonth.has(key)) {
                    lockByMonth.set(
                        key,
                        Boolean(
                            await monthLockError(event.date, { session })
                        )
                    );
                }
                event.closedMonth = lockByMonth.get(key);
            }

            function runFifo(includeClosedMonthReceipts) {
                const queue = [];
                const fifoAllocations = [];
                let fifoMatchedMg = 0;
                let fifoAdjustmentPaise = 0;

                for (const original of events) {
                    // Har run ke liye taaza copy — pehli (report wali)
                    // run dusri (confirm wali) run ke grams na khaye.
                    const event = { ...original };
                    if (event.type === "sale") {
                        queue.push(event);
                        continue;
                    }
                    if (event.closedMonth && !includeClosedMonthReceipts) {
                        continue;
                    }

                    // A receipt can only replace silver already sold.
                    let receiptRemainingMg = event.remainingMg;

                    while (
                        receiptRemainingMg > 0 &&
                        queue.length > 0
                    ) {
                        const saleEvent = queue[0];

                        const matchedMg = Math.min(
                            saleEvent.remainingMg,
                            receiptRemainingMg
                        );

                        if (matchedMg <= 0) {
                            queue.shift();
                            continue;
                        }

                        const saleRate = Number(
                            saleEvent.sale.silverRateAtSale
                        );

                        const replacementRate = event.rate;

                        // mg × rupees/gram ÷ 10 = paise
                        const adjustmentPaise = Math.round(
                            (matchedMg * (saleRate - replacementRate)) / 10
                        );

                        const matchedGrams = Number(
                            (matchedMg / 1000).toFixed(3)
                        );

                        fifoAllocations.push({
                            saleId: saleEvent.sale._id,
                            pieceId: saleEvent.entry.pieceId,
                            saleLedgerEntryId: saleEvent.entry._id,
                            replacementLedgerEntryId: event.entry._id,
                            matchedGrams,
                            saleSilverRatePerGram: saleRate,
                            replacementSilverRatePerGram:
                                replacementRate,
                            adjustmentPaise,
                            matchDate: event.date,
                            monthKey: event.monthKey,
                            closedMonth: Boolean(event.closedMonth),
                            status: "confirmed",
                            createdBy: "admin",
                            notes: "Automatic FIFO matching (same-day receipts eligible)",
                        });

                        saleEvent.remainingMg -= matchedMg;
                        receiptRemainingMg -= matchedMg;

                        fifoMatchedMg += matchedMg;
                        fifoAdjustmentPaise += adjustmentPaise;

                        if (saleEvent.remainingMg === 0) {
                            queue.shift();
                        }
                    }
                }

                return {
                    allocations: fifoAllocations,
                    matchedTotalMg: fifoMatchedMg,
                    adjustmentTotalPaise: fifoAdjustmentPaise,
                    remainingUnmatchedMg: queue.reduce(
                        (sum, item) => sum + item.remainingMg,
                        0
                    ),
                };
            }

            // Report ke liye: band mahine ki receipt hoti to kaunsi
            // allocations banti. Confirm ke liye band receipts hata
            // kar dobara FIFO — khule mahine wali allocations banti
            // hain, chahe unki pairing report wali run se alag ho.
            const skippedClosedMonthAllocations = runFifo(true)
                .allocations.filter((allocation) => allocation.closedMonth);
            const confirmedRun = runFifo(false);
            const allocations = confirmedRun.allocations.map(
                ({ monthKey, closedMonth, ...allocation }) => allocation
            );
            const matchedTotalMg = confirmedRun.matchedTotalMg;
            const adjustmentTotalPaise = confirmedRun.adjustmentTotalPaise;
            const remainingUnmatchedMg =
                confirmedRun.remainingUnmatchedMg;

            // 6. Save all allocations atomically.
if (allocations.length > 0) {
    await SilverMatch.insertMany(allocations, {
        session,
        ordered: true,
    });

    // 7. Update per-piece profit snapshots on affected sale bills.
    const affectedSaleIds = [
        ...new Set(allocations.map((item) => String(item.saleId))),
    ];

    for (const saleId of affectedSaleIds) {
        const confirmedMatches = await SilverMatch.find({
            saleId,
            status: "confirmed",
        })
            .session(session)
            .lean();

        const adjustmentByPiece = new Map();

        for (const match of confirmedMatches) {
            const pieceKey = String(match.pieceId);

            adjustmentByPiece.set(
                pieceKey,
                (adjustmentByPiece.get(pieceKey) || 0) +
                    Number(match.adjustmentPaise || 0)
            );
        }

        const sale = await Sale.findById(saleId).session(session);

        if (!sale) {
            throw new Error(`Sale ${saleId} not found during profit update.`);
        }

        let billProfitAtSale = 0;
        let billSilverAdjustmentPaise = 0;
        let billActualProfit = 0;
        let billTotalCost = 0;

        for (const item of sale.items) {
            const pieceAdjustmentPaise =
                adjustmentByPiece.get(String(item.pieceId)) || 0;

            const originalProfit = Number(item.profitAtSale || 0);

            const actualProfit =
                originalProfit + pieceAdjustmentPaise / 100;

            item.silverReplacementAdjustment =
                Number((pieceAdjustmentPaise / 100).toFixed(2));

            item.actualProfitAfterReplenishment =
                Number(actualProfit.toFixed(2));

            billProfitAtSale += originalProfit;
            billSilverAdjustmentPaise += pieceAdjustmentPaise;
            billActualProfit += actualProfit;
            billTotalCost += Number(item.costAtSale || 0);
        }

        sale.totalCostAtSale = Number(billTotalCost.toFixed(2));
        sale.profitAtSale = Number(billProfitAtSale.toFixed(2));

        sale.silverReplacementAdjustment = Number(
            (billSilverAdjustmentPaise / 100).toFixed(2)
        );

        sale.actualProfitAfterReplenishment = Number(
            billActualProfit.toFixed(2)
        );

        await sale.save({ session });
    }
}


            result = {
                createdMatches: allocations.length,
                matchedGrams: Number(
                    (matchedTotalMg / 1000).toFixed(3)
                ),
                adjustment: Number(
                    (adjustmentTotalPaise / 100).toFixed(2)
                ),
                remainingUnmatchedGrams: Number(
                    (remainingUnmatchedMg / 1000).toFixed(3)
                ),
                skippedSalesWithoutRate: skippedSales,
                skippedReceiptsWithoutRate: skippedReceipts,
                skippedClosedMonthAllocations:
                    skippedClosedMonthAllocations.length,
                skippedClosedMonthGrams: Number(
                    skippedClosedMonthAllocations
                        .reduce(
                            (sum, item) => sum + item.matchedGrams,
                            0
                        )
                        .toFixed(3)
                ),
                skippedClosedMonths: [
                    ...new Set(
                        skippedClosedMonthAllocations.map(
                            (item) => item.monthKey
                        )
                    ),
                ],
                skippedClosedMonth: skippedClosedMonthAllocations.map(
                    (item) => ({
                        saleId: String(item.saleId),
                        pieceId: String(item.pieceId),
                        saleLedgerEntryId: String(
                            item.saleLedgerEntryId
                        ),
                        replacementLedgerEntryId: String(
                            item.replacementLedgerEntryId
                        ),
                        matchedGrams: item.matchedGrams,
                        saleRate: item.saleSilverRatePerGram,
                        replacementRate:
                            item.replacementSilverRatePerGram,
                        adjustment: Number(
                            (item.adjustmentPaise / 100).toFixed(2)
                        ),
                        matchDate: item.matchDate,
                        monthKey: item.monthKey,
                        reason: `Month ${item.monthKey} is closed — allocation skipped, not confirmed.`,
                    })
                ),
                allocations: allocations.map((item) => ({
                    saleId: String(item.saleId),
                    pieceId: String(item.pieceId),
                    saleLedgerEntryId: String(
                        item.saleLedgerEntryId
                    ),
                    replacementLedgerEntryId: String(
                        item.replacementLedgerEntryId
                    ),
                    matchedGrams: item.matchedGrams,
                    saleRate: item.saleSilverRatePerGram,
                    replacementRate:
                        item.replacementSilverRatePerGram,
                    adjustment: Number(
                        (item.adjustmentPaise / 100).toFixed(2)
                    ),
                    matchDate: item.matchDate,
                })),
            };
        });

        return NextResponse.json({
            success: true,
            message:
                result?.skippedClosedMonthAllocations > 0
                    ? `FIFO silver matching completed. ${result.skippedClosedMonthAllocations} allocation(s) (${result.skippedClosedMonthGrams}g) in closed month(s) ${result.skippedClosedMonths.join(", ")} were skipped and not confirmed.`
                    : "FIFO silver matching completed.",
            result,
        });
    } catch (e) {
        console.error("Silver matching POST error:", e);

        return error(
            e.message || "Unable to complete silver matching.",
            e.status || 500
        );
    } finally {
        if (session) {
            await session.endSession();
        }

        if (lockAcquired && lockOwner) {
            try {
                await mongoose.connection
                    .collection("silverMatchingLocks")
                    .updateOne(
                        {
                            _id: "global",
                            owner: lockOwner,
                        },
                        {
                            $unset: {
                                owner: "",
                                lockedUntil: "",
                            },
                        }
                    );
            } catch (releaseError) {
                console.error(
                    "Silver matching lock release error:",
                    releaseError
                );
            }
        }
    }
}
