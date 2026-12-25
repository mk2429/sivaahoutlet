"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import ProductsInventory from "./ProductsInventory";
import SilverRateSettings from "./SilverRateSettings";
import PricingInventory from "./PricingInventory";
import Reports from "./Reports";
import OpeningBalances from "./OpeningBalances";
import MonthlyClosing from "./MonthlyClosing";
import FinancialDashboard from "./FinancialDashboard";
import SalesBills from "./SalesBill";
import Discounts from "./Discount";
import Expenses from "./Expenses";

// Optional 3rd item = direct route path (if omitted, renders inline tab)
const sections = [
  ["Wholesale Sale", "Create B2B wholesale bills with custom silver rate & making/gm.", "/admin/wholesale-sale"],
  ["Purchase Batches", "View all added stock purchase batches, pieces, rates & total value.", "/admin/purchase-batches"],
  ["All Bills & Profit", "Full bills register with profit, margins & silver weight sold.", "/admin/sales-bills"],
  ["Sales & Bills", "Quick inline view of outlet invoices and returns."],
  ["Salespersons", "Add names, mobile numbers and addresses; view their bills."],
  ["Products & Inventory", "Catalogue, stock receipts and stock movements."],
  ["Silver Exchange History", "Exchanges are completed by salespersons on the sale dashboard. This page shows records only.", "/admin/exchange"],
  ["Stock Check Sheet", "Physically verify each piece and mark it present, missing, or damaged.", "/admin/stock-check"],
  ["Pricing Inventory", "View piece-wise costs, selling prices and margins."],
  ["Opening Balances", "Set up and verify the starting financial position."],
  ["Monthly Closing", "Review monthly financial snapshots and closing history."],
  ["Financial Dashboard", "Review monthly finances"],
  ["Silver Matching", "Match sold silver with replacement purchases and calculate silver adjustments."],
  ["Jewellery Ledger", "Track silver stock movements, weights and acquisition rates."],
  ["Silver Rate", "Set today's silver rate per gram for product pricing."],
  ["Discounts", "Create and manage percentage and flat discounts."],
  ["Expenses", "Record and review outlet expenses."],
  ["Reports", "Sales, margins and stock valuation."],
];

export default function AdminDashboard() {
  const router = useRouter();
  const [activePage, setActivePage] = useState("Dashboard");
  const [silverRate, setSilverRate] = useState(null);
  const [silverRateLoading, setSilverRateLoading] = useState(true);
  const [dashboardStats, setDashboardStats] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadDashboardStats() {
      try {
        const response = await fetch("/api/admin/dashboard", {
          cache: "no-store",
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.message || "Failed to load dashboard");
        }

        if (!cancelled) setDashboardStats(result.metrics);
      } catch (error) {
        console.error("Failed to load dashboard stats:", error);
      } finally {
        if (!cancelled) setDashboardLoading(false);
      }
    }

    loadDashboardStats();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    async function loadSilverRate() {
      try {
        setSilverRateLoading(true);
        const response = await fetch("/api/admin/silver-rate", {
          cache: "no-store",
        });

        const data = await response.json();

        if (response.ok && data.success && data.rate) {
          setSilverRate(data.rate.ratePerGram);
        }
      } catch (error) {
        console.error("Failed to load silver rate:", error);
      } finally {
        setSilverRateLoading(false);
      }
    }

    loadSilverRate();
  }, []);

  function handleSectionClick(name, href) {
    if (href) {
      router.push(href);
    } else {
      setActivePage(name);
    }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div>
            <h1>SIVAAH</h1>
            <p>ADMIN CONTROL</p>
          </div>
        </div>

        <div className="outlet-card">
          <div className="outlet-icon">⌂</div>
          <div>
            <p className="muted-label">CURRENT OUTLET</p>
            <strong>Main Outlet</strong>
            <span className="outlet-status">
              <span className="status-dot" /> Active
            </span>
          </div>
        </div>

        <nav className="navigation">
          <p className="nav-section">ADMINISTRATION</p>

          <button
            className={`nav-item ${
              activePage === "Dashboard" ? "nav-item-active" : ""
            }`}
            onClick={() => setActivePage("Dashboard")}
          >
            <span className="nav-icon">▦</span>
            Dashboard
          </button>

          {sections.map(([name, , href]) => (
            <button
              key={name}
              className={`nav-item ${
                activePage === name ? "nav-item-active" : ""
              }`}
              onClick={() => handleSectionClick(name, href)}
            >
              <span className="nav-icon">{href ? "↗" : "◇"}</span>
              {name}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-avatar">A</div>
          <div className="user-details">
            <strong>Administrator</strong>
            <span>Admin access</span>
          </div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Shri Narayan Jewellers</span>
            <span className="breadcrumb-separator">/</span>
            <strong>{activePage}</strong>
          </div>

          <form action="/api/admin-access/logout" method="POST">
            <button type="submit" className="secondary-button">
              Logout
            </button>
          </form>
        </header>

        <div className="page-content">
          {activePage === "Dashboard" ? (
            <>
              <div
                className="page-heading"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                }}
              >
                <div>
                  <div className="eyebrow">ADMIN CONTROL</div>
                  <h2>Business Overview</h2>
                  <p className="page-description">
                    Monitor and manage your complete outlet.
                  </p>
                </div>

                {/* QUICK SHORTCUT BUTTONS */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => router.push("/admin/wholesale-sale")}
                  >
                    + Wholesale Sale →
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => router.push("/admin/purchase-batches")}
                  >
                    Purchase Batches →
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => router.push("/admin/sales-bills")}
                  >
                    All Bills &amp; Profit →
                  </button>
                </div>
              </div>

              <div className="stats-grid">
                <article className="stat-card">
                  <span className="stat-label">TODAY&apos;S SALES</span>
                  <h3>
                    {dashboardStats
                      ? `₹${Number(dashboardStats.todaySales).toLocaleString("en-IN")}`
                      : dashboardLoading
                      ? "Loading..."
                      : "—"}
                  </h3>
                  <p>Completed bills · Today{dashboardStats && Number(dashboardStats.todaySales)===0 && dashboardStats.lastSale ? ` · Last sale: ${dashboardStats.lastSale.billNumber} ₹${Number(dashboardStats.lastSale.netAmount).toLocaleString("en-IN")} (${new Date(dashboardStats.lastSale.createdAt).toLocaleDateString("en-IN")})` : dashboardStats?.yesterdayBills ? ` · Yesterday: ₹${Number(dashboardStats.yesterdaySales).toLocaleString("en-IN")}` : ""}</p>
                </article>

                <article className="stat-card">
                  <span className="stat-label">CASH &amp; UPI RECEIVED</span>
                  <h3>
                    {dashboardStats
                      ? `₹${Number(dashboardStats.totalReceived).toLocaleString("en-IN")}`
                      : dashboardLoading
                      ? "Loading..."
                      : "—"}
                  </h3>
                  <p>
                    {dashboardStats
                      ? `Cash: ₹${Number(dashboardStats.cashReceived || 0).toLocaleString("en-IN")} · UPI: ₹${Number(dashboardStats.upiReceived || 0).toLocaleString("en-IN")}`
                      : dashboardLoading
                        ? "Loading..."
                        : "—"}
                  </p>
                </article>

                <article className="stat-card">
                  <span className="stat-label">PIECES AT OUTLET</span>
                  <h3>
                    {dashboardStats
                      ? Number(dashboardStats.outletPieces).toLocaleString(
                          "en-IN"
                        )
                      : dashboardLoading
                      ? "Loading..."
                      : "—"}
                  </h3>
                  <p>Currently in stock</p>
                </article>

                <article className="stat-card">
                  <span className="stat-label">
                    TODAY'S GROSS PROFIT (EXCL. GST, BEFORE EXPENSES)
                  </span>
                  <h3
                    style={{
                      color:
                        dashboardStats?.instantProfit < 0
                          ? "#dc2626"
                          : undefined,
                    }}
                  >
                    {dashboardStats && dashboardStats.instantProfit != null
                      ? `₹${Number(dashboardStats.instantProfit).toLocaleString(
                          "en-IN",
                          {
                            maximumFractionDigits: 2,
                          }
                        )}`
                      : dashboardLoading
                      ? "Loading..."
                      : "—"}
                  </h3>
                  <p>
                    {dashboardStats
                      ? `${dashboardStats.soldPiecesCount} pieces sold`
                      : dashboardLoading
                        ? "Loading..."
                        : "Today's sold pieces"}
                    {dashboardStats?.itemsWithUnknownCost > 0
                      ? ` · ${dashboardStats.itemsWithUnknownCost} cost unknown`
                      : ""}
                  </p>
                </article>
              </div>

              <div
                className="stat-card"
                style={{
                  marginTop: "20px",
                  marginBottom: "24px",
                  borderLeft: "4px solid #b08d57",
                }}
              >
                <span className="stat-label">TODAY&apos;S SILVER RATE</span>

                <h3 style={{ fontSize: "28px", marginTop: "8px" }}>
                  {silverRateLoading
                    ? "Loading..."
                    : silverRate !== null
                      ? `₹${Number(silverRate).toLocaleString("en-IN")}/g`
                      : "Rate not set"}
                </h3>

                <p>Current saved rate per gram</p>

                <button
                  className="secondary-button"
                  style={{ marginTop: "12px" }}
                  onClick={() => setActivePage("Silver Rate")}
                >
                  Update Silver Rate →
                </button>
              </div>

              <div className="section-heading">
                <div>
                  <h3>Manage Outlet</h3>
                  <p>Open an administrative module.</p>
                </div>
              </div>

              <div className="operations-grid">
                {sections.map(([name, description, href]) => (
                  <button
                    className="operation-card"
                    key={name}
                    onClick={() => handleSectionClick(name, href)}
                  >
                    <span className="operation-icon">{href ? "↗" : "◇"}</span>
                    <span className="operation-title">{name}</span>
                    <span className="operation-description">{description}</span>
                    <span className="operation-action">Open →</span>
                  </button>
                ))}
              </div>
            </>
          ) : activePage === "Products & Inventory" ? (
            <ProductsInventory />
          ) : activePage === "Financial Dashboard" ? (
            <FinancialDashboard />
          ) : activePage === "Silver Rate" ? (
            <SilverRateSettings />
          ) : activePage === "Pricing Inventory" ? (
            <PricingInventory />
          ) : activePage === "Discounts" ? (
            <Discounts />
          ) : activePage === "Sales & Bills" ? (
            <SalesBills />
          ) : activePage === "Reports" ? (
            <Reports />
          ) : activePage === "Expenses" ? (
            <Expenses />
          ) : activePage === "Opening Balances" ? (
            <OpeningBalances />
          ) : activePage === "Monthly Closing" ? (
            <MonthlyClosing />
          ) : activePage === "Jewellery Ledger" ? (
            <iframe
              src="/admin/jewellery-ledger"
              className="w-full min-h-screen border-0"
              title="Jewellery Ledger"
            />
          ) : activePage === "Silver Matching" ? (
            <iframe
              src="/admin/silver-matching"
              className="w-full min-h-screen border-0"
              title="Silver Matching"
            />
          ) : (
            <section className="module-page">
              <div className="eyebrow">ADMINISTRATION</div>
              <h2>{activePage}</h2>
              <p className="page-description">
                {sections.find(([name]) => name === activePage)?.[1]}
              </p>

              <div className="module-card">
                <h3>{activePage}</h3>
                <p>
                  This module is a placeholder and is not yet connected to the
                  database.
                </p>

                {activePage === "Salespersons" && (
                  <button
                    className="primary-button"
                    onClick={() => {
                      window.location.href = "/admin/salespersons";
                    }}
                  >
                    Manage Salespersons →
                  </button>
                )}

                <button
                  className="secondary-button"
                  style={{ marginTop: 12 }}
                  onClick={() => setActivePage("Dashboard")}
                >
                  ← Back to Dashboard
                </button>
              </div>
            </section>
          )}
        </div>
      </section>
    </main>
  );
}