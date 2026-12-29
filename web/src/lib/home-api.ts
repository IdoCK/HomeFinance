import { apiGet } from './api';
import type { Currency } from './currency';

export type HomeMoney = number | null;
export type HomeActuals = { income: HomeMoney; spend: HomeMoney; net: HomeMoney };
export type HomePeriod = HomeActuals & { month: string; plan: HomeMoney; status: 'empty' | 'in_progress' | 'unverified' };
export type HomeCategory = {
  id: string; name: string; spend: HomeMoney; previous: HomeMoney; change: HomeMoney;
  trend: { month: string; spend: HomeMoney }[];
  merchants: { name: string; spend: HomeMoney }[];
  rows: { id: number; date: string; description: string; person: string | null; amount: HomeMoney; native_amount: number; native_currency: string }[];
};
export type MonthlyHomeData = {
  month: string; current_month: string; as_of: string; display_currency: Currency; person_id: number | null; months: string[];
  summary: HomeActuals & { plan: HomeMoney; remaining_plan: HomeMoney; plan_variance?: HomeMoney };
  plan_status?: 'current' | 'missing' | 'rate_missing' | 'historical_unavailable' | 'omitted';
  series: HomePeriod[]; categories: HomeCategory[];
  changes: { id: string; name: string; change: number }[];
  split: (HomeActuals & { person_id: number; name: string })[] | null;
  fixed?: HomeMoney;
  week?: string[];
  review_count?: number;
  recent?: { id: number; date: string; person: string; description: string; label: string; amount: HomeMoney }[];
  comparison_month: string; composition: 'unavailable' | 'signed' | 'composition';
  comparison?: HomeActuals & { current_spend?: HomeMoney; basis: 'same_elapsed_days' | 'recorded_months'; through_day: number | null };
  uncategorized: { count: number; amount: HomeMoney }; display_rate_missing: boolean;
  coverage: { hints?: string[]; status: 'empty' | 'in_progress' | 'unverified'; complete: null; transaction_count: number; missing_rates: number;
    excluded_count: number; first_transaction: string | null; last_transaction: string | null; note: string };
  plan_note: string;
};

export function getMonthlyHome({ personId, month, display }: { personId?: number; month?: string; display: Currency }) {
  return apiGet<MonthlyHomeData>('/home', { person_id: personId, month, display, compact: 1, include_plan: 0 });
}
