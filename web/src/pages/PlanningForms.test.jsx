import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, test, vi } from 'vitest';
import Plan from './Plan';
import { PlanStrip } from '@/components/calm';
import Security from './Security';
import { ReviewPreferences } from '@/components/review-preferences';
const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), expense: vi.fn(), accessible: vi.fn(), settings: vi.fn(), update: vi.fn(), transition: vi.fn(), weekly: vi.fn() }));
vi.mock('@/lib/planning-api', () => ({ getPlanning: mocks.get, savePlanningSettings: mocks.save, addExpense: mocks.expense, setAccessible: mocks.accessible, updateExpense: mocks.update, transitionExpense: mocks.transition, saveWeeklyCategories: mocks.weekly }));
vi.mock('@/lib/api', () => ({ apiGet: mocks.settings }));
let personId;
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId }) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'ILS' }) }));
function show(element) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(element, { wrapper: ({ children }) => <QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider> });
  return { ...view, client };
}
beforeEach(() => {
  personId = 1;
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ month_plan: { income: 3000, actual_spend: 100, planned_spend: 400, remaining_plan: 300 }, weekly: [], weekly_categories: [{ category: 'Groceries', selected: false }, { category: 'Rent', selected: false }], obligations: [], planned_expenses: [{ id: 1, name: 'Travel', amount: 370, original_amount: 100, currency: 'USD', display_currency: 'ILS', due_date: '2026-12-10', status: 'planned', match_candidates: [{ id: 8, date: '2026-12-09', description: 'TRAVEL', amount: -100, currency: 'USD' }] }], expense_history: [], assumptions: [], cash: { accessible: 5000, protected: 0, available: 5000, accounts_updated_at: '2026-11-01' }, emergency: { target: 8000, gap: 3000, progress_percent: 62.5, balance_as_of: '2026-11-01' }, accounts: [], forecast: [], scenarios: [] });
  mocks.settings.mockResolvedValue({ protected_cash: 0, emergency_target: 0, monthly_income: 0, scenario_income_1: 0, scenario_income_2: 0, review_frequency: 'weekly', notifications: false, calm_home: false, refresh_on_open: false });
  mocks.save.mockResolvedValue({ ok: true });
  mocks.expense.mockResolvedValue({ id: 2 });
  mocks.update.mockResolvedValue({ ok: true });
  mocks.transition.mockResolvedValue({ ok: true });
  mocks.weekly.mockResolvedValue({ ok: true });
});
test('planned purchase writes explicit native currency and shows converted reservations correctly', async () => {
  show(<Plan />);
  expect(await screen.findByText('₪370')).toBeInTheDocument();
  expect(screen.queryByText('$370')).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('What’s planned?'), 'Appliance');
  await userEvent.type(screen.getByLabelText('Amount'), '1200');
  await userEvent.type(screen.getByLabelText('Expected date'), '2026-12-01');
  await userEvent.click(screen.getByRole('button', { name: 'Add planned expense' }));
  await waitFor(() => expect(mocks.expense).toHaveBeenCalledWith({ name: 'Appliance', amount: 1200, currency: 'ILS', due_date: '2026-12-01', budgeted: false, person_id: 1 }, expect.anything()));
});
test('security assumptions remain explicitly USD and empty optional fields save as zero', async () => {
  show(<Security />);
  const input = await screen.findByLabelText('Monthly income assumption · USD');
  await userEvent.clear(input);
  await userEvent.type(screen.getByLabelText('Protected cash · USD'), '200');
  await userEvent.click(screen.getByRole('button', { name: 'Save assumptions' }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ protected_cash: 200, monthly_income: 0, scenario_income_1: 0 }), expect.anything()));
});
test('check-in choices persist weekly/monthly, notifications and refresh settings', async () => {
  show(<ReviewPreferences />);
  await userEvent.selectOptions(await screen.findByLabelText('Check-in rhythm'), 'monthly');
  await userEvent.click(screen.getByLabelText('Check sources when Home opens'));
  await userEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ review_frequency: 'monthly', notifications: false, refresh_on_open: true }, expect.anything()));
});

test('plan can edit a native purchase and deliberately match an existing transaction', async () => {
  show(<Plan />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Travel' }));
  expect(screen.getByLabelText('Amount')).toHaveValue(100);
  expect(screen.getByLabelText('Currency')).toHaveValue('USD');
  await userEvent.clear(screen.getByLabelText('Amount'));
  await userEvent.type(screen.getByLabelText('Amount'), '125');
  await userEvent.click(screen.getByRole('button', { name: 'Save planned expense' }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: 1, personId: 1, body: expect.objectContaining({ amount: 125, currency: 'USD' }) }), expect.anything()));
  await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('ILS'));
  await userEvent.selectOptions(screen.getByLabelText('Match transaction for Travel'), '8');
  await userEvent.click(screen.getByRole('button', { name: 'Match and complete Travel' }));
  await waitFor(() => expect(mocks.transition).toHaveBeenCalledWith({ id: 1, status: 'completed', transactionId: 8, personId: 1 }, expect.anything()));
});

test('weekly guidance applies only to selected flexible categories', async () => {
  show(<Plan />);
  await userEvent.click(await screen.findByLabelText('Groceries · weekly guidance'));
  await userEvent.click(screen.getByRole('button', { name: 'Save weekly categories' }));
  await waitFor(() => expect(mocks.weekly).toHaveBeenCalledWith({ categories: ['Groceries'], person_id: 1 }, expect.anything()));
});

test('security displays a dated emergency target gap and accessible progress', async () => {
  show(<Security />);
  const progress = await screen.findByRole('progressbar', { name: 'Emergency target progress' });
  expect(progress).toHaveAttribute('aria-valuenow', '62.5');
  expect(screen.getByText(/Balance date: 2026-11-01/)).toBeInTheDocument();
  expect(screen.getByText('Target gap')).toBeInTheDocument();
  expect(screen.getByText('₪8,000')).toBeInTheDocument();
});

test('the plan shows the exact overspend even when the remainder is clamped', () => {
  show(<PlanStrip plan={{ income: 3000, actual_spend: 540.7, planned_spend: 100, remaining_plan: 0 }} showLink={false} />);
  expect(screen.getByText('Above plan').parentElement).toHaveTextContent('₪440.70');
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '100');
  expect(screen.queryByRole('link', { name: /view plan/i })).toBeNull();
});

test('a missing plan has no usage meter', () => {
  show(<PlanStrip plan={{ income: 3000, actual_spend: 540, planned_spend: 0, remaining_plan: 0 }} />);
  expect(screen.queryByRole('meter')).toBeNull();
  expect(screen.getByText(/start a plan/i)).toBeInTheDocument();
});

test('leaving edit mode restores the display currency and switching profiles clears the purchase', async () => {
  const view = show(<Plan />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Travel' }));
  await userEvent.click(screen.getByRole('button', { name: 'Stop editing' }));
  expect(screen.getByLabelText('Currency')).toHaveValue('ILS');
  await userEvent.click(screen.getByRole('button', { name: 'Edit Travel' }));
  personId = undefined;
  view.rerender(<Plan />);
  expect(await screen.findByLabelText('Amount')).toHaveValue(null);
  expect(screen.getByLabelText('Currency')).toHaveValue('ILS');
  expect(screen.getByRole('button', { name: 'Add planned expense' })).toBeVisible();
});

test('a background refresh preserves edited assumptions and updates untouched ones', async () => {
  const { client } = show(<Security />);
  const income = await screen.findByLabelText(/Monthly income assumption/);
  await userEvent.type(income, '4200');
  await act(async () => {
    client.setQueryData(['planning', 'settings'], old => ({ ...old, monthly_income: 300, emergency_target: 800 }));
  });
  await waitFor(() => expect(screen.getByLabelText(/Emergency target .* USD/)).toHaveValue(800));
  expect(screen.getByLabelText(/Monthly income assumption/)).toHaveValue(4200);
  await userEvent.click(screen.getByRole('button', { name: 'Save assumptions' }));
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ monthly_income: 4200, emergency_target: 800 }), expect.anything());
});
