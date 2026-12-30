import { apiGet } from '@/lib/api';
import { isBrowserDemo } from '@/lib/browser-demo';

export const labels = {
  income: 'Income', spend: 'Spending', net: 'Net cash flow', rate: 'Savings rate',
  change: 'Spending change', count: 'Transactions', uncategorized: 'Uncategorized',
};
export type Headline = keyof typeof labels;
export const cards = {
  mix: 'Spending mix', changes: 'Category changes', trends: 'Category trends',
  history: 'Cash flow history', review: 'Needs review',
};
export type Metric = 'income' | 'spend' | 'net' | 'rate' | 'category';
export type Widget = {kind: keyof typeof cards} |
  {kind: 'metric'; metric: Metric; chart: 'line'|'bar'; category?: string};
export type Layout = { version: 1; headlines: Headline[]; widgets: Widget[]; trends?: string[] | null; excluded?: string[] | null };
export type SavedLayout = { revision: number; layout: Layout | null };
export const initialLayout: Layout = {
  version: 1, headlines: ['income','spend','net','rate'],
  widgets: [{kind:'mix'}, {kind:'changes'}, {kind:'trends'}, {kind:'history'}, {kind:'review'}],
};
export function widgetLabel(w: Widget) {
  return w.kind === 'metric' ? w.metric === 'category' ? w.category! : labels[w.metric] : cards[w.kind];
}
export function layoutKey(personId?: number) {
  return ['dashboard', personId ?? 'household'] as const;
}
export async function getLayout(personId?: number): Promise<SavedLayout> {
  if (isBrowserDemo) return {revision: 0, layout: null};
  return apiGet<SavedLayout>('/dashboard', {person_id: personId});
}
export async function saveLayout(personId: number | undefined, body: SavedLayout): Promise<SavedLayout> {
  // Layout updates do not invalidate financial calculations.
  if (isBrowserDemo) return {...body, revision: body.revision + 1};
  const response = await fetch('/api/dashboard' + (personId == null ? '' : '?person_id=' + personId), {
    method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  });
  if (response.status === 409) throw new Error('This dashboard changed in another window. Cancel and reopen to edit the latest layout.');
  if (!response.ok) throw new Error('Could not save the dashboard. Try again.');
  return response.json();
}

// Reordering preserves the mounted card, including focus and chart state.
export function widgetKey(widgets: Widget[], index: number) {
  const identity = (item: Widget) => item.kind === 'metric'
    ? [item.metric, item.category, item.chart].join(':') : item.kind;
  const id = identity(widgets[index]);
  return id + ':' + widgets.slice(0, index).filter(item => identity(item) === id).length;
}
