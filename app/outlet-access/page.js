"use client";

import { useState } from "react";

export default function OutletAccessPage() {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/outlet-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "PIN galat hai.");
      window.location.href = "/";
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20, fontFamily: "system-ui, sans-serif" }}>
      <form onSubmit={submit} style={{ width: "100%", maxWidth: 360, border: "1px solid #e5e7eb", borderRadius: 16, padding: 24 }}>
        <h1 style={{ marginTop: 0, fontSize: 22 }}>Sivaah Outlet</h1>
        <p style={{ color: "#6b7280" }}>Enter the salesperson PIN. It will remain active on this device for 30 days.</p>
        <input
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="Outlet PIN"
          autoFocus
          style={{ width: "100%", boxSizing: "border-box", padding: 14, fontSize: 18, borderRadius: 10, border: "1px solid #d1d5db" }}
        />
        {error && <p style={{ color: "#b91c1c" }}>{error}</p>}
        <button
          type="submit"
          disabled={busy || !pin}
          style={{ width: "100%", marginTop: 16, padding: 14, fontSize: 16, fontWeight: 700, borderRadius: 10, border: 0, background: "#7f1d1d", color: "#fff" }}
        >
          {busy ? "Check ho raha hai…" : "Outlet kholo"}
        </button>
      </form>
    </main>
  );
}
