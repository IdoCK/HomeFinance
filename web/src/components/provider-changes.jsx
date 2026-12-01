import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { QueryState } from '@/components/calm';

export function ProviderChanges({ source }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({ queryKey: ['sources', source.id, 'changes'], queryFn: () => apiGet(`/sources/${source.id}/changes`), enabled: open, staleTime: 30_000 });
  return <details className="calm-full-row" onToggle={(event) => setOpen(event.currentTarget.open)}><summary>Provider changes · review without applying</summary>{open && <QueryState query={query}>{query.data && <><p className="calm-note">Corrections and removals reported by this provider are retained here. They do not automatically replace your recorded transactions. Compare them with your ledger before making a change.</p>{!query.data.changes.length ? <p className="calm-note">No provider corrections recorded.</p> : query.data.changes.map((change) => <article key={change.id} className="calm-provider-change"><strong>{change.event_type.replaceAll('_', ' ')} · {change.payload.name || change.payload.description || change.external_id}</strong><p className="calm-note">Received {change.received_at} · Provider reference {change.external_id}</p>{change.payload.date && <p className="calm-note">Provider transaction date: {change.payload.date}</p>}{change.payload.amount != null && <p>Provider amount: {change.payload.amount} {change.payload.iso_currency_code || change.payload.currency || ''}</p>}<details><summary>View the provider’s correction</summary><pre>{JSON.stringify(change.payload, null, 2)}</pre></details></article>)}</>}</QueryState>}</details>;
}
