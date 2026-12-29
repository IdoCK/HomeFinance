import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import Plan from './Plan';

vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD' }) }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: null }) }));
vi.mock('@/lib/use-planning', () => ({
  usePlanningMutation: () => ({}),
  usePlanning: () => ({ data: {
    month_plan: { income: 2500, planned_spend: 1000, actual_spend: 400, recurring_spend: 200 },
    comfortable_spending: 123,
    weekly: [], planned_expenses: [], assumptions: [],
    obligations: ['2026-03-24', '2026-03-31'].map(due_date => ({
      id: 'studio-' + due_date, name: 'Studio', due_date, amount: 100, estimated: true,
    })),
  } }),
}));

test('Plan distinguishes the budget remainder from cash and lists repeated bills', () => {
  render(<MemoryRouter><Plan /></MemoryRouter>);
  expect(screen.getByText('Remaining in plan').parentElement).toHaveTextContent('$600.00');
  expect(screen.getByText(/money set aside for upcoming bills/i)).toBeInTheDocument();
  expect(screen.queryByText(/safe to spend|comfortable spending|\$123/iu)).not.toBeInTheDocument();
  expect(screen.getAllByText('Studio')).toHaveLength(2);
});
