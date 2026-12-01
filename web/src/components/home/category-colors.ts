const STORAGE_KEY = 'hf-home-category-colors-v1';
export const HOME_CATEGORY_PALETTE = [
  'var(--category-1, #465b91)', 'var(--category-2, #167b7c)',
  'var(--category-3, #986b20)', 'var(--category-4, #7956a3)',
  'var(--category-5, #b14668)', 'var(--category-6, #267ca1)',
  'var(--category-7, #526c45)', 'var(--category-8, #a35c32)',
];

/** Assign new identities in lexical order; existing identities never change hue.
 * The first eight categories get distinct slots. Additional categories reuse the
 * least-used slot, with labels and exact values remaining the primary identity.
 */
export function allocateCategoryColors(existing: Record<string, number>, ids: string[]) {
  const result = { ...existing };
  for (const id of [...new Set(ids)].sort()) {
    if (Object.hasOwn(result, id)) continue;
    const usage = HOME_CATEGORY_PALETTE.map((_, slot) => Object.values(result).filter(value => value === slot).length);
    result[id] = usage.indexOf(Math.min(...usage));
  }
  return result;
}

export function loadCategoryColors() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      return Object.fromEntries(Object.entries(saved).filter(([, value]) => Number.isInteger(value) && Number(value) >= 0 && Number(value) < HOME_CATEGORY_PALETTE.length)) as Record<string, number>;
    }
  } catch { /* An unavailable or damaged preference must not block financial data. */ }
  return {};
}

export function saveCategoryColors(colors: Record<string, number>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(colors)); } catch { /* Storage may be unavailable. */ }
}
