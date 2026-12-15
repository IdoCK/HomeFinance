import { expect, test } from 'vitest';
import { categoryAverage } from './category-average';

test('average includes months without the category and preserves refunds and prior-only categories', () => {
  const history = {
    '2024-01': { full: { Food: 40, Books: 14 }, through: {} },
    '2024-02': { full: null, through: {} },
    '2025-01': { full: { Food: -10 }, through: {} },
    '2025-02': { full: { Food: 25, Fares: 7 }, through: {} },
  };
  const result = categoryAverage(history, '2025-02', ['2024-01', '2024-02', '2025-01'], '2026-03-31');
  expect(result.count).toBe(2);
  expect(result.excluded).toEqual(['2024-02']);
  expect(result.changes).toEqual([
    { id: 'Food', name: 'Food', change: 10 },
    { id: 'Books', name: 'Books', change: -7 },
    { id: 'Fares', name: 'Fares', change: 7 },
  ]);
  const selected = categoryAverage(history, '2025-02', ['2025-01'], '2026-03-31');
  expect(selected.changes[0].change).toBe(35);
});

test('month in progress uses a shared day cutoff and never substitutes full amounts', () => {
  const history = {
    '2026-01': { full: { Food: 150 }, through: { 28: { Food: 20 } } },
    '2026-02': { full: { Food: 50 }, through: { 28: { Food: 50 } } },
    '2026-03': { full: { Food: 70 }, through: { 28: { Food: 40 } } },
  };
  const result = categoryAverage(history, '2026-03', ['2026-01', '2026-02'], '2026-03-31');
  expect(result.day).toBe(28);
  expect(result.changes[0].change).toBe(5);
  expect(categoryAverage(history, '2026-03', [], '2026-03-31').available).toBe(false);
});
