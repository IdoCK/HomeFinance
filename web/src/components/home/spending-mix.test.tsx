import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { HomeCategory, MonthlyHomeData } from '@/lib/home-api';
import { defaultExcluded, RENT_KEY } from './pie-filter';
import { SpendingMix } from './spending-mix';

vi.mock('./category-charts', () => ({
  CategoryHistory: ({ category }: { category: HomeCategory }) =>
    <div data-testid="history">{category.trend.map(t => t.month).join(',')}</div>,
}));

function category(name: string, spend: number, merchants: HomeCategory['merchants'] = []): HomeCategory {
  return { id: name.toLowerCase(), name, spend, merchants, previous: 0, change: spend, rows: [],
    trend: ['2026-02', '2026-01', '2026-03'].map(month => ({ month, spend })) };
}

function props(...categories: HomeCategory[]) {
  const spend = categories.reduce((sum, c) => sum + (c.spend ?? 0), 0);
  const data = { month: '2026-03', categories, summary: { spend },
    composition: categories.some(c => (c.spend ?? 0) < 0) ? 'signed' : 'composition' } as MonthlyHomeData;
  const money = (value: number | null) => value == null ? '—' : '$' + value.toFixed(2);
  return { data, money, whole: money };
}

const housing = category('Housing', 2580, [
  { name: 'Fiber', spend: 20 }, { name: 'Riverside rent', spend: 2500 }, { name: 'Electric', spend: 60 },
]);

test('defaults preserve original category names and distinguish rent from mixed or unrelated expenses', () => {
  const rents = ['Rent', '  RENT ', 'Apartment Rent', 'Monthly rent', 'Rent (NYC)', 'Housing - Rent', 'שכר דירה', 'שכירות', 'שכ״ד', 'שכ"ד'];
  const keep = ['Housing', 'Rent & Utilities', 'Car rental', 'Renters insurance', 'Current', 'Rent a car', 'שכירות רכב'];
  expect(defaultExcluded([...rents, ...keep]).sort()).toEqual([...rents, RENT_KEY].sort());
});

test('default selection excludes only rent, preserves actuals, and supports explicit overrides', async () => {
  const input = props(housing, category('Food', 120), category('Rent', 300));
  const original = structuredClone(input.data);
  const edit = vi.fn();
  const { rerender } = render(<SpendingMix {...input} onEditCategories={edit}/>);
  expect(screen.getByText('$200.00')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Housing 40%' })).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Food 60%' })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: /edit categories/i }));
  expect(edit).toHaveBeenCalledOnce();
  rerender(<SpendingMix {...input} excluded={[]}/>);
  expect(screen.getByText('$3000.00')).toBeVisible();
  rerender(<SpendingMix {...input} excluded={[RENT_KEY, 'Food']}/>);
  expect(screen.getByText('$380.00')).toBeVisible();
  rerender(<SpendingMix {...input} excluded={['Housing', 'Food', 'Rent']} onEditCategories={edit}/>);
  expect(screen.getByText(/all categories hidden/i)).toBeVisible();
  expect(screen.getByRole('button', { name: /edit categories/i })).toBeEnabled();
  expect(input.data).toEqual(original);
});

test('keyboard drill-down shows only included merchants in descending order and restores focus', async () => {
  render(<SpendingMix {...props(housing, category('Food', 120))}/>);
  const slice = screen.getByRole('button', { name: 'Housing 40%' });
  slice.focus();
  await userEvent.keyboard('{Enter}');
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('$80.00', { selector: 'strong' })).toBeVisible();
  expect(dialog.getAllByRole('term').map(el => el.textContent)).toEqual(['Electric', 'Fiber']);
  expect(dialog.queryByText('Riverside rent')).toBeNull();
  await userEvent.click(dialog.getByRole('button', { name: 'Close spending mix' }));
  expect(slice).toHaveFocus();
});

test('every resting slice has equal thickness and only the highlighted slice grows', async () => {
  render(<SpendingMix {...props(category('Food', 95), category('Gifts', 4), category('Books', .99), category('Art', .01))}/>);
  const ring = screen.getByRole('group', { name: /Spending by category/ });
  const targets = within(ring).getAllByRole('button');
  const arcs = ring.querySelectorAll('.mix-slice');
  expect(arcs).toHaveLength(4);
  const expectWidth = (arc: Element, active: boolean) => {
    const path = arc.getAttribute('d')!;
    expect(path).not.toContain('NaN');
    // Check the circular outer and inner arcs, independently of corner rounding.
    const radii = Array.from(path.matchAll(/A\s*([\d.]+),/g), m => Number(m[1]));
    expect(radii).toEqual(expect.arrayContaining(active ? [65, 47] : [63.5, 48.5]));
  };
  arcs.forEach(arc => expectWidth(arc, false));
  for (const [i, target] of targets.entries()) {
    fireEvent.mouseEnter(target);
    expect(parseFloat(target.getAttribute('stroke-dasharray')!)).toBeCloseTo([95, 4, .99, .01][i] * 3.6);
    arcs.forEach((arc,index) => expectWidth(arc, index === i));
    fireEvent.mouseLeave(target);
    expectWidth(arcs[i], false);
  }
  await userEvent.click(targets[3]);
  expectWidth(screen.getByRole('dialog').querySelectorAll('.mix-slice')[3], true);
  expect(within(screen.getByRole('dialog')).getByRole('heading', { name: /Art/ })).toBeVisible();
});

test('keeps the native dialog locked until its exit finishes, even on repeated dismiss', async () => {
  render(<SpendingMix {...props(category('Food', 60), category('Travel', 40))}/>);
  const slice = screen.getByRole('button', {name:'Food 60%'});
  const indicator = slice.nextElementSibling;
  expect(indicator).toHaveClass('mix-focus');
  expect(indicator).toHaveAttribute('pointer-events', 'none');
  expect(indicator).toHaveAttribute('stroke-dasharray', slice.getAttribute('stroke-dasharray'));
  slice.focus();
  await userEvent.keyboard(' ');
  const dialog = screen.getByRole('dialog');
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const animations = vi.fn(() => [{animationName:'home-panel-out', finished}]);
  Object.defineProperty(dialog, 'getAnimations', {value:animations});
  fireEvent.click(dialog);
  fireEvent(dialog, new Event('cancel', {cancelable:true}));
  expect(animations).toHaveBeenCalledOnce();
  expect(dialog).toHaveAttribute('data-state', 'closed');
  expect(dialog).toHaveAttribute('open');
  await act(async () => finish());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(slice).toHaveFocus();
});

test('category history is newest first, with one chart and no duplicate table', async () => {
  const food = category('Food', 10);
  render(<SpendingMix {...props(food)}/>);
  expect(screen.getByRole('group').querySelector('circle[role="button"]')).toHaveAttribute('stroke-dasharray', '360 360');
  await userEvent.click(screen.getByRole('button', { name: 'Food 100%' }));
  await userEvent.click(screen.getByText('Spending over time'));
  expect(screen.getByTestId('history')).toHaveTextContent('2026-03,2026-02,2026-01');
  expect(screen.queryByText('February 2026')).toBeNull();
  expect(food.trend[0].month).toBe('2026-02');
});

test('refunds stay inspectable outside the positive denominator, even with negative net spending', async () => {
  render(<SpendingMix {...props(category('Groceries', 36.25), category('Travel', -45))}/>);
  expect(screen.getByRole('button', { name: 'Groceries 100%' })).toBeVisible();
  expect(screen.getByText('$36.25')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'All spending categories' }));
  const dialog = within(screen.getByRole('dialog'));
  await userEvent.click(dialog.getByRole('button', { name: /Travel/ }));
  expect(dialog.getByText('$-45.00')).toBeVisible();
  expect(dialog.queryByText(/% of/)).toBeNull();
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('refund-only months and unavailable totals never yield a misleading pie', async () => {
  const input = props(category('Travel', -12));
  const { rerender } = render(<SpendingMix {...input}/>);
  expect(screen.getByText(/refund/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: /%/ })).toBeNull();
  const incomplete = props(category('Transit', 12));
  incomplete.data.summary.spend = null;
  incomplete.data.composition = 'unavailable';
  rerender(<SpendingMix {...incomplete}/>);
  expect(screen.queryByRole('button', { name: /%/ })).toBeNull();
  expect(screen.queryByText('$12.00')).toBeNull();
});

test('Hebrew rent merchants are excluded while utilities and unidentified housing costs remain', async () => {
  const input = props(category('דיור', 3120, [
    { name: 'שכר דירה מרץ', spend: 3000 }, { name: 'חשמל', spend: 130 }, { name: 'זיכוי', spend: -10 },
  ]), category('Housing', 80));
  render(<SpendingMix {...input}/>);
  expect(screen.getByText('$200.00')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'דיור 60%' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('חשמל')).toBeVisible();
  expect(dialog.queryByText('שכר דירה מרץ')).toBeNull();
  expect(dialog.getByText(/including rent/)).toBeVisible();
});

test('every positive category opens directly after filtering and hidden merchants stay out of the overlay', async () => {
  const input = props(housing, category('Food', 120), category('Travel', 100), category('Gifts', 60),
    category('Books', 40), category('Rent', 2200));
  render(<SpendingMix {...input}/>);
  expect(screen.getAllByRole('button', { name: /%$/ })).toHaveLength(5);
  expect(screen.queryByLabelText(/Other categories/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Books 10%' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('10.0% of chart')).toBeVisible();
  await userEvent.click(dialog.getByRole('button', { name: 'All categories' }));
  expect(dialog.queryByRole('button', { name: /^Rent/ })).toBeNull();
  expect(dialog.getByRole('button', { name: /Housing .*80/ })).toBeVisible();
});
