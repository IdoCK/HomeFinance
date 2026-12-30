import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import MonthlyHome from './MonthlyHome';

const mocks = vi.hoisted(() => ({ home: vi.fn(), history: vi.fn(), planning: vi.fn(), pull: vi.fn(), action: vi.fn(), personId: undefined as number | undefined }));
vi.mock('@/lib/api', () => ({ apiGet: (path: string) => path === '/dashboard' ? Promise.resolve({revision:0,layout:null}) : path === '/home/category-history' ? mocks.history() : mocks.planning().then((plan: { settings: object }) => plan.settings) }));
vi.mock('@/lib/home-api', () => ({ getMonthlyHome: mocks.home }));
vi.mock('@/lib/planning-api', () => ({ getPlanning: mocks.planning, pullSources: mocks.pull, actOnInsight: mocks.action }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.personId, label: mocks.personId ? 'Dom' : 'Household' }) }));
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
beforeEach(() => { vi.clearAllMocks(); mocks.personId = undefined; mocks.home.mockResolvedValue(blank()); mocks.history.mockResolvedValue({}); mocks.planning.mockResolvedValue(current()); mocks.pull.mockResolvedValue({ results: [] }); });

afterEach(()=>vi.unstubAllGlobals());
function saveMock() {
  const put=vi.fn(async(_url,init)=>{
    const request=JSON.parse(init.body);
    return {ok:true,json:async()=>({...request,revision:request.revision+1})};
  });
  vi.stubGlobal('fetch',put);
  return put;
}

test('personal Home compares categories in place without the overlap or payer view', async () => {
  saveMock();
  mocks.personId = 1;
  const base = blank();
  mocks.home.mockImplementation(({month}) => Promise.resolve({...base, month:month ?? base.month,
    person_id:1, coverage:{...base.coverage,transaction_count:2,status:'unverified'}}));
  mocks.history.mockResolvedValue({
    '2020-01':{full:{Groceries:32,Housing:1000}},
    '2020-02':{full:{Groceries:42,Housing:1000}},
  });
  show();
  const plot = await screen.findByRole('slider',{name:'Inspect monthly category spending'});
  expect(screen.queryByText('Category overlap')).toBeNull();
  expect(screen.queryByRole('button',{name:'Show spending by person'})).toBeNull();
  expect(plot).toHaveAttribute('aria-valuetext',expect.stringContaining('Groceries $42'));
  plot.focus();
  await userEvent.keyboard('{ArrowLeft}');
  expect(plot).toHaveAttribute('aria-valuetext',expect.stringContaining('Groceries $32'));
  await userEvent.click(screen.getByRole('button',{name:'Expand category trends'}));
  expect(screen.getByRole('dialog',{name:'Category trends'})).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Housing'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Housing'})).toHaveAttribute('aria-pressed','true'));
  await userEvent.keyboard('{Escape}');
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  await userEvent.click(screen.getByRole('button',{name:'Previous month'}));
  await screen.findByRole('heading',{level:1,name:'January 2020'});
  await waitFor(() => expect(screen.getAllByRole('slider',{name:'Inspect monthly category spending'})).toHaveLength(1));
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax','0');
});

test('empty historical month shows unavailable actuals and no invented plan without current cash panels', async () => {
  show();
  expect(await screen.findByRole('heading', { level: 1, name: 'February 2020' })).toBeInTheDocument();
  expect(screen.getByText(/no recorded activity for this month/i)).toBeInTheDocument();
  expect(screen.queryByText(/no saved plan for this month/i)).toBeNull();
  expect(screen.queryByRole('meter')).not.toBeInTheDocument();
  expect(screen.queryByRole('table', { name: /exact monthly values/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Where the spending went' })).not.toBeInTheDocument();
  expect(screen.queryByText(/current cash context/i)).toBeNull();
  expect(screen.queryByText('Calculation and plan basis')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Trends' })).toBeNull();
});

test('month title and arrows move between consecutive months across a year boundary', async () => {
  mocks.home.mockImplementation(({ month }) => Promise.resolve({ ...blank(), month: month ?? '2020-01' }));
  show();
  const title = await screen.findByRole('heading', { level: 1, name: 'January 2020' });
  const previous = screen.getByRole('button', { name: 'Previous month' });
  const next = screen.getByRole('button', { name: 'Next month' });

  await userEvent.click(previous);
  expect(title).toHaveTextContent('December 2019');
  await waitFor(() => expect(mocks.home).toHaveBeenLastCalledWith({ month: '2019-12', display: 'USD', personId: undefined }));

  await userEvent.click(next);
  expect(title).toHaveTextContent('January 2020');
  expect(mocks.home).not.toHaveBeenCalledWith({ month: '2020-01', display: 'USD', personId: undefined });
  expect(screen.getByRole('button', { name: 'Previous month' })).toBe(previous);
  expect(screen.getByRole('button', { name: 'Next month' })).toBe(next);
});

test('signed category drill shows merchants without source rows and restores initiating focus', async () => {
  const data = blank();
  mocks.home.mockResolvedValue({ ...data, summary: { income: 100, spend: -20, net: 120, plan: null, remaining_plan: null }, composition: 'signed',
    coverage: { ...data.coverage, status: 'unverified', transaction_count: 1 }, categories: [{ id: 'Shopping', name: 'Shopping', spend: -20, previous: 0, change: -20,
      trend: [], merchants: [{ name: 'Store', spend: -20 }], rows: [{ id: 42, date: '2020-02-10', description: 'Store refund', person: 'Dom', amount: 20, native_amount: 75, native_currency: 'ILS' }] }] });
  show();
  const trigger = await screen.findByRole('button', { name:'All spending categories' });
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole('button',{name:/Shopping/}));
  expect(screen.queryByText('Store refund')).toBeNull();
  expect(screen.getByText('Store')).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Close spending mix'}));
  await waitFor(()=>expect(trigger).toHaveFocus());
});

test('read failure offers retry and pull latest refreshes the analytical query', async () => {
  mocks.home.mockRejectedValueOnce(new Error('Offline'));
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'February 2020' })).toBeInTheDocument();
  const calls = mocks.home.mock.calls.length;
  await userEvent.click(screen.getByRole('button', { name: /pull latest/i }));
  await waitFor(() => expect(mocks.pull).toHaveBeenCalledOnce());
  await waitFor(() => expect(mocks.home.mock.calls.length).toBeGreaterThan(calls));
});

test('Home keeps comparison charts together and omits planning modules', async () => {
  const data = blank();
  mocks.home.mockResolvedValue({ ...data, summary: { income: 100, spend: 20, net: 80, plan: null, remaining_plan: null },
    series: [{ month: '2020-02', income: 100, spend: 20, net: 80, plan: null, status: 'unverified' }],
    coverage: { ...data.coverage, status: 'unverified', transaction_count: 2 } });
  mocks.planning.mockResolvedValue({ ...current(), settings: { refresh_on_open: false, calm_home: true, notifications: false },
    cash: { accessible: 1000, protected: 200, available: 800, configured_accounts: 1 },
    worth_a_look: { id: 'observation', title: 'A spending observation', body: 'Recorded activity changed.', action_label: 'Review', href: '/analysis', evidence: ['Recorded rows'] } });
  show();
  expect(await screen.findByText('Comparison chart')).toBeVisible();
  expect(screen.queryByText('Protected reserves')).toBeNull();
  expect(screen.getByText('Category changes')).toBeVisible();
  expect(screen.getByText(/both months need recorded amounts/i)).toBeVisible();
});

test('manual sources are not reported as failed refreshes', async () => {
  mocks.pull.mockResolvedValue({ results: [{ name: 'Cash', status: 'manual' }] });
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Pull latest' }));
  expect(await screen.findByText(/no automatic sources/i)).toBeVisible();
  expect(screen.queryByText(/could not finish updating/i)).toBeNull();
});

test('a plan overrun does not replace the recorded cash flow', async () => {
  mocks.home.mockResolvedValue({ ...blank(), summary: { income: 1000, spend: 540.7, net: 459.3, plan: 100, remaining_plan: 0, plan_variance: -440.7 } });
  show();
  expect(await screen.findByText('+$459.30')).toBeVisible();
  expect(screen.queryByText(/above plan/i)).toBeNull();
});

test('select all lives inside the comparison picker and still allows individual toggles', async () => {
  mocks.home.mockResolvedValue({
    ...blank(), months: ['2019-01', '2020-01', '2020-02', '2020-03'],
    coverage: { ...blank().coverage, transaction_count: 1 },
  });
  mocks.history.mockResolvedValue({
    '2019-01': { full: { Food: 10 } },
    '2020-01': { full: { Food: 30 } },
    '2020-02': { full: { Food: 60 } },
    '2020-03': { full: { Food: 500 } },
  });
  show();
  const choose = await screen.findByRole('button', { name: 'Choose months' });
  expect(screen.queryByText('All prior months')).toBeNull();
  expect(screen.queryByText('Select all')).toBeNull();
  await userEvent.click(choose);
  const all = screen.getByRole('button', { name: 'Select all' });
  await userEvent.click(all);
  expect(await screen.findByText(/monthly average of 2 prior months/)).toBeVisible();
  expect(screen.getByText('+$40.00')).toBeVisible();
  expect(all).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'January 2019' }));
  expect(screen.getByText('+$30.00')).toBeVisible();
  expect(all).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
  await userEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByRole('button', { name: 'Compare with previous month' })).toHaveAttribute('aria-pressed', 'true');
});

test('overview shows recorded totals and opens a selected category without leaving Overview', async () => {
  const data = blank();
  mocks.home.mockResolvedValue({ ...data, summary: { income: 100, spend: 25, net: 75, plan: null, remaining_plan: null },
    composition: 'composition', coverage: { ...data.coverage, transaction_count: 1 },
    categories: [{ id: 'food', name: 'Food', spend: 25, trend: [], merchants: [{ name: 'Market', spend: 25 }], rows: [] }] });
  show();
  expect(await screen.findByRole('heading', {name: 'Spending mix'})).toBeVisible();
  expect(screen.getByRole('region', {name: 'Monthly funds summary'})).toHaveTextContent('+$75.00');
  expect(screen.getByText('75.0%')).toBeVisible();
  await userEvent.click(screen.getByRole('button', {name: 'Food 100%'}));
  expect(screen.queryByRole('button', {name: 'Deep dive'})).toBeNull();
  expect(screen.getByText('Market')).toBeVisible();
  expect(screen.getByRole('dialog')).toBeVisible();
  await userEvent.click(screen.getByRole('button', {name: 'Close spending mix'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('heading', {name: 'Category trends'})).toBeVisible();
  expect(screen.queryByRole('button',{name:'Show spending by person'})).toBeNull();
  expect(screen.queryByText('Other spending')).toBeNull();
});

test('customize a dashboard, cancel, save the pie preference, and restore defaults',async()=>{
  mocks.home.mockResolvedValue({...blank(),summary:{income:400,spend:210,net:190},composition:'composition',
    coverage:{...blank().coverage, transaction_count:2},categories:['Rent','Food'].map((name,i)=>({
      id:name,name,spend:i?10:200,trend:[],merchants:[],rows:[]
    }))});
  const put=vi.fn(async(_url,init)=>({ok:true,json:async()=>({...JSON.parse(init.body),revision:1})}));
  vi.stubGlobal('fetch',put);
  try {
    show();
    const click=async(name:string)=>userEvent.click(await screen.findByRole('button',{name}));
    expect(await screen.findByRole('button',{name:'Food 100%'})).toBeVisible();
    await click('Edit dashboard');
    await click('Remove Spending mix');
    await click('Cancel');
    expect(put).not.toHaveBeenCalled();
    await click('Edit categories');
    await click('Show all');
    await click('Save dashboard');
    expect(await screen.findByRole('button',{name:'Rent 95%'})).toBeVisible();
    expect(screen.getByRole('region',{name:'Monthly funds summary'})).toHaveTextContent('$210.00');
    await click('Edit dashboard');
    await click('Remove Category trends');
    await click('Add chart');
    const handle = screen.getByRole('button',{name:'Reorder Spending'});
    expect(handle.querySelector('.dash-graph')).toBeInTheDocument();
    handle.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(handle).toHaveFocus();
    await click('Save dashboard');
    await waitFor(()=>expect(screen.queryByText('Category trends')).toBeNull());
    const body=JSON.parse(put.mock.calls[1][1].body);
    expect(put.mock.calls[1][0]).toBe('/api/dashboard');
    expect(body.layout.widgets[3]).toMatchObject({kind:'metric',metric:'spend',chart:'bar'});
    await click('Edit dashboard');
    await click('Restore defaults');
    await click('Save dashboard');
    expect(await screen.findByRole('button',{name:'Food 100%'})).toBeVisible();
  } finally {vi.unstubAllGlobals();}
});

test('reordering from the grip and selecting trend categories persist together for a member',async()=>{
  mocks.personId=2;
  const put=saveMock();
  mocks.home.mockResolvedValue({...blank(),person_id:2,coverage:{...blank().coverage,transaction_count:2}});
  mocks.history.mockResolvedValue({'2020-02':{full:{Food:15, Housing:600}}});
  show();
  const handle=await screen.findByRole('button',{name:'Reorder Category changes'});
  handle.focus();
  await userEvent.keyboard('{ArrowLeft}');
  await waitFor(()=>expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][0]).toBe('/api/dashboard?person_id=2');
  expect(JSON.parse(put.mock.calls[0][1].body).layout.widgets[0].kind).toBe('changes');
  expect(handle).toHaveFocus();
  await userEvent.click(screen.getByRole('button',{name:'Select trend categories'}));
  await userEvent.click(screen.getByRole('button',{name:'Housing'}));
  await waitFor(()=>expect(put).toHaveBeenCalledTimes(2));
  expect(JSON.parse(put.mock.calls[1][1].body)).toMatchObject({revision:1,layout:{trends:['Food','Housing']}});
  await userEvent.click(screen.getByRole('button',{name:'Done'}));
  await userEvent.click(screen.getByRole('button',{name:'Remove Food from trends'}));
  await waitFor(()=>expect(put).toHaveBeenCalledTimes(3));
  expect(JSON.parse(put.mock.calls[2][1].body).layout.trends).toEqual(['Housing']);
  expect(screen.getByRole('button',{name:'Remove Housing from trends'})).toBeDisabled();
});

test('failed direct saves roll back without hiding the editor',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:false,status:409})));
  mocks.home.mockResolvedValue({...blank(),coverage:{...blank().coverage,transaction_count:2}});
  show();
  const handle=await screen.findByRole('button',{name:'Reorder Spending mix'});
  handle.focus();
  await userEvent.keyboard('{ArrowRight}');
  expect(await screen.findByRole('alert')).toHaveTextContent('another window');
  expect(screen.getAllByRole('button',{name:/^Reorder/})[0]).toBe(handle);
});
