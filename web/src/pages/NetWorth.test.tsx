import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const addAccount = vi.fn().mockResolvedValue({ ok: true, id: 9 });
const updateAccountBalance = vi.fn().mockResolvedValue({ ok: true });
const deleteAccount = vi.fn().mockResolvedValue({ ok: true });
const getReconciliation = vi.fn().mockResolvedValue({ statements: [] });
const getAccountHistory = vi.fn().mockResolvedValue({ snapshots: [] });
const getAccountImports = vi.fn().mockResolvedValue({ imports: [] });
const recordAccountSnapshot = vi.fn().mockResolvedValue({ ok: true });
const populateFromStatements = vi.fn().mockResolvedValue({ ok: true, recorded: 2 });
const getNetWorthProjection = vi.fn().mockResolvedValue({ annual_return: 0.07, monthly_savings: 0, current_net: 25000, points: [] });
const NO_GROWTH = {
  current_net: 25000, trailing_abs: null, trailing_pct: null, cagr: null, span_years: null,
  fire_number: null, pct_to_fire: null, runway_months: null, monthly_expenses: 0, monthly_committed: 0,
};
const getNetWorthGrowth = vi.fn().mockResolvedValue(NO_GROWTH);
const worth = {
  summary: { assets: 30000, liabilities: 5000, net: 25000 },
  delta: 2000,
  accounts: [
    { id: 1, person_id: 1, name: "Vanguard", kind: "investment", is_asset: 1, balance: 30000, updated_at: "2026-06-19" },
    { id: 2, person_id: 1, name: "Visa", kind: "credit_card", is_asset: 0, balance: 5000, updated_at: "2026-06-19" },
  ],
  trend: [
    { date: "2026-01-01", assets: 28000, liabilities: 5000, net: 23000 },
    { date: "2026-06-19", assets: 30000, liabilities: 5000, net: 25000 },
  ],
};
const getNetWorth = vi.fn().mockResolvedValue(worth);
const demo = vi.hoisted(() => ({ isBrowserDemo: false }));
vi.mock("@/lib/browser-demo", () => demo);
let display: "USD" | "ILS" = "USD";

vi.mock("@/lib/currency", () => ({
  useCurrency: () => ({ currency: display }),
  getActiveCurrency: () => display,
}));
let mockPersonId: number | undefined = 1;
vi.mock("@/lib/persona", () => ({
  usePersona: () => ({
    persona: mockPersonId == null ? "joint" : "you",
    personId: mockPersonId,
    label: mockPersonId == null ? "Joint" : "Ada",
    people: [{ id: 1, name: "Ada" }, { id: 2, name: "Mara" }], setPersona: () => {},
  }),
}));
vi.mock("@/lib/api", () => ({
  getNetWorth: (...a: unknown[]) => getNetWorth(...a),
  getNetWorthProjection: (...a: unknown[]) => getNetWorthProjection(...a),
  getNetWorthGrowth: (...a: unknown[]) => getNetWorthGrowth(...a),
  addAccount: (...a: unknown[]) => addAccount(...a),
  updateAccountBalance: (...a: unknown[]) => updateAccountBalance(...a),
  deleteAccount: (...a: unknown[]) => deleteAccount(...a),
  getReconciliation: (...a: unknown[]) => getReconciliation(...a),
  getAccountHistory: (...a: unknown[]) => getAccountHistory(...a),
  getAccountImports: (...a: unknown[]) => getAccountImports(...a),
  recordAccountSnapshot: (...a: unknown[]) => recordAccountSnapshot(...a),
  populateFromStatements: (...a: unknown[]) => populateFromStatements(...a),
}));

import NetWorth from "./NetWorth";

afterEach(() => {
  demo.isBrowserDemo = false;
  display = "USD";
  getNetWorth.mockClear();
  addAccount.mockClear();
  updateAccountBalance.mockClear();
  deleteAccount.mockClear();
  getReconciliation.mockClear();
  getAccountHistory.mockReset();
  getAccountHistory.mockResolvedValue({ snapshots: [] });
  getAccountImports.mockClear();
  recordAccountSnapshot.mockClear();
  populateFromStatements.mockClear();
  getNetWorthProjection.mockClear();
  getNetWorthProjection.mockResolvedValue({ annual_return: 0.07, monthly_savings: 0, current_net: 25000, points: [] });
  getNetWorthGrowth.mockReset();
  getNetWorthGrowth.mockResolvedValue(NO_GROWTH);
  mockPersonId = 1;
});

test("renders the net worth total and accounts", async () => {
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByTestId("networth-total")).toHaveTextContent("$25,000.00"));
  expect(screen.getByText("Vanguard")).toBeInTheDocument();
  expect(screen.getByText("Visa")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Net worth" })).toBeNull();
});

test("net-worth trend renders a chart once there are 2+ snapshots", async () => {
  getNetWorth.mockResolvedValueOnce({
    summary: { assets: 320000, liabilities: 20000, net: 300000 }, delta: 5000,
    accounts: [],
    trend: [
      { date: "2026-01-01", assets: 130000, liabilities: 10000, net: 120000 },
      { date: "2026-06-19", assets: 320000, liabilities: 20000, net: 300000 },
    ],
  });
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByTestId("networth-total")).toBeInTheDocument());
  expect(screen.getByRole("slider", { name: "Net worth history" })).toHaveAttribute("aria-valuetext", expect.stringContaining("$300,000.00"));
});

test("renders a net-worth projection card (with vs without returns)", async () => {
  getNetWorthProjection.mockResolvedValueOnce({
    annual_return: 0.07, monthly_savings: 2000, current_net: 25000,
    points: Array.from({ length: 120 }, (_, i) => ({ month: i + 1, linear: 25000 + 2000 * (i + 1), compounding: 25000 + 2200 * (i + 1) })),
  });
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByLabelText("Net worth projection")).toBeInTheDocument());
  expect(screen.getByTestId("projection-headline")).toHaveTextContent("in 10 years");
  expect(screen.getByText(/7% assumed return/i)).toBeInTheDocument();
});

test("renders wealth stats: trailing 12m, CAGR, FIRE progress and runway", async () => {
  getNetWorthGrowth.mockResolvedValueOnce({
    current_net: 130000, trailing_abs: 30000, trailing_pct: 30, cagr: 0.12, span_years: 2,
    fire_number: 900000, pct_to_fire: 0.1444, runway_months: 10, monthly_expenses: 3000, monthly_committed: 2500,
  });
  render(<NetWorth />);
  const strip = await screen.findByLabelText("Wealth stats");
  const changes = within(screen.getByLabelText("Recorded net worth"));
  expect(changes.getByText(/past 12 months/i)).toBeInTheDocument();
  expect(changes.getByText(/\+\$30,000/)).toBeInTheDocument();
  expect(changes.getByText(/30%/)).toBeInTheDocument();
  expect(strip).not.toHaveAttribute("open");
  await userEvent.click(within(strip).getByText("Growth and spending benchmarks"));
  expect(strip).toHaveAttribute("open");
  expect(within(strip).getByText(/12%/)).toBeInTheDocument();
  // FIRE progress: 14% of the 25x target.
  expect(within(strip).getByText(/FIRE/i)).toBeInTheDocument();
  expect(within(strip).getByText(/14%/)).toBeInTheDocument();
  expect(within(strip).getByText("Annual net worth growth")).toBeInTheDocument();
  expect(within(strip).getByText("Net worth in months of bills")).toBeInTheDocument();
  expect(within(strip).getByText(/10 mo/)).toBeInTheDocument();
});

test("hides the wealth-stats strip when there is nothing to show", async () => {
  // Default mock = all nulls.
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByTestId("networth-total")).toBeInTheDocument());
  expect(screen.queryByLabelText("Wealth stats")).toBeNull();
});

test("renders a per-account balance sparkline when history has 2+ snapshots", async () => {
  getAccountHistory.mockResolvedValue({
    snapshots: [
      { date: "2026-01-01", balance: 28000 },
      { date: "2026-06-19", balance: 30000 },
    ],
  });
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  expect(await screen.findByLabelText("Vanguard trend")).toBeInTheDocument();
  const graph = screen.getByRole("slider", { name: "Vanguard balance history" });
  graph.focus();
  await userEvent.keyboard("{Home}");
  expect(graph).toHaveAttribute("aria-valuetext", "Jan 1, 2026, $28,000.00");
  await userEvent.click(screen.getByRole("button", { name: "Show history for Visa" }));
  expect(screen.getByRole("slider", { name: "Visa balance history" })).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByRole("combobox", { name: /account for balance history/i })).toHaveValue("2");
});

test("history uses original amounts in the account currency and preserves missing points", async () => {
  getNetWorth.mockResolvedValueOnce({ ...worth, accounts: [{ ...worth.accounts[0], currency: "ILS" }] });
  getAccountHistory.mockResolvedValueOnce({ snapshots: [
    { date: "2026-01-01", balance: 100, display_currency: "USD", original_balance: 380, original_currency: "ILS" },
    { date: "2026-01-02", balance: null, display_currency: "USD" },
    { date: "2026-01-03", balance: 200, display_currency: "USD", original_balance: 730, original_currency: "ILS" },
  ] });
  render(<NetWorth />);
  const graph = await screen.findByRole("slider", { name: "Vanguard balance history" });
  expect(graph).toHaveAttribute("aria-valuetext", "Jan 3, 2026, \u20aa730.00");
  graph.focus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(graph).toHaveAttribute("aria-valuetext", "Jan 2, 2026, Unavailable");
});

test("a dated update refreshes the selected account graph", async () => {
  const start = { date: "2026-01-01", balance: 28000 };
  getAccountHistory.mockImplementation(async (id: number) => ({ snapshots: id !== 1 ? [] :
    recordAccountSnapshot.mock.calls.length ? [start, { date: "2026-03-31", balance: 31000 }] : [start] }));
  render(<NetWorth />);
  expect(await screen.findByText(/only one dated balance/i)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Update by date for Vanguard" }));
  await userEvent.type(screen.getByLabelText("Snapshot date for Vanguard"), "2026-03-31");
  await userEvent.type(screen.getByLabelText("Snapshot balance for Vanguard"), "31000");
  await userEvent.click(screen.getByRole("button", { name: "Record balance" }));
  expect(recordAccountSnapshot).toHaveBeenCalledWith(1, "2026-03-31", 31000);
  expect(await screen.findByRole("slider", { name: "Vanguard balance history" }))
    .toHaveAttribute("aria-valuetext", "Mar 31, 2026, $31,000.00");
});

test("Manage panel populates month-end balances from a picked statement", async () => {
  getAccountImports.mockResolvedValueOnce({ imports: [{ file_hash: "h1", filename: "april.csv", count: 12 }] });
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: "Update by date for Vanguard" }));
  await userEvent.click(await screen.findByLabelText("Use april.csv"));
  await userEvent.click(screen.getByRole("button", { name: "Populate" }));
  expect(populateFromStatements).toHaveBeenCalledWith(1, ["h1"]);
});

test("shows a reconciliation card per statement when statements tie out", async () => {
  getReconciliation.mockResolvedValueOnce({
    statements: [
      {
        filename: "bank.csv", currency: "USD",
        ok: true, begin: 1000, end: 1300, sum_amounts: 300,
        computed_end: 1300, discrepancy: 0, n: 2, chain_breaks: 0,
      },
    ],
  });
  render(<NetWorth />);
  await waitFor(() =>
    expect(screen.getByLabelText("Statement reconciliation: bank.csv")).toBeInTheDocument()
  );
  expect(screen.getByText(/ties out/i)).toBeInTheDocument();
});

test("editing a balance calls updateAccountBalance", async () => {
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  const bal = screen.getByDisplayValue("30000");
  await userEvent.clear(bal);
  await userEvent.type(bal, "31000");
  await userEvent.tab();
  expect(updateAccountBalance).toHaveBeenCalledWith(1, 31000);
});

test("removing an account calls deleteAccount", async () => {
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  const remove = screen.getAllByRole("button", { name: /remove/i });
  await userEvent.click(remove[0]);
  expect(deleteAccount).toHaveBeenCalledWith(1);
});

test("shows household breakdown rows in Joint view", async () => {
  mockPersonId = undefined;
  getNetWorth.mockResolvedValueOnce({
    summary: { assets: 5000, liabilities: 0, net: 5000 }, delta: null, accounts: [], trend: [],
    split: [
      { person_id: 2, name: "Dom", net: 1000, assets: 1000, liabilities: 0 },
      { person_id: 1, name: "Abby", net: 4000, assets: 4000, liabilities: 0 },
    ],
  });
  render(<NetWorth />);
  const panel = await screen.findByLabelText("Household breakdown");
  expect(within(panel).getByText("Dom")).toBeInTheDocument();
  expect(within(panel).getByText("Abby")).toBeInTheDocument();
});

const forecast = {
  current_net: 25000, monthly_savings: 2000, annual_return: 0.07,
  points: [{ month: 12, linear: 49000, compounding: 51500 }],
};

test("browser demo allows account inspection while keeping balances read-only", async () => {
  demo.isBrowserDemo = true;
  getAccountHistory.mockImplementation(async (id: number) => ({ snapshots: [
    { date: "2026-06-19", balance: id === 1 ? 30000 : 5000 },
    { date: "2026-01-01", balance: id === 1 ? 28000 : 4100 },
  ] }));
  getNetWorthProjection.mockResolvedValueOnce(forecast);
  render(<NetWorth />);
  const recorded = await screen.findByLabelText("Recorded net worth");
  expect(recorded).toHaveTextContent("Since Jan 1, 2026+$2,000.00");
  const balances = screen.getByLabelText("Account balances");
  expect(balances).toHaveTextContent("Vanguard");
  expect(balances).toHaveTextContent("$30,000.00");
  expect(balances).toHaveTextContent("$5,000.00");
  const projected = await screen.findByLabelText("Net worth projection");
  expect(recorded.compareDocumentPosition(balances) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(balances.compareDocumentPosition(projected) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole("button", { name: /update by date|add|remove|record|populate/i })).toBeNull();
  expect(document.querySelector("input,form")).toBeNull();
  expect(balances).toHaveTextContent(/dated balances in the desktop app/i);
  await userEvent.click(screen.getByRole("button", { name: "Assets" }));
  await userEvent.selectOptions(screen.getByRole("combobox", { name: /account for balance history/i }), "2");
  expect(screen.getByRole("slider", { name: "Visa balance history" })).toHaveAttribute("aria-valuetext", "Jun 19, 2026, $5,000.00");
  expect(screen.getByRole("slider", { name: "Assets history" })).toBeInTheDocument();
  expect(screen.queryByText(/reconciliation/i)).toBeNull();
  expect(getAccountHistory).toHaveBeenCalledTimes(2);
  expect(getAccountImports).not.toHaveBeenCalled();
  expect(getReconciliation).not.toHaveBeenCalled();
  expect(getNetWorthGrowth).toHaveBeenCalledTimes(1);
  expect(getNetWorthProjection).toHaveBeenCalledTimes(1);
});

test("empty demo shows no invented zero balance, empty plots or setup instructions", async () => {
  demo.isBrowserDemo = true;
  getNetWorth.mockResolvedValueOnce({
    summary: { net: 0, assets: 0, liabilities: 0 }, accounts: [], trend: [], delta: null,
  });
  getNetWorthProjection.mockResolvedValueOnce({ ...forecast, current_net: 0 });
  render(<NetWorth />);
  expect(await screen.findByText(/no balances recorded/i)).toBeInTheDocument();
  expect(screen.queryByTestId("networth-total")).toBeNull();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByText(/add an account|record a balance/i)).toBeNull();
});

test("a single real balance keeps the total without drawing a history line", async () => {
  getNetWorth.mockResolvedValueOnce({ ...worth, trend: worth.trend.slice(-1), delta: null });
  render(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("$25,000.00");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByText(/two different dates/i)).toBeInTheDocument();
});

test("unresolved FX stays unavailable rather than displaying zero or an invalid projection", async () => {
  demo.isBrowserDemo = true;
  display = "ILS";
  getNetWorth.mockResolvedValueOnce({
    ...worth, summary: { net: null, assets: null, liabilities: 5000 },
    accounts: [{ ...worth.accounts[0], balance: null, original_balance: 30000, currency: "USD" }],
    trend: worth.trend.map(t => ({ ...t, net: null, assets: null })),
  });
  getNetWorthProjection.mockResolvedValueOnce(forecast);
  render(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("Unavailable");
  expect(screen.getByLabelText("Account balances")).toHaveTextContent("Unavailable");
  expect(screen.getByText(/missing exchange rate/i)).toHaveTextContent("ILS");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByText(/NaN|\$0\.00/)).toBeNull();
});

test("persona and currency switches clear previous totals, charts, growth and drafts while loading", async () => {
  getNetWorthProjection.mockResolvedValueOnce(forecast);
  getNetWorthGrowth.mockResolvedValueOnce({ ...NO_GROWTH, cagr: .08 });
  const { rerender } = render(<NetWorth />);
  expect(await screen.findByLabelText("Net worth projection")).toBeInTheDocument();
  expect(screen.getByLabelText("Wealth stats")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Update by date for Vanguard" }));
  mockPersonId = undefined;
  let resolvePrevious!: (value: typeof worth) => void;
  getNetWorth.mockReturnValueOnce(new Promise<typeof worth>(resolve => { resolvePrevious = resolve; }));
  rerender(<NetWorth />);
  expect(screen.getByLabelText("Loading")).toBeInTheDocument();
  expect(screen.queryByTestId("networth-total")).toBeNull();
  expect(screen.queryByLabelText("Net worth projection")).toBeNull();
  expect(screen.queryByLabelText("Wealth stats")).toBeNull();
  expect(screen.queryByLabelText("Snapshot date for Vanguard")).toBeNull();

  display = "ILS";
  getNetWorth.mockResolvedValueOnce({ ...worth, delta: -900 });
  getNetWorthProjection.mockResolvedValueOnce(forecast);
  rerender(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("₪25,000.00");
  resolvePrevious({ ...worth, summary: { net: 123, assets: 123, liabilities: 0 } });
  expect(await screen.findByTestId("projection-headline")).toHaveTextContent("₪51,500.00");
  expect(screen.getByRole("slider", { name: "Net worth history" })).toHaveAttribute("aria-valuetext", expect.stringContaining("₪25,000.00"));
  expect(screen.getByTestId("networth-total")).toHaveTextContent("₪25,000.00");
  expect(screen.getByLabelText("Recorded net worth")).toHaveTextContent("-₪900.00");
  for (const read of [getNetWorth, getNetWorthGrowth, getNetWorthProjection]) {
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ personId: undefined, display: "ILS" }));
  }
});

test("desktop edits the original currency and refreshes derived metrics", async () => {
  display = "ILS";
  getNetWorth.mockResolvedValueOnce({
    ...worth, accounts: [{ ...worth.accounts[0], original_balance: 8000, currency: "USD" }],
  });
  render(<NetWorth />);
  const field = await screen.findByLabelText("Balance for Vanguard");
  expect(field).toHaveValue(8000);
  expect(screen.getByLabelText("Account balances")).toHaveTextContent("₪30,000.00");
  await userEvent.clear(field);
  await userEvent.type(field, "8100");
  await userEvent.tab();
  expect(updateAccountBalance).toHaveBeenCalledWith(1, 8100);
  await waitFor(() => expect(getNetWorthProjection).toHaveBeenCalledTimes(2));
  expect(getNetWorthGrowth).toHaveBeenCalledTimes(2);
});

test("desktop can add a liability in the chosen currency", async () => {
  display = "ILS";
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: /add an account/i }));
  await userEvent.type(screen.getByLabelText("Account name"), "Car");
  await userEvent.selectOptions(screen.getByLabelText("Kind"), "loan");
  await userEvent.type(screen.getByLabelText("Debt in ILS"), "15000");
  await userEvent.click(screen.getByRole("button", { name: "Add account" }));
  expect(addAccount).toHaveBeenCalledWith({
    personId: 1, name: "Car", balance: 15000, currency: "ILS", kind: "loan", isAsset: false,
  });
});

test("the month picker shows carried balances, filters later observations and defaults edits to month end", async () => {
  const cash = {id:1, balance:28000, date:"2026-05-11", status:"current", source:"manual"};
  const debt = {id:2, balance:5000, date:"2026-05-31", status:"current", source:"statement"};
  getNetWorth.mockResolvedValueOnce({...worth, monthly:[
    {date:"2026-05-31",assets:28000,liabilities:5000,net:23000,accounts:[cash,debt]},
    {date:"2026-06-19",assets:30000,liabilities:5000,net:25000,
      accounts:[{...cash,balance:30000,date:"2026-06-19"},{...debt,status:"outdated"}]},
  ]});
  render(<NetWorth />);
  expect(await screen.findByText(/Visa .*Carried from May 31/)).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Previous snapshot'}));
  expect(screen.getByTestId("networth-total")).toHaveTextContent("$23,000.00");
  expect(screen.getByText("All 2 accounts updated")).toBeVisible();
  expect(screen.queryByLabelText("Balance for Vanguard")).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Update values"}));
  expect(screen.getByLabelText("Date")).toHaveValue("2026-05-31");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole('button',{name:'Next snapshot'}));
  expect(screen.getByTestId("networth-total")).toHaveTextContent("$25,000.00");
});
