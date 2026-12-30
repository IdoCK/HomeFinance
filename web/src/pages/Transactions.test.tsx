import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const updateTransaction = vi.fn().mockResolvedValue({});
const getTransactions = vi.fn();
const getTransferPairs = vi.fn();
const classify = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('@/lib/planning-api', () => ({ classify }));
const scope = vi.hoisted(() => ({ personId: 1 as number | undefined, currency: 'USD' }));
const testPeople = vi.hoisted(() => [{ id: 1, name: 'Ada' }, { id: 2, name: 'Mara' }]);

const ROWS = [
  { id: 1, person_id: 1, date: "2026-05-02", description: "Trader Joes", amount: -84.2, category: "Groceries", source: "card", included: 1, balance: null, person: "Ada", original_amount: -300, original_currency: "ILS", amount_base: -84.2, rate_stale: false },
  { id: 2, person_id: 1, date: "2026-05-03", description: "Paycheck", amount: 5000, category: "Income", source: "bank", included: 1, balance: null, person: "Ada", original_amount: 5000, original_currency: "USD", amount_base: 5000, rate_stale: false },
  { id: 3, person_id: 1, date: "2026-05-05", description: "Netflix", amount: -15.99, category: "Subscriptions", source: "card", included: 1, balance: null, person: "Ada", original_amount: -15.99, original_currency: "USD", amount_base: -15.99, rate_stale: false },
];

vi.mock("@/lib/currency", () => ({
  useCurrency: () => ({ currency: scope.currency, setCurrency: () => {}, symbol: "$", format: (n: number) => `$${n}` }),
  getActiveCurrency: () => scope.currency,
}));
vi.mock("@/lib/persona", () => ({
  usePersona: () => ({
    persona: scope.personId == null ? "joint" : scope.personId === 1 ? "you" : "spouse", personId: scope.personId, label: "Ada",
    people: testPeople, setPersona: () => {},
  }),
}));
vi.mock("@/lib/api", () => ({
  getTransactions: (...a: unknown[]) => getTransactions(...a),
  getTransferPairs: (...a: unknown[]) => getTransferPairs(...a),
  updateTransaction: (...args: unknown[]) => updateTransaction(...args),
}));

import Transactions from "./Transactions";

beforeEach(() => {
  localStorage.clear();
  scope.personId = 1; scope.currency = 'USD';
  getTransactions.mockResolvedValue(ROWS);
  getTransferPairs.mockResolvedValue([]);
});
afterEach(() => { updateTransaction.mockClear(); getTransactions.mockReset(); getTransferPairs.mockReset(); });

test("renders the persona's transactions", async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText("Trader Joes")).toBeInTheDocument());
  expect(screen.getByRole("heading", { level: 1, name: "Ledger" })).toHaveClass("sr-only");
  expect(screen.getByText("Paycheck")).toBeInTheDocument();
  expect(screen.getByText("Netflix")).toBeInTheDocument();
});

test('filters and table sorting, ordering and resizing have keyboard controls', async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText('Trader Joes')).toBeInTheDocument());
  expect(screen.getByRole('searchbox', { name: 'Search transactions' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Filter by category' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Filter by inclusion' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Filter by original currency' })).toBeInTheDocument();
  const sort = screen.getByRole('button', { name: 'Sort by Date' });
  sort.focus();
  await userEvent.keyboard('{Enter}');
  expect(sort.closest('th')).toHaveAttribute('aria-sort', 'ascending');
  expect(screen.queryByText('Column controls')).toBeNull();
  const header = screen.getByRole('columnheader', { name: /Description/ });
  expect(header).toHaveAttribute('draggable', 'true');
  header.focus();
  await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
  expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('Description');
  const resize = screen.getByRole('separator', { name: 'Resize Date column' });
  const previous = Number(resize.getAttribute('aria-valuenow'));
  resize.focus();
  await userEvent.keyboard('{ArrowRight}');
  expect(Number(screen.getByRole('separator', { name: 'Resize Date column' }).getAttribute('aria-valuenow'))).toBe(previous + 10);
});

test("shows an Original column header", async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText("Trader Joes")).toBeInTheDocument());
  expect(screen.getByRole('columnheader', { name: /Original/i })).toBeInTheDocument();
});

test("search filters rows by description", async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText("Trader Joes")).toBeInTheDocument());
  await userEvent.type(screen.getByPlaceholderText(/search/i), "netflix");
  expect(screen.queryByText("Trader Joes")).not.toBeInTheDocument();
  expect(screen.getByText("Netflix")).toBeInTheDocument();
});

test("editing a category calls updateTransaction", async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText("Netflix")).toBeInTheDocument());
  const input = screen.getByDisplayValue("Subscriptions");
  await userEvent.clear(input);
  await userEvent.type(input, "Streaming");
  await userEvent.tab();
  expect(updateTransaction).toHaveBeenCalledWith(3, { category: "Streaming" });
});

test("toggling Included calls updateTransaction", async () => {
  const changed = vi.fn();
  render(<Transactions onChanged={changed} />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText("Trader Joes")).toBeInTheDocument());
  await userEvent.click(screen.getByLabelText("Include Trader Joes"));
  expect(updateTransaction).toHaveBeenCalledWith(1, { included: false });
  await waitFor(() => expect(changed).toHaveBeenCalled());
});

test('editing keeps the display-currency amount after a storage-currency PATCH response', async () => {
  updateTransaction.mockResolvedValueOnce({ ...ROWS[0], amount: -300, category: 'Food' });
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText('Trader Joes')).toBeInTheDocument());
  const input = screen.getByDisplayValue('Groceries');
  await userEvent.clear(input);
  await userEvent.type(input, 'Food');
  await userEvent.tab();
  await waitFor(() => expect(getTransactions).toHaveBeenCalledTimes(2));
  expect(screen.getByText('-$84.20')).toBeInTheDocument();
  expect(screen.queryByText('-$300.00')).not.toBeInTheDocument();
});

test('pending provider activity is visible and cannot be included in spending', async () => {
  getTransactions.mockResolvedValueOnce([{ ...ROWS[0], included: 0, state: 'pending' }]);
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByText('Pending · not counted')).toBeInTheDocument());
  expect(screen.getByLabelText('Include Trader Joes')).toBeDisabled();
});

test("transfer-pair banner excludes both sides", async () => {
  getTransferPairs.mockResolvedValueOnce([
    { amount: 500, out_id: 2, in_id: 1, out_date: "2026-05-01", in_date: "2026-05-02",
      out_desc: "Zelle out", in_desc: "Zelle in", out_person: 1, in_person: 2,
      days_apart: 1, cross_person: true, both_included: true },
  ]);
  render(<Transactions />, { wrapper: MemoryRouter });
  await waitFor(() => expect(screen.getByLabelText("Transfer pairs")).toBeInTheDocument());
  expect(screen.getByText(/1 transfer pair detected/i)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /exclude both/i }));
  expect(updateTransaction).toHaveBeenCalledWith(2, { included: false });
  expect(updateTransaction).toHaveBeenCalledWith(1, { included: false });
});


test('classification lives in the filtered ledger and changes effective inclusion without rewriting raw flags', async () => {
  getTransactions.mockResolvedValue([{ ...ROWS[0], classification: 'card_payment' }, { ...ROWS[1], classification: 'auto' }]);
  render(<Transactions />, { wrapper: MemoryRouter });
  const select = await screen.findByLabelText('Classification for Trader Joes');
  expect(select).toHaveValue('card_payment');
  expect(screen.getByLabelText('Include Trader Joes')).toBeChecked();
  expect(screen.getByText('Not counted · card payment')).toBeInTheDocument();
  getTransactions.mockResolvedValue([{ ...ROWS[0], classification: 'auto' }, { ...ROWS[1], classification: 'auto' }]);
  await userEvent.selectOptions(select, 'auto');
  await waitFor(() => expect(classify).toHaveBeenCalledWith(1, 'auto'));
  await waitFor(() => expect(screen.queryByText('Not counted · card payment')).not.toBeInTheDocument());
  expect(screen.getByLabelText('Include Trader Joes')).toBeChecked();
  expect(updateTransaction).not.toHaveBeenCalled();
  await userEvent.type(screen.getByRole('searchbox'), 'paycheck');
  expect(screen.queryByLabelText('Classification for Trader Joes')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Classification for Paycheck')).toBeInTheDocument();
});

test('classification failures preserve the selected type and identify the unsaved change', async () => {
  getTransactions.mockResolvedValue([{ ...ROWS[0], classification: 'auto' }]);
  classify.mockRejectedValueOnce(new Error('Unavailable'));
  render(<Transactions />, { wrapper: MemoryRouter });
  const select = await screen.findByLabelText('Classification for Trader Joes');
  await userEvent.selectOptions(select, 'transfer');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this classification');
  expect(screen.getByLabelText('Classification for Trader Joes')).toHaveValue('auto');
  expect(screen.getByLabelText('Include Trader Joes')).toBeChecked();
});

test('classifying another row preserves an in-progress category edit and saved grid preferences', async () => {
  localStorage.setItem('homefinance.txn.column_order', JSON.stringify(['description', 'date', 'category', 'original', 'amount', 'included']));
  localStorage.setItem('homefinance.txn.column_sizing', JSON.stringify({ description: 430, original: 150 }));
  render(<Transactions />, { wrapper: MemoryRouter });
  const input = await screen.findByLabelText('Category for Trader Joes');
  // A still-focused draft is intentionally unsaved until blur.
  input.focus();
  fireEvent.change(input, { target: { value: 'Fresh groceries' } });
  fireEvent.change(screen.getByLabelText('Classification for Paycheck'), { target: { value: 'planned' } });
  await waitFor(() => expect(classify).toHaveBeenCalledWith(2, 'planned'));
  expect(screen.getByLabelText('Category for Trader Joes')).toHaveValue('Fresh groceries');
  expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('Description');
  expect(screen.getByLabelText('Resize Original column')).toHaveAttribute('aria-valuenow', '150');
});


test('Home transaction deep links reveal and focus the actual row in the ledger', async () => {
  render(<MemoryRouter initialEntries={['/transactions?transaction_id=3']}><Transactions /></MemoryRouter>);
  expect(await screen.findByLabelText('Classification for Netflix')).toBeInTheDocument();
  expect(screen.queryByLabelText('Classification for Trader Joes')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Classification for Netflix').closest('tr')).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Show all transactions' }));
  expect(screen.getByLabelText('Classification for Trader Joes')).toBeInTheDocument();
});


test('a saved classification stays visible if the follow-up refresh fails', async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  const select = await screen.findByLabelText('Classification for Trader Joes');
  getTransactions.mockRejectedValueOnce(new Error('Refresh unavailable'));
  await userEvent.selectOptions(select, 'transfer');
  expect(await screen.findByRole('alert')).toHaveTextContent('Classification saved');
  expect(screen.getByLabelText('Classification for Trader Joes')).toHaveValue('transfer');
  expect(screen.getByLabelText('Include Trader Joes')).toBeChecked();
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const SCOPE_PAIR = { amount: 500, out_id: 2, in_id: 1, out_date: '2026-05-01', in_date: '2026-05-02', out_desc: 'Zelle out', in_desc: 'Zelle in', out_person: 1, in_person: 2, days_apart: 1, cross_person: true, both_included: true };

test.each(['classification', 'inclusion', 'category', 'transfer'])('%s refresh cannot replace a newly selected person and currency', async (operation) => {
  const oldRefresh = deferred<typeof ROWS>();
  const nextScope = [{ ...ROWS[0], id: 8, person_id: 2, person: 'Mara', description: 'Mara purchase', amount: -740, original_amount: -740, original_currency: 'ILS' }];
  getTransactions.mockResolvedValueOnce(ROWS).mockReturnValueOnce(oldRefresh.promise).mockResolvedValue(nextScope);
  getTransferPairs.mockResolvedValueOnce([SCOPE_PAIR]).mockResolvedValue([]);
  const changed = vi.fn();
  const { rerender } = render(<Transactions onChanged={changed} />, { wrapper: MemoryRouter });
  await screen.findByLabelText('Classification for Trader Joes');
  if (operation === 'classification') fireEvent.change(screen.getByLabelText('Classification for Trader Joes'), { target: { value: 'transfer' } });
  if (operation === 'inclusion') fireEvent.click(screen.getByLabelText('Include Trader Joes'));
  if (operation === 'category') {
    const input = screen.getByLabelText('Category for Trader Joes');
    fireEvent.change(input, { target: { value: 'Food' } }); fireEvent.blur(input);
  }
  if (operation === 'transfer') fireEvent.click(screen.getByRole('button', { name: 'Exclude both' }));
  await waitFor(() => expect(getTransactions).toHaveBeenCalledTimes(2));
  scope.personId = 2; scope.currency = 'ILS';
  rerender(<Transactions onChanged={changed} />);
  await screen.findByLabelText('Classification for Mara purchase');
  await act(async () => { oldRefresh.resolve(ROWS); await oldRefresh.promise; });
  expect(screen.getByLabelText('Classification for Mara purchase')).toBeInTheDocument();
  expect(screen.queryByLabelText('Classification for Trader Joes')).not.toBeInTheDocument();
  expect(screen.getByText('-\u20aa740.00')).toBeInTheDocument();
});

test('a delayed classification write cannot mutate the newly loaded scope', async () => {
  const write = deferred<object>();
  classify.mockReturnValueOnce(write.promise);
  const changed = vi.fn();
  const { rerender } = render(<Transactions onChanged={changed} />, { wrapper: MemoryRouter });
  fireEvent.change(await screen.findByLabelText('Classification for Trader Joes'), { target: { value: 'card_payment' } });
  scope.currency = 'ILS';
  getTransactions.mockResolvedValue([{ ...ROWS[0], amount: -300, classification: 'auto' }]);
  rerender(<Transactions onChanged={changed} />);
  await waitFor(() => expect(getTransactions).toHaveBeenCalledWith({ personId: 1, display: 'ILS' }));
  await act(async () => { write.resolve({}); await write.promise; });
  expect(screen.getByLabelText('Classification for Trader Joes')).toHaveValue('auto');
  expect(getTransactions).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalled();
});

test('a failed second leg still refreshes the ledger and identifies the affected side', async () => {
  getTransferPairs.mockResolvedValueOnce([SCOPE_PAIR]);
  updateTransaction.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Failed'));
  render(<Transactions />, { wrapper: MemoryRouter });
  await userEvent.click(await screen.findByRole('button', { name: 'Exclude both' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('incoming transfer');
  await waitFor(() => expect(getTransactions).toHaveBeenCalledTimes(2));
});

test('persisted transfer exclusions invalidate Home even when the follow-up read fails', async () => {
  getTransferPairs.mockResolvedValueOnce([SCOPE_PAIR]);
  const changed = vi.fn();
  render(<Transactions onChanged={changed} />, { wrapper: MemoryRouter });
  await screen.findByRole('button', { name: 'Exclude both' });
  getTransactions.mockRejectedValueOnce(new Error('Read unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Exclude both' }));
  await waitFor(() => expect(changed).toHaveBeenCalled());
  expect(await screen.findByRole('alert')).toHaveTextContent('Transfer exclusions saved');
});

test("description width tracks filtered text and clamps an old wide column preference", async () => {
  const key = "homefinance.txn.column_sizing";
  const saved = localStorage.getItem(key);
  const description = "Long statement reference ".repeat(12);
  localStorage.setItem(key, JSON.stringify({ description: 560 }));
  getTransactions.mockResolvedValue([...ROWS, { ...ROWS[0], id: 77, description }]);
  try {
    render(<Transactions />, { wrapper: MemoryRouter });
    const cell = await screen.findByTitle(description.trimEnd());
    expect(cell).toHaveStyle({ whiteSpace: "normal", overflowWrap: "anywhere" });
    const width = () => Number(screen.getByRole("separator", { name: "Resize Description column" }).getAttribute("aria-valuenow"));
    expect(width()).toBe(300);
    await userEvent.type(screen.getByRole("searchbox"), "netflix");
    expect(width()).toBeLessThan(150);
  } finally {
    if (saved == null) localStorage.removeItem(key);
    else localStorage.setItem(key, saved);
  }
});

test.each([false, true])('column filters are always available and clear together (narrow: %s)', async narrow => {
  scope.personId = undefined;
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: narrow })));
  try {
    render(<Transactions />, { wrapper: MemoryRouter });
    await screen.findByText('Trader Joes');
    expect(screen.queryByRole('button', { name: /more filters|hide filters/i })).toBeNull();
    expect(screen.queryByText(/filter individual columns|the raw checkbox/i)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Transaction table' }) !== null).toBe(!narrow);
    for (const name of ['Date', 'Description', 'Person', 'Category', 'Amount', 'Original', 'Classification', 'Included']) {
      expect(screen.getByLabelText(`Search ${name} column`)).toBeVisible();
    }
    await userEvent.type(screen.getByLabelText('Search Original column'), 'ILS');
    expect(screen.queryByText('Netflix')).toBeNull();
    await userEvent.type(screen.getByLabelText('Search Description column'), 'pay');
    expect(screen.getByText('No transactions match these filters.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByLabelText('Search Original column')).toHaveValue('');
    expect(screen.getByText('Netflix')).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a desktop day filter survives the switch to cards and clears back to the month picker', async () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => media);
  try {
    render(<Transactions />, { wrapper: MemoryRouter });
    const date = () => screen.getByLabelText('Search Date column');
    await screen.findByText('Trader Joes');
    fireEvent.change(date(), { target: { value: '2026-05-02' } });
    act(() => {
      media.matches = true;
      media.dispatchEvent(new Event('change'));
    });
    expect(date()).toHaveValue('2026-05-02');
    expect(screen.queryByText('Netflix')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(date()).toHaveAttribute('type', 'month');
    fireEvent.change(date(), { target: { value: '2026-05' } });
    expect(screen.getByText('Netflix')).toBeVisible();
    expect(screen.getByText('Trader Joes')).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("searches displayed amounts and classifications and combines column filters", async () => {
  render(<Transactions />, { wrapper: MemoryRouter });
  await screen.findByText("Trader Joes");
  const global = screen.getByRole("searchbox");
  await userEvent.type(global, "Automatic");
  expect(screen.getByText("Trader Joes")).toBeVisible();
  await userEvent.clear(global);
  await userEvent.type(global, "$5,000");
  expect(screen.getByText("Paycheck")).toBeVisible();
  expect(screen.queryByText("Netflix")).toBeNull();
  await userEvent.clear(global);
  await userEvent.type(screen.getByLabelText("Search Date column"), "2026-05");
  await userEvent.type(screen.getByLabelText("Search Original column"), "ILS");
  await userEvent.type(screen.getByLabelText("Search Included column"), "yes");
  expect(screen.getByText("Trader Joes")).toBeVisible();
  expect(screen.queryByText("Netflix")).toBeNull();
  expect(screen.queryByText("Paycheck")).toBeNull();
});

test('household and each person retain their column order and widths after switching and reopening', async () => {
  scope.personId = undefined;
  const { rerender, unmount } = render(<Transactions />, { wrapper: MemoryRouter });
  const first = () => screen.getAllByRole('columnheader')[0];
  const width = () => Number(screen.getByLabelText('Resize Date column').getAttribute('aria-valuenow'));
  const resize = () => fireEvent.keyDown(screen.getByLabelText('Resize Date column'), { key: 'ArrowRight' });
  const left = (name: RegExp) => fireEvent.keyDown(screen.getByRole('columnheader', { name }), { key: 'ArrowLeft', altKey: true });
  const switchTo = async (personId?: number) => {
    scope.personId = personId;
    rerender(<Transactions />);
    await screen.findByText('Trader Joes');
  };
  await screen.findByText('Trader Joes');
  const initial = width();
  left(/Person/);
  left(/Person/);
  resize();
  expect(first()).toHaveTextContent('Person');
  await switchTo(1);
  expect(width()).toBe(initial);
  left(/Description/);
  resize();
  resize();
  await switchTo(2);
  expect(first()).toHaveTextContent('Date');
  expect(width()).toBe(initial);
  await switchTo();
  expect(first()).toHaveTextContent('Person');
  expect(width()).toBe(initial + 10);
  await switchTo(1);
  expect(first()).toHaveTextContent('Description');
  expect(width()).toBe(initial + 20);
  unmount();
  scope.personId = undefined;
  render(<Transactions />, { wrapper: MemoryRouter });
  await screen.findByText('Trader Joes');
  expect(first()).toHaveTextContent('Person');
  expect(width()).toBe(initial + 10);
});
