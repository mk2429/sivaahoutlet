"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const KEY = "sivaah-stock-check-v1";
const g = (v) => `${Number(v || 0).toFixed(3)} g`;

const styles = `
.sc{max-width:1100px;margin:0 auto;padding:20px 16px 90px;color:#172033;font-family:inherit}
.sc h1{font-size:26px;margin:4px 0}.sc .sub{color:#667085;margin:0 0 16px}
.sc .bar{position:sticky;top:0;background:#fff;z-index:5;padding:12px 0;border-bottom:2px solid #e4e7ec}
.sc .stats{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0}
.sc .stat{flex:1;min-width:105px;background:#f8f5ef;border:1px solid #e7ddc8;border-radius:12px;padding:10px;text-align:center}
.sc .stat b{display:block;font-size:22px}.sc .stat span{font-size:12px;color:#667085}
.sc .prog{height:14px;background:#eaecf0;border-radius:99px;overflow:hidden}
.sc .prog i{display:block;height:100%;background:#12805c;transition:width .2s}
.sc .tools{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.sc input,.sc select,.sc textarea{padding:13px;border:1px solid #cfd4dc;border-radius:10px;font-size:16px;background:#fff}
.sc input[type=search]{flex:2;min-width:180px}.sc select{flex:1;min-width:140px}
.sc button{padding:13px 16px;border-radius:10px;border:1px solid #cfd4dc;background:#fff;font-size:15px;font-weight:700;cursor:pointer}
.sc .primary{background:#5b1f2e;color:#fff;border-color:#5b1f2e}
.sc .row{display:flex;gap:12px;align-items:center;background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:12px;margin:10px 0}
.sc .row.present{border-color:#12805c;background:#ecfdf3}.sc .row.missing{border-color:#d92d20;background:#fff1f0}.sc .row.damaged{border-color:#dc6803;background:#fffaeb}
.sc .row img{width:58px;height:58px;object-fit:cover;border-radius:10px;background:#f2f4f7}
.sc .info{flex:1;min-width:0}.sc .info b{display:block;font-size:16px}.sc .meta{color:#667085;font-size:13px;margin-top:3px;word-break:break-word}
.sc .acts{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}
.sc .acts button{min-width:74px;min-height:56px;font-size:15px}
.sc .acts .on-present{background:#12805c;color:#fff}.sc .acts .on-missing{background:#d92d20;color:#fff}.sc .acts .on-damaged{background:#dc6803;color:#fff}
.sc .summary{background:#f8f5ef;border:1px solid #e7ddc8;border-radius:14px;padding:16px;margin:18px 0;line-height:1.7}
.sc textarea{width:100%;box-sizing:border-box;min-height:80px}
@media(max-width:640px){.sc .row{align-items:flex-start}.sc .acts{flex-direction:column}.sc .acts button{min-width:92px}}
@media print{.sc .tools,.sc .acts,.sc .no-print{display:none!important}.sc{padding:0}.sc .bar{position:static}.sc .row{break-inside:avoid;border-radius:0;margin:0;border-bottom:0}.sc .row:before{content:"☐";font-size:26px}}
`;

export default function StockCheckPage() {
  const [pieces, setPieces] = useState([]);
  const [marks, setMarks] = useState({});
  const [extraNote, setExtraNote] = useState("");
  const [checker, setChecker] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [view, setView] = useState("all"); // all | remaining | missing
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/outlet/stock-check", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.message || "Could not load stock");
      setPieces(d.pieces || []);
      setLoadedAt(new Date(d.generatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      if (saved.marks) setMarks(saved.marks);
      if (saved.extraNote) setExtraNote(saved.extraNote);
      if (saved.checker) setChecker(saved.checker);
    } catch {}
    load();
  }, [load]);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ marks, extraNote, checker, savedAt: new Date().toISOString() })); } catch {}
  }, [marks, extraNote, checker]);

  const categories = useMemo(() => ["All", ...new Set(pieces.map((p) => p.category))], [pieces]);
  const counts = useMemo(() => {
    const c = { present: 0, missing: 0, damaged: 0, remaining: 0, presentG: 0, missingG: 0, damagedG: 0, remainingG: 0, totalG: 0 };
    for (const p of pieces) {
      c.totalG += p.weight;
      const m = marks[p.id];
      if (m === "present") { c.present++; c.presentG += p.weight; }
      else if (m === "missing") { c.missing++; c.missingG += p.weight; }
      else if (m === "damaged") { c.damaged++; c.damagedG += p.weight; }
      else { c.remaining++; c.remainingG += p.weight; }
    }
    return c;
  }, [pieces, marks]);

  const shown = pieces.filter((p) => {
    if (category !== "All" && p.category !== category) return false;
    if (view === "remaining" && marks[p.id]) return false;
    if (view === "missing" && marks[p.id] !== "missing" && marks[p.id] !== "damaged") return false;
    const q = search.trim().toLowerCase();
    return !q || `${p.sku} ${p.name} ${p.category} ${p.batchId} ${Number(p.weight || 0).toFixed(3)} ${p.weight}`.toLowerCase().includes(q);
  });

  const mark = (id, value) =>
    setMarks((old) => {
      const next = { ...old };
      if (next[id] === value) delete next[id]; else next[id] = value;
      return next;
    });

  const reset = () => {
    if (!window.confirm("Clear the full check sheet? All marks will be removed.")) return;
    setMarks({}); setExtraNote("");
    try { localStorage.removeItem(KEY); } catch {}
  };

  const done = pieces.length - counts.remaining;
  const pct = pieces.length ? Math.round((done / pieces.length) * 100) : 0;

  return (
    <main className="sc">
      <style>{styles}</style>
      <p style={{ letterSpacing: 2, fontSize: 11, fontWeight: 800, color: "#8b7350", margin: 0 }}>SIVAAH OUTLET</p>
      <h1>Stock Check Sheet</h1>
      <p className="sub">Physically verify each piece in the system and mark its status. This sheet does not change stock; it is for cross-checking only. {loadedAt && `List generated: ${loadedAt}`}</p>

      <div className="bar">
        <div className="stats">
          <div className="stat"><b>{pieces.length}</b><span>Total pieces<br />{g(counts.totalG)}</span></div>
          <div className="stat"><b>{counts.present}</b><span>✓ Present<br />{g(counts.presentG)}</span></div>
          <div className="stat"><b>{counts.missing}</b><span>✗ Missing<br />{g(counts.missingG)}</span></div>
          <div className="stat"><b>{counts.damaged}</b><span>⚠ Damaged<br />{g(counts.damagedG)}</span></div>
          <div className="stat"><b>{counts.remaining}</b><span>Remaining<br />{g(counts.remainingG)}</span></div>
        </div>
        <div className="prog"><i style={{ width: `${pct}%` }} /></div>
        <p style={{ margin: "6px 0 0", fontWeight: 700 }}>{done} / {pieces.length} checked ({pct}%) — progress is saved on this device</p>
        <div className="tools">
          <input type="search" placeholder="Search SKU, name, category, batch, or weight…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c}>{c}</option>)}</select>
          <select value={view} onChange={(e) => setView(e.target.value)}>
            <option value="all">Show all</option>
            <option value="remaining">Remaining only</option>
            <option value="missing">Missing / damaged</option>
          </select>
          <button onClick={() => window.print()}>Print sheet</button>
          <button onClick={load}>Refresh list</button>
          <button onClick={reset}>Reset</button>
        </div>
      </div>

      {loading && <p>Loading stock list…</p>}
      {error && <p style={{ color: "#d92d20", fontWeight: 700 }}>Error: {error} — check the admin login and refresh.</p>}
      {!loading && !error && shown.length === 0 && <p>No pieces match this filter.</p>}

      {shown.map((p, i) => (
        <div key={p.id} className={`row ${marks[p.id] || ""}`}>
          {p.image ? <img src={p.image} alt="" loading="lazy" /> : null}
          <div className="info">
            <b>{i + 1}. {p.name}</b>
            <div className="meta">SKU: {p.sku} · {p.category} · <b>{g(p.weight)}</b>{p.batchId ? ` · Batch: ${p.batchId}` : ""}</div>
          </div>
          <div className="acts">
            <button className={marks[p.id] === "present" ? "on-present" : ""} onClick={() => mark(p.id, "present")}>✓ Present</button>
            <button className={marks[p.id] === "missing" ? "on-missing" : ""} onClick={() => mark(p.id, "missing")}>✗ Missing</button>
            <button className={marks[p.id] === "damaged" ? "on-damaged" : ""} onClick={() => mark(p.id, "damaged")}>⚠ Damaged</button>
          </div>
        </div>
      ))}

      <section className="summary">
        <h2 style={{ marginTop: 0 }}>Summary</h2>
        <div>Total system pieces: <b>{pieces.length} ({g(counts.totalG)})</b></div>
        <div>✓ Present: <b>{counts.present} ({g(counts.presentG)})</b></div>
        <div>✗ Missing: <b>{counts.missing} ({g(counts.missingG)})</b></div>
        <div>⚠ Damaged: <b>{counts.damaged} ({g(counts.damagedG)})</b></div>
        <div>Remaining: <b>{counts.remaining} ({g(counts.remainingG)})</b></div>
        <p className="no-print" style={{ marginBottom: 6 }}><b>Found an extra piece that is not in the list?</b> Record it below (name, weight, quantity):</p>
        <textarea className="no-print" value={extraNote} onChange={(e) => setExtraNote(e.target.value)} placeholder="Extra: …" />
        {extraNote && <div>Extra note: {extraNote}</div>}
        <p className="no-print" style={{ marginBottom: 6 }}><b>Checked by:</b></p>
        <input className="no-print" style={{ width: "100%", boxSizing: "border-box" }} value={checker} onChange={(e) => setChecker(e.target.value)} placeholder="Name" />
        {checker && <div>Checked by: {checker}</div>}
        <p style={{ color: "#667085" }}>Note: Marking a piece missing or damaged does not automatically change system stock. Review the summary before making adjustments.</p>
        <button className="primary no-print" onClick={() => window.print()}>Print summary and sheet</button>
      </section>
    </main>
  );
}
