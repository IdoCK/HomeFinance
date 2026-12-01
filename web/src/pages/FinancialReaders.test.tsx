import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import Budgets from './Budgets';
import Recurring from './Recurring';
import Events from './Events';
import Analysis from './Analysis';

const mocks = vi.hoisted(() => ({ budgets: vi.fn(), summary: vi.fn(), recurring: vi.fn(), events: vi.fn(), trend: vi.fn(), drill: vi.fn(), compare: vi.fn(), overlap: vi.fn(), scope: { personId: 1 } }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.scope.personId, label: 'Dom', persona: 'joint' }) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD' }), getActiveCurrency: () => 'USD' }));
vi.mock('@/lib/api', () => ({ getBudgets: mocks.budgets, getBudgetSummary: mocks.summary, getRecurring: mocks.recurring, getEvents: mocks.events,
  getFilterOptions: () => Promise.resolve({ months: [], categories: [], events: [] }), getCategoryTrend: mocks.trend, getDrill: mocks.drill, getCompare: mocks.compare, getOverlap: mocks.overlap,
  getVendors: () => Promise.resolve([]), groupVendor: vi.fn(), ungroupVendor: vi.fn(), setBudget: vi.fn(), deleteBudget: vi.fn(), createEvent: vi.fn(), deleteEvent: vi.fn(), getEventTransactions: vi.fn(), setEventTags: vi.fn(), getTransactions: vi.fn() }));
beforeEach(() => { vi.clearAllMocks(); mocks.scope.personId = 1; for (const fn of Object.values(mocks)) if (typeof fn === 'function') fn.mockRejectedValue(new Error('GET -> 422')); });

test('unavailable budget totals have a retry and never look like no budgets', async () => {
  render(<Budgets />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/financial totals are unavailable/i);
  expect(screen.queryByText(/no budgets yet/i)).not.toBeInTheDocument();
  mocks.budgets.mockResolvedValue([]); mocks.summary.mockResolvedValue({ total_budgeted: 0, total_spent: 0, unbudgeted_spent: 0 });
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/no budgets yet/i)).toBeInTheDocument();
});
test('unavailable recurring data is explicit instead of an endless loader', async () => {
  render(<Recurring />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/financial totals are unavailable/i);
  expect(screen.queryByText(/no recurring charges yet/i)).not.toBeInTheDocument();
});
test('event read failure is explicit rather than no events', async () => {
  render(<Events />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/financial totals are unavailable/i);
  expect(screen.queryByText(/no events yet/i)).not.toBeInTheDocument();
});
test('event missing total preserves tag tools and labels a net total', async () => {
  mocks.events.mockResolvedValue([{ id: 1, name: 'Trip', kind: 'tagged', txn_count: 3, counted_txn_count: 2, total: null, rate_stale: true }]);
  render(<Events />);
  expect(await screen.findByText(/net total/i)).toBeInTheDocument();
  expect(screen.getByText(/exchange rates are missing/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tag transactions for Trip' })).toBeInTheDocument();
});
test('analysis error states remain explicit across Explore and Compare', async () => {
  render(<Analysis />);
  await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(1));
  await userEvent.click(screen.getByRole('tab', { name: 'Compare' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/financial totals are unavailable/i);
  await userEvent.click(screen.getByRole('tab', { name: 'People' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/financial totals are unavailable/i);
});

test('an older event read cannot replace a newly selected person', async () => {
  let resolveOld!: (value: unknown) => void;
  mocks.events.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
  mocks.events.mockResolvedValue([{ id: 2, name: 'New person event', kind: 'tagged', txn_count: 0, total: 0 }]);
  const view = render(<Events />);
  mocks.scope.personId = 2;
  view.rerender(<Events />);
  expect(await screen.findByText('New person event')).toBeInTheDocument();
  resolveOld([{ id: 1, name: 'Old person event', kind: 'tagged', txn_count: 0, total: 0 }]);
  await waitFor(() => expect(mocks.events).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByText('Old person event')).not.toBeInTheDocument();
});
