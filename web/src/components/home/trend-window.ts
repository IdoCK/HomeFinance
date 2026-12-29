import type { CategoryHistory } from './category-average';
import { shiftMonth } from './home-months';

export function trendWindow(history: CategoryHistory, end: string, limit: number) {
  const first = Object.keys(history).filter(m => m <= end).sort()[0];
  const months: string[] = [];
  for (let m = end; first && m >= first && (!limit || months.length < limit); m = shiftMonth(m, -1)) {
    months.unshift(m);
  }
  const totals = new Map<string, number>();
  const rows = months.map(month => history[month]?.full);
  for (const row of rows) {
    for (const [name, value] of Object.entries(row ?? {})) {
      if (value !== 0) totals.set(name, (totals.get(name) ?? 0) + value);
    }
  }
  const names = [...totals.keys()].sort((a,b) => totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  // A large fixed rent payment can flatten every other line. It remains selectable.
  const variable = names.filter(name => !/^(rent|housing|mortgage)$/i.test(name));
  const defaults = (variable.length ? variable : names).slice(0,3);
  const values = (name: string) => rows.map(row => !row ? null : Object.hasOwn(row, name) ? row[name] : 0);
  return { months, names, defaults, values };
}
