import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { AppLayout } from './app-layout';
const selectPersona = vi.hoisted(() => vi.fn());

vi.mock('@/lib/persona', () => ({ usePersona: () => ({ persona: 'joint', setPersona: selectPersona, names: { you: 'Ada', spouse: 'Mara' } }) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD', setCurrency: vi.fn() }) }));
vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'light', toggle: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());
test('every supported tool is directly discoverable and person selection stays visible', async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <p>Monthly view</p> }] }]);
  render(<RouterProvider router={router} />);
  const labels = ['Home', 'Analysis', 'Trends', 'Transactions', 'Plan', 'Category budgets', 'Recurring', 'Goals', 'Events', 'Net worth', 'Financial Security', 'Sources', 'Import statements', 'Studio', 'AI insights', 'Settings', 'Guide'];
  for (const label of labels) {
    const link = screen.getByRole('link', { name: label, exact: true });
    expect(link.closest('details')).toBeNull();
  }
  expect(screen.getAllByRole('img', { name: 'HomeFinance' }).every(mark => mark.classList.contains('hf-brand'))).toBe(true);
  expect(screen.getByRole('button', { name: 'Household', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Ada', exact: true }));
  expect(selectPersona).toHaveBeenCalledWith('you');
  expect(screen.queryByRole('combobox', { name: 'Household view' })).not.toBeInTheDocument();
});
test('the household rail supports keyboard selection, wrapping and endpoint shortcuts', async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <p>Monthly view</p> }] }]);
  render(<RouterProvider router={router} />);
  const household = screen.getByRole('button', { name: 'Household' });
  const ada = screen.getByRole('button', { name: 'Ada' });
  const mara = screen.getByRole('button', { name: 'Mara' });
  household.focus();
  await userEvent.keyboard('{ArrowLeft}');
  expect(mara).toHaveFocus();
  expect(selectPersona).toHaveBeenLastCalledWith('spouse');
  await userEvent.keyboard('{Home}');
  expect(household).toHaveFocus();
  await userEvent.keyboard('{ArrowRight}');
  expect(ada).toHaveFocus();
  expect(selectPersona).toHaveBeenLastCalledWith('you');
  await userEvent.keyboard('{End}');
  expect(mara).toHaveFocus();
});
test('mobile menu makes covered content inert, closes on Escape, navigation and desktop resize', async () => {
  let resize;
  const query = { matches: true, addEventListener: (_event, callback) => { resize = callback; }, removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', () => query);
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <button>Pull latest</button> }, { path: '/plan', element: <button>Plan content</button> }] }]);
  render(<RouterProvider router={router} />);
  const content = screen.getByRole('main');
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
  expect(content).toHaveAttribute('inert');
  await userEvent.click(screen.getByRole('button', { name: 'Dark appearance' }));
  await userEvent.tab();
  expect(screen.getByText('Pull latest')).not.toHaveFocus();
  await userEvent.keyboard('{Escape}');
  expect(content).not.toHaveAttribute('inert');
  expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
  await userEvent.click(screen.getByRole('link', { name: 'Plan' }));
  await waitFor(() => expect(screen.getByText('Plan content')).toBeInTheDocument());
  expect(content).not.toHaveAttribute('inert');
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
  act(() => { query.matches = false; resize({ matches: false }); });
  expect(content).not.toHaveAttribute('inert');
  expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false');
});
