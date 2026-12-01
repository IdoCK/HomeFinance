import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, test, vi } from 'vitest';
import CalmHome from './CalmHome';

const mocks = vi.hoisted(() => ({ get: vi.fn(), action: vi.fn(), pull: vi.fn() }));
vi.mock('@/lib/planning-api', () => ({ getPlanning: mocks.get, actOnInsight: mocks.action, pullSources: mocks.pull }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: 1, label: 'Household' }) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD' }) }));
const blank = () => ({ month: '2026-11', as_of: '2026-11-02', currency: 'USD', cash: { accessible: null, protected: 0, available: null, configured_accounts: 0 }, comfortable_spending: null, settings: { refresh_on_open: false, calm_home: false }, month_plan: { income: 0, actual_spend: 0, planned_spend: 0, remaining_plan: 0 }, weekly: [], obligations: [], worth_a_look: null, insight: null, assumptions: ['Balances are recorded, not live.'] });
function show() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><MemoryRouter><CalmHome /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => { vi.clearAllMocks(); mocks.get.mockResolvedValue(blank()); mocks.action.mockResolvedValue({ ok: true }); mocks.pull.mockResolvedValue({ results: [] }); });
test('missing cash remains unavailable and offers the smallest setup step', async () => {
  show();
  expect(await screen.findByRole('link', { name: /set up accessible cash/i })).toHaveAttribute('href', '/security');
  expect(screen.getAllByText('Not available yet')).toHaveLength(3);
  expect(screen.queryByText(/safe to spend/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Worth a look' })).not.toBeInTheDocument();
});
test('recorded cash, reserves and estimated spending have distinct labels', async () => {
  mocks.get.mockResolvedValue({ ...blank(), cash: { accessible: 6300, protected: 2000, available: 4300, configured_accounts: 2 }, comfortable_spending: 750 });
  show();
  expect(await screen.findByText('$6,300')).toBeInTheDocument();
  expect(screen.getByText('$750')).toBeInTheDocument();
  expect(screen.getByText('COMFORTABLE SPENDING · ESTIMATE')).toBeInTheDocument();
  expect(screen.getByText('Protected reserves')).toBeInTheDocument();
});
test('supported action exposes evidence and persists dismissal', async () => {
  mocks.get.mockResolvedValue({ ...blank(), worth_a_look: { id: 'cash-gap', title: 'Add your balance', body: 'An accessible balance will make estimates possible.', action_label: 'Review cash', href: '/security', evidence: ['No accessible accounts recorded.'] } });
  show();
  await userEvent.click(await screen.findByText('What this is based on'));
  expect(screen.getByText('No accessible accounts recorded.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  await waitFor(() => expect(mocks.action).toHaveBeenCalledWith('cash-gap', 'dismiss'));
});
test('a failed read gives a working retry without fabricated values', async () => {
  mocks.get.mockRejectedValueOnce(new Error('Offline'));
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Your information couldn’t load');
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('link', { name: /set up accessible cash/i })).toBeInTheDocument();
});
