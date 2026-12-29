import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { MonthlyHomeData } from '@/lib/home-api';
import { DashboardEditor } from './dashboard-editor';
import { CategoryTrends } from './category-trends';

vi.mock('./use-category-history', () => ({
  useCategoryHistory: () => ({ data: { '2026-03': { full: { Food: 10 }, through: {} } } }),
}));
vi.mock('@/lib/browser-demo', () => ({ isBrowserDemo: true }));

const data = {
  categories: [] as MonthlyHomeData['categories'], display_currency: 'USD', month: '2026-03',
} as MonthlyHomeData;

function EditorHost() {
  const [editing, setEditing] = useState(false);
  return <>
    <button onClick={() => setEditing(true)}>Edit</button>
    {editing && <DashboardEditor saved={{layout:null, revision:0}} data={data}
      label="Preview" pie={false} close={() => setEditing(false)}/>}
  </>;
}

test('editor releases its lock and returns focus on cancel, Escape and save, then reopens', async () => {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient()}><EditorHost/></QueryClientProvider>);
  const trigger = screen.getByRole('button', {name:'Edit'});
  for (const action of ['Cancel', 'Escape', 'Apply preview']) {
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toHaveAttribute('data-state', 'open');
    expect(document.body).toHaveAttribute('data-scroll-locked');
    if (action === 'Escape') await user.keyboard('{Escape}');
    else await user.click(screen.getByRole('button', {name:action}));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
  }
});

test('category trends restores focus and releases its overlay on Escape', async () => {
  const user = userEvent.setup();
  render(<CategoryTrends data={data} money={String} whole={String}/>);
  const trigger = screen.getByRole('button', {name:'Expand category trends'});
  await user.click(trigger);
  expect(screen.getByRole('dialog')).toHaveAttribute('data-state','open');
  expect(document.querySelector('.ct-overlay')).toHaveAttribute('data-state','open');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(document.querySelector('.ct-overlay')).toBeNull();
  expect(document.body).not.toHaveAttribute('data-scroll-locked');
});
