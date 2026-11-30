import { expect, test } from 'vitest';
import { allocateCategoryColors } from './category-colors';

test('new categories receive distinct colors independent of rank and retain them across months', () => {
  const first = allocateCategoryColors({}, ['Travel', 'Food', 'Rent', 'Health', 'Shopping', 'Utilities']);
  expect(new Set(Object.values(first)).size).toBe(6);
  expect(first).toEqual(allocateCategoryColors({}, ['Food', 'Health', 'Rent', 'Shopping', 'Travel', 'Utilities']));
  const later = allocateCategoryColors(first, ['Food', 'New category']);
  expect(later.Food).toBe(first.Food);
  expect(later.Travel).toBe(first.Travel);
  expect(later['New category']).not.toBe(first.Food);
});
