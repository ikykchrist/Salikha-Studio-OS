import test from "node:test";
import assert from "node:assert/strict";
import { bookBalance, cashSummary, combinedRunningBalances } from "../lib/running-balance.ts";
import { buildFinancialReport } from "../lib/financial-report.ts";

const accounts = [{ id: "a", opening_balance: "100.10" }, { id: "b", opening_balance: "20.20" }];
const through = "2026-12-11";
const tx = (id, amount, direction, purpose, overrides = {}) => ({
  id, amount, direction, purpose, account_id: "a", status: "POSTED",
  transaction_date: through, created_at: id, ...overrides,
});

test("cash totals match the ledger and cash report independently of profit", () => {
  const transactions = [
    tx("1", "12.10", "INFLOW", "OWNER_CAPITAL", { transaction_date: "2026-11-30" }),
    tx("2", "90.50", "INFLOW", "BOOKING_RECEIPT"),
    tx("3", "20.25", "OUTFLOW", "INVENTORY_PURCHASE"),
    tx("4", "25", "OUTFLOW", "TRANSFER", { reference: "move:out" }),
    tx("5", "25", "INFLOW", "TRANSFER", { reference: "move:in", account_id: "b" }),
    tx("6", "900", "INFLOW", "OTHER_INCOME", { status: "VOIDED" }),
    tx("7", "15", "OUTFLOW", "OWNER_DRAW", { transaction_date: "2026-12-12" }),
  ];
  const { balance, months } = cashSummary(accounts, transactions, through);
  assert.deepEqual(months["2026-12"], { cashIn: 90.5, cashOut: 20.25, net: 70.25 });
  assert.equal(months["2026-11"].net, 12.1);
  assert.equal(balance, 187.65);
  assert.equal(balance, combinedRunningBalances(accounts, transactions).get("7"));
  assert.equal(bookBalance(accounts, transactions, "b"), 45.2);
  const report = buildFinancialReport({ accounts, transactions, bookings: [], expenses: [], movements: [], reconciliations: [] }, "2026-12-01", through);
  assert.equal(report.netCash, months["2026-12"].net);
  assert.equal(report.closing, bookBalance(accounts, transactions, undefined, through));
  assert.equal(report.operatingProfit, 0);
});

test("empty ledgers preserve opening balances", () => {
  assert.deepEqual(cashSummary(accounts, [], through), { balance: 120.3, months: {} });
  assert.deepEqual(cashSummary([], [], through), { balance: 0, months: {} });
});
