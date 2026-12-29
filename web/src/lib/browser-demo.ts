export const isBrowserDemo = import.meta.env.MODE === 'pages-demo';
export const browserDemoRoutes = new Set(['/', '/trends', '/transactions', '/budgets', '/networth']);

type Snapshot = {
  worth: unknown;
  projection: unknown;
  growth: unknown;
  budgets: unknown;
  budgetSummary: unknown;
  safe: unknown;
  categoryHistory: unknown;
  home: Record<string, unknown>;
  overview: Record<string, unknown>;
  categoryTrend: unknown;
  transactions: unknown;
};

const snapshots = new Map<string, Promise<unknown>>();

function load<T>(name: string): Promise<T> {
  let pending = snapshots.get(name);
  if (!pending) {
    pending = fetch(`${import.meta.env.BASE_URL}demo-data/${name}.json`)
      .then(response => {
        if (!response.ok) throw new Error(`Demo data unavailable (${response.status})`);
        return response.json();
      })
      .catch(error => {
        snapshots.delete(name);
        throw error;
      });
    snapshots.set(name, pending);
  }
  return pending as Promise<T>;
}

export async function readBrowserDemo<T>(request: string): Promise<T> {
  const { pathname, searchParams } = new URL(request, 'https://homefinance.invalid');
  if (pathname === '/people') return load<T>('people');
  const account = pathname.match(/^\/networth\/accounts\/(\d+)\/history$/);
  if (account) {
    const history = await load<Record<string, T>>('account-history');
    if (!Object.hasOwn(history, account[1])) throw new Error('Account history unavailable');
    return history[account[1]];
  }
  const person = searchParams.get('person_id') ?? 'household';
  const display = searchParams.get('display') ?? 'USD';
  if (!/^(household|\d+)$/.test(person) || (display !== 'USD' && display !== 'ILS')) {
    throw new Error('Invalid demo household or currency');
  }
  const snapshot = await load<Snapshot>(`${person}-${display}`);
  const month = searchParams.get('month') || 'default';
  let result: unknown;
  switch (pathname) {
    case '/home/category-history': result = snapshot.categoryHistory; break;
    case '/networth/projection': result = snapshot.projection; break;
    case '/networth/growth': result = snapshot.growth; break;
    case '/networth': result = snapshot.worth; break;
    case '/budgets/summary': result = snapshot.budgetSummary; break;
    case '/budgets': result = snapshot.budgets; break;
    case '/planning': result = { comfortable_spending: snapshot.safe }; break;
    case '/home': result = snapshot.home[month]; break;
    case '/overview': result = snapshot.overview[month] ?? snapshot.overview.default; break;
    case '/analysis/category-trend': result = snapshot.categoryTrend; break;
    case '/transactions': result = snapshot.transactions; break;
  }
  if (result === undefined) throw new Error(`Demo data unavailable for ${pathname}`);
  return result as T;
}
