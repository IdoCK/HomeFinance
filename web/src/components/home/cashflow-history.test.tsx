import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { test, expect, vi } from 'vitest';
import type { MonthlyHomeData } from '@/lib/home-api';
import { CashflowHistory } from './cashflow-history';

const overview = vi.hoisted(()=>vi.fn());
vi.mock('@/lib/api',()=>({getOverview:overview}));
vi.mock('./monthly-comparison',()=>({MonthlyComparison:()=> <p>Recorded activity</p>}));

function show(points: [string,number|null,boolean][]) {
  overview.mockReset().mockResolvedValue({series:points.map(([month,savings_rate,complete])=>({month,savings_rate,complete,net:-40}))});
  const data = {month:'2026-05',person_id:4,display_currency:'USD',series:[]} as unknown as MonthlyHomeData;
  const choose = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><CashflowHistory data={data} choose={choose} money={n=>'$'+n}/></QueryClientProvider>);
  return choose;
}

test('history loads on request for the active person and only includes periods through the selected month',async()=>{
  const choose = show([['2026-04',.5,true],['2026-05',-.2,false],['2026-06',.7,true]]);
  expect(screen.getByText('Recorded activity')).toBeVisible();
  expect(overview).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Net cash flow'}));
  const april = await screen.findByRole('button',{name:/April 2026/});
  expect(overview).toHaveBeenCalledWith({personId:4,display:'USD'});
  expect(screen.queryByRole('button',{name:/June 2026/})).toBeNull();
  expect(screen.getByRole('button',{name:/May 2026/})).toHaveAccessibleName(/Partial/);
  await userEvent.click(april);
  expect(choose).toHaveBeenCalledWith('2026-04');
});

test('savings rate uses only three consecutive complete months for the average',async()=>{
  show([['2026-02',.2,true],['2026-03',.4,true],['2026-04',.6,true],['2026-05',.7,false]]);
  await userEvent.click(screen.getByRole('button',{name:'Savings rate'}));
  expect(await screen.findByText(/3-month average through April 2026 · 40.0%/)).toBeVisible();
  expect(screen.getByText(/May 2026 · 70.0% · Partial/)).toBeVisible();
});
test('missing rates and calendar gaps are never averaged as zero',async()=>{
  show([['2026-01',.1,true],['2026-03',.2,true],['2026-04',.55,true],['2026-05',null,true]]);
  await userEvent.click(screen.getByRole('button',{name:'Savings rate'}));
  expect(await screen.findByText(/three consecutive complete months/)).toBeVisible();
  expect(screen.getByRole('button',{name:/May 2026 · Unavailable/})).toBeVisible();
});
