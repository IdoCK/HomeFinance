import type { HomeCategory } from '@/lib/home-api';

// Persist this alongside category names. An explicit [] means show everything.
export const RENT_KEY = '__housing_rent_merchants__';

const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const englishRent = /^(?:(?:monthly|apartment|apt|home|house|residential|housing) )*rent(?: payments?)?$/;
const hebrewRent = /^(?:\u05e9\u05db\u05e8 ?\u05d3\u05d9\u05e8\u05d4|\u05e9\u05db\u05d9\u05e8\u05d5\u05ea(?: (?:\u05d3\u05d9\u05e8\u05d4|\u05d1\u05d9\u05ea|\u05d7\u05d5\u05d3\u05e9\u05d9\u05ea))?|\u05d3\u05de\u05d9 \u05e9\u05db\u05d9\u05e8\u05d5\u05ea|\u05e9\u05db["'\u05f4\u05f3]?\u05d3)$/u;
const housing = /(?:\b(?:home|housing|residence|apartment|rent)\b|\u05d3\u05d9\u05d5\u05e8|\u05de\u05d2\u05d5\u05e8\u05d9\u05dd|\u05e9\u05db\u05d9\u05e8\u05d5\u05ea|\u05e9\u05db\u05e8 \u05d3\u05d9\u05e8\u05d4|\u05e9\u05db["'\u05f4\u05f3]?\u05d3)/u;

function rentCategory(name: string) {
  const label = normalize(name).replace(/ \([^)]*\)$/, '').replace(/^(?:housing|home) *[:/\u2013-] */, '');
  return englishRent.test(label) || hebrewRent.test(label);
}

function rentMerchant(name: string) {
  const label = normalize(name);
  if (/\b(?:car|truck|equipment|storage|insurance|utilities|electric|internet)\b|\u05e8\u05db\u05d1|\u05d1\u05d9\u05d8\u05d5\u05d7|\u05d7\u05e9\u05de\u05dc/u.test(label)) return false;
  return /\brent\b|\u05e9\u05db\u05e8 ?\u05d3\u05d9\u05e8\u05d4|\u05e9\u05db\u05d9\u05e8\u05d5\u05ea|\u05e9\u05db["'\u05f4\u05f3]?\u05d3/u.test(label);
}

export function defaultExcluded(names: string[]): string[] {
  return [...names.filter(rentCategory), RENT_KEY];
}

export function pieCategories(categories: HomeCategory[], excluded?: string[]) {
  const hidden = new Set(excluded ?? defaultExcluded(categories.map(c => c.name)));
  const filterRent = (name: string) => hidden.has(RENT_KEY) && !rentCategory(name) && housing.test(normalize(name));
  let filtered = false;
  const visible = categories.flatMap(category => {
    if (hidden.has(category.name)) {
      filtered = true;
      return [];
    }
    if (!filterRent(category.name)) return [category];
    const merchants = category.merchants.filter(m => !rentMerchant(m.name));
    if (merchants.length === category.merchants.length) return [category];
    filtered = true;
    if (!merchants.length) return [];
    // The API returns signed merchant totals rounded to the display currency.
    const spend = category.spend == null || merchants.some(m => m.spend == null) ? null
      : merchants.reduce((sum, m) => sum + Math.round(m.spend! * 100), 0) / 100;
    return [{ ...category, spend, merchants }];
  }).sort((a, b) => (b.spend ?? -Infinity) - (a.spend ?? -Infinity));

  return { visible, filtered, historyIncludesRent: filterRent };
}
