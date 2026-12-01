import { afterEach, expect, test, vi } from 'vitest';
import { setBudget, addGoal, updateGoalSaved, addAccount } from './api';
afterEach(() => vi.unstubAllGlobals());
test('non-USD budget, goal and balance writes carry their explicit currency', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  vi.stubGlobal('fetch', fetch);
  await setBudget({ personId: 1, category: 'Food', amount: 1400, currency: 'ILS' });
  await addGoal({ personId: 1, name: 'Trip', targetAmount: 5000, currency: 'ILS' });
  await updateGoalSaved(1, 1500, 'ILS');
  await addAccount({ personId: 1, name: 'Bank', kind: 'checking', isAsset: true, balance: 3000, currency: 'ILS' });
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body).currency)).toEqual(['ILS', 'ILS', 'ILS', 'ILS']);
});
