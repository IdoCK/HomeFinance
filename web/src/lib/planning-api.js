import { apiGet, apiSend } from '@/lib/api';

export const getPlanning = (personId, display) => apiGet('/planning', { person_id: personId, display });
export const savePlanningSettings = (body) => apiSend('PUT', '/planning/settings', body);
export const setAccessible = (id, accessible) => apiSend('PUT', `/planning/accounts/${id}`, { accessible });
export const addExpense = (body) => apiSend('POST', '/planning/expenses', body);
const expenseScope = (personId) => personId == null ? '' : `?person_id=${encodeURIComponent(personId)}`;
export const updateExpense = ({ id, body, personId }) => apiSend('PATCH', `/planning/expenses/${id}${expenseScope(personId)}`, body);
export const transitionExpense = ({ id, status, transactionId, personId }) => apiSend('PATCH', `/planning/expenses/${id}/status${expenseScope(personId)}`, { status, transaction_id: transactionId ?? null });
export const saveWeeklyCategories = (body) => apiSend('PUT', '/planning/weekly-categories', body);
export const actOnInsight = (id, mode) => apiSend('POST', `/planning/actions/${encodeURIComponent(id)}`, { mode });
export const getSources = () => apiGet('/sources');
export const pullSources = () => apiSend('POST', '/sources/pull');
export const addSource = (body) => apiSend('POST', '/sources', body);
export const editSource = (id, body) => apiSend('PATCH', `/sources/${id}`, body);
export const getClassifications = (personId) => apiGet('/planning/classifications', { person_id: personId });
export const classify = (id, classification) => apiSend('PATCH', `/planning/classifications/${id}`, { classification });
export async function parseBatch(files, owner, currency, account, source = 'auto') {
  const body = new FormData();
  files.forEach((file) => body.append('files', file));
  body.append('person_id', String(owner));
  body.append('currency', currency);
  body.append('source', source);
  if (account) body.append('account_key', account);
  const response = await fetch('/api/intake/parse', { method: 'POST', body });
  if (!response.ok) throw new Error('Could not read these files. Check their format and try again.');
  return response.json();
}
export const commitBatch = (files) => apiSend('POST', '/intake/commit', { files });
export const parseStaged = (personId, currency = 'auto', source = 'auto') => apiSend('POST', '/intake/staged', { person_id: personId, currency, source });
