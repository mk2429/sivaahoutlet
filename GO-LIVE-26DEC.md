# Go-Live — 26 Dec 2026 (cloned DB, clean opening)

## Database
- Original live DB `sivaah_outlet_new`: **do not touch** — archive/backup.
- Clone it to `sivaah_outlet_live2` (MongoDB Atlas: copy/aggregation `$out` per collection, or mongodump/mongorestore with `--nsFrom=sivaah_outlet_new.* --nsTo=sivaah_outlet_live2.*`).
- Production code now defaults to `sivaah_outlet_live2`; override with Vercel env `MONGODB_DB_NAME` only if renamed. Preview stays `sivaah_outlet_test`.
- Clone retains full history (bills, stock, customers) for lookup/exchange. Books open clean on 26 Dec 2026 via cutover; pre-26-Dec transactions do not enter cash/profit/closing.

## Settlement (done 25 Dec)
Krishna paid Mayank ₹1,33,014 cash + 407.68g silver. Supplier and founder balances open at **zero**.

## Opening snapshot to enter (Admin → Opening Balances, effective 26 Dec 2026)
- Cash: **₹28,246** — assumption: extra ₹19,064 (Mayank's, for marketing) is taken out of cash ₹47,310. Confirm before verifying; if extra is split cash/bank, adjust both, total must stay ₹79,289.
- Bank: **₹51,043**
- Total outlet money: **₹79,289**
- Physical stock: **237 pieces, 1,882.962g**, silver count verified.
- Supplier dues / silver grams / labour: **0**
- Founder capital/loans (Mayank, Krishna): **0**
- Customer dues: **0** (SIV-6 ₹934 received in cash)
- GST payable / customer advances: **0** unless CA says otherwise.

## Deploy steps
1. Clone DB to `sivaah_outlet_live2`; verify collection counts match original.
2. Vercel production env: `NEXT_PUBLIC_BOOKS_CUTOVER_DATE=2026-12-26`, no `OUTLET_PIN`, `MONGODB_DB_NAME` unset (or `sivaah_outlet_live2`).
3. Merge `muse/system-fix` into `main`, deploy production.
4. Enter + verify opening snapshot above.
5. Check: Dashboard stock 237, Expenses cash ₹28,246 + bank ₹51,043, supplier/founder payable ₹0, Monthly Closing Dec starts 26 Dec, sale page loads, one test bill on preview only (not live).
6. Rollback: redeploy previous production deployment; original DB untouched throughout.
