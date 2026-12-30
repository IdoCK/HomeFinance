import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test, vi } from 'vitest';
import { apiGet, apiSend } from '@/lib/api';
import { MonthlyChecklist } from './monthly-checklist';

vi.mock('@/lib/api', () => ({ apiGet: vi.fn(), apiSend: vi.fn() }));

test('a personal checklist uses the active month and confirms removal before writing', async () => {
  const user = userEvent.setup();
  const account = { id: 'a1', name: 'Checking', account_id: 1, done: false };
  apiGet.mockResolvedValue([account]);
  apiSend.mockResolvedValueOnce([{ ...account, done: true }]).mockResolvedValueOnce([]);
  render(<QueryClientProvider client={new QueryClient()}>
    <MonthlyChecklist owner={7} name="Dom" onOpen={() => {}} />
  </QueryClientProvider>);
  const button = name => screen.getByRole('button', { name });
  await user.click(button('Checklist'));
  const box = await screen.findByRole('checkbox', { name: 'Checking' });
  expect(box).not.toBeChecked();
  await user.click(box);
  await waitFor(() => expect(box).toBeChecked());
  const now = new Date();
  const path = '/checklist/7/' + now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  expect(apiSend).toHaveBeenCalledWith('POST', path, { action: 'check', item: 'a1', done: true });
  await user.click(button('Delete Checking'));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Are you sure?');
  await user.click(button('Cancel'));
  expect(apiSend).toHaveBeenCalledTimes(1);
  await user.click(button('Delete Checking'));
  await user.click(button('Delete'));
  await waitFor(() => expect(box).not.toBeInTheDocument());
  expect(apiSend).toHaveBeenLastCalledWith('POST', path, { action: 'remove', item: 'a1' });
});
