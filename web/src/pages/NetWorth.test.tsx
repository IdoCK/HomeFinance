import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const apiSend = vi.fn().mockResolvedValue({ ok: true });
const addAccount = vi.fn().mockResolvedValue({ ok: true, id: 9 });
const updateAccountBalance = vi.fn().mockResolvedValue({ ok: true });
const deleteAccount = vi.fn().mockResolvedValue({ ok: true });
const getReconciliation = vi.fn().mockResolvedValue({ statements: [] });
const getAccountHistory = vi.fn().mockResolvedValue({ snapshots: [] });
const getAccountImports = vi.fn().mockResolvedValue({ imports: [] });
const recordAccountSnapshot = vi.fn().mockResolvedValue({ ok: true });
const populateFromStatements = vi.fn().mockResolvedValue({ ok: true, recorded: 2 });
const getNetWorthProjection = vi.fn();
const NO_GROWTH = {
  current_net: 25000, trailing_abs: null, trailing_pct: null, cagr: null, span_years: null,
  fire_number: null, pct_to_fire: null, runway_months: null, monthly_expenses: 0, monthly_committed: 0,
};
const getNetWorthGrowth = vi.fn().mockResolvedValue(NO_GROWTH);
const worth = {
  summary: { assets: 30000, liabilities: 5000, net: 25000 },
  delta: 2000,
  accounts: [
    { id: 1, person_id: 1, name: "Vanguard", kind: "investment", is_asset: 1, balance: 30000, original_balance: 30000, updated_at: "2026-06-19" },
    { id: 2, person_id: 1, name: "Visa", kind: "credit_card", is_asset: 0, balance: 5000, original_balance: 5000, updated_at: "2026-06-19" },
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
  apiSend: (...a: unknown[]) => apiSend(...a),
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
  vi.clearAllMocks();
  demo.isBrowserDemo = false;
  display = "USD";
  getAccountHistory.mockReset();
  getAccountHistory.mockResolvedValue({ snapshots: [] });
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

test("shows recorded household changes without requesting a hypothetical projection", async () => {
  mockPersonId = undefined;
  render(<NetWorth />);
  expect(await screen.findByLabelText("Recorded net worth")).toHaveTextContent("+$2,000.00");
  expect(screen.queryByLabelText("Net worth projection")).toBeNull();
  expect(getNetWorthProjection).not.toHaveBeenCalled();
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
  expect(screen.queryByLabelText("Balance history for Vanguard")).toBeNull();
  await userEvent.click(screen.getByText("Vanguard"));
  const row = screen.getByText("Vanguard").closest("li")!;
  const graph = within(row).getByRole("slider", { name: "Vanguard balance history" });
  expect(within(row).getByRole("button", { name: /hide history/i })).toHaveAttribute("aria-expanded", "true");
  graph.focus();
  await userEvent.keyboard("{Home}");
  expect(graph).toHaveAttribute("aria-valuetext", "Jan 1, 2026, $28,000.00");
  await userEvent.click(screen.getByRole("button", { name: /Show history for Visa/ }));
  expect(screen.getByRole("slider", { name: "Visa balance history" })).toHaveAttribute("aria-valuenow", "1");
  expect(screen.queryByLabelText("Balance history for Vanguard")).toBeNull();
  const visa = screen.getByRole("button", { name: /hide history for Visa/i });
  visa.focus();
  await userEvent.keyboard("{Enter}");
  expect(visa).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByLabelText("Balance history for Visa")).toBeNull();
});

test("history uses original amounts in the account currency and preserves missing points", async () => {
  getNetWorth.mockResolvedValueOnce({ ...worth, accounts: [{ ...worth.accounts[0], currency: "ILS" }] });
  getAccountHistory.mockResolvedValueOnce({ snapshots: [
    { date: "2026-01-01", balance: 100, display_currency: "USD", original_balance: 380, original_currency: "ILS" },
    { date: "2026-01-02", balance: null, display_currency: "USD" },
    { date: "2026-01-03", balance: 200, display_currency: "USD", original_balance: 730, original_currency: "ILS" },
  ] });
  render(<NetWorth />);
  await userEvent.click(await screen.findByText("Vanguard"));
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
  await userEvent.click(await screen.findByText("Vanguard"));
  expect(await screen.findByText(/only one dated balance/i)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add past balance for Vanguard" }));
  await userEvent.type(screen.getByLabelText("Snapshot date for Vanguard"), "2026-03-31");
  await userEvent.type(screen.getByLabelText("Snapshot balance for Vanguard"), "31000");
  await userEvent.click(screen.getByRole("button", { name: "Save past balance" }));
  expect(recordAccountSnapshot).toHaveBeenCalledWith(1, "2026-03-31", 31000);
  expect(updateAccountBalance).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledWith("Vanguard · Historical balance saved for Mar 31, 2026");
  expect(await screen.findByRole("slider", { name: "Vanguard balance history" }))
    .toHaveAttribute("aria-valuetext", "Mar 31, 2026, $31,000.00");
});

test("Manage panel populates month-end balances from a picked statement", async () => {
  getAccountImports.mockResolvedValueOnce({ imports: [{ file_hash: "h1", filename: "april.csv", count: 12 }] });
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: "Add past balance for Vanguard" }));
  await userEvent.click(await screen.findByText("Add month-end balances from statements"));
  expect(screen.queryByRole("checkbox")).toBeNull();
  const file = screen.getByRole("button", { name: /april.csv/ });
  const add = screen.getByRole("button", { name: "Add month-end balances" });
  expect(add).toBeDisabled();
  await userEvent.click(file);
  expect(file).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(add);
  expect(populateFromStatements).toHaveBeenCalledWith(1, ["h1"]);
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("Vanguard · 2 month-end balances added");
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

test("today’s balance requires explicit submission and never writes through history", async () => {
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  expect(screen.queryByLabelText("Balance for Vanguard")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Update balance for Vanguard" }));
  expect(screen.queryByLabelText("Snapshot date for Vanguard")).toBeNull();
  const bal = screen.getByDisplayValue("30000");
  await userEvent.clear(bal);
  await userEvent.type(bal, "31000");
  await userEvent.tab();
  expect(updateAccountBalance).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Save today’s balance" }));
  expect(updateAccountBalance).toHaveBeenCalledWith(1, 31000);
  expect(recordAccountSnapshot).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledWith("Vanguard · Today’s balance updated");
  expect(getAccountImports).not.toHaveBeenCalled();
});

test("removing an account calls deleteAccount", async () => {
  render(<NetWorth />);
  await waitFor(() => expect(screen.getByText("Vanguard")).toBeInTheDocument());
  await userEvent.click(screen.getByText("Vanguard"));
  await userEvent.click(screen.getByRole("button", { name: "Remove Vanguard account" }));
  expect(deleteAccount).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
  expect(toast.success).toHaveBeenCalledWith("Vanguard removed");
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

test("browser demo allows account inspection while keeping balances read-only", async () => {
  demo.isBrowserDemo = true;
  getAccountHistory.mockImplementation(async (id: number) => ({ snapshots: [
    { date: "2026-06-19", balance: id === 1 ? 30000 : 5000 },
    { date: "2026-01-01", balance: id === 1 ? 28000 : 4100 },
  ] }));
  render(<NetWorth />);
  const recorded = await screen.findByLabelText("Recorded net worth");
  expect(recorded).toHaveTextContent("Since Jan 1, 2026+$2,000.00");
  const balances = screen.getByLabelText("Account balances");
  expect(balances).toHaveTextContent("Vanguard");
  expect(balances).toHaveTextContent("$30,000.00");
  expect(balances).toHaveTextContent("$5,000.00");
  expect(recorded.compareDocumentPosition(balances) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole("button", { name: /update|add|remove|record|populate/i })).toBeNull();
  expect(document.querySelector("input,form")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Assets" }));
  await userEvent.click(screen.getByText("Visa"));
  expect(balances).toHaveTextContent(/dated balances in the desktop app/i);
  expect(screen.getByRole("slider", { name: "Visa balance history" })).toHaveAttribute("aria-valuetext", "Jun 19, 2026, $5,000.00");
  expect(screen.getByRole("slider", { name: "Assets history" })).toBeInTheDocument();
  expect(screen.queryByText(/reconciliation/i)).toBeNull();
  expect(getAccountHistory).toHaveBeenCalledTimes(2);
  expect(getAccountImports).not.toHaveBeenCalled();
  expect(getReconciliation).not.toHaveBeenCalled();
  expect(getNetWorthGrowth).toHaveBeenCalledTimes(1);
  expect(getNetWorthProjection).not.toHaveBeenCalled();
});

test("empty demo shows no invented zero balance, empty plots or setup instructions", async () => {
  demo.isBrowserDemo = true;
  getNetWorth.mockResolvedValueOnce({
    summary: { net: 0, assets: 0, liabilities: 0 }, accounts: [], trend: [], delta: null,
  });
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
  render(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("Unavailable");
  expect(screen.getByLabelText("Account balances")).toHaveTextContent("Unavailable");
  expect(screen.getByText(/missing exchange rate/i)).toHaveTextContent("ILS");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByText(/NaN|\$0\.00/)).toBeNull();
});

test("persona and currency switches clear previous totals, charts, growth and drafts while loading", async () => {
  getNetWorthGrowth.mockResolvedValueOnce({ ...NO_GROWTH, cagr: .08 });
  const { rerender } = render(<NetWorth />);
  expect(await screen.findByLabelText("Recorded net worth")).toBeInTheDocument();
  expect(screen.getByLabelText("Wealth stats")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add past balance for Vanguard" }));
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
  rerender(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("₪25,000.00");
  resolvePrevious({ ...worth, summary: { net: 123, assets: 123, liabilities: 0 } });
  expect(screen.getByRole("slider", { name: "Net worth history" })).toHaveAttribute("aria-valuetext", expect.stringContaining("₪25,000.00"));
  expect(screen.getByTestId("networth-total")).toHaveTextContent("₪25,000.00");
  expect(screen.getByLabelText("Recorded net worth")).toHaveTextContent("-₪900.00");
  for (const read of [getNetWorth, getNetWorthGrowth]) {
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ personId: undefined, display: "ILS" }));
  }
});

test("desktop edits the original currency and refreshes derived metrics", async () => {
  display = "ILS";
  getNetWorth.mockResolvedValueOnce({
    ...worth, accounts: [{ ...worth.accounts[0], original_balance: 8000, currency: "USD" }],
  });
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balance for Vanguard" }));
  const field = await screen.findByLabelText("Balance for Vanguard");
  expect(field).toHaveValue(8000);
  expect(screen.getByLabelText("Account balances")).toHaveTextContent("₪30,000.00");
  await userEvent.clear(field);
  await userEvent.type(field, "8100");
  await userEvent.click(screen.getByRole("button", { name: "Save today’s balance" }));
  expect(updateAccountBalance).toHaveBeenCalledWith(1, 8100);
  await waitFor(() => expect(getNetWorth).toHaveBeenCalledTimes(2));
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
  expect(toast.success).toHaveBeenCalledWith("Car added");
  expect(addAccount).toHaveBeenCalledWith({
    personId: 1, name: "Car", balance: 15000, currency: "ILS", kind: "loan", isAsset: false,
  });
});

test("the month picker shows carried balances, filters later observations and defaults edits to month end", async () => {
  getAccountHistory.mockResolvedValueOnce({ snapshots: [
    { date: "2026-04-30", balance: 27000 },
    { date: "2026-05-11", balance: 28000 },
    { date: "2026-06-19", balance: 30000 },
  ] });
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
  expect(screen.queryByRole("button", { name: /Update balance for/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Add past balance for Vanguard" }));
  const date = screen.getByLabelText("Snapshot date for Vanguard");
  expect(screen.getByRole("slider", { name: "Vanguard balance history" }))
    .toHaveAttribute("aria-valuetext", "May 11, 2026, $28,000.00");
  expect(date).toHaveValue("2026-05-31");
  expect(date).toHaveAttribute("max", "2026-05-31");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.click(screen.getByRole("button",{name:"Add past balances"}));
  expect(screen.getByLabelText("Past date")).toHaveValue("2026-05-31");
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole('button',{name:'Next snapshot'}));
  expect(screen.getByTestId("networth-total")).toHaveTextContent("$25,000.00");
});

test("rejects future history, warns when a day already has a balance and cancels without writing", async () => {
  getAccountHistory.mockResolvedValueOnce({ snapshots: [{ date: "2026-03-01", balance: 700 }] });
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Add past balance for Vanguard" }));
  const date = screen.getByLabelText("Snapshot date for Vanguard");
  await userEvent.type(date, "2099-01-01");
  await userEvent.type(screen.getByLabelText("Snapshot balance for Vanguard"), "800");
  expect(date).toBeInvalid();
  await userEvent.click(screen.getByRole("button", { name: "Save past balance" }));
  await userEvent.clear(date);
  await userEvent.type(date, "2026-03-01");
  expect(screen.getByText(/Already recorded/)).toHaveTextContent("$700.00");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByLabelText("Snapshot date for Vanguard")).toBeNull();
  expect(recordAccountSnapshot).not.toHaveBeenCalled();
  expect(updateAccountBalance).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

test("failed updates keep the draft for retry and never show a success toast", async () => {
  updateAccountBalance.mockRejectedValueOnce(new Error("offline"));
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balance for Visa" }));
  const amount = screen.getByLabelText("Balance for Visa");
  await userEvent.clear(amount);
  await userEvent.type(amount, "0");
  const save = screen.getByRole("button", { name: "Save today’s balance" });
  await userEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
  expect(amount).toHaveValue(0);
  await userEvent.click(save);
  expect(updateAccountBalance).toHaveBeenLastCalledWith(2, 0);
  expect(toast.success).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("prevents duplicate updates and waits for the server before confirming", async () => {
  let finish!: () => void;
  updateAccountBalance.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balance for Vanguard" }));
  const save = screen.getByRole("button", { name: "Save today’s balance" });
  await userEvent.dblClick(save);
  expect(save).toBeDisabled();
  expect(updateAccountBalance).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText("Balance for Vanguard")).toBeNull();
});

test("a statement with no new dates gives feedback without claiming an update", async () => {
  getAccountImports.mockResolvedValueOnce({ imports: [{ file_hash: "h1", filename: "may.csv", count: 12 }] });
  populateFromStatements.mockResolvedValueOnce({ recorded: 0, skipped: 1 });
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Add past balance for Visa" }));
  await userEvent.click(await screen.findByText("Add month-end balances from statements"));
  await userEvent.click(screen.getByRole("button", { name: /may.csv/ }));
  await userEvent.click(screen.getByRole("button", { name: "Add month-end balances" }));
  expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("No new dates"));
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.getByText(/Existing balances preserved/)).toBeVisible();
});

test("a different set of recorded accounts cannot produce a monthly gain", async () => {
  getNetWorth.mockResolvedValueOnce({ ...worth, monthly: [
    { date: "2026-05-31", net: 0, assets: 0, liabilities: 0, accounts: [{id: 2, status: "current"}] },
    { date: "2026-06-30", net: 800, assets: 800, liabilities: 0, accounts: [{id: 1, status: "current"}] },
  ] });
  render(<NetWorth />);
  expect(await screen.findByTestId("networth-total")).toHaveTextContent("$800.00");
  expect(screen.queryByText("Since May 2026")).toBeNull();
});

test("bulk updates use today, skip blanks, preserve zero and emit one success message", async () => {
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balances" }));
  const dialog = within(screen.getByRole("dialog", { name: "Update today’s balances" }));
  expect(dialog.queryByLabelText("Past date")).toBeNull();
  await userEvent.type(dialog.getByLabelText("Today’s balance for Visa in USD"), "0");
  await userEvent.click(dialog.getByRole("button", { name: "Update today" }));
  const today = new Date();
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()]
    .map(n => String(n).padStart(2, "0")).join("-");
  expect(apiSend).toHaveBeenCalledExactlyOnceWith("POST", "/networth/balances", {
    date, balances: [{ account_id: 2, balance: 0 }],
  });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("1 balance updated for today");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("bulk historical entries use their own draft, date, original amounts and a single toast", async () => {
  getAccountHistory.mockResolvedValueOnce({ snapshots: [{date: "2026-03-31", balance: 27000}] });
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balances" }));
  const dialog = within(screen.getByRole("dialog"));
  await userEvent.click(dialog.getByRole("button", { name: "Reuse current value for Vanguard" }));
  await userEvent.click(dialog.getByRole("button", { name: "Add past balances" }));
  expect(dialog.queryByRole("button", { name: /Reuse current/ })).toBeNull();
  const date = dialog.getByLabelText("Past date");
  await userEvent.clear(date);
  await userEvent.type(date, "2026-03-31");
  expect(dialog.getByText("27,000.00")).toBeVisible();
  const value = dialog.getByLabelText("Past balance for Vanguard in USD");
  expect(value).toHaveValue(null);
  await userEvent.type(value, "27050");
  await userEvent.type(dialog.getByLabelText("Past balance for Visa in USD"), "4000");
  await userEvent.click(dialog.getByRole("button", { name: "Back to today" }));
  expect(dialog.getByLabelText("Today’s balance for Vanguard in USD")).toHaveValue(30000);
  await userEvent.click(dialog.getByRole("button", { name: "Add past balances" }));
  await userEvent.click(dialog.getByRole("button", { name: "Save to history" }));
  expect(apiSend).toHaveBeenCalledExactlyOnceWith("POST", "/networth/balances", {
    date: "2026-03-31", balances: [{account_id: 1, balance: 27050}, {account_id: 2, balance: 4000}],
  });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith("2 balances saved to history for Mar 31, 2026");
});

test("a failed bulk request leaves entries available for retry", async () => {
  apiSend.mockRejectedValueOnce(new Error("offline"));
  render(<NetWorth />);
  await userEvent.click(await screen.findByRole("button", { name: "Update balances" }));
  const dialog = within(screen.getByRole("dialog"));
  const input = dialog.getByLabelText("Today’s balance for Visa in USD");
  await userEvent.type(input, "600");
  await userEvent.click(dialog.getByRole("button", { name: "Update today" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Could not save balances");
  expect(input).toHaveValue(600);
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
});
