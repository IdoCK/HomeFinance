import { expect, test } from 'vitest';
import { trendWindow } from './trend-window';

const history = {
  '2025-01': { full: { Food:10, Housing:900 }, through:{} },
  '2025-03': { full: { Travel:70 }, through:{} },
  '2025-04': { full: null, through:{} },
  '2025-05': { full: { Food:-5 }, through:{} },
  '2025-06': { full: { Future:1500 }, through:{} },
};

test('distinguishes absent months, missing conversions, zeros and refunds', () => {
  const result = trendWindow(history,'2025-05',0);
  expect(result.values('Food')).toEqual([10,null,0,null,-5]);
  expect(result.names).toEqual(['Housing','Travel','Food']);
  expect(result.defaults).toEqual(['Travel','Food']);
  expect(trendWindow(history,'2025-05',3).values('Travel')).toEqual([70,null,0]);
});

test('keeps housing if it is the only expense, with no future leakage', () => {
  expect(trendWindow({'2025-01':{full:{Housing:700},through:{}}},'2025-01',6).defaults).toEqual(['Housing']);
  expect(trendWindow(history,'2024-12',0).months).toEqual([]);
});
