import { useSyncExternalStore } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Navigate, RouterProvider } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { AppLayout } from './app-layout';
const selectPersona = vi.hoisted(() => vi.fn());

const demo = vi.hoisted(() => ({ enabled: false }));
vi.mock('@/lib/browser-demo', async importOriginal => ({
  ...await importOriginal(),
  get isBrowserDemo() { return demo.enabled; },
}));
let current = 'joint';
const listeners = new Set();
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
vi.mock('@/lib/persona', () => ({
  usePersona: () => ({
    persona: useSyncExternalStore(subscribe, () => current),
    setPersona(key) {
      selectPersona(key);
      current = key;
      listeners.forEach(listener => listener());
    },
    names: { you: 'Ada', spouse: 'Mara' },
  }),
}));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({ currency: 'USD', setCurrency: vi.fn() }) }));
vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'light', toggle: vi.fn() }) }));
afterEach(() => { vi.unstubAllGlobals(); demo.enabled = false; current = 'joint'; selectPersona.mockClear(); });
test('a new page starts at the top and Back restores the content below the bar', async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [
    { path: '/', element: <p>Monthly view</p> },
    { path: '/budgets', element: <p>Budget view</p> },
  ] }]);
  render(<RouterProvider router={router} />);
  const panel = screen.getByRole('main');
  panel.scrollTop = 240;
  panel.dispatchEvent(new Event('scroll'));
  await act(() => router.navigate('/budgets'));
  expect(panel.scrollTop).toBe(0);
  await act(() => router.navigate(-1));
  expect(panel.scrollTop).toBe(240);
});
test('every supported tool is directly discoverable and person selection stays visible', async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <p>Monthly view</p> }] }]);
  render(<RouterProvider router={router} />);
  const tabs = within(screen.getByRole('navigation', { name: 'Main navigation' }));
  expect(tabs.getAllByRole('link')).toHaveLength(5);
  expect(tabs.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
  expect(screen.queryByRole('link',{name:'Trends'})).toBeNull();
  expect(tabs.getByRole('link', { name: 'Import' })).toHaveAttribute('aria-disabled', 'true');
  expect(tabs.getByRole('button', { name: 'Checklist' })).toBeDisabled();
  const labels = ['Home', 'Analysis', 'Ledger', 'Plan', 'Budgets', 'Recurring', 'Goals', 'Events', 'Net worth', 'Financial security', 'Sources', 'Chart Studio', 'Settings', 'Guide'];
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

test.each(['Ada', 'Mara'])('only the main tabs offer Import for %s', async name => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <p>Home</p> }] }]);
  render(<RouterProvider router={router} />);
  await userEvent.click(screen.getByRole('button', { name }));
  const tabs = within(screen.getByRole('navigation', { name: 'Main navigation' }));
  expect(tabs.getByRole('link', { name: 'Import' })).toHaveAttribute('href', '/import');
  await userEvent.click(tabs.getByRole('button', { name: 'Open navigation' }));
  expect(screen.getAllByText(/import/i)).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'Household' }));
  expect(tabs.getByRole('link', { name: 'Import' })).toHaveAttribute('aria-disabled', 'true');
  expect(tabs.getByRole('button', { name: 'Checklist' })).toBeDisabled();
});

test('the demo has no upload link in personal views', async () => {
  demo.enabled = true;
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: '/', element: <p>Home</p> }] }]);
  render(<RouterProvider router={router} />);
  await userEvent.click(screen.getByRole('button', { name: 'Ada' }));
  const upload = screen.getByRole('link', { name: 'Import' });
  expect(upload).toHaveAttribute('aria-disabled', 'true');
  expect(upload).not.toHaveAttribute('href');
});

test('a direct Household visit defers the form and switching back restores the draft', async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [
    { path: '/import', element: <input aria-label="Account" /> },
  ] }], { initialEntries: ['/import/?staged=1'] });
  render(<RouterProvider router={router} />);
  expect(screen.getByRole('heading', { name: 'Choose a person' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Account')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Ada' }));
  await userEvent.type(screen.getByLabelText('Account'), 'Draft');
  await userEvent.click(screen.getByRole('button', { name: 'Household' }));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByLabelText('Account')).not.toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Ada' }));
  expect(screen.getByRole('textbox')).toHaveValue('Draft');
  expect(router.state.location.search).toBe('?staged=1');
});

test('the browser demo still redirects unsupported import URLs to Home', async () => {
  demo.enabled = true;
  const router = createMemoryRouter([{ element: <AppLayout />, children: [
    { path: '/', element: <p>Monthly view</p> },
    { path: '*', element: <Navigate replace to="/" /> },
  ] }], { initialEntries: ['/import'] });
  render(<RouterProvider router={router} />);
  expect(await screen.findByText('Monthly view')).toBeInTheDocument();
});

test("all five navigation styles are selectable and persist locally", async () => {
  const router = createMemoryRouter([{ element: <AppLayout />, children: [{ path: "/", element: <p>Monthly view</p> }] }]);
  render(<RouterProvider router={router} />);
  await userEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  expect(screen.getByRole("navigation", { name: "Main navigation" })).toHaveAttribute("data-style", "Stacked");
  for (const style of ["Stacked", "Outline", "Pills", "Segmented", "Underline"]) {
    await userEvent.selectOptions(screen.getByLabelText("Tab style"), style);
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toHaveAttribute("data-style", style);
    expect(localStorage.getItem("hf-tab-style")).toBe(style);
  }
  localStorage.removeItem("hf-tab-style");
});
