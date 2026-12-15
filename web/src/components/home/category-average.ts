type Amounts = Record<string, number>;
export type CategoryHistory = Record<string, {
  full: Amounts | null;
  through: Record<number, Amounts | null>;
}>;

export function categoryAverage(history: CategoryHistory, month: string, prior: string[], asOf: string) {
  const day = month === asOf.slice(0, 7)
    ? Math.min(Number(asOf.slice(8)), ...prior.map(period => {
      const [year, number] = period.split('-').map(Number);
      return new Date(year, number, 0).getDate();
    }))
    : null;
  const amounts = (period: string) => day == null ? history[period]?.full : history[period]?.through[day];
  const current = amounts(month);
  const included = prior.map(amounts).filter((row): row is Amounts => row != null);
  const excluded = prior.filter(period => !amounts(period));
  if (!current || !included.length) return { changes: [], count: included.length, excluded, day, available: false };

  // Average over recorded months, including zero for categories absent in a recorded month.
  // Sum integer cents so that small accumulated binary errors cannot change the rounded cent.
  const cents = (row: Amounts, name: string) => Object.hasOwn(row, name) ? Math.round(row[name] * 100) : 0;
  const names = new Set([current, ...included].flatMap(row => Object.keys(row)));
  const changes = [...names].map(name => {
    const total = included.reduce((sum, row) => sum + cents(row, name), 0);
    const average = Math.sign(total) * Math.round(Math.abs(total) / included.length);
    return { id: name, name, change: (cents(current, name) - average) / 100 };
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name));
  return { changes, count: included.length, excluded, day, available: true };
}
