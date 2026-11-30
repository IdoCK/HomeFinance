/** A persisted write can affect cached summaries across several existing pages. */
export const FINANCIAL_CHANGE_EVENT = 'homefinance:financial-change';

export function notifyFinancialChange() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(FINANCIAL_CHANGE_EVENT));
}
