import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { apiGet, apiSend } from '@/lib/api';
import { FinancialCacheSync } from './financial-cache-sync';

afterEach(() => vi.restoreAllMocks());

test('successful legacy writes invalidate Home and planning across scopes without refetching unrelated sources', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['home', 1, 'USD'], { plan: 100 });
  client.setQueryData(['home', 2, 'ILS'], { plan: 370 });
  client.setQueryData(['planning', 'household', 'USD'], { cash: 200 });
  client.setQueryData(['sources'], { status: 'last known' });
  render(<QueryClientProvider client={client}><FinancialCacheSync /></QueryClientProvider>);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }));
  await apiSend('PUT', '/budgets', { amount: 300 });
  await waitFor(() => expect(client.getQueryState(['home', 1, 'USD'])?.isInvalidated).toBe(true));
  expect(client.getQueryState(['home', 2, 'ILS'])?.isInvalidated).toBe(true);
  expect(client.getQueryState(['planning', 'household', 'USD'])?.isInvalidated).toBe(true);
  expect(client.getQueryState(['sources'])?.isInvalidated).toBe(false);
});

test('reads and failed writes do not announce a persisted financial change', async () => {
  const client = new QueryClient();
  client.setQueryData(['home'], { income: 100 });
  render(<QueryClientProvider client={client}><FinancialCacheSync /></QueryClientProvider>);
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
  await apiGet('/home');
  expect(client.getQueryState(['home'])?.isInvalidated).toBe(false);
  fetchMock.mockResolvedValueOnce({ ok: false, status: 422 });
  await expect(apiSend('PUT', '/fx/display-rate', { rate: -1 })).rejects.toThrow();
  expect(client.getQueryState(['home'])?.isInvalidated).toBe(false);
});
