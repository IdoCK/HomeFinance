export function FinancialUnavailable({ retry }: { retry: () => void }) {
  return <div role="alert" className="frosted-card" style={{ padding: 20, display: 'grid', gap: 12 }}>
    <strong>Financial totals are unavailable.</strong>
    <p style={{ margin: 0, color: 'var(--fl-muted)', fontSize: 13, lineHeight: 1.8 }}>The information couldn’t load or a required exchange rate is missing. Review source data and <a href="/settings">exchange rates</a>, then try again.</p>
    <button onClick={retry} style={{ justifySelf: 'start', minHeight: 44, padding: '8px 16px', border: '1px solid var(--fl-line)', borderRadius: 8, background: 'var(--fl-card)', color: 'var(--fl-ink)', cursor: 'pointer', font: 'inherit' }}>Try again</button>
  </div>;
}
