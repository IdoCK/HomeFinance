import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, test, vi } from 'vitest';
import MonthlyHome from './MonthlyHome';

const mocks = vi.hoisted(() => ({ home: vi.fn(), planning: vi.fn(), pull: vi.fn(), action: vi.fn(), personId: undefined as number | undefined }));
vi.mock('@/lib/home-api', () => ({ getMonthlyHome: mocks.home }));
vi.mock('@/lib/planning-api', () => ({ getPlanning: mocks.planning, pullSources: mocks.pull, actOnInsight: mocks.action }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.personId, label: mocks.personId ? 'Ido' : 'Household' }) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD' }) }));
vi.mock('@/components/home/monthly-comparison', () => ({ MonthlyComparison: () => <div>Comparison chart</div> }));
vi.mock('@/components/charts/r-donut-chart', () => ({ DonutChart: () => <div>Composition chart</div> }));
vi.mock('@/components/home/category-charts', () => ({ SignedCategories: () => <div>Signed chart</div>, CategoryHistory: () => <div>Category history</div> }));

const blank = () => ({ month: '2020-02', current_month: '2026-11', as_of: '2026-11-02', display_currency: 'USD', months: ['2020-02','2026-11'], person_id: null,
  summary: { income: null, spend: null, net: null, plan: null, remaining_plan: null }, series: [{ month: '2020-02', income: null, spend: null, net: null, plan: null, status: 'empty' }],
  categories: [], changes: [], split: [], comparison_month: '2020-01', composition: 'unavailable', uncategorized: { count: 0, amount: 0 }, display_rate_missing: false,
  coverage: { status: 'empty', complete: null, transaction_count: 0, missing_rates: 0, excluded_count: 0, first_transaction: null, last_transaction: null, note: 'Recorded transactions only. Account and statement coverage has not been verified.' }, plan_note: 'No saved plan for this month. Current budgets are not a historical plan.' });
const current = () => ({ month: '2026-11', as_of: '2026-11-02', currency: 'USD', cash: { accessible: null, protected: 0, available: null, configured_accounts: 0 }, comfortable_spending: null, settings: { refresh_on_open: false }, coverage: {}, obligations: [], worth_a_look: null, assumptions: ['Balances are recorded snapshots.'] });
function show() { return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MonthlyHome /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => { vi.clearAllMocks(); mocks.personId = undefined; mocks.home.mockResolvedValue(blank()); mocks.planning.mockResolvedValue(current()); mocks.pull.mockResolvedValue({ results: [] }); });

test('empty historical month shows unavailable actuals and no invented plan with dated current cash', async () => {
  show();
  expect(await screen.findByRole('heading', { name: 'February 2020' })).toBeInTheDocument();
  expect(screen.getByText(/no recorded activity for this month/i)).toBeInTheDocument();
  expect(screen.getByText(/no saved plan for this month/i)).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: /exact monthly values/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Where the spending went' })).not.toBeInTheDocument();
  expect(screen.getByText(/current cash context/i)).toBeInTheDocument();
  expect(screen.getAllByText(/as of 2026-11-02/i).length).toBeGreaterThan(0);
  expect(screen.getByRole('link', { name: 'Trends' })).toHaveAttribute('href', '/trends');
});

test('month selection requests chosen empty month and remains explicit when revisiting', async () => {
  mocks.home.mockImplementation(({ month }) => Promise.resolve({ ...blank(), month: month ?? '2020-02' }));
  show();
  const input = await screen.findByLabelText('Selected month');
  fireEvent.change(input, { target: { value: '2020-01' } });
  await waitFor(() => expect(mocks.home).toHaveBeenLastCalledWith({ month: '2020-01', display: 'USD', personId: undefined }));
});

test('signed category drill shows merchant and original rows and restores initiating focus', async () => {
  const data = blank();
  mocks.home.mockResolvedValue({ ...data, summary: { income: 100, spend: -20, net: 120, plan: null, remaining_plan: null }, composition: 'signed',
    coverage: { ...data.coverage, status: 'unverified', transaction_count: 1 }, categories: [{ id: 'Shopping', name: 'Shopping', spend: -20, previous: 0, change: -20,
      trend: [], merchants: [{ name: 'Store', spend: -20 }], rows: [{ id: 42, date: '2020-02-10', description: 'Store refund', person: 'Ido', amount: 20, native_amount: 75, native_currency: 'ILS' }] }] });
  show();
  const trigger = await screen.findByRole('button', { name: /explore shopping/i });
  await userEvent.click(trigger);
  expect(screen.getByRole('heading', { name: 'Shopping · February 2020' })).toBeInTheDocument();
  expect(screen.getByText('Store refund')).toBeInTheDocument();
  expect(screen.getByText(/75.00/)).toBeInTheDocument();
  const pullButton = screen.getByRole('button', { name: 'Pull latest' });
  await userEvent.click(pullButton);
  await waitFor(() => expect(mocks.home.mock.calls.length).toBeGreaterThan(1));
  expect(screen.getByRole('button', { name: 'Pull latest' })).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: /back to categories/i }));
  await waitFor(() => expect(screen.getByRole('button', { name: /explore shopping/i })).toHaveFocus());
});

test('read failure offers retry and pull latest refreshes the analytical query', async () => {
  mocks.home.mockRejectedValueOnce(new Error('Offline'));
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'February 2020' })).toBeInTheDocument();
  const calls = mocks.home.mock.calls.length;
  await userEvent.click(screen.getByRole('button', { name: /pull latest/i }));
  await waitFor(() => expect(mocks.pull).toHaveBeenCalledOnce());
  await waitFor(() => expect(mocks.home.mock.calls.length).toBeGreaterThan(calls));
});

test('simplified Home keeps monthly charts and puts optional context behind disclosures', async () => {
  const data = blank();
  mocks.home.mockResolvedValue({ ...data, summary: { income: 100, spend: 20, net: 80, plan: null, remaining_plan: null },
    series: [{ month: '2020-02', income: 100, spend: 20, net: 80, plan: null, status: 'unverified' }],
    coverage: { ...data.coverage, status: 'unverified', transaction_count: 2 } });
  mocks.planning.mockResolvedValue({ ...current(), settings: { refresh_on_open: false, calm_home: true, notifications: false },
    cash: { accessible: 1000, protected: 200, available: 800, configured_accounts: 1 },
    worth_a_look: { id: 'observation', title: 'A spending observation', body: 'Recorded activity changed.', action_label: 'Review', href: '/analysis', evidence: ['Recorded rows'] } });
  show();
  expect(await screen.findByText('Comparison chart')).toBeVisible();
  expect(screen.getByText('Category changes')).not.toBeVisible();
  expect(screen.getByText('Protected reserves')).not.toBeVisible();
  expect(screen.queryByText('A spending observation')).not.toBeInTheDocument();
  await userEvent.click(screen.getByText('Changes and household context'));
  expect(screen.getByRole('heading', { name: 'Category changes' })).toBeVisible();
  await userEvent.click(screen.getByText('Cash and commitments detail'));
  expect(screen.getByText('Protected reserves')).toBeVisible();
});
