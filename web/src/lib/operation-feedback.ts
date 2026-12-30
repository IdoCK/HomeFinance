import { toast } from 'sonner';

// Import and balances report counts, skipped records and effective dates in their own flows.
const messages: Record<string, string> = {
  transactions: 'Transaction updated', budgets: 'Budget saved', recurring: 'Review saved',
  goals: 'Goal saved', events: 'Event saved', categories: 'Category saved', vendors: 'Vendor saved',
  people: 'Name updated', fx: 'Exchange rate updated', insights: 'Insights ready',
  sources: 'Source saved', 'planning/settings': 'Settings saved', 'planning/accounts': 'Account updated',
  'planning/expenses': 'Expense saved', 'planning/weekly-categories': 'Categories saved',
  'planning/actions': 'Action saved', 'planning/classifications': 'Classification updated',
};
const removed: Record<string, string> = {
  budgets: 'Budget removed', goals: 'Goal deleted', events: 'Event deleted',
  categories: 'Category removed', vendors: 'Vendor removed',
};

export async function withFeedback<T>(method: string, path: string, send: () => Promise<T>) {
  const [,resource,action] = path.split('/');
  const key = resource === 'planning' ? resource + '/' + action : resource;
  const message = method === 'DELETE' ? removed[key] : messages[key];
  if (!message) return send();
  const pulling = path === '/sources/pull';
  const syncing = pulling || resource === 'insights' || path.endsWith('/refresh');
  const id = syncing ? toast.loading(pulling ? 'Checking sources…' :
    resource === 'insights' ? 'Preparing insights…' : 'Refreshing rate…') : undefined;
  try {
    const result = await send();
    if (pulling) {
      const { results, running } = result as { results?: { status: string }[]; running?: boolean };
      if (running) toast.info('Source check already running', { id });
      else if (results?.some(source => !['manual', 'ready'].includes(source.status)))
        toast.warning('Some sources need attention', { id });
      else toast.success('Sources checked', { id });
    } else if (resource === 'fx' && (result as {rate?: number}).rate == null) {
      toast.warning('No exchange rate available', { id });
    } else toast.success(message, { id });
    return result;
  } catch (error) {
    toast.error(pulling ? 'Could not check sources' : resource === 'insights'
      ? 'Could not generate insights' : 'Could not save changes', { id });
    throw error;
  }
}
